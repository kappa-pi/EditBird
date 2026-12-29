/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose window's side of the picture window (docs/picture-window.md): answers picture-read and
// picture-apply, and registers the command picture.window, which names the picture and asks the
// background for the window. One apply is one undo step through CS.door.
// Needs engine/{css-text,sanitize,output-rules,island,picture,para}.js and
// compose/{selection,replace,commands,picture,own-window}.js; the font of Normal from styles.js.
(function (CS) {
  "use strict";
  if (CS.pictureWindow) return; // loaded a second time: one set of listeners serves

  const ATTRS = new Set(["src", "width", "height", "align", "hspace", "vspace", "border", "alt", "srcset", "sizes", "moz-do-not-send"]);
  const STYLES = /^(width|height|float|display|box-shadow|margin(-(top|right|bottom|left))?|border(-(top|right|bottom|left))?(-(width|style|color))?|border(-(top|bottom)-(left|right))?-radius)$/;
  const PARAGRAPH = ["keep", "none", "left", "center", "right", "justify"];
  const ALIGNS = ["left", "center", "right", "justify"];
  // A raster data: address. The mail program puts the file's name in it, percent-encoded.
  const RASTER = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[a-z0-9=._%'()!*~-]+)*,/i;
  const WRITTEN = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[a-z0-9=._%'()!*~-]+)*;base64,[a-z0-9+/]+={0,2}$/i;
  const PLACEHOLDER = "data:image/png;base64,AA==";
  const PARA = /^(P|DIV|H[1-6]|PRE|LI|ADDRESS|CENTER|BLOCKQUOTE|DT|DD)$/;
  const CELL = /^(BODY|TD|TH)$/;
  // blocks that stay when a table goes in: the table stands inside them
  const HOLDS_TABLE = /^(LI|DT|DD|BLOCKQUOTE|DIV|CENTER)$/;
  const MAX_BYTES = 25 * 1024 * 1024;
  const SPACE = /^[ \t\r\n]*$/;

  const records = new Map(); // token -> { family, path, src, snapshot }, the last two as digest() gives them
  // family -> what the picture has had whenever it was read, as "kind name value": the window may
  // send that back, whatever its form.
  const hadBefore = new WeakMap();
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

  const key = (kind, name, value) => `${kind} ${name} ${value}`;
  // Enough to tell two states apart, and no copy of the picture in it: a token holds one of these
  // in place of the address and the HTML, which can each be many megabytes long.
  function digest(text) {
    let a = 0x811c9dc5, b = 0;
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b + c, 0x5bd1e995) ^ (b >>> 15);
    }
    return `${text.length} ${a >>> 0} ${b >>> 0}`;
  }
  function remember(img, family) {
    const had = hadBefore.get(family) ?? new Set();
    hadBefore.set(family, had);
    // as it stands, and as the window reads it through the sanitiser
    const probe = clean(img);
    const src = probe.getAttribute("src");
    // An address in the form the window writes passes anyway: only another one is kept.
    if (src !== null && !ATTR_FORMS.src(src)) had.add(key("a", "src", src));
    probe.setAttribute("src", PLACEHOLDER);
    const through = CS.sanitize.clean(probe.outerHTML, { window, keepUrls: [], messagePictures: false }).html;
    for (const el of [probe, new DOMParser().parseFromString(through, "text/html").querySelector("img")]) {
      if (!el) continue;
      for (const { name, value } of el.attributes) if (name !== "src") had.add(key("a", name, value));
      for (const { name, value, important } of CS.cssText.parseDecls(styleOf(el))) {
        had.add(key("s", name, important ? `${value} !important` : value));
      }
    }
    had.add(key("link", "", img.closest("a[href]")?.getAttribute("href") ?? ""));
    const caption = CS.picture.captionOf(img);
    for (const name of ["hspace", "vspace"]) if (caption) had.add(key("place", name, caption[name]));
  }

  // family: the elements that have been this picture, oldest first. An undo brings an earlier one back.
  function tokenFor(img, family = []) {
    if (!family.includes(img)) family.push(img);
    remember(img, family);
    if (family.length > 40) family.shift();
    made += 1;
    const token = `${made}-${Math.random().toString(36).slice(2, 10)}`;
    records.set(token, { family, path: CS.island.pathOf(img, document.body), src: digest(img.getAttribute("src") ?? ""),
      snapshot: digest(around(img)) });
    if (records.size > 40) records.delete(records.keys().next().value);
    return token;
  }

  function find(record) {
    for (let i = record.family.length - 1; i >= 0; i -= 1) if (inBody(record.family[i])) return record.family[i];
    const there = record.path && CS.island.resolve(record.path, document.body);
    return isPicture(there) && digest(there.getAttribute("src") ?? "") === record.src ? there : null;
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
      waiting = null; // the window has it: nothing waits any longer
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
  // What the window itself writes, with the limits of its fields; what the picture had passes too.
  const MOST = { px: 10000, space: 200, radius: 500, border: 6, pt: 150, alt: 2000, caption: 500, link: 4000 };
  const MESSAGE = ["cs", "token", "attrs", "style", "paragraph", "link", "caption", "force"];
  const CAPTION = ["text", "widthPx", "align", "wrap", "hspace", "vspace"];
  const only = (object, names) => Object.keys(object).every((name) => names.includes(name));
  const whole = (value, from, to) => /^\d{1,5}$/.test(value) && Number(value) >= from && Number(value) <= to;
  const ATTR_FORMS = {
    src: (v) => WRITTEN.test(v) && CS.picture.dataUrlBytes(v) <= MAX_BYTES,
    width: (v) => whole(v, 1, MOST.px),
    height: (v) => whole(v, 1, MOST.px),
    hspace: (v) => whole(v, 0, MOST.space),
    vspace: (v) => whole(v, 0, MOST.space),
    align: (v) => /^(left|right)$/.test(v),
    alt: (v) => v.length <= MOST.alt,
  };
  const STYLE_FORMS = {
    float: (v) => /^(left|right)$/.test(v),
    margin: (v) => {
      const sides = v.split(" ");
      return sides.length <= 4 && sides.every((side) => /^(0|\d{1,3}(\.\d{1,2})?pt)$/.test(side) && parseFloat(side) <= MOST.pt);
    },
    border: (v) => {
      const found = /^(\d(?:\.\d{1,2})?)pt (?:solid|dashed|dotted|double) #[0-9a-f]{6}$/i.exec(v);
      return !!found && Number(found[1]) <= MOST.border;
    },
    "border-radius": (v) => /^\d{1,3}px$/.test(v) && parseFloat(v) <= MOST.radius,
    "box-shadow": (v) => v === "2pt 2pt 4pt #808080",
  };
  const taken = (forms, had, kind, name, value) => value === null
    || had.has(key(kind, name, value)) || (Object.hasOwn(forms, name) && forms[name](value));

  const linkTaken = (link, had) => link === null || link === "" || (typeof link === "string"
    && (had.has(key("link", "", link)) || (link.length <= MOST.link && CS.picture.normalizeLink(link) === link)));
  const isDistance = (n, name, had) => n === null || n === undefined || had.has(key("place", name, n))
    || (Number.isInteger(n) && n >= 0 && n <= MOST.space);
  const isCaption = (c, had) => c === null || c === "" || (isMap(c) && only(c, CAPTION)
    && (c.text === null || (typeof c.text === "string" && !!c.text.trim() && c.text.length <= MOST.caption))
    && Number.isFinite(c.widthPx) && c.widthPx > 0 && c.widthPx <= MOST.px
    && ["inline", "left", "center", "right"].includes(c.align)
    && isDistance(c.hspace, "hspace", had) && isDistance(c.vspace, "vspace", had));

  function valid(message, had) {
    const { attrs, style, paragraph, link, caption } = message;
    return only(message, MESSAGE)
      && isMap(attrs) && Object.entries(attrs).every(([name, value]) => ATTRS.has(name) && isValue(value)
        && taken(ATTR_FORMS, had, "a", name, value))
      && isMap(style) && Object.entries(style).every(([name, value]) => STYLES.test(name) && oneDeclaration(name, value)
        && taken(STYLE_FORMS, had, "s", name, value))
      // a new address is always one of pictures, and there is never none
      && (!Object.hasOwn(attrs, "src") || RASTER.test(attrs.src ?? ""))
      && PARAGRAPH.includes(paragraph) && linkTaken(link, had) && isCaption(caption, had);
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

  // The font of Normal, for a caption whose paragraph declares none: the style Normal once the writer
  // has changed it, else what the message declares for the text at the picture. null: nothing.
  function normalFont(img) {
    const own = CS.styles?.ownNormal() ? CS.styles.set().find((def) => def.id === "normal") : null;
    const around = CS.state.fontAt(paragraphOf(img, document.body) ?? img.parentElement);
    const family = own?.font || around.family;
    return { family: family ? CS.out.fontStack(family) : null, sizePt: own?.sizePt ?? around.sizePt };
  }
  const withNormal = (font, normal) => ({ family: font.family ?? normal.family, sizePt: font.sizePt ?? normal.sizePt });

  // A caption block round `unit`; the block is what the engine writes.
  function captionBlock(settings, unit, font) {
    const html = CS.picture.caption({ ...settings, font }, "<br>");
    if (!html) return null;
    const parsed = new DOMParser().parseFromString(html, "text/html").querySelector("table");
    const table = unit.ownerDocument.importNode(parsed, true);
    table.rows[0].cells[0].firstChild.replaceWith(unit);
    return table;
  }

  // What stands next to a node inside `root`, white space left out; null at the edge.
  function nextTo(node, root, side) {
    for (let n = node; n !== root; n = n.parentNode) {
      for (let next = n[side]; next; next = next[side]) if (!CS.island.isWs(next)) return next;
    }
    return null;
  }

  // The caption's part of a change. False when the block cannot be written. A block that is placed as it
  // was stays where the block round it puts it. outer: CS.out.sideAround() of the place of the change.
  function recaption(img, view, table, caption, paragraph, normal, outer) {
    if (table) {
      if (caption === null) return true;
      const was = CS.picture.captionOf(img), unit = unitOf(img, view), old = table.rows[1].cells[0];
      if (caption === "") {
        const p = view.ownerDocument.createElement("p");
        p.append(unit);
        if (paragraph !== "keep") align(p, paragraph);
        CS.table.clearSeat(table);
        CS.table.seatOf(table).replaceWith(p);
        return true;
      }
      const next = captionBlock(caption, unit, withNormal(fontOf(old, table), normal));
      if (!next) return false;
      if (caption.text === null) {
        const width = next.rows[1].cells[0].getAttribute("width");
        old.setAttribute("width", width);
        setStyle(old, CS.cssText.setProps(styleOf(old), { width: `${width}px` }));
        next.rows[1].cells[0].replaceWith(old);
      }
      table.replaceWith(next);
      CS.table.seat(next, { isMoved: was?.align !== caption.align, around: outer });
      return true;
    }
    if (caption.text === null) return false;
    const unit = unitOf(img, view), p = paragraphOf(img, view);
    const mark = view.ownerDocument.createTextNode("");
    const font = withNormal(fontOf(p ?? unit.parentNode, view), normal);
    unit.before(mark);
    const block = captionBlock(caption, unit, font);
    if (!block) return false;
    const inPlace = !p || (HOLDS_TABLE.test(p.nodeName) && !aloneAfter(p));
    // The break that ended the line of the picture would make an empty line behind the block. In a
    // paragraph that stays behind the block it parts the words before the picture from those after it.
    const br = p && nextTo(mark, p, "nextSibling");
    if (br && CS.island.isBr(br) && (inPlace || !nextTo(br, p, "nextSibling") || !nextTo(mark, p, "previousSibling"))) br.remove();
    if (inPlace) mark.replaceWith(block);
    else {
      mark.remove();
      if (!aloneAfter(p)) p.before(block);
      else if (p.nodeName === "P" || /^H[1-6]$/.test(p.nodeName) || p.nodeName === "PRE") p.replaceWith(block);
      else p.prepend(block);
    }
    CS.table.seat(block, { around: outer });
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
    if (!valid(message, hadBefore.get(record.family))) return fail("bad-argument");
    if (CS.island.fenceOf(img)) return fail("fence");
    if (digest(around(img)) !== record.snapshot) return fail("changed", { possible: true, token: tokenFor(img, record.family) });

    const { attrs, style, paragraph, link, caption } = message;
    const existing = CS.picture.captionOf(img)?.table ?? null;
    if (!existing && caption !== null && caption !== "" && caption.text === null) return fail("bad-argument");
    const block = existing ? CS.table.seatOf(existing) : paragraphOf(img, document.body);
    const where = block ? island(block) : lineOf(img);
    if (!where) return fail("fence");
    const [first] = where;
    // the place of the picture among all pictures: those before the target stay as they are
    const ahead = images(document.body).filter((other) => !first.contains(other)
      && first.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING).length;
    let within = -1, written = true;
    const outer = CS.out.sideAround(first);
    const normal = normalFont(img);
    const report = CS.door.replace(where, (view, map) => {
      const copy = map(img);
      if (!copy) return false;
      patch(copy, attrs, style);
      if (link !== null) relink(copy, link, view);
      const table = existing && map(existing);
      if (table || (caption !== null && caption !== "")) written = recaption(copy, view, table, caption, paragraph, normal, outer);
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
      return fail(["fence", "not-restored", "hidden-style"].includes(report.error) ? report.error : "not-applied");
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
      CS.commands.send({ cs: "picture-window" }).catch((error) => console.error(error));
      return answer(true);
    },
  });

  if (typeof document !== "undefined") {
    document.addEventListener("contextmenu", () => { menuFresh = true; }, true);
    document.addEventListener("mousedown", (event) => { if (event.button === 0) menuFresh = false; }, true);
    document.addEventListener("keydown", () => { menuFresh = false; }, true);
  }
  if (typeof browser !== "undefined") {
    browser.runtime.onMessage.addListener((message, sender) => {
      if (message?.cs !== "picture-read" && message?.cs !== "picture-apply") return undefined;
      // only the picture window of this compose window reads and changes
      return CS.fromOwnWindow(sender, "ui/picture/picture.html")
        .then((own) => (!own ? fail("gone") : message.cs === "picture-read" ? read(message) : apply(message)));
    });
  }

  CS.pictureWindow = { read, apply, bytesOf };
})((globalThis.CS = globalThis.CS || {}));
