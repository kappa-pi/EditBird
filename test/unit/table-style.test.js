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
import "../../src/engine/table-style.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;
const T = CS.table;
const S = CS.table.style;
const FONT = { family: "Aptos", sizePt: 11, color: "#222222" };

function tableOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body.querySelector("table");
}

const make = (options) => tableOf(T.create(window.document,
  { rows: 4, cols: 3, widthPx: 300, font: FONT, ...options }));
const sel = (top, left, bottom = top, right = left) => ({ top, left, bottom, right });
const cell = (table, row, col) => M.read(table).grid[row][col].el;
const css = (table, row, col, name) => M.getStyle(cell(table, row, col), name);
const fill = (table, row, col) => cell(table, row, col).getAttribute("bgcolor");
const side = (table, row, col, name) => M.formatBorder(M.sidesOf(cell(table, row, col))[name]);
const tags = (table) => Array.from(table.rows,
  (row) => Array.from(row.cells, (c) => c.localName).join(" "));
const column = (table, col) => Array.from({ length: M.read(table).rowCount },
  (_, r) => fill(table, r, col));

function assertClean(table) {
  const html = table.outerHTML;
  const errors = CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error");
  assert.deepEqual(errors, []);
  assert.equal(CS.sanitize.clean(html, { window }).html, html);
  assert.deepEqual(M.validate(M.read(table)), []);
}

test("the built-in styles are valid, apply cleanly and are kept by name", () => {
  assert.equal(S.names().length, 11);
  for (const name of S.names()) {
    assert.deepEqual(S.validate(S.get(name)), [], name);
    const table = make();
    assert.equal(S.apply(table, name).ok, true, name);
    assert.equal(table.getAttribute("data-cs-table-style"), name);
    assert.equal(S.read(table).name, name);
    assertClean(table);
    const html = table.outerHTML;
    assert.equal(S.applyAgain(table).ok, true, name);
    assert.equal(table.outerHTML, html, name);
    S.apply(table, S.get(name));
    assert.equal(table.outerHTML, html, name);
  }
  // A name that is no built-in one, and what get() returns is a copy.
  assert.equal(S.get("toString"), null);
  S.get("Grid").parts.whole.fill = "#ff0000";
  assert.equal(S.get("Grid").parts.whole.fill, undefined);
});

test("header, banding and accent colours are written inline", () => {
  const table = make();
  S.apply(table, "Accent 1 banded");
  assert.deepEqual(tags(table), ["th th th", "td td td", "td td td", "td td td"]);
  assert.deepEqual(column(table, 1), ["#2f5597", "#dae3f3", null, "#dae3f3"]);
  assert.equal(css(table, 0, 1, "background-color"), "#2f5597");
  assert.equal(css(table, 0, 1, "color"), "#ffffff");
  assert.equal(css(table, 0, 1, "font-weight"), "bold");
  assert.equal(css(table, 1, 0, "font-weight"), "bold");
  assert.equal(css(table, 1, 1, "font-weight"), null);
  assert.equal(css(table, 1, 1, "color"), null, "the style sets none: the colour of the message");
  assert.equal(side(table, 2, 1, "left"), "0.5pt solid #8eaadb");
});

test("total row, lines by part and column bands", () => {
  const table = make({ cols: 4 });
  S.apply(table, "List");
  assert.equal(side(table, 0, 0, "bottom"), "1pt solid #000000");
  assert.equal(side(table, 1, 0, "top"), "1pt solid #000000");
  assert.equal(side(table, 3, 2, "top"), "1pt solid #000000");
  assert.equal(side(table, 1, 1, "bottom"), "0.5pt solid #bfbfbf");
  assert.equal(side(table, 1, 1, "left"), "none");
  assert.equal(css(table, 3, 2, "font-weight"), "bold");
  S.apply(table, "Banded columns");
  assert.deepEqual([0, 1, 2, 3].map((c) => fill(table, 2, c)), ["#f2f2f2", null, "#f2f2f2", null]);
  assert.equal(side(table, 3, 2, "top"), "0.5pt solid #bfbfbf");
  assert.equal(css(table, 3, 2, "font-weight"), null);
  assertClean(table);
});

