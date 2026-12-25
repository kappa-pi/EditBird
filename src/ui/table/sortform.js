/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The sort form of the table window: up to three keys, the number format and the header choice.
// It asks and answers; the sort itself is in sorting.js.

import { localize, msg } from "../shared/i18n.js";
import { button, group, h, list } from "./dom.js";
import { columnNames, headerStays } from "./sorting.js";

const KEYS = 3;
const TYPES = [["auto", "tableWinSortTypeAuto"], ["text", "tableWinSortTypeText"],
  ["number", "tableWinSortTypeNumber"], ["date", "tableWinSortTypeDate"]];
const DIRECTIONS = [["asc", "tableWinSortAscending"], ["desc", "tableWinSortDescending"]];
const FORMATS = [["auto", "tableWinSortTypeAuto"], ["comma", null, "1.234,56"],
  ["point", null, "1,234.56"]];

// shell: the page behind the form. model: CS.tableModel.read() of the table. column: the one the
// first key starts with. part: only selected rows are sorted. last: the choice the form starts with,
// one that was answered before for a table of these columns. why: why that was refused. Answers
// { by, header, numberFormat, names }, or null for Cancel.
export function askSort(shell, { model, column, part, last, why }) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const answer = (value) => {
      box.remove();
      shell.inert = false;
      before?.focus?.();
      resolve(value);
    };
    const columns = Array.from({ length: model.colCount }, (_, c) => [String(c), null, ""]);
    const keys = Array.from({ length: KEYS }, (_, i) => ({
      column: list(`sort-column-${i + 1}`, "tableWinSortColumn",
        [...(i ? [["", "tableWinSortNone"]] : []), ...columns]),
      type: list(`sort-type-${i + 1}`, "tableWinSortType", TYPES),
      direction: list(`sort-direction-${i + 1}`, "tableWinSortOrder", DIRECTIONS),
    }));
    const format = list("sort-format", "tableWinSortFormat", FORMATS);
    const header = h("input", { id: "sort-header", "type": "checkbox", "checked": "",
      "disabled": headerStays(model.table) ? "" : null });
    let names = [];
    const name = () => {
      names = columnNames(model, header.checked, (n) => msg("tableWinColumnNumber", n));
      for (const key of keys) {
        for (const option of key.column.options) {
          if (option.value) option.textContent = names[Number(option.value)];
        }
      }
    };
    header.addEventListener("change", name);
    const submit = () => {
      const by = keys.filter((key) => key.column.value !== "").map((key) => ({
        column: Number(key.column.value), type: key.type.value, direction: key.direction.value,
      }));
      answer({ by, header: header.checked, numberFormat: format.value, names });
    };

    const panel = h("div", { "class": "dialog sort", "role": "dialog", "aria-modal": "true",
      "aria-labelledby": "sort-title" },
    h("h2", { "id": "sort-title", "data-i18n": "tableWinSortTitle" }),
    why ? h("p", { "class": "note", "id": "sort-why", "role": "alert" }, why) : null,
    ...keys.map((key, i) => group(i ? "tableWinSortThenBy" : "tableWinSortBy",
      h("div", { "class": "row" }, key.column, key.type, key.direction))),
    h("div", { "class": "row" },
      h("label", { "for": "sort-format", "data-i18n": "tableWinSortFormat" }), format),
    h("div", { "class": "row" }, header,
      h("label", { "for": "sort-header", "data-i18n": "tableSortHeader" })),
    part ? h("p", { "class": "hint", "data-i18n": "tableWinSortPart" }) : null,
    h("div", { "class": "row foot" },
      button("tableWinOk", submit, { "id": "sort-ok", "class": "main" }),
      button("tableWinCancel", () => answer(null), { "id": "sort-cancel" })));
    const box = h("div", { "class": "veil" }, panel);
    box.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        answer(null);
      } else if (event.key === "Enter" && event.target.localName !== "button") {
        event.preventDefault();
        submit();
      } else if (event.key === "Tab") {
        event.preventDefault();
        const stops = Array.from(box.querySelectorAll("select, input, button"))
          .filter((control) => !control.disabled);
        const at = stops.indexOf(event.target);
        stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
      }
    });
    shell.inert = true;
    document.body.append(box);
    localize(box);
    if (last) {
      if (!header.disabled) header.checked = last.header;
      format.value = last.numberFormat;
    }
    name();
    keys[0].column.value = String(column);
    keys.forEach((key, i) => {
      const before = last?.by[i];
      if (!before) return;
      key.column.value = String(before.column);
      key.type.value = before.type;
      key.direction.value = before.direction;
    });
    keys[0].column.focus();
  });
}
