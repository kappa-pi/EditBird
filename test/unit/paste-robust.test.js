/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Hostile and broken input, the fallback, the size of a large clip.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readClip, runClip } from "../../tools/make-expected.mjs";
import { calibrate, limitOf } from "./calibrate.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";

const { CS } = globalThis;
const { window } = new JSDOM("");

const errors = (html) => CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error");
const run = (clip, mode = "keep") => CS.paste.run(clip, { window, mode });

test("hostile input comes out harmless", () => {
  const html = '<html><head><style><!-- p {background:url(javascript:alert(1)); width:expression(alert(2))} --></style></head><body>'
    + '<p class=MsoNormal onclick="alert(3)" style="width:expression(alert(4));behavior:url(x)">seen'
    + '<script>alert(5)</script><a href="javascript:alert(6)">link</a><img src="javascript:alert(7)" onerror="alert(8)">'
    + '<iframe src="http://example.org/"></iframe><svg onload="alert(9)"></svg></p></body></html>';
  for (const mode of ["keep", "merge", "text"]) {
    const result = run({ html, plain: "<script>alert(10)</script>" }, mode);
    assert.doesNotMatch(result.html, /<script|javascript:|expression|onclick|onerror|onload|<iframe|<svg|behavior/i);
    assert.deepEqual(errors(result.html), []);
  }
});

test("broken clips give something and never throw", async () => {
  const { html } = await readClip("word");
  const start = html.indexOf("<!--StartFragment-->");
  const cut = run({ html: html.slice(0, start + 300), plain: "plain words" });
  assert.match(cut.html, /Heading One Test/);
  const noEnd = run({ html: html.replace("<!--EndFragment-->", ""), plain: "plain words" });
  assert.match(noEnd.html, /after picture/);
  for (const broken of [html.slice(0, html.indexOf("<style>") + 500), "Version:1.0\r\nStartHTML:000"]) {
    const result = run({ html: broken, plain: "plain words" });
    assert.equal(result.html, "plain words");
    assert.deepEqual(result.warnings, [{ id: "fallback", count: 1 }]);
  }
  assert.equal(run({ html: "", plain: "plain words" }).html, "plain words");
  assert.deepEqual(run({ html: "", plain: "" }).warnings, [{ id: "empty", count: 1 }]);
  for (const odd of [undefined, {}, { html: 5 }, { html: "<<<>>><table><td>x" }, { html: "<tr><td>a</td></tr>" },
    { html: "<p>x", rtf: "{\\pict\\pngblip", files: [null, {}] }]) {
    const result = run(odd);
    assert.equal(typeof result.html, "string");
    assert.deepEqual(errors(result.html), []);
  }
  assert.equal(CS.paste.run({ html: "<p>x</p>", plain: "x" }).html, "x");
});

test("an internal error leaves the cleaned fragment and says so", async () => {
  const clip = await readClip("word");
  const { word } = CS.paste;
  CS.paste.word = () => {
    throw new Error("forced");
  };
  try {
    const result = runClip(clip, "keep");
    assert.deepEqual(result.warnings, [{ id: "fallback", count: 1 }]);
    assert.equal(result.source, "word");
    assert.match(result.html, /Heading One Test/);
    assert.doesNotMatch(result.html, /<style|<script|file:|\sclass=/);
    assert.deepEqual(errors(result.html), []);
    assert.equal(result.cells, 7);
  } finally {
    CS.paste.word = word;
  }
});

test("no fallback lets a local path, a class or a picture without address through", () => {
  const names = ["word", "clean"];
  const saved = { word: CS.paste.word, clean: CS.paste.clean.clean };
  const fail = () => {
    throw new Error("forced");
  };
  // Put together here, so that the scrub check finds no path in this file.
  const folder = (separator) => ["C:", "Users", "someone", ""].join(separator);
  const address = `file:///${folder("/")}`;
  const html = `<html><head><meta name=ProgId content=Word.Document></head><body><p class=MsoNormal id=a>see ${folder("\\")}My files\\doc.docx,`
    + ` ${["", "", "server", "share", "b.txt"].join("\\")} and ${address}c.txt at 5:30 on http://example.org/x/y`
    + ` <img width=5 height=5 src="${address}clip_image001.png" alt="${folder("\\")}plan.png" title="${address}y.png">`
    + `<a href="${address}z.docx">link</a></p></body></html>`;
  try {
    for (const name of names) {
      if (name === "word") CS.paste.word = fail;
      else CS.paste.clean.clean = fail;
      const result = run({ html, plain: "p" });
      assert.deepEqual(result.warnings, [{ id: "fallback", count: 1 }]);
      assert.doesNotMatch(result.html, /class=|id=|file:|[a-z]:[\\/](?!\/example)|someone|server|<a/i, name);
      const text = new window.DOMParser().parseFromString(result.html, "text/html").body;
      assert.equal(text.textContent.replace(/\s+/g, " ").trim(),
        "see doc.docx, b.txt and c.txt at 5:30 on http://example.org/x/y link");
      const img = text.querySelector("img");
      assert.match(img.getAttribute("src"), /^data:image\/png/);
      assert.deepEqual([img.alt, img.title], ["plan.png", "y.png"]);
    }
  } finally {
    CS.paste.word = saved.word;
    CS.paste.clean.clean = saved.clean;
  }
});

