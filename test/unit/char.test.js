/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/char.js";

const { CS } = globalThis;
const root = (html) => {
  const doc = new JSDOM("").window.document;
  const div = doc.createElement("div");
  div.innerHTML = html;
  return div;
};
const sized = (html, from, to, pt = 14) => {
  const el = root(html);
  CS.char.setSize(el, from, to, pt);
  return el.innerHTML;
};
const S = (text, pt = 14) => `<span style="font-size: ${pt}pt">${text}</span>`;

test("units count characters, <br> and pictures, not the layout white space of a table", () => {
  assert.equal(CS.char.units(root("ab<br><img><b>c</b>")), 5);
  assert.equal(CS.char.units(root("<table>\n<tbody>\n<tr>\n<td>ab</td>\n</tr></tbody></table>")), 2);
});

test("offsetOf and pointAt are each other's inverse", () => {
  const el = root("ab<b>cd</b>ef");
  const bold = el.querySelector("b").firstChild;
  assert.equal(CS.char.offsetOf(el, bold, 1), 3);
  assert.deepEqual(CS.char.pointAt(el, 3, false), [bold, 1]);
  assert.deepEqual(CS.char.pointAt(el, 2, false), [bold, 0]);
  assert.deepEqual(CS.char.pointAt(el, 2, true), [el.firstChild, 2]);
  assert.deepEqual(CS.char.pointAt(el, 6, false), [el.lastChild, 2]);
});

test("part of a text gets a span", () => {
  assert.equal(sized("abc def ghi", 4, 7), `abc ${S("def")} ghi`);
});

test("a span covered whole keeps its other properties", () => {
  assert.equal(sized('x <span style="color: #ff0000; font-size: 9pt">def</span> y', 2, 5),
    'x <span style="color: #ff0000; font-size: 14pt">def</span> y');
});

test("sizes inside the selection go, neighbours share one span", () => {
  assert.equal(sized('ab<b>cd</b><span style="font-size: 9pt">ef</span>gh', 0, 6),
    `${S("ab<b>cd</b>ef")}gh`);
  assert.equal(sized('<font size="5" color="#ff0000">ab</font>', 0, 2), S('<font color="#ff0000">ab</font>'));
});

test("a selection that cuts an inline element puts a span on each side of its edge", () => {
  assert.equal(sized("ab<b>cd ef</b>gh", 0, 4), `${S("ab")}<b>${S("cd")} ef</b>gh`);
});

test("blocks are never wrapped, the trailing <br> stays outside", () => {
  assert.equal(sized("<p>one</p><p>two<br></p>", 1, 7), `<p>o${S("ne")}</p><p>${S("two")}<br></p>`);
});

test("table cells and list items get the spans inside", () => {
  assert.equal(sized("<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>", 0, 2),
    `<table><tbody><tr><td>${S("a")}</td><td>${S("b")}</td></tr></tbody></table>`);
  assert.equal(sized("<ul><li>a</li><li>b</li></ul>", 0, 2), `<ul><li>${S("a")}</li><li>${S("b")}</li></ul>`);
});

test("an empty selection or a bad size changes nothing", () => {
  assert.equal(sized("abc", 1, 1), "abc");
  assert.equal(sized("abc", 0, 2, NaN), "abc");
});

test("the white space between two paragraphs gets no span", () => {
  assert.equal(sized("<p>a</p>\n<p>b</p>", 0, 3), `<p>${S("a")}</p>\n<p>${S("b")}</p>`);
  assert.equal(sized("<b>a</b> <i>b</i>", 1, 2), `<b>a</b>${S(" ")}<i>b</i>`);
});

test("emptySpan puts a span at the caret and uses an empty one again", () => {
  const el = root("abcd");
  const span = CS.char.emptySpan(el, el.firstChild, 2);
  CS.char.sizeSpan(span, 14);
  assert.equal(el.innerHTML, `ab${S("")}cd`);
  assert.equal(CS.char.emptySpan(el, span, 0), span);
  assert.equal(CS.char.sizeSpan(span, 20), true);
  assert.equal(el.innerHTML, `ab${S("", 20)}cd`);
  assert.equal(CS.char.sizeSpan(span, NaN), false);
  const table = root("<table><tbody><tr><td>a</td></tr></tbody></table>");
  assert.equal(CS.char.emptySpan(table, table.querySelector("tr"), 0), null);
});

const toggled = (html, offset, line = "line-through") => {
  const el = root(html);
  const text = el.ownerDocument.createTreeWalker(el, 4).nextNode();
  const span = CS.char.emptySpan(el, text, offset);
  const ok = CS.char.toggleLine(span, el, line);
  span.append("|");
  return ok ? el.innerHTML : ok;
};
const LINE = "text-decoration: line-through";

test("toggleLine strikes the text typed next, and stops it again", () => {
  assert.equal(toggled("ab", 1), `a<span style="${LINE}">|</span>b`);
  assert.equal(toggled("<s>ab</s>", 1), "<s>a</s><span>|</span><s>b</s>");
  assert.equal(toggled("<s>ab</s>", 2), "<s>ab</s><span>|</span>");
  assert.equal(toggled("<s>ab</s>", 0), "<span>|</span><s>ab</s>");
  assert.equal(toggled(`<span style="color: #ff0000; ${LINE}"><b>ab</b></span>`, 1),
    `<span style="color: #ff0000; ${LINE}"><b>a</b></span><span style="color: #ff0000"><b><span>|</span></b></span>`
    + `<span style="color: #ff0000; ${LINE}"><b>b</b></span>`);
  assert.equal(toggled(`<p style="${LINE}">ab</p>`, 1), false);
});

test("toggleLine leaves an underline alone", () => {
  assert.equal(toggled('<span style="text-decoration: underline line-through">ab</span>', 2),
    '<span style="text-decoration: underline line-through">ab</span><span style="text-decoration: underline"><span>|</span></span>');
  const el = root(`<span style="${LINE}"></span>`);
  CS.char.toggleLine(el.firstChild, el, "line-through");
  assert.equal(el.innerHTML, "<span></span>");
  assert.equal(CS.char.isLeftover(el.firstChild), true);
});

test("isLeftover knows the empty spans of the commands only", () => {
  const is = (html) => CS.char.isLeftover(root(html).firstChild);
  assert.equal(is(S("")), true);
  assert.equal(is(S("a")), false);
  assert.equal(is('<span id="x" style="font-size: 9pt"></span>'), false);
  assert.equal(is('<span style="display: inline-block"></span>'), false);
});
