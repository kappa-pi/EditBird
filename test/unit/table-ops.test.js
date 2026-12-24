/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;
const T = CS.table;

function tableOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body.querySelector("table");
}

// The text of the cell that owns each slot; "_" is an empty cell.
function gridOf(table) {
  const model = M.read(table);
  assert.deepEqual(M.validate(model), []);
  assert.doesNotMatch(table.outerHTML, /<t[dh][^>]*><\/t[dh]>/);
  return model.grid.map((row) => row.map((c) => c.el.textContent.trim() || "_").join(" "));
}

const sel = (top, left, bottom = top, right = left) => ({ top, left, bottom, right });
const tr = (...cells) => `<tr>${cells.join("")}</tr>`;
const td = (text, attrs = "") => `<td${attrs ? ` ${attrs}` : ""}>${text}</td>`;
const body = (...rows) => `<table><tbody>${rows.join("")}</tbody></table>`;

const PLAIN = body(tr(td("a"), td("b")), tr(td("c"), td("d")));
// a b c / d e f / d g h
const ROWSPAN = body(tr(td("a"), td("b"), td("c")),
  tr(td("d", "rowspan=\"2\""), td("e"), td("f")), tr(td("g"), td("h")));
// a a c / d e f
const COLSPAN = body(tr(td("a", "colspan=\"2\""), td("c")), tr(td("d"), td("e"), td("f")));
// a a b / a a c / d e f
const BOTH = body(tr(td("a", "rowspan=\"2\" colspan=\"2\""), td("b")), tr(td("c")),
  tr(td("d"), td("e"), td("f")));
const NESTED = body(tr(td("a"), td(body(tr(td("x"), td("y"))))), tr(td("c"), td("d")));
const RAGGED = body(tr(td("a"), td("b"), td("c")), tr(td("d")), tr(td("e"), td("f")));
const HEAD = `<table><thead>${tr("<th>h</th>", "<th>i</th>", "<th>j</th>")}</thead><tbody>`
  + `${tr(td("a", "rowspan=\"2\""), td("b"), td("c"))}${tr(td("d"), td("e"))}</tbody></table>`;

