/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The format painter: reading a format, putting it on a range, and the arming states.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/char.js";
import "../../src/engine/para.js";
import "../../src/engine/style.js";
import "../../src/engine/painter.js";

const { CS } = globalThis;
const P = CS.painter;
const { window } = new JSDOM("");

const make = (html) => {
  const root = window.document.createElement("div");
  root.innerHTML = html;
  return root;
};
// The text node that holds `word`, and where the word starts in it.
function find(root, word) {
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.includes(word)) return [n, n.data.indexOf(word)];
  throw new Error(`no text ${word}`);
}
const at = (root, word) => P.pick(...find(root, word), root);
// What the mail program shows for text that nobody formats, and a format read on top of it.
const BASE = {
  font: "Arial", sizePt: 11, bold: false, italic: false, underline: false, strike: false, script: "none",
  color: "#000000", highlight: "none",
};
const seen = (root, word) => P.pick(...find(root, word), root, BASE);
// From the start of one word to the end of another.
function over(root, first, last = first) {
  const [startNode, startOffset] = find(root, first), [endNode, offset] = find(root, last);
  return { startNode, startOffset, endNode, endOffset: offset + last.length };
}
const caret = (root, word, shift = 1) => {
  const [node, offset] = find(root, word);
  return { startNode: node, startOffset: offset + shift, endNode: node, endOffset: offset + shift };
};
const F = (char = {}, para = {}, charStyleId = null) => P.validate({ char, para, charStyleId }).format;
const errors = (root) => CS.out.lintHtml(root.innerHTML, { window }).filter((f) => f.severity === "error");
function paint(html, first, last, format, opts) {
  const root = make(html);
  const result = P.apply(root, over(root, first, last), format, { base: BASE, ...opts });
  return { root, result, html: root.innerHTML };
}

// ---- pick ----------------------------------------------------------------------

test("pick reads declared character formats from all ancestors", () => {
  const root = make('<p style="font-family: \'Times New Roman\', serif; color: red"><span style="font-size: 16px; background-color: #ff0">'
    + "<b><i><u><s><sup>deep</sup></s></u></i></b></span></p>");
  assert.deepEqual(at(root, "deep").char, {
    font: "Times New Roman", sizePt: 12, bold: true, italic: true, underline: true, strike: true,
    script: "sup", color: "#ff0000", highlight: "#ffff00",
  });
});

test("pick: what nobody declares is null", () => {
  const format = at(make("<p>plain</p>"), "plain");
  assert.ok(Object.values(format.char).every((v) => v === null));
  assert.ok(Object.values(format.para).every((v) => v === null));
  assert.equal(format.charStyleId, null);
});

test("pick fills with the base what nobody declares, and only that", () => {
  const root = make('<p>plain <b style="color: #ff0000">red</b></p><h2>head</h2>');
  assert.deepEqual(seen(root, "plain").char, BASE);
  assert.deepEqual(seen(root, "red").char, { ...BASE, bold: true, color: "#ff0000" });
  assert.deepEqual([seen(root, "head").char.bold, seen(root, "head").char.sizePt], [true, 11]);
  assert.ok(Object.values(seen(root, "plain").para).every((v) => v === null));
  const odd = P.pick(...find(root, "plain"), root, { bold: "yes", sizePt: -1, color: "red", other: 1 }).char;
  assert.deepEqual([odd.bold, odd.sizePt, odd.color, "other" in odd], [null, null, "#ff0000", false]);
});

test("pick: with UNDECLARED as the base what nobody declares is the default, not a value", () => {
  const root = make('<p>plain <a href="https://example.org/">link</a></p><h2>head</h2><p style="color: var(--x); text-align: center; margin-left: 2em">odd</p>');
  const none = (word) => P.pick(...find(root, word), root, P.UNDECLARED);
  assert.deepEqual(none("plain").char, { font: "default", sizePt: "default", bold: false, italic: false, underline: false, strike: false,
    script: "none", color: "default", highlight: "none" });
  assert.deepEqual({ ...none("plain").para }, { ...P.UNDECLARED.para, styleId: null });
  // the mail program sets these, and what is declared in a way that is not read is left alone
  assert.equal(none("head").char.sizePt, null);
  assert.equal(none("link").char.color, null);
  assert.deepEqual([none("odd").char.color, none("odd").para.align, none("odd").para.indentLeftPt], [null, "center", null]);
  assert.ok(P.validate(none("plain")).ok);
  assert.equal(P.validate({ char: { bold: "default" } }).ok, false);
});

test("pick: the style sheets of the message count below the style of the element", () => {
  const root = make('<p class="house">one <b style="color: #ff0000">two</b></p>');
  const rules = (el) => (el.className === "house" ? "color: #1f4e79; font-family: Verdana; margin-left: 24pt; text-align: center" : "");
  const from = (word) => P.pick(...find(root, word), root, P.UNDECLARED, undefined, rules);
  assert.deepEqual([from("one").char.color, from("one").char.font, from("one").para.indentLeftPt, from("one").para.align], ["#1f4e79", "Verdana", 24, "center"]);
  assert.equal(from("two").char.color, "#ff0000");
  assert.equal(P.pick(...find(root, "one"), root, P.UNDECLARED).char.color, "default");
});

