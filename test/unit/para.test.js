/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/island.js";
import "../../src/engine/para.js";

const { CS } = globalThis;
const body = (html) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document.body;
const range = (el, a, ao, b = a, bo = ao) => {
  const r = el.ownerDocument.createRange();
  r.setStart(a, ao);
  r.setEnd(b, bo);
  return r;
};
const styles = (el) => [...el.querySelectorAll("*")].map((n) => n.getAttribute("style"));

test("both margins are written in pt, other properties stay", () => {
  const el = body('<p style="color: #ff0000; margin-top: 1pt">a</p><p>b</p>');
  assert.equal(CS.para.setSpace([...el.children], 6, 0), true);
  assert.deepEqual(styles(el), ["color: #ff0000; margin-top: 6pt; margin-bottom: 0pt", "margin-top: 6pt; margin-bottom: 0pt"]);
});

test("a margin shorthand is split so that it cannot override", () => {
  const el = body('<p style="margin: 0 1pt 8pt 18pt">a</p>');
  CS.para.setSpace([el.firstChild], 12, 3);
  const style = el.firstChild.style;
  assert.equal(style.marginTop, "12pt");
  assert.equal(style.marginBottom, "3pt");
  assert.equal(style.marginLeft, "18pt");
  assert.equal(style.marginRight, "1pt");
  assert.doesNotMatch(el.firstChild.getAttribute("style"), /margin:/);
});

test("negative or missing values change nothing", () => {
  const el = body("<p>a</p>");
  assert.equal(CS.para.setSpace([el.firstChild], -1, 0), false);
  assert.equal(CS.para.setSpace([el.firstChild], 1, undefined), false);
  assert.equal(el.innerHTML, "<p>a</p>");
});

const found = (el, r) => CS.para.paragraphsIn(el, r).map((p) => (Array.isArray(p) ? p.map((n) => n.data || n.outerHTML).join("") : p.id));
const all = (el) => range(el, el, 0, el, el.childNodes.length);

test("clearOwn takes the formatting of a paragraph and makes a <p> of a heading", () => {
  const el = body('<h2 dir="rtl" align="center" class="x" style="margin: 1pt; text-indent: 2pt; direction: rtl; border-top: 1pt solid #ff0000">a <b>b</b></h2>'
    + '<ul><li align="right" style="margin-left: 9pt; line-height: 2">c</li></ul><p data-cs-style="quote">d</p>');
  const made = [...el.querySelectorAll("h2, li, p")].map((block) => CS.para.clearOwn(block));
  assert.deepEqual(made.map((block) => block.isConnected), [true, true, true]);
  assert.equal(el.innerHTML, '<p dir="rtl" style="direction: rtl">a <b>b</b></p><ul><li style="margin-left: 9pt">c</li></ul><p>d</p>');
});

test("paragraphsIn lists the blocks of a selection, not the wrapper <div>", () => {
  const el = body('<div id="w"><p id="a">a</p><p id="b">b</p></div><ul><li id="c">c</li></ul><p id="d">d</p>');
  const t = (id) => el.querySelector(`#${id}`).firstChild;
  assert.deepEqual(found(el, range(el, t("a"), 0, t("c"), 1)), ["a", "b", "c"]);
  assert.deepEqual(found(el, range(el, t("b"), 1)), ["b"]);
  assert.deepEqual(found(el, range(el, t("a"), 0, t("b"), 0)), ["a"]); // ends in front of b
  assert.deepEqual(found(el, range(el, t("a"), 1, t("b"), 1)), ["a", "b"]);
});

test("a list item stands back for the paragraphs in it", () => {
  const el = body('<ul><li id="i"><p id="a">a</p><p id="b">b</p></li><li id="j">own<p id="c">c</p></li></ul>');
  assert.deepEqual(found(el, all(el)), ["a", "b", "j", "c"]);
});

