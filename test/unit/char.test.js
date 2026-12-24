/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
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

test("text inside style, script and form elements is not text of the message", () => {
  const hidden = "<style>p{}</style><script>x()</script><textarea>t</textarea><select><option>o</option></select>"
    + "<title>n</title><template></template>";
  assert.equal(CS.char.units(root(`ab${hidden}cd`)), 4);
  const el = root(`<p>ab${hidden}cd</p>`);
  CS.char.setSize(el, 0, 4, 14);
  for (const name of ["style", "script", "textarea", "option", "title"]) {
    const found = el.querySelector(name);
    assert.ok(found && !found.querySelector("span") && !found.closest("span span"), name);
  }
  assert.equal(el.textContent.replace(/[^a-z]/g, "").startsWith("ab"), true);
});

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
  assert.equal(CS.char.sizeSpan(span, 20), "done");
  assert.equal(el.innerHTML, `ab${S("", 20)}cd`);
  const table = root("<table><tbody><tr><td>a</td></tr></tbody></table>");
  assert.equal(CS.char.emptySpan(table, table.querySelector("tr"), 0), null);
});

const typed = (html, offset, act) => {
  const el = root(html);
  const text = el.ownerDocument.createTreeWalker(el, 4).nextNode();
  const span = CS.char.emptySpan(el, text, offset);
  const result = act(span, el);
  span.append("|");
  return result === "done" ? el.innerHTML : result;
};
const toggled = (html, offset) => typed(html, offset, CS.char.toggleStrike);
const LINE = "text-decoration: line-through";

test("what is not there and what a whole block has are told apart", () => {
  const auto = (span, el) => CS.char.dropAtCaret(span, el, "color");
  assert.equal(typed("<p>ab</p>", 1, auto), "none");
  assert.equal(typed('<p style="color: #ff0000">ab</p>', 1, auto), "block");
  assert.equal(typed('<p><span style="color: #ff0000">ab</span></p>', 2, auto), '<p><span style="color: #ff0000">ab</span><span>|</span></p>');
  assert.equal(typed("<p>ab</p>", 1, CS.char.clearAtCaret), "none");
  assert.equal(typed('<p style="font-size: 14pt">ab</p>', 1, CS.char.clearAtCaret), "block");
  // the block keeps its own format, the elements around the caret lose theirs
  const past = root('<p style="font-size: 14pt"><b>ab</b></p>');
  const span = CS.char.emptySpan(past, past.ownerDocument.createTreeWalker(past, 4).nextNode(), 1);
  assert.equal(CS.char.clearAtCaret(span, past), "done-block");
  span.append("|");
  assert.equal(past.innerHTML, '<p style="font-size: 14pt"><b>a</b><span>|</span><b>b</b></p>');
});

test("a <mark> loses its highlight", () => {
  const none = (span, el) => CS.char.dropAtCaret(span, el, "background-color");
  const yellow = '<span style="background-color: #ffff00">';
  assert.equal(typed("<p><mark>ab</mark></p>", 1, none), `<p>${yellow}a</span><span>|</span>${yellow}b</span></p>`);
  const all = root("<p><mark>abc</mark></p>");
  CS.char.dropRun(all, 0, 3, "background-color");
  assert.equal(all.innerHTML, "<p>abc</p>");
  const part = root("<p><mark>abc def</mark> <mark>gh</mark></p>");
  CS.char.dropRun(part, 0, 3, "background-color");
  assert.equal(part.innerHTML, `<p>abc${""}${yellow} def</span> <mark>gh</mark></p>`);
});

test("a format is given to and taken from the text typed next", () => {
  const type = (name, on) => (span, el) => CS.char.typeFormat(span, el, name, on);
  assert.equal(typed("ab", 1, type("bold", true)), "a<b><span>|</span></b>b");
  assert.equal(typed("<b><i>ab</i></b>", 1, type("bold", false)), "<b><i>a</i></b><i><span>|</span></i><b><i>b</i></b>");
  assert.equal(typed("<sub>ab</sub>", 2, type("sup", true)), "<sub>ab</sub><sup><span>|</span></sup>");
  const el = root("<h2>ab</h2>"), span = CS.char.emptySpan(el, el.firstChild.firstChild, 2);
  CS.char.typeFormat(span, el, "bold", false);
  assert.equal(el.innerHTML, '<h2>ab<span style="font-weight: normal"></span></h2>');
});

