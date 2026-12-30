/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/island.js";
import "../../src/engine/para.js";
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

function assertClean(table) {
  const html = table.outerHTML;
  const errors = CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error");
  assert.deepEqual(errors, []);
  assert.equal(CS.sanitize.clean(html, { window }).html, html);
  assert.deepEqual(M.validate(M.read(table)), []);
}

// Both sides of every inner line say the same.
function assertLines(table) {
  const { grid, rowCount, colCount } = M.read(table);
  const of = (c, name) => M.formatBorder(M.sidesOf(c.el)[name]);
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const here = grid[r][c];
      const next = grid[r][c + 1];
      const under = grid[r + 1]?.[c];
      if (next && next !== here) assert.equal(of(here, "right"), of(next, "left"), `v ${r},${c}`);
      if (under && under !== here) {
        assert.equal(of(here, "bottom"), of(under, "top"), `h ${r},${c}`);
      }
    }
  }
}

test("a new table follows the output rules and has a paragraph after it", () => {
  const html = T.create(window.document, { rows: 2, cols: 3, widthPx: 500, font: FONT });
  assert.ok(html.endsWith("</table><p><br></p>"));
  const table = tableOf(html);
  assert.equal(table.getAttribute("cellspacing"), "0");
  assert.equal(table.getAttribute("cellpadding"), "4");
  assert.equal(table.getAttribute("width"), "500");
  assert.deepEqual(Array.from(table.querySelectorAll("tr:first-child td"),
    (c) => c.getAttribute("width")), ["167", "166", "167"]);
  for (const td of table.querySelectorAll("td")) {
    assert.equal(td.innerHTML, "<br>");
    assert.match(td.getAttribute("style"), /font-family: Aptos, .*font-size: 11pt/);
    assert.ok(!td.hasAttribute("class"));
  }
  assertClean(table);
  assert.throws(() => T.create(window.document, { rows: 0, cols: 1 }), TypeError);
  assert.throws(() => T.create(window.document, { rows: 1, cols: 1, preset: "x" }), TypeError);
});

test("six presets on a new and on an existing table", () => {
  assert.deepEqual(T.presets(), ["grid", "plain", "header", "banded", "price", "none"]);
  for (const name of T.presets()) {
    const fresh = make({ preset: name });
    assertClean(fresh);
    assertLines(fresh);
    const table = make({ preset: "header" });
    T.merge(table, sel(1, 0, 2, 1));
    assert.equal(T.preset(table, name).ok, true);
    assertClean(table);
    assertLines(table);
  }
  const grid = make({ preset: "grid" });
  assert.equal(css(grid, 1, 1, "border"), "0.5pt solid #000000");
  assert.equal(css(make({ preset: "plain" }), 1, 1, "border"), "none");
  const header = make({ preset: "header" });
  assert.equal(cell(header, 0, 0).localName, "th");
  assert.equal(css(header, 0, 0, "font-weight"), "bold");
  assert.equal(cell(header, 0, 0).getAttribute("bgcolor"), "#d9d9d9");
  const banded = make({ preset: "banded" });
  assert.deepEqual([0, 1, 2].map((r) => cell(banded, r, 0).getAttribute("bgcolor")),
    ["#f2f2f2", null, "#f2f2f2"]);
  const price = make({ preset: "price" });
  assert.equal(css(price, 0, 2, "text-align"), "right");
  assert.equal(css(price, 0, 0, "text-align"), null);
  assert.equal(css(price, 2, 0, "font-weight"), "bold");
  assert.equal(side(price, 2, 0, "top"), "1pt solid #000000");
  assert.equal(side(price, 1, 0, "bottom"), "1pt solid #000000");
  T.preset(price, "none");
  assert.doesNotMatch(price.innerHTML, /border|bgcolor|background/);
  assert.equal(css(price, 0, 2, "text-align"), "right");
  assert.equal(css(price, 2, 0, "font-weight"), "bold");
  assert.equal(T.preset(price, "x").ok, false);
});

