/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The actions of the table window on a <table>, each made of calls of the engine (CS.table).
// An action is a name, plain arguments and the selected rectangle: the same three give the same
// result on a table of the same shape, which is what lets the changes be applied again to a
// table that was edited in the message meanwhile. Only a sort goes by the texts as well: changes
// with a sort are not applied again (copy.js).
// Every call answers { ok, reason, selection, deleted }. The table is changed in place; the
// caller hands in a copy and drops it when ok is false.

import { keeping } from "./keep.js";
import { cellsIn, isWhole } from "./selection.js";
import { sortRows, styleAgain } from "./sorting.js";
import { hiddenCells } from "./state.js";
import { fits } from "./values.js";

const CS = () => globalThis.CS;

// As in the engine: no column gets narrower than this to make room for a new one.
const LEAST_COLUMN_PX = 20;

const done = (selection = null) => ({ ok: true, reason: null, selection, deleted: false });
const refused = (reason) => ({ ok: false, reason, selection: null, deleted: false });
const from = (result) => (result.ok ? done(result.selection) : refused(result.reason));

// The width of every column in px as far as it can be told: from the table itself, else what
// was measured in the message when the number of columns is still the same.
export function measuredNow(table, ctx) {
  const M = CS().tableModel;
  const model = M.read(table);
  const widths = M.columnWidths(model);
  if (widths.every((w) => w && w.u === "px")) return widths.map((w) => w.v);
  const known = ctx.measured?.length === model.colCount ? ctx.measured : null;
  if (known) return known;
  const total = ctx.tableWidthPx;
  if (total && widths.every((w) => w && w.u === "%")) return widths.map((w) => (total * w.v) / 100);
  return null;
}

const options = (table, ctx) => ({ measured: measuredNow(table, ctx) ?? undefined });

// One new row stands in the table; `more` like it join it. The line the row gave to the edge of
// the table stays on the outermost one. Every row is written once, whatever their number.
function repeatRow(table, row, more, where) {
  const M = CS().tableModel;
  const model = M.read(table);
  const tr = model.trs[row];
  for (const c of model.cells) {
    if (c.row < row && c.row + c.rowspan > row) {
      c.el.setAttribute("rowspan", String(c.rowspan + more));
    }
  }
  const inner = tr.cloneNode(true);
  for (const el of inner.children) {
    if (el.localName !== "td" && el.localName !== "th") continue;
    const sides = M.sidesOf(el);
    M.setSides(el, where === "below" ? { bottom: sides.top } : { top: sides.bottom });
  }
  const added = Array.from({ length: more }, () => inner.cloneNode(true));
  if (where === "below") tr.before(...added);
  else tr.after(...added);
}

// The same for columns. A table with a width keeps it, as when one column is inserted: null
// when a column would get too narrow.
function repeatColumn(table, col, more, where, measured) {
  const M = CS().tableModel;
  const model = M.read(table);
  const widths = M.columnWidths(model);
  const next = widths.toSpliced(col, 0, ...new Array(more).fill(widths[col]));
  const whole = M.sizeOf(table, "width");
  const sum = M.sumSizes(next);
  let parts = next;
  if (sum && (sum.u === "%" || whole?.u === "px")) {
    const total = sum.u === "%" ? 100 : whole.v;
    const px = whole?.u === "px" ? whole.v : measured?.reduce((a, n) => a + n, 0);
    const narrow = (w) => Boolean(px) && (w.u === "%" ? (px * w.v) / 100 : w.v) < LEAST_COLUMN_PX;
    const kept = next.reduce((a, w) => a + (narrow(w) ? w.v : 0), 0);
    if (next.every(narrow) || kept >= total) return null;
    parts = M.share(total - kept, next.map((w) => (narrow(w) ? 0 : w.v)), sum.u)
      .map((w, i) => (narrow(next[i]) ? next[i] : w));
    if (parts.some((w, i) => !narrow(next[i]) && narrow(w))) return null;
  }
  const cols = M.colsOf(table);
  for (const c of model.cells) {
    if (c.col < col && c.col + c.colspan > col) {
      c.el.setAttribute("colspan", String(c.colspan + more));
    } else if (c.col === col) {
      const inner = c.el.cloneNode(true);
      const sides = M.sidesOf(inner);
      M.setSides(inner, where === "right" ? { right: sides.left } : { left: sides.right });
      const added = Array.from({ length: more }, () => inner.cloneNode(true));
      if (where === "right") c.el.before(...added);
      else c.el.after(...added);
    }
  }
  if (cols[col]) cols[col].after(...Array.from({ length: more }, () => cols[col].cloneNode(false)));
  M.writeWidths(M.read(table), parts);
  return parts;
}

