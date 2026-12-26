/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import { calibrate, limitOf } from "./calibrate.js";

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

// A small fixed-seed generator, so that a failure can be run again.
function generator(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { int, pick, chance: (p) => next() < p };
}

function selection(rng, table) {
  const { rowCount, colCount } = M.read(table);
  const top = rng.int(0, rowCount - 1);
  const left = rng.int(0, colCount - 1);
  return {
    top,
    left,
    bottom: rng.chance(0.5) ? top : rng.int(top, rowCount - 1),
    right: rng.chance(0.5) ? left : rng.int(left, colCount - 1),
  };
}

const make = (rng, rows, cols) => tableOf(T.create(window.document, {
  rows, cols, widthPx: rng.pick([300, 600, 601]), preset: rng.pick(T.presets()), font: FONT,
}));

let serial = 0;
// A word that stands in the table once: lost or doubled text shows.
const word = () => `t${(serial += 1)}.`;
const wordsOf = (node) => (node.textContent.match(/t\d+\./g) || []).sort();

// What the native "Insert table" command writes.
function nativeTable(rng) {
  const row = `<tr>${"<td valign=\"top\"><br></td>".repeat(rng.int(1, 4))}</tr>`;
  return tableOf("<table border=\"1\" cellspacing=\"2\" cellpadding=\"2\" width=\"100%\"><tbody>"
    + `${row.repeat(rng.int(1, 4))}</tbody></table>`);
}

// A table another program wrote: missing cells, spans past the edge, borders that disagree,
// widths in two units or none, a border attribute, <col>, a header.
function foreignTable(rng) {
  const cols = rng.int(1, 5);
  const cell = () => {
    let attributes = "";
    if (rng.chance(0.15)) attributes += ` rowspan="${rng.pick([2, 3, 0, 9])}"`;
    if (rng.chance(0.15)) attributes += ` colspan="${rng.pick([2, 3, 0, 9])}"`;
    if (rng.chance(0.3)) attributes += ` width="${rng.pick(["40", "100", "25%", "50%"])}"`;
    const styles = [];
    if (rng.chance(0.3)) {
      styles.push(`border: ${rng.pick(["1pt solid #ff0000", "none", "3pt dashed #0000ff"])}`);
    }
    if (rng.chance(0.2)) styles.push("border-left: 0.5pt solid #00ff00");
    if (rng.chance(0.2)) styles.push(rng.pick(["padding: 2pt", "padding-left: 4pt"]));
    if (styles.length > 0) attributes += ` style="${styles.join("; ")}"`;
    return `<td${attributes}>${rng.pick(["<br>", "", `<p>${word()}</p>`, "<b>b</b>"])}</td>`;
  };
  const row = () => `<tr>${Array.from({ length: rng.chance(0.2) ? rng.int(0, cols) : cols }, cell)
    .join("")}</tr>`;
  const list = Array.from({ length: rng.int(1, 5) }, row);
  const size = rng.pick(["", " width=\"400\"", " width=\"100%\"", " style=\"width: 300pt\""]);
  const look = rng.pick(["", " border=\"1\"", " border=\"3\" cellspacing=\"2\"",
    " cellpadding=\"0\" cellspacing=\"0\""]);
  const declared = rng.chance(0.2) ? `<colgroup><col span="${cols}" width="50"></colgroup>` : "";
  const head = rng.chance(0.25) && list.length > 1 ? `<thead>${list.shift()}</thead>` : "";
  const table = tableOf(`<table${look}${size}>${declared}${head}<tbody>${list.join("")}</tbody>`
    + "</table>");
  return table.querySelector("td") ? table : foreignTable(rng);
}

function randomTable(rng) {
  const table = make(rng, rng.int(1, 5), rng.int(1, 5));
  for (let i = rng.int(0, 3); i > 0; i -= 1) T.merge(table, selection(rng, table));
  const body = table.querySelector("tbody");
  if (rng.chance(0.25)) {
    const first = body.firstElementChild;
    const spans = Array.from(first.children, (c) => c.rowSpan).some((n) => n > 1);
    if (!spans && body.children.length > 1) {
      table.insertBefore(table.ownerDocument.createElement("thead"), body).append(first);
    }
  }
  if (rng.chance(0.2)) {
    const cell = rng.pick(Array.from(table.querySelectorAll("td, th")));
    cell.replaceChildren(table.ownerDocument.importNode(make(rng, 2, 2), true));
  }
  if (rng.chance(0.2)) {
    // Ragged: some cells are missing.
    for (let i = rng.int(1, 3); i > 0; i -= 1) {
      const cells = Array.from(table.rows).flatMap((r) => Array.from(r.cells));
      if (cells.length > 1) rng.pick(cells).remove();
    }
  }
  return table;
}

