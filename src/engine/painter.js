/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.painter: the format painter. pick() reads the format at a point as plain data, apply() puts it
// on a range of a detached copy, machine says what a click, a selection or Esc does. Pure: no
// window, no timers. The rules are listed in docs/painter.md.
// Needs engine/{css-text,output-rules,island,char,para}.js loaded first, and style.js for a style set.
(function (CS) {
  "use strict";

  const MARKER = "data-cs-style";
  const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
  const RESERVED = new Set(["table-header", "box", "constructor", "prototype"]);
  const FONT_NAME = /^[\p{L}\p{M}\p{N}_. -]{1,100}$/u;
  const CSS_WIDE = /^(inherit|initial|unset|revert|revert-layer|default)$/i;
  const INHERIT = /^(inherit|unset|revert|revert-layer)$/i;
  const NOT_INLINE = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "dl", "dt", "dd", "table", "tbody", "thead",
    "tfoot", "tr", "td", "th", "caption", "blockquote", "pre", "hr", "center", "address", "body"]);
  const ALIGNMENTS = ["left", "center", "right", "justify"];
  const SCRIPTS = ["sub", "sup", "none"];
  const CHAR_FIELDS = ["font", "sizePt", "bold", "italic", "underline", "strike", "script", "color", "highlight"];
  // What a format says of a field that nobody declares: painting it takes the declaration away and
  // writes nothing, as the value would be the look of the window the message is written in.
  const DEFAULT = "default";
  const HAS_DEFAULT = new Set(["font", "sizePt", "color", "align", "spaceBeforePt", "spaceAfterPt", "indentLeftPt", "indentRightPt", "firstLinePt"]);
  // The base for pick that says so: text that nobody formats.
  const UNDECLARED = Object.freeze({
    font: DEFAULT, sizePt: DEFAULT, bold: false, italic: false, underline: false, strike: false, script: "none", color: DEFAULT, highlight: "none",
    para: Object.freeze({
      align: DEFAULT, lineSpacing: "normal", spaceBeforePt: DEFAULT, spaceAfterPt: DEFAULT,
      indentLeftPt: DEFAULT, indentRightPt: DEFAULT, firstLinePt: DEFAULT,
    }),
  });
  const PARA_FIELDS = ["align", "lineSpacing", "spaceBeforePt", "spaceAfterPt", "indentLeftPt", "indentRightPt", "firstLinePt", "styleId"];
  const NUMBERS = {
    sizePt: [1, 400], spaceBeforePt: [0, 400], spaceAfterPt: [0, 400], indentLeftPt: [0, 1000],
    indentRightPt: [0, 1000], firstLinePt: [-1000, 1000],
  };

  const round = (n) => Number(n.toFixed(2));
  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const isId = (value) => typeof value === "string" && ID.test(value) && !RESERVED.has(value);
  const isBlockLevel = (el) => NOT_INLINE.has(el.localName);
  const inside = (value, [low, high]) => (Number.isFinite(value) && value >= low && value <= high ? round(value) : null);

  // ---- a format as data --------------------------------------------------------

  // "normal": the line spacing of the font, for a paragraph that is to lose its own.
  function lineSpacingOf(value) {
    if (value === "normal") return value;
    if (typeof value === "number") return value >= 0.5 && value <= 10 ? round(value) : null;
    if (!isObject(value) || Object.keys(value).join() !== "exactPt") return null;
    const pt = value.exactPt;
    return typeof pt === "number" && pt >= 1 && pt <= 400 ? { exactPt: round(pt) } : null;
  }
  const fontName = (value) => {
    const name = typeof value === "string" && value.length <= 100 ? value.trim() : "";
    return name !== "" && FONT_NAME.test(name) && !CSS_WIDE.test(name) ? name : null;
  };
  const colorName = (value) => (typeof value === "string" && value.length <= 40 ? CS.cssText.normalizeColor(value) : null);

  // One field in its plain form, or null when the value is not good.
  function fieldOf(field, value) {
    if (value === DEFAULT && HAS_DEFAULT.has(field)) return value;
    if (field === "font") return fontName(value);
    if (field === "color") return colorName(value);
    if (field === "highlight") return value === "none" ? value : colorName(value);
    if (field === "script") return SCRIPTS.includes(value) ? value : null;
    if (field === "align") return ALIGNMENTS.includes(value) ? value : null;
    if (field === "lineSpacing") return lineSpacingOf(value);
    if (field === "styleId" || field === "charStyleId") return isId(value) ? value : null;
    if (field in NUMBERS) return typeof value === "number" ? inside(value, NUMBERS[field]) : null;
    return typeof value === "boolean" ? value : null;
  }

  const emptyPart = (fields) => Object.fromEntries(fields.map((field) => [field, null]));
  const emptyFormat = () => ({ char: emptyPart(CHAR_FIELDS), para: emptyPart(PARA_FIELDS), charStyleId: null });

  // A format from storage or another window is not trusted. Returns {ok, format, errors}: format is
  // a clean copy with every field (null: leave as it is), errors the names of what is wrong; format
  // is null then. A field or part that is not there is null.
  function validate(input) {
    try {
      return check(input);
    } catch {
      return { ok: false, format: null, errors: ["format"] }; // an object that throws when it is read
    }
  }
  function check(input) {
    if (!isObject(input)) return { ok: false, format: null, errors: ["format"] };
    const format = emptyFormat();
    const errors = Object.keys(input).filter((key) => !Object.hasOwn(format, key));
    const take = (from, to, field, path) => {
      const value = Object.hasOwn(from, field) ? from[field] : null;
      if (value === null || value === undefined) return;
      to[field] = fieldOf(field, value);
      if (to[field] === null) errors.push(path);
    };
    for (const [part, fields] of [["char", CHAR_FIELDS], ["para", PARA_FIELDS]]) {
      const from = Object.hasOwn(input, part) ? input[part] : null;
      if (from === null || from === undefined) continue;
      if (!isObject(from)) {
        errors.push(part);
        continue;
      }
      errors.push(...Object.keys(from).filter((key) => !fields.includes(key)).map((key) => `${part}.${key}`));
      for (const field of fields) take(from, format[part], field, `${part}.${field}`);
    }
    take(input, format, "charStyleId", "charStyleId");
    return errors.length ? { ok: false, format: null, errors } : { ok: true, format, errors: [] };
  }

  // ---- reading what is declared -------------------------------------------------

  const SIZE_WORD = /^((\d*\.?\d+)(px|pt|em|rem|%|in|cm|mm|pc)|xx?x?-(small|large)|small|medium|large|smaller|larger)(\/.*)?$/i;
  // The longhands of a font shorthand. A system font ("font: menu") says nothing here.
  function fontParts(value) {
    const words = CS.cssText.splitValue(value);
    const at = words.findIndex((word) => SIZE_WORD.test(word));
    if (at < 0) return [];
    const before = words.slice(0, at), after = words.slice(at + 1);
    let [size, line] = words[at].split("/");
    if (line === "") line = after.shift();
    else if (line === undefined && after[0]?.startsWith("/")) {
      const slash = after.shift();
      line = slash.length > 1 ? slash.slice(1) : after.shift();
    }
    return [
      ["font-style", before.find((w) => /^(italic|oblique)$/i.test(w)) || "normal"],
      ["font-weight", before.find((w) => /^(bold|bolder|lighter|\d{3}|1000)$/i.test(w)) || "normal"],
      ["font-size", size],
      ["line-height", line || "normal"],
      ["font-family", after.join(" ")],
    ];
  }

  // The declarations of a style text, with shorthands for font and background taken apart; "lines"
  // is the last of the two declarations that draw lines. A line height that only stands in a font
  // shorthand is not one. The same texts come again and again in a message: they are kept.
  let parsed = new Map();
  function declsOf(text) {
    if (parsed.has(text)) return parsed.get(text);
    const out = new Map();
    for (const { name, value } of CS.cssText.parseDecls(text)) {
      if (name === "font") {
        for (const [k, v] of fontParts(value)) if (k !== "line-height") out.set(k, v);
      } else if (name === "background") {
        const color = CS.cssText.splitValue(value).find((w) => /^(transparent|none)$/i.test(w) || CS.cssText.normalizeColor(w));
        if (color) out.set("background-color", color);
      } else if (name === "text-decoration" || name === "text-decoration-line") out.set("lines", value);
      else out.set(name, value);
    }
    if (parsed.size > 2000) parsed = new Map();
    parsed.set(text, out);
    return out;
  }
  const NO_DECLS = new Map();
  // While something is read with the style sheets of the message: rules(el) gives what they declare
  // for an element, as a style text.
  let rules = null;
  const textOf = (el) => [rules?.(el), el.getAttribute("style")].filter(Boolean).join("; ");
  function cssOf(el) {
    const text = rules ? textOf(el) : el.getAttribute("style");
    return text ? declsOf(text) : NO_DECLS;
  }
  function withRules(wanted, work) {
    rules = typeof wanted === "function" ? wanted : null;
    try {
      return work();
    } finally {
      rules = null;
    }
  }
  const declared = (el, name) => {
    const value = cssOf(el).get(name);
    return value === undefined || INHERIT.test(value) ? undefined : value;
  };
  const fontAttr = (el, name) => (el.nodeName === "FONT" ? el.getAttribute(name) || undefined : undefined);
  const isLink = (el) => el.nodeName === "A" && el.hasAttribute("href");

  // The first answer that is not undefined, from the inside out.
  function first(chain, read) {
    for (const el of chain) {
      const found = read(el);
      if (found !== undefined) return found;
    }
    return null;
  }

  const BOLD = /^(bold|bolder|[6-9]\d\d|1000)$/i;
  const ITALIC = /^(italic|oblique.*)$/i;
  const LINE_OF = { underline: "underline", strike: "line-through" };
  const LINE_TAGS = { underline: /^(U|INS)$/, strike: /^(S|STRIKE|DEL)$/ };
  const FONT_PT = [7.5, 10, 12, 13.5, 18, 24, 36]; // <font size="1"> to 7
  const KEYWORD_PT = { "xx-small": 6.75, "x-small": 7.5, small: 9.75, medium: 12, large: 13.5, "x-large": 18, "xx-large": 24, "xxx-large": 36 };
  const MONO = /^(PRE|CODE|TT|KBD|SAMP)$/;

  function fontAttrPt(el) {
    const m = /^\s*([+-]?)(\d+)/.exec(fontAttr(el, "size") || "");
    if (!m) return undefined;
    const n = m[1] ? 3 + Number(m[1] + m[2]) : Number(m[2]);
    return FONT_PT[Math.min(7, Math.max(1, n)) - 1];
  }
  const flag = (prop, on, tags) => (el, up) => {
    const value = declared(el, prop);
    if (value !== undefined) return on.test(value);
    return tags.test(el.nodeName) ? true : up;
  };
  // Lines are not inherited: any element round the text draws them. What the element declares wins
  // over what its tag draws. A link has a line by itself.
  const line = (field) => (el, up) => {
    const lines = cssOf(el).get("lines");
    if (lines === undefined) return LINE_TAGS[field].test(el.nodeName) || (field === "underline" && isLink(el)) || up;
    const words = CS.cssText.splitValue(lines.toLowerCase());
    if (up === true || words.includes(LINE_OF[field])) return true;
    return words.some((w) => !INHERIT.test(w)) ? false : up;
  };

  // What an element makes of a value that comes from outside it (`up`). undefined: nobody says
  // anything; null: something does, but not a value that can be read.
  const FOLD = {
    font(el, up) {
      const list = declared(el, "font-family") ?? fontAttr(el, "face");
      if (list === undefined) return up === undefined && MONO.test(el.nodeName) ? null : up;
      return fontName((CS.cssText.splitValue(list, ",")[0] || "").replace(/^["']|["']$/g, ""));
    },
    // In pt; relative values against the parent, null when the parent's size is not known.
    sizePt(el, up) {
      const times = (factor) => (typeof up === "number" ? up * factor : null);
      const value = declared(el, "font-size")?.trim().toLowerCase();
      if (value !== undefined) {
        const relative = /^(\d*\.?\d+)(%|em)$/.exec(value);
        if (relative) return times(Number(relative[1]) / (relative[2] === "%" ? 100 : 1));
        if (value === "smaller") return times(1 / 1.2);
        if (value === "larger") return times(1.2);
        return Object.hasOwn(KEYWORD_PT, value) ? KEYWORD_PT[value] : CS.cssText.toPt(value);
      }
      if (fontAttrPt(el) !== undefined) return fontAttrPt(el);
      if (/^H[1-6]$/.test(el.nodeName)) return null; // a heading has a size of its own that nothing states
      if (el.nodeName === "SMALL") return times(1 / 1.2);
      if (el.nodeName === "BIG") return times(1.2);
      return up === undefined && MONO.test(el.nodeName) ? null : up;
    },
    bold: flag("font-weight", BOLD, /^(B|STRONG|H[1-6]|TH)$/),
    italic: flag("font-style", ITALIC, /^(I|EM|ADDRESS|CITE|DFN|VAR)$/),
    underline: line("underline"),
    strike: line("strike"),
    // A text that an element round it raises or lowers stays so inside "baseline".
    script(el, up) {
      if (isBlockLevel(el)) return up;
      const value = declared(el, "vertical-align")?.toLowerCase();
      if (value === "sub") return "sub";
      if (value === "super") return "sup";
      if (value === "baseline") return up || "none";
      return el.nodeName === "SUB" ? "sub" : el.nodeName === "SUP" ? "sup" : up;
    },
    // A link shows its own colour: what stands round it does not count.
    color(el, up) {
      const value = declared(el, "color") ?? fontAttr(el, "color");
      if (value !== undefined) return CS.cssText.normalizeColor(value.trim().replace(/^(?=[0-9a-f]{6}$)/i, "#"));
      return isLink(el) ? null : up;
    },
    // The background of inline elements; the fill of a block is no highlight. A value that is no
    // plain colour stays as it is written.
    highlight(el, up) {
      if (isBlockLevel(el)) return up;
      const value = declared(el, "background-color");
      if (value === undefined) return el.nodeName === "MARK" ? "#ffff00" : up;
      if (/^(transparent|none|initial)$/i.test(value)) return up || "none";
      return CS.cssText.normalizeColor(value) ?? value;
    },
  };
  // A value of FOLD as it stands in a format.
  function plain(field, value) {
    if (value === undefined || value === null) return null;
    if (field === "sizePt") return inside(value, NUMBERS.sizePt);
    return field === "highlight" && value !== "none" ? CS.cssText.normalizeColor(value) : value;
  }

  // Elements from the node (itself when it is one) up to and with `root`.
  function chainOf(node, root) {
    const out = [];
    for (let n = node.nodeType === 1 ? node : node.parentNode; n && n.nodeType === 1; n = n.parentNode) {
      out.push(n);
      if (n === root) break;
    }
    return out;
  }

  // The align attribute of a table places the table, not its text.
  const ALIGNED = /^(P|DIV|H[1-6]|TD|TH)$/;
  function alignRead(chain) {
    return first(chain, (el) => {
      let value = declared(el, "text-align") ?? (ALIGNED.test(el.nodeName) ? el.getAttribute("align") ?? undefined : undefined)
        ?? (/^(TH|CENTER)$/.test(el.nodeName) ? "center" : undefined);
      if (value === undefined) return undefined;
      value = value.toLowerCase().replace(/^-(moz|webkit)-/, "");
      const rtl = el.closest("[dir]")?.getAttribute("dir").toLowerCase() === "rtl";
      if (value === "start") value = rtl ? "right" : "left";
      else if (value === "end") value = rtl ? "left" : "right";
      return ALIGNMENTS.includes(value) ? value : null;
    });
  }
  // "normal" is no multiple: it depends on the font.
  function lineSpacingRead(chain) {
    const value = first(chain, (el) => declared(el, "line-height"))?.trim().toLowerCase();
    if (value === undefined || value === "normal") return null;
    const multiple = /^(\d*\.?\d+)(%|em)?$/.exec(value);
    if (multiple) return lineSpacingOf(Number(multiple[1]) / (multiple[2] === "%" ? 100 : 1));
    const pt = CS.cssText.toPt(value);
    return pt === null ? null : lineSpacingOf({ exactPt: pt });
  }
  const lengthOf = (value, field) => {
    const pt = value === null || value === undefined ? null : CS.cssText.toPt(value);
    return pt === null ? null : inside(pt, NUMBERS[field]);
  };
  const firstLineRead = (chain) => lengthOf(first(chain, (el) => declared(el, "text-indent")), "firstLinePt");

  const markOf = (el) => el.getAttribute(MARKER);
  // A span that carries the mark of the paragraph round it belongs to a paragraph style.
  const isParagraphSpan = (span) => markOf(span) === CS.para.blockOf(span.parentNode, null)?.getAttribute(MARKER);
  // A paragraph inside a list item stands for the item, whose indent belongs to the list.
  const isItem = (el) => el.nodeName === "LI" || el.parentElement?.closest("li,td,th")?.nodeName === "LI";

  // The paragraph part at a node.
  function paraOf(target, root) {
    const chain = chainOf(target, root), out = emptyPart(PARA_FIELDS), block = CS.para.blockOf(target, root);
    const blocks = (block ? chain.slice(chain.indexOf(block)) : chain).filter((el) => el === root || isBlockLevel(el));
    out.align = alignRead(blocks);
    out.lineSpacing = lineSpacingRead(blocks);
    if (!block) return out;
    let holder = block;
    if (rules) {
      holder = root.ownerDocument.createElement("p");
      holder.setAttribute("style", textOf(block));
    }
    const margin = (side, field) => lengthOf(CS.para.marginOf(holder, side), field);
    out.spaceBeforePt = margin("top", "spaceBeforePt");
    out.spaceAfterPt = margin("bottom", "spaceAfterPt");
    if (!isItem(block)) {
      out.indentLeftPt = margin("left", "indentLeftPt");
      out.indentRightPt = margin("right", "indentRightPt");
      out.firstLinePt = firstLineRead(blocks);
    }
    out.styleId = isId(markOf(block)) ? markOf(block) : null;
    return out;
  }

  // What a paragraph field is read from, for asking whether somebody says something about it.
  const SAID = { align: "text-align", lineSpacing: "line-height", firstLinePt: "text-indent" };
  const MARGIN = { spaceBeforePt: "top", spaceAfterPt: "bottom", indentLeftPt: "left", indentRightPt: "right" };
  function saysParagraph(field, target, root) {
    const chain = chainOf(target, root), block = CS.para.blockOf(target, root);
    if (field in MARGIN) return !!block && (cssOf(block).has(`margin-${MARGIN[field]}`) || cssOf(block).has("margin"));
    const value = first(chain.filter((el) => el === root || isBlockLevel(el)), (el) => declared(el, SAID[field]));
    return value !== null && !(field === "lineSpacing" && /^normal$/i.test(value.trim()));
  }

  // The format of the text node, or of an element without text. said: gets the character fields that
  // something is said about.
  function formatOf(target, root, withParagraph, said) {
    const chain = chainOf(target, root), out = emptyFormat();
    for (const field of CHAR_FIELDS) {
      const value = chain.reduceRight((up, el) => FOLD[field](el, up), undefined);
      if (value !== undefined) said?.add(field);
      out.char[field] = plain(field, value);
    }
    const span = chain.find((el) => el.nodeName === "SPAN" && el !== root && isId(markOf(el)) && !isParagraphSpan(el));
    out.charStyleId = span ? markOf(span) : null;
    if (withParagraph) out.para = paraOf(target, root);
    return out;
  }

  // ---- text and places ----------------------------------------------------------

  const FENCES = `${CS.island.FENCE},[data-cs-fence]`;
  const isFence = (n) => n.nodeType === 1 && (n.nodeName === "BLOCKQUOTE" || n.hasAttribute("class") || n.hasAttribute("data-cs-fence"))
    && n.matches(FENCES);
  // What stands in these is no text of the message, or cannot hold elements.
  const MUTE = "style,script,textarea,select,option,title,template,iframe,noscript,noembed,noframes,xmp,svg,math,object,audio,video,canvas";
  const MUTE_NAMES = new Set(MUTE.split(","));
  const isMute = (n) => n.nodeType === 1 && MUTE_NAMES.has(n.localName);
  const isShut = (n) => isMute(n) || isFence(n);

  // The next node behind a node and what is in it, and the next node in the order of the document;
  // nothing that `skips` names is entered.
  function behind(node, root) {
    for (let n = node; n && n !== root; n = n.parentNode) if (n.nextSibling) return n.nextSibling;
    return null;
  }
  const following = (n, root, skips) => (n.firstChild && !skips(n) ? n.firstChild : behind(n, root));
  function preceding(n, root, skips) {
    if (!n.previousSibling) return n.parentNode === root ? null : n.parentNode;
    let p = n.previousSibling;
    while (p.lastChild && !skips(p)) p = p.lastChild;
    return p;
  }

  // White space beside a block is layout of the source; between two pieces of a line it is text.
  function isLayout(node) {
    if (/[^ \t\r\n]/.test(node.textContent)) return false;
    const beside = ["previousSibling", "nextSibling"].map((side) => {
      let n = node[side];
      while (n && n.nodeType === 8) n = n[side];
      return n;
    });
    if (beside.some((n) => n?.nodeType === 1 && isBlockLevel(n))) return true;
    return beside.includes(null) && [...node.parentNode.children].some(isBlockLevel);
  }
  const isText = (n) => n.nodeType === 3 && CS.char.units(n) > 0 && !isLayout(n);

  // A place as {node, offset}: the first node behind it.
  const nodeFrom = ({ node, offset }, root) => (node.nodeType === 1 ? node.childNodes[offset] ?? behind(node, root) : behind(node, root));

  // What a range touches that can get the paragraph part, in document order: {el}, or a line of
  // loose text as {first, stop, parent} (stop: the node that ends it). whole: the range holds a
  // whole paragraph or the end of one. from, to: places; skips(element): nothing in it counts.
  function reach(root, from, to, skips) {
    const targets = [], taken = new Set(), blocks = new Map(), seen = new Set();
    const isIn = (n) => {
      for (let p = n; p && p !== root; p = p.parentNode) if (skips(p)) return true;
      return false;
    };
    const blockAt = (n) => {
      if (!blocks.has(n.parentNode)) blocks.set(n.parentNode, CS.para.blockOf(n, root));
      return blocks.get(n.parentNode);
    };
    const add = (found) => {
      if (!Array.isArray(found)) {
        if (taken.has(found) || isIn(found)) return;
        taken.add(found);
        targets.push({ el: found });
        return;
      }
      if (isIn(found[0])) return;
      const last = found[found.length - 1];
      targets.push({ first: found[0], stop: last.nextSibling, parent: last.parentNode });
      for (const n of found) for (let k = n; k && (k === n || n.contains(k)); k = following(k, root, () => false)) taken.add(k);
    };
    const caret = root.ownerDocument.createRange(); // one for all: a document keeps its ranges up to date
    const around = (node, offset) => {
      caret.setStart(node, offset);
      caret.collapse(true);
      return CS.para.paragraphsIn(root, caret)[0];
    };
    if (from.node !== to.node || from.offset !== to.offset) {
      const end = to.node.nodeType === 3 && to.offset === 0 ? to.node : nodeFrom(to, root);
      for (let n = from.node.nodeType === 1 ? nodeFrom(from, root) : from.node; n && n !== end; n = following(n, root, skips)) {
        seen.add(n);
        if (skips(n) || taken.has(n) || !(n.nodeType === 3 ? !CS.island.isWs(n) : /^(BR|IMG)$/.test(n.nodeName))) continue;
        const block = blockAt(n);
        if (block) add(block);
        else if (n.nodeName !== "BR") {
          const loose = around(n, 0);
          if (loose) add(loose);
        }
      }
    }
    if (!targets.length) {
      const found = around(from.node, from.offset);
      if (found) add(found);
      return { targets, whole: false };
    }
    let whole = targets.length > 1;
    if (!whole) {
      const { el, first: head, stop, parent } = targets[0];
      const own = [];
      for (let n = el ? el.firstChild : head; n && (el ? el.contains(n) : n !== stop && parent.contains(n)); n = following(n, root, skips)) {
        if (isText(n) && (!el || blockAt(n) === el)) own.push(n);
      }
      const last = own[own.length - 1];
      const covers = own.length > 0 && seen.has(own[0]) && seen.has(last) && !(own[0] === from.node && from.offset > 0)
        && !(last === to.node && to.offset < last.data.length);
      // the range goes on behind the paragraph: it holds its end
      const beyond = el ? !el.contains(to.node) : stop ? seen.has(stop) : !parent.contains(to.node);
      whole = covers || beyond;
    }
    return { targets, whole };
  }

  // The places of a range inside `root`, or null when it is none.
  const isElement = (n) => n?.nodeType === 1 && typeof n.querySelectorAll === "function";
  function holds(root, node) {
    try {
      return root.contains(node);
    } catch {
      return false; // not a node
    }
  }
  function placesOf(root, range) {
    if (!isElement(root) || !range) return null;
    const { startNode, startOffset, endNode, endOffset } = range;
    for (const [node, offset] of [[startNode, startOffset], [endNode, endOffset]]) {
      if (!node || !Number.isInteger(offset) || offset < 0 || !holds(root, node)) return null;
      if (offset > (node.nodeType === 1 ? node.childNodes.length : node.data?.length ?? 0)) return null;
    }
    const dom = root.ownerDocument.createRange();
    dom.setStart(startNode, startOffset);
    dom.setEnd(endNode, endOffset);
    if (dom.startContainer !== startNode || dom.startOffset !== startOffset) return null; // reversed
    return { from: { node: startNode, offset: startOffset }, to: { node: endNode, offset: endOffset }, collapsed: dom.collapsed };
  }

  // The format at a point of a detached copy. Of a point between two nodes, the text after it.
  // base: {font, sizePt, ...}, what stands in for what nobody declares. base.para: {align,
  // lineSpacing, spaceBeforePt, ...} does the same for the paragraph part, so that a paragraph that
  // declares nothing makes another one look like it. UNDECLARED as the base leaves alone what
  // somebody declares in a way that cannot be read, and what the mail program gives a heading or link.
  // source: the range the user picked from, when there was one. One that lies inside a paragraph
  // gives no paragraph part.
  // rules(element): what the style sheets of the message declare for it, as a style text.
  const pick = (node, offset, root, base, source, rulesOf) => withRules(rulesOf, () => pickAt(node, offset, root, base, source));
  function pickAt(node, offset, root, base, source) {
    if (!isElement(root) || !node || !holds(root, node)) return emptyFormat();
    let target = node;
    for (let n = node; n !== root; n = n.parentNode) if (isMute(n)) target = n.parentNode;
    if (target.nodeType === 1 && target === node) {
      const at = Number.isInteger(offset) ? Math.max(0, offset) : 0;
      const end = behind(node, root), start = node.childNodes[at];
      let text = null, passed = false;
      for (let n = node.firstChild; n && n !== end; n = following(n, root, isMute)) {
        if (n === start) passed = true;
        if (!isText(n)) continue;
        text = n;
        if (passed) break;
      }
      target = text ?? start ?? node.lastChild ?? node;
      if (isMute(target)) target = node;
    }
    const places = source ? placesOf(root, source) : null;
    const withParagraph = !places || places.collapsed || reach(root, places.from, places.to, isMute).whole;
    const said = new Set(), out = formatOf(target, root, withParagraph, said);
    if (base === UNDECLARED) {
      for (const field of CHAR_FIELDS) if (!said.has(field)) out.char[field] = base[field];
      if (!withParagraph) return out;
      for (const field of Object.keys(base.para)) {
        if (out.para[field] === null && !saysParagraph(field, target, root)) out.para[field] = base.para[field];
      }
      // the indents of a list item belong to the list
      const block = CS.para.blockOf(target, root);
      if (block && isItem(block)) for (const field of ["indentLeftPt", "indentRightPt", "firstLinePt"]) out.para[field] = null;
      return out;
    }
    if (isObject(base)) {
      for (const field of CHAR_FIELDS) if (out.char[field] === null && Object.hasOwn(base, field)) out.char[field] = fieldOf(field, base[field]);
      const para = isObject(base.para) ? base.para : {};
      for (const field of PARA_FIELDS) {
        if (withParagraph && field !== "styleId" && out.para[field] === null && Object.hasOwn(para, field)) out.para[field] = fieldOf(field, para[field]);
      }
    }
    return out;
  }

  // The character part of what is declared for the text directly in an element: null where nothing is.
  const declaredAt = (el, root, rulesOf) => withRules(rulesOf, () => formatOf(el, root, false).char);
  // Whether an element itself declares a field that a format has as undeclared.
  const mustGo = (el, format) => CHAR_FIELDS.some((field) => format?.char?.[field] === DEFAULT && states(el, field));

  // The word at a caret, as two places, or null. Letters and digits of any script, also joined by a
  // full stop, a hyphen or an apostrophe between them. Formatting inside a word does not divide it.
  const WORD = /[\p{L}\p{M}\p{N}]+(?:[.'\u2019\u2010\u2011\u00ad-][\p{L}\p{M}\p{N}]+)*/gu;
  const NOT_WORD = /[^\p{L}\p{M}\p{N}.'\u2019\u2010\u2011\u00ad-]/u;
  function wordAt({ node, offset }, root) {
    // The text beside a node in its line; null at the end of the line.
    const beside = (start, side, entered) => {
      const child = side === "nextSibling" ? "firstChild" : "lastChild";
      for (let n = start, enter = entered; ;) {
        if (!enter) {
          while (!n[side]) {
            n = n.parentNode;
            if (!n || n === root || isBlockLevel(n)) return null;
          }
          n = n[side];
        }
        enter = false;
        if (n.nodeType === 3) return n;
        if (n.nodeType !== 1) continue;
        if (/^(BR|IMG)$/.test(n.nodeName) || isBlockLevel(n) || isShut(n)) return null;
        if (n[child]) {
          n = n[child];
          enter = true;
        }
      }
    };
    const texts = [];
    let at = 0, before = null, after = null;
    if (node.nodeType === 3) {
      texts.push(node);
      at = offset;
      before = after = node;
    } else if (node.nodeType === 1) {
      const edge = (child, side) => {
        if (child) return beside(child, side, true);
        return node === root || isBlockLevel(node) ? null : beside(node, side, false);
      };
      before = edge(node.childNodes[offset - 1], "previousSibling");
      after = edge(node.childNodes[offset], "nextSibling");
      if (before) {
        texts.push(before);
        at = before.data.length;
      }
      if (after) texts.push(after);
    }
    while (before && !NOT_WORD.test(before === node ? before.data.slice(0, offset) : before.data)) {
      before = beside(before, "previousSibling", false);
      if (before) {
        texts.unshift(before);
        at += before.data.length;
      }
    }
    while (after && !NOT_WORD.test(after === node ? after.data.slice(offset) : after.data)) {
      after = beside(after, "nextSibling", false);
      if (after) texts.push(after);
    }
    const place = (n, atEnd) => {
      let left = n;
      for (const text of texts) {
        if (left < text.data.length || (atEnd && left === text.data.length)) return { node: text, offset: left };
        left -= text.data.length;
      }
      return null;
    };
    for (const m of texts.map((n) => n.data).join("").matchAll(WORD)) {
      const end = m.index + m[0].length;
      if (m.index <= at && at <= end) return [place(m.index, false), place(end, true)];
    }
    return null;
  }

  // ---- the character part -------------------------------------------------------

  function setStyle(el, changes) {
    const style = CS.cssText.setProps(el.getAttribute("style") || "", changes);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  // The new declaration goes to the end, behind a shorthand.
  function declare(el, name, value) {
    setStyle(el, { [name]: null });
    setStyle(el, { [name]: value });
  }
  function wrap(nodes, tag) {
    const el = nodes[0].ownerDocument.createElement(tag);
    nodes[0].before(el);
    el.append(...nodes);
    return el;
  }

  // What says that a field is off. Text that nobody says anything about is off too.
  const OFF = { bold: false, italic: false, underline: false, strike: false, script: "none", highlight: "none" };
  // The tags that go when a field is taken off, and the declarations. Others (a heading, <cite>)
  // stay and are overruled.
  const TAGS = {
    font: /^$/, sizePt: /^(SMALL|BIG)$/, color: /^$/, highlight: /^MARK$/, bold: /^(B|STRONG)$/, italic: /^(I|EM)$/,
    script: /^(SUB|SUP)$/, ...LINE_TAGS,
  };
  const PROPS = {
    font: ["font-family"], sizePt: ["font-size"], color: ["color"], highlight: ["background-color", "background"],
    bold: ["font-weight"], italic: ["font-style"], script: ["vertical-align"], underline: [], strike: [],
  };
  const FONT_ATTR = { font: "face", sizePt: "size", color: "color" };
  const LINE_PROPS = ["text-decoration", "text-decoration-line"];
  const LINE_WORD = /^(underline|overline|line-through|blink)$/i;
  // An inner element cannot take these away from the text in it.
  const REACHES_IN = new Set(["underline", "strike", "script", "highlight"]);
  const IN_SHORTHAND = new Set(["font", "sizePt", "bold", "italic"]);
  const TABLE_OR_LIST = /^(TABLE|TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|UL|OL|DL)$/;
  // Nothing but these goes directly inside.
  const STRUCTURE = /^(TABLE|TBODY|THEAD|TFOOT|TR|UL|OL|DL|COLGROUP)$/;

  // Whether the element itself says something about a field that can be taken from it.
  function states(el, field) {
    if (TAGS[field].test(el.nodeName)) return true;
    if (el.nodeName === "FONT" && FONT_ATTR[field] && el.hasAttribute(FONT_ATTR[field])) return true;
    const css = cssOf(el);
    if (field in LINE_OF) return CS.cssText.splitValue((css.get("lines") || "").toLowerCase()).includes(LINE_OF[field]);
    return css.has(PROPS[field][0]);
  }

  // Takes fields from an element. Returns the element that stands for it, or null: it has nothing
  // left and has to go.
  function strip(el, fields, keepMark) {
    const text = el.getAttribute("style") || "", changes = {};
    if (fields.some((field) => IN_SHORTHAND.has(field)) && CS.cssText.getProp(text, "font") !== null) {
      const parts = Object.fromEntries(fontParts(CS.cssText.getProp(text, "font")));
      if (parts["font-size"]) {
        const css = cssOf(el), pt = CS.cssText.toPt(parts["font-size"]);
        changes.font = null;
        for (const name of ["font-style", "font-weight", "font-size", "font-family"]) changes[name] = css.get(name);
        if (pt !== null && css.get("font-size") === parts["font-size"]) changes["font-size"] = CS.cssText.fmtPt(pt);
        if (parts["line-height"] !== "normal" && !css.has("line-height")) changes["line-height"] = parts["line-height"];
      }
    }
    for (const field of fields) for (const name of PROPS[field]) changes[name] = null;
    const lines = fields.map((field) => LINE_OF[field]).filter(Boolean);
    if (lines.length) {
      for (const name of LINE_PROPS) {
        const words = CS.cssText.splitValue(CS.cssText.getProp(text, name) || "");
        const rest = words.filter((w) => !lines.includes(w.toLowerCase()));
        if (rest.length < words.length) changes[name] = rest.some((w) => LINE_WORD.test(w)) ? rest.join(" ") : null;
      }
    }
    if (text) setStyle(el, changes);
    if (el.nodeName === "FONT") for (const field of fields) if (FONT_ATTR[field]) el.removeAttribute(FONT_ATTR[field]);
    const tagGoes = fields.some((field) => TAGS[field].test(el.nodeName));
    if (!tagGoes && !/^(SPAN|FONT)$/.test(el.nodeName)) return el;
    // the mark of a character style without the style's look says nothing; the editor's own _moz
    // attributes are no formatting
    const names = [...el.attributes].map((a) => a.name).filter((name) => !name.startsWith("_moz"));
    const isEmptyMark = names.join() === MARKER && markOf(el) !== keepMark && !isParagraphSpan(el);
    if (!names.length || isEmptyMark) return null;
    if (!tagGoes) return el;
    const span = el.ownerDocument.createElement("span");
    for (const a of el.attributes) span.setAttribute(a.name, a.value);
    span.append(...el.childNodes);
    el.replaceWith(span);
    return span;
  }

  // Puts the content of the elements in their place. One inside the other goes in one step.
  function unwrap(bare) {
    const isOnly = (n) => !n.previousSibling && !n.nextSibling;
    for (const el of bare) {
      if (bare.has(el.parentNode) && isOnly(el)) continue;
      let inner = el;
      while (bare.has(inner.firstChild) && isOnly(inner.firstChild)) inner = inner.firstChild;
      el.replaceWith(...inner.childNodes);
    }
  }

  // The work on the text of one range. texts: the text nodes to be painted; edges: every element
  // that also holds text beside them.
  function painter(root, texts, format, base) {
    const mine = new Set(texts), made = [], edges = new Set();
    for (const [text, step] of [[texts[0], preceding], [texts[texts.length - 1], following]]) {
      let n = step(text, root, isShut);
      while (n && !isText(n)) n = step(n, root, isShut);
      for (; n && n !== root; n = n.parentNode) edges.add(n);
    }

    // What a text shows, by the element it stands in; `known` keeps the answers.
    const shownIn = (el, field, known) => {
      const open = [];
      let n = el;
      for (; n !== root && !known.has(n); n = n.parentNode) open.push(n);
      let value = known.has(n) ? known.get(n) : FOLD[field](root, undefined);
      known.set(n, value);
      while (open.length) known.set((n = open.pop()), (value = FOLD[field](n, value)));
      return value;
    };
    // Whether a text gets a field from an element round it. A size of its own that nobody declares
    // (a heading) counts too: it cannot be taken away.
    const isStated = (text, field, known) => {
      const open = [];
      let n = text.parentNode;
      for (; n !== root && !known.has(n); n = n.parentNode) open.push(n);
      let value = known.has(n) ? known.get(n) : base[field] !== null;
      known.set(n, value);
      while (open.length) known.set((n = open.pop()), (value ||= states(n, field) || (field === "sizePt" && /^H[1-6]$/.test(n.nodeName))));
      return value;
    };
    const isSame = (field, have, want) => {
      const value = have === undefined ? base[field] : plain(field, have);
      if (value === null) return want === OFF[field] && (have === undefined || have === null);
      return field === "font" ? value.toLowerCase() === want.toLowerCase() : value === want;
    };
    const badOf = (field, known) => {
      if (format.char[field] !== DEFAULT) return texts.filter((t) => !isSame(field, shownIn(t.parentNode, field, known), format.char[field]));
      const stated = new Map();
      return texts.filter((t) => isStated(t, field, stated));
    };

    // Whether a field is taken from an element round a text that shows it wrongly. Inside tables,
    // lists and blocks a value is overruled instead; what reaches into every element has to go.
    function goes(el, field, want) {
      if (!states(el, field)) return false;
      // the text beside the range could not get a value back that cannot be read
      if (want === DEFAULT) return !edges.has(el) || plain(field, shownIn(el, field, new Map()) ?? null) !== null;
      if (field in LINE_OF) return want === false;
      if (isBlockLevel(el)) {
        if (REACHES_IN.has(field)) return false;
        return want === false && !edges.has(el) && !TABLE_OR_LIST.test(el.nodeName) && FOLD[field](el, undefined) === true;
      }
      if (isSame(field, FOLD[field](el, undefined) ?? null, want) && !(want === OFF[field] && TAGS[field].test(el.nodeName))) return false;
      if (el.nodeName === "SPAN" && format.charStyleId !== null && markOf(el) === format.charStyleId && !REACHES_IN.has(field)) return false;
      if (!edges.has(el)) return true;
      if (field === "script") return true;
      return want === OFF[field];
    }

    const TAG_OF = { bold: () => "b", italic: () => "i", underline: () => "u", script: (value) => value };
    const DECLARATION = {
      font: (name) => ["font-family", CS.out.fontStack(name)],
      sizePt: (pt) => ["font-size", CS.cssText.fmtPt(pt)],
      color: (color) => ["color", color],
      highlight: (color) => ["background-color", color],
      bold: () => ["font-weight", "normal"],
      italic: () => ["font-style", "normal"],
    };
    // Lines, raised text and a highlight cannot be switched off from inside.
    const canWrite = (field, value) => !(REACHES_IN.has(field) && value === OFF[field]);
    function write(nodes, field, value) {
      let run = nodes;
      const isOne = () => run.length === 1 && run[0].nodeName === "SPAN";
      if (field !== "strike" && field in TAG_OF && value !== OFF[field]) {
        // inside a coloured span, so that a line has the colour of its text
        while (isOne()) run = [...run[0].childNodes];
        made.push(wrap(run, TAG_OF[field](value)));
        return;
      }
      const span = isOne() ? run[0] : wrap(run, "span");
      if (span !== run[0]) made.push(span);
      if (field === "strike") {
        const words = CS.cssText.splitValue(CS.cssText.getProp(span.getAttribute("style") || "", "text-decoration") || "").filter((w) => w !== "none");
        declare(span, "text-decoration", [...words, "line-through"].join(" "));
      } else declare(span, ...DECLARATION[field](value));
    }

    // Writes the field where `need` (text node -> value) asks for it, once round every run of
    // neighbours that want the same.
    function put(field, need) {
      const above = new Set(), EMPTY = Symbol("empty"), STOP = Symbol("stop");
      for (const text of need.keys()) for (let n = text.parentNode; n && !above.has(n); n = n === root ? null : n.parentNode) above.add(n);
      const passes = (el) => !isBlockLevel(el) && !el.hasAttribute(MARKER) && !(field === "color" && isLink(el))
        && (field in LINE_OF || !(states(el, field) || (field === "italic" && FOLD.italic(el, undefined) === true)));
      // The value that all text in the node wants and that has to be written round it.
      const visit = (node, mayWrap) => {
        if (node.nodeType === 3) return need.has(node) ? need.get(node) : isText(node) ? STOP : EMPTY;
        if (node.nodeType !== 1 || isShut(node)) return STOP;
        if (!above.has(node)) return node.firstChild || isBlockLevel(node) ? STOP : EMPTY;
        const kids = [...node.childNodes], wants = [], inTable = STRUCTURE.test(node.nodeName);
        for (const kid of kids) wants.push(visit(kid, !inTable));
        const all = new Set(wants.filter((w) => w !== EMPTY));
        if (mayWrap && all.size === 1 && !all.has(STOP) && node !== root && passes(node)) return [...all][0];
        if (inTable) return STOP; // no text can be wrapped here
        for (let i = 0; i < kids.length; i++) {
          if (wants[i] === EMPTY || wants[i] === STOP) continue;
          let end = i;
          for (let k = i + 1; k < kids.length && (wants[k] === wants[i] || wants[k] === EMPTY); k++) if (wants[k] !== EMPTY) end = k;
          write(kids.slice(i, end + 1), field, wants[i]);
          i = end;
        }
        return STOP;
      };
      visit(root, false);
    }

    // One round over all fields. False: every text shows them already.
    function paint(fields) {
      const plans = fields.map((field) => {
        const want = format.char[field], known = new Map();
        return { field, want, known, bad: new Set(badOf(field, known)), goal: new Map(texts.map((t) => [t, want])), going: new Set(), looked: new Set() };
      }).filter((plan) => plan.bad.size);
      if (!plans.length) return false;
      const going = new Map(); // from the inside out: what is moved gets small
      for (const text of texts) {
        let open = plans.filter((plan) => plan.bad.has(text));
        for (let n = text.parentNode; n !== root; n = n.parentNode) {
          open = open.filter((plan) => !plan.looked.has(n));
          if (!open.length) break;
          const here = open.filter((plan) => plan.looked.add(n) && goes(n, plan.field, plan.want));
          for (const plan of here) plan.going.add(n);
          if (here.length) going.set(n, [...(going.get(n) ?? []), ...here.map((plan) => plan.field)]);
        }
      }
      // The text beside the range goes on showing what it showed.
      for (const plan of plans) {
        const cut = [...plan.going].filter((el) => edges.has(el));
        for (const el of cut.filter((e) => !cut.some((o) => o !== e && o.contains(e)))) {
          for (let n = el.firstChild; n && el.contains(n); n = following(n, root, isShut)) {
            if (!isText(n) || mine.has(n)) continue;
            const had = shownIn(n.parentNode, plan.field, plan.known);
            if (had !== undefined && had !== null && had !== OFF[plan.field]) plan.goal.set(n, had);
          }
        }
      }
      const bare = new Set();
      for (const [el, names] of going) {
        const now = strip(el, names, format.charStyleId);
        if (!now) bare.add(el);
        else if (edges.has(el)) edges.add(now);
      }
      unwrap(bare);
      for (const { field, goal } of plans) {
        const now = new Map(), need = new Map();
        for (const [text, value] of goal) {
          if (value === DEFAULT) continue;
          const have = shownIn(text.parentNode, field, now);
          const isRight = mine.has(text) ? isSame(field, have, value) : have === value;
          if (!isRight && canWrite(field, value)) need.set(text, value);
        }
        if (need.size) put(field, need);
      }
      return true;
    }

    const isDone = (fields) => fields.every((field) => !badOf(field, new Map()).length);
    return {
      made,
      // False: something could not be done. One field can change what another shows (a relative
      // size, two lines in one declaration): then there is one more round.
      run() {
        const fields = CHAR_FIELDS.filter((field) => format.char[field] !== null);
        // what can only be taken away and is still there after a round stays
        for (let round = 0; round < 3; round++) {
          if (!paint(fields)) return true;
          if (fields.every((field) => format.char[field] === DEFAULT || !badOf(field, new Map()).length)) break;
        }
        return isDone(fields);
      },
    };
  }

  // Joins an element with an equal one beside it: <b>a</b><b>b</b>.
  function join(el) {
    const isEqual = (n) => n && n.nodeName === el.nodeName && (n.getAttribute("style") || "") === (el.getAttribute("style") || "")
      && [n, el].every((x) => [...x.attributes].every((a) => a.name === "style" || a.name.startsWith("_moz")));
    if (!el.parentNode) return;
    if (isEqual(el.nextSibling)) {
      el.append(...el.nextSibling.childNodes);
      el.nextSibling.remove();
    }
    if (isEqual(el.previousSibling)) {
      el.previousSibling.append(...el.childNodes);
      el.remove();
    }
  }

  // ---- the paragraph part -------------------------------------------------------

  const isSamePart = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Writes on one paragraph what the format says and the paragraph does not show yet. In a table
  // cell only the alignment. margins(el): the {top, bottom} of a paragraph that declares none.
  // shown: what the paragraph shows where it declares nothing, as far as the caller knows.
  function writeParagraph(el, root, para, inCell, margins, shown, warn) {
    const have = paraOf(el, root), fmt = CS.cssText.fmtPt;
    const isNew = (field) => para[field] !== null && para[field] !== DEFAULT && !isSamePart(para[field], have[field] ?? fieldOf(field, shown[field]));
    if (para.align === DEFAULT) {
      setStyle(el, { "text-align": null });
      el.removeAttribute("align");
    } else if (isNew("align")) CS.para.setAlign([el], para.align);
    if (inCell) return;
    if (para.lineSpacing === "normal") {
      if (have.lineSpacing !== null) CS.para.setLineSpacing([el], CS.para.lineSpacing({ clear: true }));
    } else if (isNew("lineSpacing")) {
      CS.para.setLineSpacing([el], CS.para.lineSpacing(typeof para.lineSpacing === "number" ? { multiple: para.lineSpacing } : para.lineSpacing));
    }
    const sides = { top: "spaceBeforePt", bottom: "spaceAfterPt", ...(isItem(el) ? null : { left: "indentLeftPt", right: "indentRightPt" }) };
    const values = {}, isBare = para.spaceBeforePt === DEFAULT && para.spaceAfterPt === DEFAULT;
    for (const [side, field] of Object.entries(sides)) {
      if (isNew(field)) values[side] = fmt(para[field]);
      else if (para[field] !== DEFAULT || CS.para.marginOf(el, side) === null) continue;
      // top and bottom go together only
      else if (isBare || side === "left" || side === "right") values[side] = null;
      else values[side] = fmt(margins(el)[side]);
    }
    if (Object.keys(values).length) {
      // top and bottom always, or some programs drop the one that is there
      const missing = isBare ? [] : ["top", "bottom"].filter((side) => values[side] === undefined && CS.para.marginOf(el, side) === null);
      if (missing.length) {
        const shown = margins(el);
        for (const side of missing) values[side] = fmt(shown[side]);
      }
      CS.para.setMargins(el, values);
    }
    if (para.firstLinePt === DEFAULT && !isItem(el)) setStyle(el, { "text-indent": null });
    if (isItem(el) || !isNew("firstLinePt")) return;
    // A first line that hangs out further than the paragraph is indented would leave the page.
    const left = lengthOf(CS.para.marginOf(el, "left"), "indentLeftPt") ?? 0;
    if (-para.firstLinePt > left) warn("first-line");
    else setStyle(el, { "text-indent": fmt(para.firstLinePt) });
  }

  // ---- styles --------------------------------------------------------------------

  // The definition of a style in the caller's set, or null.
  function styleOf(set, id, kind) {
    if (set === undefined || set === null || !CS.style) return null;
    try {
      const def = CS.style.resolve(set, id);
      return def?.kind === kind ? def : null;
    } catch {
      return null; // no style set
    }
  }

  // Does something while <hr> stand in for the closed parts: the styles make no span over a block.
  function withoutShut(root, work) {
    const aside = [...root.querySelectorAll(`${FENCES},${MUTE}`)].filter((el) => {
      for (let n = el.parentNode; n !== root; n = n.parentNode) if (isShut(n)) return false;
      return true;
    }).map((el) => ({ el, hole: root.ownerDocument.createElement("hr") }));
    for (const { el, hole } of aside) el.replaceWith(hole);
    try {
      return work();
    } finally {
      for (const { el, hole } of aside) hole.replaceWith(el);
    }
  }

  // A paragraph style on elements. Returns the elements that stand for them.
  function setParagraphStyle(elements, def, set) {
    const wanted = elements.filter((el) => markOf(el) !== def.id);
    if (!wanted.length) return elements;
    const indents = wanted.map((el) => (isItem(el) && el.nodeName !== "LI"
      ? { "margin-left": CS.para.marginOf(el, "left"), "margin-right": CS.para.marginOf(el, "right"), "text-indent": CS.cssText.getProp(el.getAttribute("style") || "", "text-indent") }
      : null));
    const { ok, blocks } = CS.style.apply(wanted, def, { set });
    if (!ok) return null;
    blocks.forEach((el, i) => indents[i] && setStyle(el, indents[i]));
    return elements.map((el) => (wanted.includes(el) ? blocks[wanted.indexOf(el)] : el));
  }

  // A character style on what stands between two nodes. False: it could not be put there.
  function setCharStyle(root, start, end, def, set) {
    const units = (stop) => {
      let sum = 0;
      for (let n = root.firstChild; n && n !== stop; n = following(n, root, () => false)) {
        if (n.nodeType === 3 || /^(BR|IMG)$/.test(n.nodeName)) sum += CS.char.units(n);
      }
      return sum;
    };
    const selector = `span[${MARKER}="${def.id}"]`, before = new Set(root.querySelectorAll(selector));
    const { ok } = CS.style.apply([root], def, { set, from: units(start), to: units(end) });
    // the layout between blocks is no text
    for (const span of root.querySelectorAll(selector)) if (!before.has(span) && isLayout(span)) span.replaceWith(...span.childNodes);
    return ok;
  }

  // ---- applying ------------------------------------------------------------------

  // A place inside a closed part moves out of it: forward at the start of a range, else back.
  function outside({ node, offset }, root, forward) {
    let shut = null;
    for (let n = node; n !== root; n = n.parentNode) if (isShut(n)) shut = n;
    if (!shut) return { node, offset, shut };
    const at = Array.prototype.indexOf.call(shut.parentNode.childNodes, shut);
    return { node: shut.parentNode, offset: forward ? at + 1 : at, shut };
  }

  // The text nodes between two places, cut at the places; a character of two units stays whole.
  // cut: the parts of a text, which are text even when they are white space only.
  function nodesIn(from, to, root) {
    const nodes = [], cut = new Set();
    let hasFence = false;
    const end = to.node.nodeType === 3 && to.offset === 0 ? to.node : nodeFrom(to, root);
    for (let n = from.node.nodeType === 1 ? nodeFrom(from, root) : from.node; n && n !== end; n = following(n, root, isShut)) {
      if (n.nodeType === 1) hasFence ||= isFence(n);
      else if (n.nodeType === 3 && CS.char.units(n) > 0 && !(n === from.node && from.offset === n.data.length)) nodes.push(n);
    }
    const last = nodes.length - 1;
    const isPair = (node, at) => /^[\ud800-\udbff][\udc00-\udfff]$/.test(node.data.slice(at - 1, at + 1));
    const isCut = [0, last].map((i) => last >= 0 && isText(nodes[i]));
    if (last >= 0 && nodes[last] === to.node) {
      const at = isPair(to.node, to.offset) ? to.offset + 1 : to.offset;
      if (at < to.node.data.length) to.node.splitText(at);
    }
    if (last >= 0 && nodes[0] === from.node) {
      const at = isPair(from.node, from.offset) ? from.offset - 1 : from.offset;
      if (at > 0) nodes[0] = from.node.splitText(at);
    }
    [0, last].forEach((n, i) => isCut[i] && cut.add(nodes[n]));
    return { nodes, cut, hasFence };
  }

  // range: {startNode, startOffset, endNode, endOffset} inside `root`. opts: paragraph (true or
  // false; without it the range decides), base (as for pick, but what text shows that nobody formats),
  // set (the style set), margins(block) -> {topPt, bottomPt} (what a paragraph shows that declares
  // no margins), shown(block) -> {align, lineSpacing, ...} (all it shows where it declares nothing; what
  // is equal is not written). Returns {changed, withParagraph, warnings}. Warnings: format, range (both: nothing
  // done), fence, no-word, kept, margins, first-line, style-set. The nodes of the range are not
  // valid after.
  function apply(root, range, format, opts) {
    const result = { changed: false, withParagraph: false, warnings: [] };
    const warn = (warning) => {
      if (!result.warnings.includes(warning)) result.warnings.push(warning);
      return result;
    };
    const checked = validate(format);
    if (!checked.ok) return warn("format");
    const places = placesOf(root, range);
    if (!places) return warn("range");
    const { para, charStyleId } = checked.format, { set, margins } = opts || {};
    const before = root.innerHTML;
    let from = outside(places.from, root, true), to = outside(places.to, root, false);
    if ([from, to].some((p) => p.shut && isFence(p.shut))) warn("fence");
    const isShutIn = from.shut !== null && from.shut === to.shut;

    // Everything is found before anything is changed.
    const asked = opts?.paragraph;
    let targets = [], nodes = [], cut = new Set();
    if (!isShutIn && PARA_FIELDS.some((field) => para[field] !== null) && asked !== false) {
      const found = reach(root, from, to, isShut);
      if (asked === true || places.collapsed || found.whole) targets = found.targets;
    }
    const word = places.collapsed && !isShutIn ? wordAt(from, root) : null;
    if (word) [from, to] = word;
    if (!isShutIn && (word || !places.collapsed)) {
      const found = nodesIn(from, to, root);
      ({ nodes, cut } = found);
      if (found.hasFence) warn("fence");
    }

    // The paragraphs; lines of loose text become some.
    const cellOf = (node) => {
      const cell = (node.nodeType === 1 ? node : node.parentElement).closest("td,th");
      return !!cell && cell !== root && root.contains(cell);
    };
    let paragraphs = [];
    for (const { el, first: head, stop, parent } of targets) {
      const inCell = cellOf(el ?? parent);
      if (inCell && para.align === null) continue;
      // a line has nothing that could be taken from it
      if (!el && PARA_FIELDS.every((field) => para[field] === null || para[field] === DEFAULT || (inCell && field !== "align")
        || (field === "lineSpacing" && para[field] === "normal"))) continue;
      result.withParagraph = true;
      if (el) {
        paragraphs.push({ el, inCell });
        continue;
      }
      const have = paraOf(head, root);
      if (inCell && have.align === para.align) continue;
      const line = [];
      for (let n = head; n && n !== stop; n = n.nextSibling) line.push(n);
      const p = CS.para.wrapLine(line);
      CS.para.setMargins(p, { top: "0pt", bottom: "0pt" }); // a line has no space round it
      paragraphs.push({ el: p, inCell });
    }

    // White space that ended a loose line is text now, so what is text is asked only here.
    const isWanted = (n) => isText(n) || cut.has(n);
    let texts = nodes.filter(isWanted);

    // The styles first: what the format says beside them comes on top.
    const paraStyle = para.styleId !== null && paragraphs.some((p) => !p.inCell) ? styleOf(set, para.styleId, "paragraph") : undefined;
    const charStyle = charStyleId !== null && texts.length ? styleOf(set, charStyleId, "character") : undefined;
    if (paraStyle === null || charStyle === null) warn("style-set");
    if (paraStyle || charStyle) {
      const start = root.ownerDocument.createComment(""), end = root.ownerDocument.createComment("");
      if (texts.length) {
        texts[0].before(start);
        texts[texts.length - 1].after(end);
      }
      withoutShut(root, () => {
        if (paraStyle) {
          const free = paragraphs.filter((p) => !p.inCell), blocks = setParagraphStyle(free.map((p) => p.el), paraStyle, set);
          if (blocks) free.forEach((p, i) => (p.el = blocks[i]));
          else warn("style-set");
        }
        const nearest = (n) => chainOf(n, root).find((el) => el.nodeName === "SPAN" && markOf(el) !== null && !isParagraphSpan(el));
        if (charStyle && texts.some((t) => !root.contains(t) || !nearest(t) || markOf(nearest(t)) !== charStyle.id)) {
          if (!setCharStyle(root, start, end, charStyle, set)) warn("style-set");
        }
      });
      if (texts.length) {
        texts = [];
        for (let n = start; n !== end; n = following(n, root, isShut)) if (isWanted(n)) texts.push(n);
        start.remove();
        end.remove();
      }
    }

    if (texts.length) {
      const base = Object.fromEntries(CHAR_FIELDS.map((field) => [field, isObject(opts?.base) ? fieldOf(field, opts.base[field]) : null]));
      const work = painter(root, texts, checked.format, base);
      if (!work.run()) warn("kept");
      root.normalize();
      for (const el of work.made) join(el);
    }

    const shownMargins = (el) => {
      let shown = null;
      try {
        shown = typeof margins === "function" ? margins(el) : null;
      } catch {
        // as without the function
      }
      const [top, bottom] = [shown?.topPt, shown?.bottomPt].map((pt) => inside(pt, NUMBERS.spaceBeforePt));
      if (top === null || bottom === null) warn("margins");
      return { top: top ?? 0, bottom: bottom ?? 0 };
    };
    const shownOf = (el) => {
      try {
        const shown = typeof opts?.shown === "function" ? opts.shown(el) : null;
        return isObject(shown) ? shown : {};
      } catch {
        return {}; // as without the function
      }
    };
    for (const { el, inCell } of paragraphs) writeParagraph(el, root, para, inCell, shownMargins, shownOf(el), warn);
    root.normalize();

    if (places.collapsed && !isShutIn && !word && !result.withParagraph) warn("no-word");
    result.changed = root.innerHTML !== before;
    return result;
  }

  // ---- arming --------------------------------------------------------------------

  const idle = () => ({ mode: "idle", format: null });
  const answer = (state, ...effects) => ({ state, effects });
  const off = { type: "cursor-off" };

  // state: {mode: "idle" | "once" | "locked", format}. event: {type, format}: click and dblclick
  // carry the format picked at that moment. Nothing is changed; the answer is a new state and what
  // to do now.
  function next(state, event) {
    // a state without a good format is none: nothing could be applied
    const isArmed = (state?.mode === "once" || state?.mode === "locked") && validate(state.format).ok;
    const now = isArmed ? state : idle();
    const armed = now.mode !== "idle";
    const type = event?.type;
    if (type === "click" || type === "dblclick") {
      if (armed && type === "click") return answer(idle(), off);
      if (now.mode === "locked") return answer(now);
      if (now.mode === "once") return answer({ mode: "locked", format: now.format }, { type: "cursor-on", mode: "locked" });
      const checked = validate(event.format);
      if (!checked.ok) return answer(idle(), { type: "notice", code: "no-format" });
      const mode = type === "click" ? "once" : "locked";
      return answer({ mode, format: checked.format }, { type: "cursor-on", mode });
    }
    if (!armed) return answer(now);
    if (type === "selected") {
      const paint = { type: "apply", format: now.format };
      return now.mode === "once" ? answer(idle(), paint, off) : answer(now, paint);
    }
    if (type === "esc" || type === "compose-closed") return answer(idle(), off);
    if (type === "typed" || type === "popup-closed") return now.mode === "once" ? answer(idle(), off) : answer(now);
    if (type === "source-gone") return answer(idle(), off, { type: "notice", code: "source-gone" });
    return answer(now);
  }

  CS.painter = { UNDECLARED, pick, declaredAt, mustGo, apply, validate, machine: { initial: idle, next } };
})((globalThis.CS = globalThis.CS || {}));
