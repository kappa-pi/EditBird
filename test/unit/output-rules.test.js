/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import { RULE_SAMPLES } from "./samples.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const lint = (html, options) => CS.out.lintHtml(html, { window, ...options });

const table = (cellAttr, tableAttr = "cellspacing=\"0\" cellpadding=\"0\" "
  + "style=\"border-collapse: collapse\"") =>
  `<table ${tableAttr}><tbody><tr><td ${cellAttr}></td></tr></tbody></table>`;
const SIZED = "width=\"10\" style=\"width: 10px";

// rule id: [severity, HTML that breaks it, HTML that keeps it]
const CASES = {
  "inline-only": ["error", "<style>p { color: red }</style><p>x</p>",
    "<p style=\"color: #ff0000\">x</p>"],
  "class-format": ["error", "<p class=\"MsoNormal\">x</p>", "<pre class=\"moz-quote-pre\">x</pre>"],
  "pt-sizes": ["error", "<span style=\"font-size: 14px\">x</span>",
    "<span style=\"font-size: 10.5pt\">x</span>"],
  "pt-spacing": ["error", "<p style=\"margin: 1em 0\">x</p>",
    "<p style=\"margin: 6pt 0\">x</p>"],
  "pt-borders": ["error", table(`${SIZED}; border: 1px solid #000000"`),
    table(`${SIZED}; border: 1pt solid #000000"`)],
  "px-sizes": ["error", table("width=\"10\" style=\"width: 7pt\""), table(`${SIZED}"`)],
  "margin-blocks": ["error", "<span style=\"margin: 6pt 0pt\">x</span>",
    "<p style=\"margin: 6pt 0pt\">x</p>"],
  "margin-negative": ["error", "<p style=\"margin: 0pt 0pt 0pt -6pt\">x</p>",
    "<p style=\"margin: 0pt; text-indent: -18pt\">x</p>"],
  "margin-both": ["error", "<p style=\"margin-top: 6pt\">x</p>",
    "<p style=\"margin-top: 6pt; margin-bottom: 0pt\">x</p>"],
  "box-on-cell": ["error", "<p style=\"padding: 6pt\">x</p>",
    table(`${SIZED}; padding: 6pt; border-left: 3pt solid #000000"`)],
  "boxes-as-tables": ["error", "<div style=\"border: 1pt solid #000000\">x</div>",
    table(`${SIZED}; border: 1pt solid #000000"`)],
  "table-attrs": ["error", table(`${SIZED}"`, "cellpadding=\"0\""), table(`${SIZED}"`)],
  "cell-width": ["error", table("width=\"10\""), table(`${SIZED}"`)],
  "cell-font": ["warn", "<div style=\"font-family: Arial, sans-serif; font-size: 11pt\"><table><tbody><tr><td>x</td></tr></tbody></table></div>",
    "<table><tbody><tr><td>x</td></tr></tbody></table>"],
  "line-height-word": ["warn", "<p style=\"line-height: 1.15\">x</p>", "<p style=\"line-height: 1.15; mso-line-height-alt: 115%\">x</p>"],
  "line-height-percent": ["warn", "<p style=\"line-height: 115%\">x <span style=\"font-size: 20pt\">y</span></p>",
    "<p style=\"line-height: 115%\">x <span style=\"font-size: 9pt\">y</span></p>"],
  "quote-style": ["warn", "<blockquote type=\"cite\"><style>@scope { p { color: #ff0000 } }</style><p>x</p></blockquote>",
    "<blockquote type=\"cite\"><p>@scope</p></blockquote>"],
  "table-side": ["warn", "<table style=\"margin: 0pt 0pt 0pt auto\"></table>",
    "<div align=\"right\"><table style=\"margin: 0pt 0pt 0pt auto\"></table></div>"],
  "table-held": ["warn", "<div align=\"right\"><table style=\"margin: 0pt auto 0pt 0pt\"></table></div>",
    "<div align=\"right\"><div align=\"left\"><table style=\"margin: 0pt auto 0pt 0pt\"></table></div></div>"],
  "row-empty": ["warn", "<table><tbody><tr><td>x</td></tr><tr><td><br></td></tr></tbody></table>",
    "<table><tbody><tr><td>x</td></tr><tr><td height=\"18\" style=\"height: 18px\"><br></td></tr></tbody></table>"],
  "cell-own-font": ["warn", "<table><tbody><tr><td style=\"font-family: sans-serif; font-size: 12.75pt\">x</td></tr></tbody></table>",
    "<font face=\"sans-serif\"><table><tbody><tr><td style=\"font-family: sans-serif\">x</td></tr></tbody></table></font>"],
  "picture-border": ["warn", "<img width=\"1\" height=\"1\" style=\"border: 1pt solid #000000\">",
    "<img width=\"1\" height=\"1\" style=\"border: none; border-top: 0pt solid #000000\">"],
  "list-marker": ["warn", "<ul style=\"list-style-type: '– '\"><li>x</li></ul>", "<ul style=\"list-style-type: square\"><li>x</li></ul>"],
  "cell-bgcolor": ["error", table(`${SIZED}; background-color: #ff0000"`),
    table(`bgcolor="#ff0000" ${SIZED}; background-color: #ff0000"`)],
  "img-size": ["error", "<img src=\"cid:a@example.com\" style=\"width: 10px\">",
    "<img src=\"cid:a@example.com\" width=\"10\" height=\"10\">"],
  "img-wrap": ["error", "<img width=\"1\" height=\"1\" style=\"float: left\">",
    "<img width=\"1\" height=\"1\" align=\"left\" hspace=\"8\" style=\"float: left\">"],
  "list-start": ["error", "<ol start=\"3\"><li>x</li></ol>",
    "<ol start=\"3\"><li value=\"3\">x</li></ol>"],
  "line-height-exact": ["error", "<p style=\"line-height: 12pt\">x</p>",
    "<p style=\"line-height: 12pt; mso-line-height-rule: exactly\">x</p>"],
  "word-ignored": ["warn", "<img width=\"1\" height=\"1\" style=\"box-shadow: 1px 1px #000000\">",
    "<img width=\"1\" height=\"1\">"],
  "border-max": ["error", table(`${SIZED}; border: 7pt solid #000000"`),
    table(`${SIZED}; border: 6pt solid #000000"`)],
  "font-stack": ["error", "<span style=\"font-family: Times New Roman\">x</span>",
    "<span style=\"font-family: 'Times New Roman', serif\">x</span>"],
  "color-hex": ["error", "<span style=\"color: rgb(255, 0, 0)\">x</span>",
    "<span style=\"color: #FF0000; background-color: transparent\">x</span>"],
  "html-size": ["warn", `<p>${"x".repeat(93000)}</p>`,
    `<img width="1" height="1" src="data:image/png;base64,${"A".repeat(200000)}">`],
  "address-local": ["error", "<img width=\"1\" height=\"1\" src=\"blob:abc\">",
    "<img width=\"1\" height=\"1\" src=\"cid:a@example.com\">"],
  "address-mail": ["error", "<img width=\"1\" height=\"1\" src=\"imap://invented@example.invalid/INBOX/1\">",
    "<a href=\"imap://invented@example.invalid/INBOX/1\">x</a>"],
  "data-cs": ["error", "<p data-cs-work=\"1\">x</p>",
    "<p data-cs-style=\"quote\" data-cs-num=\"1\">x</p>"],
  "mso-only": ["error", "<p style=\"mso-pagination: none\">x</p>",
    "<p style=\"mso-line-height-rule: exactly\">x</p>"],
  "ui-markup": ["error", "<p onclick=\"x()\">x</p>", "<p title=\"onclick\">x</p>"],
};