const CUSTOM = {
  name: "Mine", header: false, total: true, firstColumn: true, lastColumn: true,
  bandRows: 2, bandCols: 2,
  parts: {
    whole: { borders: { top: { width: 2, color: "#FF0000", style: "dashed" } } },
    band1: { fill: "#eeeeee" },
    band2: { fill: "none" },
    bandCol2: { color: "#0000ff" },
    lastColumn: { bold: false },
    total: { fill: "#cccccc", bold: true },
  },
};

test("a custom style is kept as JSON; bands of two, last column, total", () => {
  const table = make({ rows: 6, cols: 6 });
  assert.equal(S.apply(table, CUSTOM).ok, true);
  assert.ok(table.getAttribute("data-cs-table-style").startsWith("{"));
  assert.equal(S.read(table).parts.whole.borders.top.color, "#ff0000");
  assert.deepEqual(column(table, 1),
    ["#eeeeee", "#eeeeee", null, null, "#eeeeee", "#cccccc"]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((c) => css(table, 0, c, "color")),
    [null, null, null, "#0000ff", "#0000ff", null]);
  assert.equal(css(table, 0, 5, "font-weight"), "normal");
  assert.equal(css(table, 5, 5, "font-weight"), "bold");
  assert.equal(side(table, 0, 2, "top"), "2pt dashed #ff0000");
  assertClean(table);
  const html = table.outerHTML;
  S.applyAgain(table);
  assert.equal(table.outerHTML, html);
});

test("apply again puts banding and header right after rows were added and removed", () => {
  const table = make();
  S.apply(table, "Banded");
  T.insertRow(table, sel(0, 0), "above");
  T.insertRow(table, sel(2, 0), "below");
  S.applyAgain(table);
  assert.deepEqual(column(table, 0), ["#d9d9d9", "#f2f2f2", null, "#f2f2f2", null, "#f2f2f2"]);
  assert.deepEqual(tags(table).map((t) => t.slice(0, 2)), ["th", "td", "td", "td", "td", "td"]);
  assert.equal(css(table, 1, 0, "font-weight"), null);
  assert.equal(css(table, 1, 0, "text-align"), null);
  T.deleteRows(table, sel(0, 0));
  S.applyAgain(table);
  assert.deepEqual(column(table, 0), ["#d9d9d9", "#f2f2f2", null, "#f2f2f2", null]);
  assertClean(table);
});

test("apply again moves the total row and its lines", () => {
  const table = make();
  S.apply(table, "Accent 1 list");
  T.insertRow(table, sel(3, 0), "below");
  S.applyAgain(table);
  assert.equal(css(table, 3, 1, "font-weight"), null);
  assert.equal(side(table, 3, 1, "top"), "0.5pt solid #8eaadb");
  assert.equal(css(table, 4, 1, "font-weight"), "bold");
  assert.equal(side(table, 4, 1, "top"), "1.5pt solid #2f5597");
  assertClean(table);
});

test("what wins: the style where it sets something, else the writer", () => {
  const table = make();
  S.apply(table, "Banded");
  T.shading(table, sel(1, 0), "#ff0000");
  T.shading(table, sel(2, 0), "#ffff00");
  T.shading(table, sel(2, 1), "#d9d9d9");
  M.setStyle(cell(table, 2, 2), { color: "#aa0000", "font-weight": "700" });
  T.align(table, sel(0, 1), "left");
  T.headerCell(table, sel(2, 0), true);
  cell(table, 3, 1).innerHTML = "<b>x</b>";
  S.applyAgain(table);
  assert.equal(fill(table, 1, 0), "#f2f2f2", "the style's fill wins");
  assert.equal(fill(table, 2, 0), "#ffff00", "another fill stays where the style has none");
  assert.equal(fill(table, 2, 1), null, "a colour of the style is taken for the style's");
  assert.equal(css(table, 2, 2, "color"), "#aa0000");
  assert.equal(css(table, 2, 2, "font-weight"), "700");
  assert.equal(css(table, 0, 1, "text-align"), "left");
  assert.equal(cell(table, 2, 0).localName, "th", "a header cell of the writer's own stays");
  assert.equal(cell(table, 3, 1).innerHTML, "<b>x</b>");
  assertClean(table);
  // Another style replaces every line and shading, and takes the old bold and colour along.
  S.apply(table, "Accent 1");
  S.apply(table, "Plain");
  assert.equal(fill(table, 2, 0), null);
  assert.equal(css(table, 0, 0, "color"), null);
  assert.equal(css(table, 0, 0, "font-weight"), null);
  assert.equal(cell(table, 0, 0).localName, "td");
  assert.equal(side(table, 1, 1, "top"), "none");
});

