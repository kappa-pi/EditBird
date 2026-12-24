/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.tableModel: a table as a grid of rows and columns, every slot pointing at its cell.
// The rules are listed in docs/tables.md. Needs engine/css-text.js loaded first.
// read() and the helpers beside it change nothing; open() and commit() write the table.
(function (CS) {
  "use strict";

  const MAX_SPAN = 1000;
  const SECTIONS = new Set(["thead", "tbody", "tfoot"]);
  const SIDES = ["top", "right", "bottom", "left"];
  const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };
  // Elements that only give a look to the content inside them.
  const SHELLS = new Set([
    "p", "div", "span", "b", "strong", "i", "em", "u", "s", "strike", "font", "center",
    "h1", "h2", "h3", "h4", "h5", "h6",
  ]);
  const BORDER_NAME = /^border(-top|-right|-bottom|-left)?(-width|-style|-color)?$/;
  const BORDER_STYLE = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i;
  const NAMED_WIDTHS = { thin: 0.75, medium: 2.25, thick: 3.75 };

  const isCell = (node) => node.localName === "td" || node.localName === "th";
  const cellsOf = (tr) => Array.from(tr.children).filter(isCell);
  const round2 = (n) => Math.round(n * 100) / 100;

  // The rows in the order they are shown: header, bodies, footer. Nested tables are not looked into.
  function rowsOf(table) {
    const head = [];
    const body = [];
    const foot = [];
    let hasHead = false;
    let hasFoot = false;
    for (const child of table.children) {
      const name = child.localName;
      if (name === "tr") body.push(child);
      if (!SECTIONS.has(name)) continue;
      let into = body;
      if (name === "thead" && !hasHead) {
        into = head;
        hasHead = true;
      } else if (name === "tfoot" && !hasFoot) {
        into = foot;
        hasFoot = true;
      }
      for (const tr of child.children) if (tr.localName === "tr") into.push(tr);
    }
    return [...head, ...body, ...foot];
  }

  function spanOf(el, name) {
    const n = parseInt(el.getAttribute(name), 10);
    return n >= 1 ? Math.min(n, MAX_SPAN) : 1;
  }

  // One entry for every column a <col> or an empty <colgroup> declares.
  function colsOf(table) {
    const out = [];
    const push = (el) => {
      for (let i = spanOf(el, "span"); i > 0; i -= 1) out.push(el);
    };
    for (const child of table.children) {
      if (child.localName === "col") push(child);
      else if (child.localName === "colgroup") {
        const cols = Array.from(child.children).filter((c) => c.localName === "col");
        if (cols.length > 0) cols.forEach(push);
        else push(child);
      }
    }
    return out;
  }

  function place(grid, cell) {
    for (let r = cell.row; r < cell.row + cell.rowspan; r += 1) {
      for (let c = cell.col; c < cell.col + cell.colspan; c += 1) grid[r][c] = cell;
    }
  }

  const inOrder = (a, b) => a.row - b.row || a.col - b.col;

  // A column span that alone reaches past every row it does not cover, and past every <col>,
  // is cut there. A rectangular table has no such cell. Returns the number of columns.
  function cutOverlong(table, grid, cells, colCount) {
    const furthest = cells.filter((c) => c.col + c.colspan === colCount);
    if (furthest.length !== 1) return colCount;
    const [cell] = furthest;
    const others = grid.filter((row, r) => r < cell.row || r >= cell.row + cell.rowspan);
    if (!others.some((row) => row.length > 0)) return colCount;
    const limit = Math.max(colsOf(table).length, ...others.map((row) => row.length));
    const span = Math.max(1, limit - cell.col);
    if (span >= cell.colspan) return colCount;
    // Nothing lies right of this cell: its rows end where it now ends.
    for (let r = cell.row; r < cell.row + cell.rowspan; r += 1) grid[r].length = cell.col + span;
    cell.colspan = span;
    return cells.reduce((n, c) => Math.max(n, c.col + c.colspan), 0);
  }

  // A slot that no cell of the table covers gets a cell with el === null.
  function read(table) {
    const trs = rowsOf(table);
    const grid = trs.map(() => []);
    const cells = [];
    // end[r]: the row after the last row of the row group of row r.
    const end = new Array(trs.length);
    for (let r = trs.length - 1; r >= 0; r -= 1) {
      end[r] = r + 1 < trs.length && trs[r + 1].parentNode === trs[r].parentNode ? end[r + 1] : r + 1;
    }
    let colCount = 0;
    trs.forEach((tr, row) => {
      let col = 0;
      for (const el of cellsOf(tr)) {
        while (grid[row][col]) col += 1;
        let colspan = spanOf(el, "colspan");
        for (let k = 1; k < colspan; k += 1) {
          if (grid[row][col + k]) colspan = k;
        }
        const declared = parseInt(el.getAttribute("rowspan"), 10);
        const left = end[row] - row;
        const rowspan = declared === 0 ? left : Math.min(declared > 1 ? declared : 1, left);
        const cell = { el, row, col, rowspan, colspan };
        cells.push(cell);
        place(grid, cell);
        col += colspan;
        colCount = Math.max(colCount, col);
      }
    });
    colCount = cutOverlong(table, grid, cells, colCount);
    for (let row = 0; row < trs.length; row += 1) {
      for (let col = 0; col < colCount; col += 1) {
        if (grid[row][col]) continue;
        const cell = { el: null, row, col, rowspan: 1, colspan: 1 };
        grid[row][col] = cell;
        cells.push(cell);
      }
    }
    cells.sort(inOrder);
    return {
      table, trs, grid, cells, byElement: byElement(cells), rowCount: trs.length, colCount,
    };
  }

  function cellAt(model, row, col) {
    return model.grid[row]?.[col] ?? null;
  }

  const byElement = (cells) => new Map(cells.filter((c) => c.el).map((c) => [c.el, c]));

  // The cell of this table that is, or holds, the node.
  function recordOf(model, node) {
    for (let n = node; n && n !== model.table; n = n.parentNode) {
      const cell = model.byElement.get(n);
      if (cell) return cell;
    }
    return null;
  }

  function coords(model, el) {
    const cell = recordOf(model, el);
    if (!cell) return null;
    const { row, col, rowspan, colspan } = cell;
    return { row, col, rowspan, colspan };
  }

  // cells: cell records of the model, or elements. null unless they fill their bounding box.
  function rect(model, cells) {
    const set = new Set();
    for (const item of cells || []) {
      const cell = item && item.nodeType ? recordOf(model, item) : item;
      if (!cell) return null;
      set.add(model.grid[cell.row]?.[cell.col]);
    }
    if (set.size === 0 || set.has(undefined)) return null;
    let top = Infinity;
    let left = Infinity;
    let bottom = -1;
    let right = -1;
    let area = 0;
    for (const c of set) {
      top = Math.min(top, c.row);
      left = Math.min(left, c.col);
      bottom = Math.max(bottom, c.row + c.rowspan - 1);
      right = Math.max(right, c.col + c.colspan - 1);
      area += c.rowspan * c.colspan;
    }
    if (area !== (bottom - top + 1) * (right - left + 1)) return null;
    return { top, left, bottom, right };
  }

  // Grows a rectangle until no cell crosses its edge.
  function expand(model, box) {
    const out = { ...box };
    let again = true;
    while (again) {
      again = false;
      for (let r = out.top; r <= out.bottom; r += 1) {
        for (let c = out.left; c <= out.right; c += 1) {
          const cell = model.grid[r][c];
          const bottom = cell.row + cell.rowspan - 1;
          const right = cell.col + cell.colspan - 1;
          if (cell.row < out.top || cell.col < out.left || bottom > out.bottom
              || right > out.right) {
            out.top = Math.min(out.top, cell.row);
            out.left = Math.min(out.left, cell.col);
            out.bottom = Math.max(out.bottom, bottom);
            out.right = Math.max(out.right, right);
            again = true;
          }
        }
      }
    }
    return out;
  }

  // A list of what is wrong with the grid; empty when the table is rectangular and clean.
  function validate(model) {
    const errors = [];
    const { grid, cells, trs, rowCount, colCount } = model;
    let area = 0;
    for (const c of cells) {
      const at = `cell ${c.row},${c.col}`;
      area += c.rowspan * c.colspan;
      if (!c.el) errors.push(`${at}: missing`);
      if (c.rowspan < 1 || c.colspan < 1 || c.row + c.rowspan > rowCount
          || c.col + c.colspan > colCount) {
        errors.push(`${at}: span runs past the table`);
        continue;
      }
      for (let r = c.row; r < c.row + c.rowspan; r += 1) {
        if (trs[r].parentNode !== trs[c.row].parentNode) {
          errors.push(`${at}: span crosses a row group`);
        }
        for (let k = c.col; k < c.col + c.colspan; k += 1) {
          if (grid[r][k] !== c) errors.push(`${at}: overlaps at ${r},${k}`);
        }
      }
      if (!c.el) continue;
      if (c.el.parentNode !== trs[c.row]) errors.push(`${at}: element is in another row`);
      if (spanOf(c.el, "colspan") !== c.colspan) errors.push(`${at}: colspan attribute disagrees`);
      if (spanOf(c.el, "rowspan") !== c.rowspan) errors.push(`${at}: rowspan attribute disagrees`);
    }
    if (area !== rowCount * colCount) errors.push("grid is not rectangular");
    return errors;
  }

  // ---- styles ---------------------------------------------------------------

  const styleOf = (el) => el.getAttribute("style") || "";

  // Most cells of a table share a few style texts: what was read from a text is kept a while.
  function remember(work) {
    const known = new Map();
    return (text) => {
      if (!known.has(text)) {
        if (known.size >= 500) known.clear();
        known.set(text, work(text));
      }
      return known.get(text);
    };
  }

  const readDecls = remember((text) => CS.cssText.parseDecls(text));

  function writeStyle(el, text) {
    if (text === "") el.removeAttribute("style");
    else el.setAttribute("style", text);
  }

  function setStyle(el, changes) {
    writeStyle(el, CS.cssText.setProps(styleOf(el), changes));
  }

  const getStyle = (el, name) => readDecls(styleOf(el)).findLast((d) => d.name === name)?.value
    ?? null;

  // ---- widths and heights ---------------------------------------------------

  // { v, u } with u "px" or "%", or null. A bare number is in px.
  function parseSize(text) {
    const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(%|px|pt|in|cm|mm|pc)?\s*$/i.exec(text ?? "");
    if (!m) return null;
    const unit = (m[2] || "px").toLowerCase();
    if (unit === "%" || unit === "px") return { v: Number(m[1]), u: unit };
    return { v: Math.round(CS.cssText.toPt(`${m[1]}${unit}`) / 0.75), u: "px" };
  }

  const sizeOf = (el, name) => parseSize(getStyle(el, name)) || parseSize(el.getAttribute(name));

  // The attribute and the CSS property together; null removes both.
  function setSize(el, name, size) {
    if (!size) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
      if (getStyle(el, name) !== null) setStyle(el, { [name]: null });
      return;
    }
    const v = size.u === "%" ? round2(size.v) : Math.round(size.v);
    const attribute = size.u === "%" ? `${v}%` : String(v);
    if (el.getAttribute(name) !== attribute) el.setAttribute(name, attribute);
    if (getStyle(el, name) !== `${v}${size.u}`) setStyle(el, { [name]: `${v}${size.u}` });
  }

  // Splits a total by weights; the rounded parts add up to the rounded total.
  function share(total, weights, unit) {
    const sum = weights.reduce((a, b) => a + b, 0);
    const q = unit === "%" ? 100 : 1;
    let seen = 0;
    let before = 0;
    return weights.map((w) => {
      seen += w;
      const at = Math.round((total * (sum ? seen / sum : 0)) * q) / q;
      const v = Math.round((at - before) * q) / q;
      before = at;
      return { v, u: unit };
    });
  }

  // One unit and no unknown entry: the sum. Otherwise null.
  function sumSizes(list) {
    if (list.length === 0 || list.some((s) => !s || s.u !== list[0].u)) return null;
    return { v: round2(list.reduce((a, s) => a + s.v, 0)), u: list[0].u };
  }

  // The width of every column: from its one-column cells, its <col>, then from spanning cells.
  function columnWidths(model) {
    const widths = new Array(model.colCount).fill(null);
    const spans = new Map();
    for (const c of model.cells) {
      const own = c.el && sizeOf(c.el, "width");
      if (!own) continue;
      const key = `${c.col} ${c.colspan}`;
      if (c.colspan === 1) widths[c.col] ??= own;
      else if (!spans.has(key)) spans.set(key, { col: c.col, colspan: c.colspan, own });
    }
    colsOf(model.table).forEach((el, i) => {
      if (i < widths.length && el.localName === "col") widths[i] ??= sizeOf(el, "width");
    });
    const todo = [...spans.values()].sort((a, b) => a.colspan - b.colspan);
    const unknownIn = (s) => widths.slice(s.col, s.col + s.colspan)
      .flatMap((w, i) => (w ? [] : [s.col + i]));
    while (todo.length > 0) {
      // The span with the fewest unknown columns first: what it settles helps the others.
      let best = 0;
      let unknown = unknownIn(todo[0]);
      for (let i = 1; i < todo.length && unknown.length > 1; i += 1) {
        const other = unknownIn(todo[i]);
        if (other.length < unknown.length) [best, unknown] = [i, other];
      }
      const [{ col, colspan, own }] = todo.splice(best, 1);
      const known = widths.slice(col, col + colspan).filter((w) => w);
      const rest = own.v - known.reduce((sum, w) => sum + w.v, 0);
      if (unknown.length === 0 || rest <= 0 || known.some((w) => w.u !== own.u)) continue;
      const parts = share(rest, unknown.map(() => 1), own.u);
      unknown.forEach((k, i) => {
        widths[k] = parts[i];
      });
    }
    return widths;
  }

  // Every cell whose columns are all known gets their sum; so do the <col> elements.
  function writeWidths(model, widths, cells = model.cells) {
    for (const c of cells) {
      const sum = sumSizes(widths.slice(c.col, c.col + c.colspan));
      if (sum) setSize(c.el, "width", sum);
    }
    colsOf(model.table).forEach((el, i) => {
      if (el.localName === "col" && widths[i]) setSize(el, "width", widths[i]);
    });
  }

  // ---- borders --------------------------------------------------------------

  function borderWidth(token) {
    if (Object.hasOwn(NAMED_WIDTHS, token.toLowerCase())) return NAMED_WIDTHS[token.toLowerCase()];
    return CS.cssText.toPt(token);
  }

  function parseShorthand(value) {
    const out = { width: null, style: null, color: null };
    for (const token of CS.cssText.splitValue(value)) {
      if (BORDER_STYLE.test(token)) out.style = token.toLowerCase();
      else if (borderWidth(token) !== null) out.width = borderWidth(token);
      else out.color = CS.cssText.normalizeColor(token) || token;
    }
    return out;
  }

  // { top, right, bottom, left }, each null (nothing said) or { width (pt), style, color }.
  function sidesOfText(text) {
    const found = { top: null, right: null, bottom: null, left: null };
    for (const d of CS.cssText.parseDecls(text)) {
      const m = BORDER_NAME.exec(d.name);
      if (!m) continue;
      const sides = m[1] ? [m[1].slice(1)] : SIDES;
      const part = m[2] && m[2].slice(1);
      const tokens = part && CS.cssText.splitValue(d.value);
      sides.forEach((side) => {
        if (!part) {
          found[side] = parseShorthand(d.value);
          return;
        }
        // 1 to 4 values: top, right, bottom, left.
        const i = m[1] ? 0 : SIDES.indexOf(side);
        const token = tokens[i] ?? tokens[i - 2] ?? tokens[0];
        const value = parseShorthand(token)[part];
        found[side] = { width: null, style: null, color: null, ...found[side], [part]: value };
      });
    }
    return found;
  }

  const readSides = remember(sidesOfText);
  const sidesOf = (el) => readSides(styleOf(el));

  // Whether every border of the element is written as setSides() writes one: pt, #rrggbb.
  const readPlain = remember((text) => CS.cssText.parseDecls(text).every((d) => {
    const m = BORDER_NAME.exec(d.name);
    return !m || (!m[2] && formatBorder(parseShorthand(d.value)) === d.value);
  }));
  const plainSides = (el) => readPlain(styleOf(el));

  function formatBorder(b) {
    if (!b) return null;
    if (!b.style || b.style === "none" || b.style === "hidden" || b.width === 0) return "none";
    return `${CS.cssText.fmtPt(b.width ?? 2.25)} ${b.style} ${b.color || "#000000"}`;
  }

  // Which of two borders draws a shared line: the one with the higher number.
  function strength(border) {
    if (!border) return -1;
    return formatBorder(border) === "none" ? 0 : border.width ?? 2.25;
  }

  // changes: { side: border or null }. Sides not named stay.
  function setSides(el, changes) {
    const sides = { ...sidesOf(el), ...changes };
    const decls = CS.cssText.parseDecls(styleOf(el)).filter((d) => !BORDER_NAME.test(d.name));
    const texts = SIDES.map((side) => formatBorder(sides[side]));
    if (texts[0] && texts.every((t) => t === texts[0])) {
      decls.push({ name: "border", value: texts[0] });
    } else {
      texts.forEach((value, i) => {
        if (value) decls.push({ name: `border-${SIDES[i]}`, value });
      });
    }
    writeStyle(el, CS.cssText.serializeDecls(decls));
  }

  // A line segment is [axis, line, index]: "h" lies above row `line` in column `index`,
  // "v" lies left of column `line` in row `index`.
  function sideSegments(cell, side) {
    const out = [];
    if (side === "top" || side === "bottom") {
      const y = side === "top" ? cell.row : cell.row + cell.rowspan;
      for (let c = cell.col; c < cell.col + cell.colspan; c += 1) out.push(["h", y, c]);
    } else {
      const x = side === "left" ? cell.col : cell.col + cell.colspan;
      for (let r = cell.row; r < cell.row + cell.rowspan; r += 1) out.push(["v", x, r]);
    }
    return out;
  }

  // The cells on the two sides of a segment, each with the name of its side there.
  function neighbours(model, [axis, line, index]) {
    const first = axis === "h" ? cellAt(model, line - 1, index) : cellAt(model, index, line - 1);
    const second = axis === "h" ? cellAt(model, line, index) : cellAt(model, index, line);
    if (first === second) return [];
    const out = [];
    if (first) out.push([first, axis === "h" ? "bottom" : "right"]);
    if (second) out.push([second, axis === "h" ? "top" : "left"]);
    return out;
  }

  // The cell sides on these segments, as [cell, side]. A cell side is one line, so every
  // segment of a side that is reached follows, and with it the side of the cell across.
  function sidesAlong(model, segments) {
    const found = [];
    const reached = new Map();
    const seen = new Set();
    const todo = [];
    const push = (segment) => {
      const key = segment.join(" ");
      if (!seen.has(key)) {
        seen.add(key);
        todo.push(segment);
      }
    };
    segments.forEach(push);
    while (todo.length > 0) {
      for (const [cell, side] of neighbours(model, todo.pop())) {
        if (!reached.has(cell)) reached.set(cell, new Set());
        if (reached.get(cell).has(side)) continue;
        reached.get(cell).add(side);
        found.push([cell, side]);
        sideSegments(cell, side).forEach(push);
      }
    }
    return found;
  }

  // Draws the segments, in the cells on both sides of them.
  function applyLines(model, segments, border) {
    const changes = new Map();
    for (const [cell, side] of sidesAlong(model, segments)) {
      if (!changes.has(cell)) changes.set(cell, {});
      changes.get(cell)[side] = border;
    }
    for (const [cell, sides] of changes) setSides(cell.el, sides);
  }

  // Makes the cells on the two sides of every inner line say the same, along the whole side of
  // a spanning cell. The wider border wins, then that of the right or lower cell.
  function levelLines(model) {
    const settled = new Set();
    const second = (side) => side === "left" || side === "top";
    for (const cell of model.cells) {
      for (const side of ["right", "bottom"]) {
        const across = side === "right"
          ? cellAt(model, cell.row, cell.col + cell.colspan)
          : cellAt(model, cell.row + cell.rowspan, cell.col);
        if (!across || settled.has(`${cell.row} ${cell.col} ${side}`)) continue;
        const span = side === "right" ? "rowspan" : "colspan";
        let group = [[cell, side], [across, OPPOSITE[side]]];
        if (cell[span] > 1 || across[span] > 1) {
          group = sidesAlong(model, sideSegments(cell, side));
          for (const [c, s] of group) settled.add(`${c.row} ${c.col} ${s}`);
        }
        const values = group.map(([c, s]) => sidesOf(c.el)[s]);
        const text = formatBorder(values[0]);
        if (values.every((v) => formatBorder(v) === text)) continue;
        const [winner] = group
          .map(([c, s], i) => ({ c, value: values[i], rank: strength(values[i]), last: second(s) }))
          .sort((a, b) => b.rank - a.rank || b.last - a.last || inOrder(a.c, b.c));
        for (const [c, s] of group) setSides(c.el, { [s]: winner.value });
      }
    }
  }

  // ---- writing --------------------------------------------------------------

  // A new empty cell with the look of another: its attributes and its wrappers, not its content.
  function copyCell(el) {
    const cell = el.cloneNode(false);
    for (const name of ["id", "rowspan", "colspan"]) cell.removeAttribute(name);
    let from = el;
    let to = cell;
    for (;;) {
      const parts = Array.from(from.childNodes).filter((n) => (n.nodeType === 1
        ? n.localName !== "br"
        : n.nodeType === 3 && n.data.trim() !== ""));
      if (parts.length !== 1 || !SHELLS.has(parts[0].localName)) break;
      const shell = parts[0].cloneNode(false);
      shell.removeAttribute("id");
      to.append(shell);
      to = shell;
      from = parts[0];
    }
    to.append(el.ownerDocument.createElement("br"));
    return cell;
  }

  function setSpan(el, name, n) {
    if (n > 1) {
      if (el.getAttribute(name) !== String(n)) el.setAttribute(name, String(n));
    } else {
      el.removeAttribute(name);
    }
  }

  function removeRow(tr) {
    const section = tr.parentNode;
    tr.remove();
    if (SECTIONS.has(section.localName) && section.children.length === 0) section.remove();
  }

  // Rows in which no cell starts are taken out; the spans over them shrink.
  function dropCoveredRows(model) {
    const used = new Set(model.cells.map((c) => c.row));
    for (let r = model.trs.length - 1; r >= 0 && model.cells.length > 0; r -= 1) {
      if (used.has(r)) continue;
      for (const c of model.cells) {
        if (c.row < r && c.row + c.rowspan > r) c.rowspan -= 1;
      }
      for (const c of model.cells) if (c.row > r) c.row -= 1;
      const later = [...used].map((u) => (u > r ? u - 1 : u));
      used.clear();
      later.forEach((u) => used.add(u));
      removeRow(model.trs[r]);
      model.trs.splice(r, 1);
    }
  }

  // Writes the cell records and rows of the model into the table and rebuilds the grid.
  function commit(model, { collapse = false } = {}) {
    if (collapse) dropCoveredRows(model);
    model.cells.sort(inOrder);
    const byRow = model.trs.map(() => []);
    for (const c of model.cells) byRow[c.row].push(c);
    model.trs.forEach((tr, r) => {
      const wanted = new Set(byRow[r].map((c) => c.el));
      for (const el of cellsOf(tr)) if (!wanted.has(el)) el.remove();
      let next = cellsOf(tr)[0] || null;
      for (const c of byRow[r]) {
        if (c.el === next) {
          do next = next.nextElementSibling;
          while (next && !isCell(next));
        } else {
          tr.insertBefore(c.el, next);
        }
        setSpan(c.el, "rowspan", c.rowspan);
        setSpan(c.el, "colspan", c.colspan);
      }
    });
    // The editor refuses an empty cell, also in a table inside a cell.
    for (const el of model.table.querySelectorAll("td, th")) {
      if (!el.firstElementChild && /^[ \t\r\n\f]*$/.test(el.textContent)) {
        el.append(el.ownerDocument.createElement("br"));
      }
    }
    model.rowCount = model.trs.length;
    model.colCount = model.cells.reduce((n, c) => Math.max(n, c.col + c.colspan), 0);
    model.grid = model.trs.map(() => []);
    for (const c of model.cells) place(model.grid, c);
    model.byElement = byElement(model.cells);
    return model;
  }

  // One <col> element per column and none beyond the last column.
  function tidyCols(table, colCount) {
    const doc = table.ownerDocument;
    for (const group of Array.from(table.children)) {
      if (group.localName === "colgroup" && group.children.length === 0) {
        for (let i = spanOf(group, "span"); i > 0; i -= 1) {
          const col = doc.createElement("col");
          for (const { name, value } of group.attributes) {
            if (name !== "span" && name !== "id") col.setAttribute(name, value);
          }
          group.append(col);
        }
        group.removeAttribute("span");
      }
    }
    for (const col of new Set(colsOf(table))) {
      for (let i = spanOf(col, "span"); i > 1; i -= 1) {
        const one = col.cloneNode(false);
        one.removeAttribute("span");
        one.removeAttribute("id");
        col.after(one);
      }
      col.removeAttribute("span");
    }
    colsOf(table).slice(colCount).forEach(removeCol);
  }

  function removeCol(col) {
    const group = col.parentNode;
    col.remove();
    if (group.localName === "colgroup" && group.children.length === 0) group.remove();
  }

  // read(), then the table is made rectangular: missing cells filled, spans as they count.
  function open(table) {
    const model = read(table);
    const missing = model.cells.filter((c) => !c.el);
    if (missing.length > 0) {
      const widths = columnWidths(model);
      for (const c of missing) {
        const near = [model.grid[c.row][c.col - 1], model.grid[c.row - 1]?.[c.col],
          model.grid[c.row][c.col + 1], ...model.cells].find((n) => n && n.el);
        if (near) c.el = copyCell(near.el);
        else c.el = table.ownerDocument.createElement("td");
      }
      // A cell added to a column of unknown width does not keep the width it was copied with.
      for (const c of missing) if (!widths[c.col]) setSize(c.el, "width", null);
      writeWidths(model, widths, missing);
    }
    tidyCols(table, model.colCount);
    return commit(model);
  }

  CS.tableModel = {
    read, cellAt, rect, coords, validate, expand,
    open, commit, copyCell, removeCol, removeRow,
    rowsOf, colsOf, recordOf,
    styleOf, setStyle, getStyle,
    parseSize, sizeOf, setSize, share, sumSizes, columnWidths, writeWidths,
    sidesOf, sidesOfText, plainSides, setSides, formatBorder, strength, sideSegments, applyLines, levelLines,
    SIDES, OPPOSITE, SHELLS,
  };
})((globalThis.CS = globalThis.CS || {}));