test("the default takes away and writes nothing", () => {
  const plain = P.validate(P.UNDECLARED.para ? { char: Object.fromEntries(Object.entries(P.UNDECLARED).filter(([k]) => k !== "para")), para: P.UNDECLARED.para } : {}).format;
  const styled = '<p style="font-family: Georgia; font-size: 14pt; color: #c00000; text-align: center; margin: 6pt 0pt 6pt 36pt; text-indent: 9pt">one two <b>three</b></p>';
  const bare = (html, a, b) => paint(html, a, b, plain, { base: undefined, margins: () => ({ topPt: 12, bottomPt: 12 }) }).html;
  assert.equal(bare(styled, "one", "three"), "<p>one two three</p>");
  assert.equal(bare('<p>one <span style="color: #c00000; font-size: 20pt">two</span> <font face="Georgia" color="#008000">three</font></p>', "one", "three"), "<p>one two three</p>");
  assert.match(bare(styled, "two", "two"), /^<p style="text-align: center[^"]*"><span style="[^"]*#c00000[^"]*">one <\/span>two<span/);
  // loose text and the text of a cell get no paragraph for nothing
  for (const html of ["one two three<br>", "<table><tbody><tr><td>one two three</td></tr></tbody></table>"]) assert.equal(bare(html, "one", "three"), html);
  // a table and a list lose it, and the rest of their text gets it back
  assert.equal(bare('<table style="color: #c00000"><tbody><tr><td>one two three</td><td>x</td></tr></tbody></table>', "one", "three"),
    '<table><tbody><tr><td>one two three</td><td><span style="color: #c00000">x</span></td></tr></tbody></table>');
  // what is declared round the root stays, and is said
  assert.deepEqual(paint("<p>one two three</p>", "one", "three", plain, { base: { ...BASE, color: "#c00000" } }).result.warnings, ["kept"]);
});

test("pick: the align attribute of a table places the table, not its text", () => {
  const root = make('<table align="center"><tbody><tr><td>cell</td><td align="right">own</td></tr></tbody></table>'
    + '<div align="center"><p>block</p></div><table style="text-align: center"><tbody><tr><td>css</td></tr></tbody></table>');
  assert.deepEqual(["cell", "own", "block", "css"].map((word) => at(root, word).para.align), [null, "right", "center", "center"]);
});

test("pick: a normal line height and one of a font shorthand are none", () => {
  const root = make('<p style="line-height: normal">one</p><p style="font: bold 11pt Arial">two</p><p style="font: 12px/1.5 Arial">three</p>'
    + '<p style="font: 12px/1.5 Arial; line-height: 2">four</p>');
  assert.deepEqual(["one", "two", "three", "four"].map((word) => at(root, word).para.lineSpacing), [null, null, null, 2]);
});

test("pick: baseline inside raised text is still raised; a u without its line has none", () => {
  const root = make('<p><sup>up <span style="vertical-align: baseline">base</span></sup> <u style="text-decoration: none">bare</u>'
    + ' <span style="vertical-align: baseline">flat</span></p>');
  assert.deepEqual(["base", "flat"].map((word) => at(root, word).char.script), ["sup", "none"]);
  assert.equal(at(root, "bare").char.underline, false);
});

test("pick: the paragraph part comes from a caret or from a paragraph with its end", () => {
  const root = make('<p style="text-align: center">aaa bbb</p><p>ccc</p>');
  const from = (range) => P.pick(range.startNode, range.startOffset, root, BASE, range).para.align;
  assert.equal(from(caret(root, "aaa")), "center");
  assert.equal(from(over(root, "aaa", "bbb")), "center");
  assert.equal(from(over(root, "bbb", "ccc")), "center");
  assert.equal(from(over(root, "aaa")), null);
  assert.equal(from({ ...over(root, "bbb"), endNode: root.lastChild, endOffset: 0 }), "center");
  assert.equal(from({ ...over(root, "bbb"), endOffset: 99 }), "center", "no range: as a caret");
});

test("pick never throws", () => {
  const root = make("<p>aaa</p><textarea>bbb</textarea>");
  for (const [node, offset, top] of [[null, 0, root], [{}, 0, root], ["p", 0, root], [root, 0, null], [root, 0, {}], [root, NaN, root],
    [root, -1, root], [root, 99, root], [root.ownerDocument, 0, root], [root.lastChild.firstChild, 0, root]]) {
    assert.equal(P.validate(P.pick(node, offset, top)).ok, true);
  }
});

test("pick reads <font>, <mark>, headings, th, shorthands and declared off", () => {
  const root = make('<p><font face="Arial" size="5" color="00ff00">font</font> <mark>mark</mark></p><h2>head</h2>'
    + '<table><tbody><tr><th>cellhead</th></tr></tbody></table><p><span style="font: italic bold 9pt/2 Verdana, sans-serif">short</span></p>'
    + '<h1><span style="font-weight: normal; text-decoration: none">light</span></h1><p style="background-color: #eeeeee">filled</p>');
  assert.deepEqual([at(root, "font").char.font, at(root, "font").char.sizePt, at(root, "font").char.color], ["Arial", 18, "#00ff00"]);
  assert.equal(at(root, "mark").char.highlight, "#ffff00");
  assert.equal(at(root, "head").char.bold, true);
  assert.equal(at(root, "head").char.sizePt, null);
  assert.equal(at(root, "cellhead").char.bold, true);
  assert.equal(at(root, "cellhead").para.align, "center");
  const short = at(root, "short").char;
  assert.deepEqual([short.bold, short.italic, short.sizePt, short.font], [true, true, 9, "Verdana"]);
  assert.deepEqual([at(root, "light").char.bold, at(root, "light").char.underline], [false, false]);
  assert.equal(at(root, "filled").char.highlight, null, "the fill of a paragraph is no highlight");
});

test("pick resolves % and em against the parent, and leaves them out without one", () => {
  const root = make('<div style="font-size: 20pt"><p style="font-size: 50%"><span style="font-size: 1.2em">rel</span></p></div>'
    + '<p><span style="font-size: 150%">alone</span><span style="font-size: x-large">word</span></p>'
    + '<div style="font-size: 10pt"><h3>bare</h3></div>');
  assert.equal(at(root, "rel").char.sizePt, 12);
  assert.equal(at(root, "alone").char.sizePt, null);
  assert.equal(at(root, "word").char.sizePt, 18);
  assert.equal(at(root, "bare").char.sizePt, null);
});