test("a line the style does not name stays through apply again", () => {
  const table = make();
  S.apply(table, { ...S.get("Grid"), name: "No lines", parts: { header: { fill: "#eeeeee" } } });
  assert.doesNotMatch(table.outerHTML, /border-(top|left)|border:/);
  T.borders(table, sel(1, 1), { preset: "outside", color: "#ff0000", width: 1 });
  S.applyAgain(table);
  assert.equal(side(table, 1, 1, "top"), "1pt solid #ff0000");
  assert.equal(side(table, 0, 1, "bottom"), "1pt solid #ff0000");
});

test("clear leaves thin lines, no fill, the header row and the text formats", () => {
  for (const name of S.names()) {
    const table = make();
    cell(table, 1, 1).innerHTML = "<i>text</i>";
    T.align(table, sel(1, 1), "right");
    S.apply(table, name);
    assert.equal(S.clear(table).ok, true, name);
    assert.equal(S.read(table), null);
    assert.doesNotMatch(table.outerHTML, /data-cs|bgcolor|background|color:/, name);
    const first = S.get(name).header ? "th th th" : "td td td";
    assert.deepEqual(tags(table), [first, "td td td", "td td td", "td td td"], name);
    for (const c of M.read(table).cells) {
      assert.equal(M.getStyle(c.el, "border"), "0.5pt solid #000000", name);
      const bold = c.row === 0 && S.get(name).header ? "bold" : null;
      assert.equal(M.getStyle(c.el, "font-weight"), bold, name);
    }
    assert.equal(css(table, 1, 1, "text-align"), "right");
    assert.equal(css(table, 1, 1, "font-family"), "Aptos, Calibri, Arial, Helvetica, sans-serif");
    assert.equal(cell(table, 1, 1).innerHTML, "<i>text</i>");
    assert.deepEqual(M.validate(M.read(table)), []);
  }
  assert.equal(S.clear(make()).reason, "no-style");
  assert.equal(S.applyAgain(make()).reason, "no-style");
});