test("a fallback to plain text shortens local paths too", () => {
  const folder = ["C:", "Users", "someone", ""].join("\\");
  const html = "<html><head><meta name=ProgId content=Word.Document></head><body></body></html>";
  const plain = `see ${folder}plan.docx`;
  const { word } = CS.paste;
  // A clip without content, on the usual way and after an error.
  assert.equal(run({ html, plain }).html, "see plan.docx");
  CS.paste.word = () => {
    throw new Error("forced");
  };
  try {
    assert.equal(run({ html, plain }).html, "see plan.docx");
  } finally {
    CS.paste.word = word;
  }
  // Without the sanitiser the text of the fragment is left.
  const { clean } = CS.sanitize;
  CS.sanitize.clean = () => {
    throw new Error("forced");
  };
  try {
    assert.equal(run({ html: `<p>${plain}</p>` }).html, "see plan.docx");
  } finally {
    CS.sanitize.clean = clean;
  }
});

test("the fallback keeps the table of an Excel clip", async () => {
  const clip = await readClip("excel");
  const { excel } = CS.paste;
  const { clean } = CS.paste.clean;
  const fail = () => {
    throw new Error("forced");
  };
  try {
    CS.paste.excel = fail;
    const formed = runClip(clip, "keep");
    assert.equal(formed.cells, 16);
    assert.deepEqual(errors(formed.html), []);
    CS.paste.clean.clean = fail;
    const bare = runClip(clip, "keep");
    assert.equal(bare.cells, 16);
    assert.match(bare.html, /<table[\s\S]*TitleMerged/);
  } finally {
    CS.paste.excel = excel;
    CS.paste.clean.clean = clean;
  }
});

test("a selection inside one paragraph stays inline", () => {
  const html = "<html><head><style><!-- p.MsoNormal {font-size:12.0pt; margin-bottom:8.0pt} --></style></head><body>"
    + "<p class=MsoNormal><b><!--StartFragment-->part<!--EndFragment--></b></p></body></html>";
  const result = run({ html, plain: "part" });
  assert.doesNotMatch(result.html, /<p|margin/);
  assert.match(result.html, /font-size: 12\.0pt/);
  assert.match(result.html, /<b>part<\/b>/);
});

test("a sheet of 2,011 cells is converted within a calibrated limit (a second on a free machine)", async () => {
  const clip = await readClip("excel");
  const row = /<tr height=19[\s\S]*?<\/tr>/.exec(clip.html)[0];
  clip.html = clip.html.replace(row, () => row.repeat(400));
  runClip(clip, "keep", window);
  const slowBefore = calibrate(window);
  const before = performance.now();
  const result = runClip(clip, "keep", window);
  const took = performance.now() - before;
  const limit = limitOf(1000, 80, slowBefore, calibrate(window));
  console.log(`2,011 cells: ${Math.round(took)} ms, limit ${Math.round(limit)} ms`);
  assert.equal(result.cells, 2011);
  assert.deepEqual(result.warnings, [{ id: "html-size", count: 1 }]);
  const perCell = result.html.length / result.cells;
  assert.ok(perCell < 340, `${Math.round(perCell)} characters per cell`);
  assert.ok(took < limit, `${Math.round(took)} ms, limit ${Math.round(limit)} ms`);
});

test("the size warning comes at the limit of the output rules", () => {
  const large = (html) => CS.out.lintHtml(html, { window }).some((f) => f.rule === "html-size");
  const picture = `<img width="1" height="1" src="data:image/png;base64,${"A".repeat(200000)}">`;
  for (const [text, more] of [["x".repeat(92153), ""], ["x".repeat(92154), ""], ["\u03b1".repeat(46076), ""],
    ["\u03b1".repeat(46077), ""], ["\u20ac".repeat(30800), ""], ["x", picture]]) {
    const result = run({ html: `<p style="margin:0">${text}${more}</p>` });
    assert.equal(result.warnings.some((w) => w.id === "html-size"), large(result.html), String(result.html.length));
  }
});