test("a span without a style is not left; the caret gets its place", () => {
  const el = root("<p>ab<span></span>cd</p><p><b>e</b><span></span><i>f</i></p><p>g<b><span></span></b></p>");
  const [one, two, three] = el.querySelectorAll("span"), text = el.firstChild.firstChild, second = el.children[1], b = three.parentNode;
  assert.deepEqual(CS.char.leaveSpan(one), [text, 2]);
  assert.deepEqual(CS.char.leaveSpan(two), [second, 1]);
  assert.equal(CS.char.leaveSpan(three), b);
  assert.equal(el.querySelector("span"), null);
});

test("the word at a caret, across elements; none between two words apart", () => {
  const el = root("<p>al<b>pha</b> beta  12<br>don't</p>");
  assert.deepEqual([0, 3, 5, 6, 8, 10].map((at) => CS.char.wordAt(el, at)), [[0, 5], [0, 5], [0, 5], [6, 10], [6, 10], [6, 10]]);
  assert.equal(CS.char.wordAt(el, 11), null);
  assert.equal(CS.char.wordAt(el, 13), null);
  assert.deepEqual(CS.char.wordAt(el, 18), [15, 20]);
});

test("toggleStrike strikes the text typed next, and stops it again", () => {
  assert.equal(toggled("ab", 1), `a<span style="${LINE}">|</span>b`);
  assert.equal(toggled("<s>ab</s>", 1), `<s>a</s><span>|</span><span style="${LINE}">b</span>`);
  assert.equal(toggled("<s>ab</s>", 2), "<s>ab</s><span>|</span>");
  assert.equal(toggled("<s>ab</s>", 0), `<span>|</span><span style="${LINE}">ab</span>`);
  assert.equal(toggled(`<span style="color: #ff0000; ${LINE}"><b>ab</b></span>`, 1),
    `<span style="color: #ff0000; ${LINE}"><b>a</b></span><span style="color: #ff0000"><b><span>|</span></b></span>`
    + `<span style="color: #ff0000; ${LINE}"><b>b</b></span>`);
  assert.equal(toggled(`<p style="${LINE}">ab</p>`, 1), "block");
});

test("toggleStrike leaves an underline alone", () => {
  assert.equal(toggled('<span style="text-decoration: underline line-through">ab</span>', 2),
    '<span style="text-decoration: underline line-through">ab</span><span style="text-decoration: underline"><span>|</span></span>');
  const el = root(`<span style="${LINE}"></span>`);
  CS.char.toggleStrike(el.firstChild, el);
  assert.equal(el.innerHTML, "<span></span>");
  assert.equal(CS.char.isLeftover(el.firstChild), true);
});

const formatted = (html, name, on, from = 0, to = Infinity, has = false) => {
  const el = root(html);
  CS.char.setFormat(el, from, Math.min(to, CS.char.units(el)), name, on, has);
  return el.innerHTML;
};

test("a format goes round all of the text and takes the elements that have it already in", () => {
  assert.equal(formatted("<b>bo</b>ld <u>un</u>der", "underline", true), "<u><b>bo</b>ld under</u>");
  assert.equal(formatted("x <b>bo</b>ld <i>it</i>al", "italic", true), "<i>x <b>bo</b>ld ital</i>");
  assert.equal(formatted("<b>abc</b>def", "bold", true, 1, 6), "<b>abcdef</b>");
  assert.equal(formatted("<p>a <em>b</em><br></p><p>c</p>", "italic", true), "<p><i>a b</i><br></p><p><i>c</i></p>");
  assert.equal(formatted('a <a href="https://example.org">b</a> c', "bold", true), '<b>a <a href="https://example.org">b</a> c</b>');
  assert.equal(formatted("<ul>\n<li>a</li>\n<li>b</li>\n</ul>", "bold", true), "<ul>\n<li><b>a</b></li>\n<li><b>b</b></li>\n</ul>");
});

