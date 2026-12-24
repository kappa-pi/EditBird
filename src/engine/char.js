/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.char: character formatting on a detached copy of a part of the message. Pure: the functions
// work on the element they are handed. Needs engine/{css-text,output-rules}.js.
//
// Positions are counted in units from the start of an element: one per character, one per <br> or
// <img>. They do not change when text nodes are split or elements are wrapped.
(function (CS) {
  "use strict";
  // White space directly inside these is layout of the source text, not content.
  const STRUCTURE = /^(TABLE|TBODY|THEAD|TFOOT|TR|UL|OL|DL|COLGROUP)$/;
  const UNIT = /^(BR|IMG)$/;
  // What stands inside these is never text of the message.
  const HIDDEN = /^(STYLE|SCRIPT|TEXTAREA|SELECT|OPTION|TITLE|TEMPLATE)$/i;
  // Never wrapped in a span; their content is.
  const NOT_INLINE = "p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,dl,dt,dd,table,tbody,thead,tfoot,tr,td,th,caption,blockquote,pre,hr,center,address";

  function units(node) {
    if (node.nodeType === 3) {
      const parent = node.parentNode?.nodeName || "";
      const layout = STRUCTURE.test(parent) && !/[^ \t\r\n]/.test(node.data);
      return layout || HIDDEN.test(parent) ? 0 : node.data.length;
    }
    if (node.nodeType !== 1 || HIDDEN.test(node.nodeName)) return 0;
    if (UNIT.test(node.nodeName)) return 1;
    let n = 0;
    for (const child of node.childNodes) n += units(child);
    return n;
  }

  // Units from the start of `root` to the boundary point (container, offset) inside it.
  function offsetOf(root, container, offset) {
    let n = 0;
    if (container.nodeType === 3) n = Math.min(offset, units(container));
    else for (let i = 0; i < offset && i < container.childNodes.length; i++) n += units(container.childNodes[i]);
    for (let node = container; node !== root; node = node.parentNode) {
      if (!node.parentNode) return null;
      for (let p = node.previousSibling; p; p = p.previousSibling) n += units(p);
    }
    return n;
  }

  // The boundary point n units into `root`, as [container, offset]. A point between two nodes is
  // taken at the start of the second one, or with atEnd at the end of the first.
  function pointAt(root, n, atEnd) {
    let pos = 0, fallback = null;
    const find = (el) => {
      for (const child of el.childNodes) {
        const len = units(child);
        const index = () => Array.prototype.indexOf.call(el.childNodes, child);
        if (len && (atEnd ? n > pos && n <= pos + len : n >= pos && n < pos + len)) {
          if (child.nodeType === 3) return [child, n - pos];
          if (UNIT.test(child.nodeName)) return [el, index() + (n > pos ? 1 : 0)];
          return find(child);
        }
        if (len) fallback = child.nodeType === 3 ? [child, child.data.length] : [el, index() + 1];
        pos += len;
      }
      return null;
    };
    const found = find(root);
    if (found) return found;
    if (n <= 0 || !fallback) return [root, 0];
    return fallback;
  }

  // Splits the text node that n units falls strictly inside.
  function splitAt(root, n) {
    const [node, offset] = pointAt(root, n, false);
    if (node.nodeType === 3 && offset > 0 && offset < node.data.length) node.splitText(offset);
  }

  function setStyle(el, changes) {
    const style = CS.cssText.setProps(el.getAttribute("style") || "", changes);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  const unwrap = (el) => el.replaceWith(...el.childNodes);

  // The editor marks what it inserted with _moz attributes: they are not formatting.
  const hasNoAttributes = (el) => [...el.attributes].every((a) => a.name.startsWith("_moz"));
  const isBare = (el) => (el.nodeName === "SPAN" || el.nodeName === "FONT") && hasNoAttributes(el);
  const unwrapBare = (el) => { if (isBare(el)) unwrap(el); };
  const getStyle = (el, name) => CS.cssText.getProp(el.getAttribute("style") || "", name);

  // The properties a run of characters can be given: the attribute of <font> that says the same,
  // and whether the run has to go inside a link, whose own style would win otherwise.
  const PROPS = {
    "font-size": { font: "size" },
    "font-family": { font: "face" },
    "color": { font: "color", inLinks: true },
    "background-color": { also: "background", inlineOnly: true },
  };
  const namesOf = (prop) => [prop, PROPS[prop].also].filter(Boolean);
  function carries(el, prop) {
    const { font, inlineOnly } = PROPS[prop];
    if (inlineOnly && el.matches(NOT_INLINE)) return false;
    return namesOf(prop).some((name) => getStyle(el, name) !== null) || (!!font && el.nodeName === "FONT" && el.hasAttribute(font));
  }
  function strip(el, prop) {
    if (!carries(el, prop)) return;
    setStyle(el, Object.fromEntries(namesOf(prop).map((name) => [name, null])));
    if (PROPS[prop].font && el.nodeName === "FONT") el.removeAttribute(PROPS[prop].font);
    unwrapBare(el);
  }

  const hasText = (node) => (node.nodeType === 3 ? units(node) > 0 : node.nodeType === 1 && [...node.childNodes].some(hasText));
  const isInline = (node) => node.nodeType === 3
    || (node.nodeType === 1 && !node.matches(NOT_INLINE) && !node.querySelector(NOT_INLINE));
  const holdsLink = (node) => node.nodeType === 1 && (node.matches("a[href]") || !!node.querySelector("a[href]"));

  const isLayout = (node) => node.nodeType === 3 && !/[^ \t\r\n]/.test(node.data);
  const holdsBlock = (el) => [...el.children].some((child) => child.matches(NOT_INLINE));

  // Takes the line breaks off both ends of a run. False when there is nothing in it to format.
  function trimRun(run, parent) {
    while (run.length && run[run.length - 1].nodeName === "BR") run.pop(); // the <br> that ends the line stays outside
    while (run.length && run[0].nodeName === "BR") run.shift();
    return run.some(hasText) && !(run.every(isLayout) && holdsBlock(parent)); // not the line break between two paragraphs
  }
  function wrapRun(run, tag) {
    const el = run[0].ownerDocument.createElement(tag);
    run[0].before(el);
    el.append(...run);
    return el;
  }

  function styleRun(run, prop, value, parent) {
    if (!trimRun(run, parent)) return;
    const target = run.length === 1 && run[0].nodeName === "SPAN" ? run[0] : wrapRun(run, "span");
    for (const inner of [...target.querySelectorAll("*")]) strip(inner, prop);
    setStyle(target, { [prop]: value });
  }

  function styleWithin(el, pos, from, to, prop, value) {
    let run = [];
    const flush = () => { if (run.length) styleRun(run, prop, value, el); run = []; };
    const loose = STRUCTURE.test(el.nodeName);
    for (const child of [...el.childNodes]) {
      const len = units(child);
      const inside = len > 0 ? pos >= from && pos + len <= to : run.length > 0 && pos < to;
      if (inside && !loose && isInline(child) && !(PROPS[prop].inLinks && holdsLink(child))) run.push(child);
      else {
        flush();
        if (child.nodeType === 1 && len > 0 && pos < to && pos + len > from) styleWithin(child, pos, from, to, prop, value);
      }
      pos += len;
    }
    flush();
  }

  // Gives the units from `from` to `to` inside `root` one character property. A span that is covered
  // whole gets it in its own style; other covered content is wrapped in one.
  function setRun(root, from, to, prop, value) {
    if (!value || to <= from) return false;
    splitAt(root, to);
    splitAt(root, from);
    styleWithin(root, 0, from, to, prop, value);
    root.normalize();
    return true;
  }
  const setSize = (root, from, to, pt) => setRun(root, from, to, "font-size", CS.cssText.fmtPt(pt));

  // Lines through or under the text. They are not inherited: a child cannot take them away.
  const LINE_TAGS = { "line-through": /^(S|STRIKE|DEL)$/, underline: /^(U|INS)$/ };
  const LINE_PROPS = ["text-decoration", "text-decoration-line"];
  const lineWords = (el, prop) => CS.cssText.splitValue(CS.cssText.getProp(el.getAttribute("style") || "", prop) || "");
  const drawsLine = (el, line) => LINE_TAGS[line].test(el.nodeName) || LINE_PROPS.some((p) => lineWords(el, p).includes(line));
  const withLine = (el, line) => [...lineWords(el, "text-decoration").filter((w) => w !== "none"), line].join(" ");
  function dropLine(el, line) {
    const changes = {};
    for (const p of LINE_PROPS) {
      const words = lineWords(el, p);
      if (words.includes(line)) changes[p] = words.filter((w) => w !== line).join(" ") || null;
    }
    if (Object.keys(changes).length) setStyle(el, changes);
  }

  // ---- taking formatting away ----
  // A rule says what goes: has(el, whole) (whole: the element is covered whole), strip(el) takes it
  // from the element, gone(el) says that nothing is left of the element then, shell(el) is an empty
  // element that still has what el loses. overLinks: that element may go round a link.
  const shellWith = (el, names) => {
    const shell = el.ownerDocument.createElement("span");
    setStyle(shell, Object.fromEntries(names.map((name) => [name, getStyle(el, name)])));
    return shell;
  };

  // What a <font> says, as CSS.
  const FONT_PT = [7.5, 10, 12, 13.5, 18, 24, 36]; // size 1 to 7
  const FONT_CSS = {
    "font-size"(el) {
      const m = /^\s*([+-]?)(\d+)/.exec(el.getAttribute("size") || "");
      if (!m) return null;
      const n = m[1] ? 3 + Number(m[1] + m[2]) : Number(m[2]);
      return CS.cssText.fmtPt(FONT_PT[Math.min(7, Math.max(1, n)) - 1]);
    },
    "font-family": (el) => (el.getAttribute("face") ? CS.out.fontStack(el.getAttribute("face")) : null),
    "color": (el) => CS.cssText.normalizeColor((el.getAttribute("color") || "").trim().replace(/^(?=[0-9a-f]{6}$)/i, "#")),
  };
  // An empty copy of an element that is split, for its other part: <font> and <strike> become a span.
  function partOf(el) {
    const strikes = LINE_TAGS["line-through"].test(el.nodeName);
    if (el.nodeName !== "FONT" && !strikes) return el.cloneNode(false);
    const span = el.ownerDocument.createElement("span");
    const style = strikes ? { "text-decoration": withLine(el, "line-through") } : {};
    if (!strikes) for (const prop of Object.keys(FONT_CSS)) if (getStyle(el, prop) === null) style[prop] = FONT_CSS[prop](el);
    span.setAttribute("style", el.getAttribute("style") || "");
    setStyle(span, style);
    return span;
  }

  // One property of PROPS.
  const propRule = (prop) => ({
    has: (el) => carries(el, prop),
    strip(el) {
      setStyle(el, Object.fromEntries(namesOf(prop).map((name) => [name, null])));
      if (PROPS[prop].font && el.nodeName === "FONT") el.removeAttribute(PROPS[prop].font);
    },
    gone: isBare,
    shell(el) {
      const shell = shellWith(el, namesOf(prop));
      if (el.nodeName === "FONT" && FONT_CSS[prop] && !shell.hasAttribute("style")) setStyle(shell, { [prop]: FONT_CSS[prop](el) });
      return shell;
    },
  });

  // All character formatting. Links and pictures stay. A block keeps its shading and alignment.
  const FORMAT_TAGS = /^(B|STRONG|I|EM|U|INS|S|STRIKE|DEL|SUB|SUP|BIG|SMALL|TT|CODE|MARK|FONT)$/;
  const BLOCK_PROPS = ["color", "font", "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "text-decoration", "text-decoration-line", "text-decoration-color", "text-decoration-style", "letter-spacing", "text-transform"];
  const INLINE_PROPS = [...BLOCK_PROPS, "background", "background-color", "vertical-align"];
  const charProps = (el) => (el.matches(NOT_INLINE) ? BLOCK_PROPS : INLINE_PROPS).filter((name) => getStyle(el, name) !== null);
  const clearRule = {
    has: (el) => FORMAT_TAGS.test(el.nodeName) || charProps(el).length > 0,
    strip(el) {
      const names = charProps(el);
      if (names.length) setStyle(el, Object.fromEntries(names.map((name) => [name, null])));
    },
    gone: (el) => FORMAT_TAGS.test(el.nodeName) || isBare(el),
    shell: (el) => (FORMAT_TAGS.test(el.nodeName) ? partOf(el) : shellWith(el, charProps(el))),
  };

  // What `shell` still adds inside `node`, which may set the same itself; null when nothing.
  function narrow(shell, node) {
    const format = Object.values(FORMATS).find((f) => f.inherited && f.tags.test(shell.nodeName));
    if (format && says(node, format) !== null) return null;
    if (!shell.hasAttribute("style")) return shell;
    const own = CS.cssText.parseDecls(node.getAttribute("style") || "").map((d) => d.name);
    if (node.matches("a[href]")) own.push("color"); // a link shows its own colour
    const twice = CS.cssText.parseDecls(shell.getAttribute("style")).map((d) => d.name).filter((name) => own.includes(name));
    if (!twice.length) return shell;
    const less = shell.cloneNode(false);
    setStyle(less, Object.fromEntries(twice.map((name) => [name, null])));
    return hasNoAttributes(less) ? null : less;
  }

  // Puts what an element loses round everything in `node`; rows and list items get it inside.
  function pushInto(node, shell) {
    const left = narrow(shell, node);
    if (!left) return;
    if (STRUCTURE.test(node.nodeName)) {
      for (const child of [...node.children]) pushInto(child, left);
    } else if (hasText(node)) {
      const inner = left.cloneNode(false);
      inner.append(...node.childNodes);
      node.append(inner);
    }
  }

  // An element that is covered in part hands what it loses, `shell`, down to what is not covered.
  function handDown(el, pos, from, to, shell, overLinks) {
    if (isBare(shell)) return; // nothing that a style can say
    let run = [];
    const flush = () => {
      if (run.some(hasText) && !(run.every(isLayout) && holdsBlock(el))) {
        const wrap = shell.cloneNode(false);
        run[0].before(wrap);
        wrap.append(...run);
      }
      run = [];
    };
    for (const child of [...el.childNodes]) {
      const len = units(child);
      const outside = len > 0 ? pos + len <= from || pos >= to : run.length > 0;
      if (outside && !STRUCTURE.test(el.nodeName) && isInline(child) && (overLinks || !holdsLink(child))) run.push(child);
      else {
        flush();
        if (child.nodeType === 1 && len > 0 && !(pos >= from && pos + len <= to)) {
          if (outside) pushInto(child, shell);
          else {
            const left = narrow(shell, child);
            if (left) handDown(child, pos, from, to, left, overLinks);
          }
        }
      }
      pos += len;
    }
    flush();
  }

  function freeWithin(el, pos, from, to, rule) {
    for (const child of [...el.childNodes]) {
      const len = units(child);
      if (child.nodeType === 1 && len > 0 && pos < to && pos + len > from) {
        const whole = pos >= from && pos + len <= to, had = rule.has(child, whole);
        if (had) {
          if (!whole) handDown(child, pos, from, to, rule.shell(child), rule.overLinks);
          rule.strip(child);
        }
        freeWithin(child, pos, from, to, rule);
        if (had && rule.gone(child)) unwrap(child);
        else if (had && rule.plain) rule.plain(child);
      }
      pos += len;
    }
  }

  function free(root, from, to, rule) {
    if (to <= from) return false;
    splitAt(root, to);
    splitAt(root, from);
    freeWithin(root, 0, from, to, rule);
    root.normalize();
    return true;
  }
  // <mark> highlights by its name alone. As a span with that colour the rules above see it.
  function unmark(mark) {
    const span = mark.ownerDocument.createElement("span");
    for (const a of mark.attributes) span.setAttribute(a.name, a.value);
    if (!namesOf("background-color").some((name) => getStyle(span, name) !== null)) setStyle(span, { "background-color": "#ffff00" });
    span.append(...mark.childNodes);
    mark.replaceWith(span);
    return span;
  }
  // Takes one property away from the units from `from` to `to`.
  function dropRun(root, from, to, prop) {
    if (prop === "background-color" && to > from) {
      for (const mark of [...root.querySelectorAll("mark")]) {
        const at = offsetOf(root, mark, 0);
        if (at < to && at + units(mark) > from) unmark(mark);
      }
    }
    return free(root, from, to, propRule(prop));
  }
  const clear = (root, from, to) => free(root, from, to, clearRule);
  // ---- the toggles ----
  // tag: what is written; without one a span that draws the line. tags, prop, on: what is read, also
  // from other programs. by: elements that show it by themselves. inherited: a child can switch it
  // off with "normal"; the others hold for everything inside. other: the format that goes for it.
  const FORMATS = {
    bold: { tag: "b", tags: /^(B|STRONG)$/, prop: "font-weight", on: /^(bold|bolder|[6-9]\d\d|1000)$/i, by: /^(H[1-6]|TH)$/, inherited: true },
    italic: { tag: "i", tags: /^(I|EM)$/, prop: "font-style", on: /^(italic|oblique.*)$/i, by: /^(ADDRESS|CITE|DFN|VAR)$/, inherited: true },
    underline: { tag: "u", tags: LINE_TAGS.underline, line: "underline" },
    strike: { tag: null, tags: LINE_TAGS["line-through"], line: "line-through" },
    sub: { tag: "sub", tags: /^SUB$/, prop: "vertical-align", on: /^sub$/i, other: "sup" },
    sup: { tag: "sup", tags: /^SUP$/, prop: "vertical-align", on: /^super$/i, other: "sub" },
  };
  // What the element itself says about a format: true, false, or null when it says nothing.
  function says(el, f) {
    if (f.line) return drawsLine(el, f.line) || null;
    const value = getStyle(el, f.prop);
    if (!f.inherited) return el.matches(NOT_INLINE) ? null : (value === null ? f.tags.test(el.nodeName) : f.on.test(value)) || null;
    if (value !== null && !/^(inherit|unset)$/i.test(value)) return f.on.test(value);
    const short = getStyle(el, "font"); // font: italic bold 12pt Arial
    if (short !== null) return CS.cssText.splitValue(short).some((word) => f.on.test(word));
    return f.tags.test(el.nodeName) || !!f.by?.test(el.nodeName) || null;
  }

  // What has to go. off: the format, also a line that a block draws; bold and italic of a block stay,
  // the text inside is set to normal. on: whatever the elements covered whole say, and a "normal".
  const formatRule = (f, on) => ({
    overLinks: true,
    has(el, whole = true) {
      if (el.matches(NOT_INLINE) && (on || !f.line)) return false;
      const own = f.tags.test(el.nodeName) || (f.line ? drawsLine(el, f.line) : getStyle(el, f.prop) !== null && (f.inherited || f.on.test(getStyle(el, f.prop))));
      return own && (!on || whole || says(el, f) === false);
    },
    strip(el) {
      if (f.line) dropLine(el, f.line);
      else setStyle(el, { [f.prop]: null });
    },
    gone: (el) => isBare(el) || (f.tags.test(el.nodeName) && hasNoAttributes(el)),
    plain(el) { // <b style="color: ...">: the rest as a span
      if (!f.tags.test(el.nodeName)) return;
      const span = el.ownerDocument.createElement("span");
      for (const a of el.attributes) span.setAttribute(a.name, a.value);
      span.append(...el.childNodes);
      el.replaceWith(span);
    },
    shell(el) {
      const doc = el.ownerDocument;
      if (says(el, f) !== false && f.tag) return doc.createElement(/^(STRONG|EM)$/.test(el.nodeName) ? el.nodeName : f.tag);
      const span = doc.createElement("span");
      setStyle(span, f.line ? { "text-decoration": f.line } : { [f.prop]: "normal" });
      return span;
    },
  });

  // Writes the format round a run; a run that is one coloured or sized span gets it inside, so that
  // a line has the colour of its text.
  function formatRun(all, f, on, parent) {
    let run = all;
    if (!trimRun(run, parent)) return null;
    const tag = on && f.tag;
    while (run.length === 1 && (run[0].nodeName === "FONT" || (tag && run[0].nodeName === "SPAN"))) {
      run = [...run[0].childNodes];
      if (!trimRun(run, run[0].parentNode)) return null;
    }
    if (tag) return wrapRun(run, tag);
    const span = run.length === 1 && run[0].nodeName === "SPAN" ? run[0] : wrapRun(run, "span");
    setStyle(span, f.line ? { "text-decoration": withLine(span, f.line) } : { [f.prop]: "normal" });
    return span;
  }
  // has: whether what surrounds the children of `el` shows the format.
  function formatWithin(el, pos, from, to, f, on, has, made) {
    let run = [];
    const flush = () => {
      const written = run.length ? formatRun(run, f, on, el) : null;
      if (written) made.push(written);
      run = [];
    };
    const decides = (node) => f.inherited && node.nodeType === 1 && [node, ...node.querySelectorAll("*")].some((n) => says(n, f) !== null);
    for (const child of [...el.childNodes]) {
      const len = units(child);
      const inside = has !== on && (len > 0 ? pos >= from && pos + len <= to : run.length > 0 && pos < to);
      if (inside && !STRUCTURE.test(el.nodeName) && isInline(child) && !decides(child)) run.push(child);
      else {
        flush();
        if (child.nodeType === 1 && len > 0 && pos < to && pos + len > from) {
          const own = says(child, f);
          formatWithin(child, pos, from, to, f, on, own === null || (has && !f.inherited) ? has : own, made);
        }
      }
      pos += len;
    }
    flush();
  }
  // Joins an element with an equal one beside it: <b>a</b><b>b</b>.
  function join(el) {
    const equal = (n) => n && n.nodeName === el.nodeName && (n.getAttribute("style") || "") === (el.getAttribute("style") || "")
      && [n, el].every((x) => [...x.attributes].every((a) => a.name === "style" || a.name.startsWith("_moz")));
    if (!el.parentNode) return;
    if (equal(el.nextSibling)) {
      el.append(...el.nextSibling.childNodes);
      el.nextSibling.remove();
    }
    if (equal(el.previousSibling)) {
      el.previousSibling.append(...el.childNodes);
      el.remove();
    }
  }

  // Gives the units from `from` to `to` a format of FORMATS, or takes it away. has: whether what
  // surrounds `root` shows it. Where only a block shows bold or italic, off is written as "normal",
  // and on takes that away again.
  function setFormat(root, from, to, name, on, has = false) {
    const f = FORMATS[name];
    if (!f || to <= from) return false;
    splitAt(root, to);
    splitAt(root, from);
    if (on && f.other) freeWithin(root, 0, from, to, formatRule(FORMATS[f.other], false));
    freeWithin(root, 0, from, to, formatRule(f, on));
    const made = [];
    if (on || f.inherited) formatWithin(root, 0, from, to, f, on, has, made);
    made.forEach(join);
    root.normalize();
    return true;
  }
  // The line that a cell or block draws by its own style: whether it does, and without it.
  const drawsOwn = (el, name) => !!FORMATS[name].line && drawsLine(el, FORMATS[name].line);
  const dropOwnLine = (el, name) => { if (drawsOwn(el, name)) dropLine(el, FORMATS[name].line); };

  // The element's own formatting, for a cell that is selected whole.
  const clearOwn = (el) => clearRule.strip(el);
  const dropOwn = (el, prop) => { if (carries(el, prop)) propRule(prop).strip(el); };
  const hasCharFormat = (el) => charProps(el).length > 0;

  // Takes the rule's formatting away for text typed into an empty span: the inline elements that
  // have it are split at the span, and what else they carry is put round the span again. A link is
  // not split. "none": nothing up to the root has it; "block": a whole block has it, which stays as
  // it is, and so does the text; else "done". pastBlock: the elements inside such a block that have it
  // are split all the same: "done-block".
  function splitOut(span, root, rule, pastBlock = false) {
    let top = null, inLink = false, block = false;
    for (let n = span.parentNode; n && n !== root; n = n.parentNode) {
      if (n.nodeType !== 1) continue;
      if (n.matches("a[href]")) inLink = true;
      if (!rule.has(n)) continue;
      if (n.matches(NOT_INLINE)) block = true;
      else if (!inLink && !(pastBlock && block)) top = n;
    }
    const own = rule.has(span);
    if (!own && (!top || (block && !pastBlock))) return block ? "block" : "none";
    if (block && !pastBlock) top = null;
    if (own) rule.strip(span);
    for (let inner = span; top && inner !== top && top.contains(inner);) {
      const p = inner.parentNode, right = partOf(p), shell = partOf(p);
      while (inner.nextSibling) right.append(inner.nextSibling);
      p.after(inner);
      if (right.hasChildNodes()) inner.after(right);
      unwrapBare(right);
      if (rule.has(shell)) rule.strip(shell);
      if (!rule.gone(shell)) {
        inner.after(shell);
        shell.append(inner);
        inner = shell;
      }
      if (!p.hasChildNodes()) p.remove();
      if (p === top) break;
    }
    return block && pastBlock ? "done-block" : "done";
  }
  function dropAtCaret(span, root, prop) {
    if (prop === "background-color") {
      for (let n = span.parentNode; n && n !== root; n = n.parentNode) if (n.nodeName === "MARK") n = unmark(n);
    }
    return splitOut(span, root, propRule(prop));
  }
  const clearAtCaret = (span, root) => splitOut(span, root, clearRule, true);

  // Gives text typed into the empty span a format of FORMATS, or takes it away.
  function typeFormat(span, root, name, on) {
    const f = FORMATS[name];
    if (on) {
      if (f.other) typeFormat(span, root, f.other, false);
      if (f.line && !f.tag) setStyle(span, { "text-decoration": withLine(span, f.line) });
      else wrapRun([span], f.tag);
      return "done";
    }
    const result = splitOut(span, root, formatRule(f, false));
    for (let n = span.parentNode; f.inherited && n && n !== root; n = n.parentNode) {
      const own = n.nodeType === 1 ? says(n, f) : null;
      if (own) setStyle(span, { [f.prop]: "normal" });
      if (own !== null) break;
    }
    return result;
  }
  // An empty span without a style is not left in the message. Returns where the caret goes instead:
  // the empty element round it, or [node, offset].
  function leaveSpan(span) {
    const parent = span.parentNode, prev = span.previousSibling, next = span.nextSibling;
    const place = prev?.nodeType === 3 ? [prev, prev.data.length] : next?.nodeType === 3 ? [next, 0] : [parent, Array.prototype.indexOf.call(parent.childNodes, span)];
    span.remove();
    return parent.hasChildNodes() || parent.matches(NOT_INLINE) || !parent.parentNode ? place : parent;
  }

  // ---- letter case ----
  // Greek writes capitals without accent marks; the initial of a word or sentence keeps them. A vowel
  // that followed an accented one gets a diaeresis, and the word for "or" keeps its accent.
  // (toLocaleUpperCase("el") of the editor's JavaScript engine does none of this.)
  function upper(text) {
    let hiatus = -1; // where a letter follows an accented vowel
    return text.replace(/\p{Script=Greek}\p{M}*/gu, (letter, at) => {
      const marked = letter.normalize("NFD");
      const alone = !/\p{L}/u.test(text[at - 1] || "") && !/\p{L}/u.test(text[at + letter.length] || "");
      const accented = /[\u0300\u0301\u0342]/.test(marked);
      if (alone && accented && /^[\u03b7\u0397]/.test(marked)) return letter;
      let plain = marked.replace(/[\u0300\u0301\u0313\u0314\u0342]/g, "");
      if (at === hiatus && !accented && /^[\u03b9\u03c5\u0399\u03a5]/.test(plain) && !plain.includes("\u0308")) plain += "\u0308";
      hiatus = accented && /^[\u03b1\u03b5\u03b7\u03bf\u03c5\u0391\u0395\u0397\u039f\u03a5]/.test(marked) ? at + letter.length : -1;
      return plain.normalize("NFC");
    }).toUpperCase();
  }
  const initial = (s) => s.toUpperCase();
  const CASES = {
    upper,
    lower: (s) => s.toLowerCase(), // the last sigma of a word comes out as such
    sentence: (s) => s.toLowerCase().replace(
      /(^\s*|[.!?\u2026]["'\u00bb\u201d)\]]*\s+|(?<=[\u0370-\u03ff\u1f00-\u1fff])[;\u037e]\s+)(["'\u00ab\u201c([]*)(\p{L})/gu,
      (all, gap, open, letter) => gap + open + initial(letter)),
    title: (s) => s.toLowerCase().replace(/(\p{L})([\p{L}\p{M}\p{N}'\u2019]*)/gu, (all, first, rest) => initial(first) + rest),
    toggle(s) {
      const low = s.toLowerCase(), up = upper(s);
      if (low.length !== s.length || up.length !== s.length) return [...s].map((c) => (c === c.toLowerCase() ? upper(c) : c.toLowerCase())).join("");
      return Array.from({ length: s.length }, (_, i) => (s[i] === low[i] ? up[i] : low[i])).join("");
    },
  };

  // The text nodes of each line, each with its place in units from the start of `root`.
  function linesOf(root) {
    const lines = [[]];
    let pos = 0;
    const walk = (el) => {
      for (const child of el.childNodes) {
        if (child.nodeType === 3) {
          if (units(child)) lines[lines.length - 1].push([child, pos]);
          pos += units(child);
        } else if (child.nodeType === 1) {
          const ends = child.nodeName === "BR" || child.matches(NOT_INLINE);
          if (ends) lines.push([]);
          if (UNIT.test(child.nodeName)) pos += 1;
          else walk(child);
          if (ends) lines.push([]);
        }
      }
    };
    walk(root);
    return lines;
  }
  // The word round the point `at`, or that touches it, as [from, to] in units; null when there is none.
  function wordAt(root, at) {
    for (const line of linesOf(root)) {
      const place = (off, atEnd) => { // an offset in the text of the line, in units
        for (const [node, start] of line) {
          if (off < node.data.length || (atEnd && off === node.data.length)) return start + off;
          off -= node.data.length;
        }
        return null;
      };
      for (const m of line.map(([node]) => node.data).join("").matchAll(/[\p{L}\p{M}\p{N}'\u2019]+/gu)) {
        const from = place(m.index, false), to = place(m.index + m[0].length, true);
        if (from <= at && at <= to && /\p{L}/u.test(m[0])) return [from, to];
      }
    }
    return null;
  }

  // Changes the letters from `from` to `to`; a whole line decides what starts a word or sentence.
  function changeCase(root, from, to, mode) {
    const convert = CASES[mode];
    if (!convert) return false;
    for (const line of linesOf(root)) {
      const text = line.map(([node]) => node.data).join(""), whole = convert(text);
      let off = 0;
      for (const [node, start] of line) {
        const data = node.data, a = Math.max(0, from - start), b = Math.min(data.length, to - start);
        if (a < b) {
          const piece = whole.length === text.length ? whole.slice(off + a, off + b) : convert(data.slice(a, b));
          if (piece !== data.slice(a, b)) node.data = data.slice(0, a) + piece + data.slice(b);
        }
        off += data.length;
      }
    }
    return true;
  }

  // ---- size steps ----
  const SIZE_STEPS = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
  // The next step above or below `pt`; `pt` itself beyond the end of the list.
  function stepSize(pt, up) {
    const next = up ? SIZE_STEPS.find((s) => s > pt + 0.05) : SIZE_STEPS.filter((s) => s < pt - 0.05).pop();
    return next === undefined ? pt : next;
  }

  // An empty span at the boundary point, for text typed next. An empty span that is already there is
  // used again. Returns the span, or null where none can stand.
  function emptySpan(root, container, offset) {
    if (container.nodeName === "SPAN" && !units(container)) return container;
    if (STRUCTURE.test(container.nodeName)) return null; // not between rows or list items
    const span = root.ownerDocument.createElement("span");
    if (container.nodeType === 1 && !UNIT.test(container.nodeName)) container.insertBefore(span, container.childNodes[offset] || null);
    else if (container.nodeType !== 3 || offset <= 0) container.before(span);
    else {
      if (offset < container.data.length) container.splitText(offset);
      container.after(span);
    }
    return span;
  }

  // The outermost element from the node up to `root` that draws the line, or null.
  function lineOf(node, root, line) {
    let found = null;
    for (let n = node; n && n !== root; n = n.parentNode) if (n.nodeType === 1 && drawsLine(n, line)) found = n;
    return found;
  }

  // Strikes the text typed into an empty span, or stops it. Returns what splitOut returns.
  const toggleStrike = (span, root) => typeFormat(span, root, "strike", !lineOf(span, root, "line-through"));

  // An empty span that this file wrote and nobody typed into.
  function isLeftover(el) {
    return el.nodeName === "SPAN" && !el.hasChildNodes() && [...el.attributes].every((a) => a.name === "style" || a.name.startsWith("_moz"))
      && CS.cssText.parseDecls(el.getAttribute("style") || "").every((d) => d.name in PROPS || LINE_PROPS.includes(d.name));
  }

  // Gives an empty span a property.
  function propSpan(span, prop, value) {
    setStyle(span, { [prop]: value });
    return "done";
  }
  const sizeSpan = (span, pt) => propSpan(span, "font-size", CS.cssText.fmtPt(pt));

  CS.char = {
    units, offsetOf, pointAt, setRun, setSize, setFormat, drawsOwn, dropOwnLine, propSpan, sizeSpan, emptySpan, leaveSpan, isBare,
    typeFormat, toggleStrike, isLeftover, dropRun, dropOwn, dropAtCaret, clear, clearOwn, clearAtCaret, hasCharFormat, wordAt, changeCase, stepSize,
  };
})((globalThis.CS = globalThis.CS || {}));