test("a preset takes a table style off first", () => {
  const table = make();
  S.apply(table, "Accent 1");
  T.preset(table, "grid");
  assert.equal(table.hasAttribute("data-cs-table-style"), false);
  assert.doesNotMatch(table.outerHTML, /#ffffff|bold|bgcolor/);
  assertClean(table);
});

test("one row, one column, merged cells and th from another program", () => {
  const one = make({ rows: 1, cols: 3 });
  S.apply(one, "List");
  assert.deepEqual(tags(one), ["th th th"]);
  assert.equal(side(one, 0, 0, "bottom"), "1pt solid #000000");
  assertClean(one);
  const narrow = make({ rows: 4, cols: 1 });
  S.apply(narrow, "Accent 1 banded");
  assert.deepEqual(column(narrow, 0), ["#2f5597", "#dae3f3", null, "#dae3f3"]);
  assert.equal(css(narrow, 2, 0, "font-weight"), "bold");
  assertClean(narrow);

  const merged = make({ rows: 4, cols: 3 });
  T.merge(merged, sel(0, 0, 1, 0));
  T.merge(merged, sel(1, 1, 2, 2));
  S.apply(merged, "Banded");
  assert.equal(cell(merged, 1, 0).localName, "th");
  assert.equal(fill(merged, 1, 0), "#d9d9d9", "a cell belongs to the row it starts in");
  assert.equal(fill(merged, 2, 2), "#f2f2f2");
  assert.equal(fill(merged, 3, 0), "#f2f2f2");
  assertClean(merged);
  const html = merged.outerHTML;
  S.applyAgain(merged);
  assert.equal(merged.outerHTML, html);

  const foreign = tableOf("<table border=\"1\" width=\"200\"><tr><th>a</th><th>b</th></tr>"
    + "<tr><th>c</th><td>d</td></tr></table>");
  assert.equal(S.apply(foreign, "Accent 2").ok, true);
  assert.deepEqual(tags(foreign), ["th th", "th td"]);
  assert.deepEqual(M.validate(M.read(foreign)), []);
});

test("a style never reaches into a nested table", () => {
  const table = make();
  const inner = "<table style=\"color: #ffffff\"><tbody><tr><th bgcolor=\"#d9d9d9\" "
    + "style=\"font-weight: bold; background-color: #d9d9d9\">x</th></tr></tbody></table>";
  cell(table, 1, 1).innerHTML = inner;
  for (const name of S.names()) {
    S.apply(table, name);
    assert.equal(table.querySelector("table").outerHTML, inner, name);
  }
  S.clear(table);
  assert.equal(table.querySelector("table").outerHTML, inner);
});

test("validate and read refuse what is not a style", () => {
  const good = S.get("Grid");
  const bad = [
    null, [], "Grid", { ...good, name: "" }, { ...good, header: 1 }, { ...good, bandRows: 3 },
    { ...good, extra: 1 }, { ...good, parts: null }, { ...good, parts: { middle: {} } },
    { ...good, parts: { whole: { fill: "red" } } },
    { ...good, parts: { whole: { color: "#fff" } } },
    { ...good, parts: { whole: { bold: "yes" } } },
    { ...good, parts: { whole: { borders: { diagonal: { style: "none" } } } } },
    { ...good, parts: { whole: { borders: { top: { style: "solid", width: 9, color: "#000000" } } } } },
    { ...good, parts: { whole: { borders: { top: { style: "url(x)" } } } } },
    JSON.parse(`{"__proto__": 1, "name": "x"}`),
  ];
  for (const style of bad) assert.notEqual(S.validate(style).length, 0, JSON.stringify(style));
  const table = make();
  const html = table.outerHTML;
  assert.equal(S.apply(table, "nothing").reason, "value");
  assert.equal(S.apply(table, { ...good, header: "no" }).reason, "value");
  assert.equal(table.outerHTML, html);
  for (const text of ["{", "nothing", "{\"name\":1}", `{${" ".repeat(9000)}}`]) {
    table.setAttribute("data-cs-table-style", text);
    assert.equal(S.read(table), null, text.slice(0, 20));
    assert.equal(S.applyAgain(table).reason, "no-style");
  }
});

// ---- random run ------------------------------------------------------------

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

const COLOURS = ["#101010", "#202020", "#303030", "#404040", "#505050"];

function randomStyle(rng) {
  if (rng.chance(0.5)) return S.get(rng.pick(S.names()));
  const border = () => (rng.chance(0.3) ? { style: "none" }
    : { width: rng.pick([0.5, 1, 2.25]), color: rng.pick(COLOURS), style: rng.pick(["solid", "dotted"]) });
  const parts = {};
  for (const name of ["whole", "bandCol1", "bandCol2", "band1", "band2", "firstColumn",
    "lastColumn", "header", "total"]) {
    if (!rng.chance(0.5)) continue;
    const part = {};
    if (rng.chance(0.5)) part.fill = rng.chance(0.1) ? "none" : rng.pick(COLOURS);
    if (rng.chance(0.3)) part.color = rng.pick(COLOURS);
    if (rng.chance(0.3)) part.bold = rng.chance(0.7);
    if (rng.chance(0.5)) {
      part.borders = {};
      for (const side of ["top", "bottom", "left", "right", "insideH", "insideV"]) {
        if (rng.chance(0.3)) part.borders[side] = border();
      }
    }
    parts[name] = part;
  }
  return {
    name: "random", header: rng.chance(0.5), total: rng.chance(0.4),
    firstColumn: rng.chance(0.4), lastColumn: rng.chance(0.4),
    bandRows: rng.pick([0, 1, 2]), bandCols: rng.pick([0, 1, 2]), parts,
  };
}

function randomSelection(rng, table) {
  const { rowCount, colCount } = M.read(table);
  const top = rng.int(0, rowCount - 1);
  const left = rng.int(0, colCount - 1);
  return sel(top, left, rng.chance(0.6) ? top : rng.int(top, rowCount - 1),
    rng.chance(0.6) ? left : rng.int(left, colCount - 1));
}

const OPERATIONS = [
  (rng, t) => T.insertRow(t, randomSelection(rng, t), rng.pick(["above", "below"])),
  (rng, t) => T.insertColumn(t, randomSelection(rng, t), rng.pick(["left", "right"])),
  (rng, t) => T.deleteRows(t, randomSelection(rng, t)),
  (rng, t) => T.deleteColumns(t, randomSelection(rng, t)),
  (rng, t) => T.merge(t, randomSelection(rng, t)),
  (rng, t) => T.split(t, randomSelection(rng, t), rng.pick([1, 2]), 2),
  // Rows in another order, when no cell spans rows.
  (rng, t) => {
    if (M.read(t).cells.some((c) => c.rowspan > 1)) return;
    const body = t.querySelector("tbody");
    body.append(body.children[rng.int(0, body.children.length - 1)]);
  },
];

// Both sides of every inner line say the same.
function assertLines({ grid }, at) {
  const of = (c, name) => M.formatBorder(M.sidesOf(c.el)[name]);
  grid.forEach((row, r) => row.forEach((here, c) => {
    const next = row[c + 1];
    const under = grid[r + 1]?.[c];
    if (next && next !== here) assert.equal(of(here, "right"), of(next, "left"), `${at} v ${r},${c}`);
    if (under && under !== here) {
      assert.equal(of(here, "bottom"), of(under, "top"), `${at} h ${r},${c}`);
    }
  }));
}

// What fill each cell must have, worked out from the style alone.
function expectedFill(model, style, c) {
  const rows = model.rowCount;
  const cols = model.colCount;
  const header = style.header && c.row === 0;
  const total = style.total && !header && c.row + c.rowspan === rows;
  const first = style.firstColumn && c.col === 0;
  const last = style.lastColumn && c.col + c.colspan === cols;
  const order = [style.parts.whole];
  if (!header && !total) {
    let n = 0;
    for (let col = style.firstColumn ? 1 : 0; col < c.col; col += 1) n += 1;
    if (style.bandCols && !first && !last) {
      order.push(style.parts[n % (2 * style.bandCols) < style.bandCols ? "bandCol1" : "bandCol2"]);
    }
    let k = 0;
    for (let row = style.header ? 1 : 0; row < c.row; row += 1) k += 1;
    if (style.bandRows) {
      order.push(style.parts[k % (2 * style.bandRows) < style.bandRows ? "band1" : "band2"]);
    }
  }
  if (first) order.push(style.parts.firstColumn);
  if (last) order.push(style.parts.lastColumn);
  if (header) order.push(style.parts.header);
  if (total) order.push(style.parts.total);
  const fill = order.reduce((found, part) => part?.fill ?? found, undefined);
  return fill === undefined || fill === "none" ? null : fill;
}

test("400 random tables, styles and structure operations keep the banding right", () => {
  let cells = 0;
  let changed = 0;
  let done = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const rng = generator(seed);
    const table = make({ rows: rng.int(1, 6), cols: rng.int(1, 5), font: rng.pick([FONT, undefined]),
      preset: rng.pick(T.presets()) });
    for (let i = rng.int(0, 2); i > 0; i -= 1) T.merge(table, randomSelection(rng, table));
    const style = randomStyle(rng);
    assert.equal(S.apply(table, style).ok, true, `seed ${seed}`);
    for (let i = rng.int(1, 6); i > 0; i -= 1) {
      // A refused operation returns ok false; the row move returns nothing.
      if (rng.pick(OPERATIONS)(rng, table)?.ok) changed += 1;
    }
    assert.equal(S.applyAgain(table).ok, true, `seed ${seed}`);
    const model = M.read(table);
    assert.deepEqual(M.validate(model), [], `seed ${seed}`);
    assert.deepEqual(CS.out.lintHtml(table.outerHTML, { window })
      .filter((f) => f.severity === "error"), [], `seed ${seed}`);
    const kept = S.read(table);
    for (const c of model.cells) {
      const at = `seed ${seed} cell ${c.row},${c.col}`;
      assert.equal(c.el.getAttribute("bgcolor"), expectedFill(model, kept, c), at);
      if (kept.header) assert.equal(c.el.localName, c.row === 0 ? "th" : "td", at);
      cells += 1;
    }
    assertLines(model, `seed ${seed}`);
    const html = table.outerHTML;
    S.applyAgain(table);
    assert.equal(table.outerHTML, html, `seed ${seed} twice`);
    done += 1;
  }
  assert.equal(done, 400);
  assert.ok(cells > 3000 && changed > 500, `${cells} cells, ${changed} operations done`);
});

