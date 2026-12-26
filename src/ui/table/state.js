/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the controls of the table window show for a selection. Pure: it reads the copy through
// CS.tableModel and changes nothing. "mixed" is a value that differs within the selection;
// null is a value that nothing says.

import { chosenIn, rectOf } from "./selection.js";

const M = () => globalThis.CS.tableModel;
const colorOf = (value) => globalThis.CS.cssText.normalizeColor(value);

// The one value of all entries, or "mixed".
const common = (values) => (values.every((v) => v === values[0]) ? values[0] ?? null : "mixed");

const toggle = (flags) => (flags.every(Boolean) ? true : flags.some(Boolean) ? "mixed" : false);

const ownFill = (el) => colorOf(M().getStyle(el, "background-color") ?? M().getStyle(el, "background")
  ?? el.getAttribute("bgcolor"));

// The fill of a cell: its own, else that of its row, row group or table.
function fillOf(model, c) {
  const tr = model.trs[c.row];
  for (const el of [c.el, tr, tr.parentNode, model.table]) {
    const fill = ownFill(el);
    if (fill) return fill;
  }
  return "none";
}

// Which cells of a table (in the order of model.cells) are not seen in the message, because of
// their own style or that of their row, row group or column.
export function hiddenCells(model) {
  const hides = (el, column = false) => {
    const last = (name) => {
      const own = globalThis.CS.cssText.parseDecls(M().styleOf(el)).filter((d) => d.name === name);
      return (own.filter((d) => d.important).at(-1) ?? own.at(-1))?.value.toLowerCase() ?? null;
    };
    const display = last("display");
    if (!column && (display === null ? el.hasAttribute("hidden") : display === "none")) return true;
    return (column ? ["collapse"] : ["hidden", "collapse"]).includes(last("visibility"));
  };
  const rows = model.trs.map((tr) => hides(tr)
    || (tr.parentNode !== model.table && hides(tr.parentNode)));
  const cols = M().colsOf(model.table).map((el) => hides(el, true));
  return model.cells.map((c) => {
    const { row, col } = c;
    return Boolean(c.el) && (rows[row] || hides(c.el)
      || Array.from({ length: c.colspan }, (_, i) => cols[col + i]).every(Boolean));
  });
}

// The alignment of a cell: its own, else that of the paragraphs in it when they agree.
function alignOf(el) {
  const own = M().getStyle(el, "text-align") ?? el.getAttribute("align");
  if (own) return own.toLowerCase();
  const inner = Array.from(el.children, (child) => M().getStyle(child, "text-align")
    ?? child.getAttribute("align"));
  return inner.length > 0 && inner.every((v) => v && v === inner[0]) ? inner[0].toLowerCase() : "";
}

const valignOf = (el) => (M().getStyle(el, "vertical-align") ?? el.getAttribute("valign")
  ?? el.parentNode?.getAttribute?.("valign") ?? "").toLowerCase();

// The padding of a cell in pt when the four sides agree.
function paddingOf(el) {
  const { toPt, splitValue } = globalThis.CS.cssText;
  const short = splitValue(M().getStyle(el, "padding") ?? "");
  const sides = ["top", "right", "bottom", "left"].map((side, i) => {
    const value = M().getStyle(el, `padding-${side}`) ?? short[i] ?? short[i - 2] ?? short[0];
    return value === undefined ? null : toPt(value);
  });
  const found = common(sides);
  return found === "mixed" ? "mixed" : found === null ? null : Math.round(found * 100) / 100;
}

// The lines <table> gives its cells, as the engine reads them (docs/tables.md): `inner` for every
// side of a cell that says nothing, `frame` for the sides on the edge.
function tableLines(table) {
  const attribute = table.getAttribute("border");
  const given = attribute === null ? 0 : parseInt(attribute, 10);
  const px = Number.isNaN(given) ? 1 : given;
  const color = colorOf(table.getAttribute("bordercolor")) || "#808080";
  const old = (width) => (px > 0 ? { width, style: "solid", color } : null);
  const css = M().sidesOf(table);
  return {
    inner: old(0.75),
    frame: Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [side,
      css[side] ?? old(Math.min(px * 0.75, 6))])),
  };
}

