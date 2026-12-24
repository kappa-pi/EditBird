/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;
const T = CS.table;
const FONT = { family: "Aptos", sizePt: 11 };

function tableOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body.querySelector("table");
}

const make = (options) => tableOf(T.create(window.document,
  { rows: 3, cols: 3, widthPx: 300, font: FONT, ...options }));
const sel = (top, left, bottom = top, right = left) => ({ top, left, bottom, right });
const cell = (table, row, col) => M.read(table).grid[row][col].el;
const css = (table, row, col, name) => M.getStyle(cell(table, row, col), name);
const side = (table, row, col, name) => M.formatBorder(M.sidesOf(cell(table, row, col))[name]);
const widths = (table) => Array.from(table.rows,
  (row) => Array.from(row.cells, (c) => c.getAttribute("width")).join(" "));
const lintErrors = (table) => CS.out.lintHtml(table.outerHTML, { window })
  .filter((f) => f.severity === "error");
const rows = (...list) => `<tbody>${list.map((r) => `<tr>${r}</tr>`).join("")}</tbody></table>`;

// Inner lines on which the two neighbouring cells say something else.
function brokenLines(table) {
  const { grid, rowCount, colCount } = M.read(table);
  const of = (c, name) => M.formatBorder(M.sidesOf(c.el)[name]);
  const out = [];
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const here = grid[r][c];
      const next = grid[r][c + 1];
      const under = grid[r + 1]?.[c];
      if (next && next !== here && of(here, "right") !== of(next, "left")) out.push(`v ${r},${c}`);
      if (under && under !== here && of(here, "bottom") !== of(under, "top")) {
        out.push(`h ${r},${c}`);
      }
    }
  }
  return out;
}

// What the native "Insert table" command writes.
const NATIVE = "<table border=\"1\" cellspacing=\"2\" cellpadding=\"2\" width=\"100%\"><tbody>"
  + "<tr><td valign=\"top\"><br></td><td valign=\"top\">b</td></tr>"
  + "<tr><td valign=\"top\">c</td><td valign=\"top\"><br></td></tr></tbody></table>";

test("a native new table becomes a table with single lines", () => {
  const table = tableOf(NATIVE);
  assert.equal(T.normalize(table).ok, true);
  assert.equal(table.getAttribute("cellspacing"), "0");
  assert.equal(table.getAttribute("cellpadding"), "2");
  assert.equal(table.getAttribute("border"), null);
  assert.equal(table.getAttribute("style"), "border-collapse: collapse; width: 100%");
  for (const td of table.querySelectorAll("td")) {
    assert.equal(td.getAttribute("style"),
      "padding: 1.5pt; border: 0.75pt solid #808080; width: 50%");
    assert.equal(td.getAttribute("width"), "50%");
  }
  assert.deepEqual(lintErrors(table), []);
});

test("a native new table is clean after every operation", () => {
  const one = sel(0, 0);
  for (const [op, ...args] of [["normalize"], ["insertRow", one, "below"],
    ["insertColumn", one, "right"], ["deleteRows", one], ["deleteColumns", one],
    ["merge", sel(0, 0, 0, 1)], ["split", one, 2, 2], ["shading", one, "#ffff00"],
    ["borders", one, { preset: "outside", width: 2 }],
    ["columnWidth", one, 100, "px", { measured: [300, 300] }], ["columnWidth", one, 30, "%"],
    ["tableWidth", 400], ["distributeColumns", null], ["rowHeight", one, 30],
    ["headerRow", null], ["headerCell", one], ["position", "center"], ["cellPadding", null, 3],
    ["align", one, "right"], ["valign", one, "middle"],
    ...T.presets().map((name) => ["preset", name])]) {
    const table = tableOf(NATIVE);
    assert.equal(T[op](table, ...args).ok, true, op);
    assert.deepEqual(lintErrors(table), [], op);
    assert.deepEqual(brokenLines(table), [], op);
    assert.deepEqual(M.validate(M.read(table)), [], op);
  }
});

test("normalize changes nothing the second time, and nothing in a table made here", () => {
  for (const name of T.presets()) {
    const table = make({ preset: name });
    T.merge(table, sel(0, 0, 1, 1));
    T.position(table, "center");
    const before = table.outerHTML;
    T.normalize(table);
    assert.equal(table.outerHTML, before, name);
    T.normalize(table, { measured: [10, 20, 30] });
    assert.equal(table.outerHTML, before, name);
  }
  for (const html of [NATIVE, "<table border><tr><td>a<td>b<tr><td>c</table>",
    "<table width=300><tr><td width=\"20%\">a<td width=50>b<td>c</table>",
    "<table width=\"80%\"><tr><td width=40>a<td width=60>b</table>"]) {
    const table = tableOf(html);
    T.normalize(table);
    const once = table.outerHTML;
    T.normalize(table);
    assert.equal(table.outerHTML, once);
  }
});