test("every rule id has a case here", () => {
  assert.deepEqual(Object.keys(CASES).sort(), CS.out.rules().sort());
});

for (const [rule, [severity, bad, good]] of Object.entries(CASES)) {
  test(`${rule} reports the failing sample`, () => {
    const found = lint(bad).filter((f) => f.rule === rule);
    assert.ok(found.length > 0, `no ${rule} finding`);
    assert.equal(found[0].severity, severity);
    assert.ok(found[0].where && found[0].message);
  });
  test(`${rule} accepts the passing sample`, () => {
    assert.deepEqual(lint(good).filter((f) => f.rule === rule), []);
  });
}

for (const [name, html] of Object.entries(RULE_SAMPLES)) {
  test(`sample has no errors: ${name}`, () => {
    const expected = name === "framed picture" ? ["word-ignored", "word-ignored", "picture-border"] : [];
    assert.deepEqual(lint(html).map((f) => f.rule), expected);
  });
}

test("a margin beside a floated picture is accepted", () => {
  const html = "<img width=\"1\" height=\"1\" align=\"left\" hspace=\"8\" "
    + "style=\"float: left; margin: 0pt 6pt\">";
  assert.deepEqual(lint(html), []);
  assert.deepEqual(lint(html.replace("margin: 0pt 6pt", "margin-right: 6pt")), []);
});