test("shading sets and removes colour and bgcolor", () => {
  const table = make();
  assert.equal(T.shading(table, sel(0, 0, 0, 1), "red").ok, true);
  assert.equal(cell(table, 0, 1).getAttribute("bgcolor"), "#ff0000");
  assert.equal(css(table, 0, 1, "background-color"), "#ff0000");
  assert.equal(cell(table, 0, 2).getAttribute("bgcolor"), null);
  assertClean(table);
  T.shading(table, null, "none");
  assert.doesNotMatch(table.outerHTML, /bgcolor|background/);
  assert.equal(T.shading(table, null, "no colour").ok, false);
});

test("shading of a row or the table moves to the cells", () => {
  const table = tableOf("<table bgcolor=\"#111111\"><tbody><tr bgcolor=\"#222222\"><td>a</td>"
    + "<td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>");
  T.shading(table, sel(0, 0), "none");
  assert.equal(table.getAttribute("bgcolor"), null);
  assert.deepEqual(Array.from(table.querySelectorAll("td"), (c) => c.getAttribute("bgcolor")),
    [null, "#222222", "#111111", "#111111"]);
});

test("borders: every preset keeps the neighbours in step", () => {
  for (const preset of ["grid", "outside", "inside", "none", "top", "bottom", "left", "right"]) {
    const table = make({ preset: "plain" });
    T.merge(table, sel(0, 0, 1, 0));
    T.merge(table, sel(2, 1, 2, 2));
    assert.equal(T.borders(table, sel(1, 1), { preset, width: 1.5, style: "dashed",
      color: "#ff0000" }).ok, true, preset);
    assertLines(table);
    assertClean(table);
  }
});

test("borders: presets draw the lines they name", () => {
  const RED = "1pt double #ff0000";
  const spec = { width: 1, style: "double", color: "red" };
  const drawn = (preset) => {
    const table = make({ preset: "plain" });
    T.borders(table, sel(1, 1), { preset, ...spec });
    return ["top", "right", "bottom", "left"].filter((s) => side(table, 1, 1, s) === RED);
  };
  assert.deepEqual(drawn("outside"), ["top", "right", "bottom", "left"]);
  assert.deepEqual(drawn("inside"), []);
  for (const name of ["top", "right", "bottom", "left"]) assert.deepEqual(drawn(name), [name]);
  const table = make({ preset: "plain" });
  T.borders(table, null, { preset: "inside", ...spec });
  assert.equal(side(table, 1, 1, "top"), RED);
  assert.equal(side(table, 0, 0, "top"), "none");
  assert.equal(side(table, 0, 0, "right"), RED);
  T.borders(table, sel(0, 0), { sides: ["right"], style: "none" });
  assert.equal(side(table, 0, 1, "left"), "none");
});

test("borders: a spanning neighbour is one line along its whole side", () => {
  const table = make({ preset: "grid" });
  T.merge(table, sel(0, 0, 2, 0));
  T.borders(table, sel(1, 1), { preset: "left", width: 2.25 });
  assert.equal(side(table, 0, 0, "right"), "2.25pt solid #000000");
  assert.equal(side(table, 2, 1, "left"), "2.25pt solid #000000");
  assertLines(table);
});

test("borders: the width is capped and bad values are refused", () => {
  const table = make();
  T.borders(table, null, { preset: "grid", width: 20 });
  assert.equal(css(table, 0, 0, "border"), "6pt solid #000000");
  for (const spec of [{}, { preset: "x" }, { sides: ["middle"] }, { preset: "grid", width: 0 },
    { preset: "grid", style: "wavy" }, { preset: "grid", color: "x" }]) {
    assert.deepEqual(T.borders(table, null, spec),
      { ok: false, caret: null, selection: null, reason: "value" });
  }
});

test("a border=\"1\" table keeps its look when one side changes", () => {
  const table = tableOf("<table border=\"1\"><tbody><tr><td>a</td><td>b</td></tr></tbody></table>");
  T.borders(table, sel(0, 0), { preset: "top", width: 3 });
  assert.equal(table.getAttribute("border"), null);
  assert.equal(side(table, 0, 0, "top"), "3pt solid #000000");
  assert.equal(side(table, 0, 1, "top"), "0.75pt solid #808080");
});