test("a line goes inside a coloured span; strike is a style and keeps an underline", () => {
  assert.equal(formatted('<span style="color: #ff0000">ab</span>', "underline", true), '<span style="color: #ff0000"><u>ab</u></span>');
  assert.equal(formatted('<span style="text-decoration: underline">ab</span>', "strike", true), '<span style="text-decoration: underline line-through">ab</span>');
  assert.equal(formatted("a<strike>b</strike><s>c</s>", "strike", true), '<span style="text-decoration: line-through">abc</span>');
});

test("a format is taken away in every form, the text round it keeps it", () => {
  assert.equal(formatted("<b>abc def</b>", "bold", false, 4), "<b>abc </b>def");
  assert.equal(formatted('<span style="font-weight: 700; color: #ff0000">abc</span>', "bold", false, 1, 2),
    '<span style="color: #ff0000"><b>a</b>b<b>c</b></span>');
  assert.equal(formatted('<b style="color: #ff0000">ab</b>', "bold", false), '<span style="color: #ff0000">ab</span>');
  assert.equal(formatted("<strike>abc</strike>", "strike", false, 1, 2),
    '<span style="text-decoration: line-through">a</span>b<span style="text-decoration: line-through">c</span>');
  assert.equal(formatted('<p style="text-decoration: underline">ab</p>', "underline", false, 0, 1), "<p>a<u>b</u></p>");
  assert.equal(formatted('<span style="vertical-align: super">ab</span>', "sup", false), "ab");
});

test("bold of a heading is switched off with a style and comes back without one", () => {
  const off = formatted("<h2>Title here</h2>", "bold", false, 6);
  assert.equal(off, '<h2>Title <span style="font-weight: normal">here</span></h2>');
  assert.equal(formatted(off, "bold", true, 6), "<h2>Title here</h2>");
  assert.equal(formatted("ab", "bold", false, 0, 2, true), '<span style="font-weight: normal">ab</span>');
});

test("subscript and superscript go for each other", () => {
  assert.equal(formatted("x<sub>2</sub>", "sup", true, 1), "x<sup>2</sup>");
  assert.equal(formatted("x<sub>23</sub>", "sup", true, 1, 2), "x<sup>2</sup><sub>3</sub>");
});

test("off and on again gives the same elements back", () => {
  for (const html of ["<b>abc def ghi</b>", "<p><b>abc</b> d</p>", '<span style="color: #ff0000"><b>abc def</b></span>']) {
    assert.equal(formatted(formatted(html, "bold", false, 1, 3), "bold", true, 1, 3), html);
  }
});

test("isLeftover knows the empty spans of the commands only", () => {
  const is = (html) => CS.char.isLeftover(root(html).firstChild);
  assert.equal(is(S("")), true);
  assert.equal(is(S("a")), false);
  assert.equal(is('<span id="x" style="font-size: 9pt"></span>'), false);
  assert.equal(is('<span style="display: inline-block"></span>'), false);
});

// ---- properties, clearing, letter case, size steps ----
const run = (html, fn) => {
  const el = root(html);
  fn(el);
  return el.innerHTML;
};
const red = (text) => `<span style="color: #ff0000">${text}</span>`;

test("a property goes into a span, inside a link for the colour and round it for the font", () => {
  const link = '<a href="https://example.org">cd</a>';
  assert.equal(run(`ab${link}`, (el) => CS.char.setRun(el, 0, 4, "color", "#ff0000")), `${red("ab")}<a href="https://example.org">${red("cd")}</a>`);
  assert.equal(run(`ab${link}`, (el) => CS.char.setRun(el, 0, 4, "font-family", "Arial")), `<span style="font-family: Arial">ab${link}</span>`);
});

test("taking a property away hands it to the text around", () => {
  assert.equal(run(red("abc def ghi"), (el) => CS.char.dropRun(el, 4, 7, "color")), `${red("abc ")}def${red(" ghi")}`);
  assert.equal(run('<font color="#ff0000">abc def</font>', (el) => CS.char.dropRun(el, 0, 3, "color")), `abc${red(" def")}`);
});

