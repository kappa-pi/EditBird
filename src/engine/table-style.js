/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.table.style: table styles, written inline on a detached <table> that is changed in place.
// A style is plain data; the table keeps it in data-cs-table-style, so that it can be applied
// again after rows or columns changed. The rules are listed in docs/tables.md.
// Needs engine/css-text.js, engine/output-rules.js, engine/table-model.js and engine/table.js.
(function (CS) {
  "use strict";

  const M = CS.tableModel;
  const OPS = CS.tableOps;
  const { SIDES } = M;

  const ATTRIBUTE = "data-cs-table-style";
  // The attribute goes out with the message: a longer style is written, but not kept.
  const MAX_TEXT = 1500;
  const MAX_NAME = 60;
  const MAX_BORDER_PT = 6;
  // In the order they are applied: a later part wins over an earlier one.
  const PARTS = ["whole", "bandCol1", "bandCol2", "band1", "band2", "firstColumn", "lastColumn",
    "header", "total"];
  const FLAGS = ["header", "total", "firstColumn", "lastColumn"];
  const BANDS = ["bandRows", "bandCols"];
  const KEYS = ["name", ...FLAGS, ...BANDS, "parts"];
  const PART_KEYS = ["fill", "color", "bold", "borders"];
  const LINES = ["top", "bottom", "left", "right", "insideH", "insideV"];
  const LINE_STYLES = ["solid", "dashed", "dotted", "double", "none"];
  const HEX = /^#[0-9a-f]{6}$/i;
  // Declarations a style writes, in the order they are put at the end of a cell's style.
  const WRITTEN = ["font-weight", "text-align", "color", "background-color", "border",
    "border-top", "border-right", "border-bottom", "border-left"];
  // Header cells a style made carry this mark, so that a copy of one that ends up below the
  // first row is told from a header cell of the writer's own.
  const HEADER = "table-header";
  // Attributes a style writes, in the order they are put at the end of a cell's tag.
  const ATTRIBUTES = ["style", "align", "bgcolor", "data-cs-style"];

  // ---- the data --------------------------------------------------------------

  // By its tag: objects of another window have another Object.prototype.
  const isRecord = (value) => Object.prototype.toString.call(value) === "[object Object]";
  const unknownKeys = (value, known) => Object.keys(value).filter((key) => !known.includes(key));

  function borderFaults(border, at, out) {
    if (!isRecord(border) || unknownKeys(border, ["width", "color", "style"]).length > 0) {
      out.push(`${at}: not a border`);
      return;
    }
    if (!LINE_STYLES.includes(border.style)) out.push(`${at}: unknown line style`);
    if (border.style === "none") return;
    const { width, color } = border;
    if (!(Number.isFinite(width) && width > 0 && width <= MAX_BORDER_PT)) {
      out.push(`${at}: width must be above 0 and at most ${MAX_BORDER_PT} pt`);
    }
    if (!(typeof color === "string" && HEX.test(color))) out.push(`${at}: colour is not #rrggbb`);
  }

  function partFaults(part, at, out) {
    if (!isRecord(part)) {
      out.push(`${at}: not an object`);
      return;
    }
    for (const key of unknownKeys(part, PART_KEYS)) out.push(`${at}: unknown entry ${key}`);
    const { fill, color, bold, borders } = part;
    if (fill !== undefined && !(fill === "none" || (typeof fill === "string" && HEX.test(fill)))) {
      out.push(`${at}.fill: not #rrggbb or none`);
    }
    if (color !== undefined && !(typeof color === "string" && HEX.test(color))) {
      out.push(`${at}.color: not #rrggbb`);
    }
    if (bold !== undefined && typeof bold !== "boolean") out.push(`${at}.bold: not true or false`);
    if (borders === undefined) return;
    if (!isRecord(borders)) {
      out.push(`${at}.borders: not an object`);
      return;
    }
    for (const key of Object.keys(borders)) {
      if (!LINES.includes(key)) out.push(`${at}.borders: unknown side ${key}`);
      else borderFaults(borders[key], `${at}.borders.${key}`, out);
    }
  }

  // A list of what is wrong with a style; empty when it can be used.
  function validate(style) {
    if (!isRecord(style)) return ["style: not an object"];
    const out = unknownKeys(style, KEYS).map((key) => `style: unknown entry ${key}`);
    const { name } = style;
    if (name !== undefined && !(typeof name === "string" && name !== "" && name.length <= MAX_NAME)) {
      out.push(`name: not a text of 1 to ${MAX_NAME} characters`);
    }
    for (const key of FLAGS) {
      if (typeof style[key] !== "boolean") out.push(`${key}: not true or false`);
    }
    for (const key of BANDS) {
      if (![0, 1, 2].includes(style[key])) out.push(`${key}: not 0, 1 or 2`);
    }
    if (!isRecord(style.parts)) out.push("parts: not an object");
    else {
      for (const key of Object.keys(style.parts)) {
        if (!PARTS.includes(key)) out.push(`parts: unknown part ${key}`);
        else partFaults(style.parts[key], `parts.${key}`, out);
      }
    }
    return out;
  }

  function copyBorder(border) {
    if (border.style === "none") return { style: "none" };
    return { width: border.width, color: border.color.toLowerCase(), style: border.style };
  }

  // A copy of a valid style with its entries in one order.
  function canonical(style) {
    const parts = {};
    for (const name of PARTS) {
      const part = style.parts[name];
      if (!part) continue;
      const copy = {};
      if (part.fill !== undefined) copy.fill = part.fill.toLowerCase();
      if (part.color !== undefined) copy.color = part.color.toLowerCase();
      if (part.bold !== undefined) copy.bold = part.bold;
      if (part.borders) {
        copy.borders = {};
        for (const side of LINES) {
          if (part.borders[side]) copy.borders[side] = copyBorder(part.borders[side]);
        }
      }
      parts[name] = copy;
    }
    return Object.fromEntries(KEYS.filter((key) => style[key] !== undefined)
      .map((key) => [key, key === "parts" ? parts : style[key]]));
  }

  // ---- built-in styles -------------------------------------------------------

  const line = (color, width = 0.5) => ({ width, color, style: "solid" });
  const every = (border) => Object.fromEntries(LINES.map((side) => [side, border]));
  const across = (outer, inner) => ({
    top: outer, bottom: outer, left: { style: "none" }, right: { style: "none" },
    insideH: inner, insideV: { style: "none" },
  });
  const make = (name, flags, parts) => ({
    name, header: false, total: false, firstColumn: false, lastColumn: false, bandRows: 0,
    bandCols: 0, ...flags, parts,
  });
  const grid = (color) => ({ borders: every(line(color)) });
  const grey = { fill: "#d9d9d9", bold: true };
  const accent = (fill) => ({ fill, color: "#ffffff", bold: true });

  const BUILT_IN = [
    make("Plain", {}, { whole: { borders: every({ style: "none" }) } }),
    make("Grid", {}, { whole: grid("#000000") }),
    make("Header", { header: true }, { whole: grid("#000000"), header: grey }),
    make("Banded", { header: true, bandRows: 1 },
      { whole: grid("#bfbfbf"), header: grey, band1: { fill: "#f2f2f2" } }),
    make("Banded columns", { header: true, bandCols: 1 },
      { whole: grid("#bfbfbf"), header: grey, bandCol1: { fill: "#f2f2f2" } }),
    make("List", { header: true, total: true }, {
      whole: { borders: across(line("#808080"), line("#bfbfbf")) },
      header: { bold: true, borders: { bottom: line("#000000", 1) } },
      total: { bold: true, borders: { top: line("#000000", 1) } },
    }),
    make("Accent 1", { header: true },
      { whole: grid("#8eaadb"), header: accent("#2f5597") }),
    make("Accent 1 banded", { header: true, firstColumn: true, bandRows: 1 }, {
      whole: grid("#8eaadb"), header: accent("#2f5597"), band1: { fill: "#dae3f3" },
      firstColumn: { bold: true },
    }),
    make("Accent 1 list", { header: true, total: true }, {
      whole: { borders: across(line("#2f5597"), line("#8eaadb")) },
      header: { bold: true, color: "#2f5597", borders: { bottom: line("#2f5597", 1.5) } },
      total: { bold: true, borders: { top: line("#2f5597", 1.5) } },
    }),
    make("Accent 2", { header: true, bandRows: 1 },
      { whole: grid("#a8d08d"), header: accent("#38761d"), band1: { fill: "#e2efda" } }),
    make("Accent 3", { header: true, bandRows: 1 },
      { whole: grid("#f4b183"), header: accent("#a8480c"), band1: { fill: "#fbe4d5" } }),
  ];
  const BY_NAME = new Map(BUILT_IN.map((style) => [style.name, canonical(style)]));

  const names = () => [...BY_NAME.keys()];
  const get = (name) => (BY_NAME.has(name) ? canonical(BY_NAME.get(name)) : null);

  // A built-in name or a style object, as a canonical style; null when it cannot be used.
  function resolve(style) {
    if (typeof style === "string") return get(style);
    return validate(style).length === 0 ? canonical(style) : null;
  }

  // A style without its name: the name is the writer's and does not go out with a message.
  const dataOf = (style) => JSON.stringify({ ...style, name: undefined });
  const BY_DATA = new Map([...BY_NAME].map(([name, style]) => [dataOf(style), name]));

  // The text of the attribute: the name for a built-in style, else the data as JSON; null for
  // a style that is too long to be kept.
  function toText(style) {
    const text = dataOf(style);
    return BY_DATA.get(text) ?? (text.length <= MAX_TEXT ? text : null);
  }

  // The other way round; the text comes from a message and is not trusted.
  function fromText(text) {
    if (typeof text !== "string" || text.length > MAX_TEXT) return null;
    if (BY_NAME.has(text)) return get(text);
    if (!text.startsWith("{")) return null;
    let style;
    try {
      style = JSON.parse(text);
    } catch {
      return null;
    }
    return validate(style).length === 0 && style.name === undefined ? canonical(style) : null;
  }

  const read = (table) => fromText(table.getAttribute(ATTRIBUTE));

  // ---- what a style wrote ----------------------------------------------------

  // Every value the style uses. A cell that has one of them is taken to have it from the style.
  function valuesOf(style) {
    const own = { fill: new Set(), color: new Set(), weight: new Set(), line: new Set() };
    for (const part of Object.values(style.parts)) {
      if (part.fill && part.fill !== "none") own.fill.add(part.fill);
      if (part.color) own.color.add(part.color);
      if (part.bold !== undefined) own.weight.add(part.bold ? "bold" : "normal");
      for (const border of Object.values(part.borders ?? {})) own.line.add(M.formatBorder(border));
    }
    return own;
  }

  const colorOf = (el) => CS.cssText.normalizeColor(M.getStyle(el, "color"));

  // Takes the values in `own` off the cells; without it every line, fill, text colour and
  // weight. What is inside the cells is not touched.
  function strip(model, own) {
    for (const c of model.cells) {
      const sides = M.sidesOf(c.el);
      const lines = {};
      for (const side of SIDES) {
        if (sides[side] && (!own || own.line.has(M.formatBorder(sides[side])))) lines[side] = null;
      }
      if (Object.keys(lines).length > 0) M.setSides(c.el, lines);
      if (!own || own.fill.has(OPS.paintOf(c.el))) OPS.paint(c.el, null);
      if (!own || own.color.has(colorOf(c.el))) M.setStyle(c.el, { color: null });
      if (!own || own.weight.has(M.getStyle(c.el, "font-weight"))) {
        M.setStyle(c.el, { "font-weight": null });
      }
    }
  }

  const isMarked = (el) => el.getAttribute("data-cs-style") === HEADER;

  // th and td as the style wants them, after strip(). With `fresh` the first row is the
  // style's, whatever it was; else a style without a header row leaves it alone.
  function headers(model, style, fresh) {
    for (const c of model.cells) {
      if (c.row === 0 && style.header) {
        OPS.toHeader(c);
        c.el.setAttribute("data-cs-style", HEADER);
        if (fresh) {
          c.el.setAttribute("align", "center");
          M.setStyle(c.el, { "text-align": "center" });
        }
      } else if (isMarked(c.el) || (c.row === 0 && fresh)) OPS.toData(c);
      // A header cell of the writer's own keeps its bold, which strip() may have taken.
      else if (c.el.localName === "th") OPS.toHeader(c);
    }
    M.commit(model);
  }

  // ---- writing ---------------------------------------------------------------

  // The parts that cover a cell, judged by the slot it starts in; the total row takes every
  // cell that reaches into the last row.
  function partsOf(model, style, c) {
    const header = style.header && c.row === 0;
    const total = style.total && !header && c.row + c.rowspan === model.rowCount;
    const first = style.firstColumn && c.col === 0;
    const last = style.lastColumn && c.col + c.colspan === model.colCount;
    const out = ["whole"];
    if (!header && !total) {
      if (style.bandCols && !first && !last) {
        const i = c.col - (style.firstColumn ? 1 : 0);
        out.push(Math.floor(i / style.bandCols) % 2 === 0 ? "bandCol1" : "bandCol2");
      }
      if (style.bandRows) {
        const i = c.row - (style.header ? 1 : 0);
        out.push(Math.floor(i / style.bandRows) % 2 === 0 ? "band1" : "band2");
      }
    }
    if (first) out.push("firstColumn");
    if (last) out.push("lastColumn");
    if (header) out.push("header");
    if (total) out.push("total");
    return out;
  }

  // The rectangles of every part, in the order of PARTS.
  function regions(model, style) {
    const bottom = model.rowCount - 1;
    const right = model.colCount - 1;
    const out = [["whole", { top: 0, left: 0, bottom, right }]];
    const bodyTop = style.header ? 1 : 0;
    const bodyBottom = style.total ? bottom - 1 : bottom;
    const stripes = (from, to, size, names, box) => {
      const found = [[], []];
      for (let at = from, i = 0; size > 0 && at <= to; at += size, i += 1) {
        found[i % 2].push([names[i % 2], box(at, Math.min(to, at + size - 1))]);
      }
      out.push(...found[0], ...found[1]);
    };
    if (bodyTop <= bodyBottom) {
      stripes(style.firstColumn ? 1 : 0, right - (style.lastColumn ? 1 : 0), style.bandCols,
        ["bandCol1", "bandCol2"], (a, b) => ({ top: bodyTop, left: a, bottom: bodyBottom, right: b }));
      stripes(bodyTop, bodyBottom, style.bandRows, ["band1", "band2"],
        (a, b) => ({ top: a, left: 0, bottom: b, right }));
    }
    if (style.firstColumn) out.push(["firstColumn", { top: 0, left: 0, bottom, right: 0 }]);
    if (style.lastColumn) out.push(["lastColumn", { top: 0, left: right, bottom, right }]);
    if (style.header) out.push(["header", { top: 0, left: 0, bottom: 0, right }]);
    if (style.total && bodyTop <= bottom) {
      out.push(["total", { top: bottom, left: 0, bottom, right }]);
    }
    return out;
  }

  // Text colours inside a cell would hide the colour the style gives it. Links and nested
  // tables keep theirs.
  function plainInk(cell) {
    const table = cell.closest("table");
    for (const el of cell.querySelectorAll("*")) {
      const link = el.closest("a");
      if (el.closest("table") !== table || (link && cell.contains(link))) continue;
      const colored = M.getStyle(el, "color") !== null;
      if (colored) M.setStyle(el, { color: null });
      const font = el.localName === "font" && el.hasAttribute("color");
      if (font) el.removeAttribute("color");
      if ((colored || font) && /^(span|font)$/.test(el.localName) && el.attributes.length === 0) {
        el.replaceWith(...el.childNodes);
      }
    }
  }

  function write(model, style) {
    for (const [name, box] of regions(model, style)) {
      const borders = style.parts[name]?.borders;
      if (!borders) continue;
      for (const side of LINES) {
        if (borders[side]) M.applyLines(model, OPS.segmentsOf(box, side), borders[side]);
      }
    }
    for (const c of model.cells) {
      const look = {};
      for (const name of partsOf(model, style, c)) Object.assign(look, style.parts[name]);
      if (look.fill !== undefined) OPS.paint(c.el, look.fill === "none" ? null : look.fill);
      if (look.color !== undefined) {
        M.setStyle(c.el, { color: look.color });
        plainInk(c.el);
      }
      if (look.bold !== undefined) {
        M.setStyle(c.el, { "font-weight": look.bold ? "bold" : "normal" });
      }
    }
  }

  // The declarations and the attributes a style writes go to the end in one order, so that
  // applying a style a second time gives the same HTML.
  function tidy(model) {
    for (const c of model.cells) {
      const decls = CS.cssText.parseDecls(M.styleOf(c.el));
      const kept = decls.filter((d) => !WRITTEN.includes(d.name));
      const moved = decls.filter((d) => WRITTEN.includes(d.name))
        .sort((a, b) => WRITTEN.indexOf(a.name) - WRITTEN.indexOf(b.name));
      const text = CS.cssText.serializeDecls([...kept, ...moved]);
      if (text !== M.styleOf(c.el)) c.el.setAttribute("style", text);
      const values = ATTRIBUTES.map((name) => [name, c.el.getAttribute(name)]);
      for (const [name, value] of values) {
        c.el.removeAttribute(name);
        if (value !== null) c.el.setAttribute(name, value);
      }
    }
  }

  // ---- the calls -------------------------------------------------------------

  // fresh: every cell gets the look of the style alone. Else only what the style wrote before
  // is taken off, so that a fill or a line of the writer's own stays where the style has none.
  function dress(table, style, fresh, opts) {
    return OPS.formatting(table, null, opts, (model) => {
      OPS.paintDown(model);
      strip(model, fresh ? null : valuesOf(style));
      headers(model, style, fresh);
      write(model, style);
      tidy(model);
      const text = toText(style);
      if (text === null) table.removeAttribute(ATTRIBUTE);
      else table.setAttribute(ATTRIBUTE, text);
    });
  }

  // style: a built-in name or a style object. Replaces every line, fill, text colour and
  // weight written on the cells.
  function apply(table, style, opts) {
    const next = resolve(style);
    if (!next) return OPS.fail("value");
    return dress(table, next, true, opts);
  }

  // After rows or columns changed: the parts of the style the table carries are laid out anew.
  function applyAgain(table, opts) {
    const style = read(table);
    if (!style) return OPS.fail("no-style");
    return dress(table, style, false, opts);
  }

  // Takes a table style off, for clear() and for the presets: no line, fill, text colour or
  // weight stays on the cells. The header row stays one; copies of it further down do not.
  function unstyle(model) {
    const styled = model.table.hasAttribute(ATTRIBUTE);
    model.table.removeAttribute(ATTRIBUTE);
    if (styled) {
      OPS.paintDown(model);
      strip(model, null);
    }
    for (const c of model.cells) {
      const marked = isMarked(c.el);
      if (marked && c.row > 0) OPS.toData(c);
      else if (marked) c.el.removeAttribute("data-cs-style");
      if (styled && c.el.localName === "th") OPS.toHeader(c);
    }
    M.commit(model);
  }

  // Back to thin black lines and no fill, like the preset "grid"; a header row stays one.
  function clear(table, opts) {
    if (!table.hasAttribute(ATTRIBUTE)) return OPS.fail("no-style");
    return OPS.formatting(table, null, opts, (model) => {
      unstyle(model);
      write(model, get("Grid"));
      tidy(model);
    });
  }

  OPS.unstyle = unstyle;
  CS.table.style = { apply, applyAgain, read, clear, validate, names, get, toText, fromText };
})((globalThis.CS = globalThis.CS || {}));