test("pick: a link has its own colour unless one is declared on or in it", () => {
  const root = make('<p style="color: #ff0000"><a href="https://example.com/">bare</a> <a href="https://example.com/" style="color: #00ff00">own</a> around</p>');
  assert.equal(at(root, "bare").char.color, null);
  assert.equal(at(root, "own").char.color, "#00ff00");
  assert.equal(at(root, "around").char.color, "#ff0000");
});

test("pick: a link draws its line itself unless it says otherwise", () => {
  const root = make('<p><a href="https://example.com/">bare</a> <a href="https://example.com/" style="text-decoration: none">none</a> <a name="x">anchor</a></p>');
  assert.deepEqual(["bare", "none", "anchor"].map((word) => at(root, word).char.underline), [true, false, null]);
  const result = P.apply(root, over(root, "bare"), F({ underline: false }));
  assert.deepEqual(result, { changed: false, withParagraph: false, warnings: ["kept"] });
});

test("pick reads the paragraph; the indent of a list item belongs to the list", () => {
  const css = "text-align: justify; line-height: 14pt; mso-line-height-rule: exactly; margin: 6pt 4pt 8pt 36pt; text-indent: -18pt";
  const root = make(`<p data-cs-style="quote" style="${css}">para</p><ul><li style="${css}">item</li></ul><p style="line-height: 150%">half</p>`);
  assert.deepEqual(at(root, "para").para, {
    align: "justify", lineSpacing: { exactPt: 14 }, spaceBeforePt: 6, spaceAfterPt: 8, indentLeftPt: 36,
    indentRightPt: 4, firstLinePt: -18, styleId: "quote",
  });
  const inItem = at(make(`<ul><li><p style="${css}">deep</p></li></ul>`), "deep").para;
  assert.deepEqual([inItem.spaceBeforePt, inItem.indentLeftPt, inItem.indentRightPt, inItem.firstLinePt], [6, null, null, null]);
  const item = at(root, "item").para;
  assert.deepEqual([item.spaceBeforePt, item.indentLeftPt, item.indentRightPt, item.firstLinePt], [6, null, null, null]);
  assert.equal(at(root, "half").para.lineSpacing, 1.5);
});

test("pick at an element point takes the text behind it, or the last one", () => {
  const root = make("<p><b>one</b>two</p><p></p>");
  const p = root.firstChild;
  assert.equal(P.pick(p, 0, root).char.bold, true);
  assert.equal(P.pick(p, 1, root).char.bold, null);
  assert.equal(P.pick(p, 2, root).char.bold, null);
  assert.equal(P.pick(root.lastChild, 0, root).char.bold, null);
  assert.equal(P.pick(window.document.createTextNode("x"), 0, root).char.font, null);
});

test("pick gives the character style, not the span of a paragraph style", () => {
  const root = make('<p><span data-cs-style="strong" style="font-weight: bold">marked</span></p>'
    + '<ul><li data-cs-style="heading1"><span data-cs-style="heading1">item</span></li></ul>');
  assert.equal(at(root, "marked").charStyleId, "strong");
  assert.equal(at(root, "item").charStyleId, null);
});

// ---- validate ------------------------------------------------------------------

test("validate gives a clean copy with every field, and refuses what is not good", () => {
  const good = P.validate({ char: { font: " Arial ", sizePt: 10.504, color: "red", highlight: "none" }, para: { lineSpacing: { exactPt: 12 } } });
  assert.equal(good.ok, true);
  assert.deepEqual([good.format.char.font, good.format.char.sizePt, good.format.char.color, good.format.char.bold, good.format.charStyleId],
    ["Arial", 10.5, "#ff0000", null, null]);
  const bad = P.validate(JSON.parse('{"char": {"font": "a; color: red", "sizePt": "12", "bold": 1, "__proto__": {"x": 1}},'
    + ' "para": {"align": "middle", "lineSpacing": {"exactPt": 12, "more": 1}, "styleId": "box", "spaceBeforePt": -1},'
    + ' "charStyleId": "a b", "extra": 1}'));
  assert.equal(bad.ok, false);
  assert.equal(bad.format, null);
  for (const name of ["extra", "char.font", "char.sizePt", "char.bold", "char.__proto__", "para.align", "para.lineSpacing",
    "para.styleId", "para.spaceBeforePt", "charStyleId"]) assert.ok(bad.errors.includes(name), name);
  const trap = { get char() { throw new Error("read"); } };
  for (const input of [null, 3, "x", [], { char: [] }, trap]) assert.equal(P.validate(input).ok, false);
});

// ---- apply ---------------------------------------------------------------------

test("part of a paragraph gets the character part only", () => {
  const { result, root } = paint('<p>one <b>two</b> three</p>', "two", "two", F({ font: "Arial", sizePt: 14, bold: false, italic: true }, { align: "center" }));
  assert.deepEqual(result, { changed: true, withParagraph: false, warnings: [] });
  const format = seen(root, "two").char;
  assert.deepEqual([format.font, format.sizePt, format.bold, format.italic], ["Arial", 14, false, true]);
  assert.equal(at(root, "one").char.font, null);
  assert.equal(root.firstChild.getAttribute("style"), null);
  assert.equal(root.textContent, "one two three");
  assert.deepEqual(errors(root), []);
});

test("off is taken from an ancestor by splitting it or by an overriding declaration", () => {
  const { root } = paint('<p style="font-weight: bold"><u><i>aaa bbb ccc</i></u></p>', "bbb", "bbb", F({ bold: false, italic: false, underline: false }));
  assert.deepEqual([seen(root, "bbb").char.bold, seen(root, "bbb").char.italic, seen(root, "bbb").char.underline], [false, false, false]);
  for (const word of ["aaa", "ccc"]) {
    assert.deepEqual([at(root, word).char.bold, at(root, word).char.italic, at(root, word).char.underline], [true, true, true], word);
  }
  assert.deepEqual(errors(root), []);
});

