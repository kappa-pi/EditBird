/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The cell selection of the table window, as in a word processor. Pure: it works on the grid of
// CS.tableModel.read() (engine/table-model.js) and changes nothing.
// A selection is { anchor, focus }, each a grid slot { row, col }. What is selected is the
// smallest rectangle of whole cells that holds both, see rectOf().

const clamp = (n, most) => Math.max(0, Math.min(most, Number.isInteger(n) ? n : 0));
const slotIn = (model, slot) => ({
  row: clamp(slot?.row, model.rowCount - 1), col: clamp(slot?.col, model.colCount - 1),
});

export const at = (row, col) => ({ anchor: { row, col }, focus: { row, col } });
export const ofBox = (box) => ({
  anchor: { row: box.top, col: box.left }, focus: { row: box.bottom, col: box.right },
});

// The selection inside the grid as it is now.
export const keep = (model, sel) => ({
  anchor: slotIn(model, sel?.anchor), focus: slotIn(model, sel?.focus ?? sel?.anchor),
  // cells chosen apart in the message; a selection made in the window has none
  ...(sel?.cells?.length ? { cells: sel.cells.map((slot) => slotIn(model, slot)) } : {}),
});

// The cells of a selection: those chosen apart, else those of its rectangle.
export const chosenIn = (model, sel) => (sel?.cells
  ? [...new Set(keep(model, sel).cells.map(({ row, col }) => model.grid[row][col]).filter(Boolean))]
  : cellsIn(model, rectOf(model, sel)));

export function rectOf(model, sel) {
  const { anchor, focus } = keep(model, sel);
  return globalThis.CS.tableModel.expand(model, {
    top: Math.min(anchor.row, focus.row), left: Math.min(anchor.col, focus.col),
    bottom: Math.max(anchor.row, focus.row), right: Math.max(anchor.col, focus.col),
  });
}

export const sameBox = (a, b) => a.top === b.top && a.left === b.left && a.bottom === b.bottom
  && a.right === b.right;

export const covers = (box, cell) => cell.row <= box.bottom && cell.row + cell.rowspan > box.top
  && cell.col <= box.right && cell.col + cell.colspan > box.left;

export const cellsIn = (model, box) => model.cells.filter((c) => covers(box, c));

export const whole = (model) => ({
  anchor: { row: 0, col: 0 }, focus: { row: model.rowCount - 1, col: model.colCount - 1 },
});

export const isWhole = (model, box) => box.top === 0 && box.left === 0
  && box.bottom === model.rowCount - 1 && box.right === model.colCount - 1;

// A click on a slot; with extend (Shift, or dragging) the anchor stays.
export const click = (model, sel, slot, extend = false) => keep(model,
  extend && sel ? { anchor: sel.anchor, focus: slot } : { anchor: slot, focus: slot });

// A click on the head of a row or column: all of it, or from the anchor's row or column on.
export function head(model, sel, axis, index, extend = false) {
  const from = extend && sel ? sel.anchor[axis] : index;
  return keep(model, axis === "row"
    ? { anchor: { row: from, col: 0 }, focus: { row: index, col: model.colCount - 1 } }
    : { anchor: { row: 0, col: from }, focus: { row: model.rowCount - 1, col: index } });
}

// The slot beyond the cell that covers `slot`, in the direction of an arrow key; null at the edge.
function beyond(model, slot, key) {
  const cell = model.grid[slot.row][slot.col];
  const next = {
    ArrowRight: { row: slot.row, col: cell.col + cell.colspan },
    ArrowLeft: { row: slot.row, col: cell.col - 1 },
    ArrowDown: { row: cell.row + cell.rowspan, col: slot.col },
    ArrowUp: { row: cell.row - 1, col: slot.col },
  }[key];
  const inside = next && next.row >= 0 && next.col >= 0 && next.row < model.rowCount
    && next.col < model.colCount;
  return inside ? next : null;
}

// Arrow keys, Home and End (with Ctrl: the first and last cell). Returns null for another key.
export function move(model, sel, key, { extend = false, ctrl = false } = {}) {
  const from = keep(model, sel);
  if (key === "Home" || key === "End") {
    const home = key === "Home";
    const row = ctrl ? (home ? 0 : model.rowCount - 1) : from.focus.row;
    const col = home ? 0 : model.colCount - 1;
    return click(model, from, { row, col }, extend);
  }
  if (!/^Arrow(Left|Right|Up|Down)$/.test(key)) return null;
  let slot = beyond(model, from.focus, key);
  if (!extend) return slot ? click(model, from, slot) : at(from.focus.row, from.focus.col);
  const before = rectOf(model, from);
  let to = from;
  // Past a merged cell the rectangle may not change at once: go on until it does.
  while (slot) {
    to = { anchor: from.anchor, focus: slot };
    if (!sameBox(rectOf(model, to), before)) break;
    slot = beyond(model, slot, key);
  }
  return to;
}

// The next cell in reading order, or the one before; null past the last or first.
export function tab(model, sel, back = false) {
  const { focus } = keep(model, sel);
  const here = model.cells.indexOf(model.grid[focus.row][focus.col]);
  const next = model.cells[here + (back ? -1 : 1)];
  return next ? at(next.row, next.col) : null;
}
