/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.table: every table operation, on a detached <table> that is changed in place.
// A selection is { top, left, bottom, right } in grid coordinates, all inclusive; for the
// formatting operations null means the whole table. Every operation returns
// { ok, caret: { row, col }, selection, reason }: selection is the rectangle to select
// afterwards (null: none was given); ok false gives a reason and leaves the table untouched.
// Every operation first brings the table into one form, see normalize(). The last argument of
// each is opts: { measured }, the width of every column in px as the caller sees it.
// The rules are listed in docs/tables.md.
// Needs engine/css-text.js, engine/output-rules.js and engine/table-model.js loaded first.
(function (CS) {
  "use strict";

  const M = CS.tableModel;
  const { SIDES, OPPOSITE } = M;

  const MAX_SPLIT = 63;
  const MAX_BORDER_PT = 6;
  // An inserted column takes its place from the others; none gets narrower than this.
  const MIN_COLUMN_PX = 20;
  const LINE_STYLES = ["solid", "dashed", "dotted", "double", "none"];
  const H_ALIGN = ["left", "center", "right", "justify"];
  const V_ALIGN = ["top", "middle", "bottom"];
  const MARGINS = { left: ["0pt", "auto"], center: ["auto", "auto"], right: ["auto", "0pt"] };
  const PRESETS = ["grid", "plain", "header", "banded", "price", "none"];
  const BLOCKS = new Set([
    "address", "blockquote", "center", "div", "dl", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
    "ol", "p", "pre", "table", "ul",
  ]);
  const OLD_COLOR = "#808080";

  const fail = (reason) => ({ ok: false, caret: null, selection: null, reason });

  function done(model, cell, selection = null) {
    const at = model.cells.includes(cell) ? cell : model.cells[0];
    return { ok: true, caret: { row: at.row, col: at.col }, selection, reason: null };
  }

  // The same with these cells selected, or the caret cell when they form no rectangle.
  const select = (model, cell, cells = [cell]) => done(model, cell,
    M.rect(model, cells) ?? M.rect(model, [cell]));

  // The selection checked against the table as it is; nothing is changed.
  function boxOf(table, sel, whole) {
    const model = M.read(table);
    if (model.rowCount === 0 || model.colCount === 0) return null;
    if (sel === null || sel === undefined) {
      return whole
        ? { top: 0, left: 0, bottom: model.rowCount - 1, right: model.colCount - 1 }
        : null;
    }
    const { top, left, bottom, right } = sel;
    const good = [top, left, bottom, right].every(Number.isInteger)
      && top >= 0 && left >= 0 && top <= bottom && left <= right
      && bottom < model.rowCount && right < model.colCount;
    return good ? { top, left, bottom, right } : null;
  }

  const overlaps = (c, box) => c.row <= box.bottom && c.row + c.rowspan > box.top
    && c.col <= box.right && c.col + c.colspan > box.left;

  const cellsIn = (model, box) => model.cells.filter((c) => overlaps(c, box));

  // The shared start and end of the formatting operations.
  function formatting(table, sel, opts, work) {
    const box = boxOf(table, sel, true);
    if (!box) return fail("selection");
    const model = prepare(table, opts);
    work(model, box, cellsIn(model, box));
    return done(model, model.grid[box.top][box.left], sel ? box : null);
  }

  // ---- one form for every table ----------------------------------------------

  function tableSize(table) {
    const size = M.sizeOf(table, "width");
    return size && size.v > 0 ? size : null;
  }

  const toWhole = (n) => ({ v: Math.max(1, Math.round(n)), u: "px" });

  function measuredOf(model, opts) {
    const list = opts?.measured;
    const good = Array.isArray(list) && list.length === model.colCount
      && list.every((n) => Number.isFinite(n) && n > 0);
    return good ? list : null;
  }

  const unitsOf = (widths) => new Set(widths.filter((w) => w).map((w) => w.u));

  // The width of every column, in one unit and adding up to the table. Unknown widths come from
  // opts.measured, else they share what is left. Entries stay null, or units mixed, only when
  // neither the table nor opts.measured says enough. Nothing is changed.
  function planWidths(model, opts) {
    const whole = tableSize(model.table);
    const inPx = whole?.u === "px";
    let widths = M.columnWidths(model);
    if (inPx && unitsOf(widths).size > 1) {
      widths = widths.map((w) => (w?.u === "%" ? toWhole((whole.v * w.v) / 100) : w));
    }
    const units = unitsOf(widths);
    const known = widths.filter((w) => w);
    const gaps = known.length < widths.length;
    const measured = measuredOf(model, opts);
    if (measured && (gaps || units.size > 1)) {
      return whole ? M.share(inPx ? whole.v : 100, measured, whole.u) : measured.map(toWhole);
    }
    if (units.size > 1) return widths;
    const unit = units.size === 1 ? known[0].u : whole?.u;
    if (!unit || (unit === "px" && (!whole || (!inPx && gaps)))) return widths;

    const total = unit === "px" && inPx ? whole.v : 100;
    const sum = known.reduce((a, w) => a + w.v, 0);
    if (!gaps && unit === (inPx ? unit : "%") && Math.abs(sum - total) <= 0.05) return widths;
    const missing = widths.length - known.length;
    const each = total - sum >= missing ? (total - sum) / missing : sum / known.length || 1;
    const weights = widths.map((w) => (w ? w.v : each));
    if (weights.every((v) => v === 0)) weights.fill(1);
    const parts = M.share(total, weights, unit === "px" && inPx ? "px" : "%");
    // More columns than px: they stay wider than the table says.
    return parts.some((w) => w.u === "px" && w.v < 1) ? weights.map(toWhole) : parts;
  }

  // The padding the table gives (1 px when it says nothing) goes onto the cells that have none.
  function paddingDown(model) {
    const { table } = model;
    const given = parseInt(table.getAttribute("cellpadding"), 10);
    const px = String(given >= 0 ? given : 1);
    if (table.getAttribute("cellpadding") !== px) table.setAttribute("cellpadding", px);
    const text = CS.cssText.fmtPt(px * 0.75);
    for (const c of model.cells) {
      if (M.getStyle(c.el, "padding") !== null) continue;
      const missing = SIDES.map((side) => `padding-${side}`)
        .filter((name) => M.getStyle(c.el, name) === null);
      if (missing.length === 4) M.setStyle(c.el, { padding: text });
      else M.setStyle(c.el, Object.fromEntries(missing.map((name) => [name, text])));
    }
  }

  // Borders given by the table itself (border="1", or CSS on <table>) become cell borders.
  function bordersDown(model) {
    const { table } = model;
    const attribute = table.getAttribute("border");
    const given = attribute === null ? 0 : parseInt(attribute, 10);
    // An attribute without a number counts as 1.
    const px = Number.isNaN(given) ? 1 : given;
    const color = CS.cssText.normalizeColor(table.getAttribute("bordercolor")) || OLD_COLOR;
    const old = (width) => (px > 0 ? { width, style: "solid", color } : null);
    const css = M.sidesOf(table);
    for (const name of ["border", "bordercolor", "frame", "rules"]) table.removeAttribute(name);
    if (px <= 0 && SIDES.every((side) => !css[side])) return;
    for (const c of model.cells) {
      const edge = {
        top: c.row === 0,
        left: c.col === 0,
        bottom: c.row + c.rowspan === model.rowCount,
        right: c.col + c.colspan === model.colCount,
      };
      const own = M.sidesOf(c.el);
      const changes = {};
      for (const side of SIDES) {
        let value = own[side] ?? old(0.75);
        if (edge[side]) {
          const frame = css[side] ?? old(Math.min(px * 0.75, MAX_BORDER_PT));
          if (M.strength(frame) > M.strength(value)) value = frame;
        }
        if (value !== own[side]) changes[side] = value;
      }
      if (Object.keys(changes).length > 0) M.setSides(c.el, changes);
    }
    if (SIDES.some((side) => css[side])) {
      M.setSides(table, { top: null, right: null, bottom: null, left: null });
    }
  }

  // A fill in the engine's form: #rrggbb as CSS and as bgcolor. What is no plain colour (a
  // picture, a colour that lets the ground through) stays as it is.
  function plainFill(el) {
    const short = M.getStyle(el, "background");
    const css = M.getStyle(el, "background-color") ?? short;
    const attribute = el.getAttribute("bgcolor");
    if (css === null && attribute === null) return;
    const color = paintOf(el);
    if (color) {
      if (css !== color || attribute !== color || short !== null) paint(el, color);
    } else if (/^(transparent|none)$/i.test(css ?? "")) paint(el, null);
  }

  // Borders and fills another program wrote its own way (px, colour names, bgcolor alone) get
  // the form every other operation writes.
  function plainLook(model) {
    for (const c of model.cells) {
      if (!M.plainSides(c.el)) M.setSides(c.el, {});
      plainFill(c.el);
    }
    for (const tr of model.trs) plainFill(tr);
    for (const el of new Set([...model.trs.map((tr) => tr.parentNode), model.table])) plainFill(el);
  }

  // The model of the table after it was brought into one form: rectangular, no space between
  // the cells, borders, padding and widths on the cells, the two sides of every line alike,
  // borders in pt and colours as #rrggbb.
  // A table that is in this form already is not changed.
  function prepare(table, opts) {
    const model = M.open(table);
    if (table.getAttribute("cellspacing") !== "0") table.setAttribute("cellspacing", "0");
    if (M.getStyle(table, "border-spacing") !== null) M.setStyle(table, { "border-spacing": null });
    if (M.getStyle(table, "border-collapse") !== "collapse") {
      M.setStyle(table, { "border-collapse": "collapse" });
    }
    paddingDown(model);
    bordersDown(model);
    M.levelLines(model);
    plainLook(model);
    const widths = planWidths(model, opts);
    M.setSize(table, "width", M.sizeOf(table, "width"));
    M.writeWidths(model, widths);
    return model;
  }

  const normalize = (table, opts) => formatting(table, null, opts, () => {});

  // ---- rows and columns -----------------------------------------------------

  // The words of one direction, so that rows and columns share their code.
  const ROWS = {
    pos: "row", span: "rowspan", across: "col", acrossSpan: "colspan",
    before: "top", after: "bottom", axis: "h", count: "rowCount", other: "colCount",
    from: "top", to: "bottom",
  };
  const COLUMNS = {
    pos: "col", span: "colspan", across: "row", acrossSpan: "rowspan",
    before: "left", after: "right", axis: "v", count: "colCount", other: "rowCount",
    from: "left", to: "right",
  };

  const at = (model, d, pos, across) => (d === ROWS
    ? model.grid[pos][across]
    : model.grid[across][pos]);

  // The new row or column goes in front of grid line `line`. A line that every cell crosses
  // would give nothing to insert, so it moves on to the next one.
  function insertionLine(model, d, box, after) {
    let line = after ? box[d.to] + 1 : box[d.from];
    const crossed = () => line > 0 && line < model[d.count]
      && Array.from({ length: model[d.other] }, (_, i) => i)
        .every((i) => at(model, d, line, i) === at(model, d, line - 1, i));
    while (crossed()) line += after ? 1 : -1;
    return line;
  }

  // The new cell at position i across, or the first new one.
  function newCellAt(made, d, i) {
    const found = made.find(({ cell }) => cell[d.across] <= i
      && i < cell[d.across] + cell[d.acrossSpan]);
    return (found ?? made[0]).cell;
  }

  // Grows the spans across the line and returns copies of the neighbours of the others.
  function makeRoom(model, d, line, after) {
    const ref = after ? line - 1 : line;
    const near = new Set();
    for (let i = 0; i < model[d.other]; i += 1) near.add(at(model, d, ref, i));
    const grown = new Set(model.cells.filter((c) => c[d.pos] < line && c[d.pos] + c[d.span] > line));
    const made = [];
    for (const n of near) {
      if (grown.has(n)) continue;
      const cell = {
        el: M.copyCell(n.el),
        [d.pos]: line,
        [d.span]: 1,
        [d.across]: n[d.across],
        [d.acrossSpan]: n[d.acrossSpan],
      };
      made.push({ cell, near: n });
    }
    for (const c of model.cells) if (c[d.pos] >= line) c[d.pos] += 1;
    for (const c of grown) c[d.span] += 1;
    model.cells.push(...made.map((m) => m.cell));
    return made;
  }

  // The borders of new cells, so that the lines around them stay one line.
  function joinLines(made, d, line, after, count) {
    const facing = after ? d.after : d.before;
    const away = OPPOSITE[facing];
    for (const { cell, near } of made) {
      const sides = M.sidesOf(near.el);
      let inner = sides[facing];
      let outer = sides[facing];
      // At the edge of the table the old outer line moves out; the new inner line is taken
      // from the other side of the neighbour.
      const edge = after ? line === count : line === 0;
      if (edge) {
        inner = sides[away];
        const lonely = after ? near[d.pos] === 0 : near[d.pos] + near[d.span] > count;
        if (lonely) inner = sides[facing];
        M.setSides(near.el, { [facing]: inner });
      } else {
        outer = inner;
      }
      M.setSides(cell.el, { [away]: inner, [facing]: outer });
    }
  }

  function insertRow(table, sel, where, opts) {
    const box = boxOf(table, sel, false);
    if (!box) return fail("selection");
    if (where !== "above" && where !== "below") return fail("value");
    const after = where === "below";
    const model = prepare(table, opts);
    const widths = M.columnWidths(model);
    const count = model.rowCount;
    const line = insertionLine(model, ROWS, box, after);
    const beside = model.trs[after ? line - 1 : line];
    const tr = beside.cloneNode(false);
    tr.removeAttribute("id");
    const made = makeRoom(model, ROWS, line, after);
    if (after) beside.after(tr);
    else beside.before(tr);
    model.trs.splice(line, 0, tr);
    joinLines(made, ROWS, line, after, count);
    M.commit(model, { collapse: true });
    M.writeWidths(model, widths, made.map((m) => m.cell));
    return select(model, newCellAt(made, ROWS, box.left), made.map((m) => m.cell));
  }

  // The widths after a copy of column `ref` was put in at `line`. A table with a width keeps
  // it: all columns give way, except those that are under the limit already. null when another
  // one would get too narrow (in %, only when the width of the table in px is known).
  function widthsWithNew(model, line, ref, opts) {
    const before = planWidths(model, opts);
    const widths = before.toSpliced(line, 0, before[ref]);
    const sum = M.sumSizes(widths);
    const whole = tableSize(model.table);
    let px = whole?.u === "px" ? whole.v : null;
    if (!sum || (sum.u === "px" && !px)) return widths;
    const total = sum.u === "%" ? 100 : px;
    px ??= measuredOf(model, opts)?.reduce((a, n) => a + n, 0);
    const narrow = (w) => Boolean(px) && (w.u === "%" ? (px * w.v) / 100 : w.v) < MIN_COLUMN_PX;
    const kept = widths.reduce((a, w) => a + (narrow(w) ? w.v : 0), 0);
    if (widths.every(narrow) || kept >= total) return null;
    const next = M.share(total - kept, widths.map((w) => (narrow(w) ? 0 : w.v)), sum.u);
    if (next.some((w, i) => !narrow(widths[i]) && narrow(w))) return null;
    return next.map((w, i) => (narrow(widths[i]) ? widths[i] : w));
  }

  function insertColumn(table, sel, where, opts) {
    const box = boxOf(table, sel, false);
    if (!box) return fail("selection");
    if (where !== "left" && where !== "right") return fail("value");
    const after = where === "right";
    const seen = M.read(table);
    const line = insertionLine(seen, COLUMNS, box, after);
    const ref = after ? line - 1 : line;
    const widths = widthsWithNew(seen, line, ref, opts);
    if (!widths) return fail("too-narrow");

    const model = prepare(table, opts);
    const count = model.colCount;
    const cols = M.colsOf(table);
    const made = makeRoom(model, COLUMNS, line, after);
    if (cols[ref]) {
      const col = cols[ref].cloneNode(false);
      col.removeAttribute("id");
      if (after) cols[ref].after(col);
      else cols[ref].before(col);
    }
    joinLines(made, COLUMNS, line, after, count);
    M.commit(model, { collapse: true });
    M.writeWidths(model, widths);
    return select(model, newCellAt(made, COLUMNS, box.top), made.map((m) => m.cell));
  }

  // Takes out grid rows or columns box[from] .. box[to].
  function remove(table, sel, d, opts) {
    const box = boxOf(table, sel, false);
    if (!box) return fail("selection");
    const first = box[d.from];
    const last = box[d.to];
    const n = last - first + 1;
    if (n === M.read(table)[d.count]) return fail(d === ROWS ? "all-rows" : "all-columns");
    const model = prepare(table, opts);
    const total = model[d.count];

    // The outer line of the table is kept when the outer row or column goes.
    const outer = [];
    for (const [isEdge, edge, side] of [[first === 0, 0, d.before], [last === total - 1,
      total - 1, d.after]]) {
      if (!isEdge) continue;
      for (let i = 0; i < model[d.other]; i += 1) {
        outer.push({ side, i, value: M.sidesOf(at(model, d, edge, i).el)[side] });
      }
    }
    const widths = M.columnWidths(model);
    const cols = M.colsOf(table);

    const kept = [];
    for (const c of model.cells) {
      const overlap = Math.max(0, Math.min(c[d.pos] + c[d.span], last + 1)
        - Math.max(c[d.pos], first));
      if (overlap === c[d.span]) {
        c.el.remove();
        continue;
      }
      c[d.span] -= overlap;
      // A cell that started in the removed part moves on with its content.
      if (c[d.pos] > last) c[d.pos] -= n;
      else if (c[d.pos] >= first) c[d.pos] = first;
      kept.push(c);
    }
    model.cells = kept;

    if (d === ROWS) {
      model.trs.splice(first, n).forEach(M.removeRow);
    } else {
      cols.slice(first, last + 1).forEach(M.removeCol);
    }
    M.commit(model, { collapse: true });

    if (d === COLUMNS) {
      const before = M.sumSizes(widths);
      const gone = M.sumSizes(widths.splice(first, n));
      let next = widths;
      if (before && before.u === "%") {
        next = M.share(before.v, widths.map((w) => w.v), "%");
      } else {
        const whole = tableSize(table);
        if (gone && gone.u === "px" && whole && whole.u === "px" && whole.v > gone.v) {
          M.setSize(table, "width", { v: whole.v - gone.v, u: "px" });
        }
      }
      M.writeWidths(model, next);
    }

    for (const { side, i, value } of outer) {
      if (i >= model[d.other]) continue;
      const edge = side === d.before ? 0 : model[d.count] - 1;
      M.setSides(at(model, d, edge, i).el, { [side]: value });
    }
    // The cells that meet now had different neighbours before.
    M.levelLines(model);

    const row = d === ROWS ? Math.min(first, model.rowCount - 1) : Math.min(box.top,
      model.rowCount - 1);
    const col = d === COLUMNS ? Math.min(first, model.colCount - 1) : Math.min(box.left,
      model.colCount - 1);
    return select(model, model.grid[row][col]);
  }

  const deleteRows = (table, sel, opts) => remove(table, sel, ROWS, opts);
  const deleteColumns = (table, sel, opts) => remove(table, sel, COLUMNS, opts);

  // ---- merge and split ------------------------------------------------------

  // Only text and elements that show nothing by themselves may be thrown away.
  const isBlank = (el) => el.textContent.trim() === "" && Array.from(el.querySelectorAll("*"))
    .every((n) => n.localName === "br" || M.SHELLS.has(n.localName));

  // The content of one cell as a list of blocks.
  function asBlocks(el) {
    const out = [];
    let run = [];
    const close = () => {
      const last = run[run.length - 1];
      if (run.length > 1 && last.localName === "br") run.pop();
      if (run.some((n) => n.nodeType === 1 || n.textContent.trim() !== "")) {
        const div = el.ownerDocument.createElement("div");
        div.append(...run);
        out.push(div);
      }
      run = [];
    };
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 1 && BLOCKS.has(node.localName)) {
        close();
        out.push(node);
      } else {
        run.push(node);
      }
    }
    close();
    return out;
  }

  function merge(table, sel, opts) {
    const box = boxOf(table, sel, false);
    if (!box) return fail("selection");
    const seen = M.read(table);
    const inside = cellsIn(seen, box);
    const grown = M.expand(seen, box);
    if (["top", "left", "bottom", "right"].some((k) => grown[k] !== box[k])) {
      return fail("not-a-rectangle");
    }
    if (inside.length < 2) return fail("single-cell");
    const group = seen.trs[box.top].parentNode;
    if (seen.trs[box.bottom].parentNode !== group) return fail("row-groups");

    const model = prepare(table, opts);
    const widths = M.columnWidths(model);
    const cells = cellsIn(model, box);
    const first = model.grid[box.top][box.left];
    const right = M.sidesOf(model.grid[box.top][box.right].el).right;
    const bottom = M.sidesOf(model.grid[box.bottom][box.left].el).bottom;

    const filled = cells.filter((c) => !isBlank(c.el));
    if (filled.length === 1 && filled[0] !== first) {
      first.el.replaceChildren(...filled[0].el.childNodes);
    } else if (filled.length > 1) {
      first.el.replaceChildren(...filled.flatMap((c) => asBlocks(c.el)));
    }
    for (const c of cells) if (c !== first) c.el.remove();
    model.cells = model.cells.filter((c) => c === first || !cells.includes(c));
    first.rowspan = box.bottom - box.top + 1;
    first.colspan = box.right - box.left + 1;
    if (first.rowspan > 1) M.setSize(first.el, "height", null);
    M.setSides(first.el, { right, bottom });
    M.commit(model, { collapse: true });
    M.setSize(first.el, "width", M.sumSizes(widths.slice(box.left, box.right + 1)));
    // A side of the merged cell is one line: the cells across it follow.
    const sides = M.sidesOf(first.el);
    for (const side of SIDES) M.applyLines(model, M.sideSegments(first, side), sides[side]);
    return select(model, first);
  }

  // Cuts grid row or column `pos` into `parts`: every cell over it gets longer.
  function cut(model, d, pos, parts) {
    const extra = parts - 1;
    for (const c of model.cells) {
      if (c[d.pos] > pos) c[d.pos] += extra;
      else if (c[d.pos] + c[d.span] > pos) c[d.span] += extra;
    }
  }

  // How many pieces each of `have` rows or columns gets so that there are `want` in all.
  function pieces(sizes, want) {
    const out = sizes.map(() => 1);
    for (let left = want - sizes.length; left > 0; left -= 1) {
      let best = 0;
      for (let i = 1; i < sizes.length; i += 1) {
        if (sizes[i] / out[i] > sizes[best] / out[best]) best = i;
      }
      out[best] += 1;
    }
    return out;
  }

  // Start and length of `count` groups that together are `length` long.
  function groups(length, count) {
    const out = [];
    let start = 0;
    for (let i = 0; i < count; i += 1) {
      const size = Math.floor(length / count) + (i < length % count ? 1 : 0);
      out.push({ start, size });
      start += size;
    }
    return out;
  }

  // rows and cols left out: a merged cell goes back to single cells.
  function split(table, sel, rows, cols, opts) {
    const box = boxOf(table, sel, false);
    if (!box) return fail("selection");
    const seen = M.read(table);
    if (cellsIn(seen, box).length !== 1) return fail("one-cell");
    const found = seen.grid[box.top][box.left];
    const n = rows ?? found.rowspan;
    const m = cols ?? found.colspan;
    const good = (k) => Number.isInteger(k) && k >= 1 && k <= MAX_SPLIT;
    if (!good(n) || !good(m) || n * m < 2) return fail("value");

    if (m > found.colspan) {
      const inside = planWidths(seen, opts).slice(found.col, found.col + found.colspan);
      const parts = pieces(inside.map((w) => (w ? w.v : 1)), m);
      if (inside.some((w, i) => w && w.u === "px" && w.v < parts[i])) return fail("too-narrow");
    }

    const model = prepare(table, opts);
    const widths = M.columnWidths(model);
    const target = model.grid[box.top][box.left];
    const sides = M.sidesOf(target.el);

    if (m > target.colspan) {
      const col = target.col;
      const inside = widths.slice(col, col + target.colspan);
      const parts = pieces(inside.map((w) => (w ? w.v : 1)), m);
      const elements = M.colsOf(table);
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (parts[i] === 1) continue;
        cut(model, COLUMNS, col + i, parts[i]);
        const w = widths[col + i];
        widths.splice(col + i, 1, ...(w
          ? M.share(w.v, new Array(parts[i]).fill(1), w.u)
          : new Array(parts[i]).fill(null)));
        const element = elements[col + i];
        if (element) {
          for (let k = 1; k < parts[i]; k += 1) {
            const copy = element.cloneNode(false);
            copy.removeAttribute("id");
            element.after(copy);
          }
        }
      }
    }
    if (n > target.rowspan) {
      const row = target.row;
      const parts = pieces(new Array(target.rowspan).fill(1), n);
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (parts[i] === 1) continue;
        cut(model, ROWS, row + i, parts[i]);
        let after = model.trs[row + i];
        const added = [];
        for (let k = 1; k < parts[i]; k += 1) {
          const tr = model.trs[row + i].cloneNode(false);
          tr.removeAttribute("id");
          after.after(tr);
          after = tr;
          added.push(tr);
        }
        model.trs.splice(row + i + 1, 0, ...added);
      }
    }

    const down = groups(target.rowspan, n);
    const over = groups(target.colspan, m);
    const made = [];
    const { row, col } = target;
    down.forEach((v, a) => {
      over.forEach((h, b) => {
        const first = a === 0 && b === 0;
        const cell = first ? target : { el: M.copyCell(target.el) };
        Object.assign(cell, {
          row: row + v.start, col: col + h.start, rowspan: v.size, colspan: h.size,
        });
        if (!first) model.cells.push(cell);
        // The height was that of all the rows together.
        if (n > 1 || found.rowspan > 1) M.setSize(cell.el, "height", null);
        made.push(cell);
        M.setSides(cell.el, {
          top: sides.top,
          left: sides.left,
          bottom: a === n - 1 ? sides.bottom : sides.top,
          right: b === m - 1 ? sides.right : sides.left,
        });
      });
    });
    M.commit(model, { collapse: true });
    M.writeWidths(model, widths);
    return select(model, target, made);
  }

  // ---- shading and borders --------------------------------------------------

  function paint(el, color) {
    if (color) el.setAttribute("bgcolor", color);
    else el.removeAttribute("bgcolor");
    M.setStyle(el, { background: null, "background-color": color });
  }

  function paintOf(el) {
    return CS.cssText.normalizeColor(M.getStyle(el, "background-color")
      ?? M.getStyle(el, "background") ?? el.getAttribute("bgcolor"));
  }

  // Shading of the table, a row group or a row moves to the cells.
  function paintDown(model) {
    const owners = new Set();
    for (const c of model.cells) {
      const tr = model.trs[c.row];
      const chain = tr.parentNode === model.table ? [tr, model.table]
        : [tr, tr.parentNode, model.table];
      const color = chain.map(paintOf).find((v) => v);
      chain.forEach((el) => owners.add(el));
      if (color && !paintOf(c.el)) paint(c.el, color);
    }
    for (const el of owners) if (paintOf(el)) paint(el, null);
  }

  function shading(table, sel, color, opts) {
    const value = color === "none" ? null : CS.cssText.normalizeColor(color);
    if (color !== "none" && !value) return fail("value");
    return formatting(table, sel, opts, (model, box, cells) => {
      paintDown(model);
      for (const c of cells) paint(c.el, value);
    });
  }

  // The segments of one of top, bottom, left, right, insideH, insideV of a rectangle.
  function segmentsOf(box, which) {
    const out = [];
    const across = which === "top" || which === "bottom" || which === "insideH";
    const [from, to] = across ? [box.left, box.right] : [box.top, box.bottom];
    const lines = [];
    if (which === "top") lines.push(box.top);
    else if (which === "bottom") lines.push(box.bottom + 1);
    else if (which === "left") lines.push(box.left);
    else if (which === "right") lines.push(box.right + 1);
    else {
      const [start, end] = across ? [box.top, box.bottom] : [box.left, box.right];
      for (let line = start + 1; line <= end; line += 1) lines.push(line);
    }
    for (const line of lines) {
      for (let i = from; i <= to; i += 1) out.push([across ? "h" : "v", line, i]);
    }
    return out;
  }

  const EDGES = ["top", "bottom", "left", "right"];
  const INSIDE = ["insideH", "insideV"];
  const BORDER_PRESETS = {
    grid: [...EDGES, ...INSIDE],
    outside: EDGES,
    inside: INSIDE,
    none: [...EDGES, ...INSIDE],
    top: ["top"],
    bottom: ["bottom"],
    left: ["left"],
    right: ["right"],
  };

  // spec: { preset } or { sides: [...] }, with width (pt), color and style.
  function borders(table, sel, spec, opts) {
    const { preset, sides, width = 0.5, color = "#000000", style = "solid" } = spec || {};
    if (preset !== undefined && !Object.hasOwn(BORDER_PRESETS, preset)) return fail("value");
    const names = preset === undefined ? sides : BORDER_PRESETS[preset];
    if (!Array.isArray(names) || names.length === 0
        || !names.every((n) => BORDER_PRESETS.grid.includes(n))) {
      return fail("value");
    }
    let border = { style: "none" };
    if (preset !== "none" && style !== "none") {
      const hex = CS.cssText.normalizeColor(color);
      if (!hex || !LINE_STYLES.includes(style) || !(width > 0)) return fail("value");
      border = { width: Math.min(width, MAX_BORDER_PT), style, color: hex };
    }
    return formatting(table, sel, opts, (model, box) => {
      const whole = M.expand(model, box);
      M.applyLines(model, names.flatMap((name) => segmentsOf(whole, name)), border);
    });
  }

  // ---- sizes ----------------------------------------------------------------

  const goodSize = (value, unit) => (unit === "px" || unit === "%") && value > 0
    && value <= (unit === "%" ? 100 : 10000);

  // The column widths in px, or null when nothing says how many px a % is.
  function widthsInPx(model, widths, opts) {
    const whole = tableSize(model.table);
    if (whole?.u !== "%" && !unitsOf(widths).has("%")) return widths;
    if (whole?.u === "px") return M.share(whole.v, widths.map((w) => w.v), "px");
    return measuredOf(model, opts)?.map(toWhole) ?? null;
  }

  // Every column of the selection gets this width. All columns of a table have one unit: a px
  // width in a table in % turns all of them, and the table, into px as opts.measured says.
  function columnWidth(table, sel, value, unit = "px", opts = undefined) {
    if (!goodSize(value, unit)) return fail("value");
    const box = boxOf(table, sel, true);
    if (!box) return fail("selection");
    const seen = M.read(table);
    const chosen = box.right - box.left + 1;
    const all = chosen === seen.colCount;
    const taken = value * chosen;
    if (unit === "%" && (taken > 100 || (taken === 100 && !all))) return fail("value");

    let widths = planWidths(seen, opts);
    const isChosen = (i) => i >= box.left && i <= box.right;
    if (unit === "px") {
      widths = widthsInPx(seen, widths, opts);
      if (!widths) return fail("needs-measure");
      widths = widths.map((w, i) => (isChosen(i) ? { v: value, u: "px" } : w));
    } else {
      if (unitsOf(widths).size > 1) return fail("needs-measure");
      // The other columns share the rest as they shared the table before.
      const rest = M.share(all ? 0 : 100 - taken,
        widths.map((w, i) => (isChosen(i) ? 0 : w?.v || 1)), "%");
      const even = M.share(100, widths.map(() => 1), "%");
      widths = all ? even : rest.map((w, i) => (isChosen(i) ? { v: value, u: "%" } : w));
    }
    return formatting(table, sel, opts, (model) => {
      const sum = M.sumSizes(widths);
      if (unit === "px" && sum) M.setSize(model.table, "width", sum);
      M.writeWidths(model, widths);
    });
  }

  function tableWidth(table, value, unit = "px", opts = undefined) {
    if (!goodSize(value, unit)) return fail("value");
    return formatting(table, null, opts, (model) => {
      const widths = M.columnWidths(model);
      const weights = M.sumSizes(widths) ? widths.map((w) => w.v) : widths.map(() => 1);
      M.setSize(model.table, "width", { v: value, u: unit });
      M.writeWidths(model, M.share(unit === "%" ? 100 : value, weights, unit));
    });
  }

  function distributeColumns(table, sel, opts) {
    return formatting(table, sel, opts, (model, box) => {
      let widths = M.columnWidths(model);
      let from = box.left;
      let to = box.right;
      let sum = M.sumSizes(widths.slice(from, to + 1));
      if (!sum) {
        // Unknown or mixed widths: all columns share the table.
        const whole = tableSize(model.table);
        sum = whole && whole.u === "px" ? whole : { v: 100, u: "%" };
        widths = new Array(model.colCount).fill(null);
        from = 0;
        to = model.colCount - 1;
      }
      const parts = M.share(sum.v, new Array(to - from + 1).fill(1), sum.u);
      widths.splice(from, parts.length, ...parts);
      M.writeWidths(model, widths);
    });
  }

  // px of null removes the height. Cells that span rows keep theirs.
  function rowHeight(table, sel, px, opts) {
    if (px !== null && !goodSize(px, "px")) return fail("value");
    return formatting(table, sel, opts, (model, box) => {
      const size = px === null ? null : { v: px, u: "px" };
      for (let r = box.top; r <= box.bottom; r += 1) {
        const tr = model.trs[r];
        tr.removeAttribute("height");
        if (M.getStyle(tr, "height") !== null) M.setStyle(tr, { height: null });
        const own = model.cells.filter((c) => c.row === r && c.rowspan === 1);
        for (const c of own) M.setSize(c.el, "height", size);
        if (own.length === 0 && size) tr.setAttribute("height", String(Math.round(px)));
      }
    });
  }

  // ---- header ---------------------------------------------------------------

  function retag(cell, tag) {
    if (cell.el.localName === tag) return;
    const next = cell.el.ownerDocument.createElement(tag);
    for (const { name, value } of cell.el.attributes) next.setAttribute(name, value);
    next.append(...cell.el.childNodes);
    cell.el.replaceWith(next);
    cell.el = next;
  }

  // A header cell says its bold and centre inline: not every mail program has them for <th>.
  function toHeader(cell) {
    retag(cell, "th");
    if (M.getStyle(cell.el, "font-weight") === null) M.setStyle(cell.el, { "font-weight": "bold" });
    if (M.getStyle(cell.el, "text-align") === null && !cell.el.hasAttribute("align")) {
      cell.el.setAttribute("align", "center");
      M.setStyle(cell.el, { "text-align": "center" });
    }
  }

  // Takes the bold and the centre off again, each only when it is what toHeader() writes.
  function toData(cell) {
    // The mark table-style.js puts on the header cells it makes.
    if (cell.el.getAttribute("data-cs-style") === "table-header") {
      cell.el.removeAttribute("data-cs-style");
    }
    if (cell.el.localName !== "th") return;
    retag(cell, "td");
    const { el } = cell;
    if (M.getStyle(el, "font-weight") === "bold") M.setStyle(el, { "font-weight": null });
    if (el.getAttribute("align") === "center" && M.getStyle(el, "text-align") === "center") {
      setAlign(el, "align", "text-align", null);
    }
  }

  // on left out: the opposite of what the cells are now.
  function toggle(cells, on) {
    const want = on ?? !cells.every((c) => c.el.localName === "th");
    cells.forEach(want ? toHeader : toData);
  }

  // The rows of the selection; without one, the first row.
  function headerRow(table, sel, on, opts) {
    const box = boxOf(table, sel ?? null, true);
    if (!box) return fail("selection");
    const bottom = sel ? box.bottom : 0;
    const right = M.read(table).colCount - 1;
    const result = formatting(table, { top: box.top, left: 0, bottom, right }, opts, (model) => {
      toggle(model.cells.filter((c) => c.row >= box.top && c.row <= bottom), on);
      M.commit(model);
    });
    return { ...result, selection: sel ? box : null };
  }

  function headerCell(table, sel, on, opts) {
    return formatting(table, sel, opts, (model, box, cells) => {
      toggle(cells, on);
      M.commit(model);
    });
  }

  // ---- position, padding, alignment -----------------------------------------

  // Writes the margins of a place: "left", "center" or "right".
  function place(table, where) {
    const short = CS.cssText.splitValue(M.getStyle(table, "margin") ?? "");
    const keep = (name, i) => {
      const value = M.getStyle(table, name) ?? short[i] ?? short[0] ?? "0pt";
      const pt = CS.cssText.toPt(value);
      return pt === null || pt < 0 ? "0pt" : CS.cssText.fmtPt(pt);
    };
    const top = keep("margin-top", 0);
    const bottom = keep("margin-bottom", 2);
    const [left, right] = MARGINS[where];
    // align="left" and "right" would float the table: the text after it would run beside it.
    if (where === "center") table.setAttribute("align", "center");
    else table.removeAttribute("align");
    M.setStyle(table, {
      margin: null,
      "margin-top": top,
      "margin-bottom": bottom,
      "margin-left": left,
      "margin-right": right,
    });
  }

  function position(table, where, opts) {
    if (!Object.hasOwn(MARGINS, where)) return fail("value");
    return formatting(table, null, opts, (model) => place(model.table, where));
  }

  // Word knows no automatic margins. In the centre it reads align="center"; on the right a table stands
  // for it only in a <div align="right"> of its own, which other programs show the same way, and on the left
  // of a block that is centred or right-aligned in a <div align="left">. One with
  // another attribute, or with blocks beside the table, is not that. The editor's own marks do not count.
  const isSeat = (el, table) => el?.nodeName === "DIV" && /^(left|right)$/i.test(el.getAttribute("align") ?? "")
    && [...el.attributes].every((a) => a.name === "align" || a.name.startsWith("_moz"))
    && [...el.childNodes].every((n) => n === table || !(CS.island.isBlock(n) || CS.island.isFence(n)));
  // What stands for a table among its neighbours: that <div>, or the table.
  const seatOf = (table) => (table?.nodeName === "TABLE" && isSeat(table.parentNode, table) ? table.parentNode : table);
  // A caret beside the table stands in the <div> too: what was typed there gets one of its own, before
  // or after it.
  function clearSeat(table) {
    const div = seatOf(table);
    if (div === table) return;
    const all = [...div.childNodes], at = all.indexOf(table);
    for (const [where, nodes] of [["before", all.slice(0, at)], ["after", all.slice(at + 1)]]) {
      if (nodes.some((n) => n.nodeType === 1 || (n.nodeType === 3 && /[^ \t\r\n]/.test(n.data)))) {
        const own = div.cloneNode(false);
        own.append(...nodes);
        div[where](own);
      } else for (const n of nodes) n.remove();
    }
  }
  // A right-aligned block that holds more than the table puts it on the right for Word too.
  const isInRight = (node) => CS.out.sideAround(node) === "right";
  // The text of a table keeps its side in the block it gets. In the editor and in Word it takes none over
  // from a block with text-align round the table; other mail programs may.
  function keepSide(table) {
    if (M.getStyle(table, "text-align") !== null) return;
    M.setStyle(table, { "text-align": table.closest('[dir="rtl" i]') ? "right" : "left" });
  }
  // Gives a table what Word needs for the place its margins say, and takes the <div> away from one
  // that they put in the centre or on the left. One without automatic margins stands where the <div> puts
  // it, and stays there; isMoved: its margins are new, so without automatic ones it is on the left. around:
  // CS.out.sideAround() of its place in the message, for a copy that does not show the blocks round it.
  // Returns seatOf(table).
  function seat(table, { isMoved = false, around = "" } = {}) {
    clearSeat(table);
    const auto = (side) => /^auto$/i.test(CS.para.marginOf(table, side) ?? "");
    const isBeside = /^(left|right)$/i.test(table.getAttribute("align") ?? "") || /^(left|right)$/i.test(M.getStyle(table, "float") ?? "");
    const isRight = !isBeside && auto("left") && !auto("right"), isLeft = !isBeside && !auto("left") && (isMoved || auto("right"));
    const held = seatOf(table), by = held === table ? "" : held.getAttribute("align").toLowerCase();
    const outside = CS.out.sideAround(held) || around;
    if (!isBeside && auto("left") && auto("right")) table.setAttribute("align", "center");
    const needs = isRight ? "right" : isLeft && /^(right|center)$/.test(outside) ? "left" : "";
    // a block that says the left where that is so already does no harm
    if (by !== "" && (by === needs || (by === "left" && isLeft) || !(needs || isBeside || isMoved || auto("right")))) return held;
    if (by !== "") held.replaceWith(table);
    if (needs === "") return table;
    if (outside !== needs) {
      const div = table.ownerDocument.createElement("div");
      div.setAttribute("align", needs);
      table.replaceWith(div);
      div.append(table);
    }
    keepSide(table);
    return seatOf(table);
  }

  // Gives the rows without any text the height of a line, on their cells: Word shows only the padding of a
  // cell that holds nothing. A row that shows a line keeps its height in the mail program.
  function holdRows(table) {
    const rows = CS.out.emptyRows(table);
    for (const row of rows) {
      const px = Math.max(1, Math.round(Math.max(...[...row.cells].map(CS.out.lineIn)) / 0.75));
      for (const cell of row.cells) if (cell.rowSpan === 1) M.setSize(cell, "height", { v: px, u: "px" });
    }
    return { ok: rows.length > 0, reason: rows.length > 0 ? null : "refused" };
  }

  // Takes a font that is only a kind ("sans-serif") from every cell: the text shows that of the message
  // again. Its size goes with it when it is displayPt, the size of the text round the table; null: not known.
  function plainFont(table, displayPt = null) {
    for (const { el } of M.read(table).cells) {
      if (!el) continue;
      const short = M.getStyle(el, "font"), parts = CS.cssText.fontParts(short);
      const said = (name) => M.getStyle(el, name) ?? (/^normal$/i.test(parts[name] ?? "normal") ? null : parts[name]);
      if (!CS.out.isKindOnly(said("font-family"))) continue;
      const size = said("font-size"), pt = CS.cssText.toPt(size);
      const isShown = displayPt !== null && pt !== null && Math.abs(pt - displayPt) <= 0.01;
      M.setStyle(el, {
        ...(short === null ? null : { font: null, "font-style": said("font-style"), "font-weight": said("font-weight"), "line-height": said("line-height") }),
        "font-family": null,
        "font-size": isShown ? null : size,
      });
    }
    return { ok: true, reason: null };
  }

  // value in pt: one number, or { top, right, bottom, left }.
  function cellPadding(table, sel, value, opts) {
    const list = SIDES.map((side) => (typeof value === "number" ? value : value?.[side]));
    if (!list.every((v) => Number.isFinite(v) && v >= 0 && v <= 100)) return fail("value");
    const [t, r, b, l] = list.map((v) => CS.cssText.fmtPt(v));
    let text = `${t} ${r} ${b} ${l}`;
    if (r === l) text = t === b ? (t === r ? t : `${t} ${r}`) : `${t} ${r} ${b}`;
    return formatting(table, sel, opts, (model, box, cells) => {
      const changes = { "padding-top": null, "padding-right": null, "padding-bottom": null,
        "padding-left": null, padding: text };
      for (const c of cells) M.setStyle(c.el, changes);
      if (!sel) model.table.setAttribute("cellpadding", String(Math.round(list[3] / 0.75)));
    });
  }

  function setAlign(el, attribute, property, value) {
    if (value === null) el.removeAttribute(attribute);
    else el.setAttribute(attribute, value);
    M.setStyle(el, { [property]: value });
  }

  // value of null removes the alignment.
  function align(table, sel, value, opts) {
    if (value !== null && !H_ALIGN.includes(value)) return fail("value");
    return formatting(table, sel, opts, (model, box, cells) => {
      for (const c of cells) {
        setAlign(c.el, "align", "text-align", value);
        // A paragraph in the cell must not keep another alignment.
        for (const child of c.el.children) {
          if (!BLOCKS.has(child.localName) || child.localName === "table") continue;
          child.removeAttribute("align");
          if (M.getStyle(child, "text-align") !== null) M.setStyle(child, { "text-align": null });
        }
      }
    });
  }

  function valign(table, sel, value, opts) {
    if (value !== null && !V_ALIGN.includes(value)) return fail("value");
    return formatting(table, sel, opts, (model, box, cells) => {
      for (const c of cells) setAlign(c.el, "valign", "vertical-align", value);
    });
  }

  // ---- presets and new tables -----------------------------------------------

  // What a preset replaces: borders, shading, the text colour of the cells and, except for
  // "none", the look of the first row as a header. Other header cells, bold, alignment and
  // everything inside the cells belong to the writer.
  function strip(model, name) {
    // The look of a table style goes first: its text colour must not stay on a new shading.
    OPS.unstyle?.(model);
    paintDown(model);
    for (const c of model.cells) {
      if (name !== "none" && c.row === 0) toData(c);
      M.setSides(c.el, { top: null, right: null, bottom: null, left: null });
      paint(c.el, null);
      // It was chosen for the shading that goes: white text must not stay on no fill.
      if (M.getStyle(c.el, "color") !== null) M.setStyle(c.el, { color: null });
    }
    M.commit(model);
  }

  const line = (color, width = 0.5) => ({ width, style: "solid", color });
  const allLines = (model) => BORDER_PRESETS.grid.flatMap((name) => segmentsOf(
    { top: 0, left: 0, bottom: model.rowCount - 1, right: model.colCount - 1 }, name));

  const LOOKS = {
    none() {},
    grid(model) {
      M.applyLines(model, allLines(model), line("#000000"));
    },
    plain(model) {
      M.applyLines(model, allLines(model), { style: "none" });
    },
    header(model) {
      LOOKS.grid(model);
      for (const c of model.cells) {
        if (c.row !== 0) continue;
        toHeader(c);
        paint(c.el, "#d9d9d9");
      }
      M.commit(model);
    },
    banded(model) {
      M.applyLines(model, allLines(model), line("#bfbfbf"));
      for (const c of model.cells) if (c.row % 2 === 0) paint(c.el, "#f2f2f2");
    },
    price(model) {
      LOOKS.plain(model);
      const total = [];
      for (const c of model.cells) {
        if (c.col + c.colspan === model.colCount) setAlign(c.el, "align", "text-align", "right");
        // The total row: every cell that reaches into the last row.
        if (c.row + c.rowspan === model.rowCount) total.push(c);
      }
      for (const c of total) M.setStyle(c.el, { "font-weight": "bold" });
      M.applyLines(model, total.flatMap((c) => M.sideSegments(c, "top")), line("#000000", 1));
    },
  };

  function preset(table, name, opts) {
    if (!PRESETS.includes(name)) return fail("value");
    return formatting(table, null, opts, (model) => {
      strip(model, name);
      LOOKS[name](model);
    });
  }

  // A new table element; create() writes it as HTML, table models build on it.
  // font: a family name, or { family, sizePt, color }; left out, opts.font, the font at the
  // caret as the caller knows it. Without either no font is written.
  function build(doc, options, opts) {
    const { rows, cols, widthPx = 600, preset: name = "grid", font = opts?.font } = options || {};
    const count = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
    if (!count(rows, 1000) || !count(cols, MAX_SPLIT) || !goodSize(widthPx, "px")
        || !PRESETS.includes(name)) {
      throw new TypeError("create(): bad rows, cols, widthPx or preset");
    }
    const face = typeof font === "string" ? { family: font } : font || {};
    // cellpadding="4" is the same padding, in px.
    const cellStyle = CS.cssText.setProps("padding: 3pt", {
      "font-family": face.family ? CS.out.fontStack(face.family) : null,
      "font-size": face.sizePt > 0 ? CS.cssText.fmtPt(face.sizePt) : null,
      color: face.color ? CS.cssText.normalizeColor(face.color) : null,
    });
    const table = doc.createElement("table");
    table.setAttribute("cellspacing", "0");
    table.setAttribute("cellpadding", "4");
    table.setAttribute("style", "border-collapse: collapse");
    M.setSize(table, "width", { v: widthPx, u: "px" });
    const widths = M.share(widthPx, new Array(cols).fill(1), "px");
    const body = table.appendChild(doc.createElement("tbody"));
    for (let r = 0; r < rows; r += 1) {
      const tr = body.appendChild(doc.createElement("tr"));
      for (let c = 0; c < cols; c += 1) {
        const td = tr.appendChild(doc.createElement("td"));
        td.setAttribute("style", cellStyle);
        M.setSize(td, "width", widths[c]);
        td.append(doc.createElement("br"));
      }
    }
    // Not preset(): it would take the text colour off again.
    formatting(table, null, undefined, (model) => LOOKS[name](model));
    return table;
  }

  // HTML of a new table and the empty paragraph after it.
  const create = (doc, options, opts) => `${build(doc, options, opts).outerHTML}<p><br></p>`;

  // For table-style.js and table-models.js, which also set unstyle.
  const OPS = { fail, formatting, paint, paintOf, paintDown, toHeader, toData, segmentsOf, build };
  CS.tableOps = OPS;

  CS.table = {
    insertRow, insertColumn, deleteRows, deleteColumns, merge, split,
    shading, borders, columnWidth, tableWidth, distributeColumns, rowHeight,
    headerRow, headerCell, position, place, seat, seatOf, isInRight, holdRows, clearSeat, plainFont, cellPadding, align, valign,
    preset, create, normalize,
    presets: () => [...PRESETS],
  };
})((globalThis.CS = globalThis.CS || {}));