// ---- what belongs to the style, and what to the writer ---------------------

test("the look of the cells is the style's, what is inside them the writer's", () => {
  const inside = "<b>a</b><span style=\"color: #ff0000; background-color: #ffff00\">b</span>"
    + "<span style=\"font-weight: bold\">c</span><a href=\"https://example.com/\" "
    + "style=\"color: #0563c1\">d</a>";
  const table = make({ rows: 3 });
  for (const c of M.read(table).cells) {
    M.setStyle(c.el, { color: "#aa0000", "font-weight": "bold" });
    c.el.innerHTML = inside;
  }
  const body = () => M.read(table).cells.filter((c) => c.row > 0);
  const look = (name) => body().map((c) => M.getStyle(c.el, name));
  for (const call of [() => S.apply(table, "Accent 1"), () => S.applyAgain(table),
    () => S.apply(table, "Grid"), () => S.apply(table, "Accent 1"), () => S.clear(table)]) {
    assert.equal(call().ok, true);
    assert.ok(look("color").every((v) => v === null));
    assert.ok(look("font-weight").every((v) => v === null));
    assert.ok(body().every((c) => c.el.innerHTML === inside));
  }
});

test("where a style sets a text colour, colours inside the cell go, except on links", () => {
  const table = make({ rows: 2, cols: 1 });
  const inner = "<table><tbody><tr><td><span style=\"color: #ff0000\">n</span></td></tr></tbody></table>";
  cell(table, 0, 0).innerHTML = "<span style=\"color: #000000\">a</span>"
    + "<p style=\"margin-top: 0pt; color: #000000\"><b><font color=\"#000000\">b</font></b></p>"
    + "<span style=\"color: #000000; font-size: 14pt\">c</span>"
    + "<a href=\"https://example.com/\" style=\"color: #0563c1\"><span style=\"color: #0563c1\">d</span></a>"
    + inner;
  const want = "a<p style=\"margin-top: 0pt\"><b>b</b></p><span style=\"font-size: 14pt\">c</span>"
    + "<a href=\"https://example.com/\" style=\"color: #0563c1\"><span style=\"color: #0563c1\">d</span></a>"
    + inner;
  S.apply(table, "Accent 1");
  assert.equal(cell(table, 0, 0).innerHTML, want);
  cell(table, 0, 0).innerHTML = "<span style=\"color: #000000\">a</span>";
  S.applyAgain(table);
  assert.equal(cell(table, 0, 0).innerHTML, "a");
});

