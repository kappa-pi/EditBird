/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The table on the page: the cleaned copy, the heads of its rows and columns drawn outside it,
// and the selection with pointer and keyboard. What is selected is decided in selection.js.

import { msg } from "../shared/i18n.js";
import { displayTable } from "./display.js";
import { h, letterOf, row } from "./dom.js";
import * as select from "./selection.js";

const columnName = (index) => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
};

// The places of the lines between rows or columns, from the cells that start or end on them;
// a line no cell touches lies between its neighbours.
function lines(model, rects, origin, horizontal) {
  const count = horizontal ? model.colCount : model.rowCount;
  const found = new Array(count + 1).fill(null);
  model.cells.forEach((cell, i) => {
    const rect = rects[i];
    if (!rect) return;
    const start = horizontal ? cell.col : cell.row;
    const span = horizontal ? cell.colspan : cell.rowspan;
    found[start] ??= (horizontal ? rect.left : rect.top) - origin;
    found[start + span] ??= (horizontal ? rect.right : rect.bottom) - origin;
  });
  found[0] ??= 0;
  found[count] ??= found[0];
  for (let i = 1; i < count; i += 1) {
    if (found[i] !== null) continue;
    let next = i + 1;
    while (found[next] === null) next += 1;
    found[i] = found[i - 1] + (found[next] - found[i - 1]) / (next - i + 1);
  }
  return found;
}