// name, table, operation, arguments, expected grid, expected caret
const CASES = [
  ["insert row below a plain row", PLAIN, "insertRow", [sel(0, 0), "below"],
    ["a b", "_ _", "c d"], [1, 0]],
  ["insert row above the first", PLAIN, "insertRow", [sel(0, 1), "above"],
    ["_ _", "a b", "c d"], [0, 1]],
  ["insert row inside a row span: it grows", ROWSPAN, "insertRow", [sel(1, 1), "below"],
    ["a b c", "d e f", "d _ _", "d g h"], [2, 1]],
  ["insert row at the edge of a row span: it does not", ROWSPAN, "insertRow",
    [sel(1, 0, 2, 0), "below"], ["a b c", "d e f", "d g h", "_ _ _"], [3, 0]],
  ["insert row copies a column span", COLSPAN, "insertRow", [sel(0, 0), "above"],
    ["_ _ _", "a a c", "d e f"], [0, 0]],
  ["insert row below with both spans", BOTH, "insertRow", [sel(0, 2), "below"],
    ["a a b", "a a _", "a a c", "d e f"], [1, 2]],
  ["insert row in the header stays in the header", HEAD, "insertRow", [sel(0, 0), "below"],
    ["h i j", "_ _ _", "a b c", "a d e"], [1, 0]],
  ["insert row into a ragged table", RAGGED, "insertRow", [sel(1, 0), "below"],
    ["a b c", "d _ _", "_ _ _", "e f _"], [2, 0]],
  ["insert column left", PLAIN, "insertColumn", [sel(0, 0), "left"],
    ["_ a b", "_ c d"], [0, 0]],
  ["insert column right", PLAIN, "insertColumn", [sel(0, 1), "right"],
    ["a b _", "c d _"], [0, 2]],
  ["insert column inside a column span: it grows", COLSPAN, "insertColumn",
    [sel(1, 0), "right"], ["a a a c", "d _ e f"], [1, 1]],
  ["insert column copies a row span", ROWSPAN, "insertColumn", [sel(1, 0, 2, 0), "left"],
    ["_ a b c", "_ d e f", "_ d g h"], [1, 0]],
  ["insert column right with both spans", BOTH, "insertColumn", [sel(0, 0, 1, 1), "right"],
    ["a a _ b", "a a _ c", "d e _ f"], [0, 2]],
  ["delete row", PLAIN, "deleteRows", [sel(0, 0)], ["c d"], [0, 0]],
  ["delete the first row of a row span: it moves down with its content", ROWSPAN, "deleteRows",
    [sel(1, 1)], ["a b c", "d g h"], [1, 1]],
  ["delete a later row of a row span: it shrinks", ROWSPAN, "deleteRows", [sel(2, 1)],
    ["a b c", "d e f"], [1, 1]],
  ["delete rows with both spans", BOTH, "deleteRows", [sel(0, 0)], ["a a c", "d e f"], [0, 0]],
  ["delete a whole span", BOTH, "deleteRows", [sel(0, 0, 1, 2)], ["d e f"], [0, 0]],
  ["delete a header row removes the header", HEAD, "deleteRows", [sel(0, 0)],
    ["a b c", "a d e"], [0, 0]],
  ["delete column", PLAIN, "deleteColumns", [sel(0, 0)], ["b", "d"], [0, 0]],
  ["delete the first column of a span: it shrinks and keeps its content", COLSPAN,
    "deleteColumns", [sel(1, 0)], ["a c", "e f"], [1, 0]],
  ["delete columns with both spans", BOTH, "deleteColumns", [sel(0, 1, 0, 2)], ["a", "d"],
    [0, 0]],
  ["merge a row", PLAIN, "merge", [sel(0, 0, 0, 1)], ["ab ab", "c d"], [0, 0]],
  ["merge a column", PLAIN, "merge", [sel(0, 1, 1, 1)], ["a bd", "c bd"], [0, 1]],
  ["merge over a row span", ROWSPAN, "merge", [sel(1, 0, 2, 1)],
    ["a b c", "deg deg f", "deg deg h"], [1, 0]],
  ["merge over a column span", COLSPAN, "merge", [sel(0, 0, 1, 1)],
    ["ade ade c", "ade ade f"], [0, 0]],
  ["merge whole rows: empty rows go", BOTH, "merge", [sel(0, 0, 1, 2)], ["abc abc abc", "d e f"],
    [0, 0]],
  ["split a merged cell back", BOTH, "split", [sel(0, 0, 1, 1)],
    ["a _ b", "_ _ c", "d e f"], [0, 0]],
  ["split a single cell into columns", PLAIN, "split", [sel(0, 0), 1, 3],
    ["a _ _ b", "c c c d"], [0, 0]],
  ["split a single cell into rows", PLAIN, "split", [sel(0, 0), 2, 1],
    ["a b", "_ b", "c d"], [0, 0]],
  ["split into 2 x 2", PLAIN, "split", [sel(1, 1), 2, 2],
    ["a b b", "c d _", "c _ _"], [1, 1]],
  ["split a column span into three", COLSPAN, "split", [sel(0, 0, 0, 1), 1, 3],
    ["a _ _ c", "d d e f"], [0, 0]],
  ["split a spanning cell into one row", BOTH, "split", [sel(0, 0, 1, 1), 1, 2],
    ["a _ b", "a _ c", "d e f"], [0, 0]],
];

for (const [name, html, op, args, grid, [row, col]] of CASES) {
  test(name, () => {
    const table = tableOf(html);
    const result = T[op](table, ...args);
    assert.deepEqual([result.ok, result.caret, result.reason], [true, { row, col }, null]);
    assert.deepEqual(gridOf(table), grid);
    // The selection holds whole cells, the caret cell among them.
    const { selection: box } = result;
    assert.deepEqual(M.expand(M.read(table), box), box);
    assert.ok(box.top <= row && row <= box.bottom && box.left <= col && col <= box.right);
  });
}

test("a nested table stays content of its cell through every operation", () => {
  const inner = () => tableOf(NESTED).querySelector("table").outerHTML;
  for (const [op, args] of [["insertRow", [sel(0, 1), "below"]],
    ["insertColumn", [sel(0, 1), "left"]], ["deleteRows", [sel(1, 0)]],
    ["deleteColumns", [sel(0, 0)]], ["merge", [sel(0, 0, 0, 1)]], ["split", [sel(0, 1), 2, 2]]]) {
    const table = tableOf(NESTED);
    assert.equal(T[op](table, ...args).ok, true, op);
    assert.equal(table.querySelector("table").outerHTML, inner(), op);
    assert.deepEqual(M.validate(M.read(table)), [], op);
  }
});

const refused = (reason) => ({ ok: false, caret: null, selection: null, reason });

test("the selection afterwards: new cells, the merged cell, the pieces of a split", () => {
  const after = (html, op, ...args) => T[op](tableOf(html), ...args).selection;
  assert.deepEqual(after(PLAIN, "insertRow", sel(0, 0), "below"), sel(1, 0, 1, 1));
  assert.deepEqual(after(PLAIN, "insertColumn", sel(0, 0), "left"), sel(0, 0, 1, 0));
  // A row span runs through the new row: its new cells are the two beside it.
  assert.deepEqual(after(ROWSPAN, "insertRow", sel(1, 1), "below"), sel(2, 1, 2, 2));
  assert.deepEqual(after(PLAIN, "deleteRows", sel(0, 0)), sel(0, 0));
  assert.deepEqual(after(COLSPAN, "merge", sel(0, 0, 1, 1)), sel(0, 0, 1, 1));
  assert.deepEqual(after(PLAIN, "split", sel(1, 1), 2, 2), sel(1, 1, 2, 2));
});