const widths = (table, row = 0) => Array.from(table.querySelectorAll("tr")[row].children,
  (c) => c.getAttribute("width"));

test("column width in px moves the table width; in % the others give way", () => {
  const table = make();
  T.columnWidth(table, sel(0, 0), 150);
  assert.deepEqual(widths(table, 2), ["150", "100", "100"]);
  assert.equal(table.getAttribute("width"), "350");
  T.columnWidth(table, sel(0, 0), 50, "%");
  assert.deepEqual(widths(table), ["50%", "25%", "25%"]);
  assert.equal(css(table, 0, 0, "width"), "50%");
  assertClean(table);
  assert.equal(T.columnWidth(table, null, 50, "%").ok, false);
  assert.equal(T.columnWidth(table, sel(0, 0), 100, "%").ok, false);
  assert.equal(T.columnWidth(table, sel(0, 0), 0).ok, false);
});

test("table width scales the columns, distribute evens them", () => {
  const table = make();
  T.columnWidth(table, sel(0, 0), 200);
  T.tableWidth(table, 600);
  assert.deepEqual(widths(table), ["300", "150", "150"]);
  assert.equal(css(table, 0, 0, "width"), "300px");
  T.distributeColumns(table, sel(0, 0, 0, 1));
  assert.deepEqual(widths(table), ["225", "225", "150"]);
  T.distributeColumns(table, null);
  assert.deepEqual(widths(table), ["200", "200", "200"]);
  T.tableWidth(table, 100, "%");
  assert.equal(table.getAttribute("width"), "100%");
  assert.deepEqual(widths(table), ["33.33%", "33.34%", "33.33%"]);
  assertClean(table);
});

test("row height goes on the cells of the row, not on spanning ones", () => {
  const table = make();
  T.merge(table, sel(0, 0, 1, 0));
  T.rowHeight(table, sel(0, 1), 40);
  assert.equal(cell(table, 0, 1).getAttribute("height"), "40");
  assert.equal(css(table, 0, 2, "height"), "40px");
  assert.equal(cell(table, 0, 0).getAttribute("height"), null);
  assertClean(table);
  T.rowHeight(table, sel(0, 1), null);
  assert.doesNotMatch(table.outerHTML, /height/);
  assert.equal(T.rowHeight(table, null, -1).ok, false);
});

test("header row and header cell toggle and keep the attributes", () => {
  const table = make();
  cell(table, 0, 0).setAttribute("data-cs-style", "k");
  T.headerRow(table, null);
  assert.equal(table.querySelectorAll("th").length, 3);
  assert.equal(cell(table, 0, 0).getAttribute("data-cs-style"), "k");
  assert.equal(css(table, 0, 0, "text-align"), "center");
  assertClean(table);
  T.headerRow(table, null);
  assert.equal(table.querySelectorAll("th").length, 0);
  assert.doesNotMatch(table.outerHTML, /bold|center/);
  T.headerCell(table, sel(1, 1));
  assert.equal(cell(table, 1, 1).localName, "th");
  assert.equal(table.querySelectorAll("th").length, 1);
  T.headerCell(table, sel(1, 1), true);
  assert.equal(cell(table, 1, 1).localName, "th");
});

test("table position, padding and alignment", () => {
  const table = make();
  for (const [where, left, right] of [["center", "auto", "auto"], ["right", "auto", "0pt"],
    ["left", "0pt", "auto"]]) {
    T.position(table, where);
    assert.equal(table.getAttribute("align"), where === "center" ? "center" : null);
    assert.equal(M.getStyle(table, "margin-left"), left);
    assert.equal(M.getStyle(table, "margin-right"), right);
    assertClean(table);
  }
  T.cellPadding(table, sel(0, 0), 3);
  assert.equal(css(table, 0, 0, "padding"), "3pt");
  assert.equal(css(table, 0, 1, "padding"), "3pt");
  T.cellPadding(table, null, { top: 1, right: 6, bottom: 1, left: 6 });
  assert.equal(css(table, 2, 2, "padding"), "1pt 6pt");
  assert.equal(table.getAttribute("cellpadding"), "8");
  T.align(table, sel(0, 0), "right");
  T.valign(table, sel(0, 0), "middle");
  assert.equal(cell(table, 0, 0).getAttribute("align"), "right");
  assert.equal(css(table, 0, 0, "text-align"), "right");
  assert.equal(cell(table, 0, 0).getAttribute("valign"), "middle");
  assert.equal(css(table, 0, 0, "vertical-align"), "middle");
  assertClean(table);
  T.align(table, sel(0, 0), null);
  T.valign(table, sel(0, 0), null);
  assert.equal(cell(table, 0, 0).getAttribute("align"), null);
  assert.equal(css(table, 0, 0, "vertical-align"), null);
  assert.equal(T.align(table, null, "middle").ok, false);
  assert.equal(T.valign(table, null, "center").ok, false);
  assert.equal(T.cellPadding(table, null, -1).ok, false);
  assert.equal(T.position(table, "top").ok, false);
});

