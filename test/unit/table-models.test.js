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
import "../../src/engine/table-models.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const doc = window.document;
const M = CS.tableModel;
const T = CS.table;
const S = CS.table.style;
const Models = CS.table.model;
const FONT = { family: "Times New Roman", sizePt: 11, color: "#222222" };

function tableOf(html) {
  const other = doc.implementation.createHTMLDocument("");
  other.body.innerHTML = html;
  return other.body.querySelector("table");
}

const make = (options) => tableOf(T.create(doc,
  { rows: 4, cols: 3, widthPx: 400, font: FONT, ...options }));
const sel = (top, left, bottom = top, right = left) => ({ top, left, bottom, right });
const cell = (table, row, col) => M.read(table).grid[row][col].el;
// As it comes back from storage.
const stored = (model) => JSON.parse(JSON.stringify(model));
const insert = (model) => Models.insert(doc, stored(model));

// A table with everything the engine writes into one.
function rich(style = "Accent 1 banded") {
  const table = make();
  T.merge(table, sel(1, 0, 2, 0));
  T.merge(table, sel(3, 1, 3, 2));
  T.columnWidth(table, sel(0, 0), 90);
  S.apply(table, style);
  T.shading(table, sel(2, 1), "#ffff00");
  T.borders(table, sel(1, 1), { preset: "outside", color: "#ff0000", width: 1.5 });
  T.align(table, sel(1, 2), "right");
  T.valign(table, sel(1, 2), "middle");
  T.rowHeight(table, sel(3, 0), 30);
  T.position(table, "center");
  T.cellPadding(table, null, { top: 2, right: 4, bottom: 2, left: 4 });
  cell(table, 0, 0).innerHTML = "Total <b>net</b> <a href=\"https://example.com/a?b=1&amp;c=2\">x</a>";
  cell(table, 1, 1).innerHTML = "<p style=\"margin-top: 0pt; margin-bottom: 0pt\">"
    + "<span style=\"font-size: 9pt; color: #ff0000\">1 &lt; 2</span></p>"
    + "<ul style=\"list-style-type: square\" type=\"square\"><li>one</li></ul>";
  return table;
}

test("a saved model inserted again gives the identical table", () => {
  for (const name of [...S.names(), { ...S.get("Grid"), name: "Own", total: true }]) {
    const table = rich(name);
    const before = table.outerHTML;
    const model = Models.save(table, { text: true, name: "Offer" });
    assert.equal(table.outerHTML, before, "save changes nothing");
    assert.deepEqual(Models.validate(stored(model)), []);
    const again = insert(model);
    assert.equal(again.outerHTML, before);
    assert.equal(insert(Models.save(again, { text: true })).outerHTML, before);
    assert.equal(S.applyAgain(again).ok, true);
  }
});

test("without the text the structure, widths, style and cell formats stay", () => {
  const table = rich();
  const model = Models.save(table);
  assert.doesNotMatch(JSON.stringify(model), /Total|example\.com|one/);
  const a = insert(model);
  const b = insert(model);
  assert.equal(a.outerHTML, b.outerHTML);
  assert.equal(S.read(a).name, "Accent 1 banded");
  assert.equal(a.textContent, "");
  const shape = (t) => Array.from(t.querySelectorAll("td, th"), (c) => [c.localName,
    ...["width", "height", "rowspan", "colspan", "bgcolor", "align", "valign", "style"]
      .map((n) => c.getAttribute(n))].join("|"));
  assert.deepEqual(shape(a), shape(table));
  assert.deepEqual(M.validate(M.read(a)), []);
  assert.equal(insert(Models.save(a)).outerHTML, a.outerHTML);
});