test("elements nested without end give the text, quickly", () => {
  const timed = (clip, mode) => {
    const before = performance.now();
    const result = run(clip, mode);
    return { ...result, took: performance.now() - before };
  };
  const spans = (n, text) => `<p>${"<span style='color:red'>".repeat(n)}${text}${"</span>".repeat(n)}</p>`;
  const warned = [{ id: "too-deep", count: 1 }];
  const some = timed({ html: spans(150, "x") });
  assert.deepEqual(some.warnings, []);
  assert.match(some.html, /color: #ff0000/);
  const many = timed({ html: `${spans(300, "one &lt;b&gt;")}<table><tr><td>a</td><td>b</td></tr></table>` });
  assert.deepEqual(many.warnings, warned);
  assert.match(many.html, /one &lt;b&gt;<br>a\tb/);
  const deep = timed({ html: `${spans(3000, "one &lt;b&gt;")}<table><tr><td>a</td><td>b</td></tr></table>` });
  assert.deepEqual(deep.warnings, warned);
  assert.match(deep.html, /one &lt;b&gt;<br>a\tb/);
  assert.equal(deep.cells, 2);
  assert.ok(deep.took < 300, `${Math.round(deep.took)} ms`);
  const blocks = timed({ html: `${"<div>".repeat(20000)}x`, plain: "plain\r\n" });
  assert.equal(blocks.html, "plain");
  assert.deepEqual(blocks.warnings, warned);
  assert.ok(blocks.took < 2000, `${Math.round(blocks.took)} ms`);
  assert.deepEqual(timed({ html: spans(3000, "x") }, "text").warnings, []);
  // Open <p>, <td> and <br> tags are not nested.
  assert.deepEqual(run({ html: "<p>a<br>".repeat(1500) }).warnings.filter((w) => w.id === "too-deep"), []);
});

test("tags and comments that are never closed cost no time to speak of", () => {
  for (const unit of ["<a ", "<!--"]) {
    const before = performance.now();
    run({ html: unit.repeat(60000), plain: "p" });
    const took = performance.now() - before;
    assert.ok(took < 1000, `${unit}: ${Math.round(took)} ms`);
  }
});

test("a clip without any text gives its plain text, or says that it is empty", () => {
  const cut = run({ html: "<html xmlns:x='urn:schemas-microsoft-com:office:excel'><body><table><tr><td cla", plain: "a\tb" });
  assert.match(cut.html, /a\tb/);
  assert.deepEqual(cut.warnings, [{ id: "fallback", count: 1 }]);
  // Text that arrived stays, and the caller learns that some did not.
  const half = "<body><!--StartFragment--><table><tr><td>a</td><td";
  assert.deepEqual(run({ html: half, plain: "a\tb" }).warnings, [{ id: "clip-cut", count: 1 }]);
  assert.deepEqual(run({ html: half, plain: "a\tb" }, "text").warnings, []);
  assert.deepEqual(run({ html: "<p>1 &lt; 2</p><p>a < b" }).warnings, []);
  const header = run({ html: "Version:1.0\r\nStartHTML:0000000105\r\nEndHTML:0000000200\r\n" });
  assert.equal(header.html, "");
  assert.deepEqual(header.warnings, [{ id: "empty", count: 1 }]);
});

test("options and clip parts of a wrong type do not cost the text", () => {
  for (const options of [{ keepUrls: true }, { keepUrls: 5 }, { mode: 3 }, { target: "x", mode: "merge" }, { pictureSizes: 7 }]) {
    const result = CS.paste.run({ html: "<p>text</p>", files: "none", rtf: 5 }, { window, ...options });
    assert.match(result.html, />text</);
    assert.deepEqual(result.warnings, []);
  }
});

test("what the sanitiser leaves behind is unwrapped", () => {
  const { html } = run({ html: "<p><a href='javascript:alert(1)'>one</a> <a name=mark>two</a> <a href='https://example.org/'>three</a></p>"
    + "<select><option>four</option></select>" });
  assert.doesNotMatch(html, /<a>|<option/);
  assert.match(html, /one <a name="mark">two<\/a> <a href="https:\/\/example.org\/">three<\/a>/);
});

test("a data-cs-wrap attribute of the clip is not taken for a wrapper", () => {
  const { html, cells } = run({ html: "<table data-cs-wrap=1 style='color:red'><tr><td>a</td><td>b</td></tr></table>" });
  assert.equal(cells, 2);
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /data-cs-wrap/);
});