test("every text block may have a margin", () => {
  for (const tag of ["div", "pre", "address", "blockquote", "ul", "ol"]) {
    assert.deepEqual(lint(`<${tag} style="margin-top: 6pt; margin-bottom: 0pt">x</${tag}>`), [], tag);
  }
});

test("margin on another block is a warning, not an error", () => {
  const found = lint("<dl style=\"margin: 0pt\"><dd>x</dd></dl>");
  assert.deepEqual(found.map((f) => [f.rule, f.severity]), [["margin-blocks", "warn"]]);
});

test("where names the element", () => {
  const found = lint("<p>a</p><p><span style=\"font-size: 1em\">b</span></p>");
  assert.equal(found[0].where, "body>p[2]>span[1]");
});

test("every rule id is documented", async () => {
  const doc = await readFile(new URL("../../docs/output-rules.md", import.meta.url), "utf8");
  for (const rule of CS.out.rules()) assert.ok(doc.includes(`\`${rule}\``), rule);
});

test("fontStack builds a chain that ends in a generic family", () => {
  assert.equal(CS.out.fontStack("aptos"), "Aptos, Calibri, Arial, Helvetica, sans-serif");
  assert.equal(CS.out.fontStack("Times New Roman"), "'Times New Roman', Times, serif");
  assert.equal(CS.out.fontStack("Consolas"), "Consolas, 'Courier New', monospace");
});

test("fontStack covers every listed font", () => {
  for (const name of ["Aptos", "Calibri", "Cambria", "Arial", "Helvetica", "Verdana", "Tahoma",
    "Trebuchet MS", "Georgia", "Times New Roman", "Garamond", "Courier New", "Consolas",
    "Segoe UI"]) {
    const stack = CS.out.fontStack(name);
    assert.match(stack, /, (serif|sans-serif|monospace)$/, name);
    assert.deepEqual(lint(`<span style="font-family: ${stack}">x</span>`), [], name);
  }
});

test("fontStack gives an unknown name a generic family and quotes spaces", () => {
  assert.equal(CS.out.fontStack("Foo"), "Foo, sans-serif");
  assert.equal(CS.out.fontStack("Foo Bar"), "'Foo Bar', sans-serif");
  assert.equal(CS.out.fontStack("x\"; color: red"), "'x color red', sans-serif");
  assert.equal(CS.out.fontStack(""), "sans-serif");
});

const rules = (html, options) => lint(html, options).map((f) => f.rule);

test("a local address in srcset is found", () => {
  const img = (srcset) => `<img src="cid:a@example.com" width="1" height="1" srcset="${srcset}">`;
  assert.deepEqual(rules(img("file:///tmp/x.png 1x")), ["address-local"]);
  assert.deepEqual(rules(img("https://example.com/a.png 1x,\n BLOB:abc 2x")), ["address-local"]);
  assert.deepEqual(rules(img("https://example.com/a.png?u=file:x 1x, cid:b@example.com 2x")), []);
});