test("two borders on one line: the wider wins, then the right or lower one", () => {
  const table = tableOf(`<table>${rows(
    "<td style=\"border: 1pt solid #ff0000\">a</td><td style=\"border: 3pt dashed #0000ff\">b</td>",
    "<td style=\"border: 1pt solid #00ff00\">c</td><td>d</td>",
  )}`);
  T.normalize(table);
  assert.equal(side(table, 0, 0, "right"), "3pt dashed #0000ff");
  assert.equal(side(table, 0, 0, "bottom"), "1pt solid #00ff00");
  assert.equal(side(table, 1, 1, "top"), "3pt dashed #0000ff");
  assert.equal(side(table, 1, 1, "left"), "1pt solid #00ff00");
  assert.equal(side(table, 1, 1, "bottom"), null);
  assert.deepEqual(brokenLines(table), []);
  // Along a spanning cell the line is one: the widest border of the whole side.
  const span = tableOf(`<table>${rows("<td colspan=\"2\" style=\"border: 1pt solid #ff0000\">a</td>",
    "<td style=\"border-top: 2pt solid #0000ff\">b</td><td>c</td>")}`);
  T.normalize(span);
  assert.equal(side(span, 0, 0, "bottom"), "2pt solid #0000ff");
  assert.equal(side(span, 1, 1, "top"), "2pt solid #0000ff");
});

test("the frame of a table goes onto its outer cells, a border of their own can be wider", () => {
  const table = tableOf(`<table border="4" bordercolor="red">${rows(
    "<td>a</td><td style=\"border: 6pt solid #0000ff\">b</td>")}`);
  T.normalize(table);
  assert.equal(side(table, 0, 0, "top"), "3pt solid #ff0000");
  assert.equal(side(table, 0, 0, "right"), "6pt solid #0000ff");
  assert.equal(side(table, 0, 1, "top"), "6pt solid #0000ff");
  // CSS on the table beats its attribute; the cells keep the lines of the attribute.
  const css = tableOf(`<table border="4" style="border: none">${rows("<td>a</td><td>b</td>")}`);
  T.normalize(css);
  assert.equal(side(css, 0, 0, "top"), "0.75pt solid #808080");
  assert.equal(css.getAttribute("style"), "border-collapse: collapse");
});

test("padding: the attribute goes onto the sides of a cell that say nothing", () => {
  const table = tableOf(`<table cellpadding="8">${rows(
    "<td>a</td><td style=\"padding-left: 1pt\">b</td><td style=\"padding: 2pt\">c</td>")}`);
  T.normalize(table);
  assert.match(cell(table, 0, 0).getAttribute("style"), /padding: 6pt/);
  assert.equal(M.getStyle(cell(table, 0, 1), "padding-left"), "1pt");
  assert.equal(M.getStyle(cell(table, 0, 1), "padding-top"), "6pt");
  assert.equal(M.getStyle(cell(table, 0, 2), "padding"), "2pt");
  const made = make({ font: undefined });
  assert.equal(made.getAttribute("cellpadding"), "4");
  assert.equal(M.getStyle(cell(made, 0, 0), "padding"), "3pt");
});