test("the first row follows the style; a style without one makes it data again", () => {
  const table = make({ preset: "header" });
  T.align(table, sel(0, 1), "left");
  T.align(table, sel(1, 1), "right");
  S.apply(table, "Accent 1");
  assert.equal(css(table, 0, 1, "text-align"), "left");
  assert.equal(css(table, 0, 0, "text-align"), "center");
  assert.equal(css(table, 1, 1, "text-align"), "right");
  S.apply(table, "Grid");
  assert.deepEqual(tags(table), ["td td td", "td td td", "td td td", "td td td"]);
  assert.doesNotMatch(table.outerHTML, /data-cs-style|bold|center/);
  // The writer's own header row under such a style stays through "apply again".
  T.headerRow(table, null, true);
  S.applyAgain(table);
  assert.equal(tags(table)[0], "th th th");
});

test("a copy of a header cell is no header cell, the writer's own is", () => {
  for (const name of ["Header", "List", "Accent 1"]) {
    const table = make();
    S.apply(table, name);
    T.headerCell(table, sel(2, 0), true);
    // One cell only, with another fill and colour than the style's.
    const copy = cell(table, 0, 1).cloneNode(true);
    M.setStyle(copy, { color: "#aa0000" });
    cell(table, 3, 1).replaceWith(copy);
    S.applyAgain(table);
    assert.deepEqual(tags(table), ["th th th", "td td td", "th td td", "td td td"], name);
    assert.equal(css(table, 3, 1, "text-align"), null);
    T.insertRow(table, sel(0, 0), "above");
    T.preset(table, "none");
    assert.deepEqual(tags(table).slice(0, 2), ["th th th", "td td td"], name);
    assert.doesNotMatch(table.outerHTML, /data-cs/);
  }
});