test("a line drawn by the paragraph is moved off the selection", () => {
  const { root, result } = paint('<p style="text-decoration: underline">aaa bbb ccc</p>', "bbb", "bbb", F({ underline: false }));
  assert.equal(result.warnings.length, 0);
  assert.equal(seen(root, "bbb").char.underline, false);
  assert.equal(at(root, "aaa").char.underline, true);
  assert.equal(at(root, "ccc").char.underline, true);
});

test("highlight none takes <mark> and a highlighted span apart", () => {
  const { root } = paint('<p><mark>aaa bbb</mark> <span style="background-color: #00ff00">ccc ddd</span></p>', "bbb", "ccc", F({ highlight: "none" }));
  assert.equal(seen(root, "bbb").char.highlight, "none");
  assert.equal(seen(root, "ccc").char.highlight, "none");
  assert.equal(at(root, "aaa").char.highlight, "#ffff00");
  assert.equal(at(root, "ddd").char.highlight, "#00ff00");
  assert.deepEqual(errors(root), []);
});

test("relative sizes and font shorthands inside the range give way", () => {
  const { root } = paint('<p><small>aaa</small> <span style="font: bold 8pt Verdana, sans-serif">bbb</span></p>', "aaa", "bbb",
    F({ font: "Georgia", sizePt: 16, bold: false }), { paragraph: false });
  for (const word of ["aaa", "bbb"]) {
    const c = seen(root, word).char;
    assert.deepEqual([c.font, c.sizePt, c.bold], ["Georgia", 16, false], word);
  }
  assert.deepEqual(errors(root), []);
});

test("plain text painted over formatted text gives plain text", () => {
  const plain = seen(make("<p>source</p>"), "source");
  assert.equal(paint('<p><b><span style="color: #ff0000">aaa</span></b></p>', "aaa", "aaa", plain).html, "<p>aaa</p>");
  assert.equal(paint('<p><mark><i>aaa</i></mark> <sub><s>bbb</s></sub></p>', "aaa", "bbb", plain).html, "<p>aaa bbb</p>");
  // only what an element round it sets needs a declaration that says off
  const { root } = paint('<p style="font-weight: bold; color: #ff0000"><i>aaa</i></p>', "aaa", "aaa", plain);
  assert.equal(root.innerHTML, '<p style="color: #ff0000"><span style="color: #000000">aaa</span></p>');
  const { root: part } = paint('<p><span style="color: #ff0000"><b>aaa bbb</b></span></p>', "bbb", "bbb", plain);
  assert.deepEqual(seen(part, "aaa").char, { ...BASE, bold: true, color: "#ff0000" });
  assert.deepEqual(seen(part, "bbb").char, BASE);
});

test("text that shows the format already is not written", () => {
  const html = '<p style="font-weight: bold; text-align: center"><span style="color: #ff0000">aaa</span></p><p>bbb</p>';
  const root = make(html);
  for (const word of ["aaa", "bbb"]) {
    const result = P.apply(root, over(root, word), seen(root, word), { base: BASE });
    assert.deepEqual([result.changed, result.warnings], [false, []], word);
  }
  assert.equal(root.innerHTML, html);
  const long = "<p>Plain words of a paragraph.</p>".repeat(200), many = make(long);
  P.apply(many, { startNode: many, startOffset: 0, endNode: many, endOffset: 200 }, F(BASE), { base: BASE });
  assert.ok(many.innerHTML.length < long.length * 1.05);
});

test("neighbours of the range keep what they show", () => {
  const { root } = paint('<p><b style="color: #ff0000">aaa <i>bbb</i> ccc</b></p>', "bbb", "bbb", F({ bold: false, color: "#00ff00", italic: false }));
  for (const word of ["aaa", "ccc"]) assert.deepEqual([seen(root, word).char.bold, seen(root, word).char.color], [true, "#ff0000"], word);
  assert.deepEqual(seen(root, "bbb").char, { ...BASE, color: "#00ff00" });
  assert.equal(root.textContent, "aaa bbb ccc");
});

test("text of the elements that are no message text is neither read nor written", () => {
  const css = "<style>p.x { color: red }</style>", field = "<textarea>note</textarea><select><option>one</option></select>";
  const root = make(`${css}<p>aaa</p>${field}<p>bbb</p>`);
  P.apply(root, { startNode: root, startOffset: 0, endNode: root, endOffset: root.childNodes.length }, F({ bold: true, color: "#c00000" }, { align: "right" }));
  assert.deepEqual([...root.querySelectorAll("style,textarea,select")].map((el) => el.outerHTML).join(""), css + field);
  assert.equal(root.querySelectorAll("p b").length, 2);
  assert.equal(root.querySelector("b style, span style, b textarea"), null);
  assert.equal(P.pick(root, 0, root).char.bold, true, "the text behind the style element");
  const inside = P.apply(root, over(root, "note"), F({ italic: true }));
  assert.equal(inside.changed, false);
});

test("links stay links, pictures and line breaks stay; the colour goes into the link", () => {
  const html = '<p>go <a href="https://example.com/">here now</a><br><img src="cid:a@example.com" width="1" height="1"> end</p>';
  const { root, result } = paint(html, "go", "end", F({ color: "#123456", bold: true }, { align: "right" }));
  assert.equal(result.withParagraph, true);
  assert.equal(root.querySelectorAll("a").length, 1);
  assert.equal(root.querySelector("a").getAttribute("href"), "https://example.com/");
  assert.equal(root.querySelectorAll("br,img").length, 2);
  assert.equal(at(root, "here").char.color, "#123456");
  assert.equal(at(root, "end").para.align, "right");
});

