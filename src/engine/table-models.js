/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.table.model: a table as plain data that can be kept in storage and inserted again.
// A model that was stored is not trusted: validate() checks every entry, and the table is
// built node by node, never from an HTML string. The rules are listed in docs/tables.md.
// Needs engine/css-text.js, engine/output-rules.js, engine/table-model.js, engine/table.js and
// engine/table-style.js.
(function (CS) {
  "use strict";

  const M = CS.tableModel;
  const OPS = CS.tableOps;

  const VERSION = 1;
  const MAX_ROWS = 1000;
  const MAX_COLS = 63;
  // Grid slots: rows times columns.
  const MAX_CELLS = 5000;
  const MAX_NAME = 100;
  const MAX_DEPTH = 12;
  const MAX_NODES = 20000;
  const MAX_TEXT = 200000;
  // Characters of one CSS value, and of one attribute other than the data of a picture.
  const MAX_VALUE = 200;
  const MAX_ATTRIBUTE = 2000;
  // The whole model as JSON in UTF-8: storage is small, and pictures count in it.
  const MAX_BYTES = 300 * 1024;
  const MAX_PX = 10000;
  const MAX_PT = 1000;
  const MAX_BORDER_PT = 6;

  // ---- what may stand in a model ---------------------------------------------

  const SAFE = /^[A-Za-z0-9#%.,'" -]*$/;
  // Names of fonts are written in many scripts.
  const FONT_NAMES = /^[\p{L}\p{M}\p{N}_.,'" -]*$/u;
  // An HTML parser drops or changes these, so the table would not be the saved one.
  // eslint-disable-next-line no-control-regex
  const CONTROL = /[\u0000-\u0008\u000b-\u001f]/;
  const BORDER_WORD = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset|thin|medium|thick)$/i;
  const LENGTHS = /^(font-size|text-indent|border-spacing|(margin|padding)(-top|-right|-bottom|-left)?)$/;
  const BORDER = /^border(-top|-right|-bottom|-left)?(-width|-style|-color)?$/;
  const COLOR = /^(color|background|background-color)$/;
  const BOX_CSS = /^(width|height|margin(-\w+)?|padding(-\w+)?|border(-\w+){0,2}|background(-color)?|color|font(-family|-size|-weight|-style)?|text-align|vertical-align|line-height|text-decoration|white-space|mso-line-height-(rule|alt))$/;
  const TEXT_CSS = /^(margin(-\w+)?|color|background-color|font(-family|-size|-weight|-style|-variant)?|text-align|text-decoration(-line)?|text-transform|text-indent|vertical-align|line-height|mso-line-height-(rule|alt)|white-space|direction|list-style-type)$/;

  // ---- values in the form the output rules ask for; null for what has none ----

  function plainColor(token) {
    if (/^(transparent|inherit|#[0-9a-f]{6})$/i.test(token)) return token;
    return CS.cssText.normalizeColor(token);
  }

  // A length that is in pt already stays as it is written (12.0pt).
  const inPt = (token, pt) => (/^(-?\d{1,4}(\.\d{1,4})?pt|0)$/i.test(token) ? token
    : CS.cssText.fmtPt(pt));

  function plainLength(token, low = 0) {
    const pt = CS.cssText.toPt(token);
    return pt !== null && pt >= low && pt <= MAX_PT ? inPt(token, pt) : null;
  }

  // Widths and heights: px or per cent.
  function plainSize(token) {
    if (/^auto$/i.test(token)) return token;
    const m = /^(\d{1,5}(?:\.\d{1,4})?)(px|%)$/i.exec(token);
    if (m) return Number(m[1]) <= (m[2] === "%" ? 100 : MAX_PX) ? token : null;
    const pt = CS.cssText.toPt(token);
    const px = pt === null ? -1 : Math.round((pt * 4) / 3);
    return px >= 0 && px <= MAX_PX ? `${px}px` : null;
  }

  function plainBorder(token) {
    if (BORDER_WORD.test(token)) return token;
    const pt = CS.cssText.toPt(token);
    if (pt === null) return plainColor(token);
    if (pt > MAX_BORDER_PT) return CS.cssText.fmtPt(MAX_BORDER_PT);
    return pt >= 0 ? inPt(token, pt) : null;
  }

  function plainValue(name, value) {
    if (name === "font-family") return FONT_NAMES.test(value) ? value : null;
    if (!SAFE.test(value)) return null;
    const each = (work) => {
      const tokens = CS.cssText.splitValue(value).map(work);
      return tokens.length === 0 || tokens.includes(null) ? null : tokens.join(" ");
    };
    if (COLOR.test(name)) return plainColor(value);
    if (name === "width" || name === "height") return plainSize(value);
    if (BORDER.test(name)) return each(plainBorder);
    if (LENGTHS.test(name)) {
      const low = name === "text-indent" ? -MAX_PT : 0;
      const auto = name.startsWith("margin");
      return each((t) => (auto && /^auto$/i.test(t) ? t : plainLength(t, low)));
    }
    if (name === "line-height") {
      return /^(normal|\d{1,2}(\.\d{1,4})?|\d{1,4}(\.\d{1,2})?%)$/i.test(value) ? value
        : plainLength(value);
    }
    if (name === "mso-line-height-alt") return /^\d{1,4}%$/.test(value) ? value : null;
    if (name === "font") return /(^|\s)\d{1,3}(\.\d{1,2})?pt\s/i.test(value) ? value : null;
    return value;
  }

  // A style attribute with the declarations that may stay, in that form.
  function cleanStyle(text, allowed) {
    const decls = [];
    for (const { name, value, important } of CS.cssText.parseDecls(text)) {
      if (important || !allowed.test(name)) continue;
      const plain = plainValue(name, value.replace(/(rgb|hsl)a?\([^()]*\)/gi,
        (found) => CS.cssText.normalizeColor(found) ?? found));
      if (plain && plain.length <= MAX_VALUE) decls.push({ name, value: plain });
    }
    return CS.cssText.serializeDecls(decls);
  }

  // ---- font stacks and widths ------------------------------------------------

  // A recipient may lack every named font: a stack ends in a generic family.
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i;
  const NOT_A_STACK = /^(inherit|initial|unset)$/i;
  // The family list of a "font" shorthand: what stands after the size.
  const SHORTHAND = /(^|\s)[\d.]+pt(\s*\/\s*\S+)?\s+/i;
  const FAULT_FONT = "a font stack has a name with spaces without quotes or no generic family at its end";
  const FAULT_WIDTH = "a cell has no width";

  const endsGeneric = (stack) => NOT_A_STACK.test(stack.trim())
    || GENERIC.test(CS.cssText.splitValue(stack, ",").at(-1) ?? "");

  const isQuoted = (family) => /^(".*"|'.*')$/.test(family);
  // As the output rules ask for it: a name with spaces stands in quotes.
  const isStack = (stack) => endsGeneric(stack)
    && CS.cssText.splitValue(stack, ",").every((family) => !/\s/.test(family) || isQuoted(family));

  // The stack as the output rules ask for it: names with spaces in quotes and, when it ends in
  // no generic family, the one that goes with its first font behind it.
  function fontStack(stack) {
    if (isStack(stack)) return stack;
    const families = CS.cssText.splitValue(stack, ",").map((family) => (!/\s/.test(family)
      || isQuoted(family) ? family : `'${family.replace(/["']/g, "").replace(/\s+/g, " ")}'`));
    if (!GENERIC.test(families.at(-1) ?? "")) {
      families.push(CS.cssText.splitValue(CS.out.fontStack(families[0]), ",").at(-1));
    }
    return families.join(", ");
  }

  // The family list a declaration names, or null.
  function stackOf({ name, value }) {
    if (name === "font-family") return value;
    const size = name === "font" ? SHORTHAND.exec(value) : null;
    return size ? value.slice(size.index + size[0].length) : null;
  }

  // Every font stack of a style text in the form of the output rules.
  function genericStyle(text) {
    const decls = CS.cssText.parseDecls(text);
    let changed = false;
    for (const d of decls) {
      const stack = stackOf(d);
      if (stack === null || isStack(stack)) continue;
      d.value = d.value.slice(0, d.value.length - stack.length) + fontStack(stack);
      changed = true;
    }
    return changed ? CS.cssText.serializeDecls(decls) : text;
  }

  function fontFault(name, value) {
    if (name === "face") return !isStack(value);
    return name === "style" && CS.cssText.parseDecls(value).some((d) => {
      const stack = stackOf(d);
      return stack !== null && !isStack(stack);
    });
  }

  const hasWidth = (attrs) => Array.isArray(attrs) && attrs.some((pair) => Array.isArray(pair)
    && typeof pair[1] === "string" && (pair[0] === "width"
      || (pair[0] === "style" && CS.cssText.parseDecls(pair[1]).some((d) => d.name === "width"))));

  // Why validate() said no, from its list: "font", "width" or "other".
  function reason(errors) {
    if (errors.some((e) => e.endsWith(FAULT_FONT))) return "font";
    return errors.some((e) => e.endsWith(FAULT_WIDTH)) ? "width" : "other";
  }

  const match = (pattern) => (value) => pattern.test(value);
  const SIZE = (value) => /^\d{1,5}(\.\d{1,2})?%?$/.test(value)
    && parseFloat(value) <= (value.endsWith("%") ? 100 : MAX_PX);
  const ALIGN = match(/^(left|center|right|justify)$/i);
  const VALIGN = match(/^(top|middle|bottom|baseline)$/i);
  const HEX = match(/^#[0-9a-f]{6}$/i);
  const SMALL = match(/^\d{1,3}$/);
  const SPAN = match(/^[1-9]\d{0,3}$/);
  const boxStyle = (value) => value === cleanStyle(value, BOX_CSS);
  const textStyle = (value) => value === cleanStyle(value, TEXT_CSS);
  const marker = (value) => value.length <= MAX_VALUE && /^[A-Za-z0-9 .,:;_()-]*$/.test(value);

  const BLOCK_ATTRS = { style: textStyle, align: ALIGN, "data-cs-style": marker };
  const ROW_ATTRS = { style: boxStyle, align: ALIGN, valign: VALIGN, bgcolor: HEX };
  const ATTRS = {
    table: {
      cellspacing: SMALL, cellpadding: SMALL, width: SIZE, height: SIZE, align: ALIGN,
      style: boxStyle, bgcolor: HEX, "data-cs-style": marker,
      "data-cs-table-style": (value) => CS.table.style.fromText(value) !== null,
    },
    section: ROW_ATTRS,
    row: { ...ROW_ATTRS, height: SIZE },
    cell: {
      ...ROW_ATTRS, width: SIZE, height: SIZE, nowrap: match(/^(nowrap)?$/i), colspan: SPAN,
      rowspan: SPAN, "data-cs-style": match(/^table-header$/),
    },
    col: { style: boxStyle, width: SIZE },
  };

  // Elements a cell may hold, each with the attributes it may carry.
  const CONTENT = {
    br: {}, p: BLOCK_ATTRS, div: BLOCK_ATTRS, h1: BLOCK_ATTRS, h2: BLOCK_ATTRS,
    h3: BLOCK_ATTRS, h4: BLOCK_ATTRS, h5: BLOCK_ATTRS, h6: BLOCK_ATTRS,
    span: { style: textStyle, "data-cs-style": marker, "data-cs-num": marker },
    b: { style: textStyle }, strong: { style: textStyle }, i: { style: textStyle },
    em: { style: textStyle }, u: { style: textStyle }, s: { style: textStyle },
    strike: { style: textStyle }, sub: { style: textStyle }, sup: { style: textStyle },
    a: { style: textStyle, href: match(/^(https?:|mailto:)[^\s"<>\\]{1,2000}$/i) },
    font: {
      style: textStyle, color: HEX,
      face: (value) => value !== "" && value.length <= MAX_VALUE && FONT_NAMES.test(value),
    },
    // Only pictures whose data is in the table itself, with both sizes.
    img: {
      src: match(/^data:image\/(png|jpeg|gif)(?:;[A-Za-z0-9=._%!~*'()-]+)*;base64,[A-Za-z0-9+/]+={0,2}$/),
      width: match(/^[1-9]\d{0,3}$/), height: match(/^[1-9]\d{0,3}$/),
      alt: (value) => value.length <= MAX_VALUE, align: match(/^(left|right|top|middle|bottom)$/i),
      style: textStyle,
    },
    ul: { style: textStyle, type: match(/^(disc|circle|square)$/i), "data-cs-style": marker },
    ol: {
      style: textStyle, type: match(/^[1aAiI]$/), start: match(/^\d{1,6}$/),
      "data-cs-style": marker,
    },
    li: { style: textStyle, value: match(/^\d{1,6}$/) },
  };
  // Elements whose content is not text of the message.
  const DROPPED = new Set([
    "script", "style", "template", "iframe", "object", "embed", "svg", "math", "select",
    "textarea", "audio", "video",
  ]);

  const isPicture = (attrs) => ["src", "width", "height"]
    .every((name) => attrs.some(([key]) => key === name));

  // Whether an attribute value may stand in a model, whatever its name.
  // A picture counts in the size of the whole model.
  const goodText = (name, value) => (name === "src" || value.length <= MAX_ATTRIBUTE)
    && value === value.trim() && !CONTROL.test(value) && !/[\t\n]/.test(value);

  const SECTIONS = ["thead", "tbody", "tfoot"];

  // ---- save ------------------------------------------------------------------

  function attrsOf(el, kind) {
    const allowed = ATTRS[kind] ?? CONTENT[kind];
    const out = [];
    for (let { name, value } of el.attributes) {
      if (!Object.hasOwn(allowed, name)) continue;
      if (name === "style") {
        value = genericStyle(cleanStyle(value, CONTENT[kind] ? TEXT_CSS : BOX_CSS));
        if (value === "") continue;
      } else if (name === "bgcolor" || name === "color") {
        value = CS.cssText.normalizeColor(value) ?? value;
      } else if (name === "face" && value.trim() !== "") {
        value = fontStack(value.trim());
      } else value = value.trim();
      if (goodText(name, value) && allowed[name](value)) out.push([name, value]);
    }
    return out;
  }

  // The content as strings and [tag, attributes, content]; an element that may not be kept
  // gives its content in its place.
  function contentOf(nodes, depth = 1) {
    const out = [];
    for (const node of nodes) {
      if (node.nodeType === 3) {
        out.push(node.data.replace(/\r\n?/g, "\n").replace(new RegExp(CONTROL, "g"), ""));
      }
      if (node.nodeType !== 1 || DROPPED.has(node.localName)) continue;
      const tag = node.localName;
      if (tag === "img") {
        const attrs = attrsOf(node, tag);
        if (isPicture(attrs)) out.push([tag, attrs, []]);
      } else if (Object.hasOwn(CONTENT, tag) && depth < MAX_DEPTH) {
        out.push([tag, attrsOf(node, tag), contentOf(node.childNodes, depth + 1)]);
      } else {
        out.push(...contentOf(node.childNodes, depth));
        // The rows of a nested table become lines.
        if (tag === "tr") out.push(["br", [], []]);
      }
    }
    return out;
  }

  // opts: { text } keeps what stands in the cells, pictures whose data is in the table
  // included, { name } names the model, { measured } as
  // everywhere. The table is not changed. Throws a TypeError for a table over the limits.
  function save(table, opts) {
    const { text = false, name } = opts || {};
    const copy = table.cloneNode(true);
    OPS.formatting(copy, null, opts, () => {});
    const grid = M.read(copy);
    if (grid.rowCount === 0 || grid.rowCount > MAX_ROWS || grid.colCount > MAX_COLS
        || grid.rowCount * grid.colCount > MAX_CELLS) {
      throw new TypeError("save(): the table is empty or too large for a model");
    }
    const rowOf = (tr) => ({
      attrs: attrsOf(tr, "row"),
      cells: Array.from(tr.children).filter((el) => el.localName === "td"
        || el.localName === "th").map((el) => ({
        tag: el.localName,
        attrs: attrsOf(el, "cell"),
        content: contentOf((text ? el : M.copyCell(el)).childNodes),
      })),
    });
    // As they stand in the table: a tfoot may come before the tbody. Rows without a row group
    // get a tbody, as every HTML parser gives them one.
    const sections = [];
    let loose = null;
    for (const el of copy.children) {
      if (el.localName === "tr") {
        if (!loose) sections.push(loose = { tag: "tbody", attrs: [], rows: [] });
        loose.rows.push(rowOf(el));
      } else if (SECTIONS.includes(el.localName)) {
        loose = null;
        const rows = Array.from(el.children).filter((tr) => tr.localName === "tr").map(rowOf);
        if (rows.length > 0) {
          sections.push({ tag: el.localName, attrs: attrsOf(el, "section"), rows });
        }
      }
    }
    const captionEl = Array.from(copy.children).find((el) => el.localName === "caption");
    const cols = M.colsOf(copy);
    const model = {
      version: VERSION,
      ...(name ? { name: String(name).slice(0, MAX_NAME) } : {}),
      table: attrsOf(copy, "table"),
      caption: captionEl && text
        ? { attrs: attrsOf(captionEl, "section"), content: contentOf(captionEl.childNodes) }
        : null,
      cols: cols.length === 0 ? null : cols.map((el) => attrsOf(el, "col")),
      sections,
    };
    const errors = validate(model);
    if (errors.length > 0) throw new TypeError(`save(): ${errors[0]}`);
    return model;
  }

  // ---- validate --------------------------------------------------------------

  const isRecord = (value) => Object.prototype.toString.call(value) === "[object Object]";

  function keysOk(value, keys, at, out) {
    if (!isRecord(value)) {
      out.push(`${at}: not an object`);
      return false;
    }
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) out.push(`${at}: unknown entry ${key}`);
    }
    return true;
  }

  function attrFaults(attrs, allowed, at, out) {
    if (!Array.isArray(attrs) || attrs.length > 20) {
      out.push(`${at}: attributes are not a short list`);
      return;
    }
    const seen = new Set();
    for (const pair of attrs) {
      const [name, value] = Array.isArray(pair) && pair.length === 2 ? pair : [];
      if (typeof name !== "string" || typeof value !== "string" || seen.has(name)
          || !Object.hasOwn(allowed, name) || !goodText(name, value) || !allowed[name](value)) {
        out.push(`${at}: attribute ${String(name).slice(0, 40)} is not allowed like this`);
      }
      if (typeof value === "string" && fontFault(name, value)) out.push(`${at}: ${FAULT_FONT}`);
      seen.add(name);
    }
  }

  function contentFaults(list, at, out, used, depth = 1) {
    if (!Array.isArray(list) || depth > MAX_DEPTH) {
      out.push(`${at}: content is not a list, or nested too deep`);
      return;
    }
    for (const node of list) {
      used.nodes += 1;
      if (used.nodes > MAX_NODES || used.text > MAX_TEXT) {
        out.push(`${at}: too much content`);
        return;
      }
      if (typeof node === "string") {
        used.text += node.length;
        if (used.text > MAX_TEXT) out.push(`${at}: too much text`);
        else if (CONTROL.test(node)) out.push(`${at}: a control character in the text`);
        continue;
      }
      const [tag, attrs, children] = Array.isArray(node) && node.length === 3 ? node : [];
      if (typeof tag !== "string" || !Object.hasOwn(CONTENT, tag)) {
        out.push(`${at}: element is not allowed`);
        continue;
      }
      const before = out.length;
      attrFaults(attrs, CONTENT[tag], `${at} ${tag}`, out);
      if (tag === "img" && out.length === before
          && !(isPicture(attrs) && Array.isArray(children) && children.length === 0)) {
        out.push(`${at}: a picture needs its data and both sizes, and has no content`);
      }
      contentFaults(children, at, out, used, depth + 1);
    }
  }

  const spanIn = (cell, name) => Number(cell.attrs.find(([key]) => key === name)?.[1] ?? 1);

  // The cells of one row group must fill their rows exactly. Returns the number of columns.
  function tile(rows, width, at, out) {
    const taken = rows.map(() => []);
    let columns = width;
    for (let r = 0; r < rows.length; r += 1) {
      let col = 0;
      for (const cell of rows[r].cells) {
        while (taken[r][col]) col += 1;
        const down = spanIn(cell, "rowspan");
        const over = spanIn(cell, "colspan");
        if (down > rows.length - r || col + over > MAX_COLS) {
          out.push(`${at}: a span runs past the table`);
          return columns;
        }
        for (let y = r; y < r + down; y += 1) {
          for (let x = col; x < col + over; x += 1) {
            if (taken[y][x]) {
              out.push(`${at}: cells overlap`);
              return columns;
            }
            taken[y][x] = true;
          }
        }
        col += over;
      }
    }
    for (const row of taken) {
      columns ??= row.length;
      if (row.length !== columns || row.length === 0 || row.includes(undefined)
          || Object.keys(row).length !== row.length) {
        out.push(`${at}: the rows do not form a rectangle`);
        break;
      }
    }
    return columns;
  }

  // Bytes of the model as storage keeps it.
  function sizeOf(model) {
    try {
      return CS.out.utf8Length(JSON.stringify(model));
    } catch {
      return Infinity;
    }
  }

  // A list of what is wrong with a model; empty when it can be inserted.
  function validate(model) {
    const out = [];
    if (!keysOk(model, ["version", "name", "table", "caption", "cols", "sections"], "model",
      out)) return out;
    if (model.version !== VERSION) out.push("version: unknown");
    if (model.name !== undefined
        && (typeof model.name !== "string" || model.name.length > MAX_NAME)) {
      out.push("name: not a short text");
    }
    attrFaults(model.table, ATTRS.table, "table", out);
    const used = { nodes: 0, text: 0 };
    if (model.caption !== null && keysOk(model.caption, ["attrs", "content"], "caption", out)) {
      attrFaults(model.caption.attrs, ATTRS.section, "caption", out);
      contentFaults(model.caption.content, "caption", out, used);
    }
    if (model.cols !== null) {
      if (!Array.isArray(model.cols) || model.cols.length > MAX_COLS) out.push("cols: too many");
      else {
        // Not forEach(), which passes over holes in the list.
        for (let i = 0; i < model.cols.length; i += 1) {
          attrFaults(model.cols[i], ATTRS.col, `col ${i}`, out);
        }
      }
    }
    const sections = model.sections;
    if (!Array.isArray(sections) || sections.length === 0 || sections.length > MAX_ROWS) {
      out.push("sections: not a list of row groups");
      return out;
    }
    let rows = 0;
    let cells = 0;
    let columns = null;
    const heads = { thead: 0, tfoot: 0 };
    for (let s = 0; s < sections.length && out.length === 0; s += 1) {
      const section = sections[s];
      const at = `section ${s}`;
      if (!keysOk(section, ["tag", "attrs", "rows"], at, out)) break;
      if (!SECTIONS.includes(section.tag)) out.push(`${at}: unknown tag`);
      if (Object.hasOwn(heads, section.tag)) {
        heads[section.tag] += 1;
        if (heads[section.tag] > 1) out.push(`${at}: a second ${section.tag}`);
      }
      attrFaults(section.attrs, ATTRS.section, at, out);
      if (!Array.isArray(section.rows) || section.rows.length === 0
          || (rows += section.rows.length) > MAX_ROWS) {
        out.push(`${at}: rows missing or too many`);
        break;
      }
      for (const row of section.rows) {
        if (!keysOk(row, ["attrs", "cells"], `${at} row`, out)) break;
        attrFaults(row.attrs, ATTRS.row, `${at} row`, out);
        if (!Array.isArray(row.cells) || (cells += row.cells.length) > MAX_CELLS) {
          out.push(`${at}: cells missing or too many`);
          break;
        }
        for (const cell of row.cells) {
          if (!keysOk(cell, ["tag", "attrs", "content"], `${at} cell`, out)) break;
          if (cell.tag !== "td" && cell.tag !== "th") out.push(`${at}: a cell is td or th`);
          attrFaults(cell.attrs, ATTRS.cell, `${at} cell`, out);
          if (!hasWidth(cell.attrs)) out.push(`${at} cell: ${FAULT_WIDTH}`);
          contentFaults(cell.content, `${at} cell`, out, used);
        }
      }
      if (out.length === 0) columns = tile(section.rows, columns, at, out);
      if (rows * columns > MAX_CELLS) out.push(`${at}: the table is too large`);
    }
    if (out.length === 0 && sizeOf(model) > MAX_BYTES) {
      out.push(`model: larger than ${MAX_BYTES / 1024} kB`);
    }
    return out;
  }

  // ---- insert ----------------------------------------------------------------

  function setAttrs(el, attrs) {
    for (const { name } of Array.from(el.attributes)) el.removeAttribute(name);
    for (const [name, value] of attrs) el.setAttribute(name, value);
    return el;
  }

  function nodesOf(doc, list) {
    return list.map((node) => {
      if (typeof node === "string") return doc.createTextNode(node);
      const [tag, attrs, children] = node;
      const el = setAttrs(doc.createElement(tag), attrs);
      el.append(...nodesOf(doc, children));
      return el;
    });
  }

  // A new <table> of the model, not yet in the document. Throws a TypeError for a model that
  // validate() refuses.
  function insert(doc, model, opts) {
    const errors = validate(model);
    if (errors.length > 0) throw new TypeError(`insert(): ${errors[0]}`);
    const list = model.sections.flatMap((section) => section.rows);
    // No span reaches into the first row from above, so it names every column.
    const cols = list[0].cells.reduce((n, cell) => n + spanIn(cell, "colspan"), 0);
    const table = OPS.build(doc, { rows: list.length, cols, widthPx: 600, preset: "none" });
    setAttrs(table, model.table);
    const body = table.querySelector("tbody");
    const trs = Array.from(body.children);
    body.remove();
    if (model.caption) {
      const caption = setAttrs(doc.createElement("caption"), model.caption.attrs);
      caption.append(...nodesOf(doc, model.caption.content));
      table.append(caption);
    }
    if (model.cols) {
      const group = table.appendChild(doc.createElement("colgroup"));
      for (const attrs of model.cols) group.append(setAttrs(doc.createElement("col"), attrs));
    }
    let r = 0;
    for (const section of model.sections) {
      const parent = table.appendChild(setAttrs(doc.createElement(section.tag), section.attrs));
      for (const row of section.rows) {
        const tr = setAttrs(trs[r], row.attrs);
        r += 1;
        const spare = Array.from(tr.children);
        tr.replaceChildren(...row.cells.map((cell, i) => {
          const el = cell.tag === "td" && spare[i] ? spare[i] : doc.createElement(cell.tag);
          setAttrs(el, cell.attrs);
          el.replaceChildren(...nodesOf(doc, cell.content));
          return el;
        }));
        parent.append(tr);
      }
    }
    OPS.formatting(table, null, opts, () => {});
    return table;
  }

  CS.table.model = { save, insert, validate, reason, fontStack };
})((globalThis.CS = globalThis.CS || {}));