// As many rows or columns are inserted as are selected; the new ones are selected.
function insert(table, where, box, ctx, axis) {
  const M = CS().tableModel;
  const T = CS().table;
  const rows = axis === "row";
  if (where !== (rows ? "above" : "left") && where !== (rows ? "below" : "right")) {
    return refused("value");
  }
  const count = rows ? box.bottom - box.top + 1 : box.right - box.left + 1;
  const before = M.read(table);
  // Known before the work: many rows one by one would take long to be refused at the end.
  if (!fits(before.rowCount + (rows ? count : 0), before.colCount + (rows ? 0 : count))) {
    return refused("too-large");
  }
  const old = new Set(rows ? before.trs : before.cells.map((c) => c.el));
  const given = options(table, ctx);
  const result = (rows ? T.insertRow : T.insertColumn)(table, box, where, given);
  if (!result.ok) return refused(result.reason);
  if (count > 1) {
    if (rows) repeatRow(table, result.selection.top, count - 1, where);
    else if (!repeatColumn(table, result.selection.left, count - 1, where, given.measured)) {
      return refused("too-narrow");
    }
  }
  const model = M.read(table);
  const made = model.cells.filter((c) => !old.has(rows ? model.trs[c.row] : c.el));
  if (made.length === 0) return done();
  return done({
    top: Math.min(...made.map((c) => c.row)),
    left: Math.min(...made.map((c) => c.col)),
    bottom: Math.max(...made.map((c) => c.row + c.rowspan - 1)),
    right: Math.max(...made.map((c) => c.col + c.colspan - 1)),
  });
}

// Every selected row gets the same height: what they have together, shared evenly. A row
// without a height counts with the one that was seen on screen (args.seen, px per row).
function distributeRows(table, args, box, ctx) {
  const M = CS().tableModel;
  const model = M.read(table);
  let total = 0;
  for (let r = box.top; r <= box.bottom; r += 1) {
    const own = model.cells.filter((c) => c.row === r && c.rowspan === 1 && c.el)
      .map((c) => M.sizeOf(c.el, "height")).find((size) => size && size.u === "px");
    const height = own?.v ?? args.seen?.[r - box.top];
    if (!(height > 0)) return refused("no-height");
    total += height;
  }
  const each = Math.max(1, Math.round(total / (box.bottom - box.top + 1)));
  return from(CS().table.rowHeight(table, box, each, options(table, ctx)));
}

// A switch of a table style: the style the table carries with one flag changed, laid out again.
// What the writer formatted by hand stays, as with "apply again".
function switchStyle(table, { flag, on }, ctx) {
  const S = CS().table.style;
  const style = S.read(table);
  if (!style) return refused("no-style");
  if (!["header", "total", "firstColumn", "bandRows"].includes(flag)) return refused("value");
  style[flag] = flag === "bandRows" ? (on ? 1 : 0) : Boolean(on);
  // A style that has no look for the part gets a plain one, so that the switch shows.
  const line = { width: 1, color: "#000000", style: "solid" };
  if (on && flag === "bandRows") style.parts.band1 ??= { fill: "#f2f2f2" };
  if (on && flag === "firstColumn") style.parts.firstColumn ??= { bold: true };
  if (on && flag === "total") style.parts.total ??= { bold: true, borders: { top: line } };
  if (on && flag === "header") style.parts.header ??= { bold: true };
  const text = S.toText(style);
  if (text === null) return refused("value");
  const before = table.getAttribute("data-cs-table-style");
  table.setAttribute("data-cs-table-style", text);
  const result = S.applyAgain(table, options(table, ctx));
  if (!result.ok) table.setAttribute("data-cs-table-style", before);
  return from(result);
}

// A fill of the selected cells alone. Without a colour the fill a row or the table gives to them
// has to go as well; it moves onto the cells that keep it.
function shading(table, { color }, box, ctx) {
  const O = CS().tableOps;
  const value = color === "none" ? null : CS().cssText.normalizeColor(color);
  if (color !== "none" && !value) return refused("value");
  return from(O.formatting(table, box, options(table, ctx), (model, b, cells) => {
    if (value === null) {
      const chain = (c) => [model.trs[c.row], model.trs[c.row].parentNode, table]
        .filter((el, i, all) => all.indexOf(el) === i);
      const owners = new Set(cells.flatMap(chain).filter((el) => O.paintOf(el)));
      if (owners.size > 0) {
        for (const c of model.cells) {
          const fill = chain(c).find((el) => O.paintOf(el));
          if (!O.paintOf(c.el) && fill && owners.has(fill)) O.paint(c.el, O.paintOf(fill));
        }
        for (const el of owners) O.paint(el, null);
      }
    }
    for (const c of cells) O.paint(c.el, value);
  }));
}

// What is hidden and what is not does not become one cell: one of the two would be lost to sight
// or come to light.
function merge(table, args, box, ctx) {
  const model = CS().tableModel.read(table);
  const hidden = hiddenCells(model);
  const found = new Set(cellsIn(model, box).map((c) => hidden[model.cells.indexOf(c)]));
  if (found.size > 1) return refused("hidden");
  return from(CS().table.merge(table, box, options(table, ctx)));
}