test("a table on the right gets a block that Word reads, and loses it with the place", () => {
  const table = make(), holder = table.ownerDocument.createElement("div");
  holder.append("a", table, "b");
  const lints = () => CS.out.lintTree(holder).filter((f) => f.rule === "table-side").length;
  T.position(table, "right");
  assert.equal(lints(), 1);
  const div = T.seat(table);
  assert.deepEqual([div.outerHTML.slice(0, 24), div.childNodes.length, div.parentNode === holder, lints()], ['<div align="right"><table', 1, true, 0].map((v, i) => (i ? v : v.slice(0, 24))));
  assert.equal(M.getStyle(table, "text-align"), "left");
  assert.equal(T.seat(table), div, "a second time changes nothing");
  assert.equal(T.seatOf(table), div);
  T.position(table, "center");
  assert.equal(T.seat(table), table);
  assert.deepEqual([table.parentNode === holder, holder.childNodes.length], [true, 3]);
  table.removeAttribute("align");
  assert.equal(lints(), 1, "automatic margins alone do not centre it");
  T.seat(table);
  assert.deepEqual([table.getAttribute("align"), lints()], ["center", 0]);
  T.position(table, "right");
  table.setAttribute("align", "right");
  assert.equal(T.seat(table), table, "one that text runs beside");
});

const ONE = "<table><tbody><tr><td>a</td></tr></tbody></table>";
test("only a block that is nothing but the place of a table counts as one", () => {
  for (const attrs of ['align="right" style="color: #ff0000"', 'align="right" id="x"', 'align="center"', ""]) {
    const holder = tableOf(`<section><div ${attrs}>${ONE}</div></section>`).parentNode.parentNode;
    const table = holder.querySelector("table"), read = () => holder.innerHTML.replace(/<table.*<\/table>/, "[]"), before = read();
    assert.equal(T.seatOf(table), table, attrs);
    assert.equal(T.position(table, "left").ok, true);
    T.seat(table);
    // Word keeps the table where such a block puts it, so on the left it gets one of its own
    assert.equal(read(), /"(right|center)"/.test(attrs) ? before.replace("[]", '<div align="left">[]</div>') : before, attrs);
    T.position(table, "right");
    T.seat(table);
    // one that is right-aligned already puts the table there: no second one goes into it
    assert.equal(read(), /"right"/.test(attrs) ? before : before.replace("[]", '<div align="right">[]</div>'), attrs);
    assert.equal(M.getStyle(table, "text-align"), "left", attrs);
  }
});

test("two tables in one right-aligned block stay in it, and each says where its text stands", () => {
  const right = ONE.replace("<table>", '<table style="margin: 0pt 0pt 0pt auto">');
  const holder = tableOf(`<section><div align="right">${right}${right}</div></section>`).closest("section");
  const tables = [...holder.querySelectorAll("table")];
  for (const table of [...tables, ...tables]) assert.equal(T.seat(table), table);
  assert.equal(holder.querySelectorAll("div").length, 1);
  assert.deepEqual(tables.map((t) => M.getStyle(t, "text-align")), ["left", "left"]);
  assert.equal(CS.out.lintTree(holder).filter((f) => f.rule === "table-side").length, 0);
  // a copy of the table alone does not show the block
  const alone = tableOf(`<section>${right}</section>`);
  assert.deepEqual([T.seat(alone, { around: CS.out.sideAround(tables[0]) }) === alone, T.seat(alone).nodeName], [true, "DIV"]);
});

