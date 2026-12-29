/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";
import "../../src/engine/check.js";

const { CS } = globalThis;
const { window } = new JSDOM("");

function body(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body;
}

const run = (html, opts) => CS.check.run(body(html), opts);
const ids = (html, opts) => run(html, opts).map((f) => f.id);
const resolve = (root, path) => path.reduce((node, i) => node.childNodes[i], root);
const picture = (length, more = "width=\"10\" height=\"10\"") =>
  `<img src="data:image/png;base64,${"A".repeat(length)}" ${more}>`;

test("a clean message with a styled table and lists has no findings", () => {
  const table = body(CS.table.create(window.document,
    { rows: 3, cols: 3, font: { family: "Calibri", sizePt: 11 } })).querySelector("table");
  CS.table.style.apply(table, "Accent 1 banded");
  const html = "<p style=\"font-family: Aptos, sans-serif; font-size: 11pt\">Hello</p>"
    + `${table.outerHTML}<ul type="disc" style="list-style-type: disc"><li>a</li></ul>`
    + "<ol type=\"i\" style=\"list-style-type: lower-roman\"><li>a</li></ol>";
  // the rows of the new table have no text yet, which is said once
  assert.deepEqual(run(html).map((f) => [f.id, f.path]), [["row-empty", [1]]]);
  assert.deepEqual(run(html.replaceAll("<br>", "a")), []);
});

test("every finding has an id, a severity, a message id and a path to its element", () => {
  const root = body("text <!-- c --> <p>one</p>\n<div><span style=\"font-size: 12px\">x</span></div>");
  const [finding, ...rest] = CS.check.run(root);
  assert.equal(rest.length, 0);
  assert.deepEqual(finding,
    { id: "pt-sizes", severity: "error", path: finding.path, text: "check_pt_sizes" });
  assert.equal(resolve(root, finding.path).localName, "span");
});

test("the check changes nothing", () => {
  const root = body("<table><tr><td style=\"color: red\">a<img src=\"x\"></td></tr></table><ul><li>b</li></ul>");
  const before = root.innerHTML;
  assert.notEqual(CS.check.run(root).length, 0);
  assert.equal(root.innerHTML, before);
});

test("the output rules a recipient would notice, and not the harmless ones", () => {
  const cases = {
    "pt-spacing": "<p style=\"margin: 4px 0px\">x</p>",
    "margin-both": "<p style=\"margin-top: 4pt\">x</p>",
    "box-on-cell": "<div style=\"padding: 4pt\">x</div>",
    "word-ignored": "<div style=\"box-shadow: 0 0 2pt #000000\">x</div>",
    "color-hex": "<p style=\"color: red\">x</p>",
    "img-size": "<img src=\"cid:a\">",
    "address-local": "<a href=\"file:///x\">x</a>",
    "address-mail": "<img width=\"1\" height=\"1\" src=\"mailbox:///invented?number=1\">",
    "ui-markup": "<p contenteditable=\"true\">x</p>",
    "class-format": "<p class=\"MsoNormal\">x</p>",
    "line-height-exact": "<p style=\"line-height: 12pt\">x</p>",
  };
  for (const [id, html] of Object.entries(cases)) assert.ok(ids(html).includes(id), id);
  assert.deepEqual(ids("<p data-cs-work=\"1\" class=\"plain\" style=\"mso-pagination: none\">x</p>"), []);
});

test("a fault of every cell is said once for each table", () => {
  const table = "<table width=\"100\"><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>";
  const found = ids(`<div style="font-family: Arial, sans-serif; font-size: 11pt">${table + table}</div>`);
  for (const id of ["cell-width", "cell-font", "table-attrs"]) {
    assert.equal(found.filter((f) => f === id).length, 2, id);
  }
  assert.equal(found.includes("table-width"), false);
});

test("tables without widths", () => {
  assert.ok(ids("<table><tr><td></td></tr></table>").includes("table-width"));
  assert.ok(!ids("<table style=\"width: 100px\"><tr><td></td></tr></table>").includes("table-width"));
  const cells = (more) => ids("<table><tr><td width=\"50\"></td><td style=\"width: 50px\">"
    + `<table width="40"><tr><td></td></tr></table></td><td${more}></td></tr></table>`);
  assert.ok(!cells(" width=\"9\"").includes("table-width"), "every cell of the table has one");
  assert.ok(cells("").includes("table-width"));
});

test("lists without the pair type and list-style-type", () => {
  const count = (html) => ids(html).filter((id) => id === "list-type").length;
  assert.equal(count("<ul><li>a</li></ul>"), 1);
  assert.equal(count("<ol type=\"a\"><li>a</li></ol>"), 1);
  assert.equal(count("<ul style=\"list-style-type: disc\"><li>a</li></ul>"), 1);
  assert.equal(count("<ol type=\"a\" style=\"list-style-type: upper-alpha\"><li>a</li></ol>"), 1);
  assert.equal(count("<ol type=\"A\" style=\"list-style-type: upper-alpha\"><li>a</li></ol>"), 0);
});

