/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/table-model.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;

function tableOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body.querySelector("table");
}

// One string per row: the text of the cell that owns each slot, "_" empty, "?" missing.
const gridOf = (model) => model.grid.map((row) => row
  .map((c) => (c.el ? c.el.textContent.trim() || "_" : "?")).join(" "));
const read = (html) => M.read(tableOf(html));

const BOTH = "<table><tbody><tr><td rowspan=\"2\" colspan=\"2\">a</td><td>b</td></tr>"
  + "<tr><td>c</td></tr><tr><td>d</td><td>e</td><td>f</td></tr></tbody></table>";

test("row spans, column spans and both", () => {
  const model = read(BOTH);
  assert.deepEqual(gridOf(model), ["a a b", "a a c", "d e f"]);
  assert.equal(model.rowCount, 3);
  assert.equal(model.colCount, 3);
  assert.equal(M.cellAt(model, 1, 1), M.cellAt(model, 0, 0));
  assert.equal(M.cellAt(model, 3, 0), null);
  assert.equal(M.cellAt(model, 0, -1), null);
  assert.deepEqual(M.validate(model), []);
});

test("header, bodies and footer in the order they are shown", () => {
  const model = read("<table><tfoot><tr><td>f</td></tr></tfoot><tbody><tr><td>a</td></tr></tbody>"
    + "<thead><tr><th>h</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>");
  assert.deepEqual(gridOf(model), ["h", "a", "b", "f"]);
});

test("ragged rows are padded; read() changes nothing", () => {
  const table = tableOf("<table><tbody><tr><td>a</td><td>b</td><td>c</td></tr>"
    + "<tr><td>d</td></tr><tr></tr></tbody></table>");
  const before = table.outerHTML;
  const model = M.read(table);
  assert.deepEqual(gridOf(model), ["a b c", "d ? ?", "? ? ?"]);
  assert.equal(M.validate(model).length, 5);
  assert.equal(table.outerHTML, before);
});

test("spans that run past the table or into another span are cut", () => {
  const past = read("<table><thead><tr><th rowspan=\"9\">h</th><th>i</th></tr></thead>"
    + "<tbody><tr><td rowspan=\"7\">a</td><td>b</td></tr><tr><td>c</td></tr></tbody></table>");
  assert.deepEqual(gridOf(past), ["h i", "a b", "a c"]);
  const over = read("<table><tbody><tr><td>a</td><td rowspan=\"2\">b</td></tr>"
    + "<tr><td colspan=\"4\">c</td></tr></tbody></table>");
  assert.deepEqual(gridOf(over), ["a b", "c b"]);
});

test("a column span that alone reaches past all other rows is cut", () => {
  const rows = "<tr><td>a</td><td>b</td></tr></tbody></table>";
  const title = read(`<table><tbody><tr><td colspan="50">t</td></tr>${rows}`);
  assert.deepEqual(gridOf(title), ["t t", "a b"]);
  const declared = read(`<table><colgroup span="3"></colgroup><tbody><tr><td colspan="50">t</td>`
    + `</tr>${rows}`);
  assert.deepEqual(gridOf(declared), ["t t t", "a b ?"]);
  const alone = read("<table><tbody><tr><td colspan=\"3\">t</td></tr></tbody></table>");
  assert.deepEqual(gridOf(alone), ["t t t"]);
});

test("colspan=\"0\" is one column, rowspan=\"0\" the rest of the row group", () => {
  const model = read("<table><tbody><tr><td colspan=\"0\">a</td><td rowspan=\"0\">b</td></tr>"
    + "<tr><td>c</td></tr><tr><td>d</td></tr></tbody></table>");
  assert.deepEqual(gridOf(model), ["a b", "c b", "d b"]);
});

test("a nested table is content of its cell; caption and columns are not rows", () => {
  const table = tableOf("<table><caption>t</caption><colgroup><col><col></colgroup><tbody><tr>"
    + "<td id=\"o\"><table><tbody><tr><td id=\"i\">x</td></tr></tbody></table></td><td>y</td>"
    + "</tr></tbody></table>");
  const model = M.read(table);
  assert.equal(model.rowCount, 1);
  assert.equal(model.colCount, 2);
  assert.equal(M.colsOf(table).length, 2);
  const inner = table.querySelector("#i");
  assert.deepEqual(M.coords(model, inner), { row: 0, col: 0, rowspan: 1, colspan: 1 });
  assert.deepEqual(M.coords(model, inner.firstChild), M.coords(model, table.querySelector("#o")));
  assert.equal(M.coords(model, table.querySelector("caption")), null);
});

test("rect: only cells that fill their bounding box", () => {
  const model = read(BOTH);
  const [a, b, c] = [M.cellAt(model, 0, 0), M.cellAt(model, 0, 2), M.cellAt(model, 1, 2)];
  assert.deepEqual(M.rect(model, [a]), { top: 0, left: 0, bottom: 1, right: 1 });
  assert.deepEqual(M.rect(model, [a, b, c]), { top: 0, left: 0, bottom: 1, right: 2 });
  assert.deepEqual(M.rect(model, [a.el, b.el, c.el, c.el]), M.rect(model, [a, b, c]));
  assert.equal(M.rect(model, [a, b]), null);
  assert.equal(M.rect(model, [M.cellAt(model, 2, 0), M.cellAt(model, 2, 2)]), null);
  assert.equal(M.rect(model, []), null);
  assert.equal(M.rect(model, [window.document.createElement("td")]), null);
});

test("validate names a span that disagrees with its attribute", () => {
  const model = read("<table><tbody><tr><td rowspan=\"3\">a</td></tr></tbody></table>");
  assert.match(M.validate(model).join(), /rowspan attribute/);
});

test("column widths come from single cells, <col> and spanning cells", () => {
  const model = read("<table><colgroup><col><col><col width=\"30\"></colgroup><tbody>"
    + "<tr><td colspan=\"2\" style=\"width: 100px\">a</td><td>b</td></tr>"
    + "<tr><td width=\"70\">c</td><td>d</td><td>e</td></tr></tbody></table>");
  assert.deepEqual(M.columnWidths(model).map((w) => `${w.v}${w.u}`), ["70px", "30px", "30px"]);
  assert.deepEqual(M.parseSize("90.0pt"), { v: 120, u: "px" });
  assert.deepEqual(M.parseSize("25%"), { v: 25, u: "%" });
  assert.equal(M.parseSize("auto"), null);
});

test("border declarations are read side by side", () => {
  const sides = M.sidesOfText("border: 1px solid red; border-left: none; "
    + "border-top-color: #00ff00; border-width: 1pt 2pt");
  assert.deepEqual(sides.top, { width: 1, style: "solid", color: "#00ff00" });
  assert.deepEqual(sides.right, { width: 2, style: "solid", color: "#ff0000" });
  assert.equal(sides.left.style, "none");
  assert.equal(M.formatBorder(sides.bottom), "1pt solid #ff0000");
});

test("rect and coords of 5,000 cells do not search the table for every cell", () => {
  const row = `<tr>${"<td>a</td>".repeat(50)}</tr>`;
  const table = tableOf(`<table><tbody>${row.repeat(100)}</tbody></table>`);
  const model = M.read(table);
  const all = Array.from(table.querySelectorAll("td"));
  const start = performance.now();
  assert.deepEqual(M.rect(model, all), { top: 0, left: 0, bottom: 99, right: 49 });
  for (const td of all) M.coords(model, td);
  const ms = performance.now() - start;
  assert.ok(ms < 200, `${ms.toFixed(0)} ms`);
});