test("a table on the left of a block that is centred or right-aligned gets a block for Word, whatever says the side", () => {
  const LEFT = ONE.replace("<table>", '<table style="margin: 0pt auto 0pt 0pt">');
  for (const [open, close, side] of [['<div align="right" id="k">', "</div>", "left"], ["<center>", "</center>", "left"], ['<div style="text-align: right">', "</div>", "left"], ['<div align="right"><div class="k">', "</div></div>", "left"]]) {
    const holder = tableOf(`<section>${open}${LEFT}${close}</section>`).closest("section"), table = holder.querySelector("table"), read = () => holder.innerHTML.replace(/<table.*<\/table>/, "[]");
    assert.equal(T.seat(table).getAttribute("align"), "left", open);
    assert.equal(read(), `${open}<div align="left">[]</div>${close}`);
    assert.equal(M.getStyle(table, "text-align"), side, "the text stays where the editor and Word show it");
    T.seat(table);
    assert.equal(read(), `${open}<div align="left">[]</div>${close}`, "a second time changes nothing");
    T.position(table, "center");
    T.seat(table);
    assert.equal(read(), `${open}[]${close}`, "in the centre the attribute of the table is enough");
  }
  const alone = tableOf(`<section>${LEFT}</section>`);
  assert.equal(T.seat(alone), alone, "nothing round it puts it elsewhere");
  assert.equal(T.seat(alone, { around: "right" }).getAttribute("align"), "left");
});

test("a row without text gets the height of a line, on the cells that are its own", () => {
  const table = tableOf('<table style="font: 12pt Arial, sans-serif"><tbody><tr><td rowspan="2">a</td><td>b</td></tr><tr><td><br></td></tr><tr><td></td><td></td></tr></tbody></table>');
  assert.deepEqual(T.holdRows(table), { ok: true, reason: null });
  assert.deepEqual([...table.querySelectorAll("td")].map((c) => [c.getAttribute("height"), M.getStyle(c, "height"), c.innerHTML]),
    [[null, null, "a"], [null, null, "b"], ["18", "18px", "<br>"], [null, null, ""], [null, null, ""]]);
  assert.equal(T.holdRows(table).ok, false, "nothing is left to do");
});

test("the height of a row without text counts its lines and the margins of its paragraphs", () => {
  // a line of 12 pt Arial is 18 px; margins that meet count once, the larger one
  for (const [inside, px] of [["<p><br></p>", 18], ['<p style="margin: 6pt 0pt"><br></p>', 34], ['<p style="margin-top: 0pt; margin-bottom: 12pt"><br></p>', 34], ['<p style="margin: 6pt 0pt 12pt"><br></p>', 42],
    ['<p style="margin: 6pt 0pt"><br></p><p style="margin: 6pt 0pt"><br></p>', 61], ['<div style="margin: 10pt 0pt"><p style="margin: 6pt 0pt"><br></p></div>', 45], ['<p style="margin: 1em 0pt -5pt"><br></p>', 34],
    ["<br><br>", 37], ['<p style="margin: 6pt 0pt; font-size: 24pt"><br></p>', 53]]) {
    const table = tableOf(`<table style="font: 12pt Arial, sans-serif"><tbody><tr><td>${inside}</td></tr></tbody></table>`);
    assert.equal(T.holdRows(table).ok, true, inside);
    assert.equal(M.getStyle(table.querySelector("td"), "height"), `${px}px`, inside);
  }
});