test("loose text comes line by line, an empty line only at the caret", () => {
  const el = body('one <b>two</b><br><br>three<p id="a">a</p>four');
  assert.deepEqual(found(el, all(el)), ["one <b>two</b>", "three", "a", "four"]);
  assert.deepEqual(found(el, range(el, el.querySelector("b").firstChild, 1)), ["one <b>two</b>"]);
  assert.deepEqual(found(el, range(el, el, 3)), ["<br>"]);
  const cell = body("<table><tbody><tr><td>a<br>b</td><td></td></tr></tbody></table>");
  assert.deepEqual(found(cell, all(cell)), ["a", "b"]);
  assert.deepEqual(found(cell, range(cell, cell.querySelectorAll("td")[1], 0)), []);
});

test("wrapLine makes a paragraph and drops the <br> that ended the line", () => {
  const el = body("one <b>two</b><br><br>three");
  for (const line of [[...el.childNodes].slice(0, 2), [el.childNodes[3]], [el.childNodes[4]]]) CS.para.wrapLine(line);
  assert.equal(el.innerHTML, "<p>one <b>two</b></p><p><br></p><p>three</p>");
});

// ---- alignment, line spacing, indent, the line, the whole message ----
test("alignment replaces the align attribute", () => {
  const el = body('<p align="right">a</p>');
  CS.para.setAlign([el.firstChild], "center");
  assert.equal(el.innerHTML, '<p style="text-align: center">a</p>');
});

test("line spacing is a multiple or an exact height, not both", () => {
  assert.deepEqual(CS.para.lineSpacing({ multiple: 1.5 }), { "line-height": "1.5", "mso-line-height-alt": "150%", "mso-line-height-rule": null });
  assert.deepEqual(CS.para.lineSpacing({ exactPt: 18 }), { "line-height": "18pt", "mso-line-height-alt": null, "mso-line-height-rule": "exactly" });
  assert.deepEqual(CS.para.lineSpacing({ clear: true }), { "line-height": null, "mso-line-height-alt": null, "mso-line-height-rule": null });
  for (const bad of [{}, { clear: false }, { clear: true, multiple: 1 }, { multiple: 1, exactPt: 12 }, { multiple: 0 }, { exactPt: -1 }, { multiple: NaN }]) {
    assert.equal(CS.para.lineSpacing(bad), null);
  }
});

test("indent writes both other margins too and keeps those there are", () => {
  const el = body('<p>a</p><p style="margin: 6pt 1pt 3pt 2pt">b</p>');
  CS.para.setIndent(el.children[0], { leftPt: 18 }, { top: 0, bottom: 12 });
  CS.para.setIndent(el.children[1], { firstLinePt: -2 });
  assert.deepEqual(styles(el), [
    "margin-top: 0pt; margin-bottom: 12pt; margin-left: 18pt",
    "margin-top: 6pt; margin-right: 1pt; margin-bottom: 3pt; margin-left: 2pt; text-indent: -2pt",
  ]);
});

test("in the whole message code keeps its font and headings their size", () => {
  const el = body('<h2 style="font-size: 20pt"><span style="font-size: 24pt; font-family: Arial">a</span></h2><pre style="font-family: Consolas">b</pre>'
    + '<p><code style="font-family: Consolas; font-size: 9pt">c</code></p>');
  CS.para.formatAll(el, { family: "Georgia", size: "13pt", spacing: null });
  assert.equal(el.innerHTML, '<h2 style="font-size: 20pt; font-family: Georgia"><span style="font-size: 24pt">a</span></h2>'
    + '<pre style="font-family: Consolas; font-size: 13pt">b</pre>'
    + '<p style="font-family: Georgia; font-size: 13pt"><code style="font-family: Consolas">c</code></p>');
});

test("the horizontal line says the same in attributes and in its style", () => {
  assert.equal(CS.para.rule(new JSDOM("").window.document).outerHTML,
    '<hr size="1" color="#a0a0a0" noshade="" style="border: none; border-top: 1pt solid #a0a0a0">');
});

