/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The sort of the table window: which rows take part, the call of CS.tableSort, the names of the
// columns and what is said afterwards. It moves rows and changes nothing in them. Needs
// engine/table-sort.js; it touches no page.

import { cellsIn } from "./selection.js";

const CS = () => globalThis.CS;
const MOST_NAME = 40;

// The rows of a selection that are sorted alone, or null for the whole body: a selection inside
// one row, or of one cell, names no rows.
export function partOf(model, box) {
  const whole = box.top === 0 && box.bottom === model.rowCount - 1;
  return box.bottom > box.top && !whole && cellsIn(model, box).length > 1
    ? { top: box.top, bottom: box.bottom } : null;
}

const isHeading = (tr) => {
  const cells = Array.from(tr.children).filter((c) => c.localName === "td" || c.localName === "th");
  return cells.length > 0 && cells.every((c) => c.localName === "th");
};

const isTotal = (model, row) => row > 0 && row === model.rowCount - 1
  && Boolean(CS().table.style.read(model.table)?.total);

// Whether the first row is a header whatever the form says: a table style with a header row gives
// that look to whatever row stands first, and would change its cells.
export const headerStays = (table) => Boolean(CS().table.style.read(table)?.header);

// The language of a sort: a text that names no language counts as English.
function languageOf(tag) {
  try {
    return Intl.Collator.supportedLocalesOf(typeof tag === "string" ? tag : [])[0] ?? "en";
  } catch {
    return "en";
  }
}

// Whether a row keeps its place, by the rules of the engine (docs/table-sort.md).
function stays(model, row, header) {
  const group = model.trs[row].parentNode.localName;
  if (group === "thead" || group === "tfoot" || isTotal(model, row)) return true;
  return header && (row === 0 || isHeading(model.trs[row]));
}

// Puts the rows of `order` where those of `rows` are.
function reorder(rows, order) {
  const places = rows.map((tr) => {
    const mark = tr.ownerDocument.createTextNode("");
    tr.before(mark);
    return mark;
  });
  order.forEach((tr, i) => places[i].replaceWith(tr));
}

// The engine sorts a whole table: it gets a copy that has only these rows, below a row of its own
// that has every column of the table and stays, and the table then gets the order of the copy.
function sortPart(table, model, { top, bottom }, options) {
  const start = options.header && top === 0 ? 1 : top;
  // A merged cell that comes from above ties rows that would move to one that stays.
  const tied = model.cells.some((c) => c.el && c.row < start
    && model.trs.slice(start, Math.min(bottom + 1, c.row + c.rowspan))
      .some((tr, i) => !stays(model, start + i, options.header)));
  if (tied) return { ok: false, reason: "row-span", key: "tableSortRowSpan" };
  const end = isTotal(model, bottom) ? bottom - 1 : bottom;
  const alone = table.cloneNode(true);
  // Without its style the copy has no total row of its own.
  alone.removeAttribute("data-cs-table-style");
  const all = CS().tableModel.read(alone).trs;
  all.forEach((tr, row) => { if (row < start || row > end) tr.remove(); });
  const copies = all.slice(start, end + 1);
  const full = table.ownerDocument.createElement("tr");
  for (let i = 0; i < model.colCount; i += 1) {
    full.append(table.ownerDocument.createElement("th"));
  }
  copies[0].before(full);
  const { header, ...others } = options;
  const result = CS().tableSort.sort(alone,
    { ...others, ...(header ? { header: "auto" } : { headerRows: 1 }) });
  if (result.ok && result.moved > 0) {
    const rows = model.trs.slice(start, end + 1);
    const at = new Map(copies.map((tr, i) => [tr, rows[i]]));
    reorder(rows, CS().tableModel.read(alone).trs.slice(1).map((tr) => at.get(tr)));
  }
  return result;
}