test("a refused operation leaves the table as it was", () => {
  for (const [html, op, args, reason] of [
    [PLAIN, "deleteRows", [sel(0, 0, 1, 0)], "all-rows"],
    [PLAIN, "deleteColumns", [sel(0, 0, 0, 1)], "all-columns"],
    [ROWSPAN, "merge", [sel(0, 0, 1, 0)], "not-a-rectangle"],
    [PLAIN, "merge", [sel(0, 0)], "single-cell"],
    [HEAD, "merge", [sel(0, 1, 1, 1)], "row-groups"],
    [PLAIN, "split", [sel(0, 0, 0, 1), 2, 2], "one-cell"],
    [PLAIN, "split", [sel(0, 0)], "value"],
    [PLAIN, "split", [sel(0, 0), 0, 2], "value"],
    [PLAIN, "insertRow", [null, "below"], "selection"],
    [PLAIN, "insertRow", [sel(0, 5), "below"], "selection"],
    [PLAIN, "insertRow", [sel(0, 0), "left"], "value"],
    [PLAIN, "insertColumn", [sel(1, 0, 0, 0), "left"], "selection"],
    [RAGGED, "deleteRows", [sel(0, 0, 2, 0)], "all-rows"],
  ]) {
    const table = tableOf(html);
    const before = table.outerHTML;
    assert.deepEqual(T[op](table, ...args), refused(reason), `${op} ${reason}`);
    assert.equal(table.outerHTML, before, `${op} ${reason}`);
  }
});

test("merged content is separated by blocks, in reading order", () => {
  const table = tableOf(body(tr(td("<br>"), td("<b>b</b><br>")),
    tr(td("<p>c</p>"), td("d<br>e<br>"))));
  T.merge(table, sel(0, 0, 1, 1));
  assert.equal(table.querySelector("td").innerHTML,
    "<div><b>b</b></div><p>c</p><div>d<br>e</div>");
});

test("merge of one filled cell keeps its content as it is", () => {
  const table = tableOf(body(tr(td("<br>"), td("<b>b</b>"))));
  T.merge(table, sel(0, 0, 0, 1));
  assert.equal(table.querySelector("td").innerHTML, "<b>b</b>");
});

test("new cells copy the look of the neighbour, not its content", () => {
  const table = tableOf(body(tr(td("<p style=\"margin: 0pt\"><span style=\"color: #ff0000\">t"
    + "</span></p>", "id=\"x\" bgcolor=\"#eeeeee\" style=\"background-color: #eeeeee\""))));
  T.insertRow(table, sel(0, 0), "below");
  assert.equal(table.querySelectorAll("tr")[1].innerHTML,
    "<td bgcolor=\"#eeeeee\" style=\"background-color: #eeeeee; padding: 0.75pt\">"
    + "<p style=\"margin: 0pt\"><span style=\"color: #ff0000\"><br></span></p></td>");
});

const widths = (table) => Array.from(table.querySelectorAll("tr"),
  (row) => Array.from(row.children, (c) => c.getAttribute("width")).join(" "));
const made = (cols, widthPx = 300) => tableOf(T.create(window.document,
  { rows: 2, cols, widthPx }));

test("column widths follow insert, delete, merge and split", () => {
  const table = made(3);
  T.insertColumn(table, sel(0, 0), "right");
  assert.deepEqual(widths(table), ["75 75 75 75", "75 75 75 75"]);
  assert.equal(table.getAttribute("width"), "300");
  T.merge(table, sel(0, 0, 0, 1));
  assert.deepEqual(widths(table), ["150 75 75", "75 75 75 75"]);
  T.deleteColumns(table, sel(1, 0));
  assert.deepEqual(widths(table), ["75 75 75", "75 75 75"]);
  assert.equal(table.style.width, "225px");
  T.split(table, sel(0, 0), 1, 3);
  assert.deepEqual(widths(table), ["25 25 25 75 75", "75 75 75"]);
  assert.equal(table.getAttribute("width"), "225");
});

test("a split that would leave a column without width is refused", () => {
  const table = made(1, 4);
  const before = table.outerHTML;
  assert.deepEqual(T.split(table, sel(0, 0), 1, 5), refused("too-narrow"));
  assert.equal(table.outerHTML, before);
  assert.equal(T.split(table, sel(0, 0), 1, 4).ok, true);
});

