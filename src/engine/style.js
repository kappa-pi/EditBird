/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.style: the styles gallery. A style is plain data; applying it writes inline CSS on a detached
// copy of a part of the message and marks the element with data-cs-style (the mark has no look).
// The rules are listed in docs/styles.md.
// Needs engine/css-text.js, engine/output-rules.js, engine/island.js, engine/char.js and
// engine/para.js loaded first.
(function (CS) {
  "use strict";

  const MARKER = "data-cs-style";
  const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
  // Marks other parts of the add-on write (table styles, boxes).
  const RESERVED = new Set(["table-header", "box", "constructor", "prototype"]);
  const FONT_NAME = /^[\p{L}\p{M}\p{N}_. -]{1,100}$/u;
  const CSS_WIDE = /^(inherit|initial|unset|revert|revert-layer|default)$/i;
  // Control characters, line separators and what turns the direction of the text round it.
  // eslint-disable-next-line no-control-regex
  const CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
  const MAX_NAME = 100;
  const MAX_STYLES = 200; // beside the built-in ones
  const ALIGNMENTS = ["left", "center", "right", "justify"];
  const NUMBERS = {
    sizePt: [1, 400], spaceBeforePt: [0, 400], spaceAfterPt: [0, 400], indentLeftPt: [0, 1000],
    indentRightPt: [0, 1000], firstLinePt: [-1000, 1000],
  };
  const FIELDS = [
    "id", "name", "kind", "basedOn", "next", "font", "sizePt", "bold", "italic", "underline", "color",
    "highlight", "align", "lineSpacing", "spaceBeforePt", "spaceAfterPt", "indentLeftPt",
    "indentRightPt", "firstLinePt", "keepTag",
  ];
  const LOOK_FIELDS = FIELDS.slice(5);
  const PARAGRAPH_ONLY = [
    "next", "align", "lineSpacing", "spaceBeforePt", "spaceAfterPt", "indentLeftPt",
    "indentRightPt", "firstLinePt", "keepTag",
  ];
  // What a paragraph style has when nothing along basedOn says otherwise.
  const PARAGRAPH_BASE = {
    bold: false, italic: false, underline: false, spaceBeforePt: 0, spaceAfterPt: 0,
    indentLeftPt: 0, indentRightPt: 0, firstLinePt: 0, keepTag: false,
  };

  const PARAGRAPH = /^(P|H[1-6]|LI|PRE|DIV|ADDRESS)$/;
  const HEADING = /^H([1-6])$/;
  const LIST = /^(UL|OL|LI)$/;
  const NOT_INLINE = "p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,dl,dt,dd,table,tbody,thead,tfoot,tr,td,th,caption,blockquote,pre,hr,center,address";
  const STRUCTURE = /^(TABLE|TBODY|THEAD|TFOOT|TR|UL|OL|DL|COLGROUP)$/;

  const isElement = (node) => !!node && node.nodeType === 1 && typeof node.getAttribute === "function";

  // ---- definitions ------------------------------------------------------------

  const define = (id, name, kind, values) => {
    const def = Object.fromEntries(FIELDS.map((field) => [field, null]));
    return Object.assign(def, { id, name, kind }, values);
  };
  const paragraph = (id, name, values, next = "normal") => define(id, name, "paragraph", {
    basedOn: id === "normal" ? null : "normal", next, ...values,
  });
  const heading = (n, font, sizePt, spaceBeforePt) => paragraph(`heading${n}`, `Heading ${n}`, {
    font, sizePt, color: "#0f4761", spaceBeforePt, spaceAfterPt: 4,
  });

  // The built-in set, as new objects. defaults: {font, sizePt} of the message default, for Normal.
  function builtins(defaults) {
    const font = fieldOf("font", defaults?.font) ?? "Aptos", sizePt = fieldOf("sizePt", defaults?.sizePt) ?? 12;
    return [
      paragraph("normal", "Normal", { font, sizePt, spaceBeforePt: 0, spaceAfterPt: 0 }),
      paragraph("no-spacing", "No Spacing", { spaceBeforePt: 0, spaceAfterPt: 0, lineSpacing: 1 }, "no-spacing"),
      paragraph("title", "Title", { font: "Aptos Display", sizePt: 28, spaceAfterPt: 4 }),
      paragraph("subtitle", "Subtitle", { sizePt: 14, color: "#595959", spaceAfterPt: 8 }),
      heading(1, "Aptos Display", 20, 18),
      heading(2, "Aptos Display", 16, 8),
      heading(3, "Aptos", 14, 8),
      paragraph("quote", "Quote", { italic: true, color: "#404040", align: "center", spaceBeforePt: 8, spaceAfterPt: 8 }),
      paragraph("intense-quote", "Intense Quote", {
        italic: true, color: "#0f4761", align: "center", spaceBeforePt: 18, spaceAfterPt: 18,
        indentLeftPt: 43.2, indentRightPt: 43.2,
      }),
      paragraph("code", "Code", { font: "Consolas", sizePt: 10 }, "code"),
      define("emphasis", "Emphasis", "character", { italic: true }),
      define("strong", "Strong", "character", { bold: true }),
    ];
  }
  const BUILTIN_KIND = new Map(builtins().map((def) => [def.id, def.kind]));

  const isId = (value) => typeof value === "string" && ID.test(value) && !RESERVED.has(value);
  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const colorOf = (value) => {
    if (value === "auto") return value;
    return typeof value === "string" && value.length <= 40 ? CS.cssText.normalizeColor(value) : null;
  };
  function lineSpacingOf(value) {
    if (typeof value === "number") return CS.para.lineSpacing({ multiple: value }) ? value : null;
    if (!isObject(value) || Object.keys(value).join() !== "exactPt") return null;
    return CS.para.lineSpacing({ exactPt: value.exactPt }) ? { exactPt: value.exactPt } : null;
  }

  // One field of a stored definition in its plain form, or null when it is not good.
  function fieldOf(field, value) {
    if (field === "id") return isId(value) ? value : null;
    if (field === "basedOn" || field === "next") return isId(value) ? value : null;
    if (field === "kind") return value === "paragraph" || value === "character" ? value : null;
    if (field === "name") {
      return typeof value === "string" && value.trim() !== "" && value.length <= MAX_NAME && !CONTROL.test(value)
        ? value : null;
    }
    if (field === "font") {
      const name = typeof value === "string" && value.length <= MAX_NAME ? value.trim() : "";
      return name !== "" && FONT_NAME.test(name) && !CSS_WIDE.test(name) ? name : null;
    }
    if (field === "color" || field === "highlight") return colorOf(value);
    if (field === "align") return ALIGNMENTS.includes(value) ? value : null;
    if (field === "lineSpacing") return lineSpacingOf(value);
    if (field in NUMBERS) {
      const [low, high] = NUMBERS[field];
      return typeof value === "number" && value >= low && value <= high ? Number(value.toFixed(2)) : null;
    }
    return typeof value === "boolean" ? value : null;
  }

  // Data from storage is not trusted. Returns {ok, def, errors}: def is a clean copy with every
  // field (null: not set), errors the names of the fields that are wrong; def is null then.
  function validate(input) {
    if (!isObject(input)) return { ok: false, def: null, errors: ["definition"] };
    const errors = Object.keys(input).filter((key) => !FIELDS.includes(key));
    const def = {};
    for (const field of FIELDS) {
      const value = Object.hasOwn(input, field) ? input[field] : null;
      def[field] = value === null || value === undefined ? null : fieldOf(field, value);
      if (value !== null && value !== undefined && def[field] === null) errors.push(field);
    }
    for (const field of ["id", "name", "kind"]) if (def[field] === null && !errors.includes(field)) errors.push(field);
    const forbidden = def.kind === "character" ? PARAGRAPH_ONLY : def.kind === "paragraph" ? ["highlight"] : [];
    for (const field of forbidden) if (def[field] !== null) errors.push(field);
    return errors.length ? { ok: false, def: null, errors } : { ok: true, def, errors: [] };
  }

  // The definition and those it is based on, nearest first; null for a cycle, a missing one or one
  // of the other kind.
  function chainOf(byId, def) {
    const chain = [def], seen = new Set([def.id]);
    for (let d = def; d.basedOn;) {
      const parent = byId.get(d.basedOn);
      if (!parent || seen.has(parent.id) || parent.kind !== def.kind) return null;
      seen.add(parent.id);
      chain.push(parent);
      d = parent;
    }
    return chain;
  }
  // Does basedOn lead from a definition back to itself?
  function isInCycle(byId, def) {
    const seen = new Set();
    for (let d = byId.get(def.basedOn); d && !seen.has(d.id); d = byId.get(d.basedOn)) {
      if (d.id === def.id) return true;
      seen.add(d.id);
    }
    return false;
  }

  // A whole set from storage. The set that comes back can always be used: every built-in style is
  // in it with its kind (a missing or wrong one from builtins(defaults)), the definitions that are
  // not good are left out, and a basedOn or next that leads nowhere is Normal (basedOn of a
  // character style: none). ok only when nothing was wrong; a missing built-in style is not.
  // errors: [{id, field}].
  function validateSet(input, defaults) {
    const own = builtins(defaults), nativeOf = new Map(own.map((def) => [def.id, def]));
    const useless = { ok: false, set: own, errors: [{ id: null, field: "set" }] };
    if (!Array.isArray(input) || input.length > MAX_STYLES + own.length) return useless;
    const errors = [], byId = new Map();
    for (const item of input) {
      const result = validate(item), id = isObject(item) && isId(item.id) ? item.id : null;
      if (result.ok && nativeOf.has(id) && nativeOf.get(id).kind !== result.def.kind) {
        result.ok = false;
        result.errors.push("kind");
      }
      if (!result.ok) errors.push(...result.errors.map((field) => ({ id, field })));
      else if (byId.has(id)) errors.push({ id, field: "id" });
      const def = result.ok ? result.def : nativeOf.get(id);
      if (def && !byId.has(id)) byId.set(id, def);
    }
    for (const [id, def] of nativeOf) if (!byId.has(id)) byId.set(id, def);
    if (byId.size > MAX_STYLES + own.length) return useless;
    for (const def of byId.values()) {
      if (def.basedOn && (def.id === "normal" || byId.get(def.basedOn)?.kind !== def.kind || isInCycle(byId, def))) {
        errors.push({ id: def.id, field: "basedOn" });
        def.basedOn = def.kind === "paragraph" && def.id !== "normal" ? "normal" : null;
      }
      if (def.next && byId.get(def.next)?.kind !== "paragraph") {
        errors.push({ id: def.id, field: "next" });
        def.next = "normal";
      }
    }
    return { ok: errors.length === 0, set: [...byId.values()], errors };
  }
  // The set a function works on: what a caller hands over is not trusted either.
  const cleanSet = (set) => (set === undefined || set === null ? builtins() : validateSet(set).set);

  // 1 to 3 when the style is, or is based on, a built-in heading.
  const headingLevel = (chain) => {
    for (const def of chain) {
      const m = /^heading([1-3])$/.exec(def.id);
      if (m) return Number(m[1]);
    }
    return 0;
  };

  function resolveIn(byId, def) {
    const chain = chainOf(byId, def);
    if (!chain) return null;
    const out = { id: def.id, name: def.name, kind: def.kind, basedOn: def.basedOn ?? null };
    for (const field of LOOK_FIELDS) {
      const found = chain.find((d) => d[field] !== null && d[field] !== undefined);
      out[field] = found ? found[field] : def.kind === "paragraph" ? PARAGRAPH_BASE[field] ?? null : null;
    }
    for (const field of ["color", "highlight"]) if (out[field] === "auto") out[field] = null;
    const level = def.kind === "paragraph" ? headingLevel(chain) : 0;
    const next = def.next && byId.get(def.next)?.kind !== "paragraph" ? "normal" : def.next;
    out.next = def.kind === "paragraph" ? next ?? (level ? "normal" : def.id) : null;
    // The element the style is written as; null: the element that is there stays.
    out.tag = def.kind !== "paragraph" || out.keepTag ? null : level ? `h${level}` : "p";
    return out;
  }

  const mapOf = (set) => new Map(set.map((def) => [def.id, def]));
  // The definition with everything it inherits, or null: unknown id.
  function resolve(set, id) {
    const byId = mapOf(cleanSet(set)), def = byId.get(id);
    return def ? resolveIn(byId, def) : null;
  }
  // The same for a definition that need not be in the set; it is validated first.
  function resolveDef(set, def) {
    if (!isObject(def)) return null;
    const plain = { ...def };
    delete plain.tag; // a resolved definition has this one more
    const checked = validate(plain);
    if (!checked.ok || (BUILTIN_KIND.get(checked.def.id) ?? checked.def.kind) !== checked.def.kind) return null;
    return resolveIn(mapOf(set).set(checked.def.id, checked.def), checked.def);
  }

  // ---- what a definition writes -------------------------------------------------

  const OWNED = [
    "font", "font-family", "font-size", "font-weight", "font-style", "text-decoration",
    "text-decoration-line", "color", "text-align", "line-height", "mso-line-height-rule", "mso-line-height-alt", "margin",
    "margin-top", "margin-right", "margin-bottom", "margin-left", "text-indent",
  ];
  // The indent of a list item belongs to its list.
  const LIST_OWNED = ["margin-right", "margin-left", "text-indent"];
  const ITEM_OWNED = OWNED.filter((name) => name !== "margin" && !LIST_OWNED.includes(name));

  const without = (decls, names) => Object.fromEntries(Object.entries(decls).filter(([name]) => !names.includes(name)));

  // The character part of a resolved definition. heading: what says "not bold" must be written,
  // because the element shows it by itself.
  function textDecls(d, isHeading) {
    return {
      "font-family": d.font ? CS.out.fontStack(d.font) : null,
      "font-size": d.sizePt ? CS.cssText.fmtPt(d.sizePt) : null,
      "font-weight": d.bold ? "bold" : d.bold === false && isHeading ? "normal" : null,
      "font-style": d.italic ? "italic" : null,
      "text-decoration": d.underline ? "underline" : null,
      "color": d.color,
    };
  }
  // What a character style writes on its span.
  const spanDecls = (d) => ({
    ...textDecls(d, false),
    "font-weight": d.bold === null ? null : d.bold ? "bold" : "normal",
    "background-color": d.highlight,
  });

  function blockDecls(d, tag) {
    const fmt = CS.cssText.fmtPt, spacing = d.lineSpacing;
    return {
      ...textDecls(d, HEADING.test(tag.toUpperCase())),
      "text-align": d.align,
      ...(spacing === null ? null
        : CS.para.lineSpacing(typeof spacing === "number" ? { multiple: spacing } : spacing)),
      "margin-top": fmt(d.spaceBeforePt),
      "margin-right": fmt(d.indentRightPt),
      "margin-bottom": fmt(d.spaceAfterPt),
      "margin-left": fmt(d.indentLeftPt),
      "text-indent": d.firstLinePt ? fmt(d.firstLinePt) : null,
    };
  }

  const prop = (el, name) => CS.cssText.getProp(el.getAttribute("style") || "", name);
  const markOf = (el) => el.getAttribute(MARKER);
  const firstFamily = (list) => String(list || "").split(",")[0].trim().replace(/^["']|["']$/g, "");
  const family = (list) => firstFamily(list).toLowerCase();
  const isBold = (value) => /^(bold|bolder|[6-9]\d\d|1000)$/i.test(value);

  function setStyle(el, decls) {
    const style = CS.cssText.setProps(el.getAttribute("style") || "", decls);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  // Replaces the listed properties of an element by these; others stay.
  function writeStyle(el, owned, decls) {
    const rest = CS.cssText.setProps(el.getAttribute("style") || "", Object.fromEntries(owned.map((name) => [name, null])));
    const style = CS.cssText.setProps(rest, decls);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  // The mark is the last attribute, so that writing a style twice gives the same text.
  function setMark(el, id) {
    el.removeAttribute(MARKER);
    el.setAttribute(MARKER, id);
  }

  // Do two values of a property show the same?
  function sameValue(name, a, b) {
    if (name === "font-family") return family(a) === family(b);
    if (name === "font-weight") return isBold(a) === isBold(b);
    const key = name === "font-size" ? CS.cssText.toPt : name === "line-height" ? lineKey : /color$/.test(name) ? CS.cssText.normalizeColor : () => null;
    return (key(a) ?? a.trim().toLowerCase()) === (key(b) ?? b.trim().toLowerCase());
  }

  // What the functions below need to know of the styles. set: a clean set; was: the clean set
  // before a change; d: the resolved style that is being written; again: its id when everything of
  // the present style on an element counts as the style's, also with another value.
  function contextOf(set, { was = null, d = null, again = null } = {}) {
    const byId = mapOf(set), old = was && mapOf(was), known = new Map();
    const written = (e) => (e.kind === "character" ? spanDecls(e) : without(blockDecls(e, "p"), LIST_OWNED));
    // The declarations a style writes, one object for each definition of it that is known.
    const looks = (id) => {
      if (!known.has(id)) {
        const defs = [byId, old].map((map) => (map?.has(id) ? resolveIn(map, map.get(id)) : null));
        known.set(id, [...defs, d?.id === id ? d : null].filter(Boolean).map(written));
      }
      return known.get(id);
    };
    return {
      // Is what an element says of a property what its style wrote there?
      isStyles(el, name) {
        const id = markOf(el), value = prop(el, name);
        return looks(id).some((look) => (look[name] ?? null) !== null && (again === id || sameValue(name, value, look[name])));
      },
      looks,
      // The span that holds the character part of a paragraph style in a list item.
      isItemSpan(span) {
        const def = byId.get(markOf(span));
        return def ? def.kind === "paragraph" : markOf(span) === span.closest("li")?.getAttribute(MARKER);
      },
    };
  }

  // ---- the elements -------------------------------------------------------------

  function retag(el, tag) {
    if (el.localName === tag) return el;
    const out = el.ownerDocument.createElement(tag);
    for (const a of el.attributes) out.setAttribute(a.name, a.value);
    out.append(...el.childNodes);
    if (el.parentNode) el.replaceWith(out);
    return out;
  }

  // Preformatted text looks the same when it becomes an ordinary paragraph: a line end becomes a
  // <br>, a tab four spaces, and a space that would not show there a no-break space. That is every
  // space but one that stands between two characters of its line.
  function keepSpaces(root) {
    const doc = root.ownerDocument;
    let lineStart = true, open = null; // open: a space, as [text node, index], the line may end after
    const fix = (node, i) => node.replaceData(i, 1, "\u00a0");
    const endLine = () => {
      if (open) fix(...open);
      open = null;
      lineStart = true;
    };
    const line = (node) => {
      const text = node.data;
      for (let i = 0; i < text.length; i += 1) {
        if (text[i] !== " ") open = null;
        else {
          if (open) fix(...open);
          open = lineStart ? null : [node, i];
          if (lineStart) fix(node, i);
        }
        lineStart = false;
      }
    };
    const walk = (el) => {
      for (const node of [...el.childNodes]) {
        if (node.nodeType === 3) {
          const lines = node.data.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
          lines.forEach((data, i) => {
            if (i) {
              endLine();
              node.before(doc.createElement("br"));
            }
            if (!data) return;
            const text = doc.createTextNode(data);
            node.before(text);
            line(text);
          });
          node.remove();
        } else if (node.nodeName === "BR") endLine();
        else if (node.nodeName === "IMG") {
          open = null;
          lineStart = false;
        } else if (node.nodeType === 1) {
          const block = node.matches(NOT_INLINE);
          if (block) endLine();
          walk(node);
          if (block) endLine();
        }
      }
    };
    walk(root);
    endLine();
  }

  function isPreformatted(el) {
    const value = prop(el, "white-space");
    return value === null ? el.nodeName === "PRE" : /^(pre|pre-wrap|break-spaces)$/i.test(value);
  }

  // A block that only holds other blocks is no paragraph.
  const isParagraph = (el) => PARAGRAPH.test(el.nodeName)
    && !(/^(DIV|ADDRESS)$/.test(el.nodeName) && el.querySelector("p,h1,h2,h3,h4,h5,h6,li,pre,div,address,table,ul,ol,blockquote"));

  // Is a node inside `el` its own content: not in a quote or signature in it, and for a list item
  // not in one of its sub-lists?
  const isOwn = (node, el) => CS.island.fenceOf(node) === CS.island.fenceOf(el)
    && (el.nodeName !== "LI" || (node.nodeType === 1 ? node : node.parentNode).closest("li") === el);
  const markedSpans = (el) => [...el.querySelectorAll(`span[${MARKER}]`)].filter((span) => isOwn(span, el));
  const subLists = (li) => [...li.querySelectorAll("ul,ol")].filter((list) => isOwn(list, li));

  // Takes from a marked span what its style wrote. What the writer added stays on it.
  function takeLook(span, ctx) {
    const looks = ctx.looks(markOf(span)), changes = {};
    for (const name of new Set(looks.flatMap(Object.keys))) {
      if (name !== "text-decoration" && prop(span, name) !== null && ctx.isStyles(span, name)) changes[name] = null;
    }
    // Several lines stand in one declaration: only the one of the style goes.
    const lines = CS.cssText.splitValue(prop(span, "text-decoration") || "");
    if (looks.some((look) => look["text-decoration"]) && lines.includes("underline")) {
      changes["text-decoration"] = lines.filter((word) => word !== "underline").join(" ") || null;
    }
    setStyle(span, changes);
  }

  // Takes the look and the mark of its style from a span; a span left bare goes.
  function unstyle(span, ctx) {
    takeLook(span, ctx);
    span.removeAttribute(MARKER);
    if (span.nodeName === "SPAN" && CS.char.isBare(span)) span.replaceWith(...span.childNodes);
  }

  const SHORTHAND = {
    "font-family": "font", "font-size": "font", "font-weight": "font", "font-style": "font",
    "background-color": "background",
  };
  // Gives a span the look and the mark of a character style. What the writer set on it and the
  // style sets too goes on a span inside, where it shows as before.
  function restyleSpan(span, d, ctx) {
    for (const inner of markedSpans(span)) if (!ctx.isItemSpan(inner)) unstyle(inner, ctx);
    if (markOf(span) !== null) takeLook(span, ctx);
    const decls = spanDecls(d), kept = {};
    for (const [name, value] of Object.entries(decls)) {
      if (value === null) delete decls[name];
      else if (name === "text-decoration") {
        const lines = CS.cssText.splitValue(prop(span, name) || "").filter((word) => word !== "none");
        decls[name] = lines.includes(value) ? lines.join(" ") : [...lines, value].join(" ");
      } else {
        for (const own of [SHORTHAND[name], name]) if (own && prop(span, own) !== null) kept[own] = prop(span, own);
      }
    }
    if (Object.keys(kept).length) {
      const inner = span.ownerDocument.createElement("span");
      setStyle(inner, kept);
      inner.append(...span.childNodes);
      span.append(inner);
    }
    writeStyle(span, Object.keys(kept), decls);
    setMark(span, d.id);
  }

  // The text, line breaks and pictures of some sibling nodes with their place, in units of CS.char.
  function leavesOf(nodes) {
    const out = [];
    let pos = 0;
    for (const top of nodes) {
      const walker = top.ownerDocument.createTreeWalker(top, 5); // elements and text
      for (let n = top; n; n = walker.nextNode()) {
        if (n.nodeType !== 3 && !/^(BR|IMG)$/.test(n.nodeName)) continue;
        const length = CS.char.units(n);
        if (length) out.push({ node: n, pos, length });
        pos += length;
      }
    }
    return { leaves: out, length: pos };
  }

  // Splits the text at a place. Inside a character of two units the place moves by `step`, so that
  // the character stays whole. Returns the place.
  function splitAt(root, at, step) {
    const leaf = leavesOf([root]).leaves.find((l) => at > l.pos && at < l.pos + l.length);
    if (!leaf || leaf.node.nodeType !== 3) return at;
    const offset = at - leaf.pos, pair = leaf.node.data.slice(offset - 1, offset + 1);
    const shift = /^[\ud800-\udbff][\udc00-\udfff]$/.test(pair) ? step : 0;
    if (offset + shift > 0 && offset + shift < leaf.length) leaf.node.splitText(offset + shift);
    return at + shift;
  }

  // Puts spans round the units from `from` to `to` of `root`, one for each run of inline nodes, and
  // returns them. stops(element): it is not taken into a run, a run is made inside it;
  // shuts(element): nothing is done inside it. reuses(span): a run by itself needs no new span.
  // char.js has no function that returns such spans; setRun() writes one property only and takes
  // it from what is inside.
  function wrapRuns(root, from, to, { stops, shuts, reuses }) {
    // The units of every node, and the nodes that cannot be in a span, each counted once.
    const nodes = [], units = new Map(), apart = new Set();
    const walker = root.ownerDocument.createTreeWalker(root, 5);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const n of nodes.reverse()) {
      const length = n.nodeType === 3 || /^(BR|IMG)$/.test(n.nodeName) ? CS.char.units(n) : units.get(n) ?? 0;
      units.set(n, length);
      units.set(n.parentNode, (units.get(n.parentNode) ?? 0) + length);
      if (apart.has(n) || (n.nodeType === 1 && (n.matches(NOT_INLINE) || stops(n) || shuts(n)))) apart.add(n).add(n.parentNode);
    }
    const runs = [];
    const visit = (el, start) => {
      let pos = start, run = [];
      const flush = () => {
        if (run.some((n) => n.textContent !== "" || n.nodeName === "IMG" || n.querySelector?.("img"))) runs.push(run);
        run = [];
      };
      for (const child of el.childNodes) {
        const length = units.get(child) ?? 0;
        const inside = length > 0 ? pos >= from && pos + length <= to : run.length > 0 && pos < to;
        const inline = units.has(child) && !apart.has(child) && child.nodeName !== "BR";
        if (inside && inline && !STRUCTURE.test(el.nodeName)) run.push(child);
        else {
          flush();
          if (child.nodeType === 1 && length > 0 && pos < to && pos + length > from && !shuts(child)) visit(child, pos);
        }
        pos += length;
      }
      flush();
    };
    visit(root, 0);
    return runs.map((run) => {
      if (run.length === 1 && run[0].nodeName === "SPAN" && reuses(run[0])) return run[0];
      const span = root.ownerDocument.createElement("span");
      run[0].before(span);
      span.append(...run);
      return span;
    });
  }

  // Takes a new span out of the character styles round it: a run has one of them. A link is not
  // split; there the styles stay one inside the other.
  function isolate(span, root, ctx) {
    for (;;) {
      let outer = span.parentElement;
      while (outer && outer !== root && !(outer.nodeName === "SPAN" && markOf(outer) !== null && !ctx.isItemSpan(outer))) outer = outer.parentElement;
      if (!outer || outer === root) return;
      for (let n = span; n !== outer; n = n.parentNode) if (n.parentNode.nodeName === "A") return;
      for (let n = span; n !== outer; n = n.parentNode) {
        const parent = n.parentNode, left = parent.cloneNode(false), right = parent.cloneNode(false);
        while (parent.firstChild !== n) left.append(parent.firstChild);
        while (n.nextSibling) right.append(n.nextSibling);
        if (left.textContent !== "" || left.querySelector("br,img")) parent.before(left);
        else parent.before(...left.childNodes);
        if (right.textContent !== "" || right.querySelector("br,img")) parent.after(right);
        else parent.after(...right.childNodes);
      }
      unstyle(outer, ctx);
    }
  }

  // What a list item says and its sub-lists take over from it.
  const HANDED_DOWN = ["font", "font-family", "font-size", "font-weight", "font-style", "text-decoration", "color", "text-align", "line-height"];

  // A paragraph style on a list item. The indent stays. The sub-lists must not show the style: with
  // some, the character part goes on spans round the item's own content, marked like the item.
  function paintItem(li, d, ctx) {
    if (prop(li, "margin") !== null) CS.para.setMargins(li, {}); // the shorthand holds the indent too
    const lists = subLists(li), text = textDecls(d, false), decls = without(blockDecls(d, "li"), LIST_OWNED);
    if (!lists.length) {
      writeStyle(li, ITEM_OWNED, decls);
      return;
    }
    // What the item said before without a style, the sub-items go on showing.
    for (const name of HANDED_DOWN) {
      if (prop(li, name) === null || ctx.isStyles(li, name)) continue;
      for (const list of lists) if (prop(list, name) === null) setStyle(list, { [name]: prop(li, name) });
    }
    writeStyle(li, ITEM_OWNED, without(decls, Object.keys(text)));
    const spans = wrapRuns(li, 0, Infinity, {
      stops: () => false,
      shuts: (el) => /^(UL|OL)$/.test(el.nodeName) || CS.island.isFence(el) || (isParagraph(el) && markOf(el) !== null),
      reuses: () => false,
    });
    for (const span of spans) {
      if (!/[^ \t\r\n]/.test(span.textContent) && !span.querySelector("img")) {
        span.replaceWith(...span.childNodes);
        continue;
      }
      setStyle(span, text);
      setMark(span, d.id);
    }
    // Alignment and line spacing cannot be on a span: the sub-lists say what they had without them.
    const rtl = li.closest("[dir]")?.getAttribute("dir").toLowerCase() === "rtl";
    for (const [name, plain] of [["text-align", rtl ? "right" : "left"], ["line-height", "normal"]]) {
      let base = null;
      for (let el = li.parentElement; el && base === null; el = el.parentElement) base = prop(el, name);
      base ??= plain;
      const own = prop(li, name);
      for (const list of lists) {
        if (own !== null && own !== base && prop(list, name) === null) setStyle(list, { [name]: base });
        else if (own === null && prop(list, name) === base) setStyle(list, { [name]: null });
      }
    }
    for (const list of lists) CS.para.completeSpacing(list);
  }

  // A paragraph with a typed legal number (engine/legal.js) hangs on it as an item does on its list.
  const isNumbered = (el) => [...el.querySelectorAll("span[data-cs-num]")]
    .some((span) => span.closest("p,div,h1,h2,h3,h4,h5,h6,li") === el);

  // Writes a resolved paragraph style on one element; returns the element that stands for it.
  function paint(block, d, ctx) {
    let el = block;
    // Those of a list item; also in a paragraph that was one.
    for (const span of markedSpans(el)) if (ctx.isItemSpan(span)) unstyle(span, ctx);
    if (el.nodeName === "LI") paintItem(el, d, ctx);
    else {
      const tag = d.tag || el.localName;
      if (tag !== el.localName && isPreformatted(el)) {
        keepSpaces(el);
        setStyle(el, { "white-space": null });
      }
      el = retag(el, tag);
      if (isNumbered(el)) {
        if (prop(el, "margin") !== null) CS.para.setMargins(el, {}); // the shorthand holds the indent too
        writeStyle(el, ITEM_OWNED, without(blockDecls(d, tag), LIST_OWNED));
      } else writeStyle(el, OWNED, blockDecls(d, tag));
    }
    el.removeAttribute("align");
    setMark(el, d.id);
    el.normalize();
    return el;
  }

  // ---- applying -----------------------------------------------------------------

  const refused = (reason) => ({ ok: false, blocks: [], reason });
  const done = (blocks) => ({ ok: true, blocks, reason: null });

  // The blocks a caller hands over, each once: elements, or lines (sibling nodes in a row). Null
  // when one of them is neither, or two of them share a node.
  function blocksOf(blocks) {
    if (!Array.isArray(blocks) || !blocks.length) return null;
    const isNode = (n) => isElement(n) || n?.nodeType === 3;
    const isLine = (b) => b.length > 0 && b.every(isNode) && !!b[0].parentNode && b.every((n, i) => !i || b[i - 1].nextSibling === n);
    const list = [...new Set(blocks)], nodes = list.flat();
    if (!list.every((b) => (Array.isArray(b) ? isLine(b) : isElement(b))) || new Set(nodes).size !== nodes.length) return null;
    return list;
  }
  const asElement = (block) => (Array.isArray(block) ? CS.para.wrapLine(block) : block);

  // blocks: elements, or lines of loose text as CS.para.paragraphsIn gives them.
  // opts: { set } (default the built-ins); for a character style also { from, to }, in the units of
  // CS.char, from the start of the first block and in the last one. Without them: everything.
  // Returns {ok, blocks, reason}; blocks are the elements that stand for those given. ok false
  // leaves everything as it was. reason: style, selection, range, nothing (to write the style on).
  function apply(blocks, def, opts) {
    const { from, to } = opts || {}, set = cleanSet(opts?.set), d = resolveDef(set, def);
    if (!d) return refused("style");
    const list = blocksOf(blocks);
    if (!list) return refused("selection");
    const ctx = contextOf(set, { d });
    if (d.kind === "paragraph") {
      if (!list.some((b) => Array.isArray(b) || isParagraph(b))) return refused("nothing");
      return done(list.map(asElement).map((el) => (isParagraph(el) ? paint(el, d, ctx) : el)));
    }
    if ([from, to].some((n) => n !== undefined && n !== null && !Number.isInteger(n))) return refused("range");
    const parts = list.map((block, i) => {
      const { leaves, length } = leavesOf(Array.isArray(block) ? block : [block]);
      const a = i === 0 ? Math.max(0, from ?? 0) : 0, b = i === list.length - 1 ? Math.min(length, to ?? length) : length;
      const isIn = ({ node, pos, length: n }) => node.nodeName !== "BR" && pos < b && pos + n > a && (Array.isArray(block) || isOwn(node, block));
      return { block, a, b, touched: a < b && leaves.some(isIn) };
    });
    if (!parts.some((part) => part.touched)) return refused("nothing");
    return done(parts.map(({ block, a, b, touched }) => {
      const el = asElement(block);
      if (!touched) return el;
      const last = splitAt(el, b, 1), first = splitAt(el, a, -1);
      const spans = wrapRuns(el, first, last, {
        stops: (n) => n.nodeName === "A" || (n.nodeName === "SPAN" && markOf(n) !== null && ctx.isItemSpan(n)),
        // The items of a sub-list are blocks of their own.
        shuts: (n) => CS.island.isFence(n) || (el.nodeName === "LI" && /^(UL|OL)$/.test(n.nodeName)),
        reuses: (span) => markOf(span) !== null,
      });
      for (const span of spans) {
        restyleSpan(span, d, ctx);
        isolate(span, el, ctx);
      }
      el.normalize();
      return el;
    }));
  }

  // Paragraphs as the mail program writes them: what a paragraph style owns goes, and the mark. For
  // a Normal that is no style of its own; blocks: what apply() or clear() returned for it.
  function bare(blocks, set) {
    const styles = cleanSet(set), ctx = contextOf(styles, { d: resolve(styles, "normal") });
    for (const el of blocks.filter(isParagraph)) {
      for (const span of markedSpans(el)) if (ctx.isItemSpan(span)) unstyle(span, ctx);
      const owned = el.nodeName === "LI" || isNumbered(el) ? ITEM_OWNED : OWNED, isIndent = (name) => /^margin-(left|right)$/.test(name) && prop(el, name) !== null;
      // an indent that stays needs the space above and below beside it
      const keeps = LIST_OWNED.some((name) => !owned.includes(name) && isIndent(name));
      writeStyle(el, owned.filter((name) => !(keeps && /^margin-(top|bottom)$/.test(name))), {});
      el.removeAttribute(MARKER);
      el.normalize();
    }
    return blocks;
  }

  // Back to Normal: the paragraphs get it, character styles go. Direct formatting stays, also what
  // was put on the span of a character style. Of a list item its own content only.
  function clear(blocks, opts) {
    const set = cleanSet(opts?.set), d = resolve(set, "normal"), ctx = contextOf(set, { d });
    const list = blocksOf(blocks);
    if (!list) return refused("selection");
    return done(list.map(asElement).map((el) => {
      for (const span of markedSpans(el)) unstyle(span, ctx);
      el.normalize();
      return isParagraph(el) ? paint(el, d, ctx) : el;
    }));
  }

  // ---- reading ------------------------------------------------------------------

  // A line height as it is compared: "" for single, a multiple as a number.
  function lineKey(value) {
    const percent = /^\s*(\d+(?:\.\d+)?)%\s*$/.exec(value ?? "");
    const text = percent ? String(Number((percent[1] / 100).toFixed(2))) : value;
    return text === null || /^(1|1\.0+|normal)$/i.test(text) ? "" : text.toLowerCase();
  }

  // Two looks are compared as text. A list item is compared without its indent.
  const lookText = (el, values, indent) => [...values, ...(el === "li" ? [] : indent)].join("|");

  // What a paragraph looks like by its element and its own style, against the message default.
  function lookOfElement(el, normal) {
    const weight = prop(el, "font-weight"), slant = prop(el, "font-style");
    const decoration = `${prop(el, "text-decoration") || ""} ${prop(el, "text-decoration-line") || ""}`;
    const margin = (side) => CS.cssText.toPt(CS.para.marginOf(el, side) ?? "") ?? 0;
    return lookText(el.localName, [
      family(prop(el, "font-family")) || family(normal.font),
      CS.cssText.toPt(prop(el, "font-size") ?? "") ?? normal.sizePt,
      weight === null ? HEADING.test(el.nodeName) : isBold(weight),
      slant !== null && /^(italic|oblique)/i.test(slant),
      /underline/i.test(decoration),
      CS.cssText.normalizeColor(prop(el, "color")),
      (prop(el, "text-align") || el.getAttribute("align") || "left").toLowerCase(),
      lineKey(prop(el, "line-height")),
      margin("top"), margin("bottom"),
    ], [margin("right"), margin("left"), CS.cssText.toPt(prop(el, "text-indent") ?? "") ?? 0]);
  }

  function lookOfStyle(d, normal, tag) {
    return lookText(tag, [
      family(d.font ? CS.out.fontStack(d.font) : normal.font), d.sizePt ?? normal.sizePt,
      d.bold, d.italic, d.underline, d.color, d.align || "left", lineKey(blockDecls(d, "p")["line-height"] ?? null),
      d.spaceBeforePt, d.spaceAfterPt,
    ], [d.indentRightPt, d.indentLeftPt, d.firstLinePt]);
  }

  // The looks of the last set that was asked for: a panel reads many paragraphs with one set.
  let lastLooks = { key: null };
  function looksOf(set) {
    const key = JSON.stringify(set);
    if (lastLooks.key !== key) {
      const byId = mapOf(set), normal = resolveIn(byId, byId.get("normal"));
      const styles = set.filter((def) => def.kind === "paragraph").map((def) => {
        const d = resolveIn(byId, def);
        return { id: d.id, tag: d.tag, p: lookOfStyle(d, normal, "p"), li: lookOfStyle(d, normal, "li") };
      });
      lastLooks = { key, normal, styles };
    }
    return lastLooks;
  }

  // The id of the style of a paragraph (or of a span with a character style), or null. By the mark,
  // when the set has that style; a paragraph without one is compared with the looks of the set, the
  // one with the same element first. No style looks like preformatted text.
  function read(block, set) {
    if (!isElement(block)) return null;
    const styles = cleanSet(set), mark = markOf(block), isBlock = isParagraph(block);
    const kind = isBlock ? "paragraph" : block.nodeName === "SPAN" ? "character" : null;
    if (kind && styles.some((def) => def.id === mark && def.kind === kind)) return mark;
    if (!isBlock || isPreformatted(block)) return null;
    const { normal, styles: looks } = looksOf(styles), look = lookOfElement(block, normal);
    const same = looks.filter((s) => s[block.nodeName === "LI" ? "li" : "p"] === look);
    return (same.find((s) => s.tag === block.localName) || same[0])?.id ?? null;
  }

  // ---- new style from selection ---------------------------------------------------

  // What the text node shows of one property: from the nearest element up to the block.
  function shownAt(node, block, get) {
    for (let el = node.parentNode; el; el = el.parentNode) {
      const value = get(el);
      if (value !== null || el === block) return value;
    }
    return null;
  }
  const GETTERS = {
    font: (el) => firstFamily(prop(el, "font-family") ?? el.getAttribute("face")) || null,
    sizePt: (el) => CS.cssText.toPt(prop(el, "font-size") ?? ""),
    color: (el) => CS.cssText.normalizeColor(prop(el, "color") ?? el.getAttribute("color") ?? ""),
    bold: (el) => {
      const value = prop(el, "font-weight");
      if (value !== null) return isBold(value);
      return /^(B|STRONG|H[1-6])$/.test(el.nodeName) || null;
    },
    italic: (el) => {
      const value = prop(el, "font-style");
      if (value !== null) return /^(italic|oblique)/i.test(value);
      return /^(I|EM)$/.test(el.nodeName) || null;
    },
    underline: (el) => (/^(U|INS)$/.test(el.nodeName) || /underline/i.test(prop(el, "text-decoration") || "")) || null,
  };

  // A definition of a new style that looks like this paragraph, or null. opts: { set, id, name }.
  // Formatting that all of the text has counts, also when it is on spans or <b> inside. The indent
  // of a list item belongs to its list and is not taken.
  function fromSelection(block, opts) {
    if (!isElement(block)) return null;
    const { id = "custom", name = id } = opts || {}, set = cleanSet(opts?.set);
    const known = read(block, set), based = resolve(set, known);
    const parent = based?.kind === "paragraph" ? based : resolve(set, "normal");
    const texts = leavesOf([block]).leaves.map((leaf) => leaf.node)
      .filter((n) => n.nodeType === 3 && /[^ \t\r\n]/.test(n.data) && isOwn(n, block));
    const uniform = (get) => {
      const values = texts.map((n) => shownAt(n, block, get));
      return values.length && values.every((v) => v === values[0]) ? values[0] : get(block);
    };
    const isItem = block.nodeName === "LI";
    const margin = (side) => CS.cssText.toPt(CS.para.marginOf(block, side) ?? "") ?? 0;
    const line = prop(block, "line-height"), percent = /^\s*(\d+(?:\.\d+)?)%\s*$/.exec(line ?? "");
    const align = (prop(block, "text-align") || block.getAttribute("align") || "").toLowerCase();
    const size = uniform(GETTERS.sizePt);
    const def = define(id, name, "paragraph", {
      basedOn: parent.id,
      next: id,
      font: uniform(GETTERS.font),
      sizePt: size === null ? null : Number(size.toFixed(2)),
      bold: uniform(GETTERS.bold) ?? false,
      italic: uniform(GETTERS.italic) ?? false,
      underline: uniform(GETTERS.underline) ?? false,
      color: uniform(GETTERS.color) ?? "auto",
      align: ALIGNMENTS.includes(align) ? align : parent.align ? "left" : null,
      lineSpacing: line === null ? (parent.lineSpacing !== null ? 1 : null)
        : percent ? lineSpacingOf(Number((percent[1] / 100).toFixed(2)))
          : CS.cssText.toPt(line) === null ? lineSpacingOf(Number(line))
            : lineSpacingOf({ exactPt: Number(CS.cssText.toPt(line).toFixed(2)) }),
      spaceBeforePt: margin("top"),
      spaceAfterPt: margin("bottom"),
      indentLeftPt: isItem ? null : margin("left"),
      indentRightPt: isItem ? null : margin("right"),
      firstLinePt: isItem ? null : CS.cssText.toPt(prop(block, "text-indent") ?? "") ?? 0,
    });
    // A value outside the limits of a definition is not taken.
    for (const field of validate(def).errors) if (LOOK_FIELDS.includes(field)) def[field] = null;
    return validate(def).def;
  }

  // ---- the whole text ------------------------------------------------------------

  // The elements with the mark, or null: root is no element and no list of them.
  function marked(root, id) {
    const roots = Array.isArray(root) ? root : [root];
    if (!roots.every((r) => typeof r?.querySelectorAll === "function")) return null;
    const found = roots.flatMap((r) => [...(r.getAttribute?.(MARKER) === id ? [r] : []), ...r.querySelectorAll(`[${MARKER}="${id}"]`)]);
    // The mark travels with a quoted message; that text is not the writer's.
    return [...new Set(found)].filter((el) => !CS.island.fenceOf(el));
  }

  // Every element marked with the id gets the present definition. root: an element or a list.
  // opts.was: the set before the definition was changed. With it, what the style no longer sets
  // goes from the spans of a character style, and what the writer changed on a span stays; without
  // it everything the present definition sets is written over.
  function applyAgain(root, set, id, opts) {
    const styles = cleanSet(set), d = resolve(styles, id);
    if (!d) return refused("style");
    const elements = marked(root, id);
    if (!elements) return refused("selection");
    const was = Array.isArray(opts?.was) ? cleanSet(opts.was) : null;
    const ctx = contextOf(styles, { was, d, again: was ? null : id }), out = [];
    for (const el of elements) {
      if (markOf(el) !== id) continue; // it lost the mark with the element round it
      if (d.kind === "paragraph") {
        if (isParagraph(el)) out.push(paint(el, d, ctx));
      } else if (el.nodeName === "SPAN") {
        restyleSpan(el, d, ctx);
        out.push(el);
      }
    }
    return done(out);
  }

  // A new name for a style; the id, which the marks carry, stays.
  function rename(set, id, name) {
    const styles = cleanSet(set);
    if (!styles.some((def) => def.id === id) || fieldOf("name", name) === null) return { ok: false, set: styles };
    return { ok: true, set: styles.map((def) => (def.id === id ? { ...def, name } : def)) };
  }

  // Takes a style out of the set. Its elements keep their look and lose the mark. Styles based on
  // it keep theirs: they take over what it set. A built-in style stays.
  function remove(root, set, id) {
    const styles = cleanSet(set), gone = styles.find((def) => def.id === id);
    const blocks = gone && !BUILTIN_KIND.has(id) ? marked(root, id) : null;
    if (!blocks) return { ok: false, set: styles, blocks: [], reason: !gone ? "style" : BUILTIN_KIND.has(id) ? "builtin" : "selection" };
    const after = gone.next && gone.next !== id ? gone.next : "normal";
    const rest = styles.filter((def) => def.id !== id).map((def) => {
      const out = { ...def };
      if (def.basedOn === id) {
        for (const field of LOOK_FIELDS) out[field] ??= gone[field] ?? null;
        out.basedOn = gone.basedOn;
      }
      if (def.next === id) out.next = after;
      return out;
    });
    for (const el of blocks) el.removeAttribute(MARKER);
    return { ok: true, set: rest, blocks, reason: null };
  }

  // ---- Normal repairs -------------------------------------------------------------

  const isEmpty = (el) => !/[^ \t\r\n]/.test(el.textContent) && !el.querySelector("img,table,hr,ul,ol");

  // After Enter: what the new, empty paragraph has to become. Returns {node, replacement} or null.
  // Nothing is changed: replacement is a new element.
  function afterEnter(prevBlock, newBlock, set) {
    if (!isElement(prevBlock) || !isElement(newBlock) || !isParagraph(newBlock) || newBlock.nodeName === "LI" || !isEmpty(newBlock)) return null;
    const styles = cleanSet(set);
    let next = null;
    if (LIST.test(prevBlock.nodeName)) next = "normal";
    else {
      const level = HEADING.exec(prevBlock.nodeName)?.[1];
      const prev = resolve(styles, markOf(prevBlock)) || (level ? resolve(styles, `heading${Math.min(3, Number(level))}`) : null);
      if (prev?.kind === "paragraph" && prev.next !== prev.id) next = prev.next;
    }
    if (next === null) return null;
    const d = resolve(styles, next);
    const fresh = newBlock.cloneNode(false);
    fresh.removeAttribute("style");
    fresh.append(newBlock.ownerDocument.createElement("br"));
    const replacement = paint(fresh, d, contextOf(styles, { d }));
    return replacement.isEqualNode(newBlock) ? null : { node: newBlock, replacement };
  }

  // Text that stands without a paragraph, for instance after everything was deleted. Returns
  // {items: [{first, last, replacement}]} or null: the siblings first to last are to be replaced by
  // the paragraph (first null: it goes into the empty root). Nothing is changed.
  function wrapLoose(root, set) {
    if (!isElement(root)) return null;
    const styles = cleanSet(set), d = resolve(styles, "normal"), ctx = contextOf(styles, { d });
    const doc = root.ownerDocument;
    const item = (first, last, nodes) => {
      const p = doc.createElement("p");
      p.append(...nodes.map((n) => n.cloneNode(true)));
      if (!p.hasChildNodes()) p.append(doc.createElement("br"));
      return { first, last, replacement: paint(p, d, ctx) };
    };
    if (!/[^ \t\r\n]/.test(root.textContent) && [...root.children].every((el) => el.nodeName === "BR")) {
      return { items: [item(root.firstChild, root.lastChild, [])] };
    }
    const all = doc.createRange();
    all.selectNodeContents(root);
    const items = [];
    for (const line of CS.para.paragraphsIn(root, all)) {
      if (!Array.isArray(line) || /^(TD|TH)$/.test(line[0].parentNode.nodeName) || CS.island.fenceOf(line[0])) continue;
      const last = line[line.length - 1], end = last.nextSibling;
      items.push(item(line[0], CS.island.isBr(end) && !CS.island.isBr(line[0]) ? end : last, line));
    }
    return items.length ? { items } : null;
  }

  CS.style = {
    MARKER, builtins, validate, validateSet, resolve, apply, clear, read, fromSelection, applyAgain,
    rename, remove, afterEnter, wrapLoose, bare,
  };
})((globalThis.CS = globalThis.CS || {}));