test("a list mark that Word does not know is said once, and not as a list without its type", () => {
  for (const css of ["'– '", "lower-greek"]) {
    const found = ids(`<ul style="list-style-type: ${css}"><li>a</li></ul>`).filter((id) => id.startsWith("list-"));
    assert.deepEqual(found, ["list-marker"], css);
  }
});

test("the style sheet of a quote is said once, at the quote, though quotes are left out", () => {
  const quote = '<blockquote type="cite"><style>@scope { p { color: #ff0000 } }</style><p style="font-size: 9px">x</p>'
    + '<blockquote type="cite"><style>@scope { b { color: #ff0000 } }</style>y</blockquote></blockquote>';
  assert.deepEqual(run(`<p>a</p>${quote}`).map((f) => [f.id, f.severity, f.path]), [["quote-style", "warn", [1]]]);
});

test("fonts outside the safe stacks, each named once", () => {
  const found = run("<p style=\"font-family: 'Comic Sans MS', sans-serif\">a</p>"
    + "<p style=\"font-family: 'Comic Sans MS', sans-serif\">b</p>"
    + "<font face=\"Papyrus, fantasy\">c</font>"
    + "<p style=\"font: 11pt Impact, sans-serif\">d</p>"
    + "<p style=\"font-family: 'Times New Roman', serif\">e</p><p style=\"font-family: monospace\">f</p>")
    .filter((f) => f.id === "font-unsafe");
  assert.deepEqual(found.map((f) => f.value), ["Comic Sans MS", "Papyrus", "Impact"]);
});

test("pictures: bytes of data pictures and widths above 600 px", () => {
  const found = run(picture(400) + picture(1500000)
    + "<img src=\"cid:a\" width=\"601\" height=\"10\">"
    + "<img src=\"cid:b\" width=\"600\" height=\"10\">"
    + "<img src=\"cid:c\" width=\"10\" height=\"10\" style=\"width: 500pt\">");
  assert.deepEqual(found.map((f) => [f.id, f.severity, f.value]), [
    ["picture-data", "info", 300],
    ["picture-data", "warn", 1125000],
    ["picture-wide", "warn", 601],
    ["px-sizes", "error", undefined],
    ["picture-wide", "warn", 667],
  ]);
});

test("the size of the HTML against the clip of Gmail, data pictures not counted", () => {
  const long = (kb) => `<p>${"x".repeat(kb * 1024)}</p>`;
  assert.deepEqual(ids(long(89)), []);
  assert.deepEqual(ids(long(95)), ["html-size"]);
  const [clip] = run(long(103));
  assert.deepEqual([clip.id, clip.severity, clip.path], ["gmail-clip", "error", []]);
  assert.ok(clip.value > 102 * 1024);
  assert.deepEqual(ids(picture(200000)), ["picture-data"]);
  // The quote counts for the size.
  assert.deepEqual(ids(`<blockquote type="cite">${long(103)}</blockquote>`), ["gmail-clip"]);
});

test("quotes, forwarded messages and signatures are left out unless asked for", () => {
  const inside = "<p style=\"color: red; font-family: Impact, sans-serif\">x</p><ul><li></li></ul>";
  const html = `<blockquote type="cite">${inside}</blockquote>`
    + `<div class="moz-signature">${inside}</div>`
    + `<div class="moz-forward-container">${inside}</div>`;
  assert.deepEqual(run(html), []);
  assert.equal(run(html, { skipFenced: false }).length, 7);
});

test("a root that is no body is checked itself", () => {
  const table = body("<table><tr><td></td></tr></table>").querySelector("table");
  const found = CS.check.run(table);
  assert.deepEqual(found.find((f) => f.id === "table-width").path, []);
});

test("thousands of findings side by side have their places, in time that grows with the message", () => {
  const root = body(`<p>${"a<span style=\"font-size: 12px\">b</span><!-- c -->".repeat(8000)}</p>`);
  const start = performance.now();
  const found = CS.check.run(root).filter((f) => f.id === "pt-sizes");
  const ms = performance.now() - start;
  assert.equal(found.length, 8000);
  assert.deepEqual([found[0].path, found[7999].path], [[0, 1], [0, 23998]]);
  assert.ok(ms < 3000, `${ms} ms`);
  const pathOf = CS.check.pathsFrom(root);
  assert.deepEqual([pathOf(root), pathOf(root.firstChild), pathOf(root.firstChild.lastChild)], [[], [0], [0, 23999]]);
});

test("what the paste engine gives has no finding", () => {
  const folder = new URL("../expected/", import.meta.url);
  const files = readdirSync(folder).filter((name) => name.endsWith(".html"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const found = ids(readFileSync(new URL(name, folder), "utf8"));
    assert.deepEqual(found.filter((id) => !/^(html-size|gmail-clip|picture-)/.test(id)), [], name);
  }
});