test("the rest of a <font> that is split is a span in pt with a font stack and #rrggbb", () => {
  const style = "font-size: 13.5pt; font-family: Arial, Helvetica, sans-serif; color: #ff0000";
  assert.equal(run('<font size="4" face="Arial" color="red">ab cd</font>', (el) => CS.char.clear(el, 0, 3)), `ab <span style="${style}">cd</span>`);
  assert.equal(run('<font size="+1">ab</font>', (el) => CS.char.clear(el, 0, 1)), 'a<span style="font-size: 13.5pt">b</span>');
  assert.equal(run('<font size="x">ab</font>', (el) => CS.char.clear(el, 0, 1)), "ab");
  assert.equal(run("<strike>ab</strike>", (el) => CS.char.clear(el, 0, 1)), 'a<span style="text-decoration: line-through">b</span>');
  assert.equal(typed('<font size="4" color="#ff0000">ab</font>', 1, (span, el) => CS.char.dropAtCaret(span, el, "color")),
    '<font size="4" color="#ff0000">a</font><span style="font-size: 13.5pt"><span>|</span></span><span style="font-size: 13.5pt; color: #ff0000">b</span>');
});

test("an element the editor marked counts as bare", () => {
  assert.equal(run('a <span _moz_dirty="" style="color: #ff0000">b</span> c', (el) => CS.char.dropRun(el, 2, 3, "color")), "a b c");
  const el = root('<span _moz_dirty="" style="color: #ff0000"></span>');
  assert.equal(CS.char.isLeftover(el.firstChild), true);
});

test("clearing takes every character format and keeps links, pictures and block layout", () => {
  const html = '<p style="margin-top: 6pt; font-size: 14pt"><b>ab</b><a href="https://example.org"><i>cd</i></a><img><sub>e</sub></p>';
  assert.equal(run(html, (el) => CS.char.clear(el, 0, 6)), '<p style="margin-top: 6pt">ab<a href="https://example.org">cd</a><img>e</p>');
});

test("clearing the middle keeps the formats round it, an inner colour too", () => {
  assert.equal(run("<b><i>abc def ghi</i></b>", (el) => CS.char.clear(el, 4, 7)), "<i><b>abc </b></i>def<i><b> ghi</b></i>");
  const blue = (text) => `<span style="color: #0000ff">${text}</span>`;
  assert.equal(run(red(`ab ${blue("cd ef gh")} ij`), (el) => CS.char.clear(el, 6, 8)),
    `${red("ab ")}${blue("cd ")}ef${blue(" gh")}${red(" ij")}`);
});

test("letter case: Greek capitals drop the accents and keep the syllables apart", () => {
  const cased = (text, mode) => run(text, (el) => CS.char.changeCase(el, 0, text.length, mode));
  assert.equal(cased("Άλλο ρολόι, μάιος ή όχι", "upper"), "ΑΛΛΟ ΡΟΛΟΪ, ΜΑΪΟΣ Ή ΟΧΙ");
  assert.equal(cased("é ΐ ᾷ", "upper"), "É Ϊ ΑΙ");
  assert.equal(cased("ΟΔΟΣ ΣΟΦΙΑΣ 5", "lower"), "οδος σοφιας 5");
  assert.equal(cased("άλλο ΈΡΓΟ don't", "title"), "Άλλο Έργο Don't");
  assert.equal(cased("ΤΙ ΕΙΝΑΙ; ΈΝΑ. δύο! OK; fine", "sentence"), "Τι ειναι; Ένα. Δύο! Ok; fine");
  assert.equal(cased("aBc Άλλο", "toggle"), "AbC άΛΛΟ");
});

test("letter case reads the word across elements and changes the chosen letters only", () => {
  assert.equal(run("<b>ΟΔΟ</b>Σ τέλος", (el) => CS.char.changeCase(el, 0, 10, "lower")), "<b>οδο</b>ς τέλος");
  assert.equal(run("ΟΔΟΣ", (el) => CS.char.changeCase(el, 1, 3, "title")), "ΟδοΣ");
});

test("size steps go to the next step up and down and stop at the ends", () => {
  assert.equal(CS.char.stepSize(10, true), 10.5);
  assert.equal(CS.char.stepSize(12.75, true), 14);
  assert.equal(CS.char.stepSize(12.75, false), 12);
  assert.equal(CS.char.stepSize(72, true), 72);
  assert.equal(CS.char.stepSize(8, false), 8);
});