test("a list that starts at 1 is not a restarted list", () => {
  assert.deepEqual(rules("<ol start=\"1\"><li>a</li></ol>"), []);
});

test("a line drawn with one border on hr is accepted", () => {
  assert.deepEqual(rules("<hr style=\"border: none; border-top: 1pt solid #808080\">"), []);
  assert.deepEqual(rules("<p style=\"border-top: 1pt solid #808080\">x</p>"), ["box-on-cell"]);
});

test("a padding of zero is accepted outside cells", () => {
  assert.deepEqual(rules("<p style=\"padding: 0pt; margin: 0pt\">x</p>"), []);
  assert.deepEqual(rules("<div style=\"padding: 0pt 3pt\">x</div>"), ["box-on-cell"]);
});

test("a picture with align needs hspace or vspace", () => {
  const img = (more) => `<img width="1" height="1" align="left" ${more} style="float: left">`;
  assert.deepEqual(rules(img("")), ["img-wrap"]);
  assert.deepEqual(rules(img("hspace=\"0\"")), []);
  assert.deepEqual(rules(img("vspace=\"4\"")), []);
  assert.deepEqual(rules("<img width=\"1\" height=\"1\" align=\"middle\">"), []);
});

for (const [name, open, close] of [
  ["a quote", "<blockquote type=\"cite\">", "</blockquote>"],
  ["the line above a quote", "<div class=\"moz-cite-prefix\">", "</div>"],
  ["a forwarded message", "<div class=\"moz-forward-container\">", "</div>"],
  ["a signature", "<div class=\"moz-signature\">", "</div>"],
]) {
  test(`skipFenced leaves out ${name}`, () => {
    const bad = "<span style=\"font-size: 9px\">x</span>";
    const html = `${open}<div>${bad}</div>${close}`;
    assert.deepEqual(rules(html), []);
    assert.deepEqual(rules(html, { skipFenced: false }), ["pt-sizes"]);
    assert.deepEqual(rules(html + bad), ["pt-sizes"]);
  });
}

test("a class formatted by a quoted style sheet is still an error on own text", () => {
  const html = "<p class=\"note\">x</p><blockquote type=\"cite\"><style>.note { color: red }</style>"
    + "<p class=\"note\">y</p></blockquote>";
  assert.deepEqual(lint(html).map((f) => [f.rule, f.severity]), [["class-format", "error"]]);
});