// args: { by, header (boolean), numberFormat, language }. box: the selection. Sorts the table in
// place. Answers { ok: false, reason, key } with the table unchanged, or
// { ok: true, selection, report: { rows, moved, styled, columns } }; the selection is the first
// row that was sorted, null when there is none. auto in columns: the type was not chosen.
export function sortRows(table, args, box) {
  const model = CS().tableModel.read(table);
  const options = { by: args.by, header: args.header !== false || headerStays(table),
    numberFormat: args.numberFormat ?? "auto", language: languageOf(args.language) };
  const part = partOf(model, box);
  const styled = CS().table.style.read(table) !== null;
  let first = part?.top ?? 0;
  while (first <= (part?.bottom ?? model.rowCount - 1) && stays(model, first, options.header)) {
    first += 1;
  }
  const result = part ? sortPart(table, model, part, options)
    : CS().tableSort.sort(table, options);
  if (!result.ok) return { ok: false, reason: result.reason, key: result.key };
  const { rows, moved } = result;
  const columns = result.columns.map((c, i) => ({ ...c, auto: (args.by[i].type ?? "auto") === "auto" }));
  return {
    ok: true,
    selection: rows > 0 ? { top: first, left: 0, bottom: first, right: model.colCount - 1 } : null,
    report: { rows, moved, styled, columns },
  };
}

// ---- the look of a table style after a sort -----------------------------------

const placeOf = (c) => `${c.row} ${c.col}`;
const inkOf = (el) => CS().tableModel.getStyle(el, "color");
const sameInk = (a, b) => CS().cssText.normalizeColor(a) === CS().cssText.normalizeColor(b);
const weightOf = (el) => CS().tableModel.getStyle(el, "font-weight");

// The lines of a cell that are not of the style: [[side, border]]. A line that the style has
// somewhere belongs to the place, also when the cell stands in another place now.
function ownLines(el, ofStyle) {
  const { formatBorder, sidesOf } = CS().tableModel;
  return Object.entries(sidesOf(el))
    .filter(([, border]) => border && !ofStyle.has(formatBorder(border)));
}

// Draws lines of the writer in the cells on both their sides; of two on one place the wider wins.
function drawLines(table, lines) {
  const { tableModel: M, tableOps } = CS();
  const model = M.read(table);
  const cells = new Map(model.cells.map((c) => [c.el, c]));
  const kinds = new Map();
  for (const [el, side, border] of lines) {
    const c = cells.get(el);
    const box = { top: c.row, left: c.col, bottom: c.row + c.rowspan - 1, right: c.col + c.colspan - 1 };
    const text = M.formatBorder(border);
    if (!kinds.has(text)) kinds.set(text, { border, width: text === "none" ? 0 : border.width ?? 0, segments: [] });
    kinds.get(text).segments.push(...tableOps.segmentsOf(box, side));
  }
  for (const { border, segments } of [...kinds.values()].sort((a, b) => a.width - b.width)) {
    M.applyLines(model, segments, border);
  }
}

// The fill a cell shows: its own, else that of its row, row group or table.
function fillOf(model, c) {
  const tr = model.trs[c.row];
  return [c.el, tr, tr.parentNode, model.table].map(CS().tableOps.paintOf).find(Boolean) ?? null;
}

// What the writer gave the cells of a table with a table style, as a list of
// { el, fill, color, weight, lines }; an entry that is left out is the style's. The style laid out
// on a copy says what it gives to every place. The fill of a band in another place is that of a
// row which was put in or taken out since the style was laid out; so is a row that shows its band
// in no cell. A cell with the mark of a header row further down has its look from the style.
function ownLook(table, options) {
  const { table: { style: S }, tableModel: M, tableOps } = CS();
  const style = S.read(table);
  const copy = table.cloneNode(true);
  // Lines are the slow part of a style, and nothing here needs them.
  const parts = Object.fromEntries(Object.entries(style.parts)
    .map(([name, look]) => [name, { ...look, borders: {} }]));
  if (!S.apply(copy, { ...style, parts }, options).ok) return [];
  const model = M.read(table);
  const given = new Map(M.read(copy).cells.filter((c) => c.el).map((c) => [placeOf(c), c.el]));
  const bands = new Set(style.bandRows
    ? [style.parts.band1?.fill, style.parts.band2?.fill].filter(Boolean) : []);
  const ofStyle = new Set(Object.values(style.parts)
    .flatMap((part) => Object.values(part.borders ?? {}).map(M.formatBorder)));
  const left = (c) => c.row > 0 && c.el.getAttribute("data-cs-style") === "table-header";
  const cells = model.cells.filter((c) => c.el && given.has(placeOf(c)) && !left(c)).map((c) => {
    const plain = given.get(placeOf(c));
    return { row: c.row, el: c.el, fill: fillOf(model, c), color: inkOf(c.el),
      styleFill: tableOps.paintOf(plain), styleColor: inkOf(plain), plain };
  });
  const banded = new Set(cells.filter((c) => bands.has(c.styleFill) && c.fill === c.styleFill)
    .map((c) => c.row));
  return cells.map((c) => {
    const own = { el: c.el };
    if (c.fill !== c.styleFill && !bands.has(c.fill)
      && (c.fill !== null || !bands.has(c.styleFill) || banded.has(c.row))) own.fill = c.fill;
    if (!sameInk(c.color, c.styleColor)) own.color = c.color;
    if (weightOf(c.el) !== weightOf(c.plain)) own.weight = weightOf(c.el);
    const lines = ownLines(c.el, ofStyle);
    if (lines.length > 0) own.lines = lines;
    return own;
  }).filter((own) => Object.keys(own).length > 1);
}

