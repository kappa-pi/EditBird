/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The controls of a new table: the grid picker, the typed numbers, the width, and the style or
// saved model it starts from. buildTable() of newtable.js makes the table.

import { msg } from "../shared/i18n.js";
import { button, field, group, h, list, row, show } from "./dom.js";
import { styleOptions } from "./controls.js";
import { MOST, PICKER, buildTable, parseCount, pickerMove } from "./newtable.js";
import { UNITS, parseLength } from "./values.js";

// api: { context() -> { lineWidthPx, font }, changed(built), insert() }
export function createNewPanel(api) {
  const chosen = { rows: 2, cols: 5 };
  let models = [];

  const count = (id, key, most, name) => field(id, key, (text) => {
    const n = parseCount(text, most);
    if (n !== null) {
      chosen[name] = n;
      paintPicker();
      show({ rows, cols }[name], String(n));
    }
    api.changed();
  }, { "class": "number", "inputmode": "numeric" });
  const rows = count("new-rows", "tableWinNewRows", MOST.rows, "rows");
  const cols = count("new-cols", "tableWinNewColumns", MOST.cols, "cols");

  // one row or one column is said as one
  const sizeOf = (r, c) => {
    if (r === 1) return c === 1 ? msg("tableWinSizeOneOne") : msg("tableWinSizeOneRow", c);
    return c === 1 ? msg("tableWinSizeOneColumn", r) : msg("tableWinSizeOf", r, c);
  };

  const cells = [];
  const picker = h("div", { "class": "picker", "role": "grid", "data-i18n-label": "tableWinPicker" });
  for (let r = 1; r <= PICKER.rows; r += 1) {
    const line = h("div", { "role": "row" });
    for (let c = 1; c <= PICKER.cols; c += 1) {
      const cell = h("button", { "type": "button", "role": "gridcell", "tabindex": "-1" });
      cell.addEventListener("click", () => choose(r, c));
      cell.addEventListener("dblclick", () => api.insert());
      cell.addEventListener("mouseover", () => mark(r, c));
      cell.addEventListener("focus", () => choose(r, c));
      cells.push({ cell, r, c });
      line.append(h("div", { "role": "presentation" }, cell));
    }
    picker.append(line);
  }
  picker.addEventListener("mouseleave", () => mark(chosen.rows, chosen.cols));
  picker.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      api.insert();
      return;
    }
    const next = pickerMove(chosen, event.key);
    if (!next) return;
    event.preventDefault();
    cells[(next.rows - 1) * PICKER.cols + next.cols - 1].cell.focus();
  });
  const size = h("p", { "class": "size", "aria-live": "polite" });

  function mark(toRow, toCol) {
    for (const { cell, r, c } of cells) {
      cell.setAttribute("aria-selected", String(r <= toRow && c <= toCol));
    }
    size.textContent = sizeOf(toRow, toCol);
  }

  function paint() {
    paintPicker();
    show(rows, String(chosen.rows));
    show(cols, String(chosen.cols));
  }

  // Without the fields: a number that was refused in one stays there when the other is typed.
  function paintPicker() {
    mark(chosen.rows, chosen.cols);
    const stop = (Math.min(chosen.rows, PICKER.rows) - 1) * PICKER.cols
      + Math.min(chosen.cols, PICKER.cols) - 1;
    cells.forEach(({ cell, r, c }, i) => {
      cell.tabIndex = i === stop ? 0 : -1;
      cell.title = sizeOf(r, c);
      cell.setAttribute("aria-label", cell.title);
    });
  }

  function choose(r, c) {
    chosen.rows = r;
    chosen.cols = c;
    paint();
    api.changed();
  }

  const kind = list("new-width", "tableWinNewWidth", [["line", "tableWinWidthLine"],
    ["fit", "tableWinWidthFit"], ["typed", "tableWinWidthTyped"]]);
  const unit = list("new-width-unit", "tableWinUnit", UNITS.map((u) => [u,
    { cm: "tableWinUnitCm", pt: "tableWinUnitPt", "%": "tableWinUnitPercent" }[u]]));
  const value = h("input", { "id": "new-width-value", "type": "text", "class": "number",
    "inputmode": "decimal", "maxlength": "20", "data-i18n-title": "tableWinWidthTyped" });
  const widthChanged = () => {
    value.disabled = kind.value !== "typed";
    unit.disabled = kind.value !== "typed";
    api.changed();
  };
  kind.addEventListener("change", widthChanged);
  unit.addEventListener("change", widthChanged);
  value.addEventListener("input", () => api.changed());
  value.disabled = true;
  unit.disabled = true;

  const start = list("new-start", "tableWinStartFrom", [["preset:grid", "tableWinPresetGrid"],
    ...styleOptions().filter(([v]) => v !== "preset:grid")]);
  start.addEventListener("change", () => api.changed());
  const own = h("optgroup", { "data-i18n-label": "tableWinModels" });
  start.append(own);

  function spec() {
    const at = start.value.indexOf(":");
    const from = start.value.slice(0, at);
    const name = start.value.slice(at + 1);
    let width = { kind: kind.value };
    if (kind.value === "typed") {
      const found = parseLength(value.value, unit.value);
      width = { kind: "typed", value: found?.value ?? 0, unit: found?.unit ?? unit.value };
    }
    return {
      rows: parseCount(rows.value, MOST.rows),
      cols: parseCount(cols.value, MOST.cols),
      width,
      start: from === "model"
        ? { kind: "model", model: models.find((m) => m.name === name)?.model }
        : { kind: from, name },
    };
  }

  const element = h("div", { "class": "controls new" },
    group("tableWinNewTable", picker, size,
      h("div", { "class": "row" },
        h("label", { "for": "new-rows", "data-i18n": "tableWinNewRows" }), rows,
        h("label", { "for": "new-cols", "data-i18n": "tableWinNewColumns" }), cols)),
    h("div", { "class": "row" },
      h("label", { "for": "new-width", "data-i18n": "tableWinNewWidth" }), kind, value, unit),
    h("div", { "class": "row" },
      h("label", { "for": "new-start", "data-i18n": "tableWinStartFrom" }), start),
    row("tableWinNewTable", [button("tableWinReset", () => {
      kind.value = "line";
      start.value = "preset:grid";
      choose(2, 5);
      widthChanged();
    })]));

  return {
    element,
    paint,
    focus: () => picker.querySelector('button[tabindex="0"]')?.focus(),
    // something was set up: it would be lost if the window went to another table
    touched: () => rows.value !== "2" || cols.value !== "5" || chosen.rows !== 2 || chosen.cols !== 5
      || kind.value !== "line" || start.value !== "preset:grid",
    // { ok, html, table } or { ok: false, reason }
    build: () => buildTable(window, spec(), api.context()),
    setModels(found) {
      const chosenNow = start.value;
      models = found.filter((m) => !m.fault);
      own.label = msg("tableWinModels");
      own.replaceChildren(...models.map((m) => h("option", { "value": `model:${m.name}` }, m.name)));
      own.hidden = models.length === 0;
      start.value = chosenNow;
      if (start.value === chosenNow) return;
      start.value = "preset:grid";
      api.changed();
    },
  };
}