test("a whole paragraph or more takes the paragraph part; a part of one does not", () => {
  const format = F({}, { align: "center", spaceBeforePt: 3 });
  const html = "<p>aaa bbb</p><p>ccc ddd</p>";
  assert.equal(paint(html, "aaa", "bbb", format).result.withParagraph, true);
  assert.equal(paint(html, "bbb", "ccc", format).result.withParagraph, true);
  assert.equal(paint(html, "aaa", "aaa", format).result.withParagraph, false);
  assert.equal(paint(html, "aaa", "aaa", format).result.changed, false);
  assert.equal(paint(html, "aaa", "aaa", format, { paragraph: true }).result.withParagraph, true);
  assert.equal(paint(html, "aaa", "ccc", format, { paragraph: false }).result.withParagraph, false);
  const root = make(html), [node, offset] = find(root, "bbb");
  const beyond = P.apply(root, { startNode: node, startOffset: offset, endNode: root.lastChild, endOffset: 0 }, format);
  assert.equal(beyond.withParagraph, true, "the range holds the end of the paragraph");
  assert.equal(root.firstChild.getAttribute("style"), "text-align: center; margin-top: 3pt; margin-bottom: 0pt");
  assert.equal(root.lastChild.getAttribute("style"), null);
});

test("a margin that nobody declares comes from the caller", () => {
  const margins = () => ({ topPt: 12, bottomPt: 10.5 }), format = F({}, { indentLeftPt: 36 });
  const asked = paint("<p>aaa</p>", "aaa", "aaa", format, { margins });
  assert.equal(asked.root.firstChild.getAttribute("style"), "margin-top: 12pt; margin-bottom: 10.5pt; margin-left: 36pt");
  assert.deepEqual(asked.result.warnings, []);
  const without = "margin-top: 0pt; margin-bottom: 0pt; margin-left: 36pt";
  for (const bad of [undefined, () => null, () => ({ topPt: -1, bottomPt: "x" }), () => { throw new Error("no"); }]) {
    const { root, result } = paint("<p>aaa</p>", "aaa", "aaa", format, { margins: bad });
    assert.equal(root.firstChild.getAttribute("style"), without);
    assert.deepEqual(result.warnings, ["margins"]);
  }
  assert.deepEqual(paint('<p style="margin: 3pt 0pt">aaa</p>', "aaa", "aaa", format).result.warnings, [], "it declares them");
});

test("a first line hangs out only as far as the paragraph is indented", () => {
  const { result, html } = paint("<p>aaa</p>", "aaa", "aaa", F({}, { firstLinePt: -18 }));
  assert.equal(html, "<p>aaa</p>");
  assert.deepEqual(result.warnings, ["first-line"]);
  for (const [style, para] of [["margin: 0pt 0pt 0pt 36pt", { firstLinePt: -18 }], ["margin: 0pt", { firstLinePt: -18, indentLeftPt: 18 }]]) {
    const { root, result: ok } = paint(`<p style="${style}">aaa</p>`, "aaa", "aaa", F({}, para));
    assert.equal(at(root, "aaa").para.firstLinePt, -18);
    assert.deepEqual(ok.warnings, []);
  }
});

test("styles are applied with their look, and only with the style set", () => {
  const set = CS.style.builtins(), format = F({}, { styleId: "heading1" }, "strong");
  const { root, result } = paint("<p>aaa</p><p>bbb</p>", "aaa", "aaa", format, { set });
  assert.deepEqual([result.withParagraph, result.warnings], [true, []]);
  const head = root.firstChild;
  assert.deepEqual([head.nodeName, head.getAttribute("data-cs-style")], ["H1", "heading1"]);
  assert.ok(head.getAttribute("style").includes("font-size"));
  const span = head.querySelector("span[data-cs-style=strong]");
  assert.ok(span.getAttribute("style").includes("font-weight: bold"));
  assert.equal(root.lastChild.outerHTML, "<p>bbb</p>");
  const once = root.innerHTML;
  assert.equal(P.apply(root, over(root, "aaa"), format, { base: BASE, set }).changed, false);
  assert.equal(root.innerHTML, once);
  // what the format says beside the style comes on top
  const both = paint("<p>aaa</p>", "aaa", "aaa", F({ sizePt: 30 }, { styleId: "heading1", align: "right" }), { set }).root;
  assert.deepEqual([at(both, "aaa").char.sizePt, at(both, "aaa").para.align], [30, "right"]);
  for (const opts of [{}, { set: [] , paragraph: true }]) {
    const no = paint("<p>aaa</p>", "aaa", "aaa", F({}, { styleId: "gone" }, "gone"), opts);
    assert.deepEqual([no.html, no.result.warnings], ["<p>aaa</p>", ["style-set"]]);
  }
});

test("all paragraph fields are written inline and pass the output rules", () => {
  const set = CS.style.builtins();
  const para = {
    align: "justify", lineSpacing: { exactPt: 15 }, spaceBeforePt: 2, spaceAfterPt: 4, indentLeftPt: 20, indentRightPt: 10,
    firstLinePt: -12, styleId: "quote",
  };
  const { root } = paint("<p>aaa</p><div>bbb</div>", "aaa", "bbb", F({}, para), { set });
  assert.deepEqual(at(root, "aaa").para, para);
  assert.deepEqual(at(root, "bbb").para, para);
  assert.deepEqual(errors(root), []);
  const single = paint('<p style="line-height: 12pt; mso-line-height-rule: exactly">ccc</p>', "ccc", "ccc", F({}, { lineSpacing: 1.15 }));
  assert.equal(single.root.firstChild.getAttribute("style"), "line-height: 1.15; mso-line-height-alt: 115%");
});