test("a table that only the block round it puts on the right stays there until it is moved", () => {
  const read = (holder) => holder.innerHTML.replace(/<table.*?<\/table>/g, "[]");
  for (const css of ["", "margin: 0pt", "margin-top: 6pt; margin-bottom: 0pt", "margin-left: 5.4pt"]) {
    for (const [inner, want] of [["[]", ["[]"]], ["Regards []the end<br>", ["Regards ", "[]", "the end<br>"]]]) {
      const right = (x) => `<div align="right">${x}</div>`;
      const make = () => tableOf(`<section>${right(inner.replace("[]", ONE.replace("<table>", `<table style="${css}">`)))}</section>`).closest("section");
      let holder = make(), table = holder.querySelector("table");
      assert.equal(T.insertRow(table, sel(0, 0), "below").ok, true);
      T.seat(table);
      assert.equal(table.rows.length, 2);
      assert.equal(read(holder), want.map(right).join(""), `${css} | ${inner}`);
      for (const move of [(t) => { T.position(t, "left"); T.seat(t); }, (t) => { T.position(t, "center"); T.seat(t); }, (t) => T.seat(t, { isMoved: true })]) {
        holder = make();
        table = holder.querySelector("table");
        move(table);
        assert.equal(read(holder), want.map((x) => (x === "[]" ? x : right(x))).join(""), `moved: ${css} | ${inner}`);
      }
    }
  }
});

test("what was typed beside a table on the right gets a block of its own", () => {
  const right = (inner) => `<div align="right">${inner}</div>`;
  for (const [inner, want] of [
    ["XY[]", ["XY", "[]"]], ["[]XY", ["[]", "XY"]], ["a <b>b</b>[]c", ["a <b>b</b>", "[]", "c"]], ["[]<br>", ["[]", "<br>"]], [" []\n", ["[]"]],
  ]) {
    const table = tableOf(`<section>${right(inner.replace("[]", ONE))}</section>`), holder = table.closest("section");
    T.position(table, "right");
    const read = () => holder.innerHTML.replace(/<table.*<\/table>/, "[]");
    T.seat(table);
    assert.equal(read(), want.map(right).join(""), inner);
    T.seat(table);
    assert.equal(read(), want.map(right).join(""), "a second time changes nothing");
    T.position(table, "left");
    T.seat(table);
    assert.equal(read(), want.map((x) => (x === "[]" ? x : right(x))).join(""), "and to the left");
  }
});

test("a font that is only a kind goes, with the size the text has without it", () => {
  const cases = [
    ["font-family: sans-serif; font-size: 12.75pt", 12.75, null], ["font-family: sans-serif; font-size: 17px", 12.75, null],
    ["font-family: sans-serif; font-size: 9pt; color: #ff0000", 12.75, "font-size: 9pt; color: #ff0000"],
    ["font-family: sans-serif; font-size: 12.75pt", null, "font-size: 12.75pt"],
    ["font: bold 9pt sans-serif", 12.75, "font-weight: bold; font-size: 9pt"], ["font: 12.75pt sans-serif", 12.75, null],
    ["font: 12pt Arial, sans-serif", 12, "font: 12pt Arial, sans-serif"],
  ];
  for (const [style, shown, want] of cases) {
    const table = tableOf(`<table><tbody><tr><td style="${style}">a</td></tr></tbody></table>`);
    T.plainFont(table, shown);
    assert.equal(table.querySelector("td").getAttribute("style") || null, want, style);
  }
});

test("a block with more in it than the table is no such block", () => {
  for (const [html, found] of [["<table></table>", true], [" <table></table>\n", true], ["x<table></table>", true], ["<table></table><br>", true], ["<table></table><p></p>", false]]) {
    const div = tableOf("<table></table>").ownerDocument.createElement("div");
    div.setAttribute("align", "right");
    div.innerHTML = html;
    assert.equal(T.seatOf(div.querySelector("table")) === div, found, html);
  }
});

test("formatting works on row spans, column spans, a nested table, ragged rows and thead", () => {
  const source = "<table><thead><tr><th colspan=\"2\">h</th><th>i</th></tr></thead><tbody>"
    + "<tr><td rowspan=\"2\">a</td><td><table><tbody><tr><td>x</td></tr></tbody></table></td>"
    + "<td>c</td></tr><tr><td>d</td></tr></tbody></table>";
  const inner = tableOf(source).querySelector("table").outerHTML;
  for (const [op, ...args] of [["shading", "#eeeeee"], ["borders", { preset: "grid" }],
    ["rowHeight", 30], ["align", "center"], ["valign", "top"], ["cellPadding", 2]]) {
    const table = tableOf(source);
    assert.equal(T[op](table, null, ...args).ok, true, op);
    assert.deepEqual(M.validate(M.read(table)), [], op);
    assert.equal(table.querySelector("table").outerHTML, inner, op);
  }
});