test("what Word shows of a line spacing, a table, a list and a picture border", () => {
  const cases = {
    "line-height-word": [["<p style=\"line-height: 1.5\">x</p>", 1], ["<p style=\"line-height: 2\">x</p>", 0], ["<p style=\"line-height: 1.0\">x</p>", 0],
      ["<p>a <span style=\"line-height: 1.5\">x</span></p>", 0], ["<ul><li style=\"line-height: .9\">x</li></ul>", 1],
      ["<p style=\"line-height: 150%\">x</p>", 0], ["<p style=\"line-height: 2; mso-line-height-alt: 200%\">x</p>", 0],
      ["<p style=\"line-height: 2; mso-line-height-alt: 150%\">x</p>", 1], ["<p style=\"line-height: 1.5; mso-line-height-alt: 120%\">x</p>", 1],
      ["<p style=\"line-height: 14pt; mso-line-height-rule: exactly; mso-line-height-alt: 150%\">x</p>", 1], ["<p style=\"mso-line-height-alt: 150%\">x</p>", 1],
      ["<p style=\"line-height: 1.5; mso-line-height-rule: exactly\">x</p>", 0], ["<p style=\"line-height: 1.5; mso-line-height-rule: exactly; mso-line-height-alt: 150%\">x</p>", 1],
      ["<p style=\"font: 11pt/1.5 Arial, sans-serif\">x</p>", 1], ["<p style=\"font: 11pt/2 Arial, sans-serif\">x</p>", 0],
      ["<p style=\"font: 11pt Arial, sans-serif\">x</p>", 0], ["<p style=\"font: 11pt/1.5 Arial, sans-serif; mso-line-height-alt: 150%\">x</p>", 0],
      ["<p style=\"line-height: 1.5; font: 11pt Arial, sans-serif\">x</p>", 0]],
    "mso-only": [["<p style=\"line-height: 1.5; mso-line-height-alt: 150%\">x</p>", 0]],
    "cell-own-font": [["<table><tbody><tr><td style=\"font: 12.75pt sans-serif\">x</td></tr></tbody></table>", 1],
      ["<table><tbody><tr><td style=\"font: 12pt Arial, sans-serif\">x</td></tr></tbody></table>", 0]],
    "table-side": [["<table style=\"margin-left: auto; margin-right: auto\"></table>", 1], ["<table align=\"center\" style=\"margin: 0pt auto\"></table>", 0],
      ["<center><table style=\"margin: auto\"></table></center>", 0], ["<table style=\"margin: 0pt auto 0pt 0pt\"></table>", 0],
      ["<table align=\"right\" style=\"margin-left: auto\"></table>", 0],
      // what is said nearest to the table counts, by an attribute or by text-align
      ["<div align=\"right\"><div><table style=\"margin-left: auto\"></table></div></div>", 0], ["<div style=\"text-align: right\"><table style=\"margin-left: auto\"></table></div>", 0],
      ["<div align=\"right\"><div align=\"center\"><table style=\"margin-left: auto\"></table></div></div>", 1],
      ["<div align=\"right\"><table><tbody><tr><td><table style=\"margin-left: auto\"></table></td></tr></tbody></table></div>", 1]],
    "table-held": [["<table style=\"margin-right: auto\"></table>", 0], ["<div align=\"right\"><table></table></div>", 0], ["<div align=\"right\"><table align=\"left\" style=\"margin-right: auto\"></table></div>", 0],
      ["<center><table style=\"margin-right: auto\"></table></center>", 1], ["<div style=\"text-align: right\"><table style=\"margin: 0pt auto 0pt 0pt\"></table></div>", 1],
      ["<table><tbody><tr><td align=\"right\"><table style=\"margin-right: auto\"></table></td></tr></tbody></table>", 1],
      ["<div align=\"right\"><table align=\"center\" style=\"margin: 0pt auto\"></table></div>", 0],
      // a header cell is centred, whatever its row or table says, unless it says a side itself
      ...["", " class=\"k\""].map((attrs) => [`<table><tbody><tr align="left"><th${attrs}><table style="margin-right: auto"></table></th></tr></tbody></table>`, 1]),
      ...["<th align=\"left\">", "<th style=\"text-align: left\">", "<th><div align=\"left\">", "<td>"].map((open) => [`<table style="text-align: left"><tbody><tr>${open}<table style="margin-right: auto"></table></tr></tbody></table>`, 0])],
    // one finding for a table, whatever the number of its rows; a row is only as low here as in Word when no line is in it
    "row-empty": [["<table><tbody><tr><td><br></td></tr><tr><td><p> <br></p></td><td></td></tr></tbody></table>", 1], ["<table><tbody><tr><td></td></tr></tbody></table>", 0],
      ["<table><tbody><tr><td><br></td><td>x</td></tr></tbody></table>", 0], ["<table><tbody><tr><td>\u00a0<br></td></tr></tbody></table>", 0], ["<table><tbody><tr height=\"20\"><td><br></td></tr></tbody></table>", 0],
      ["<table><tbody><tr><td><br></td><td><img></td></tr></tbody></table>", 0], ["<table><tbody><tr style=\"display: none\"><td><br></td></tr></tbody></table>", 0],
      ["<table><tbody><tr><td rowspan=\"2\"><br></td></tr><tr></tr></tbody></table>", 0]],
    "list-marker": [["<ol style=\"list-style-type: lower-greek\"><li>x</li></ol>", 1], ["<ol style=\"list-style-type: upper-roman\"><li>x</li></ol>", 0],
      ["<ul><li>x</li></ul>", 0], ["<ul style=\"list-style: lower-greek\"><li>x</li></ul>", 1], ["<ul style=\"list-style: '– '\"><li>x</li></ul>", 1],
      ["<ul style=\"list-style: square inside\"><li>x</li></ul>", 0], ["<ul style=\"list-style: none\"><li>x</li></ul>", 0],
      ["<ul style=\"list-style: lower-greek; list-style-type: disc\"><li>x</li></ul>", 0], ["<ul><li style=\"list-style-type: lower-greek\">x</li></ul>", 1]],
    "picture-border": [["<img style=\"border-left: 2pt dotted #000000\">", 1], ["<img border=\"0\">", 0], ["<img style=\"border: 0\">", 0],
      ["<img border=\"3\">", 1], ["<img border=\"1\" style=\"border-color: #c00000\">", 1], ["<a href=\"https://example.com/\"><img border=\"2\"></a>", 1],
      ["<img border=\"3\" style=\"border: none\">", 0], ["<img border=\"3\" style=\"border-style: none\">", 0], ["<img border=\"3\" style=\"border: 0\">", 0],
      // one that is not seen
      ["<img style=\"border: 1pt solid transparent\">", 0], ["<img style=\"border: 1pt solid #000000; border-color: transparent\">", 0],
      ["<img border=\"3\" style=\"border-color: transparent\">", 0], ["<img style=\"border-left: 1pt solid rgba(0, 0, 0, 0)\">", 0],
      ["<img style=\"border: 1pt solid transparent; border-top-color: #c00000\">", 1], ["<img border=\"3\" style=\"border-top-color: transparent\">", 1],
      ["<img style=\"border: 1pt solid; border-color: transparent #c00000\">", 1], ["<img style=\"border: 1pt solid transparent; border: 1pt solid\">", 1],
      ["<img style=\"border: 1pt solid rgba(255, 0, 0)\">", 1]],
    "cell-font": [["<table><tbody><tr><td><p style=\"font-size: 9pt\">x</p></td></tr></tbody></table>", 0],
      ["<div style=\"font-size: 9pt\"><table><tbody><tr><td style=\"font-family: Arial, sans-serif\">x</td></tr></tbody></table></div>", 1],
      ["<div style=\"font-size: 9pt\"><table><tbody><tr><td style=\"font-size: 9pt\">x</td></tr></tbody></table></div>", 0]],
    "quote-style": [["<style>@scope { p { color: #ff0000 } }</style>", 0], ["<blockquote type=\"cite\"><style>p { color: #ff0000 }</style></blockquote>", 0],
      ["<blockquote type=\"cite\"><style>@scope { p { color: #ff0000 } }</style><p style=\"color: #00ff00\">x</p></blockquote>", 0],
      ["<blockquote type=\"cite\"><style>@scope { p { box-shadow: none } a:hover { color: #ff0000 } }</style><p>x <a>y</a></p></blockquote>", 0],
      ["<blockquote type=\"cite\"><style>@scope (.k) { p { box-shadow: none } }</style><p>x</p></blockquote>", 1],
      // the element that holds the sheet is not in its scope; what stands outside does not count
      ...["blockquote { color: #ff0000 }", "body p { color: #ff0000 }", "blockquote p { color: #ff0000 }", "body :scope p { color: #ff0000 }", "p:not(body &, i) { color: #ff0000 }", "p & { color: #ff0000 }", "div :scope { color: #ff0000 }", ".x p { color: #ff0000 }"]
        .map((rule) => [`<div class="x"><blockquote type="cite"><style>@scope { ${rule} }</style><p>x</p></blockquote></div>`, 0]),
      ...[":scope { color: #ff0000 }", ":scope > p { color: #ff0000 }", "> p { color: #ff0000 }", "p:not([a='&']) { color: #ff0000 }",
        "& { color: #ff0000 }", "& p { color: #ff0000 }", "&[type] p { color: #ff0000 }", ":is(:scope) p { color: #ff0000 }", "p:not(& b) { color: #ff0000 }",
        "@media screen { p { color: #ff0000 } }", "@media print, only screen { p { color: #ff0000 } }", "@media all { <!-- b { color: #ff0000 } p { color: #ff0000 } }"]
        .map((rule) => [`<blockquote type="cite"><style>@scope { ${rule} }</style><p>x</p></blockquote>`, 1]),
      // no element of the quote has a rule; the rule behind "<!--" or "-->" in a scope is left out by the mail program
      ...["@media print { p { color: #ff0000 } }", "@media screen and (max-width: 9px) { p { color: #ff0000 } }", "@media not screen { p { color: #ff0000 } }", "@media all { <!-- p { color: #ff0000 } }",
        "<!-- @media screen { p { color: #ff0000 } } -->", "<!-- .k { color: #ff0000 } -->", "<!-- p { color: #ff0000 } -->", "--> p { color: #ff0000 }", "<!-- /* a */ p, p.k { color: #ff0000 } -->"]
        .map((rule) => [`<blockquote type="cite"><style>@scope { ${rule} }</style><p>x</p></blockquote>`, 0]),
      ...["<!-- @font-face { font-family: X } p { color: #ff0000 } -->", "<!-- a { color: #ff0000 } p { color: #ff0000 } -->"]
        .map((rule) => [`<blockquote type="cite"><style><!-- @scope { ${rule} } --></style><p>x</p></blockquote>`, 1]),
      ["<blockquote type=\"cite\"><style>@scope { p { direction: rtl } }</style><p>x</p></blockquote>", 1], ["<blockquote type=\"cite\"><style>@scope { b { direction: rtl } }</style><p><b>x</b></p></blockquote>", 0],
      // a list item of Word names its mark in the sheet
      ["<blockquote type=\"cite\"><style>@scope { @list l0:level1 { mso-level-number-format: bullet } }</style><ul><li style=\"mso-list: l0 level1 lfo1\">x</li></ul></blockquote>", 1],
      ["<blockquote type=\"cite\"><style>@scope { p.k { color: #ff0000 } }</style><ul><li style=\"mso-list: none\">x</li></ul></blockquote>", 0]],
    "line-height-percent": [["<p style=\"line-height: 1.15; mso-line-height-alt: 115%\">x <big>y</big></p>", 0], ["<p style=\"line-height: 115%\">x <big>y</big></p>", 1],
      ["<p style=\"line-height: 115%\">x <big>\u00a0</big></p>", 0], ["<p style=\"line-height: 115%\">x <big style=\"font-size: 12pt\">y</big></p>", 0],
      ["<p style=\"font: 20pt/115% Arial, sans-serif\">x <span style=\"font-size: 14pt\">y</span></p>", 0], ["<p style=\"font: 11pt/115% Arial, sans-serif\">x <font size=\"5\">y</font></p>", 1],
      ["<div style=\"font-size: 20pt\"><p style=\"line-height: 100%\">x <span style=\"font-size: 18pt\">y</span></p></div>", 0], ["<div style=\"line-height: 100%\"><h1>x</h1></div>", 1],
      ["<div style=\"line-height: 100%\"><h1 style=\"line-height: 1; mso-line-height-alt: 100%\">x</h1></div>", 0], ["<p>x <span style=\"line-height: 115%\">a <big>y</big></span></p>", 0],
      ["<p style=\"line-height: 115%\">x <span style=\"font-size: 1rem\">y</span></p>", 0], ["<p style=\"line-height: 115%; font-size: 9pt\">x <span style=\"font-size: 1rem\">y</span></p>", 1]],
  };
  for (const [rule, samples] of Object.entries(cases)) {
    for (const [html, count] of samples) assert.equal(lint(html).filter((f) => f.rule === rule).length, count, `${rule}: ${html}`);
  }
});