test("a line spacing is written as the command for it writes it", () => {
  const full = "line-height: 1.5; mso-line-height-alt: 150%";
  for (const [css, want] of [["", full], ["line-height: 1.5", full], ["line-height: 150%", full], ["line-height: 2; mso-line-height-alt: 200%", full]]) {
    const { root } = paint(`<p${css && ` style="${css}"`}>aaa</p>`, "aaa", "aaa", F({}, { lineSpacing: 1.5 }));
    assert.equal(root.firstChild.getAttribute("style"), want, css);
    const own = make(`<p${css && ` style="${css}"`}>aaa</p>`);
    CS.para.setLineSpacing([own.firstChild], CS.para.lineSpacing({ multiple: 1.5 }));
    assert.equal(own.innerHTML, root.innerHTML);
  }
  const none = paint(`<p style="${full}">aaa</p>`, "aaa", "aaa", F({}, { lineSpacing: "normal" })).root;
  assert.doesNotMatch(none.innerHTML, /mso-/);
});

test("a list item keeps its list indent", () => {
  const { root } = paint('<ul><li style="margin-left: 18pt; margin-top: 0pt; margin-bottom: 0pt">aaa</li><li>bbb</li></ul>', "aaa", "bbb",
    F({}, { indentLeftPt: 50, firstLinePt: 5, spaceAfterPt: 7 }));
  const [one, two] = root.querySelectorAll("li");
  assert.equal(one.getAttribute("style"), "margin-left: 18pt; margin-top: 0pt; margin-bottom: 7pt");
  assert.equal(two.getAttribute("style"), "margin-top: 0pt; margin-bottom: 7pt");
  assert.deepEqual(errors(root), []);
  const inner = paint("<ul><li><p>aaa</p></li></ul>", "aaa", "aaa", F({}, { indentLeftPt: 50, firstLinePt: 5, spaceAfterPt: 7 })).root;
  assert.equal(inner.querySelector("p").getAttribute("style"), "margin-top: 0pt; margin-bottom: 7pt");
});

test("table cells get the text format and the alignment, the table nothing", () => {
  const table = '<table width="200" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="100" style="width: 100px"><p>aaa</p></td><td width="100" style="width: 100px">bbb</td></tr></tbody></table>';
  const { root, result } = paint(table, "aaa", "bbb", F({ sizePt: 9 }, { align: "right", spaceBeforePt: 9, indentLeftPt: 9 }));
  assert.equal(result.withParagraph, true);
  assert.equal(root.querySelector("table").getAttribute("style"), "border-collapse: collapse");
  for (const td of root.querySelectorAll("td")) assert.equal(td.getAttribute("style"), "width: 100px");
  for (const word of ["aaa", "bbb"]) {
    assert.equal(at(root, word).char.sizePt, 9);
    assert.equal(at(root, word).para.align, "right");
    assert.equal(at(root, word).para.indentLeftPt, null);
  }
  assert.equal(at(root, "aaa").para.spaceBeforePt, null);
  assert.deepEqual(errors(root), []);
  const no = paint(table, "aaa", "bbb", F({}, { spaceBeforePt: 9 }));
  assert.equal(no.result.changed, false);
  assert.equal(no.result.withParagraph, false);
});

test("lines of loose text become paragraphs", () => {
  const { root } = paint("aaa one<br>bbb <b>two</b><br>ccc", "aaa", "two", F({ italic: true }, { align: "center" }));
  assert.equal(root.children.length, 2);
  assert.deepEqual([...root.children].map((p) => p.textContent), ["aaa one", "bbb two"]);
  assert.equal(root.firstChild.getAttribute("style"), "margin-top: 0pt; margin-bottom: 0pt; text-align: center");
  assert.equal(root.lastChild.nodeType, 3);
  assert.deepEqual(errors(root), []);
});

test("loose text in a cell becomes a paragraph only for the alignment", () => {
  const table = '<table width="100" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="100" style="width: 100px">aaa<br>bbb</td></tr></tbody></table>';
  const { root } = paint(table, "aaa", "bbb", F({ bold: true }, { align: "center" }));
  assert.equal(root.querySelectorAll("td > p").length, 2);
  for (const word of ["aaa", "bbb"]) assert.deepEqual([at(root, word).char.bold, at(root, word).para.align], [true, "center"]);
  assert.deepEqual(errors(root), []);
  assert.equal(paint(table, "aaa", "bbb", F({}, { spaceAfterPt: 4 })).result.changed, false);
});

test("fenced parts are skipped with a warning", () => {
  const quote = '<blockquote type="cite"><p><b>quoted</b></p></blockquote>';
  const own = '<div data-cs-fence="">fenced</div>';
  const { root, result } = paint(`<p>aaa</p>${quote}<p>mid</p>${own}<p>zzz</p>`, "aaa", "zzz", F({ sizePt: 20, bold: true }, { align: "center" }));
  assert.deepEqual(result.warnings, ["fence"]);
  assert.equal(root.querySelector("blockquote").outerHTML, quote);
  assert.equal(root.querySelector("[data-cs-fence]").outerHTML, own);
  for (const word of ["aaa", "mid", "zzz"]) assert.equal(at(root, word).char.sizePt, 20);
  const inside = paint(quote, "quoted", "quoted", F({ sizePt: 20 }));
  assert.equal(inside.html, quote);
  assert.deepEqual(inside.result.warnings, ["fence"]);
});

test("nothing new reaches over a fenced part inside a line", () => {
  const inline = '<span data-cs-fence="">fenced</span>';
  const quote = '<blockquote type="cite">quoted</blockquote>';
  const format = F({ bold: true, color: "#ff0000", underline: true, highlight: "#ffff00" }, {}, "strong"), set = CS.style.builtins();
  for (const [html, fenced] of [[`<p>aaa ${inline} bbb</p>`, inline], [`aaa ${quote} bbb`, quote]]) {
    const { root, result } = paint(html, "aaa", "bbb", format, { paragraph: false, set });
    assert.deepEqual(result.warnings, ["fence"]);
    const el = root.querySelector("[data-cs-fence], blockquote");
    assert.equal(el.outerHTML, fenced);
    assert.equal(el.parentElement.closest("span"), null, html);
    assert.deepEqual([at(root, "aaa").char.bold, at(root, "bbb").char.bold, at(root, "bbb").charStyleId], [true, true, "strong"]);
  }
});

