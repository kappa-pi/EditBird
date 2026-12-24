/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";
import "../../src/engine/table-sort.js";

const { CS } = globalThis;
const { window } = new JSDOM("");

function tableOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body.querySelector("table");
}

const rowsHtml = (rows, tag = "td") => rows.map((r) =>
  `<tr>${r.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`).join("");
const simple = (...values) => tableOf(`<table><tbody>${rowsHtml(values.map((v) => [v]))}</tbody></table>`);
const column = (table, col = 0) => Array.from(table.rows, (r) => r.cells[col].textContent);
const by = (...keys) => ({ by: keys.map((k) => (typeof k === "number" ? { column: k } : k)) });
const sorted = (values, opts = {}, key = {}) => {
  const table = simple(...values);
  const result = CS.tableSort.sort(table, { by: [{ column: 0, ...key }], ...opts });
  return { result, values: column(table), table };
};

test("text: by the language, case alike, accents in their place, both directions", () => {
  const words = ["βήτα", "Άλφα", "Ωμέγα", "αλφα", "Γάμμα", "ΒΗΤΑ"];
  const up = sorted(words, { language: "el" });
  assert.equal(up.result.ok, true);
  assert.deepEqual(up.values, ["αλφα", "Άλφα", "ΒΗΤΑ", "βήτα", "Γάμμα", "Ωμέγα"]);
  assert.deepEqual(sorted(words, { language: "el" }, { direction: "desc" }).values,
    ["Ωμέγα", "Γάμμα", "βήτα", "ΒΗΤΑ", "Άλφα", "αλφα"]);
  assert.deepEqual(sorted(["b", "a", "B", "A"]).values, ["a", "A", "b", "B"], "stable where equal");
  assert.equal(up.result.columns[0].type, "text");
});

test("numbers: guessed per column and reported, currency, percent, minus, brackets", () => {
  const greek = sorted(["1.234,56 €", "-5,00 €", "€ 99,10", "(2.000,00) €", "1.000 €"]);
  assert.deepEqual(greek.values, ["(2.000,00) €", "-5,00 €", "€ 99,10", "1.000 €", "1.234,56 €"]);
  assert.deepEqual(greek.result.columns[0],
    { column: 0, type: "number", format: "comma", by: "values", unread: 0, empty: 0 });
  const english = sorted(["$1,234.56", "$999", "$1,000.00", "-$3.5"]);
  assert.deepEqual(english.values, ["-$3.5", "$999", "$1,000.00", "$1,234.56"]);
  assert.equal(english.result.columns[0].format, "point");
  assert.deepEqual(sorted(["50%", "7,5 %", "0,9", "100%"]).values, ["7,5 %", "50%", "0,9", "100%"]);
  assert.deepEqual(sorted(["1 200", "950", "1\u00a0000"]).values, ["950", "1\u00a0000", "1 200"]);
});

test("numbers: one separator before three digits goes by the language or the option", () => {
  const values = ["1.500", "2", "3"];
  const el = sorted(values, { language: "el" });
  assert.deepEqual(el.values, ["2", "3", "1.500"]);
  assert.equal(el.result.columns[0].by, "language");
  assert.deepEqual(sorted(values, { language: "en" }).values, ["1.500", "2", "3"]);
  assert.deepEqual(sorted(values, { language: "en", numberFormat: "comma" }).values, ["2", "3", "1.500"]);
});

test("numbers of two formats in one column are refused and nothing moves", () => {
  for (const type of ["auto", "number"]) {
    const { result, values } = sorted(["1.234,5", "2,000.5", "1"], {}, { type });
    assert.deepEqual(result, { ok: false, reason: "number-format", key: "tableSortNumberFormat", column: 0 });
    assert.deepEqual(values, ["1.234,5", "2,000.5", "1"]);
  }
});

test("empty cells come last, texts that are no number after the numbers", () => {
  const values = ["10", "", "n/a", "2", "<br>", "-"];
  const up = sorted(values, {}, { type: "number" });
  assert.deepEqual(up.values, ["2", "10", "-", "n/a", "", ""]);
  assert.deepEqual(up.result.columns[0],
    { column: 0, type: "number", format: "point", by: "language", unread: 2, empty: 2 });
  assert.deepEqual(sorted(values, {}, { type: "number", direction: "desc" }).values,
    ["10", "2", "n/a", "-", "", ""]);
  assert.equal(sorted(values).result.columns[0].type, "text", "auto takes such a column as text");
});

