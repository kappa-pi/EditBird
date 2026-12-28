/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.pictures: gives every picture of a clip an address a message may carry. Office
// points to temporary files the add-on cannot read; the bytes come from a picture file the
// paste event offers or from the RTF of the same clip.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const RASTER = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[^;,]*)*,/i;
  const REMOTE = /^(?:https?|cid):/i;
  // A picture of a stored message: the mail program's own paste leaves its address as it is.
  const STORED = /^(?:mailbox|imap):/i;
  // A temporary file, as Office writes it. Only these are looked for in the RTF.
  const FILE = /^(?:file:|[a-z]:[\\/]|\\\\)/i;
  // One grey pixel, stretched to the size of the picture that is missing.
  const PLACEHOLDER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklE"
    + "QVR42mO4CQAA2wDayV3H9QAAAABJRU5ErkJggg==";
  const DEFAULT_SIDE = 96;
  const TWIPS_PER_PX = 15;
  // How far the size in the RTF and the size of the <img> may be apart, in px.
  const TOLERANCE = 2;
  // IEND and its checksum: the end of every whole PNG.
  const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  // Groups whose pictures are not pictures of the document: the metafile copy Word writes
  // beside each PNG, and the picture bullets of list definitions.
  const SKIPPED = new Set(["nonshppict", "listpicture", "listtable"]);
  const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  // How the bytes of a picture begin, in base64.
  const SIGNATURES = [["png", "iVBORw0KGgo"], ["jpeg", "/9j/"], ["gif", "R0lGODdh"], ["gif", "R0lGODlh"]];

  // The address with the type its bytes have: Word labels a JPEG as image/png. Bytes of no known
  // type keep their label.
  function labelled(src) {
    if (typeof src !== "string") return src;
    const m = /^data:image\/([a-z]+)(?:;[^;,]*)*;base64,\s*/i.exec(src);
    const start = m && src.slice(m[0].length, m[0].length + 64).replace(/\s+/g, "");
    const type = m && SIGNATURES.find(([, head]) => start.startsWith(head))?.[0];
    if (!type || m[1].toLowerCase().replace(/^jpg$/, "jpeg") === type) return src;
    return `data:image/${type}${src.slice("data:image/".length + m[1].length)}`;
  }

  const CONTROL = /\\(?:([a-z]+)(-?\d+)? ?|'[0-9a-fA-F]{2}|[\s\S])/iy;

  // The control word or symbol at position i, and where the text goes on. \binN is followed
  // by N raw bytes, which may hold braces.
  function control(rtf, i) {
    CONTROL.lastIndex = i;
    const m = CONTROL.exec(rtf);
    if (!m) return { word: "", next: i + 1, raw: 0 };
    const raw = m[1] === "bin" ? Math.max(0, Number(m[2]) || 0) : 0;
    return {
      word: m[1] || "", value: Number(m[2]), next: CONTROL.lastIndex + raw, raw, from: CONTROL.lastIndex,
    };
  }

  // The position behind the brace that closes the group starting at i, or -1 when none does.
  function groupEnd(rtf, i) {
    let depth = 0;
    while (i < rtf.length) {
      const c = rtf[i];
      if (c === "\\") {
        i = control(rtf, i).next;
        continue;
      }
      if (c === "{") depth += 1;
      else if (c === "}") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    return -1;
  }

  function base64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += DIGITS[n >> 18] + DIGITS[(n >> 12) & 63]
        + (i + 1 < bytes.length ? DIGITS[(n >> 6) & 63] : "=")
        + (i + 2 < bytes.length ? DIGITS[n & 63] : "=");
    }
    return out;
  }

  // Whole when the end mark stands at the end; a few filling bytes may follow it.
  function isWholePng(bytes) {
    for (let at = bytes.length - PNG_END.length; at >= 0 && at > bytes.length - 64; at -= 1) {
      if (PNG_END.every((byte, k) => bytes[at + k] === byte)) return true;
    }
    return false;
  }

  // The size in px at which the document shows the picture, and the size the RTF asks for before
  // its scale (goalWidth, goalHeight). null when the RTF does not say it.
  // A cropped picture is shown in part only, while its data holds all of it: it has no use here.
  function shownSize(numbers) {
    const of = (goal, scale) => (numbers.get(goal) > 0
      ? (numbers.get(goal) * (numbers.get(scale) || 100)) / 100 / TWIPS_PER_PX : null);
    const cropped = ["piccropl", "piccropr", "piccropt", "piccropb"]
      .some((name) => Math.abs(numbers.get(name) || 0) > TWIPS_PER_PX);
    return {
      width: of("picwgoal", "picscalex"), height: of("pichgoal", "picscaley"),
      goalWidth: of("picwgoal"), goalHeight: of("pichgoal"), cropped,
    };
  }

  // One {\pict ...} group. Its data stands at the top level, as hex digits or after \binN.
  // type is null when mail cannot show the picture or its data is not whole.
  function picture(group) {
    const numbers = new Map();
    let type = null;
    let depth = 0;
    let hex = "";
    let binary = "";
    let i = 0;
    while (i < group.length) {
      const c = group[i];
      if (c === "\\") {
        const found = control(group, i);
        if (depth === 1) {
          if (found.word === "pngblip") type = "png";
          else if (found.word === "jpegblip") type = "jpeg";
          else if (found.raw) binary += group.slice(found.from, found.next);
          else if (found.word.startsWith("pic")) numbers.set(found.word, found.value);
        }
        i = found.next;
        continue;
      }
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (depth === 1) hex += c;
      i += 1;
    }
    const size = shownSize(numbers);
    const nothing = { type: null, base64: null, ...size };
    if (!type) return nothing;
    const bytes = [];
    if (binary) {
      for (let k = 0; k < binary.length; k += 1) bytes.push(binary.charCodeAt(k) & 0xff);
    } else {
      const digits = hex.replace(/[^0-9a-f]/gi, "");
      for (let k = 0; k + 1 < digits.length; k += 2) bytes.push(parseInt(digits.substr(k, 2), 16));
    }
    if (!bytes.length || (type === "png" && !isWholePng(bytes))) return nothing;
    return { type, base64: base64(bytes), ...size };
  }

  // Every picture of the document in order. A picture in a form mail cannot show (a metafile
  // without a PNG beside it) keeps its place with type null.
  function rtfSlots(rtf) {
    const text = String(rtf ?? "");
    const slots = [];
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") {
        i = control(text, i).next;
        continue;
      }
      if (c === "{") {
        const word = /^\{\s*(?:\\\*)?\s*\\([a-z]+)/i.exec(text.slice(i, i + 40))?.[1];
        if (word === "pict" || SKIPPED.has(word)) {
          const end = groupEnd(text, i);
          // Cut off inside the group: its data is not whole, and nothing comes after it.
          if (end < 0) break;
          if (word === "pict") slots.push(picture(text.slice(i, end)));
          i = end;
          continue;
        }
      }
      i += 1;
    }
    return slots;
  }

  const rtfPictures = (rtf) => rtfSlots(rtf).filter((slot) => slot.type);

  const baseName = (address) => address.split(/[?#]/)[0].split(/[\\/]/).pop().toLowerCase();

  // Width or height in px as the clip gives it, or null.
  function side(img, name) {
    const attribute = /^\d+$/.test(img.getAttribute(name) || "") ? Number(img.getAttribute(name)) : 0;
    if (attribute) return attribute;
    const styled = CS.cssText.getProp(img.getAttribute("style") || "", name);
    const points = styled === null ? null : CS.cssText.toPt(styled);
    return points > 0 ? Math.round((points * 4) / 3) : null;
  }

  const sizeOf = (img) => ({ width: side(img, "width"), height: side(img, "height") });

  const agree = (a, b) => ["width", "height"]
    .every((name) => a[name] !== null && b[name] !== null && Math.abs(a[name] - b[name]) <= TOLERANCE);

  // Which RTF picture belongs to which <img>, by size and then by order. When the clip has more
  // pictures of one size than the RTF, nothing says which of them is missing there (a drawn
  // shape has no picture in the RTF): none of that size is taken.
  function match(images, slots) {
    const found = new Map();
    const used = new Set();
    const sizes = images.map(sizeOf);
    images.forEach((img, i) => {
      const rivals = images.filter((_, k) => agree(sizes[k], sizes[i]));
      const fitting = slots.filter((slot) => agree(slot, sizes[i]));
      const slot = fitting[rivals.indexOf(img)];
      if (fitting.length < rivals.length || !slot || used.has(slot)) return;
      used.add(slot);
      // A picture resized in the document is taken: its size there is the wanted size times the scale.
      if (slot.type && !slot.cropped) found.set(img, slot);
    });
    return found;
  }

  // A cid: address names a part of the message it stands in. One that this message does not hold
  // (known: its addresses) points to nothing.
  const isForeign = (src, known) => /^cid:/i.test(src) && !(known || []).includes(src);

  // Sets the src of every <img> and says for each where its bytes came from.
  function resolve(doc, options) {
    const { files, rtf, known } = options || {};
    const offered = (Array.isArray(files) ? files : []).filter((f) => f && RASTER.test(f.dataUrl || ""));
    const images = [...doc.querySelectorAll("img")];
    // Excel and PowerPoint offer one picture of the whole selection. Without a matching name it
    // stands for the <img> only when there is nothing else in the clip it could show.
    const single = images.length === 1 && !doc.querySelector("table");
    const status = new Map();
    const used = new Set();
    const shown = new Set();
    for (const img of images) {
      const src = (img.getAttribute("src") || "").trim();
      if (RASTER.test(src) || STORED.test(src) || (REMOTE.test(src) && !isForeign(src, known))) {
        status.set(img, "kept");
        if (RASTER.test(src)) {
          shown.add(src.slice(src.indexOf(",") + 1).replace(/\s+/g, ""));
          const right = labelled(src);
          if (right !== src) img.setAttribute("src", right);
        }
        continue;
      }
      img.removeAttribute("srcset");
      // A local address of any form. Other schemes get no substitute.
      if (src !== "" && !/^(?:file|blob):|^[a-z]:|^[^:]*$/i.test(src)) continue;
      const name = baseName(src);
      const file = offered.find((f) => !used.has(f) && name && String(f.name).toLowerCase() === name)
        || (single ? offered[0] : undefined);
      if (file) {
        used.add(file);
        img.setAttribute("src", labelled(file.dataUrl));
        status.set(img, "file");
      }
    }

    const wanted = images.filter((img) => !status.has(img) && FILE.test((img.getAttribute("src") || "").trim()));
    // A picture that came with its bytes is not given out a second time.
    const slots = wanted.length ? rtfSlots(rtf).filter((slot) => !shown.has(slot.base64)) : [];
    for (const [img, slot] of match(wanted, slots)) {
      img.setAttribute("src", labelled(`data:image/${slot.type};base64,${slot.base64}`));
      status.set(img, "rtf");
    }

    return images.map((img, index) => {
      if (!status.has(img)) {
        blank(img);
        status.set(img, "placeholder");
      }
      return { index, status: status.get(img) };
    });
  }

  // Puts the grey placeholder in, in the size of the missing picture.
  function blank(img) {
    const { width, height } = sizeOf(img);
    img.setAttribute("width", String(width ?? DEFAULT_SIDE));
    img.setAttribute("height", String(height ?? DEFAULT_SIDE));
    img.setAttribute("src", PLACEHOLDER);
    if (!img.getAttribute("alt")) img.setAttribute("alt", "Picture");
  }

  CS.paste.pictures = { rtfPictures, resolve, blank, isForeign, labelled, placeholder: PLACEHOLDER };
})((globalThis.CS = globalThis.CS || {}));
