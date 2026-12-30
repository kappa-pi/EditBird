/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.picture: the arithmetic of the picture window and the form of an <img> that other mail
// programs show correctly. Sizes are in px, borders in pt. Nothing here draws a picture. Nothing
// here throws: what is no size or no picture gives null.
// The rules are listed in docs/pictures.md. Needs engine/css-text.js loaded first.
(function (CS) {
  "use strict";

  const MAX_PX = 10000;
  // The largest side of a picture or crop that is taken for one.
  const MAX_NATURAL = 1000000;
  const MAX_SPACE = 200;
  const MAX_BORDER_PT = 6;
  // A thinner border is none.
  const MIN_BORDER_PT = 0.25;
  // The distance to the text of a wrapped picture when none is given.
  const HSPACE = 12;
  const VSPACE = 6;
  const ALIGNS = ["inline", "left", "center", "right"];
  const BORDER_STYLES = ["solid", "dashed", "dotted", "double"];
  // needsCompress(): above this size always, above the second one when it is heavy for its size.
  const BIG_BYTES = 2 * 1024 * 1024;
  const SOME_BYTES = 200 * 1024;
  const BYTES_PER_PIXEL = 2;
  // What attributes() writes itself, and so takes out of a style first.
  const OWN_STYLE = /^(float|display|width|height|margin(-(top|right|bottom|left))?|border(-(top|right|bottom|left))?(-(width|style|color))?)$/;

  const positive = (n) => Number.isFinite(n) && n > 0;
  const size = (value) => (positive(value?.width) && positive(value?.height) ? value : null);
  const natural = (value) => (size(value) && value.width <= MAX_NATURAL && value.height <= MAX_NATURAL ? value : null);
  const px = (n) => Math.min(MAX_PX, Math.max(1, Math.round(n)));
  // What both sides are multiplied with so that neither is above the limit.
  const toLimit = (width, height) => Math.min(1, MAX_PX / width, MAX_PX / height);

  // The largest size with the ratio of the picture that fits the box. A small picture stays as it
  // is unless opts.enlarge. { width, height, scale }, or null for a size that is none. No side is
  // above 10,000 px; the ratio stays then too.
  function fit(picture, box, opts) {
    if (!natural(picture) || !size(box)) return null;
    let scale = Math.min(box.width / picture.width, box.height / picture.height);
    if (!opts?.enlarge) scale = Math.min(1, scale);
    scale = Math.min(scale, MAX_PX / picture.width, MAX_PX / picture.height);
    return { width: px(picture.width * scale), height: px(picture.height * scale), scale };
  }

  // 0, 90, 180 or 270 degrees clockwise; null for any other angle.
  function quarter(rotation) {
    if (rotation === undefined || rotation === null) return 0;
    if (typeof rotation !== "number") return null;
    const angle = ((rotation % 360) + 360) % 360;
    return angle % 90 === 0 ? angle : null;
  }

  // From two edges on a side of length `length`: whole px, inside, at least 1 apart.
  function span(from, to, length) {
    const a = Math.min(length - 1, Math.max(0, Math.round(from)));
    const b = Math.min(length, Math.max(a + 1, Math.round(to)));
    return [a, b];
  }

  // The part of the source that a crop of the picture as shown stands for. The picture is shown
  // turned by `rotation` and then mirrored by `flip` ({ horizontal, vertical }); crop is
  // { x, y, width, height } on that, null for all of it. The answer is in px of the source:
  // { x, y, width, height, outWidth, outHeight, rotation, flip }, out* the size after turning.
  function cropRect(picture, crop, rotation, flip) {
    const angle = quarter(rotation);
    if (!natural(picture) || angle === null) return null;
    const w = Math.max(1, Math.round(picture.width));
    const h = Math.max(1, Math.round(picture.height));
    const turned = angle % 180 !== 0;
    const shownW = turned ? h : w;
    const shownH = turned ? w : h;
    const part = crop ?? { x: 0, y: 0, width: shownW, height: shownH };
    if (![part.x, part.y, part.width, part.height].every(Number.isFinite)) return null;
    let [u0, u1] = span(part.x, part.x + part.width, shownW);
    let [v0, v1] = span(part.y, part.y + part.height, shownH);
    const out = { outWidth: u1 - u0, outHeight: v1 - v0 };
    const mirror = { horizontal: !!flip?.horizontal, vertical: !!flip?.vertical };
    if (mirror.horizontal) [u0, u1] = [shownW - u1, shownW - u0];
    if (mirror.vertical) [v0, v1] = [shownH - v1, shownH - v0];
    const [x0, x1, y0, y1] = {
      0: [u0, u1, v0, v1],
      90: [v0, v1, h - u1, h - u0],
      180: [w - u1, w - u0, h - v1, h - v0],
      270: [w - v1, w - v0, u0, u1],
    }[angle];
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, ...out, rotation: angle, flip: mirror };
  }

  // The pixels to keep for a picture shown at `target` ({ width, height }, one of them is enough)
  // at `dpi` (96: one pixel for each px; 192: twice as many). picture and crop are the sizes of the
  // picture as shown. Never more pixels than the crop has, and no side above 10,000 px.
  // { width, height, shownWidth, shownHeight, resample }, or null.
  function outputSize(picture, crop, target, dpi = 96) {
    const source = natural(crop) ?? natural(picture);
    if (!source || !positive(dpi)) return null;
    let width = positive(target?.width) ? Math.min(MAX_NATURAL, target.width) : null;
    let height = positive(target?.height) ? Math.min(MAX_NATURAL, target.height) : null;
    if (width === null && height === null) ({ width, height } = source);
    width ??= height * (source.width / source.height);
    height ??= width * (source.height / source.width);
    const shown = toLimit(width, height);
    width *= shown;
    height *= shown;
    // Pixels for each px of the shown size.
    const factor = Math.min(dpi / 96, source.width / width, source.height / height, MAX_PX / width, MAX_PX / height);
    const out = { width: px(width * factor), height: px(height * factor) };
    return {
      ...out,
      shownWidth: px(width),
      shownHeight: px(height),
      resample: out.width !== Math.round(source.width) || out.height !== Math.round(source.height),
    };
  }

  const whole = (value, max) => {
    const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.round(n)) : null;
  };

  // A length attribute as a browser reads it: the digits it starts with. null for a percentage.
  function attributePx(element, name, max) {
    const m = /^\s*\+?(\d{1,15}(?:\.\d{0,15})?)\s*(%?)/.exec(element.getAttribute(name) ?? "");
    return m && m[2] === "" ? whole(Number(m[1]), max) : null;
  }

  // A border as it is written, or null for none. A colour that lets the page through becomes the one that
  // is seen on white.
  function borderOf(border) {
    if (!positive(border?.width) || border.width < MIN_BORDER_PT || border.style === "none") return null;
    return {
      width: Math.min(MAX_BORDER_PT, Math.round(border.width * 100) / 100),
      style: BORDER_STYLES.includes(border.style) ? border.style : "solid",
      color: CS.cssText.colorOnWhite(typeof border.color === "string" ? border.color : "") ?? "#000000",
    };
  }

  // The attributes and style of an <img>. settings: { widthPx, heightPx, align: "inline" | "left"
  // | "center" | "right", wrap, border: { width, style, color }, hspace, vspace }; oldStyle is the
  // style the picture has, of which the rest is kept. The answer is { attrs, style, paragraph,
  // warnings }: an attribute that is null is taken away; paragraph is the text-align the paragraph
  // around the picture needs, null for none. A mail needs both sides: without one of them attrs
  // leaves width and height out, so that they stay as they are, and warnings has "size".
  function attributes(given, oldStyle) {
    const settings = given ?? {};
    const align = ALIGNS.includes(settings.align) ? settings.align : "inline";
    const wrap = !!settings.wrap && (align === "left" || align === "right");
    const sides = positive(settings.widthPx) && positive(settings.heightPx)
      ? [Math.min(Number.MAX_VALUE, settings.widthPx), Math.min(Number.MAX_VALUE, settings.heightPx)] : null;
    const k = sides && toLimit(...sides);
    const hspace = wrap ? whole(settings.hspace ?? HSPACE, MAX_SPACE) ?? HSPACE : null;
    const vspace = wrap ? whole(settings.vspace ?? VSPACE, MAX_SPACE) ?? VSPACE : null;
    const text = (n) => (n === null ? null : String(n));

    const kept = CS.cssText.parseDecls(typeof oldStyle === "string" ? oldStyle : "").filter((d) => !OWN_STYLE.test(d.name));
    const changes = {};
    const border = borderOf(settings.border);
    if (border) changes.border = `${CS.cssText.fmtPt(border.width)} ${border.style} ${border.color}`;
    if (wrap) {
      // hspace and vspace for Outlook, float and margin for the others.
      const v = CS.cssText.fmtPt(vspace * 0.75);
      const h = CS.cssText.fmtPt(hspace * 0.75);
      changes.float = align;
      changes.margin = `${v} ${h}`;
    }
    return {
      attrs: {
        ...(sides ? { width: text(px(sides[0] * k)), height: text(px(sides[1] * k)) } : {}),
        align: wrap ? align : null,
        hspace: text(hspace),
        vspace: text(vspace),
        // The old attribute would draw a border that the style does not have.
        border: null,
      },
      style: CS.cssText.setProps(CS.cssText.serializeDecls(kept), changes),
      paragraph: wrap || align === "inline" ? null : align,
      warnings: sides ? [] : ["size"],
    };
  }

  const styleValue = (element, name) => CS.cssText.getProp(element?.getAttribute("style") || "", name);

  // The border as the style says it; what it does not say is null.
  function borderParts(img) {
    const found = { width: null, style: null, color: null };
    for (const { name, value } of CS.cssText.parseDecls(img.getAttribute("style") || "")) {
      const m = /^border(?:-top)?(-width|-style|-color)?$/.exec(name);
      if (!m) continue;
      for (const token of CS.cssText.splitValue(value)) {
        const pt = CS.cssText.toPt(token);
        if (pt !== null) found.width = pt;
        else if (/^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i.test(token)) {
          found.style = token.toLowerCase();
        } else found.color = token;
      }
    }
    return found;
  }

  function readBorder(img) {
    const found = borderParts(img);
    if (found.style === null) {
      // The attribute, in px; a border in the style without a line style is not drawn.
      const width = CS.cssText.dropsBorder(img.getAttribute("style") || "") ? null : attributePx(img, "border", MAX_PX);
      return width ? borderOf({ width: width * 0.75, style: "solid", color: found.color ?? "" }) : null;
    }
    if (found.style === "hidden") return null;
    return borderOf({ ...found, width: found.width ?? 2.25 });
  }

  // Whether the border is the same on all sides, as far as the style says.
  function isEven(img) {
    const same = { width: true, style: true, color: true }, { colorOnWhite, toPt } = CS.cssText;
    for (const { name, value } of CS.cssText.parseDecls(img.getAttribute("style") || "")) {
      const [is, side, , part] = /^border(-(?:top|right|bottom|left))?(-(width|style|color))?$/.exec(name) ?? [];
      if (!is) continue;
      if (side) return false;
      if (part) same[part] = new Set(CS.cssText.splitValue(value).map((t) => (part === "color" ? colorOnWhite(t) : toPt(t)) ?? t.toLowerCase())).size <= 1;
      else Object.assign(same, { width: true, style: true, color: true }); // "border" says all of them anew
    }
    return same.width && same.style && same.color;
  }

  // Whether the colour the style names for the border can be read; one that names none is black.
  function isColorRead(img) {
    const { color } = borderParts(img);
    return color === null || CS.cssText.colorOnWhite(color) !== null;
  }

  // Puts a picture that has its border drawn in, { dataUrl, width, height }, in place of one with a
  // border round it. Rounded corners go: they would cut the drawn ones.
  function drawnBorder(img, { dataUrl, width, height }) {
    const changes = {};
    for (const { name } of CS.cssText.parseDecls(img.getAttribute("style") || "")) {
      if (/^border(-(width|style|color|((top|bottom)-(left|right)-)?radius))?$/.test(name)) changes[name] = null;
      else if (name === "width") changes[name] = `${width}px`;
      else if (name === "height") changes[name] = `${height}px`;
    }
    const style = CS.cssText.setProps(img.getAttribute("style") || "", changes);
    if (style) img.setAttribute("style", style);
    else img.removeAttribute("style");
    for (const name of ["border", "srcset", "sizes", "moz-do-not-send"]) img.removeAttribute(name);
    img.setAttribute("src", dataUrl);
    img.setAttribute("width", String(width));
    img.setAttribute("height", String(height));
  }

  // The margins of the style: { top, right, bottom, left }, "" where there is none.
  function marginsOf(img) {
    const sides = { top: "", right: "", bottom: "", left: "" };
    for (const { name, value } of CS.cssText.parseDecls(img.getAttribute("style") || "")) {
      if (name === "margin") {
        const t = CS.cssText.splitValue(value);
        Object.assign(sides, { top: t[0], right: t[1] ?? t[0], bottom: t[2] ?? t[0], left: t[3] ?? t[1] ?? t[0] });
      } else if (name.startsWith("margin-") && Object.hasOwn(sides, name.slice(7))) sides[name.slice(7)] = value;
    }
    return sides;
  }

  const cssPx = (value, max) => {
    const pt = CS.cssText.toPt(value ?? "");
    return pt === null ? null : whole((pt * 4) / 3, max);
  };

  // The settings an <img> shows, in the form attributes() takes; null for what is no element. A
  // side that is not written, or is a percentage, is null.
  function read(img) {
    if (!isElement(img)) return null;
    // The attribute, else the style.
    const side = (name) => attributePx(img, name, MAX_PX) || cssPx(styleValue(img, name), MAX_PX);
    const margins = marginsOf(img);
    // The distance to the text of a wrapped picture: the larger margin of the two sides, else the
    // attribute.
    const space = (one, other, name) => {
      const found = [margins[one], margins[other]].map((value) => cssPx(value, MAX_SPACE)).filter((n) => n !== null);
      return found.length ? Math.max(...found) : attributePx(img, name, MAX_SPACE) ?? 0;
    };
    const lower = (value) => String(value ?? "").toLowerCase();
    let align = [styleValue(img, "float"), img.getAttribute("align")].map(lower)
      .find((value) => value === "left" || value === "right");
    const wrap = align !== undefined;
    if (!wrap) {
      const parent = img.parentElement;
      const alone = lower(styleValue(img, "display")) === "block";
      align = alone && lower(margins.left) === "auto" && lower(margins.right) === "auto" ? "center"
        : [styleValue(parent, "text-align"), parent?.getAttribute("align")].map(lower)
          .find((value) => ALIGNS.includes(value) && value !== "inline") ?? "inline";
    }
    return {
      widthPx: side("width"),
      heightPx: side("height"),
      align,
      wrap,
      border: readBorder(img),
      hspace: wrap ? space("left", "right", "hspace") : null,
      vspace: wrap ? space("top", "bottom", "vspace") : null,
    };
  }

  const isElement = (node) => node?.nodeType === 1 && typeof node.getAttribute === "function";
  const escaped = (value) => String(value)
    .replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const oneLine = (value) => (typeof value === "string" ? value.replace(/[\s\p{Cc}]+/gu, " ").trim() : "");

  // The mark of a caption block, in data-cs-style of its table. A table that only looks like one is
  // the writer's or a layout.
  const CAPTION = "caption";
  // A font list that cannot end its declaration.
  const FAMILY = /^(?:[^;:{}()<>\\"']|"[^;:{}()<>\\"']*"|'[^;:{}()<>\\"']*')+$/;
  // The margins of a block that no text runs beside.
  const BLOCK_MARGIN = { inline: "0pt", left: "0pt auto 0pt 0pt", center: "0pt auto", right: "0pt 0pt 0pt auto" };

  // A picture with its caption: a table of one column and two rows, as wide as the picture; the table
  // has the placing. settings: { text, widthPx, align, wrap, hspace, vspace, font: { family, sizePt } },
  // the placing as attributes() takes it. text is plain text; null leaves the second cell empty, for a
  // caller that puts the old one there. picture: the HTML of the picture (cleaned), with the link round
  // it when it has one. The HTML of the block; null without a text, a width or a picture.
  function caption(given, picture) {
    const settings = given ?? {};
    const text = settings.text === null ? "" : oneLine(settings.text);
    if ((settings.text !== null && !text) || !positive(settings.widthPx) || typeof picture !== "string" || !picture) return null;
    const width = px(settings.widthPx);
    const align = ALIGNS.includes(settings.align) ? settings.align : "inline";
    // The same attributes and style as a picture that is placed so.
    const placed = attributes({ align, wrap: settings.wrap, hspace: settings.hspace, vspace: settings.vspace }, "");
    const wrap = placed.attrs.align !== null;
    const table = {
      "data-cs-style": CAPTION, cellspacing: "0", cellpadding: "0", border: "0", width: String(width),
      align: wrap || align !== "center" ? placed.attrs.align : "center",
      hspace: placed.attrs.hspace,
      vspace: placed.attrs.vspace,
      style: CS.cssText.setProps(`border-collapse: collapse; width: ${width}px`, wrap
        ? { float: align, margin: CS.cssText.getProp(placed.style, "margin") } : { margin: BLOCK_MARGIN[align] }),
    };
    const size = settings.font?.sizePt;
    const font = {
      "font-family": typeof settings.font?.family === "string" && FAMILY.test(settings.font.family) ? settings.font.family : null,
      "font-size": positive(size) && size <= 400 ? CS.cssText.fmtPt(size) : null,
    };
    const cell = (style, content) => `<tr><td width="${width}" style="${escaped(style)}">${content}</td></tr>`;
    const attrs = Object.entries(table).filter(([, value]) => value !== null)
      .map(([name, value]) => ` ${name}="${escaped(value)}"`).join("");
    return `<table${attrs}><tbody>${cell(`width: ${width}px; padding: 0pt`, picture)}${
      cell(CS.cssText.setProps(`width: ${width}px; padding: 3pt 0pt 0pt`, font), text ? escaped(text).replace(/&quot;/g, "\"") : "<br>")}</tbody></table>`;
  }

  const LINE_END = /^(br|p|div|li|h[1-6]|pre|blockquote)$/;
  function textOf(cell) {
    let out = "";
    // elements and text
    const walker = cell.ownerDocument.createTreeWalker(cell, 5);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) out += node.data;
      else if (LINE_END.test(node.localName)) out += " ";
    }
    return oneLine(out);
  }

  // The caption block a picture stands in: { table, cell, text, widthPx, align, wrap, hspace, vspace },
  // cell the one with the text; null when it stands in none. Only a table with the mark and still of
  // that form is one: two rows of one cell, the first with this picture and no text, the second
  // without a picture or a table.
  function captionOf(img) {
    if (!isElement(img) || img.localName !== "img") return null;
    const first = img.closest("td"), table = first?.closest("table");
    if (table?.getAttribute("data-cs-style") !== CAPTION || table.rows.length !== 2 || table.caption) return null;
    const [one, two] = [...table.rows].map((row) => (row.cells.length === 1 ? row.cells[0] : null));
    if (one !== first || !two || one.querySelectorAll("img, table").length !== 1 || oneLine(one.textContent)
      || two.querySelector("img, table")) return null;
    const placed = read(table), margins = marginsOf(table), auto = (side) => /^auto$/i.test(margins[side]);
    const align = placed.wrap ? placed.align
      : (table.getAttribute("align") ?? "").toLowerCase() === "center" || (auto("left") && auto("right")) ? "center"
        : auto("left") ? "right" : auto("right") ? "left" : "inline";
    return { table, cell: two, text: textOf(two), widthPx: placed.widthPx, align, wrap: placed.wrap, hspace: placed.hspace, vspace: placed.vspace };
  }

  // The size of what a data: address holds, in bytes; null for another address.
  function dataUrlBytes(url) {
    if (typeof url !== "string" || !/^data:/i.test(url)) return null;
    const comma = url.indexOf(",");
    if (comma < 0) return null;
    const head = url.slice(0, comma);
    const data = url.slice(comma + 1);
    let count = 0;
    if (/;base64$/i.test(head)) {
      for (let i = 0; i < data.length; i += 1) {
        const c = data.charCodeAt(i);
        const letter = (c | 32) >= 97 && (c | 32) <= 122;
        // Letters, digits, and + / _ -.
        if (letter || (c >= 48 && c <= 57) || c === 43 || c === 47 || c === 95 || c === 45) count += 1;
      }
      return Math.floor((count * 3) / 4);
    }
    // Percent encoded: three characters are one byte; other characters are their UTF-8 bytes.
    const isHex = (c) => (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 102);
    for (let i = 0; i < data.length; i += 1) {
      const code = data.codePointAt(i);
      count += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (code > 0xffff) i += 1;
      else if (code === 37 && isHex(data.charCodeAt(i + 1)) && isHex(data.charCodeAt(i + 2))) i += 2;
    }
    return count;
  }

  // Whether to offer to compress a picture of so many bytes that is shown at sizePx.
  function needsCompress(bytes, sizePx) {
    if (!positive(bytes)) return false;
    if (bytes > BIG_BYTES) return true;
    return bytes > SOME_BYTES && !!size(sizePx) && bytes > BYTES_PER_PIXEL * sizePx.width * sizePx.height;
  }

  // ---- links ----
  const LABEL = "[\\p{L}\\p{N}\\p{M}_-]+";
  const TAIL = "(?::\\d{1,5})?(?:[/?#][^\\s\\\\<>\"]*)?";
  const WEB = new RegExp(`^https?://(?:${LABEL}(?:\\.${LABEL})*\\.?|\\[[0-9a-f:.]+\\])${TAIL}$`, "iu");
  // Without a scheme: a name with a dot whose last part can be a domain, or the four numbers.
  const BARE = new RegExp(`^(?:(?:${LABEL}\\.)+(?=[\\p{N}_-]*\\p{L})[\\p{L}\\p{N}\\p{M}_-]{2,}|\\d{1,3}(?:\\.\\d{1,3}){3})${TAIL}$`, "iu");
  const ADDRESS = new RegExp(`^[^\\s@/:?#<>"\\\\]+@(?:${LABEL}\\.)+${LABEL}$`, "u");

  // The address a picture's link gets: "" for none, null for one that is not taken. Characters that do
  // not show (control, zero width, direction) are taken out; what comes back is taken again as it is.
  function normalizeLink(text) {
    const value = String(text ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
    if (value === "") return "";
    if (/^#[^\s<>"]+$/.test(value) || WEB.test(value)) return value;
    if (BARE.test(value)) return `https://${value}`;
    if (ADDRESS.test(value)) return `mailto:${value}`;
    const [, scheme, rest] = /^(mailto|tel):(.*)$/i.exec(value) ?? [];
    if (!scheme || /[<>"\\]/.test(rest)) return null;
    if (scheme.toLowerCase() === "tel") {
      const number = rest.replace(/\s/g, "");
      return /^[-+\d().*#;=a-z]*$/i.test(number) && /\d/.test(number) ? `tel:${number}` : null;
    }
    const [, to, query = ""] = /^([^?]*)(\?.+)?$/.exec(rest) ?? [];
    if (to === undefined || /\s/.test(to.trim()) || !(to.trim() ? to.includes("@") : query)) return null;
    return `mailto:${to.trim()}${query.trim().replace(/\s/g, "%20")}`;
  }

  CS.picture = {
    fit,
    cropRect,
    outputSize,
    attributes,
    read,
    caption,
    captionOf,
    isEven,
    isColorRead,
    drawnBorder,
    dataUrlBytes,
    needsCompress,
    normalizeLink,
  };
})((globalThis.CS = globalThis.CS || {}));