test("auto: a column is of a type when four of five filled cells read as it", () => {
  const four = sorted(["10", "n/a", "2", "", "7", "1"]);
  assert.deepEqual(four.values, ["1", "2", "7", "10", "n/a", ""]);
  assert.deepEqual([four.result.columns[0].type, four.result.columns[0].unread], ["number", 1]);
  assert.equal(sorted(["10", "n/a", "2", "7"]).result.columns[0].type, "text", "three of four is too few");
  const down = sorted(["1/2/2026", "open", "3/2/2026", "2/2/2026", "4/2/2026", "5/2/2026", "to come",
    "6/2/2026", "7/2/2026", "8/2/2026"], {}, { direction: "desc" });
  assert.deepEqual(down.values.slice(-3), ["1/2/2026", "to come", "open"]);
  assert.deepEqual([down.result.columns[0].type, down.result.columns[0].unread], ["date", 2]);
  const option = sorted(["1.5", "2.5", "3", "1,25", "4"], { numberFormat: "comma" });
  assert.equal(option.result.columns[0].type, "text", "only what reads in the chosen format counts");
});

test("a long text is no number and no date, and is read quickly", () => {
  const long = ["+", "-", "(", "€", "%", "€ ", "EUR", "9"].map((c) => c.repeat(Math.ceil(100000 / c.length)));
  const start = performance.now();
  const { result } = sorted([...long, "5"], {}, { type: "number" });
  sorted([...long, "5"], {}, { type: "date" });
  const ms = performance.now() - start;
  assert.equal(result.columns[0].unread, long.length);
  assert.ok(ms < 1000, `${ms} ms`);
  assert.equal(sorted(["9".repeat(64), "1"]).result.columns[0].type, "number");
  assert.equal(sorted(["9".repeat(65), "1"]).result.columns[0].type, "text");
});

test("a cell with elements thousands deep is read", () => {
  const table = simple("b", "a", "c");
  const cell = table.rows[0].cells[0];
  // Stand-ins for the elements: jsdom takes many seconds to build so deep a tree.
  const element = (parentNode) => ({ nodeType: 1, localName: "span", nextSibling: null, parentNode });
  const first = element(cell);
  let last = first;
  for (let i = 0; i < 100000; i += 1) last = last.firstChild = element(last);
  last.firstChild = { nodeType: 3, data: "bb", nextSibling: null, parentNode: last };
  Object.defineProperty(cell, "firstChild", { value: first });
  assert.equal(CS.tableSort.sort(table, by(0)).ok, true);
  assert.deepEqual(column(table), ["a", "b", "c"]);
});

test("dates: the written forms, English and Greek month names", () => {
  const values = ["5 March 2026", "24/12/2025", "1.2.26", "2026-01-15", "Μαρτίου 2026",
    "Πέμπτη, 24 Δεκεμβρίου 2026", "March 4th, 2026", "3 Μαρ 2026", "31-Jan-26", "1η Μαΐου 2026"];
  const { result, values: out } = sorted(values);
  assert.equal(result.columns[0].type, "date");
  assert.deepEqual(out, ["24/12/2025", "2026-01-15", "31-Jan-26", "1.2.26", "Μαρτίου 2026", "3 Μαρ 2026",
    "March 4th, 2026", "5 March 2026", "1η Μαΐου 2026", "Πέμπτη, 24 Δεκεμβρίου 2026"]);
  assert.deepEqual(sorted(["1/1/2026 14:00", "1/1/2026 9:30", "1/1/2026 2:00 μ.μ."]).values,
    ["1/1/2026 9:30", "1/1/2026 14:00", "1/1/2026 2:00 μ.μ."]);
});

test("a month written first is refused, a day that does not exist is no date", () => {
  const us = sorted(["12/24/2026", "01/02/2026"]);
  assert.equal(us.result.reason, "date-order");
  assert.deepEqual(us.values, ["12/24/2026", "01/02/2026"]);
  assert.equal(sorted(["31/2/2026", "1/2/2026"]).result.columns[0].type, "text");
  assert.equal(sorted(["31/2/2026", "1/2/2026"], {}, { type: "date" }).result.columns[0].unread, 1);
  assert.equal(sorted(["1.2.3", "1.2.1"]).result.columns[0].type, "text", "a year has two or four digits");
});