test("a merged block over all rows keeps its column span", () => {
  const table = made(4);
  T.merge(table, sel(0, 1, 1, 3));
  assert.deepEqual(M.read(table).colCount, 4);
  assert.equal(T.split(table, sel(0, 1, 1, 3)).ok, true);
  assert.equal(table.querySelectorAll("td").length, 8);
});

test("percent columns keep their total", () => {
  const table = tableOf(body(tr(td("a", "width=\"50%\" style=\"width: 50%\""),
    td("b", "width=\"50%\" style=\"width: 50%\""))));
  T.insertColumn(table, sel(0, 1), "right");
  assert.deepEqual(widths(table), ["33.33% 33.34% 33.33%"]);
  T.deleteColumns(table, sel(0, 0));
  assert.deepEqual(widths(table), ["50.01% 49.99%"]);
});

test("<col> elements follow the columns", () => {
  const table = tableOf("<table><colgroup span=\"2\" width=\"40\"></colgroup><tbody>"
    + `${tr(td("a", "width=\"40\""), td("b", "width=\"40\""))}</tbody></table>`);
  T.insertColumn(table, sel(0, 0), "right");
  assert.equal(table.querySelectorAll("col").length, 3);
  T.deleteColumns(table, sel(0, 0, 0, 1));
  assert.equal(table.querySelectorAll("col").length, 1);
});

const borderOf = (table, row, col, side) => M.formatBorder(
  M.sidesOf(M.read(table).grid[row][col].el)[side]);

test("delete keeps the outer line and joins the inner one", () => {
  const table = made(3);
  T.borders(table, null, { preset: "grid" });
  T.borders(table, null, { preset: "outside", width: 2.25, color: "#ff0000" });
  T.deleteColumns(table, sel(0, 2));
  assert.equal(borderOf(table, 0, 1, "right"), "2.25pt solid #ff0000");
  T.insertColumn(table, sel(0, 1), "right");
  assert.equal(borderOf(table, 0, 2, "right"), "2.25pt solid #ff0000");
  assert.equal(borderOf(table, 0, 1, "right"), "0.5pt solid #000000");
  assert.equal(borderOf(table, 0, 2, "left"), "0.5pt solid #000000");
  T.insertRow(table, sel(1, 0), "below");
  assert.equal(borderOf(table, 2, 0, "bottom"), "2.25pt solid #ff0000");
  assert.equal(borderOf(table, 1, 0, "bottom"), "0.5pt solid #000000");
  assert.equal(borderOf(table, 2, 0, "top"), "0.5pt solid #000000");
});

test("a merged cell takes the outer lines of its rectangle", () => {
  const table = made(3);
  T.borders(table, sel(0, 1), { preset: "right", width: 3, color: "#00ff00" });
  T.merge(table, sel(0, 0, 0, 1));
  assert.equal(borderOf(table, 0, 0, "right"), "3pt solid #00ff00");
});

test("merge keeps every element that shows something, also without text", () => {
  const table = tableOf(body(tr(td("a"), td("<input type=\"checkbox\">"),
    td("<svg width=\"5\"></svg>"), td("<a href=\"https://example.com/\"></a>"),
    td("<p><b><br></b></p>"), td("&nbsp;"))));
  T.merge(table, sel(0, 0, 0, 5));
  assert.equal(table.querySelector("td").innerHTML, "<div>a</div><div><input type=\"checkbox\"></div>"
    + "<div><svg width=\"5\"></svg></div><div><a href=\"https://example.com/\"></a></div>");
});

test("split: no doubled id, and the height of the whole cell goes", () => {
  const table = tableOf("<table><colgroup><col id=\"k\" width=\"90\"><col width=\"90\"></colgroup>"
    + `<tbody>${tr(td("a", "rowspan=\"2\" height=\"100\" style=\"height: 100px\""), td("b"))}`
    + `${tr(td("c"))}</tbody></table>`);
  T.split(table, sel(0, 0, 1, 0), 2, 2);
  assert.equal(table.querySelectorAll("#k").length, 1);
  assert.equal(table.querySelectorAll("col").length, 3);
  assert.doesNotMatch(table.outerHTML, /height/);
  // The height of a cell that spanned rows also goes when it is cut into columns only.
  const wide = tableOf(body(tr(td("a", "rowspan=\"2\" height=\"100\""), td("b")), tr(td("c"))));
  T.split(wide, sel(0, 0, 1, 0), 1, 2);
  assert.equal(wide.querySelectorAll("td[rowspan=\"2\"]").length, 2);
  assert.doesNotMatch(wide.outerHTML, /height/);
  // A cell of one row cut into columns keeps it: the pieces stand side by side.
  const flat = tableOf(body(tr(td("a", "height=\"100\""), td("b"))));
  T.split(flat, sel(0, 0), 1, 2);
  assert.equal(flat.querySelectorAll("td[height=\"100\"]").length, 2);
});