// The line on one segment as the cells on its two sides say it; the stronger one wins.
function lineOn(model, [axis, line, i], given) {
  const [first, second] = axis === "h"
    ? [model.grid[line - 1]?.[i], model.grid[line]?.[i]]
    : [model.grid[i][line - 1], model.grid[i][line]];
  if (first === second) return undefined;
  const sides = [[first, axis === "h" ? "bottom" : "right"], [second, axis === "h" ? "top" : "left"]]
    .filter(([cell]) => cell?.el).map(([cell, side]) => M().sidesOf(cell.el)[side] ?? given.inner);
  if (line === 0) sides.push(given.frame[axis === "h" ? "top" : "left"]);
  if (line === (axis === "h" ? model.rowCount : model.colCount)) {
    sides.push(given.frame[axis === "h" ? "bottom" : "right"]);
  }
  return sides.reduce((a, b) => (M().strength(b) > M().strength(a) ? b : a), null);
}

export const SIDE_NAMES = Object.freeze(["top", "bottom", "left", "right", "insideH", "insideV"]);
export const SIDE_GROUPS = Object.freeze({
  top: ["top"], bottom: ["bottom"], left: ["left"], right: ["right"],
  insideH: ["insideH"], insideV: ["insideV"],
  all: [...SIDE_NAMES], outside: ["top", "bottom", "left", "right"],
});

const visible = (border) => Boolean(border) && M().formatBorder(border) !== "none";

// { sides: { top: true | false | "mixed" | null, ... }, width, color, style }: null for a side
// that has no line to say anything about, as the inner lines of one cell. width, color and
// style are those of the lines that show.
function borders(model, box) {
  const lines = {};
  const given = tableLines(model.table);
  for (const name of SIDE_NAMES) {
    lines[name] = globalThis.CS.tableOps.segmentsOf(box, name)
      .map((segment) => lineOn(model, segment, given)).filter((v) => v !== undefined);
  }
  const sides = {};
  for (const [name, group] of Object.entries(SIDE_GROUPS)) {
    const found = group.flatMap((side) => lines[side]);
    sides[name] = found.length === 0 ? null : toggle(found.map(visible));
  }
  const shown = Object.values(lines).flat().filter(visible);
  const value = (key) => (shown.length === 0 ? null : common(shown.map((b) => b[key])));
  return { sides, width: value("width"), color: value("color"), style: value("style") };
}

function columnWidth(model, box) {
  const found = M().columnWidths(model).slice(box.left, box.right + 1)
    .map((w) => (w ? `${w.v}${w.u}` : null));
  const one = common(found);
  if (one === null || one === "mixed") return one;
  return M().parseSize(one);
}

function rowHeight(model, box) {
  const found = [];
  for (let r = box.top; r <= box.bottom; r += 1) {
    const size = model.cells.filter((c) => c.row === r && c.rowspan === 1 && c.el)
      .map((c) => M().sizeOf(c.el, "height")).find((s) => s);
    found.push(size && size.u === "px" ? size.v : null);
  }
  return common(found);
}

function position(table) {
  const short = globalThis.CS.cssText.splitValue(M().getStyle(table, "margin") ?? "");
  const side = (name, i) => M().getStyle(table, name) ?? short[i] ?? short[1] ?? short[0];
  const left = side("margin-left", 3) === "auto";
  const right = side("margin-right", 1) === "auto";
  if (table.getAttribute("align")?.toLowerCase() === "center" || (left && right)) return "center";
  return left ? "right" : "left";
}

export function describe(table, sel) {
  const model = M().read(table);
  const box = rectOf(model, sel);
  const chosen = chosenIn(model, sel).filter((c) => c.el);
  const inRows = model.cells.filter((c) => c.el && c.row >= box.top && c.row <= box.bottom);
  const each = (read) => common(chosen.map((c) => read(c.el)));
  const style = globalThis.CS.table.style.read(table);
  const single = chosen.length === 1 ? chosen[0] : null;
  return {
    box,
    cells: chosen.length,
    rows: box.bottom - box.top + 1,
    cols: box.right - box.left + 1,
    rowCount: model.rowCount,
    colCount: model.colCount,
    canMerge: chosen.length > 1,
    canSplit: chosen.length === 1,
    merged: Boolean(single) && (single.rowspan > 1 || single.colspan > 1),
    headerRow: toggle(inRows.map((c) => c.el.localName === "th")),
    headerCell: toggle(chosen.map((c) => c.el.localName === "th")),
    shading: common(chosen.map((c) => fillOf(model, c))),
    align: each(alignOf),
    valign: each(valignOf),
    padding: common(chosen.map((c) => paddingOf(c.el))),
    borders: borders(model, box),
    columnWidth: columnWidth(model, box),
    tableWidth: M().sizeOf(table, "width"),
    rowHeight: rowHeight(model, box),
    position: position(table),
    style: style
      ? { name: style.name ?? null, header: style.header, total: style.total,
        bandRows: style.bandRows > 0, firstColumn: style.firstColumn }
      : null,
  };
}