// Lays the table style out again after a sort of `was`, a copy from before it. Only what the style
// gives to a place stays with the place; what the writer gave a cell stays on it. cells: the cells
// of `was` as they stand in the sorted table.
export function styleAgain(table, was, cells, options) {
  const { table: { style: S }, tableModel: M, tableOps } = CS();
  const now = new Map(M.read(was).cells.filter((c) => c.el).map((c, i) => [c.el, cells[i]]));
  const own = new Map(ownLook(was, options).map((look) => [now.get(look.el), look]));
  const before = M.read(table).cells.filter((c) => c.el).map((c) => ({
    place: placeOf(c), look: own.get(c.el),
    // The style takes text colours inside a cell away where it gives the cell one.
    inside: c.el.querySelector("[style], font") ? c.el.cloneNode(true) : null,
  }));
  const result = S.applyAgain(table, options);
  if (!result.ok) return result;
  const after = new Map(M.read(table).cells.map((c) => [placeOf(c), c.el]));
  const lines = [];
  for (const { place, look, inside } of before) {
    const el = after.get(place);
    if (inside && inside.innerHTML !== el.innerHTML) el.replaceChildren(...inside.childNodes);
    if (look?.fill !== undefined && tableOps.paintOf(el) !== look.fill) tableOps.paint(el, look.fill);
    if (look?.color !== undefined && !sameInk(inkOf(el), look.color)) {
      M.setStyle(el, { color: look.color });
    }
    if (look?.weight !== undefined && weightOf(el) !== look.weight) {
      M.setStyle(el, { "font-weight": look.weight });
    }
    for (const [side, border] of look?.lines ?? []) lines.push([el, side, border]);
  }
  if (lines.length > 0) drawLines(table, lines);
  return result;
}

// The text of a cell as one line.
function textOf(cell) {
  if (!cell) return "";
  const copy = cell.cloneNode(true);
  for (const el of copy.querySelectorAll("style, script")) el.remove();
  for (const el of copy.querySelectorAll("br, p, div, li, tr, td, th")) el.after(" ");
  const text = copy.textContent.replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
  const letters = Array.from(text);
  return letters.length > MOST_NAME ? `${letters.slice(0, MOST_NAME - 1).join("")}\u2026` : text;
}

// One name for every column: the text of its cell in the header row, else numbered(n). A text
// that two columns share gets the number as well.
export function columnNames(model, header, numbered) {
  const headed = header || model.trs[0].parentNode.localName === "thead" || isHeading(model.trs[0]);
  const texts = Array.from({ length: model.colCount },
    (_, col) => (headed ? textOf(model.grid[0][col].el) : ""));
  return texts.map((text, col) => {
    if (!text) return numbered(col + 1);
    return texts.indexOf(text) === texts.lastIndexOf(text) ? text
      : `${text} (${numbered(col + 1)})`;
  });
}

const DECIDED = Object.freeze({ option: "tableWinSortByOption", values: "tableWinSortByValues",
  language: "tableWinSortByLanguage" });

// What is said after a sort, as [text key, ...substitutions]; a substitution { key } is a text
// of its own. names: of the columns. How a column was read is said for numbers, and for text and
// dates when the type was automatic.
export function sentences(report, names) {
  const out = [report.moved > 0 ? ["tableWinSortDone", report.rows] : ["tableWinSortUnchanged"]];
  for (const { type, format, by, column, auto } of report.columns) {
    if (type !== "number") {
      if (auto) out.push([type === "date" ? "tableWinSortAsDate" : "tableWinSortAsText", names[column]]);
      continue;
    }
    out.push([format === "comma" ? "tableWinSortComma" : "tableWinSortPoint", names[column],
      { key: DECIDED[by] }]);
  }
  const unread = report.columns.reduce((n, c) => n + c.unread, 0);
  if (unread > 0) out.push(["tableSortUnread", unread]);
  return out;
}