// Grid lines on which the two neighbouring cells say something else.
function brokenLines(table) {
  const { grid, rowCount, colCount } = M.read(table);
  const of = (c, name) => (c.el ? M.formatBorder(M.sidesOf(c.el)[name]) : null);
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

const SPECS = ["grid", "outside", "inside", "none", "top", "bottom", "left", "right"];
const OPERATIONS = [
  ["insertRow", (r, s) => [s, r.pick(["above", "below"])]],
  ["insertColumn", (r, s) => [s, r.pick(["left", "right"])]],
  ["deleteRows", (r, s) => [s]],
  ["deleteColumns", (r, s) => [s]],
  ["merge", (r, s) => [s]],
  ["split", (r, s) => (r.chance(0.3) ? [s] : [{ ...s, bottom: s.top, right: s.left },
    r.int(1, 3), r.int(1, 3)])],
  ["shading", (r, s) => [r.pick([s, null]), r.pick(["#ffee00", "none", "rgb(1, 2, 3)"])]],
  ["borders", (r, s) => [r.pick([s, null]), { preset: r.pick(SPECS), width: r.pick([0.5, 1, 6]),
    style: r.pick(["solid", "dotted", "double"]), color: "#336699" }]],
  ["columnWidth", (r, s) => [s, r.int(5, 60), r.pick(["px", "%"])]],
  ["tableWidth", (r) => r.pick([[r.int(20, 100), "%"], [r.int(200, 900), "px"]])],
  ["distributeColumns", (r, s) => [r.pick([s, null])]],
  ["rowHeight", (r, s) => [s, r.pick([20, 55, null])]],
  ["headerRow", (r, s) => [r.pick([s, null])]],
  ["headerCell", (r, s) => [s]],
  ["position", (r) => [r.pick(["left", "center", "right"])]],
  ["cellPadding", (r, s) => [r.pick([s, null]), r.pick([0, 1.5, 6])]],
  ["align", (r, s) => [s, r.pick(["left", "center", "right", "justify", null])]],
  ["valign", (r, s) => [s, r.pick(["top", "middle", "bottom", null])]],
  ["preset", (r) => [r.pick(T.presets())]],
];

// Rows whose cells do not add up to the table, and cells without a width or with two.
function brokenWidths(table) {
  const { grid, colCount } = M.read(table);
  const whole = M.sizeOf(table, "width");
  const out = [];
  const sums = grid.map((row, r) => {
    let sum = 0;
    const units = new Set();
    for (const c of new Set(row)) {
      const attribute = M.parseSize(c.el.getAttribute("width"));
      const css = M.parseSize(M.getStyle(c.el, "width"));
      if (!css || attribute?.v !== css.v || attribute.u !== css.u) out.push(`cell ${r},${c.col}`);
      sum += css?.v ?? 0;
      units.add(css?.u);
    }
    if (units.size !== 1) out.push(`row ${r}: units ${[...units]}`);
    return { sum, unit: [...units][0] };
  });
  for (const { sum, unit } of sums) {
    const want = unit === "%" ? 100 : whole?.v ?? sums[0].sum;
    // Every cell in % is rounded to two digits.
    const slack = unit === "%" ? 0.05 + colCount * 0.01 : 0;
    if (Math.abs(sum - want) > slack) out.push(`sum ${sum}${unit}, table ${whole?.v}${whole?.u}`);
    if (unit === "px" && whole?.u === "%") out.push("px in a % table");
  }
  return out;
}

const DELETES = ["deleteRows", "deleteColumns"];

// The words of the cells that lie wholly in the deleted rows or columns.
function deletedWords({ cells }, name, box) {
  const inside = (c) => (name === "deleteRows"
    ? c.row >= box.top && c.row + c.rowspan - 1 <= box.bottom
    : c.col >= box.left && c.col + c.colspan - 1 <= box.right);
  return cells.filter((c) => c.el && inside(c)).flatMap((c) => wordsOf(c.el));
}

test("150 random sequences of 30 operations keep every table sound", () => {
  const rng = generator(20261224);
  const counts = new Map(OPERATIONS.map(([name]) => [name, 0]));
  const reasons = {};
  let checked = 0;
  for (let run = 0; run < 150; run += 1) {
    // Half of the tables come from elsewhere; those are measured, as the caller does it.
    const foreign = run % 2 === 1;
    const table = foreign ? rng.pick([nativeTable, foreignTable])(rng) : randomTable(rng);
    for (const td of table.querySelectorAll("td")) {
      if (!td.querySelector("table, p, b") && rng.chance(0.6)) td.replaceChildren(word());
    }
    const history = [table.outerHTML];
    for (let step = 0; step < 30; step += 1) {
      const [name, args] = rng.pick(OPERATIONS);
      const seen = M.read(table);
      const list = args(rng, selection(rng, table));
      const measured = seen.grid[0].map(() => rng.int(30, 200));
      const opts = foreign || rng.chance(0.5) ? { measured } : undefined;
      // split without numbers: the two places stay empty.
      if (name === "split" && list.length === 1) list.push(undefined, undefined);
      const before = table.outerHTML;
      const words = wordsOf(table);
      const gone = DELETES.includes(name) ? deletedWords(seen, name, list[0]) : [];
      history.push(`${name} ${JSON.stringify([...list, opts])}`);
      const where = () => `run ${run}\n${history.join("\n")}\n${table.outerHTML}`;
      const result = T[name](table, ...list, opts);
      if (!result.ok) {
        reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
        assert.equal(table.outerHTML, before, where());
        continue;
      }
      checked += 1;
      counts.set(name, counts.get(name) + 1);
      const model = M.read(table);
      assert.deepEqual(M.validate(model), [], where());
      const { caret, selection: box } = result;
      assert.ok(model.grid[caret.row]?.[caret.col], where());
      if (box) assert.ok(box.bottom < model.rowCount && box.right < model.colCount, where());
      const html = table.outerHTML;
      assert.doesNotMatch(html, /<t[dh](\s[^>]*)?><\/t[dh]>/, where());
      const errors = CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error");
      assert.deepEqual(errors, [], where());
      assert.equal(CS.sanitize.clean(html, { window }).html, html, where());
      assert.deepEqual(brokenLines(table), [], where());
      assert.deepEqual(brokenWidths(table), [], where());
      assert.deepEqual([...wordsOf(table), ...gone].sort(), words, where());
      T.normalize(table);
      assert.equal(table.outerHTML, html, where());
    }
  }
  console.log(`property: ${checked} operations checked, refused ${JSON.stringify(reasons)}`);
  for (const [name, count] of counts) assert.ok(count > 30, `${name} ran only ${count} times`);
});

for (const [rows, cols, limit] of [[50, 20, 200], [100, 50, 500]]) {
  test(`every operation on ${rows * cols} cells stays within a calibrated limit (${limit} ms on a free machine)`, () => {
    const base = tableOf(T.create(window.document, { rows, cols, widthPx: 2000, font: FONT }));
    T.merge(base, { top: 10, left: 3, bottom: 12, right: 5 });
    const one = { top: 25, left: 10, bottom: 25, right: 10 };
    const block = { top: 20, left: 5, bottom: 29, right: 14 };
    const cases = [
      ["normalize"],
      ["insertRow", one, "below"], ["insertColumn", one, "right"], ["deleteRows", block],
      ["deleteColumns", block], ["merge", block], ["split", one, 3, 3], ["shading", null, "red"],
      ["borders", null, { preset: "grid", width: 1 }], ["columnWidth", one, 80],
      ["tableWidth", 900], ["distributeColumns", null], ["rowHeight", null, 20],
      ["headerRow", null], ["headerCell", block], ["position", "center"],
      ["cellPadding", null, 3], ["align", null, "right"], ["valign", null, "top"],
      ...T.presets().map((name) => ["preset", name]),
    ];
    const slowBefore = calibrate(window);
    const times = [];
    const timed = (name, work) => {
      const start = performance.now();
      const result = work();
      times.push([name, performance.now() - start]);
      return result;
    };
    for (const [name, ...args] of cases) {
      const table = tableOf(base.outerHTML);
      const label = name === "preset" ? `preset ${args[0]}` : name;
      assert.equal(timed(label, () => T[name](table, ...args)).ok, true, label);
    }
    // A table from elsewhere has every cell still to be written.
    const foreign = tableOf(`<table border="1" width="100%">${`<tr>${"<td>a</td>".repeat(cols)}</tr>`
      .repeat(rows)}</table>`);
    timed("normalize a foreign table", () => T.normalize(foreign));
    timed("create", () => T.create(window.document, { rows, cols, widthPx: 2000, font: FONT }));
    console.log(`${rows * cols} cells, ms: ${times.map(([n, ms]) => `${n} ${ms.toFixed(0)}`)
      .join(", ")}`);
    // the limit of the name, or that many calibration rounds where the machine is slower now
    const allowed = limitOf(limit, limit / 12, slowBefore, calibrate(window));
    console.log(`limit ${allowed.toFixed(0)} ms (calibration before ${slowBefore.toFixed(1)} ms)`);
    for (const [name, ms] of times) assert.ok(ms < allowed, `${name}: ${ms.toFixed(0)} ms, limit ${allowed.toFixed(0)} ms`);
  });
}
