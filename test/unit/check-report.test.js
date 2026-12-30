/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/char.js";
import "../../src/engine/para.js";
import "../../src/engine/list.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/picture.js";
import "../../src/engine/check.js";
import "../../src/engine/check-report.js";

const { CS } = globalThis;
const R = CS.checkReport;
const { window } = new JSDOM("");
const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

function bodyOf(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc.body;
}
const idsOf = (report) => report.items.map((i) => i.id);

test("one item for each finding, with weight, sentence key, place and counts", () => {
  const body = bodyOf('<p style="font-size: 14px; box-shadow: 1px 1px #000000">a</p>'
    + `<p><img src="file:///tmp/a.png"><img src="blob:x" width="10" height="10"><img src="${PIXEL}"></p>`
    + "<form></form>");
  const before = body.innerHTML;
  const report = R.build(body);
  assert.equal(body.innerHTML, before, "nothing is changed");
  assert.equal(report.items.length, CS.check.run(body).length);
  assert.deepEqual(report.items.map((i) => [i.id, i.weight]), [
    ["pt-sizes", "outlook"], ["word-ignored", "outlook"], ["address-local", "lost"], ["img-size", "outlook"],
    ["address-local", "lost"], ["img-size", "outlook"], ["picture-data", "note"], ["ui-markup", "lost"],
  ]);
  assert.deepEqual(report.counts, {
    items: 8, outlook: 4, gmail: 0, lost: 3, note: 1, signature: 0, fenced: 0,
    bytes: CS.out.messageBytes(before), gmailClip: 102 * 1024,
  });
  assert.deepEqual(report.items[0].path, [0]);
  assert.equal(report.items[0].key, "checkReportPtSizes");
  assert.equal(report.items[2].key, "checkReportAddressLocal");
  for (const item of report.items) assert.ok(R.ids().includes(item.id), item.id);
});

test("the size against Gmail's clip limit", () => {
  const paragraph = `<p>${"x".repeat(1000)}</p>`;
  const near = R.build(bodyOf(paragraph.repeat(95)));
  assert.deepEqual(near.items.map((i) => [i.id, i.weight, i.subs[1], i.fix]), [["html-size", "gmail", 102, null]]);
  const over = R.build(bodyOf(paragraph.repeat(110)));
  assert.deepEqual(over.items.map((i) => [i.id, i.weight, i.subs[0]]), [["gmail-clip", "gmail", 109]]);
  assert.deepEqual(R.build(bodyOf("<p>a</p>")).items, []);
});

test("findings in quotes and forwarded messages are counted, those of the signature listed", () => {
  const body = bodyOf('<p style="font-size: 14px">mine</p>'
    + '<blockquote type="cite"><p style="font-size: 14px">theirs</p><blockquote type="cite">'
    + '<img src="file:///tmp/a.png" width="1" height="1"></blockquote>'
    + '<div class="moz-signature"><p style="font-size: 14px">their signature</p></div></blockquote>'
    + '<div class="moz-signature">x<p style="font-size: 9px">s</p><img src="file:///tmp/logo.png" width="1" height="1"></div>');
  const report = R.build(body);
  assert.deepEqual(report.items.map((i) => [i.id, i.fenced, i.path, i.fix !== null]), [
    ["pt-sizes", false, [0], true], ["pt-sizes", true, [2, 1], false], ["address-local", true, [2, 2], false]]);
  assert.equal(report.counts.signature, 2);
  assert.deepEqual([report.counts.items, report.counts.outlook, report.counts.lost], [3, 2, 1]);
  assert.equal(report.counts.fenced + 3, CS.check.run(body, { skipFenced: false }).length);
  assert.ok(report.counts.fenced >= 3);
});

// Applies every fix a report offers, with a new report after each, and checks again.
function fixAll(html, measured, opts) {
  const body = bodyOf(html);
  const report = R.build(body, opts);
  const seen = new Set();
  for (;;) {
    const item = R.build(body, opts).items.find((i) => i.fix && !seen.has(JSON.stringify(i.fix)));
    if (!item) break;
    seen.add(JSON.stringify(item.fix));
    const copy = JSON.parse(JSON.stringify(item.fix));
    assert.deepEqual(R.applyFix(body, copy, measured?.[copy.needs], opts), { ok: true, reason: null, key: null }, item.id);
  }
  return { report, body, left: idsOf(R.build(body, opts)) };
}

test("a fix takes its finding away: declarations", () => {
  const { report, left } = fixAll('<p style="font-size: 16px; font-family: Segoe UI; margin-top: 4px; '
    + 'margin-bottom: 4px; color: red; line-height: 14pt">a</p>'
    + '<table cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="100" style="width: 100px; border: 1px solid #000000; height: 12pt">b</td></tr></tbody></table>');
  const fixed = ["pt-sizes", "font-stack", "pt-spacing", "color-hex", "line-height-exact", "pt-borders", "px-sizes"];
  for (const id of fixed) assert.ok(report.items.some((i) => i.id === id && i.fix), id);
  assert.deepEqual(left.filter((id) => fixed.includes(id)), []);
});