test("bare rows after <meta> and <link> tags are still a table", () => {
  const { cells } = run({ html: "<meta charset=utf-8><link rel=x href=y><tr><td>a</td><td>b</td></tr>" });
  assert.equal(cells, 2);
});

test("the cells of a clip are counted without running the engine", async () => {
  assert.equal(CS.paste.countCells((await readClip("excel")).html), 16);
  assert.equal(CS.paste.countCells("<TD>a</TD><th\nclass=x>b</th><tdx><thead>"), 2);
  assert.equal(CS.paste.countCells(undefined), 0);
});

test("the elements and cells of a clip are counted in one pass, without what stands in comments", () => {
  const clip = "<!--[if gte mso 9]><xml><x><y></y></x></xml><![endif]--><table><TR><TD>a</TD><th\nclass=x>b</th></tr></table><o:p></o:p>"
    + "<tdx>a < b</tdx><!-- <p> --><p>c</p><!-- never closed <p>";
  assert.deepEqual(CS.paste.countElements(clip), { elements: 7, cells: 2 });
  assert.deepEqual(CS.paste.countElements(undefined), { elements: 0, cells: 0 });
});

test("one single Excel cell is text, not a table", () => {
  const cell = (style, content) => "<html xmlns:x='urn:schemas-microsoft-com:office:excel'><head><meta name=ProgId content=Excel.Sheet>"
    + `<style><!-- td {font-size:11.0pt; font-family:Calibri; color:black; border:none} .a {${style}} --></style></head><body><table>`
    + `<!--StartFragment--><tr height=20><td height=20 class=a width=64>${content}</td></tr><!--EndFragment--></table></body></html>`;
  const plain = run({ html: cell("color:red;font-weight:700;border:.5pt solid windowtext", "one<br>two") });
  assert.match(plain.html, /^<span style="[^"]*">one<br>two<\/span>$/);
  assert.match(plain.html, /color: #ff0000/);
  assert.match(plain.html, /font-weight: 700/);
  assert.match(plain.html, /font-family: Calibri/);
  assert.doesNotMatch(plain.html, /border|width|height/);
  assert.equal(plain.cells, 0);
  assert.doesNotMatch(run({ html: cell("color:white;background:#1F3F7F", "light") }).html, /color/);
  assert.deepEqual(errors(plain.html), []);
});

test("the mark of a table style survives copy and paste when it can be read", () => {
  const { style } = CS.table;
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = CS.table.create(doc, { rows: 2, cols: 2, font: "Aptos" });
  const table = doc.querySelector("table");
  for (const [i, c] of table.querySelectorAll("td").entries()) c.textContent = `cell ${i}`;
  const pasted = () => {
    const { html } = run({ html: `<html><body>${table.outerHTML}</body></html>`, plain: "x" });
    return new window.DOMParser().parseFromString(html, "text/html").querySelector("table");
  };
  for (const look of ["Accent 1", { ...style.get("Accent 2"), name: "Own", total: true }]) {
    style.apply(table, look);
    const again = pasted();
    assert.equal(again.getAttribute("data-cs-table-style"), table.getAttribute("data-cs-table-style"));
    assert.equal(again.rows[0].cells[0].getAttribute("data-cs-style"), "table-header");
    assert.equal(style.applyAgain(again).ok, true);
  }
  for (const text of ["nothing", "{", JSON.stringify(style.get("Accent 2")), "x".repeat(2000)]) {
    table.setAttribute("data-cs-table-style", text);
    assert.equal(pasted().hasAttribute("data-cs-table-style"), false, text.slice(0, 20));
  }
});

test("a fallback keeps to the closed list and brings no mark of a fence", () => {
  const html = '<style>p {color: red}</style><section>one<nobr>two</nobr></section><blockquote type="cite" cite="mid:a@x"><dl><dt>three</dt></dl></blockquote>'
    + '<p><img src="cid:a@x"></p>';
  const parts = [[CS.paste.clean, "boxes"], [CS.paste.officeCss, "createStyles"]];
  for (const [owner, name] of parts) {
    const kept = owner[name];
    owner[name] = () => { throw new Error("broken on purpose"); };
    try {
      const result = run({ html, plain: "" });
      assert.ok(result.warnings.some((w) => w.id === "fallback"), name);
      assert.doesNotMatch(result.html, /<(?:section|nobr|dl|dt)|type=|cite=|cid:/, name);
      assert.match(result.html, /one/);
      assert.match(result.html, /three/);
    } finally {
      owner[name] = kept;
    }
  }
});