// onChange(sel): the writer selected something.
export function createPreview({ onChange }) {
  let model = null; // of the copy
  let shown = null; // the grid of the rendered table: same cells, same order
  let sel = null;
  let dragging = null; // "cell" | "row" | "col"

  const paper = h("div", { "class": "paper" });
  const colHeads = row("tableWinColumnHeads", [], { cls: "heads columns" });
  const rowHeads = row("tableWinRowHeads", [], { cls: "heads rows", keys: ["ArrowDown", "ArrowUp"] });
  const corner = h("button", { "type": "button", "class": "corner",
    "data-i18n-title": "tableWinSelectAll", "onclick": () => take(select.whole(model)) }, "\u25e2");
  const sheet = h("div", { "class": "sheet" }, corner, colHeads, rowHeads, paper);
  const root = h("div", { "class": "preview", "role": "region", "data-i18n-label": "tableWinGrid" }, sheet);
  document.addEventListener("mouseup", () => { dragging = null; });

  function take(next, { focus = false } = {}) {
    sel = next;
    paint();
    if (focus) focusCell();
    onChange(sel);
  }

  const cellElement = () => {
    if (!model || !shown) return null;
    const at = model.grid[sel.focus.row][sel.focus.col];
    return shown.cells[model.cells.indexOf(at)]?.el ?? null;
  };

  function focusCell() {
    cellElement()?.focus();
  }

  function paint() {
    if (!model || !shown) return;
    const box = select.rectOf(model, sel);
    const focused = cellElement();
    // cells chosen apart: these alone are marked, and no row or column as a whole
    const apart = sel.cells ? new Set(select.chosenIn(model, sel)) : null;
    shown.cells.forEach((cell, i) => {
      if (!cell.el) return;
      const on = apart ? apart.has(model.cells[i]) : select.covers(box, model.cells[i]);
      cell.el.classList.toggle("tw-selected", on);
      cell.el.setAttribute("aria-selected", String(on));
      cell.el.tabIndex = cell.el === focused ? 0 : -1;
    });
    for (const [bar, from, to] of [[colHeads, box.left, box.right], [rowHeads, box.top, box.bottom]]) {
      Array.from(bar.children).forEach((b, i) => {
        b.setAttribute("aria-pressed", String(!apart && i >= from && i <= to));
      });
    }
  }

  function headButton(axis, index) {
    const extendTo = (extend) => take(select.head(model, sel, axis, index, extend));
    const key = axis === "row" ? "tableWinRowNumber" : "tableWinColumnNumber";
    const element = h("button", { "type": "button", "title": msg(key, index + 1),
      "aria-label": msg(key, index + 1), "tabindex": "-1" },
    axis === "row" ? String(index + 1) : columnName(index));
    element.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      dragging = axis;
      extendTo(event.shiftKey);
    });
    element.addEventListener("mouseover", () => { if (dragging === axis) extendTo(true); });
    // The keyboard; a click of the mouse has done its work on mousedown.
    element.addEventListener("click", (event) => { if (event.detail === 0) extendTo(event.shiftKey); });
    return element;
  }

  function place() {
    if (!model || !shown) return;
    const rects = shown.cells.map((c) => c.el?.getBoundingClientRect());
    const origin = paper.getBoundingClientRect();
    const x = lines(model, rects, origin.left, true);
    const y = lines(model, rects, origin.top, false);
    Array.from(colHeads.children).forEach((b, i) => {
      b.style.left = `${x[i]}px`;
      b.style.width = `${Math.max(0, x[i + 1] - x[i])}px`;
    });
    Array.from(rowHeads.children).forEach((b, i) => {
      b.style.top = `${y[i]}px`;
      b.style.height = `${Math.max(0, y[i + 1] - y[i])}px`;
    });
  }

  // table: of the copy, or null. With interactive false it is only looked at.
  function render(table, { selection = null, lineWidthPx = 600, interactive = true } = {}) {
    const hadFocus = paper.contains(document.activeElement);
    const picture = table ? displayTable(window, table) : null;
    paper.replaceChildren(...(picture ? [picture] : []));
    paper.style.width = `${lineWidthPx}px`;
    const usable = Boolean(picture) && interactive;
    model = usable ? globalThis.CS.tableModel.read(table) : null;
    shown = usable ? globalThis.CS.tableModel.read(picture) : null;
    sheet.classList.toggle("plain", !usable);
    for (const element of [corner, colHeads, rowHeads]) element.hidden = !usable;
    colHeads.replaceChildren();
    rowHeads.replaceChildren();
    if (!usable) return;
    sel = select.keep(model, selection);
    picture.setAttribute("role", "grid");
    picture.setAttribute("aria-multiselectable", "true");
    picture.setAttribute("data-i18n-label", "tableWinGrid");
    picture.setAttribute("aria-label", msg("tableWinGrid"));
    shown.cells.forEach((cell, i) => {
      if (!cell.el) return;
      const { row: r, col: c } = model.cells[i];
      cell.el.setAttribute("role", "gridcell");
      cell.el.addEventListener("mousedown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        dragging = "cell";
        take(select.click(model, sel, { row: r, col: c }, event.shiftKey), { focus: true });
      });
      cell.el.addEventListener("mouseover", () => {
        if (dragging === "cell") take(select.click(model, sel, { row: r, col: c }, true));
      });
    });
    for (let i = 0; i < model.colCount; i += 1) colHeads.append(headButton("col", i));
    for (let i = 0; i < model.rowCount; i += 1) rowHeads.append(headButton("row", i));
    colHeads.firstElementChild.tabIndex = 0;
    rowHeads.firstElementChild.tabIndex = 0;
    paint();
    place();
    if (hadFocus) focusCell();
  }

  paper.addEventListener("click", (event) => event.preventDefault());
  paper.addEventListener("keydown", (event) => {
    if (!model) return;
    if (event.key === "Tab") {
      const next = select.tab(model, sel, event.shiftKey);
      if (!next) {
        // Past the last cell the keyboard leaves the table.
        return;
      }
      event.preventDefault();
      take(next, { focus: true });
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && letterOf(event) === "a") {
      event.preventDefault();
      take(select.whole(model), { focus: true });
    } else {
      const next = select.move(model, sel, event.key,
        { extend: event.shiftKey, ctrl: event.ctrlKey || event.metaKey });
      if (!next) return;
      event.preventDefault();
      take(next, { focus: true });
    }
  });
  window.addEventListener("resize", place);
  // larger text makes the cells larger, and the window keeps its size
  new ResizeObserver(place).observe(paper);

  return {
    element: root,
    paper,
    render,
    focusCell,
    // The height of each row from first to last as it is on the screen, in px.
    heights(first, last) {
      if (!shown) return [];
      const rects = shown.cells.map((c) => c.el?.getBoundingClientRect());
      const y = lines(model, rects, 0, false);
      return Array.from({ length: last - first + 1 },
        (_, i) => Math.round(y[first + i + 1] - y[first + i]));
    },
  };
}