test("three columns, mixed directions, stable", () => {
  const table = tableOf(`<table><tbody>${rowsHtml([
    ["b", "2", "1/1/2026", "r0"], ["a", "1", "2/1/2026", "r1"], ["a", "2", "1/1/2026", "r2"],
    ["a", "2", "3/1/2026", "r3"], ["b", "2", "1/1/2026", "r4"],
  ])}</tbody></table>`);
  const result = CS.tableSort.sort(table, by(0, { column: 1, direction: "desc" }, 2));
  assert.equal(result.ok, true);
  assert.deepEqual(column(table, 3), ["r2", "r3", "r1", "r0", "r4"]);
  assert.deepEqual(result.columns.map((c) => c.type), ["text", "number", "date"]);
  assert.equal(CS.tableSort.sort(table, by(0, { column: 1, direction: "desc" }, 2)).moved, 0);
});

test("rows move whole: every attribute and child stays, only the order changes", () => {
  const html = '<table style="width: 100px" data-x="1"><caption>c</caption><colgroup><col></colgroup>'
    + '<thead><tr><td>Zeta head</td></tr></thead>\n<tbody id="b">\n<tr class="x" style="color: #ff0000">'
    + '<td bgcolor="#eeeeee"><p><b>β</b></p><table><tbody><tr><td>9</td></tr></tbody></table></td></tr>'
    + '\n<!--c--><tr data-r="2"><td align="right">α<br></td></tr>\n</tbody>'
    + "<tfoot><tr><td>Alpha foot</td></tr></tfoot></table>";
  const table = tableOf(html);
  const before = Array.from(table.tBodies[0].rows, (r) => r.outerHTML);
  const nodes = table.tBodies[0].childNodes.length;
  const result = CS.tableSort.sort(table, { ...by(0), language: "el" });
  assert.deepEqual([result.ok, result.rows, result.moved, result.header, result.total], [true, 2, 2, 1, 1]);
  assert.deepEqual(Array.from(table.tBodies[0].rows, (r) => r.outerHTML), [before[1], before[0]]);
  assert.equal(table.tBodies[0].childNodes.length, nodes);
  const back = tableOf(html).outerHTML;
  const expected = back.replace(before[0], "\u0000").replace(before[1], before[0]).replace("\u0000", before[1]);
  assert.equal(table.outerHTML, expected, "all that is not a row is byte-equal");
});

test("header rows: th rows, or the first n rows by option; row groups do not mix", () => {
  const html = `<table><tbody>${rowsHtml([["H", "x"]], "th")}${rowsHtml([["c", "1"], ["a", "2"]])}`
    + `${rowsHtml([["Group", "g"]], "th")}${rowsHtml([["d", "3"], ["b", "4"]])}</tbody>`
    + `<tbody>${rowsHtml([["Z", "5"], ["A", "6"]])}</tbody></table>`;
  const table = tableOf(html);
  assert.equal(CS.tableSort.sort(table, by(0)).header, 2);
  assert.deepEqual(column(table), ["H", "a", "c", "Group", "b", "d", "A", "Z"]);

  const two = simple("title", "name", "b", "a");
  assert.equal(CS.tableSort.sort(two, { ...by(0), headerRows: 2 }).header, 2);
  assert.deepEqual(column(two), ["title", "name", "a", "b"]);
  const none = tableOf(`<table><tbody>${rowsHtml([["b"]], "th")}${rowsHtml([["a"]])}</tbody></table>`);
  CS.tableSort.sort(none, { ...by(0), headerRows: 0 });
  assert.deepEqual(column(none), ["a", "b"]);
});

test("header: the first row stays when the caller says so, also of td cells", () => {
  const plain = () => simple("Name", "c", "a");
  const run = (table, header) => {
    const result = CS.tableSort.sort(table, { ...by(0), header });
    return [result.header, column(table)];
  };
  assert.deepEqual(run(plain(), undefined), [0, ["a", "c", "Name"]]);
  assert.deepEqual(run(plain(), "auto"), [0, ["a", "c", "Name"]]);
  assert.deepEqual(run(plain(), true), [1, ["Name", "a", "c"]]);
  assert.deepEqual(run(plain(), false), [0, ["a", "c", "Name"]]);
  const heads = () => tableOf(`<table><tbody>${rowsHtml([["H"]], "th")}${rowsHtml([["c"], ["a"]])}</tbody></table>`);
  assert.deepEqual(run(heads(), true), [1, ["H", "a", "c"]]);
  assert.deepEqual(run(heads(), false), [0, ["a", "c", "H"]]);
  const group = () => tableOf(`<table><thead>${rowsHtml([["H"]])}</thead><tbody>${rowsHtml([["c"], ["a"]])}</tbody></table>`);
  for (const header of ["auto", true, false]) assert.deepEqual(run(group(), header), [1, ["H", "a", "c"]]);
});