// Rows are moved as they are, so nothing has to be taken back afterwards. In a table with a table
// style the fill of the rows moved with them: the style is laid out again. The widths stay.
function sort(table, args, box, ctx) {
  const was = CS().table.style.read(table) ? table.cloneNode(true) : null;
  const cells = was && CS().tableModel.read(table).cells.map((c) => c.el).filter(Boolean);
  const found = sortRows(table, args, box);
  if (!found.ok) return { ...refused(found.reason), key: found.key };
  if (was && found.report.moved > 0) {
    const again = keeping(table, (t) => styleAgain(t, was, cells, options(t, ctx)),
      options(table, ctx));
    if (!again.ok) return refused(again.reason);
  }
  return { ...done(found.selection), report: found.report, measured: ctx.measured ?? null };
}

// null: the whole table, which some calls of the engine tell apart.
const part = (table, box) => (isWhole(CS().tableModel.read(table), box) ? null : box);

const ACTIONS = {
  insertRows: (t, a, box, ctx) => insert(t, a.where, box, ctx, "row"),
  insertColumns: (t, a, box, ctx) => insert(t, a.where, box, ctx, "col"),
  deleteRows: (t, a, box, ctx) => from(CS().table.deleteRows(t, box, options(t, ctx))),
  deleteColumns: (t, a, box, ctx) => from(CS().table.deleteColumns(t, box, options(t, ctx))),
  deleteTable: () => ({ ok: true, reason: null, selection: null, deleted: true }),
  sort,
  merge,
  split: (t, a, box, ctx) => from(CS().table.split(t, box, a.rows ?? undefined,
    a.cols ?? undefined, options(t, ctx))),
  headerRow: (t, a, box, ctx) => from(CS().table.headerRow(t, box, a.on, options(t, ctx))),
  headerCell: (t, a, box, ctx) => from(CS().table.headerCell(t, box, a.on, options(t, ctx))),
  distributeColumns: (t, a, box, ctx) => from(CS().table.distributeColumns(t,
    box.left === box.right ? null : box, options(t, ctx))),
  distributeRows: (t, a, box, ctx) => distributeRows(t, a, box.top === box.bottom
    ? { ...box, top: 0, bottom: CS().tableModel.read(t).rowCount - 1 } : box, ctx),
  shading,
  borders: (t, a, box, ctx) => from(CS().table.borders(t, box,
    { sides: a.sides, width: a.width, color: a.color, style: a.style }, options(t, ctx))),
  padding: (t, a, box, ctx) => from(CS().table.cellPadding(t, part(t, box), a.pt, options(t, ctx))),
  align: (t, a, box, ctx) => from(CS().table.align(t, part(t, box), a.value, options(t, ctx))),
  valign: (t, a, box, ctx) => from(CS().table.valign(t, part(t, box), a.value, options(t, ctx))),
  columnWidth: (t, a, box, ctx) => from(CS().table.columnWidth(t, box, a.value, a.unit,
    options(t, ctx))),
  tableWidth: (t, a, box, ctx) => from(CS().table.tableWidth(t, a.value, a.unit, options(t, ctx))),
  rowHeight: (t, a, box, ctx) => from(CS().table.rowHeight(t, box, a.px, options(t, ctx))),
  position: (t, a, box, ctx) => from(CS().table.position(t, a.where, options(t, ctx))),
  style: (t, a, box, ctx) => from(CS().table.style.apply(t, a.name, options(t, ctx))),
  preset: (t, a, box, ctx) => from(CS().table.preset(t, a.name, options(t, ctx))),
  switch: (t, a, box, ctx) => switchStyle(t, a, ctx),
  applyAgain: (t, a, box, ctx) => from(CS().table.style.applyAgain(t, options(t, ctx))),
  clearStyle: (t, a, box, ctx) => from(CS().table.style.clear(t, options(t, ctx))),
};

export const actionNames = () => Object.keys(ACTIONS);

// What can go on single cells. Everything else takes the rectangle around cells chosen apart.
export const PER_CELL = new Set(["shading", "borders", "align", "valign", "padding", "headerCell"]);

// cells: the rectangles of cells chosen apart, or nothing.
export function perform(table, name, args, box, ctx = {}, cells = null) {
  if (!Object.hasOwn(ACTIONS, name) || cellsIn(CS().tableModel.read(table), box).length === 0) {
    return refused("selection");
  }
  if (name === "deleteTable") return ACTIONS.deleteTable();
  if (name === "sort") return sort(table, args ?? {}, box, ctx);
  if (cells && PER_CELL.has(name)) {
    return keeping(table, (t) => {
      for (const one of cells) {
        const made = ACTIONS[name](t, args ?? {}, one, ctx);
        if (!made.ok) return made;
      }
      return done();
    }, options(table, ctx));
  }
  return keeping(table, (t) => ACTIONS[name](t, args ?? {}, box, ctx), options(table, ctx));
}

// How many cells the table has after an action, about: what the page tells its time from.
export function slotsAfter(model, name, args, box) {
  const rows = name === "insertRows" ? box.bottom - box.top + 1 : name === "split" ? args?.rows ?? 1 : 0;
  const cols = name === "insertColumns" ? box.right - box.left + 1
    : name === "split" ? args?.cols ?? 1 : 0;
  return (model.rowCount + rows) * (model.colCount + cols);
}