test("a fenced part without text gets nothing either", () => {
  const fence = '<div class="moz-signature"><button>x</button></div>';
  const { root } = paint(`<p>aaa</p>${fence}bbb`, "aaa", "bbb", F({ bold: true }, { align: "right", spaceAfterPt: 6 }));
  assert.equal(root.querySelector(".moz-signature").outerHTML, fence);
  assert.equal(at(root, "bbb").para.align, "right");
});

test("white space between two pieces of a line is text", () => {
  const { root } = paint("<b>aaa</b> <i>bbb</i><p>ccc</p>", "aaa", "bbb", F({ underline: true }), { paragraph: false });
  assert.equal(P.pick(root.childNodes[0], root.childNodes[0].childNodes.length, root).char.underline, true);
  const walker = window.document.createTreeWalker(root, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data === " ") assert.equal(P.pick(n, 0, root).char.underline, true);
  assert.equal(at(root, "ccc").char.underline, null);
});

test("a caret takes the word around it and the paragraph part", () => {
  const cases = [
    ["<p>Καλή σας ημέρα, φίλοι.</p>", "ημέρα", "ημέρα"],
    ["<p>Το απ’ αυτό</p>", "απ", "απ"],
    ["<p>the d’accord, e-mail.</p>", "accord", "d’accord"],
    ["<p>Στο Α.Π.Θ. σήμερα</p>", "Π", "Α.Π.Θ"],
    ["<p>the 3rd-floor plan</p>", "3rd", "3rd-floor"],
    ["<p>of 1234.56 m</p>", "1234", "1234.56"],
    ["<p>see (annex), now</p>", "annex", "annex"],
    ["<p>ab<b>cd</b>ef gh</p>", "cd", "abcdef"],
  ];
  for (const [html, word, expected] of cases) {
    const root = make(html);
    const result = P.apply(root, caret(root, word), F({ color: "#ff0000" }, { align: "center" }));
    assert.deepEqual([result.changed, result.withParagraph, result.warnings.length], [true, true, 0], html);
    assert.equal(at(root, word).para.align, "center");
    const red = [...root.querySelectorAll('[style*="color"]')].map((el) => el.textContent).join("");
    assert.equal(red, expected, html);
  }
  const root = make("<p>no -- word</p>");
  const result = P.apply(root, caret(root, "--", 1), F({ color: "#ff0000" }));
  assert.deepEqual(result, { changed: false, withParagraph: false, warnings: ["no-word"] });
  const off = make("<p>aaa</p>");
  assert.equal(P.apply(off, caret(off, "aaa"), F({ bold: true }, { align: "center" }), { paragraph: false }).withParagraph, false);
  const empty = make("<p><br></p>"), p = empty.firstChild;
  const point = { startNode: p, startOffset: 0, endNode: p, endOffset: 0 };
  assert.deepEqual(P.apply(empty, point, F({ bold: true }, { align: "center" })), { changed: true, withParagraph: true, warnings: [] });
  assert.equal(empty.innerHTML, '<p style="text-align: center"><br></p>');
});

test("the character style of the format marks the range", () => {
  const { root } = paint('<p>aaa <span data-cs-style="emphasis" style="font-style: italic">bbb</span> ccc <a href="https://example.com/">ddd</a></p>',
    "aaa", "ddd", F({ bold: true }, {}, "strong"), { paragraph: false, set: CS.style.builtins() });
  for (const word of ["aaa", "bbb", "ccc", "ddd"]) assert.equal(at(root, word).charStyleId, "strong", word);
  assert.equal(root.querySelectorAll("[data-cs-style=emphasis]").length, 0);
  assert.equal(root.querySelectorAll("a").length, 1);
  assert.deepEqual(errors(root), []);
});

test("a bad format or range changes nothing", () => {
  const root = make("<p>aaa</p>");
  const range = over(root, "aaa");
  assert.deepEqual(P.apply(root, range, { char: { sizePt: -1 } }).warnings, ["format"]);
  const format = F({ bold: true });
  for (const bad of [null, {}, { ...range, endOffset: 9 }, { ...range, startNode: window.document.createTextNode("x") },
    { ...range, startNode: {} }, { ...range, startNode: "p" }, { ...range, startOffset: 3, endOffset: 0 }]) assert.deepEqual(P.apply(root, bad, format).warnings, ["range"]);
  for (const bad of [null, {}, root.firstChild.firstChild]) assert.deepEqual(P.apply(bad, range, format).warnings, ["range"]);
  assert.equal(root.innerHTML, "<p>aaa</p>");
});

test("a line that is drawn from outside the copy stays, with a warning", () => {
  const root = make("<p>aaa</p>");
  root.setAttribute("style", "text-decoration: underline");
  const result = P.apply(root, over(root, "aaa"), F({ underline: false }));
  assert.deepEqual(result.warnings, ["kept"]);
});

test("an empty format changes nothing", () => {
  const html = "<p><b>aaa</b></p>bbb<br>ccc";
  const { result, html: out } = paint(html, "aaa", "ccc", F());
  assert.equal(out, html);
  assert.equal(result.changed, false);
});