test("widths come onto every cell, in one unit, and add up to the table", () => {
  const normal = (html, opts) => {
    const table = tableOf(html);
    T.normalize(table, opts);
    return widths(table);
  };
  const plain = rows("<td>a</td><td>b</td>", "<td colspan=\"2\">c</td>");
  assert.deepEqual(normal(`<table><col width="30"><col width="50">${plain}`), ["30 50", "80"]);
  assert.deepEqual(normal(`<table width="160"><col width="30"><col width="50">${plain}`),
    ["60 100", "160"]);
  assert.deepEqual(normal(`<table width="100%"><col width="30"><col width="50">${plain}`),
    ["37.5% 62.5%", "100%"]);
  const first = rows("<td width=\"25%\">a</td><td>b</td>", "<td>c</td><td>d</td>");
  assert.deepEqual(normal(`<table width="200">${first}`), ["25% 75%", "25% 75%"]);
  assert.deepEqual(normal(`<table>${first}`, { measured: [30, 60] }), ["30 60", "30 60"]);
  const mixed = rows("<td width=\"25%\">a</td><td width=\"40\">b</td>");
  assert.deepEqual(normal(`<table width="200">${mixed}`), ["111 89"]);
  assert.deepEqual(normal(`<table width="100%">${mixed}`, { measured: [100, 300] }), ["25% 75%"]);
  // Nothing says how wide the columns are: the table keeps sizing itself.
  assert.deepEqual(normal(`<table>${plain}`), [" ", ""]);
  assert.deepEqual(normal(`<table>${plain}`, { measured: [40.4, 60] }), ["40 60", "100"]);
  // A list that does not fit the table is not used.
  assert.deepEqual(normal(`<table>${plain}`, { measured: [40, 60, 80] }), [" ", ""]);
});

test("insert row: widths known from <col> go onto the old cells as well", () => {
  const table = tableOf(`<table><col width="40"><col width="60">${rows("<td>a</td><td>b</td>")}`);
  T.insertRow(table, sel(0, 0), "below");
  assert.deepEqual(widths(table), ["40 60", "40 60"]);
});

test("delete: a spanning cell that meets two borders gives one line", () => {
  const table = make({ rows: 3, cols: 2 });
  T.merge(table, sel(2, 0, 2, 1));
  T.borders(table, sel(0, 0), { sides: ["bottom"], width: 2, color: "#ff0000" });
  T.deleteRows(table, sel(1, 0));
  assert.deepEqual(brokenLines(table), []);
  assert.equal(side(table, 0, 1, "bottom"), "2pt solid #ff0000");
  assert.equal(side(table, 1, 0, "top"), "2pt solid #ff0000");
  // The same with columns; the wider line also wins from the right.
  const wide = make({ rows: 2, cols: 3 });
  T.borders(wide, sel(1, 2), { sides: ["left"], width: 2, color: "#ff0000" });
  T.merge(wide, sel(0, 0, 1, 0));
  T.deleteColumns(wide, sel(0, 1));
  assert.deepEqual(brokenLines(wide), []);
  assert.equal(side(wide, 0, 0, "right"), "2pt solid #ff0000");
});

test("create takes the font of the caller when the table names none", () => {
  const font = (options, opts) => M.getStyle(cell(tableOf(T.create(window.document,
    { rows: 1, cols: 1, ...options }, opts)), 0, 0), "font-size");
  assert.equal(font({}), null);
  assert.equal(font({}, { font: FONT }), "11pt");
  assert.equal(font({ font: { family: "Arial", sizePt: 9 } }, { font: FONT }), "9pt");
});

test("a px column in a % table turns the whole table into px, as measured", () => {
  const table = make({ cols: 3, rows: 2 });
  T.tableWidth(table, 80, "%");
  const before = table.outerHTML;
  for (const opts of [undefined, {}, { measured: [100, 100] }, { measured: [100, 0, 100] }]) {
    assert.deepEqual(T.columnWidth(table, sel(0, 1), 60, "px", opts),
      { ok: false, caret: null, selection: null, reason: "needs-measure" });
    assert.equal(table.outerHTML, before);
  }
  assert.equal(T.columnWidth(table, sel(0, 1), 60, "px", { measured: [160.4, 160, 160] }).ok, true);
  assert.deepEqual(widths(table), ["160 60 160", "160 60 160"]);
  assert.equal(table.getAttribute("width"), "380");
  T.merge(table, sel(0, 0, 0, 1));
  assert.deepEqual(widths(table), ["220 160", "160 60 160"]);
  // Back to %: the px widths say how the others share the rest.
  T.columnWidth(table, sel(1, 1), 20, "%");
  assert.deepEqual(widths(table), ["60% 40%", "40% 20% 40%"]);
  // The table is still 380 px wide, so px needs no measure now.
  T.columnWidth(table, sel(1, 1), 100, "px");
  assert.deepEqual(widths(table), ["252 152", "152 100 152"]);
  assert.equal(table.getAttribute("width"), "404");
  // All columns alike in %: they fill the table.
  T.columnWidth(table, null, 30, "%");
  assert.deepEqual(widths(table)[1], "33.33% 33.34% 33.33%");
});

