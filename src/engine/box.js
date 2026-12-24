/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.box: borders and shading of paragraphs. Other mail programs draw them on table cells only, so
// a bordered or shaded paragraph is a table of one cell. Pure: the functions work on the elements
// they are handed. The rules are listed in docs/styles.md.
// Needs engine/css-text.js, engine/output-rules.js, engine/island.js, engine/para.js and
// engine/table-model.js loaded first.
(function (CS) {
  "use strict";

  const M = CS.tableModel;
  const MARK = "box";
  const SIDES = ["top", "right", "bottom", "left"];
  const LINES = ["solid", "dashed", "dotted", "double"];
  const MIN_PT = 0.25;
  const MAX_PT = 6; // Outlook draws no wider border
  const PADDING_PT = 3; // 4 px, as a new table has
  const MAX_PADDING_PT = 100;
  const MAX_MARGIN_PT = 1000;
  const WIDTH_PX = [20, 10000];
  const INHERITED = ["font-family", "font-size", "color"];
  const GENERIC = /(^|,)\s*(serif|sans-serif|monospace|cursive|fantasy|system-ui)\s*$/i;
  // What a cell gets when neither its text nor the caller names a font: Normal of the built-in styles.
  const FONT = { family: "Aptos", sizePt: 12 };

  const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const isElement = (node) => !!node && node.nodeType === 1 && typeof node.getAttribute === "function";
  const within = (n, low, high) => typeof n === "number" && n >= low && n <= high;
  const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
  const colorOf = (value) => (typeof value === "string" && value.length <= 40 ? CS.cssText.normalizeColor(value) : null);
  const given = (value) => value !== null && value !== undefined;
  const round2 = (n) => Number(n.toFixed(2));
  const eachSide = (get) => Object.fromEntries(SIDES.map((side) => [side, get(side)]));
  const getStyle = (el, name) => CS.cssText.getProp(el.getAttribute("style") || "", name);
  const setOrRemove = (el, name, value) => (value === null ? el.removeAttribute(name) : el.setAttribute(name, value));

  // A distance of a spec: one number for all sides, or { top, right, bottom, left }, each optional.
  // Null when it is wrong.
  function distances(value, max, one) {
    if (typeof value === "number") return within(value, 0, max) ? eachSide(() => one(value)) : null;
    if (!isObject(value) || !onlyKeys(value, SIDES)) return null;
    const out = {};
    for (const side of SIDES) {
      if (!given(value[side])) continue;
      if (!within(value[side], 0, max)) return null;
      out[side] = round2(value[side]);
    }
    return out;
  }

  function lineOf(line) {
    if (!isObject(line) || !onlyKeys(line, ["widthPt", "style", "color"])) return null;
    const { widthPt, style = "solid", color = "#000000" } = line;
    if (!within(widthPt, MIN_PT, MAX_PT) || !LINES.includes(style) || !colorOf(color)) return null;
    return { widthPt: round2(widthPt), style, color: colorOf(color) };
  }

  // spec: { borders: { top, right, bottom, left: { widthPt, style, color } or null (no line) },
  // fill (null: none), paddingPt, marginPt, widthPx (null: as wide as there is room) }. A part that
  // is not there is not named: apply() leaves it as it is. Returns the parts that are named, in the
  // form of read(), or null: something is wrong, or nothing is named.
  function validate(spec) {
    if (!isObject(spec) || !onlyKeys(spec, ["borders", "fill", "paddingPt", "marginPt", "widthPx"])) return null;
    const out = {};
    if (given(spec.borders)) {
      if (!isObject(spec.borders) || !onlyKeys(spec.borders, SIDES)) return null;
      const borders = {};
      for (const side of SIDES) {
        const line = spec.borders[side];
        if (line === undefined) continue;
        borders[side] = line === null ? null : lineOf(line);
        if (line !== null && !borders[side]) return null;
      }
      if (Object.keys(borders).length) out.borders = borders;
    }
    if (spec.fill !== undefined) {
      out.fill = spec.fill === null ? null : colorOf(spec.fill);
      if (spec.fill !== null && !out.fill) return null;
    }
    if (given(spec.paddingPt)) {
      // whole px, so that cellpadding says the same
      const padding = distances(spec.paddingPt, MAX_PADDING_PT, (n) => Math.round(n / 0.75) * 0.75);
      if (!padding) return null;
      if (Object.keys(padding).length) out.paddingPt = padding;
    }
    if (given(spec.marginPt)) {
      const margin = distances(spec.marginPt, MAX_MARGIN_PT, round2);
      if (!margin) return null;
      if (Object.keys(margin).length) out.marginPt = margin;
    }
    if (spec.widthPx !== undefined) {
      if (spec.widthPx !== null && (!Number.isInteger(spec.widthPx) || !within(spec.widthPx, ...WIDTH_PX))) return null;
      out.widthPx = spec.widthPx;
    }
    return Object.keys(out).length ? out : null;
  }

  // Two specs as one: what the second names wins.
  function overlay(under, over) {
    const out = { ...under, ...over };
    for (const part of ["borders", "paddingPt", "marginPt"]) {
      if (under[part] && over[part]) out[part] = { ...under[part], ...over[part] };
    }
    return out;
  }
  const isSeen = (spec) => !!spec.fill || SIDES.some((side) => spec.borders?.[side]);

  // The cell of a table of one cell, or null.
  function onlyCell(table) {
    if (table.nodeName !== "TABLE" || table.rows.length !== 1 || table.rows[0].cells.length !== 1) return null;
    const cell = table.rows[0].cells[0];
    return cell.colSpan === 1 && cell.rowSpan === 1 && !table.caption ? cell : null;
  }
  // Only the mark makes a box of it: any other table of one cell is the writer's or a layout.
  const isBox = (node) => isElement(node) && node.getAttribute("data-cs-style") === MARK && !!onlyCell(node);

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const fillOf = (el) => CS.cssText.normalizeColor(getStyle(el, "background-color") ?? getStyle(el, "background") ?? el.getAttribute("bgcolor"));
  // The padding of a cell on each side: its own, else the one of the table, else the one of a browser.
  function paddingOf(table, cell) {
    const [t, r = t, b = t, l = r] = CS.cssText.splitValue(getStyle(cell, "padding") || "");
    const short = { top: t, right: r, bottom: b, left: l };
    const px = /^\d{1,4}$/.exec((table.getAttribute("cellpadding") || "").trim());
    return eachSide((side) => {
      const own = getStyle(cell, `padding-${side}`) ?? short[side];
      return round2(clamp(own === undefined ? (px ? Number(px[0]) : 1) * 0.75 : CS.cssText.toPt(own) ?? 0, 0, MAX_PADDING_PT));
    });
  }

  // All parts of a box as a spec that validate() takes.
  function lookOf(table) {
    const cell = onlyCell(table), sides = M.sidesOf(cell);
    const width = /^\s*(\d{1,6})(px)?\s*$/.exec(table.getAttribute("width") || "");
    return {
      borders: eachSide((side) => {
        const line = sides[side];
        if (!line || !LINES.includes(line.style) || line.width === 0) return null;
        return { widthPt: round2(clamp(line.width ?? 2.25, MIN_PT, MAX_PT)), style: line.style, color: colorOf(line.color) || "#000000" };
      }),
      fill: fillOf(cell) || fillOf(table),
      paddingPt: paddingOf(table, cell),
      marginPt: eachSide((side) => round2(clamp(CS.cssText.toPt(CS.para.marginOf(table, side) ?? "") ?? 0, 0, MAX_MARGIN_PT))),
      widthPx: width && within(Number(width[1]), ...WIDTH_PX) ? Number(width[1]) : null,
    };
  }

  // The content of a list item that goes into a box: everything before its sub-lists.
  const ownNodes = (li) => {
    const nodes = [];
    for (let n = li.firstChild; n && !CS.island.isList(n); n = n.nextSibling) nodes.push(n);
    return nodes;
  };

  // The box of a node: the node itself, or the nearest table round it when that is one. A list item
  // whose content is a box stands for it.
  function boxOf(node) {
    if (node?.nodeName === "LI") {
      const inner = ownNodes(node).filter((n) => !CS.island.isWs(n));
      if (inner.length === 1 && isBox(inner[0])) return inner[0];
    }
    for (let n = node; n; n = n.parentNode) {
      if (n.nodeName === "TABLE") return isBox(n) ? n : null;
    }
    return null;
  }

  // Cells may not inherit: every box repeats a font and a size on its cell. They are what every
  // paragraph in it says, else what an element round the box says, else the caller's; so text that
  // says nothing looks as it did. The colour comes from outside only: a paragraph has its own.
  function writeFont(cell, font) {
    const read = {
      "font-family": (value) => (/^(inherit|initial|unset)$/i.test(value) ? null : GENERIC.test(value) ? value : CS.out.fontStack(value)),
      "font-size": (value) => (CS.cssText.toPt(value) > 0 ? CS.cssText.fmtPt(CS.cssText.toPt(value)) : null),
      color: colorOf,
    };
    const valueOf = (el, name) => {
      const value = getStyle(el, name);
      return value === null ? null : read[name](value);
    };
    const content = [...cell.childNodes].filter((n) => !CS.island.isWs(n));
    const face = typeof font === "string" ? { family: font } : isObject(font) ? font : {};
    const last = {
      "font-family": CS.out.fontStack(typeof face.family === "string" && face.family.trim() ? face.family : FONT.family),
      "font-size": CS.cssText.fmtPt(within(face.sizePt, 1, 400) ? face.sizePt : FONT.sizePt),
      color: null,
    };
    const found = {};
    for (const name of INHERITED) {
      if (getStyle(cell, name) !== null) continue;
      const own = name === "color" ? [null] : content.map((n) => (isElement(n) && CS.para.isBlock(n) ? valueOf(n, name) : null));
      let value = own.length && !own.includes(null) ? own[0] : null;
      for (let el = cell.closest("table").parentNode; isElement(el) && value === null; el = el.parentNode) value = valueOf(el, name);
      found[name] = value ?? last[name];
    }
    M.setStyle(cell, found);
  }

  // Writes the parts a validated spec names on the table and its cell; what is so already is not
  // written again. all: a new table, every part is written.
  function paint(table, spec, all) {
    const cell = onlyCell(table), now = lookOf(table), after = overlay(now, spec);
    const differs = (part) => all || JSON.stringify(after[part]) !== JSON.stringify(now[part]);
    if (!table.hasAttribute("cellspacing")) table.setAttribute("cellspacing", "0");
    M.setStyle(table, { "border-collapse": "collapse" });

    const { paddingPt: padding, marginPt: margin } = after;
    const same = SIDES.every((side) => padding[side] === padding.top);
    if (differs("paddingPt") || !table.hasAttribute("cellpadding")) {
      table.setAttribute("cellpadding", String(Math.round(Math.min(...Object.values(padding)) / 0.75)));
      M.setStyle(cell, {
        padding: same ? CS.cssText.fmtPt(padding.top) : null,
        ...Object.fromEntries(SIDES.map((side) => [`padding-${side}`, same ? null : CS.cssText.fmtPt(padding[side])])),
      });
    }
    if (spec.marginPt && differs("marginPt")) CS.para.setMargins(table, eachSide((side) => CS.cssText.fmtPt(margin[side])));
    if (differs("widthPx") || (spec.marginPt && differs("marginPt") && !after.widthPx)) {
      // Beside a margin 100 % would be too wide; the 100 % of the cell fills what is left.
      const width = after.widthPx ? `${after.widthPx}px` : margin.left || margin.right ? null : "100%";
      setOrRemove(table, "width", width && width.replace("px", ""));
      M.setStyle(table, { width });
      cell.setAttribute("width", (width || "100%").replace("px", ""));
      M.setStyle(cell, { width: width || "100%" });
    }
    if (!cell.hasAttribute("width")) cell.setAttribute("width", (getStyle(cell, "width") || "100%").replace("px", ""));
    if (getStyle(cell, "width") === null) M.setStyle(cell, { width: cell.getAttribute("width").replace(/^(\d+)$/, "$1px") });

    if ("fill" in spec) {
      setOrRemove(cell, "bgcolor", after.fill);
      M.setStyle(cell, { background: null, "background-color": after.fill });
      table.removeAttribute("bgcolor");
      if (fillOf(table)) M.setStyle(table, { background: null, "background-color": null });
    }
    if (spec.borders) {
      // Lines the table draws itself would lie on those of the cell.
      if (table.hasAttribute("border")) table.removeAttribute("border");
      if (SIDES.some((side) => M.sidesOf(table)[side])) M.setSides(table, eachSide(() => null));
      const changed = SIDES.filter((side) => JSON.stringify(after.borders[side]) !== JSON.stringify(now.borders[side]));
      if (changed.length) {
        M.setSides(cell, Object.fromEntries(changed.map((side) => {
          const line = after.borders[side];
          return [side, line && { width: line.widthPt, style: line.style, color: line.color }];
        })));
      }
    }
    table.setAttribute("data-cs-style", MARK);
  }

  const NEW = { paddingPt: eachSide(() => PADDING_PT), widthPx: null };
  // A new box round these sibling nodes, at the place of the first.
  function wrap(nodes, spec, font) {
    const doc = nodes[0].ownerDocument;
    const [table, tbody, row, cell] = ["table", "tbody", "tr", "td"].map((name) => doc.createElement(name));
    table.append(tbody);
    tbody.append(row);
    row.append(cell);
    nodes[0].before(table);
    cell.append(...nodes);
    writeFont(cell, font);
    paint(table, overlay(NEW, spec), true);
    return table;
  }

  // Text that stands in the cell without a paragraph gets one, with the look of the cell: it would
  // run into the text beside the box. In a list item with nothing else it can stand as it is.
  function unwrapBox(table) {
    const cell = onlyCell(table), parent = table.parentNode;
    const alone = parent.nodeName === "LI" && ownNodes(parent).every((n) => n === table || CS.island.isWs(n));
    if (!alone) {
      const all = cell.ownerDocument.createRange();
      all.selectNodeContents(cell);
      const look = Object.fromEntries(INHERITED.map((name) => [name, getStyle(cell, name)]));
      for (const line of CS.para.paragraphsIn(cell, all)) {
        if (!Array.isArray(line) || line[0].parentNode !== cell) continue;
        M.setStyle(CS.para.wrapLine(line), { ...look, "margin-top": "0pt", "margin-bottom": "0pt" });
      }
    }
    const nodes = [...cell.childNodes];
    table.replaceWith(...nodes);
    return nodes;
  }

  const refused = (reason) => ({ ok: false, boxes: [], reason });
  const done = (boxes) => ({ ok: true, boxes, reason: null });

  // The blocks a caller hands over, each once, or null: one of them is no paragraph, no element that
  // can stand in a cell and no line of loose text.
  const NO_CONTENT = /^(HTML|HEAD|BODY|TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|COL|COLGROUP|DT|DD)$/;
  function blocksOf(blocks) {
    if (!Array.isArray(blocks) || !blocks.length) return null;
    const isNode = (n) => isElement(n) || n?.nodeType === 3;
    const isLine = (b) => Array.isArray(b) && b.length > 0 && b.every(isNode) && !!b[0].parentNode
      && b.every((n, i) => !i || b[i - 1].nextSibling === n);
    const good = (b) => (Array.isArray(b) ? isLine(b) : isElement(b) && !!b.parentNode && !NO_CONTENT.test(b.nodeName));
    return blocks.every(good) ? [...new Set(blocks)] : null;
  }

  // The list items each get a box of their own round their content: one table cannot hold several
  // items without breaking the list.
  function inItems(items, spec, font) {
    const found = items.map((li) => boxOf(li));
    const reason = whyNot(found, spec);
    if (reason) return refused(reason);
    return done(items.map((li, i) => {
      if (found[i]) return repaint(found[i], spec, font);
      if (!ownNodes(li).length) li.prepend(li.ownerDocument.createElement("br"));
      return wrap(ownNodes(li), spec, font);
    }));
  }

  // Why a spec cannot be written on these boxes (null: a new one), or null. A box without a line and
  // a fill would be a table nobody sees.
  function whyNot(boxes, spec) {
    if (boxes.includes(null) && !isSeen(spec)) return "value";
    return boxes.every((box) => !box || isSeen(overlay(lookOf(box), spec))) ? null : "empty";
  }
  function repaint(box, spec, font) {
    writeFont(onlyCell(box), font);
    paint(box, spec, false);
    return box;
  }

  // blocks: paragraphs that follow each other in one parent (elements, or lines of loose text as
  // CS.para.paragraphsIn gives them), or list items. A paragraph that is in a box stands for the
  // box; only what the spec names is changed there. opts.font: { family, sizePt }, the font at the
  // caret, for the cell. Returns {ok, boxes, reason}; ok false leaves everything as it was.
  // reason: value, selection, fence, not-together, empty (no line and no fill would be left).
  function apply(blocks, spec, opts) {
    const plain = validate(spec), font = opts?.font;
    if (!plain) return refused("value");
    const list = blocksOf(blocks);
    if (!list) return refused("selection");
    if (list.flat().some((n) => CS.island.fenceOf(n) || (n.nodeType === 1 && n.querySelector(CS.island.FENCE)))) return refused("fence");

    // List items that are not in a box round their list get one each.
    if (list.every((b) => b.nodeName === "LI" && (boxOf(b)?.parentNode ?? b) === b)) return inItems(list, plain, font);
    // What stands for each block: itself, or the box it is in.
    const units = new Set();
    for (const block of list) {
      const box = boxOf(Array.isArray(block) ? block[0] : block);
      for (const node of box ? [box] : [block].flat()) units.add(node);
    }
    const [head] = units, parent = head.parentNode;
    if (!parent || [...units].some((n) => n.parentNode !== parent || n.nodeName === "LI")
        || /^(UL|OL|DL|TABLE|TBODY|THEAD|TFOOT|TR|HTML)$/.test(parent.nodeName)) return refused("not-together");
    const order = [...parent.childNodes];
    const at = order.flatMap((n, i) => (units.has(n) ? [i] : []));
    const run = order.slice(at[0], at.at(-1) + 1);
    // Between them only line breaks of the source, and the <br> that ends a loose line.
    const loose = list.some(Array.isArray);
    if (run.some((n) => !units.has(n) && !CS.island.isWs(n) && !(loose && CS.island.isBr(n)))) return refused("not-together");
    // The first box there is takes the others in, and keeps its form.
    const host = run.find(isBox) ?? null;
    const reason = whyNot([host], plain);
    if (reason) return refused(reason);
    if (host && units.size === 1) return done([repaint(host, plain, font)]);

    const paragraphs = new Map();
    for (const block of list) {
      if (Array.isArray(block) && block[0].parentNode === parent) paragraphs.set(block[0], CS.para.wrapLine(block));
    }
    const content = run.map((n) => paragraphs.get(n) ?? n).filter((n) => n.parentNode === parent)
      .flatMap((n) => (n !== host && isBox(n) ? unwrapBox(n) : [n]));
    if (!host) return done([wrap(content, plain, font)]);
    const cell = onlyCell(host), middle = content.indexOf(host);
    cell.prepend(...content.slice(0, middle));
    cell.append(...content.slice(middle + 1));
    return done([repaint(host, plain, font)]);
  }

  // The spec of the box a paragraph (or the box itself) is in, with all its parts, or null: no box,
  // or one that shows nothing.
  function read(block) {
    const box = boxOf(block), spec = box && lookOf(box);
    return spec && isSeen(spec) ? spec : null;
  }

  // Takes the box away; what was in it stays as it is. Returns {ok, nodes}.
  function remove(node) {
    const box = boxOf(node);
    if (!box || !box.parentNode || CS.island.fenceOf(box)) return { ok: false, nodes: [] };
    return { ok: true, nodes: unwrapBox(box) };
  }

  CS.box = { validate, apply, read, remove, boxOf };
})((globalThis.CS = globalThis.CS || {}));