test("the time grows with the length of the message, not with its square", () => {
  const para = (i) => `<p>${`<u>text <i>more</i> </u><mark>mark</mark> <b><span style="font-size: 11pt; color: #1f4e79">word${i} </span></b>`.repeat(4)}</p>`;
  const mail = Array.from({ length: 400 }, (_, i) => para(i)).join("");
  const time = (html, rangeOf, format) => {
    const root = make(html), text = root.textContent, range = rangeOf(root), start = performance.now();
    assert.equal(P.apply(root, range, format).changed, true);
    assert.equal(root.textContent, text);
    return performance.now() - start;
  };
  const all = (root) => ({ startNode: root, startOffset: 0, endNode: root, endOffset: root.childNodes.length });
  assert.ok(time(mail, all, F({ bold: true })) < 2000);
  assert.ok(time(mail, (root) => over(root, "word200"), F({ bold: false, sizePt: 12 })) < 200);
  assert.ok(time("some text<br>".repeat(800), all, F({ sizePt: 12 }, { spaceAfterPt: 0 })) < 2000);
});

// ---- arming --------------------------------------------------------------------

const format = F({ bold: true });
const run = (...events) => {
  let state = P.machine.initial();
  const effects = [];
  for (const type of events) {
    const step = P.machine.next(state, { type, format });
    state = step.state;
    effects.push(step.effects.map((e) => (e.code ? `${e.type}:${e.code}` : e.type)).join(" "));
  }
  return { state, effects };
};

test("one click arms for the next selection", () => {
  const { state, effects } = run("click", "selected", "selected");
  assert.deepEqual(effects, ["cursor-on", "apply cursor-off", ""]);
  assert.deepEqual(state, { mode: "idle", format: null });
});

test("a double click locks until Esc or a click", () => {
  for (const last of ["esc", "click"]) {
    const { state, effects } = run("dblclick", "selected", "selected", last, "selected");
    assert.deepEqual(effects, ["cursor-on", "apply", "apply", "cursor-off", ""], last);
    assert.equal(state.mode, "idle");
  }
  // as a browser sends it: two clicks, then the double click
  assert.equal(run("click", "click", "dblclick").state.mode, "locked");
  assert.equal(run("click", "dblclick").state.mode, "locked");
  assert.deepEqual(run("dblclick", "dblclick").effects, ["cursor-on", ""]);
});

test("the second click, Esc, a closed window and a gone source disarm", () => {
  assert.deepEqual(run("click", "click").effects, ["cursor-on", "cursor-off"]);
  for (const mode of ["click", "dblclick"]) {
    assert.deepEqual(run(mode, "esc").effects[1], "cursor-off");
    assert.deepEqual(run(mode, "compose-closed").effects[1], "cursor-off");
    assert.deepEqual(run(mode, "source-gone").effects[1], "cursor-off notice:source-gone");
    assert.equal(run(mode, "source-gone").state.format, null);
  }
  for (const type of ["selected", "esc", "compose-closed", "source-gone", "unknown"]) assert.deepEqual(run(type).effects, [""], type);
});

test("the format lives in the state, checked and as data", () => {
  const armed = P.machine.next(P.machine.initial(), { type: "click", format });
  assert.deepEqual(armed.state.format, format);
  const painted = P.machine.next(armed.state, { type: "selected" });
  assert.deepEqual(painted.effects[0], { type: "apply", format });
  assert.equal(armed.state.mode, "once", "the state that was handed in is not changed");
  const bad = P.machine.next(P.machine.initial(), { type: "click", format: { char: { sizePt: "big" } } });
  assert.deepEqual(bad, { state: { mode: "idle", format: null }, effects: [{ type: "notice", code: "no-format" }] });
});

test("typing and a closed popup end the painter that is on once, not the locked one", () => {
  const { machine } = P, format = F({ bold: true });
  for (const type of ["typed", "popup-closed"]) {
    assert.equal(machine.next({ mode: "once", format }, { type }).state.mode, "idle");
    assert.equal(machine.next({ mode: "locked", format }, { type }).state.mode, "locked");
    assert.deepEqual(machine.next(machine.initial(), { type }).effects, []);
  }
});

test("a state without a good format is idle", () => {
  for (const state of [{ mode: "locked" }, { mode: "once", format: null }, { mode: "locked", format: { char: { bold: 1 } } }]) {
    assert.deepEqual(P.machine.next(state, { type: "selected" }), { state: { mode: "idle", format: null }, effects: [] });
    assert.equal(P.machine.next(state, { type: "click", format }).state.mode, "once");
  }
});

test("a plain paragraph painted onto a centred and indented one makes it plain", () => {
  const source = make("<p>plain source</p>");
  const para = { align: "left", lineSpacing: "normal", spaceBeforePt: 0, spaceAfterPt: 0, indentLeftPt: 0, indentRightPt: 0, firstLinePt: 0 };
  const picked = P.pick(...find(source, "plain"), source, { ...BASE, para });
  assert.deepEqual([picked.para.align, picked.para.indentLeftPt, picked.para.lineSpacing], ["left", 0, "normal"]);
  assert.equal(P.validate(picked).ok, true);
  const shown = () => ({ align: "left", spaceBeforePt: 0, spaceAfterPt: 0, indentLeftPt: 0, indentRightPt: 0, firstLinePt: 0 });
  const target = make("<p style=\"text-align: center; margin-left: 36pt; line-height: 2; margin-top: 0pt; margin-bottom: 0pt\">target</p>");
  const result = P.apply(target, over(target, "target"), picked, { base: BASE, shown });
  assert.equal(result.changed, true);
  assert.equal(target.innerHTML, "<p style=\"text-align: left; margin-left: 0pt; margin-top: 0pt; margin-bottom: 0pt;\">target</p>".replace(/;">/, "\">"));
  // what already looks like the source is left alone
  const same = make("<p>target</p>");
  assert.equal(P.apply(same, over(same, "target"), picked, { base: BASE, shown }).changed, false);
  assert.equal(same.innerHTML, "<p>target</p>");
});

test("pick without base.para leaves the paragraph fields that are not declared empty", () => {
  const source = make("<p>plain source</p>");
  const picked = P.pick(...find(source, "plain"), source, BASE);
  assert.deepEqual([picked.para.align, picked.para.indentLeftPt], [null, null]);
});