test("thead, tfoot, col, caption and a table from another program", () => {
  const table = tableOf("<table border=\"1\" width=\"300\"><caption>Sum</caption>"
    + "<colgroup><col width=\"100\"><col></colgroup>"
    + "<thead><tr bgcolor=\"red\"><th>a</th><th>b</th></tr></thead>"
    + "<tbody><tr><td rowspan=\"2\" style=\"color: rgb(1, 2, 3); position: fixed\">c</td>"
    + "<td id=\"x\" class=\"MsoNormal\" onclick=\"y()\">d<img src=\"cid:1\"></td></tr>"
    + "<tr><td><table><tbody><tr><td>in</td><td>ner</td></tr></tbody></table></td></tr></tbody>"
    + "<tfoot><tr><td colspan=\"2\">e</td></tr></tfoot></table>");
  const model = Models.save(table, { text: true });
  const text = JSON.stringify(model);
  assert.doesNotMatch(text, /position|onclick|MsoNormal|"id"|cid:|img/);
  assert.match(text, /color: #010203/);
  const again = insert(model);
  assert.deepEqual(Array.from(again.children, (c) => c.localName),
    ["caption", "colgroup", "thead", "tbody", "tfoot"]);
  assert.equal(again.querySelectorAll("table").length, 0);
  assert.match(again.textContent, /inner/);
  assert.equal(insert(Models.save(again, { text: true })).outerHTML, again.outerHTML);
  assert.deepEqual(M.validate(M.read(again)), []);
});

test("a changed or made-up model is refused and nothing is built from it", () => {
  const good = stored(Models.save(rich(), { text: true }));
  const broken = [
    null, 5, "<table></table>", [], { ...good, version: 2 }, { ...good, html: "<b>x</b>" },
    { ...good, name: "n".repeat(101) }, { ...good, sections: [] }, { ...good, caption: 1 },
    { ...good, table: [["onload", "x()"]] }, { ...good, table: [["style", "width: 1px; x: y"]] },
    { ...good, table: [["data-cs-table-style", "{\"name\":1}"]] },
    { ...good, cols: new Array(64).fill([]) },
  ];
  const change = (work) => {
    const model = stored(good);
    work(model, model.sections[0].rows[0].cells[0]);
    broken.push(model);
  };
  change((m, c) => { c.tag = "script"; });
  change((m, c) => { c.attrs = [["style", "background-image: url(https://example.com/x.png)"]]; });
  change((m, c) => { c.attrs = [["style", "color: red; color: expression(1)"]]; });
  change((m, c) => { c.attrs = [["bgcolor", "red\" onload=\"x"]]; });
  change((m, c) => { c.attrs = [["width", "1e9"]]; });
  change((m, c) => { c.attrs = [["colspan", "64"]]; });
  change((m, c) => { c.attrs = [["rowspan", "99"]]; });
  change((m, c) => { c.attrs = [["colspan", "2"]]; });
  change((m, c) => { c.content = [["img", [["src", "x"]], []]]; });
  change((m, c) => { c.content = [["a", [["href", "javascript:alert(1)"]], ["x"]]]; });
  change((m, c) => { c.content = [["b", [], "text"]]; });
  change((m, c) => { c.content = [{ innerHTML: "<b>x</b>" }]; });
  change((m, c) => { c.content = ["x".repeat(200001)]; });
  change((m, c) => { c.content = new Array(20001).fill("x"); });
  change((m, c) => {
    for (let i = 0; i < 14; i += 1) c.content = [["span", [], c.content]];
  });
  change((m) => { m.sections[0].rows = new Array(1001).fill(m.sections[0].rows[0]); });
  change((m) => { m.sections.push(m.sections[0], m.sections[0]); m.sections[0].tag = "thead";
    m.sections[1] = { ...m.sections[0] }; });
  broken.push(JSON.parse(JSON.stringify(good).replace("{", "{\"__proto__\":{},")));
  // 63 columns by 100 rows: more slots than a model may have.
  const wide = { attrs: [], cells: new Array(63).fill({ tag: "td", attrs: [], content: [] }) };
  broken.push({ ...good, cols: null, caption: null, table: [],
    sections: [{ tag: "tbody", attrs: [], rows: new Array(100).fill(wide) }] });

  for (const [i, model] of broken.entries()) {
    assert.notEqual(Models.validate(model).length, 0, `model ${i}`);
    assert.throws(() => Models.insert(doc, model), TypeError, `model ${i}`);
  }
  assert.throws(() => Models.save(tableOf("<table></table>")), TypeError);
});

test("text that looks like HTML stays text", () => {
  const table = make({ rows: 1, cols: 1 });
  cell(table, 0, 0).textContent = "<img src=x onerror=alert(1)>";
  const again = insert(Models.save(table, { text: true }));
  assert.equal(again.querySelector("img"), null);
  assert.equal(again.textContent, "<img src=x onerror=alert(1)>");
});

test("a tfoot before the tbody and rows without a row group", () => {
  const table = tableOf("<table width=\"200\"><thead><tr><th>h</th></tr></thead>"
    + "<tfoot><tr><td>f</td></tr></tfoot><tbody><tr><td>b</td></tr></tbody></table>");
  T.normalize(table);
  const again = insert(Models.save(table, { text: true }));
  assert.equal(again.outerHTML, table.outerHTML);
  const loose = tableOf("<table width=\"200\"><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table>");
  loose.replaceChildren(...loose.rows);
  const model = Models.save(loose, { text: true });
  assert.deepEqual(model.sections.map((s) => [s.tag, s.rows.length]), [["tbody", 2]]);
  assert.equal(insert(model).textContent, "ab");
});

const PNG = "data:image/png;base64,iVBORw0KGgo=";

test("pictures: with their data and both sizes, and only with the text", () => {
  const table = make({ rows: 1, cols: 1 });
  cell(table, 0, 0).innerHTML = `a<img src="${PNG}" width="20" height="10" alt="logo">`
    + `<img src="${PNG}" width="20"><img src="cid:x" width="1" height="1">`
    + `<img src="https://example.com/x.png" width="1" height="1">`
    + `<img src="data:image/svg+xml;base64,AAAA" width="1" height="1">b`;
  assert.doesNotMatch(JSON.stringify(Models.save(table)), /img/);
  const model = Models.save(table, { text: true });
  const again = insert(model);
  assert.equal(again.querySelector("td").innerHTML,
    `a<img src="${PNG}" width="20" height="10" alt="logo">b`);
  const change = (node) => {
    const copy = stored(model);
    copy.sections[0].rows[0].cells[0].content = [node];
    assert.notEqual(Models.validate(copy).length, 0, JSON.stringify(node));
  };
  const size = [["width", "1"], ["height", "1"]];
  change(["img", size, []]);
  change(["img", [["src", PNG]], []]);
  change(["img", [["src", PNG], ...size], ["x"]]);
  change(["img", [["src", "https://example.com/x.png"], ...size], []]);
  change(["img", [["src", PNG], ...size, ["onerror", "x()"]], []]);
  // 300 kB for the whole model, with a reason.
  cell(table, 0, 0).innerHTML = `<img src="data:image/png;base64,${"A".repeat(310000)}" width="1" height="1">`;
  assert.throws(() => Models.save(table, { text: true }), /300 kB/);
  assert.equal(Models.validate(Models.save(table)).length, 0);
});

test("values come in the form of the output rules, others are refused", () => {
  const table = tableOf("<table width=\"200\"><tbody><tr><td width=\"200\" "
    + "style=\"color: red; border: 1px solid blue; padding: 4px; font-size: 1cm; "
    + "width: 200px; font-family: '\u03a4\u03b5\u03c7\u03bd\u03b9\u03ba\u03ac', serif\">"
    + "<p style=\"margin-top: 8px; text-indent: -0.25in; color: rgb(1, 2, 3)\">a\u0001b</p>"
    + "<font face=\"\u660e\u671d\" color=\"red\">c</font></td></tr></tbody></table>");
  const model = Models.save(table, { text: true });
  const text = JSON.stringify(model);
  assert.match(text, /color: #ff0000/);
  assert.match(text, /0\.75pt solid #0000ff/);
  assert.match(text, /padding: 3pt/);
  const pasted = tableOf("<table width=\"9\"><tbody><tr><td style=\"font-size: 16.0pt; padding: 0\">x"
    + "</td></tr></tbody></table>");
  assert.match(JSON.stringify(Models.save(pasted, { text: true })), /font-size: 16\.0pt/);
  assert.match(text, /font-size: 28\.35pt/);
  assert.match(text, /margin-top: 6pt; text-indent: -18pt; color: #010203/);
  assert.match(text, /\u03a4\u03b5\u03c7\u03bd\u03b9\u03ba\u03ac/);
  assert.match(text, /\u660e\u671d/);
  assert.match(text, /"ab"/);
  assert.equal(insert(Models.save(insert(model), { text: true })).outerHTML, insert(model).outerHTML);
  const refused = (work) => {
    const copy = stored(model);
    work(copy, copy.sections[0].rows[0].cells[0]);
    assert.notEqual(Models.validate(copy).length, 0, work.toString());
    assert.throws(() => Models.insert(doc, copy), TypeError);
  };
  for (const style of ["color: red", "font-size: 12px", "width: 99999px", "padding: 1in",
    "border: 1px solid #000000", "border: 9pt solid #000000", "width: 200%"]) {
    refused((m, c) => { c.attrs = [["style", style]]; });
  }
  refused((m, c) => { c.attrs = [["width", "99999"]]; });
  refused((m, c) => { c.content = ["a\u0000b"]; });
  refused((m, c) => { c.content = ["a\rb"]; });
  refused((m, c) => { c.content = [["font", [["face", " "]], []]]; });
  refused((m, c) => { c.content = [["a", [["href", "https://example.com/\u0000"]], []]]; });
  refused((m) => { m.sections[0].tag = null; });
  const holes = { ...stored(model), cols: new Array(3) };
  assert.notEqual(Models.validate(holes).length, 0);
  assert.throws(() => Models.insert(doc, holes), /not a short list/);
});

test("a model with a font stack without a generic family is refused with a reason", () => {
  const model = stored(Models.save(make()));
  const attr = model.sections[0].rows[0].cells[0].attrs.find(([name]) => name === "style");
  const good = attr[1];
  for (const bad of ["font-family: Arial", "font: 11pt Arial"]) {
    attr[1] = `${good}; ${bad}`;
    const errors = Models.validate(model);
    assert.equal(Models.reason(errors), "font", bad);
    assert.throws(() => Models.insert(doc, model), TypeError);
  }
  attr[1] = good;
  model.sections[0].rows[0].cells[0].content = [["font", [["face", "Arial"]], ["x"]]];
  assert.equal(Models.reason(Models.validate(model)), "font");
});

test("save() quotes font names with spaces and adds the generic family", () => {
  const table = tableOf("<table width=\"200\" style=\"width: 200px\"><tbody><tr>"
    + "<td style=\"font-family: 'Times New Roman'\"><font face=\"Courier New\">a</font>"
    + "<span style=\"font-family: Foo\">b</span></td></tr></tbody></table>");
  const model = Models.save(table, { text: true });
  assert.deepEqual(Models.validate(model), []);
  const html = insert(model).outerHTML;
  assert.match(html, /font-family: 'Times New Roman', serif/);
  assert.match(html, /face="'Courier New', monospace"/);
  assert.match(html, /font-family: Foo, sans-serif/);
  assert.deepEqual(globalThis.CS.out.lintHtml(html, { window }).filter((f) => f.rule === "font-stack"), []);
  const bare = stored(model);
  const { attrs } = bare.sections[0].rows[0].cells[0];
  attrs.find(([name]) => name === "style")[1] = "width: 200px; font-family: Times New Roman, serif";
  assert.equal(Models.reason(Models.validate(bare)), "font");
});

test("a model of a table without widths is refused with a reason", () => {
  const bare = tableOf("<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>");
  assert.throws(() => Models.save(bare), /a cell has no width/);
  assert.equal(Models.validate(Models.save(bare, { measured: [80, 90] })).length, 0);
  const model = stored(Models.save(make()));
  const { attrs } = model.sections[0].rows[0].cells[0];
  attrs.splice(0, attrs.length, ...attrs.filter(([name]) => name !== "width").map(([name, value]) =>
    [name, name === "style" ? value.replace(/width: [^;]+;?\s*/, "").trim() : value]));
  assert.equal(Models.reason(Models.validate(model)), "width");
  assert.equal(Models.reason(["something else"]), "other");
});

test("a table model keeps a picture whose data address names its file", () => {
  const src = "data:image/png;filename=%CE%B5%20a.png;base64,iVBORw0KGgo=";
  const table = make({ rows: 1, cols: 1 });
  cell(table, 0, 0).innerHTML = `<img src="${src}" width="20" height="10">`;
  const model = Models.save(table, { text: true });
  assert.equal(Models.validate(model).length, 0);
  assert.equal(insert(model).querySelector("img").getAttribute("src"), src);
});