test("the total row of a table style stays last, and apply again puts the banding right", () => {
  const doc = window.document;
  const table = tableOf(CS.table.create(doc, { rows: 5, cols: 2, widthPx: 300 }));
  ["Name", "c", "a", "b", "Total"].forEach((v, i) => { table.rows[i].cells[0].textContent = v; });
  assert.equal(CS.table.style.apply(table, {
    header: true, total: true, firstColumn: false, lastColumn: false, bandRows: 1, bandCols: 0,
    parts: { band1: { fill: "#f2f2f2" }, total: { bold: true } },
  }).ok, true);
  const fills = () => Array.from(table.rows, (r) => r.cells[0].getAttribute("bgcolor"));
  const before = fills();
  const result = CS.tableSort.sort(table, by(0));
  assert.deepEqual([result.ok, result.header, result.total, result.styled], [true, 1, 1, true]);
  assert.deepEqual(column(table), ["Name", "a", "b", "c", "Total"]);
  assert.notDeepEqual(fills(), before);
  assert.equal(CS.table.style.applyAgain(table).ok, true);
  assert.deepEqual(fills(), before);
});

test("refusals: a row span over rows to sort, no such column, bad options", () => {
  const spans = [
    '<table><tbody><tr><td rowspan="2">b</td><td>1</td></tr><tr><td>2</td></tr></tbody></table>',
    '<table><tbody><tr><th rowspan="2">h</th><th>x</th></tr><tr><td>2</td></tr><tr><td>1</td><td>1</td></tr></tbody></table>',
    // Cut short at the end of its group, but it would span after a move.
    '<table><tbody><tr><td>b</td></tr><tr><td rowspan="3">a</td></tr></tbody></table>',
    '<table><tbody><tr><td rowspan="0">b</td></tr><tr><td>a</td></tr></tbody></table>',
  ];
  for (const html of spans) {
    const table = tableOf(html);
    const before = table.outerHTML;
    assert.deepEqual(CS.tableSort.sort(table, by(0)), { ok: false, reason: "row-span", key: "tableSortRowSpan" });
    assert.equal(table.outerHTML, before);
  }
  const heads = tableOf('<table><tbody><tr><th rowspan="2">h</th><th>1</th></tr><tr><th>2</th></tr>'
    + '<tr><td colspan="2">b</td></tr><tr><td>a</td><td>1</td></tr></tbody></table>');
  assert.equal(CS.tableSort.sort(heads, by(0)).ok, true, "a span inside the header is no obstacle");
  assert.equal(heads.rows[2].textContent, "a1");

  const table = simple("b", "a");
  assert.equal(CS.tableSort.sort(table, by(1)).reason, "no-column");
  assert.equal(CS.tableSort.sort(table, by(-1)).reason, "no-column");
  for (const bad of [undefined, {}, by(), by(0, 0, 0, 0), by({ column: "0" }), by({ column: 0, type: "x" }),
    by({ column: 0, direction: "up" }), { ...by(0), headerRows: -1 }, { ...by(0), header: "yes" },
    { ...by(0), header: true, headerRows: 1 }, { ...by(0), numberFormat: "dot" },
    { ...by(0), language: "!!" }]) {
    assert.equal(CS.tableSort.sort(table, bad).reason, "value", JSON.stringify(bad));
  }
  assert.equal(CS.tableSort.sort(null, by(0)).reason, "value");
  assert.deepEqual(column(table), ["b", "a"]);
});

test("5,000 rows sort by three columns in under 1 s", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => [
    `Όνομα ${(i * 7919) % 101}`, `${(i * 104729) % 9973},50 €`, `${1 + (i % 28)}/${1 + (i % 12)}/2026`,
  ]);
  const table = tableOf(`<table><tbody>${rowsHtml(rows)}</tbody></table>`);
  const start = performance.now();
  const result = CS.tableSort.sort(table, { ...by(0, 1, 2), language: "el" });
  const ms = performance.now() - start;
  console.log(`table sort: 5,000 rows in ${ms.toFixed(0)} ms`);
  assert.equal(result.rows, 5000);
  assert.ok(ms < 1000, `${ms} ms`);
});