test("a second apply again changes nothing, whatever the writer did in between", () => {
  for (const name of S.names()) {
    for (let r = 0; r < 4; r += 1) {
      const table = make();
      S.apply(table, name);
      T.shading(table, sel(r, 0), "#123456");
      T.deleteRows(table, sel(0, 0));
      S.applyAgain(table);
      const html = table.outerHTML;
      S.applyAgain(table);
      assert.equal(table.outerHTML, html, `${name} ${r}`);
    }
  }
});

test("the mark holds no name of the writer's and at most 1,500 characters", () => {
  const table = make();
  S.apply(table, { ...S.get("Accent 1"), name: "Offer Example Ltd" });
  assert.equal(table.getAttribute("data-cs-table-style"), "Accent 1");
  S.apply(table, { ...CUSTOM, name: "Offer Example Ltd" });
  assert.doesNotMatch(table.outerHTML, /Offer|name/);
  assert.equal(S.read(table).name, undefined);
  assert.deepEqual(S.validate(S.read(table)), []);
  assert.equal(S.fromText(JSON.stringify({ ...S.read(table), name: "x" })), null);
  const border = { width: 1, color: "#000000", style: "solid" };
  const borders = Object.fromEntries(["top", "bottom", "left", "right", "insideH", "insideV"]
    .map((side) => [side, border]));
  const parts = Object.fromEntries(["whole", "band1", "band2", "header", "total"]
    .map((name) => [name, { fill: "#eeeeee", borders }]));
  const long = { ...S.get("Banded"), name: "Long", parts };
  assert.equal(S.toText(long), null);
  assert.equal(S.apply(table, long).ok, true);
  assert.equal(fill(table, 1, 1), "#eeeeee");
  assert.equal(table.hasAttribute("data-cs-table-style"), false);
  assert.equal(S.applyAgain(table).reason, "no-style");
  assertClean(table);
});

test("the header row keeps the alignment the writer gave its cells", () => {
  const table = make();
  T.align(table, sel(0, 0), "left");
  T.align(table, sel(0, 1), "right");
  for (const name of ["Header", "Accent 1"]) {
    assert.equal(S.apply(table, name).ok, true);
    assert.deepEqual([0, 1, 2].map((c) => css(table, 0, c, "text-align")),
      ["left", "right", "center"], name);
    assert.equal(cell(table, 0, 0).getAttribute("align"), "left");
    assert.equal(cell(table, 0, 1).getAttribute("align"), "right");
    assert.deepEqual(tags(table)[0], "th th th");
    assertClean(table);
  }
  const html = table.outerHTML;
  S.apply(table, "Accent 1");
  assert.equal(table.outerHTML, html);
});