test("a fix takes its finding away: the colours of borders", () => {
  const { report, body, left } = fixAll('<table cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="100" style="width: 100px; border: 1pt solid red; border-top: 2pt double rgb(1, 2, 3); border-left-color: #abc">b</td>'
    + "</tr></tbody></table>");
  assert.ok(report.items.some((i) => i.id === "color-hex" && i.fix));
  assert.equal(left.includes("color-hex"), false);
  const css = body.querySelector("td").getAttribute("style");
  assert.equal(CS.cssText.getProp(css, "border"), "1pt solid #ff0000");
  assert.equal(CS.cssText.getProp(css, "border-top"), "2pt double #010203");
  assert.equal(CS.cssText.getProp(css, "border-left-color"), "#aabbcc");
});

test("a fix takes its finding away: tables and lists", () => {
  const table = fixAll('<div style="font-size: 9pt"><table bgcolor="#ff0000"><tbody><tr><td bgcolor="#eeeeee">a</td><td>b</td></tr></tbody></table></div>',
    { columns: [100, 120] });
  assert.ok(table.report.items.length >= 4);
  assert.deepEqual(table.left, ["cell-font"], "the font of a cell is not known here");
  const tableFix = table.report.items.find((i) => i.id === "cell-width").fix;
  assert.deepEqual(tableFix, { call: "CS.table.normalize", path: [0, 0], args: [], needs: "columns" });
  assert.equal(table.report.items.find((i) => i.id === "table-width").fix, tableFix, "one fix, said once");

  const list = fixAll('<ul><li>a<ol start="3"><li>b</li></ol></li></ul>'
    + '<ol type="a" style="list-style-type: decimal"><li>c</li></ol>');
  assert.deepEqual(idsOf(list.report).sort(), ["list-start", "list-type", "list-type", "list-type"]);
  assert.deepEqual(list.left, []);
});