test("price list: a cell that reaches into the last row belongs to the total row", () => {
  const table = make({ preset: "grid" });
  T.merge(table, sel(1, 0, 2, 0));
  T.preset(table, "price");
  assert.equal(css(table, 1, 0, "font-weight"), "bold");
  assert.equal(css(table, 1, 1, "font-weight"), null);
  assert.equal(side(table, 1, 0, "top"), "1pt solid #000000");
  assert.equal(side(table, 2, 1, "top"), "1pt solid #000000");
  assert.equal(side(table, 1, 1, "top"), "none");
  assertLines(table);
});

test("formatting calls give back the selection that came in", () => {
  const table = make();
  const box = sel(1, 1, 2, 2);
  assert.deepEqual(T.shading(table, box, "red"),
    { ok: true, caret: { row: 1, col: 1 }, selection: box, reason: null });
  assert.deepEqual(T.headerRow(table, box).selection, box);
  assert.equal(T.headerRow(table, null).selection, null);
  assert.equal(T.position(table, "center").selection, null);
});

test("header off takes away only what header on writes", () => {
  const table = make();
  T.align(table, sel(0, 1), "right");
  M.setStyle(cell(table, 0, 2), { "font-weight": "700" });
  T.headerRow(table, null, true);
  T.headerRow(table, null, false);
  assert.equal(table.querySelectorAll("th").length, 0);
  assert.equal(css(table, 0, 0, "font-weight"), null);
  assert.equal(css(table, 0, 0, "text-align"), null);
  assert.equal(cell(table, 0, 0).getAttribute("align"), null);
  assert.equal(css(table, 0, 1, "text-align"), "right");
  assert.equal(css(table, 0, 2, "font-weight"), "700");
  assert.equal(css(table, 0, 2, "text-align"), null);
  assert.equal(css(table, 0, 1, "font-weight"), null);
});

test("a preset leaves the writer's own header cells, bold and alignment", () => {
  for (const name of T.presets()) {
    const table = make({ preset: "header" });
    T.headerCell(table, sel(1, 0), true);
    T.align(table, sel(1, 1), "center");
    T.valign(table, sel(1, 1), "middle");
    M.setStyle(cell(table, 1, 1), { "font-weight": "bold" });
    T.shading(table, sel(1, 1), "red");
    T.preset(table, name);
    assert.equal(cell(table, 1, 0).localName, "th", name);
    assert.equal(css(table, 1, 1, "font-weight"), "bold", name);
    assert.equal(css(table, 1, 1, "text-align"), "center", name);
    assert.equal(css(table, 1, 1, "vertical-align"), "middle", name);
    assert.equal(cell(table, 1, 1).getAttribute("bgcolor"), null, name);
    // The header row of the preset before goes; "none" takes only its shading.
    const isHeader = name === "header" || name === "none";
    assert.equal(cell(table, 0, 0).localName, isHeader ? "th" : "td", name);
    assert.equal(css(table, 0, 0, "font-weight"), isHeader ? "bold" : null, name);
    assertClean(table);
    assertLines(table);
  }
});

test("a preset resets the text colour of the cells, a new table keeps its font colour", () => {
  for (const name of T.presets()) {
    const table = make({ preset: name, font: { ...FONT, color: "#222222" } });
    assert.equal(css(table, 0, 0, "color"), "#222222", name);
    M.setStyle(cell(table, 0, 0), { color: "#ffffff" });
    cell(table, 1, 1).innerHTML = "<span style=\"color: #ff0000\">x</span>";
    T.preset(table, name);
    assert.ok(M.read(table).cells.every((c) => M.getStyle(c.el, "color") === null), name);
    assert.equal(cell(table, 1, 1).innerHTML, "<span style=\"color: #ff0000\">x</span>");
  }
});
