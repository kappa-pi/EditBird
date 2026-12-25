/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose window's side of the picture window (docs/picture-window.md): answers picture-read and
// picture-apply, and registers the command picture.window, which names the picture and asks the
// background for the window. One apply is one undo step through CS.door.
// Needs engine/{css-text,sanitize,island,picture,para}.js, compose/{selection,replace,commands,picture}.js.
(function (CS) {
  "use strict";
  if (CS.pictureWindow) return; // loaded a second time: one set of listeners serves

  const ATTRS = new Set(["src", "width", "height", "align", "hspace", "vspace", "border", "alt", "srcset", "sizes", "moz-do-not-send"]);
  const STYLES = /^(width|height|float|display|box-shadow|margin(-(top|right|bottom|left))?|border(-(top|right|bottom|left))?(-(width|style|color))?|border(-(top|bottom)-(left|right))?-radius)$/;
  const PARAGRAPH = ["keep", "none", "left", "center", "right", "justify"];
  const ALIGNS = ["left", "center", "right", "justify"];
  // A raster data: address. The mail program puts the file's name in it, percent-encoded.
  const RASTER = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[a-z0-9=._%'()!*~-]+)*,/i;
  const PLACEHOLDER = "data:image/png;base64,AA==";
  const PARA = /^(P|DIV|H[1-6]|PRE|LI|ADDRESS|CENTER|BLOCKQUOTE|DT|DD)$/;
  const CELL = /^(BODY|TD|TH)$/;
  // blocks that stay when a table goes in: the table stands inside them
  const HOLDS_TABLE = /^(LI|DT|DD|BLOCKQUOTE|DIV|CENTER)$/;
  const MAX_BYTES = 25 * 1024 * 1024;
  const SPACE = /^[ \t\r\n]*$/;

  const records = new Map(); // token -> { family, path, src, snapshot }
  let made = 0;
  let waiting = null; // the picture the window was asked for
  let menuFresh = false; // the context menu was the last thing done in the message

  const isPicture = (node) => node?.nodeType === 1 && node.localName === "img";
  const inBody = (node) => !!node && node.isConnected && document.body.contains(node);
  const styleOf = (el) => el.getAttribute("style") || "";
  const images = (root) => [...root.querySelectorAll("img")];

  // ---- the picture that is meant ----

  // The one picture a range holds, or null.
  function held(range) {
    const root = range.commonAncestorContainer;
    if (range.collapsed || root.nodeType !== 1 || range.toString().trim()) return null;
    const found = images(root).filter((img) => {
      const at = [...img.parentNode.childNodes].indexOf(img);
      return range.comparePoint(img.parentNode, at) >= 0 && range.comparePoint(img.parentNode, at + 1) <= 0;
    });
    return found.length === 1 ? found[0] : null;
  }

  // The picture the caret stands against, before it or behind it.
  function beside() {
    const selection = getSelection(), node = selection.anchorNode, at = selection.anchorOffset;
    if (!node || !selection.isCollapsed) return null;
    const near = node.nodeType === 1 ? [node.childNodes[at - 1], node.childNodes[at]]
      : [at === 0 ? node.previousSibling : null, at === node.data.length ? node.nextSibling : null];
    for (let n of near) {
      if (n?.nodeName === "A" && n.children.length === 1 && SPACE.test(n.textContent)) n = n.firstElementChild;
      if (isPicture(n)) return n;
    }
    return null;
  }

  function target() {
    const clicked = menuFresh ? CS.sel.clicked() : null;
    if (isPicture(clicked) && inBody(clicked)) return clicked;
    const { ranges } = CS.sel.current();
    const found = (ranges.length ? held(CS.sel.rangeOf(ranges[0])) : null) ?? beside();
    return found && inBody(found) ? found : null;
  }

  // ---- what stands around it ----

  // A copy without the marks of the editor, which are never written out.
  function clean(node) {
    const copy = node.cloneNode(true);
    if (copy.nodeType === 1) {
      for (const el of [copy, ...copy.querySelectorAll("*")]) {
        for (const { name } of [...el.attributes]) if (name.startsWith("_moz")) el.removeAttribute(name);
      }
    }
    return copy;
  }
  const htmlOf = (node) => (node.nodeType === 1 ? clean(node).outerHTML : node.textContent);

  // The paragraph that holds a picture, below root; null in a cell or directly in root.
  function paragraphOf(img, root) {
    for (let n = img.parentNode; n && n !== root && !CELL.test(n.nodeName); n = n.parentNode) {
      if (PARA.test(n.nodeName)) return n;
    }
    return null;
  }

  // The line of loose text and inline elements a picture stands in, in a cell or in the body.
  function lineOf(img) {
    let top = img;
    while (!CELL.test(top.parentNode.nodeName)) top = top.parentNode;
    const edge = (n) => !n || CS.island.isBr(n) || CS.island.isBlock(n) || CS.island.isFence(n);
    let first = top, last = top;
    while (!edge(first.previousSibling)) first = first.previousSibling;
    while (!edge(last.nextSibling)) last = last.nextSibling;
    if (CS.island.isBr(last.nextSibling)) last = last.nextSibling;
    return [first, last];
  }

  // The picture and what is around it, as one string: the block of its caption, else its paragraph,
  // else its line.
  function around(img) {
    const block = CS.picture.captionOf(img)?.table ?? paragraphOf(img, document.body);
    const nodes = block ? [block] : CS.island.run(...lineOf(img));
    return `${CS.island.fenceOf(img) ? "quoted " : ""}${nodes.map(htmlOf).join("")}`;
  }

  // family: the elements that have been this picture, oldest first. An undo brings an earlier one back.
  function tokenFor(img, family = []) {
    if (!family.includes(img)) family.push(img);
    if (family.length > 40) family.shift();
    made += 1;
    const token = `${made}-${Math.random().toString(36).slice(2, 10)}`;
    records.set(token, { family, path: CS.island.pathOf(img, document.body), src: img.getAttribute("src"), snapshot: around(img) });
    if (records.size > 40) records.delete(records.keys().next().value);
    return token;
  }

  function find(record) {
    for (let i = record.family.length - 1; i >= 0; i -= 1) if (inBody(record.family[i])) return record.family[i];
    const there = record.path && CS.island.resolve(record.path, document.body);
    return isPicture(there) && there.getAttribute("src") === record.src ? there : null;
  }

  const fail = (error, more = {}) => ({ ok: false, error, ...more });
  function unready() {
    const plain = CS.commands.isPlainText();
    return plain === null ? fail("not-ready") : plain ? fail("plain-text") : null;
  }

  // ---- reading ----

  // The bytes as a data: address, or null. Nothing is requested for a remote picture, and the bytes of
  // a data: picture are in the address already.
  async function bytesOf(img) {
    if (!img.getAttribute("src") || /^(data|https?|ftp|wss?):/i.test(img.src)) return null;
    try {
      const blob = await (await fetch(img.src)).blob();
      if (!blob.size || blob.size > MAX_BYTES || !/^image\//.test(blob.type)) return null;
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  function paragraphAlign(img) {
    if (CS.picture.captionOf(img)) return null;
    const p = paragraphOf(img, document.body);
    if (!p) return null;
    const value = (CS.cssText.getProp(styleOf(p), "text-align") ?? p.getAttribute("align") ?? "").toLowerCase();
    return ALIGNS.includes(value) ? value : null;
  }

  async function read(message) {
    const not = unready();
    if (not) return not;
    let img, record = null;
    if (message.token !== undefined) {
      record = records.get(message.token);
      img = record && find(record);
      if (!img) return fail("gone");
    } else {
      const asked = waiting?.deref();
      img = asked && inBody(asked) ? asked : target();
      if (!img) return fail("no-picture");
    }
    const data = await bytesOf(img);
    if (!inBody(img)) return fail("gone");
    const caption = CS.picture.captionOf(img);
    const shown = img.getClientRects().length ? CS.pictureCommands.shownSize(img) : null;
    const quoted = !!CS.island.fenceOf(img);
    return {
      ok: true,
      token: tokenFor(img, record?.family),
      html: htmlOf(img),
      paragraphAlign: paragraphAlign(img),
      data,
      natural: img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null,
      shown: shown && shown.width > 0 && shown.height > 0 ? shown : null,
      link: img.closest("a[href]")?.getAttribute("href") ?? "",
      caption: caption?.text ?? "",
      place: caption ? { align: caption.align, wrap: caption.wrap, hspace: caption.hspace, vspace: caption.vspace } : null,
      quoted,
      canApply: !quoted,
      insert: false,
    };
  }

  // ---- applying ----

  const isMap = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const isValue = (value) => value === null || typeof value === "string";
  const oneDeclaration = (name, value) => {
    if (value === null) return true;
    if (typeof value !== "string") return false;
    const found = CS.cssText.parseDecls(`${name}: ${value}`);
    return found.length === 1 && found[0].name === name;
  };
  const linkTaken = (link) => !/[\p{Cc}\p{Cf}]/u.test(link)
    && (/^#[^\s<>"]+$/.test(link) || /^(https?:\/\/|mailto:|tel:)[^\s<>"\\]+$/i.test(link));
  const isDistance = (n) => n === null || n === undefined || (Number.isFinite(n) && n >= 0);
  const isCaption = (c) => c === null || c === "" || (isMap(c) && (c.text === null || (typeof c.text === "string" && !!c.text.trim()))
    && Number.isFinite(c.widthPx) && c.widthPx > 0 && typeof c.align === "string" && isDistance(c.hspace) && isDistance(c.vspace));

  function valid({ attrs, style, paragraph, link, caption }) {
    return isMap(attrs) && Object.entries(attrs).every(([name, value]) => ATTRS.has(name) && isValue(value))
      && (!Object.hasOwn(attrs, "src") || RASTER.test(attrs.src ?? ""))
      && isMap(style) && Object.entries(style).every(([name, value]) => STYLES.test(name) && oneDeclaration(name, value))
      && PARAGRAPH.includes(paragraph) && (link === null || link === "" || (typeof link === "string" && linkTaken(link)))
      && isCaption(caption);
  }

  // The attributes and style that are asked for, as the sanitiser lets them through.
  function cleaned(attrs, style) {
    const probe = document.implementation.createHTMLDocument("").createElement("img");
    probe.setAttribute("src", PLACEHOLDER);
    for (const [name, value] of Object.entries(attrs)) {
      if (value !== null && name !== "alt" && name !== "src") probe.setAttribute(name, value);
    }
    const wanted = Object.entries(style).filter(([, value]) => value !== null).map(([name, value]) => `${name}: ${value}`);
    if (wanted.length) probe.setAttribute("style", wanted.join("; "));
    const { html } = CS.sanitize.clean(probe.outerHTML, { window, keepUrls: [], messagePictures: false });
    return new DOMParser().parseFromString(html, "text/html").querySelector("img");
  }

  function patch(img, attrs, style) {
    const through = cleaned(attrs, style);
    for (const [name, value] of Object.entries(attrs)) {
      if (name === "src" || name === "alt") continue;
      if (value === null) img.removeAttribute(name);
      else if (through?.hasAttribute(name)) img.setAttribute(name, through.getAttribute(name));
    }
    if (Object.hasOwn(attrs, "alt")) {
      if (attrs.alt === null) img.removeAttribute("alt");
      else img.setAttribute("alt", attrs.alt);
    }
    if (Object.hasOwn(attrs, "src")) {
      for (const name of ["srcset", "sizes", "moz-do-not-send"]) img.removeAttribute(name);
      img.setAttribute("src", attrs.src);
    }
    if (!Object.keys(style).length) return;
    const kept = CS.cssText.parseDecls(styleOf(img)).filter((d) => !Object.hasOwn(style, d.name));
    const added = CS.cssText.parseDecls(through ? styleOf(through) : "");
    setStyle(img, CS.cssText.serializeDecls([...kept, ...added]));
  }

  function setStyle(el, style) {
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }

  // The <a> round a picture, below root, or null.
  function linkOf(img, root) {
    const a = img.closest("a");
    return a && root.contains(a) ? a : null;
  }
  const aloneIn = (el) => el.querySelectorAll("img").length === 1 && SPACE.test(el.textContent)
    && !el.querySelector("table, br:not(:last-child), hr, input");

  // Splits a link so that the picture has one of its own.
  function splitLink(a, img) {
    const part = (set) => {
      const range = a.ownerDocument.createRange();
      set(range);
      const fragment = range.extractContents();
      if (SPACE.test(fragment.textContent) && !fragment.querySelector("img, br, hr, table")) return null;
      const copy = a.cloneNode(false);
      copy.append(fragment);
      return copy;
    };
    const before = part((range) => { range.setStart(a, 0); range.setEndBefore(img); });
    if (before) a.before(before);
    const after = part((range) => { range.setStartAfter(img); range.setEnd(a, a.childNodes.length); });
    if (after) a.after(after);
  }

  function relink(img, href, view) {
    let a = linkOf(img, view);
    if (a && !aloneIn(a)) splitLink(a, img);
    if (href === "") {
      if (a) a.replaceWith(...a.childNodes);
      return;
    }
    if (!a) {
      a = img.ownerDocument.createElement("a");
      img.before(a);
      a.append(img);
    }
    a.setAttribute("href", href);
  }

  // The picture with its <a>.
  function unitOf(img, view) {
    const a = linkOf(img, view);
    if (!a) return img;
    if (!aloneIn(a)) splitLink(a, img);
    return a;
  }

  function align(el, value) {
    el.removeAttribute("align");
    setStyle(el, CS.cssText.setProps(styleOf(el), { "text-align": value === "none" ? null : value }));
  }

  // The font a block declares for its text, itself or from around it.
  function fontOf(el, root) {
    const declared = (name) => {
      for (let n = el; n && n !== root && n.nodeType === 1; n = n.parentNode) {
        const value = CS.cssText.getProp(styleOf(n), name);
        if (value) return value;
      }
      return null;
    };
    const size = CS.cssText.toPt(declared("font-size") ?? "");
    return { family: declared("font-family"), sizePt: size > 0 ? size : null };
  }

  // A caption block round `unit`; the block is what the engine writes.
  function captionBlock(settings, unit, font) {
    const html = CS.picture.caption({ ...settings, font }, "<br>");
    if (!html) return null;
    const parsed = new DOMParser().parseFromString(html, "text/html").querySelector("table");
    const table = unit.ownerDocument.importNode(parsed, true);
    table.rows[0].cells[0].firstChild.replaceWith(unit);
    return table;
  }

  // The caption's part of a change. False when the block cannot be written.
  function recaption(img, view, table, caption, paragraph) {
    if (table) {
      if (caption === null) return true;
      const unit = unitOf(img, view), old = table.rows[1].cells[0];
      if (caption === "") {
        const p = view.ownerDocument.createElement("p");
        p.append(unit);
        if (paragraph !== "keep") align(p, paragraph);
        table.replaceWith(p);
        return true;
      }
      const next = captionBlock(caption, unit, fontOf(old, table));
      if (!next) return false;
      if (caption.text === null) {
        const width = next.rows[1].cells[0].getAttribute("width");
        old.setAttribute("width", width);
        setStyle(old, CS.cssText.setProps(styleOf(old), { width: `${width}px` }));
        next.rows[1].cells[0].replaceWith(old);
      }
      table.replaceWith(next);
      return true;
    }
    if (caption.text === null) return false;
    const unit = unitOf(img, view), p = paragraphOf(img, view);
    const mark = view.ownerDocument.createTextNode("");
    const font = fontOf(p ?? unit.parentNode, view);
    unit.before(mark);
    const block = captionBlock(caption, unit, font);
    if (!block) return false;
    if (!p || (HOLDS_TABLE.test(p.nodeName) && !aloneAfter(p))) mark.replaceWith(block);
    else {
      mark.remove();
      if (!aloneAfter(p)) p.before(block);
      else if (p.nodeName === "P" || /^H[1-6]$/.test(p.nodeName) || p.nodeName === "PRE") p.replaceWith(block);
      else p.prepend(block);
    }
    return true;
  }
  // Nothing is left in the block the picture was taken out of.
  const aloneAfter = (el) => !el.querySelector("img, table, hr, input") && SPACE.test(el.textContent);

  function island(element) {
    const range = document.createRange();
    range.selectNode(element);
    const where = CS.island.of(document, range);
    return where.ok ? where.target : null;
  }

  function apply(message) {
    const not = unready();
    if (not) return not;
    const record = records.get(message.token);
    const img = record && find(record);
    if (!img) return fail("gone");
    if (!valid(message)) return fail("bad-argument");
    if (CS.island.fenceOf(img)) return fail("fence");
    if (around(img) !== record.snapshot) return fail("changed", { possible: true, token: tokenFor(img, record.family) });

    const { attrs, style, paragraph, link, caption } = message;
    const existing = CS.picture.captionOf(img)?.table ?? null;
    if (!existing && caption !== null && caption !== "" && caption.text === null) return fail("bad-argument");
    const block = existing ?? paragraphOf(img, document.body);
    const where = block ? island(block) : lineOf(img);
    if (!where) return fail("fence");
    const [first] = where;
    // the place of the picture among all pictures: those before the target stay as they are
    const ahead = images(document.body).filter((other) => !first.contains(other)
      && first.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING).length;
    let within = -1, written = true;
    const report = CS.door.replace(where, (view, map) => {
      const copy = map(img);
      if (!copy) return false;
      patch(copy, attrs, style);
      if (link !== null) relink(copy, link, view);
      const table = existing && map(existing);
      if (table || (caption !== null && caption !== "")) written = recaption(copy, view, table, caption, paragraph);
      else if (paragraph !== "keep") {
        let p = paragraphOf(copy, view);
        if (!p && paragraph !== "none") {
          p = CS.para.wrapLine([...view.childNodes]);
          CS.para.setMargins(p, { top: "0pt", bottom: "0pt" });
        }
        if (p) align(p, paragraph);
      }
      within = images(view).indexOf(copy);
      return written ? undefined : false;
    });
    if (!written) return fail("bad-argument");
    if (!report.ok) {
      if (report.error === "changed") return fail("changed", { possible: true, token: tokenFor(img, record.family) });
      return fail(["fence", "not-restored"].includes(report.error) ? report.error : "not-applied");
    }
    const now = report.unchanged ? img : images(document.body)[ahead + within];
    if (!now) return fail("gone");
    if (!report.unchanged) {
      // the picture stays the one that is meant
      const range = document.createRange();
      range.selectNode(now);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      menuFresh = false;
      waiting = new WeakRef(now);
    }
    return { ok: true, steps: report.unchanged ? 0 : 1, token: tokenFor(now, record.family) };
  }

  // ---- the ways in ----

  const answer = (ok, error = null) => ({ ok, steps: 0, notice: null, error });
  CS.commands.register("picture.window", {
    whole: true,
    run() {
      const img = target();
      if (!img) return answer(false, "no-picture");
      waiting = new WeakRef(img);
      browser.runtime.sendMessage({ cs: "picture-window" }).catch((error) => console.error(error));
      return answer(true);
    },
  });

  if (typeof document !== "undefined") {
    document.addEventListener("contextmenu", () => { menuFresh = true; }, true);
    document.addEventListener("mousedown", (event) => { if (event.button === 0) menuFresh = false; }, true);
    document.addEventListener("keydown", () => { menuFresh = false; }, true);
  }
  if (typeof browser !== "undefined") {
    browser.runtime.onMessage.addListener((message) => {
      if (message?.cs === "picture-read") return read(message);
      if (message?.cs === "picture-apply") return Promise.resolve(apply(message));
      return undefined;
    });
  }

  CS.pictureWindow = { read, apply };
})((globalThis.CS = globalThis.CS || {}));