test("a fix takes its finding away: what Word shows in another way", () => {
  const cell = (style) => `<td width="100" style="width: 100px; ${style}">a</td>`;
  const table = (style, cells) => `<table cellspacing="0" cellpadding="0" width="200" style="border-collapse: collapse; width: 200px${style}"><tbody><tr>${cells}</tr></tbody></table>`;
  const cases = {
    "line-height-word": ['<p style="line-height: 1.15">a</p>', (b) => b.innerHTML === '<p style="line-height: 1.15; mso-line-height-alt: 115%">a</p>'],
    "line-height-percent": ['<p style="line-height: 115%; margin: 0pt">a <span style="font-size: 20pt">b</span></p>',
      (b) => b.firstChild.getAttribute("style") === "line-height: 1.15; margin: 0pt; mso-line-height-alt: 115%"],
    "table-held": [`<div align="right" lang="en">${table("; margin: 0pt auto 0pt 0pt", cell(""))}</div>`, (b) => /^<div align="right" lang="en"><div align="left"><table [^>]*text-align: left"/.test(b.innerHTML)],
    "table-held in a header cell": [`<table cellspacing="0" cellpadding="0" width="300" style="border-collapse: collapse; width: 300px"><tbody><tr><th width="300" style="width: 300px">${table("; margin: 0pt auto 0pt 0pt", cell(""))}</th></tr></tbody></table>`,
      (b) => /^<div align="left"><table /.test(b.querySelector("th").innerHTML)],
    "row-empty": [table("", `${cell("font: 11pt Calibri, sans-serif").replace(">a<", "><br><")}${cell("").replace(">a<", '><p style="font-size: 9pt; line-height: 200%; margin: 0pt"><br></p><')}`),
      (b) => [...b.querySelectorAll("td")].map((n) => [n.getAttribute("height"), CS.cssText.getProp(n.getAttribute("style"), "height"), n.textContent].join()).join(" ") === "28,28px, 28,28px,"],
    "table-side": [table("; margin: 0pt 0pt 0pt auto", cell("")), (b) => b.firstChild.outerHTML.startsWith('<div align="right"><table ')],
    "cell-own-font": [table("", cell("font-family: sans-serif; font-size: 12.75pt") + cell("font-family: Arial, sans-serif; font-size: 9pt")),
      (b) => [...b.querySelectorAll("td")].map((n) => /font/.test(n.getAttribute("style"))).join() === "false,true"],
  };
  for (const [id, [html, isRight]] of Object.entries(cases)) {
    const { report, body, left } = fixAll(html, undefined, { sizeOf: () => 12.75 });
    assert.deepEqual(report.items.map((i) => [i.id, !!i.fix, i.weight]), [[id.split(" ")[0], true, "outlook"]], id);
    assert.deepEqual(left, [], id);
    assert.ok(isRight(body), body.innerHTML);
  }
});

test("the fix of a line spacing leaves what is written, and takes away a value that belongs to nothing", () => {
  for (const [css, want] of [["font: 11pt/1.5 Arial, sans-serif", "font: 11pt/1.5 Arial, sans-serif; mso-line-height-alt: 150%"],
    ["line-height: 1.5; mso-line-height-alt: 120%", "line-height: 1.5; mso-line-height-alt: 150%"],
    ["line-height: 1.5; mso-line-height-rule: exactly; mso-line-height-alt: 150%", "line-height: 1.5; mso-line-height-rule: exactly"],
    ["color: #ff0000; mso-line-height-alt: 150%", "color: #ff0000"], ["mso-line-height-alt: 150%", null]]) {
    const { body, left } = fixAll(`<p style="${css}">a</p>`);
    assert.equal(body.firstChild.getAttribute("style"), want);
    assert.deepEqual(left, []);
  }
});

test("the fix of a line height in per cent keeps its weight, and takes the rule away that makes single lines of a number", () => {
  const { body, left } = fixAll('<p style="line-height: 115% !important; mso-line-height-rule: exactly; margin: 0pt">a <span style="font-size: 24pt">b</span></p>');
  assert.equal(body.firstChild.getAttribute("style"), "line-height: 1.15 !important; margin: 0pt; mso-line-height-alt: 115% !important",
    "Word reads the property of its own only with the same weight");
  assert.deepEqual(left, []);
  // the rule for a line height that Word shows tighter
  const word = fixAll('<p style="line-height: 1.15 !important; margin: 0pt">a <span style="font-size: 24pt">b</span></p>');
  assert.equal(word.body.firstChild.getAttribute("style"), "line-height: 1.15 !important; margin: 0pt; mso-line-height-alt: 115% !important");
});

test("no fix where there is nothing to fix: exact spacing, a border that is not seen", () => {
  const html = '<p style="line-height: 1.5; mso-line-height-rule: exactly">a</p><p><img src="cid:a@example.com" width="9" height="9" border="3" style="border-color: transparent">'
    + '<img src="cid:a@example.com" width="9" height="9" style="border: 1pt solid transparent"></p>';
  const { report, body } = fixAll(html);
  assert.deepEqual(report.items, []);
  assert.equal(body.innerHTML, html);
});

test("the fix of a cell font keeps a size that is not the one shown round the table", () => {
  const html = '<table cellspacing="0" cellpadding="0" width="100" style="border-collapse: collapse; width: 100px"><tbody><tr>'
    + '<td width="100" style="width: 100px; font-family: sans-serif; font-size: 9pt">a</td></tr></tbody></table>';
  const style = (opts) => fixAll(html, undefined, opts).body.querySelector("td").getAttribute("style");
  assert.equal(style({ sizeOf: () => 12.75 }), "width: 100px; font-size: 9pt");
  assert.equal(style({ sizeOf: () => 9 }), "width: 100px");
  assert.equal(style(), "width: 100px; font-size: 9pt", "not known");
});

test("a list mark, and a border that is not the same all round or has a colour that cannot be read, are named without a fix", () => {
  const quote = '<blockquote type="cite"><style>@scope { p { color: #ff0000 } }</style><p style="font-size: 9px">x</p></blockquote>';
  const report = R.build(bodyOf('<p><img src="cid:a@example.com" width="9" height="9" style="border-left: 1pt solid #000000"></p>'
    + `<ul style="list-style-type: '– '"><li>a</li></ul>${quote}`));
  assert.deepEqual(report.items.map((i) => [i.id, i.fix, i.fenced]), [["box-on-cell", null, false], ["picture-border", null, false], ["list-marker", null, false],
    ["quote-style", { call: "CS.out.writeQuoteStyles", path: [], args: [], needs: "quote" }, false]]);
  assert.equal(report.counts.fenced, 2, "the rest of a quote is only counted");
  for (const [border, has] of [["1pt solid rgba(255, 0, 0, 0.5)", true], ["1pt solid #ff000080", true], ["1pt solid", true], ["1pt solid hsl(0, 50%, 50%)", false], ["1pt solid var(--c)", false],
    // the border is drawn in one look: none is offered where the sides differ
    ["1pt solid #ff0000; border-color: #ff0000 #00ff00", false], ["1pt solid #ff0000; border-width: 1pt 3pt", false], ["1pt solid #ff0000; border-style: solid dashed", false],
    ["1pt solid #ff0000; border-color: #f00 red", true], ["1pt solid #ff0000; border-width: 3pt 4px", true], ["1pt solid; border-color: red blue; border: 1pt solid red", true]]) {
    const [item] = R.build(bodyOf(`<p><img src="cid:a@example.com" width="9" height="9" style="border: ${border}"></p>`)).items.filter((i) => i.id === "picture-border");
    assert.equal(!!item.fix, has, border);
  }
});

test("the fix of a quote writes what its style sheet gives into its elements, as Word reads it", () => {
  const sheet = (css) => `<style>@scope { ${css} }</style>`;
  const styleOf = (css, html, more = "") => {
    const { body, left, report } = fixAll(`<p>mine</p><blockquote type="cite">${sheet(css)}${html}${more}</blockquote>`);
    assert.deepEqual([report.items.map((i) => [i.id, i.fix?.needs]), left], [[["quote-style", "quote"]], []], css);
    assert.ok(body.innerHTML.includes(sheet(css)), "the sheet stays");
    return [...body.querySelectorAll("blockquote *:not(style)")].map((n) => n.getAttribute("style"));
  };
  for (const [css, html, want] of [
    ['p.MsoNormal{margin:0cm;margin-bottom:.0001pt;font-size:11.0pt;font-family:"Calibri",sans-serif}', '<p class="MsoNormal">x</p>',
      ["margin: 0pt; margin-bottom: .0001pt; font-size: 11.0pt; font-family: 'Calibri',sans-serif"]],
    ["td.q{background:#ddebf7 url(a.png);width:80px} p{color:rgba(255,0,0,.5)}", '<table><tbody><tr><td class="q"><p>x</p></td></tr></tbody></table>',
      [null, null, null, "background-color: #ddebf7; width: 80px", "color: #ff8080"]],
    // what the element says itself wins, an "important" of the sheet wins over that
    ["p{color:red;font-size:9pt} p{margin:0 !important}", '<p style="font-size: 12pt; margin: 4pt">x</p>', ["color: #ff0000; font-size: 12pt; margin: 0"]],
    // the heavier selector, then the later one
    [".a{color:#111111} p{color:#222222} p{font-weight:bold} p{font-weight:normal}", '<p class="a">x</p>', ["font-weight: normal; color: #111111"]],
    // what Word cannot be told is no reason to say something else
    ["p{color:red} p.a{color:inherit} p{text-align:center}", '<p class="a">x</p>', ["text-align: center"]],
    ["p{line-height:1.15;font:italic 10px/1.5 Arial}", "<p>x</p>", ["font-style: italic; font-weight: normal; font-size: 7.5pt; line-height: 1.5; font-family: Arial; mso-line-height-alt: 150%"]],
    ["p{list-style:url(https://example.com/a.png);background:url(https://example.com/b.png) #eeeeee}", "<p>x</p>", ["background-color: #eeeeee"]],
    ["*{margin:0;color:#010203}", "<p>x<b>y</b><br></p>", ["margin: 0; color: #010203", "color: #010203", null]],
    ["@media print{p{color:red}} p:hover{color:red} p::before{color:red} p >{color:red} p{box-shadow:none;text-indent:1em}", "<p>x</p>", ["text-indent: 1em"]],
  ]) assert.deepEqual(styleOf(css, html), want, css);
  // the sheet of a quote in a quote holds for that one, and is nearer than the one outside
  assert.deepEqual(styleOf("p{color:#111111;margin:0}", "<p>a</p>", `<blockquote type="cite">${sheet("p{color:#222222}")}<p>b</p></blockquote><p>c</p>`),
    ["color: #111111; margin: 0", null, "margin: 0; color: #222222", "color: #111111; margin: 0"]);
});

test("the rules of a quote's sheet begin below the element that holds it, which only :scope names", () => {
  const fixed = (css, inner = "<p>x</p>") => {
    const { body, left } = fixAll(`<p>mine</p><blockquote type="cite" style="margin: 0pt"><style>@scope { ${css} }</style>${inner}</blockquote>`);
    assert.deepEqual(left, [], css);
    const quote = body.querySelector("blockquote");
    return [quote.getAttribute("style"), ...[...quote.querySelectorAll("p, li")].map((n) => n.getAttribute("style"))];
  };
  assert.deepEqual(fixed("*{margin:0;padding:0} blockquote{border-left:3pt solid #ff0000} blockquote p{color:#111111} p{color:#222222} & p{color:#333333}"),
    ["margin: 0pt", "margin: 0; padding: 0; color: #333333"], "& has no weight, the later rule wins");
  assert.deepEqual(fixed("&{color:#111111} & p{color:#222222} p{color:#333333} :scope p{font-weight:bold} p{font-weight:normal}"), ["color: #111111; margin: 0pt", "color: #333333; font-weight: bold"]);
  // a block for the screen counts in its place, one for the printer or with a condition does not
  assert.deepEqual(fixed("p{color:#111111} @media screen{p{color:#222222;margin:0}} p{margin:1pt} @media print{p{color:#333333}} @media (min-width:9px){p{color:#444444}}"), ["margin: 0pt", "color: #222222; margin: 1pt"]);
  assert.deepEqual(fixed("p{direction:rtl}"), ["margin: 0pt", "direction: rtl"]);
  assert.deepEqual(fixed(":scope{color:#111111} :scope > p{color:#222222} > p{font-weight:bold}"), ["color: #111111; margin: 0pt", "font-weight: bold; color: #222222"]);
  // the colours of the system are Word's own
  assert.deepEqual(fixed("p{color:windowtext;background:Window}"), ["margin: 0pt", "color: windowtext; background-color: Window"]);
  // without the sheet a mark that is named in it is a number: the item shows that of its list again
  assert.deepEqual(fixed("@list l0:level1{mso-level-number-format:bullet} li.k{margin:0}",
    '<ul type="disc"><li class="k" style="mso-list: l0 level1 lfo1; color: #111111">a</li><li style="mso-list:l0 level1 lfo1">b</li></ul>'), ["margin: 0pt", "margin: 0; color: #111111", null]);
});

test("every quote and forwarded message is written by one fix, the signature by none", () => {
  const part = (attrs, css) => `<div ${attrs}><style>@scope { p { ${css} } }</style><p>x</p></div>`;
  const { report, body, left } = fixAll(`${part('class="moz-signature"', "color: #111111")}<div>${part('class="moz-forward-container"', "color: #222222")}</div>`
    + `<blockquote type="cite"><style>@scope { p { color: #333333 } }</style><p>x</p></blockquote>`);
  assert.deepEqual(report.items.filter((i) => i.id === "quote-style").map((i) => [i.path, i.fix.path]), [[[1, 0], []]]);
  assert.deepEqual([...body.querySelectorAll("p")].map((n) => n.getAttribute("style")), [null, "color: #222222", "color: #333333"]);
  assert.deepEqual(left, ["inline-only"], "that of the signature stays, named as what it is");
});

test("the style sheets of quotes are read once for a report", () => {
  const { quoteStyles, sheets } = { quoteStyles: CS.cssText.scopedRules, sheets: [] };
  CS.cssText.scopedRules = (text) => { sheets.push(text); return quoteStyles(text); };
  try {
    R.build(bodyOf('<p style="line-height: 1.5">a</p><blockquote type="cite"><style>@scope { p { color: red } }</style><style>@scope { b { color: red } }</style><p>x</p></blockquote>'));
  } finally { CS.cssText.scopedRules = quoteStyles; }
  assert.equal(sheets.length, 2);
});

test("a quote's style sheet with a scope that is not read has no fix; that of a signature is no quote's", () => {
  const itemsOf = (html) => R.build(bodyOf(`<p>a</p>${html}`)).items.map((i) => [i.id, i.fix]);
  assert.deepEqual(itemsOf('<blockquote type="cite"><style>@scope (.k) { p { color: red } }</style><p>x</p></blockquote>'), [["quote-style", null]]);
  const signature = '<div class="moz-signature"><style>@scope { p { color: red } }</style><p>x</p></div>';
  assert.deepEqual(itemsOf(signature), [["inline-only", null]]);
  assert.deepEqual(itemsOf(`<blockquote type="cite">${signature}</blockquote>`).map(([id]) => id), ["quote-style"], "one in a quote goes with it");
});

test("the fix of a quote hides in Word what its sheet hides, and gives a picture its border", () => {
  const { body, left } = fixAll('<p>mine</p><blockquote type="cite"><style>@scope { .h { visibility: hidden } .h b { visibility: visible } img { border: 0 } img.k { border: 1pt solid #ff0000 } }</style>'
    + '<p class="h">x <b>y</b> <i style="visibility: visible">z</i></p><p><img class="k" src="cid:a@example.com" width="9"><img src="cid:b@example.com" width="9"></p></blockquote>');
  assert.deepEqual([...body.querySelectorAll("blockquote p, b, i, img")].map((n) => n.getAttribute("style")),
    ["visibility: hidden; mso-hide: all", "visibility: visible; mso-hide: none", "visibility: visible", null, "border: 1pt solid #ff0000", null]);
  assert.deepEqual(left, []);
});

test("the fix of a quote gives a picture the border that is seen, in whatever order its sheet says it", () => {
  const styleOf = (css, attributes = "") => {
    const { body } = fixAll(`<p>mine</p><blockquote type="cite"><style>@scope { ${css} }</style><p>x <img src="cid:a@example.com" width="9"${attributes}></p></blockquote>`);
    return body.querySelector("img").getAttribute("style");
  };
  const red = "2px solid #ff0000", RED = "1.5pt solid #ff0000";
  for (const [css, want, attributes] of [
    // what comes last takes away or draws
    [`img{border-top:${red}} img{border:0}`, null], [`img{border:0} img{border-top:${red}}`, `border: 0; border-top: ${RED}`],
    [`img{border-left:${red}} img{border:none}`, null], [`img{border:none} img{border-left:${red}}`, `border: none; border-left: ${RED}`],
    [`img{border:${red}} img{border-style:none}`, null], [`img{border-style:none} img{border:${red}}`, `border-style: none; border: ${RED}`],
    [`img{border:${red}} img{border-width:0}`, null], [`img{border-width:0} img{border:${red}}`, `border-width: 0; border: ${RED}`],
    [`img{border:${red}} img{border:initial}`, null], [`img{border-top:${red}} img{border:unset}`, null],
    // on one side
    [`img{border:${red}} img{border-top:0}`, `border: ${RED}; border-top: 0`], [`img{border-top:0} img{border:${red}}`, `border-top: 0; border: ${RED}`],
    [`img{border:${red}} img{border-style:none solid}`, `border: ${RED}; border-style: none solid`],
    // "important" goes before the order
    [`img{border-top:${red} !important} img{border:0}`, `border: 0; border-top: ${RED}`], [`img{border:0 !important} img{border-top:${red}}`, null],
    // none was there, none is written; a width alone draws none
    ["img{border:0}", null], ["img{border:0} img{border-width:3px}", null],
    // beside what the picture says itself
    ["img{border:0}", "border: 0", ' border="1"'], ["img{border-width:initial}", "border-width: medium", ' border="1"'], ["img{border:0}", "border: 1pt solid #0000ff", ' style="border: 1pt solid #0000ff"'],
    ["img{border:0 !important}", "vertical-align: top; border: 0", ' style="border: 1pt solid #0000ff; vertical-align: top"'],
    [`img{border-top:${red}}`, "border: 0", ' style="border: 0"'],
  ]) assert.equal(styleOf(css, attributes), want, css + (attributes ?? ""));
});

test("the border of a picture is drawn in by the caller, and what he sends is checked", () => {
  const drawn = { dataUrl: PIXEL, width: 26, height: 26 };
  for (const img of ['style="width: 20px; height: 20px; border: 2pt solid #c00000"', 'border="3"', 'border="1" style="border-color: #c00000"']) {
    const html = `<p>a<img src="cid:a@example.com" width="20" height="20" ${img} alt="x" srcset="b 2x">b</p>`;
    const { report, body, left } = fixAll(html, { drawn });
    const fix = report.items.find((i) => i.id === "picture-border").fix;
    assert.deepEqual(fix, { call: "CS.picture.drawnBorder", path: [0, 1], args: [], needs: "drawn" }, img);
    const now = body.querySelector("img");
    assert.deepEqual([now.getAttribute("src"), now.getAttribute("width"), now.getAttribute("height"), now.getAttribute("border"), now.getAttribute("alt"), now.getAttribute("srcset")],
      [PIXEL, "26", "26", null, "x", null]);
    assert.equal(now.getAttribute("style"), img.includes("width") ? "width: 26px; height: 26px" : null);
    assert.deepEqual(left, ["picture-data"], img);
    for (const bad of [undefined, null, {}, { ...drawn, width: 0 }, { ...drawn, height: 1.5 }, { ...drawn, width: 10001 }, { ...drawn, dataUrl: "https://example.com/a.png" },
      { ...drawn, dataUrl: "data:image/svg+xml;base64,AAAA" }, { ...drawn, dataUrl: 'data:image/png;base64,AA"' }]) {
      const copy = bodyOf(html);
      assert.equal(R.applyFix(copy, fix, bad).reason, "needs-measure", JSON.stringify(bad));
      assert.equal(copy.innerHTML, bodyOf(html).innerHTML);
    }
  }
});

test("a fix takes its finding away: pictures", () => {
  const wide = fixAll(`<p><img src="${PIXEL}" width="900" height="450" style="float: left"></p>`);
  assert.deepEqual(wide.left, ["picture-data"]);
  assert.equal(wide.body.querySelector("img").getAttribute("width"), "600");
  assert.equal(wide.body.querySelector("img").getAttribute("height"), "300");

  const unsized = fixAll(`<p><img src="${PIXEL}" style="width: 320px"></p>`, { size: { width: 640, height: 480 } });
  assert.deepEqual(unsized.report.items.find((i) => i.id === "img-size").fix.needs, "size");
  assert.deepEqual(unsized.left, ["picture-data"]);
  assert.equal(unsized.body.querySelector("img").getAttribute("height"), "240");

  const styled = fixAll(`<p><img src="${PIXEL}" style="width: 32px; height: 16px"></p>`);
  assert.equal(styled.report.items.find((i) => i.id === "img-size").fix.needs, null);
  assert.deepEqual(styled.left, ["picture-data"]);
});

test("a fix that cannot be run says why and changes nothing", () => {
  const body = bodyOf(`<p><img src="${PIXEL}"></p>`);
  const [item] = R.build(body).items.filter((i) => i.id === "img-size");
  const before = body.innerHTML;
  const measure = { ok: false, reason: "needs-measure", key: "checkReportFixMeasure" };
  for (const measured of [undefined, null, 5, "x", [], {}, { width: 0, height: 5 }, { width: 5 }, { width: "3", height: "4" },
    { width: Infinity, height: 1 }, { width: NaN, height: 1 }, { width: 100001, height: 1 }]) {
    assert.deepEqual(R.applyFix(body, item.fix, measured), measure, JSON.stringify(measured));
  }
  const stale = { ok: false, reason: "not-offered", key: "checkReportFixStale" };
  assert.deepEqual(R.applyFix(body, { ...item.fix, path: [9, 9] }), stale);
  assert.deepEqual(R.applyFix(body, { ...item.fix, call: "eval" }), stale);
  assert.deepEqual(R.applyFix(body, null), stale);
  assert.equal(body.innerHTML, before);
});

test("a fix that build did not offer is refused, whatever it is; nothing throws", () => {
  const html = '<p style="color: red">a</p><table><tbody><tr><td>b</td></tr></tbody></table><ul><li>c</li></ul>';
  const body = bodyOf(html);
  const before = body.innerHTML;
  const [offered] = R.build(body).items.filter((i) => i.fix).map((i) => i.fix);
  const hostile = { background: "url(javascript:alert(1))", "font-size": "</style>" };
  const throws = Object.defineProperty({}, "path", { enumerable: true, get() { throw new Error("x"); } });
  const ring = {};
  ring.args = ring;
  for (const given of [5, "x", true, [], {}, throws, ring, { call: "CS.table.normalize" },
    { call: "CS.table.normalize", path: 5 }, { call: "CS.table.normalize", path: null }, { call: "CS.table.normalize", path: [0] },
    { call: "CS.cssText.setProps", path: [0] }, { call: "CS.cssText.setProps", path: [0], args: [null] },
    { ...offered, args: [hostile] }, { ...offered, args: [{ ...offered.args[0], ...hostile }] },
    { ...offered, path: [2] }, { ...offered, path: ["0"] }, { ...offered, path: { length: 1, 0: 0 } }]) {
    const { ok, key } = R.applyFix(body, given);
    assert.equal(ok, false);
    assert.match(key, /^checkReportFix(?:Stale|Refused)$/);
    assert.equal(body.innerHTML, before);
  }
  assert.equal(R.applyFix(null, offered).ok, false);
  const table = R.build(body).items.find((i) => i.fix?.needs === "columns").fix;
  for (const measured of ["x", 5, {}, [NaN], [-1], [1e99], ["100"], [null], new Array(1e9)]) {
    assert.equal(R.applyFix(body, table, measured).key, "checkReportFixMeasure");
    assert.equal(body.innerHTML, before);
  }
  assert.equal(R.applyFix(body, table, [120]).ok, true);
  assert.equal(R.applyFix(body, table, [120]).key, "checkReportFixStale", "it was done already");
});

test("no fix for a table that is not inside what is checked", () => {
  const cell = bodyOf('<table><tbody><tr><td bgcolor="#eeeeee" width="50">a<p style="font-size: 14px">b</p></td></tr></tbody></table>')
    .querySelector("td");
  const { items } = R.build(cell);
  assert.ok(items.length > 1);
  assert.deepEqual(items.filter((i) => i.fix).map((i) => i.id), ["pt-sizes"]);
});

test("8,000 findings side by side are placed in time that grows with the message", () => {
  const body = bodyOf(`<p>${'<span style="font-size: 12px">a</span>'.repeat(8000)}</p>`);
  const start = performance.now();
  const report = R.build(body);
  const ms = performance.now() - start;
  console.log(`check report: 8,000 findings in ${ms.toFixed(0)} ms`);
  const found = report.items.filter((i) => i.id === "pt-sizes");
  assert.equal(found.length, 8000);
  assert.deepEqual(found[7999].path, [0, 7999]);
  assert.ok(ms < 3000, `${ms} ms`);
});

test("a message of 300,000 characters is reported in under 300 ms", () => {
  const paragraph = '<p style="margin-top: 0pt; margin-bottom: 0pt"><span style="font-family: Calibri, sans-serif; '
    + 'font-size: 11pt; color: #1f3864">Ordinary text of a long message, with a <a href="https://example.org/">link</a> '
    + "and some more words to fill the line until it is long enough.</span></p>";
  const odd = '<p style="font-size: 14px">a</p>';
  const cell = '<td width="100" style="width: 100px">c</td>';
  const table = `<table cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>${cell.repeat(4)}</tr></tbody></table>`;
  let html = "";
  for (let i = 0; html.length < 300000; i += 1) html += i % 10 === 0 ? odd + table : paragraph;
  // The middle one of five runs, each on a new tree: single runs wait for the other test files.
  let report;
  const times = [];
  while (times.length < 5) {
    const body = bodyOf(html);
    const start = performance.now();
    report = R.build(body);
    times.push(Math.round(performance.now() - start));
  }
  const ms = [...times].sort((a, b) => a - b)[2];
  console.log(`check report: ${html.length} characters, ${report.items.length} items in ${times.join(", ")} ms`);
  assert.ok(html.length >= 300000);
  assert.ok(report.items.length > 100);
  assert.ok(ms < 300, `${ms} ms`);
});

test("a fix that leaves the count of its own finding as it is, is not offered", () => {
  // a background picture has no bgcolor to stand for it, a colour has one
  const body = bodyOf('<table style="background: url(x.png)"><tbody><tr><td>x</td></tr></tbody></table>'
    + '<table bgcolor="#eeeeee"><tbody><tr><td>x</td></tr></tbody></table>');
  const found = R.build(body).items.filter((i) => i.id === "cell-bgcolor");
  assert.deepEqual(found.map((i) => [i.path[0], !!i.fix]), [[0, false], [1, true]]);
  assert.deepEqual(found.map((i) => i.noFix), ["stays", undefined]);
  // the other findings of the first table keep their fix, which is the same one
  assert.ok(R.build(body).items.some((i) => i.path[0] === 0 && i.fix?.call === "CS.table.normalize"));
  assert.equal(R.applyFix(body, found[1].fix, [50]).ok, true);
  assert.equal(R.build(body).items.filter((i) => i.id === "cell-bgcolor").length, 1);
});

test("on hostile tables every offered fix lowers the count of its own finding", () => {
  const widths = ["", ' width="50"', ' width="30%"', ' style="width: 3em"', ' style="width: calc(1px + 2em)"', ' width="-4"'];
  const paints = ["", ' bgcolor="#eeeeee"', ' style="background-color: red"', ' style="background: url(x.png)"', ' bgcolor="no"'];
  let seed = 7;
  const next = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const one = (list) => list[next(list.length)];
  let applied = 0;
  for (let t = 0; t < 120; t += 1) {
    const cell = () => `<td${one(widths)}${one(paints)}${next(5) === 0 ? ` colspan="${next(4)}"` : ""}${next(6) === 0 ? ' rowspan="3"' : ""}>x</td>`;
    const rows = Array.from({ length: 1 + next(3) }, () => `<tr>${Array.from({ length: next(4) }, cell).join("")}</tr>`).join("");
    const html = `<table${one(widths)}${one(paints)}><tbody>${rows}</tbody></table>`;
    for (const item of R.build(bodyOf(html)).items.filter((i) => i.fix && i.fix.needs !== "size")) {
      const body = bodyOf(html);
      const count = () => R.build(body).items.filter((i) => i.id === item.id).length;
      const before = count();
      const cols = CS.tableModel.read(body.querySelector("table")).colCount;
      if (!R.applyFix(body, item.fix, item.fix.needs === "columns" ? new Array(cols).fill(90) : undefined).ok) continue;
      applied += 1;
      assert.ok(count() < before, `${item.id}: ${html}`);
    }
  }
  assert.ok(applied > 100, `${applied}`);
});

// The whole text of a message after its fixes, one at a time and many in one pass.
function fixed(html, many) {
  const body = bodyOf(html);
  const measureOf = (needs) => (needs === "size" ? { width: 4, height: 3 } : undefined);
  const tried = new Set();
  for (let pass = 0; pass < 200; pass += 1) {
    const open = R.build(body).items.filter((i) => i.fix && !i.fenced && !tried.has(JSON.stringify(i.fix)));
    const fixes = [...new Map(open.map((i) => [JSON.stringify(i.fix), i.fix])).values()];
    if (!fixes.length) return { body: body.innerHTML, passes: pass };
    const answers = many ? R.applyFixes(body, fixes, measureOf)
      : [R.applyFix(body, fixes[0], measureOf(fixes[0].needs))];
    answers.forEach((done, i) => {
      if (done.ok) tried.add(JSON.stringify(fixes[i]));
      else assert.ok(["later", "not-offered"].includes(done.reason), `${done.reason} of ${fixes[i].call}`);
    });
  }
  return { body: body.innerHTML, passes: Infinity };
}

test("many fixes in one pass leave what one at a time leaves", () => {
  const messages = [
    '<p style="font-size: 14px; color: rgb(1, 2, 3); margin: 4px 0px">a</p><p style="font-size: 16px">b</p>',
    '<p style="line-height: 18pt; font-family: Segoe UI; border-top: 2px solid rgb(0, 0, 0)">a</p>',
    '<table width="300" style="width: 225pt"><tbody><tr><td style="width: 150px; background-color: #ff0000; font-size: 14px">a</td>'
      + '<td style="width: 150px; border-top: 2px solid red">b</td></tr></tbody></table><p style="font-size: 14px">c</p>',
    `<p><img src="${PIXEL}">a<img src="${PIXEL}" width="20" height="20" style="float: left"></p><ul><li>one</li></ul>`
      + '<ol start="3" type="1" style="list-style-type: decimal"><li>one</li></ol>',
  ];
  for (const html of messages) {
    const one = fixed(html, false), many = fixed(html, true);
    assert.equal(many.body, one.body, html);
    assert.ok(many.passes <= 4, `${many.passes} passes for ${html}`);
  }
});

test("a fix that the content does not offer is refused in a pass as alone", () => {
  const body = bodyOf('<p style="font-size: 14px">a</p>');
  const [item] = R.build(body).items;
  const forged = { ...item.fix, args: [{ color: "#000000" }] };
  assert.deepEqual(R.applyFixes(body, [forged, null, item.fix]).map((a) => [a.ok, a.reason]),
    [[false, "not-offered"], [false, "not-offered"], [true, null]]);
});