test("the whole message gets one font, size and spacing; loose lines become paragraphs", () => {
  const el = body('<p>a <span style="font-size: 20pt; color: #ff0000">b</span> <font face="Arial" size="5">c</font></p>'
    + "<table><tbody><tr><td>d</td></tr></tbody></table>e<br>");
  CS.para.formatAll(el, { family: "Georgia", size: "13pt", spacing: CS.para.lineSpacing({ multiple: 1.5 }) });
  const set = "font-family: Georgia; font-size: 13pt; line-height: 1.5; mso-line-height-alt: 150%";
  assert.equal(el.innerHTML, `<p style="${set}">a <span style="color: #ff0000">b</span> c</p>`
    + `<table><tbody><tr><td style="${set}">d</td></tr></tbody></table><p style="margin-top: 0pt; margin-bottom: 0pt; ${set}">e</p>`);
});

test("a multiple is written as a number with the whole per cent for Word", () => {
  const written = [1, 1.15, 1.08, 1.5, 2, 0.5, 10].map((multiple) => {
    const made = CS.para.lineSpacing({ multiple });
    return `${made["line-height"]} ${made["mso-line-height-alt"]}`;
  });
  assert.deepEqual(written, ["1 100%", "1.15 115%", "1.08 108%", "1.5 150%", "2 200%", "0.5 50%", "10 1000%"]);
});

test("a line height without a unit gets the per cent for Word, and a per cent that belongs to nothing goes", () => {
  const cases = [
    ["line-height: 1.5", "line-height: 1.5; mso-line-height-alt: 150%"],
    ["line-height: 1.5; mso-line-height-alt: 120%", "line-height: 1.5; mso-line-height-alt: 150%"],
    ["font: 11pt/1.15 Arial, sans-serif", "font: 11pt/1.15 Arial, sans-serif; mso-line-height-alt: 115%"],
    ["line-height: 150%", "line-height: 150%"],
    ["line-height: 14pt; mso-line-height-rule: exactly", "line-height: 14pt; mso-line-height-rule: exactly"],
    ["line-height: 14pt; mso-line-height-rule: exactly; mso-line-height-alt: 150%", "line-height: 14pt; mso-line-height-rule: exactly"],
    ["color: #ff0000; mso-line-height-alt: 150%", "color: #ff0000"],
    ["line-height: normal; mso-line-height-alt: 150%", "line-height: normal"],
  ];
  for (const [css, want] of cases) {
    const el = body(`<p style="${css}">a</p>`).firstChild;
    CS.para.completeSpacing(el);
    assert.equal(el.getAttribute("style"), want);
    CS.para.setAlign([el], "center");
    assert.equal(CS.cssText.setProps(el.getAttribute("style"), { "text-align": null }), want, "also with an alignment");
  }
});

test("a multiple comes and goes with both parts, also with the paragraph format and in the whole message", () => {
  const el = body('<p>a <span style="font-size: 24pt">b</span></p>'), before = el.innerHTML;
  CS.para.setLineSpacing([el.firstChild], CS.para.lineSpacing({ multiple: 1.5 }));
  assert.equal(el.innerHTML, '<p style="line-height: 1.5; mso-line-height-alt: 150%">a <span style="font-size: 24pt">b</span></p>');
  CS.para.setLineSpacing([el.firstChild], CS.para.lineSpacing({ clear: true }));
  assert.equal(el.innerHTML, before);
  CS.para.setLineSpacing([el.firstChild], CS.para.lineSpacing({ multiple: 1.5 }));
  CS.para.formatAll(el, { family: null, size: null, spacing: CS.para.lineSpacing({ exactPt: 18 }) });
  assert.equal(el.firstChild.getAttribute("style"), "line-height: 18pt; mso-line-height-rule: exactly");
});