test("a table that mixes units is not guessed at", () => {
  const table = tableOf(`<table width="100%">${rows("<td width=\"40\">a</td><td>b</td>")}`);
  assert.equal(T.columnWidth(table, sel(0, 1), 90, "px").reason, "needs-measure");
  assert.equal(T.columnWidth(table, sel(0, 1), 90, "px", { measured: [40, 500] }).ok, true);
  assert.deepEqual(widths(table), ["40 90"]);
  // Merged over columns without a common unit, a cell does not keep the width of its first part.
  const merged = tableOf(`<table width="100%">${rows("<td width=\"40\">a</td><td>b</td>")}`);
  T.merge(merged, sel(0, 0, 0, 1));
  assert.deepEqual(widths(merged), [""]);
});

test("insert column: the table keeps its width, down to 20 px a column", () => {
  const table = make({ rows: 1, cols: 2, widthPx: 100 });
  T.columnWidth(table, sel(0, 0), 70);
  T.insertColumn(table, sel(0, 1), "right");
  assert.deepEqual(widths(table), ["49 36 35"]);
  assert.equal(table.getAttribute("width"), "120");
  const even = make({ rows: 1, cols: 1, widthPx: 100 });
  for (let i = 0; i < 4; i += 1) assert.equal(T.insertColumn(even, sel(0, 0), "right").ok, true);
  T.distributeColumns(even, null);
  assert.deepEqual(widths(even), ["20 20 20 20 20"]);
  const before = even.outerHTML;
  assert.equal(T.insertColumn(even, sel(0, 0), "right").reason, "too-narrow");
  assert.equal(even.outerHTML, before);
  // In % the limit needs the width in px.
  const percent = make({ rows: 1, cols: 2 });
  T.tableWidth(percent, 50, "%");
  assert.equal(T.insertColumn(percent, sel(0, 0), "right", { measured: [25, 25] }).reason,
    "too-narrow");
  assert.equal(T.insertColumn(percent, sel(0, 0), "right", { measured: [90, 90] }).ok, true);
  assert.deepEqual(widths(percent), ["33.33% 33.34% 33.33%"]);
  assert.equal(percent.getAttribute("width"), "50%");
});

test("insert column: a narrow spacer column keeps its width and does not stop the insert", () => {
  const table = make({ rows: 1, cols: 3, widthPx: 300 });
  T.columnWidth(table, sel(0, 1), 10);
  assert.equal(T.insertColumn(table, sel(0, 0), "right").ok, true);
  assert.deepEqual(widths(table), ["67 66 10 67"]);
  assert.equal(table.getAttribute("width"), "210");
  T.tableWidth(table, 80);
  assert.equal(T.insertColumn(table, sel(0, 0), "right").reason, "too-narrow");
});

test("borders and fills of another program get the engine's form", () => {
  const table = tableOf("<table width=\"300\" cellspacing=\"0\"><tbody>"
    + "<tr bgcolor=\"yellow\"><td style=\"border: 1px solid red\">a</td>"
    + "<td style=\"border: thin dashed rgb(0, 0, 255); background: #eee\">b</td></tr>"
    + "<tr><td bgcolor=\"Yellow\" style=\"border-left: 2px solid\">c</td>"
    + "<td bgcolor=\"#ff0000\" style=\"background-color: transparent\">d</td></tr></tbody></table>");
  assert.equal(T.normalize(table).ok, true);
  assert.equal(css(table, 0, 0, "border-left"), "0.75pt solid #ff0000");
  assert.equal(css(table, 0, 1, "border"), "0.75pt dashed #0000ff");
  assert.equal(css(table, 1, 0, "border-left"), "1.5pt solid #000000");
  assert.equal(css(table, 0, 1, "background-color"), "#eeeeee");
  assert.equal(css(table, 0, 1, "background"), null);
  assert.equal(cell(table, 0, 1).getAttribute("bgcolor"), "#eeeeee");
  assert.equal(css(table, 1, 0, "background-color"), "#ffff00");
  assert.equal(cell(table, 1, 1).getAttribute("bgcolor"), null);
  assert.equal(table.rows[0].getAttribute("bgcolor"), "#ffff00");
  assert.equal(M.getStyle(table.rows[0], "background-color"), "#ffff00");
  const rules = CS.out.lintHtml(table.outerHTML, { window }).map((f) => f.rule);
  for (const rule of ["pt-borders", "color-hex", "cell-bgcolor"]) assert.ok(!rules.includes(rule), rule);
  const html = table.outerHTML;
  T.normalize(table);
  assert.equal(table.outerHTML, html);
});
