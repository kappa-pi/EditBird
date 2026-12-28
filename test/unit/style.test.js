/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/char.js";
import "../../src/engine/para.js";
import "../../src/engine/style.js";

const { CS } = globalThis;
const S = CS.style;
const { window } = new JSDOM("");
const body = (html) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document.body;
const set = () => S.builtins();
const def = (id) => set().find((d) => d.id === id);
const custom = (more) => ({ id: "mine", name: "Mine", kind: "paragraph", basedOn: "normal", ...more });
const lint = (el) => CS.out.lintHtml(el.innerHTML, { window }).filter((f) => f.severity === "error");
const styleOf = (el, name) => CS.cssText.getProp(el.getAttribute("style") || "", name);

// ---- definitions ----

test("the built-in set is complete and valid", () => {
  const result = S.validateSet(set());
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.set.map((d) => d.id), ["normal", "no-spacing", "title", "subtitle", "heading1", "heading2",
    "heading3", "quote", "intense-quote", "code", "emphasis", "strong"]);
});

test("builtins() hands out new objects, with the message default for Normal", () => {
  const mine = S.builtins({ font: "Calibri", sizePt: 11 });
  mine[0].name = "changed";
  assert.equal(S.builtins()[0].name, "Normal");
  assert.equal(S.resolve(mine, "no-spacing").font, "Calibri");
  assert.equal(S.resolve(mine, "code").sizePt, 10);
});

test("validate refuses what is not a definition", () => {
  const bad = [
    null, 5, "x", [], {}, custom({ id: "__x" }), custom({ id: "table-header" }), custom({ id: 'a"]' }), custom({ name: "" }),
    custom({ kind: "table" }), custom({ extra: 1 }), JSON.parse('{"id":"a","name":"a","kind":"paragraph","__proto__":{}}'),
    custom({ font: "a;color:red" }), custom({ font: "url(x)" }), custom({ sizePt: "12" }), custom({ sizePt: NaN }),
    custom({ sizePt: 4000 }), custom({ spaceBeforePt: -1 }), custom({ color: "red;x:y" }), custom({ align: "middle" }),
    custom({ lineSpacing: 99 }), custom({ lineSpacing: { exactPt: 12, x: 1 } }), custom({ bold: 1 }),
    custom({ font: "inherit" }), custom({ font: "Initial" }), custom({ name: "a\u202eb" }), custom({ name: "a\u2028b" }), custom({ name: "a\u0085b" }),
    custom({ highlight: "#ffff00" }), { id: "c", name: "c", kind: "character", align: "left" },
  ];
  for (const input of bad) assert.equal(S.validate(input).ok, false, JSON.stringify(input));
  const good = S.validate(custom({ color: "Red", lineSpacing: { exactPt: 14 }, sizePt: 10.5 }));
  assert.equal(good.def.color, "#ff0000");
  assert.equal(good.def.bold, null);
});

test("validateSet keeps the good definitions, mends what leads nowhere and names both", () => {
  const result = S.validateSet([
    ...set(), custom({ id: "a", basedOn: "b" }), custom({ id: "b", basedOn: "a" }), custom({ id: "c", basedOn: "a" }),
    custom({ id: "d", basedOn: "nothing" }), custom({ id: "e", basedOn: "strong" }), custom({ id: "normal" }),
    custom({ id: "f", next: "nothing" }),
  ]);
  assert.equal(result.ok, false);
  const got = Object.fromEntries(result.set.map((d) => [d.id, d]));
  assert.equal(result.set.length, set().length + 6);
  assert.deepEqual(["a", "b", "c", "d", "e"].map((id) => got[id].basedOn), ["normal", "a", "a", "normal", "normal"]);
  assert.equal(got.f.next, "normal");
  assert.deepEqual(result.errors.map((e) => `${e.id} ${e.field}`).sort(), ["a basedOn", "d basedOn", "e basedOn", "f next", "normal id"]);
  assert.deepEqual(S.validateSet(result.set), { ok: true, set: result.set, errors: [] });
  assert.equal(S.validateSet("x").ok, false);
});

test("validateSet protects the built-in styles", () => {
  const wrong = S.validateSet([{ id: "normal", name: "N", kind: "character", bold: true }, { id: "heading1", name: "", kind: "paragraph" }], { font: "Calibri", sizePt: 11 });
  assert.deepEqual(wrong.errors, [{ id: "normal", field: "kind" }, { id: "heading1", field: "name" }]);
  assert.equal(wrong.set[0].font, "Calibri");
  assert.deepEqual(wrong.set, S.validateSet(S.builtins({ font: "Calibri", sizePt: 11 })).set.sort((a, b) => (b.id === "heading1") - (a.id === "heading1")).sort((a, b) => (b.id === "normal") - (a.id === "normal")));
  const one = S.validateSet([custom({ next: null })]);
  assert.equal(one.ok, true, "a missing built-in style is no error");
  assert.equal(one.set.length, set().length + 1);
  const own = Array.from({ length: 201 }, (_, i) => custom({ id: `s${i}` }));
  assert.deepEqual(S.validateSet(own).set, S.validateSet(set()).set);
  assert.equal(S.validateSet([...set(), ...own.slice(1)]).ok, true);
  for (const input of [null, "x", {}, Array(1000)]) assert.deepEqual(S.validateSet(input).set, S.validateSet(set()).set);
});

test("resolve inherits through basedOn and refuses cycles", () => {
  const all = [...set(), custom({ basedOn: "heading2", color: "#c00000" })];
  const d = S.resolve(all, "mine");
  assert.equal(d.font, "Aptos Display");
  assert.equal(d.sizePt, 16);
  assert.equal(d.color, "#c00000");
  assert.equal(d.tag, "h2");
  assert.equal(d.next, "normal");
  assert.equal(S.resolve(all, "quote").tag, "p");
  assert.equal(S.resolve([custom({ basedOn: "mine" })], "mine").basedOn, "normal");
  assert.equal(S.resolve(all, "nothing"), null);
});

// ---- apply ----

test("a heading is written as h1 to h3, inline, with both margins and a mark", () => {
  for (const [id, tag] of [["heading1", "h1"], ["heading2", "h2"], ["heading3", "h3"]]) {
    const el = body('<p>a <b>b</b> <span style="color: #ff0000">c</span></p>');
    const result = S.apply([el.firstChild], def(id));
    assert.equal(result.blocks[0], el.firstChild);
    assert.equal(el.firstChild.localName, tag);
    assert.equal(el.firstChild.getAttribute("data-cs-style"), id);
    assert.equal(styleOf(el.firstChild, "font-weight"), "normal");
    assert.equal(el.firstChild.innerHTML, 'a <b>b</b> <span style="color: #ff0000">c</span>');
    assert.deepEqual(lint(el), []);
  }
});

test("every built-in paragraph style passes the output rules and is read back", () => {
  for (const d of set().filter((x) => x.kind === "paragraph")) {
    const el = body("<p>κείμενο</p><ul><li>στοιχείο</li></ul>");
    S.apply([el.firstChild, el.querySelector("li")], d);
    assert.deepEqual(lint(el), [], d.id);
    assert.equal(S.read(el.firstChild), d.id);
    assert.equal(S.read(el.querySelector("li")), d.id);
    assert.equal(el.querySelector("li").localName, "li");
  }
});

test("applying twice writes the same, and Normal takes a style's look away", () => {
  const el = body('<p style="mso-x: 1; margin: 5pt" align="center">a</p>');
  const once = S.apply([el.firstChild], def("intense-quote")).blocks[0].outerHTML;
  assert.equal(S.apply([el.firstChild], def("intense-quote")).blocks[0].outerHTML, once);
  S.apply([el.firstChild], def("normal"));
  assert.equal(el.innerHTML, '<p style="mso-x: 1; font-family: Aptos, Calibri, Arial, Helvetica, sans-serif; font-size: 12pt; '
    + 'margin-top: 0pt; margin-right: 0pt; margin-bottom: 0pt; margin-left: 0pt" data-cs-style="normal">a</p>');
});

test("loose lines become paragraphs; a bad definition changes nothing", () => {
  const el = body("one<br>two");
  const all = el.ownerDocument.createRange();
  all.selectNodeContents(el);
  const lines = CS.para.paragraphsIn(el, all);
  assert.equal(S.apply(lines, custom({ sizePt: -1 })).ok, false);
  assert.equal(el.innerHTML, "one<br>two");
  S.apply(lines, def("quote"));
  assert.deepEqual([...el.children].map((p) => p.textContent), ["one", "two"]);
});

test("preformatted text keeps lines and spaces when it gets another style", () => {
  const el = body("<pre>if a\n    b  c</pre>");
  S.apply([el.firstChild], def("code"));
  assert.equal(el.firstChild.localName, "p");
  assert.equal(el.firstChild.innerHTML, "if a<br>\u00a0\u00a0\u00a0 b\u00a0 c".replace(/\u00a0/g, "&nbsp;"));
});

test("preformatted text shows the same number of spaces", () => {
  // What a reader sees: spaces in a row are one, and none at the start and the end of a line.
  const seen = (el) => el.innerHTML.replace(/<br>/g, "\n").replace(/<[^>]*>/g, "").split("\n")
    .map((line) => line.replace(/ +/g, " ").replace(/^ | $/g, "").replace(/&nbsp;/g, " ")).join("\n");
  for (let n = 1; n <= 9; n += 1) {
    const gap = " ".repeat(n);
    const el = body(`<pre>α${gap}β${gap}\n${gap}γ<b>${gap}δ </b>${gap}<i>ε</i>\n\n\tζ</pre>`);
    const want = el.textContent.replace("\t", "    ");
    S.apply([el.firstChild], def("code"));
    assert.equal(seen(el.firstChild), want);
  }
});

test("keepTag leaves the element as it is", () => {
  const el = body("<h4>a</h4>");
  S.apply([el.firstChild], custom({ keepTag: true }));
  assert.equal(el.firstChild.localName, "h4");
});

test("a character style goes on spans round the range; direct formatting stays", () => {
  const el = body('<p>one <b>two</b> <span style="color: #ff0000">three</span> <a href="https://example.com">four</a></p>');
  const p = el.firstChild;
  S.apply([p], def("strong"), { from: 2, to: CS.char.units(p) });
  assert.equal(p.textContent, "one two three four");
  assert.ok(p.querySelector("b"));
  assert.ok(p.querySelector('span[style="color: #ff0000"]'));
  assert.ok(p.querySelector('a > span[data-cs-style="strong"]'));
  assert.equal(p.firstChild.data, "on");
  assert.deepEqual(lint(el), []);
  const span = p.querySelector("[data-cs-style]");
  assert.equal(S.read(span), "strong");
  S.apply([p], def("emphasis"), { from: 2, to: CS.char.units(p) });
  assert.equal(p.querySelectorAll('[data-cs-style="strong"]').length, 0);
  S.clear([p]);
  assert.equal(p.querySelectorAll("span[data-cs-style]").length, 0);
  assert.equal(p.getAttribute("data-cs-style"), "normal");
  assert.ok(p.querySelector('span[style="color: #ff0000"]'));
});

test("a character style over two paragraphs starts and ends inside them", () => {
  const el = body("<p>abc</p><p>def</p><p>ghi</p>");
  S.apply([...el.children], def("emphasis"), { from: 1, to: 2 });
  assert.deepEqual([...el.querySelectorAll("span")].map((s) => s.textContent), ["bc", "def", "gh"]);
});

test("part of a character style gets the other one alone", () => {
  const el = body("<p>abcdef</p>");
  S.apply([el.firstChild], def("strong"));
  S.apply([el.firstChild], def("emphasis"), { from: 2, to: 4 });
  assert.deepEqual([...el.querySelectorAll("span")].map((s) => [s.textContent, S.read(s)]),
    [["ab", "strong"], ["cd", "emphasis"], ["ef", "strong"]]);
  assert.equal(el.querySelectorAll("span span").length, 0);
});

test("the writer's formatting on the span of a character style stays", () => {
  const start = () => {
    const el = body("<p>Ο Νίκος έγραψε</p>");
    S.apply([el.firstChild], def("strong"), { from: 2, to: 7 });
    CS.char.setRun(el.firstChild, 2, 7, "color", "#c00000");
    assert.equal(el.querySelector("span").getAttribute("style"), "font-weight: bold; color: #c00000");
    return el;
  };
  const el = start();
  S.applyAgain(el, set(), "strong");
  assert.equal(styleOf(el.querySelector("span"), "color"), "#c00000");
  S.apply([el.firstChild], def("emphasis"), { from: 2, to: 7 });
  assert.equal(el.innerHTML, '<p>Ο <span style="color: #c00000; font-style: italic" data-cs-style="emphasis">Νίκος</span> έγραψε</p>');
  S.clear([el.firstChild]);
  assert.equal(el.firstChild.innerHTML, 'Ο <span style="color: #c00000">Νίκος</span> έγραψε');
  // The new style sets a colour too: the writer's shows as before, on a span inside.
  const other = start();
  S.apply([other.firstChild], { id: "blue", name: "Blue", kind: "character", color: "#0000ff", underline: true }, { from: 2, to: 7 });
  assert.equal(other.querySelector("span").innerHTML, '<span style="color: #c00000">Νίκος</span>');
  assert.equal(styleOf(other.querySelector("span"), "color"), "#0000ff");
});

test("a line through a word with an underlining style stays", () => {
  const under = { id: "under", name: "Under", kind: "character", underline: true };
  const all = [...set(), under];
  const el = body('<p><span style="text-decoration: underline line-through" data-cs-style="under">λέξη</span></p>');
  S.applyAgain(el, all, "under");
  assert.deepEqual(styleOf(el.querySelector("span"), "text-decoration").split(" ").sort(), ["line-through", "underline"]);
  S.clear([el.firstChild], { set: all });
  assert.equal(el.querySelector("span").getAttribute("style"), "text-decoration: line-through");
});

test("the indent of a list item belongs to its list", () => {
  const item = '<li style="margin-left: 18pt; margin-right: 4pt; text-indent: -9pt; margin-top: 0pt; margin-bottom: 0pt">ένα</li>';
  const indent = (el) => ["margin-left", "margin-right", "text-indent"].map((name) => styleOf(el.querySelector("li"), name));
  const el = body(`<ol>${item}</ol>`);
  for (const id of ["intense-quote", "normal"]) {
    S.apply([el.querySelector("li")], def(id));
    S.applyAgain(el, set(), id);
    assert.deepEqual(indent(el), ["18pt", "4pt", "-9pt"]);
    assert.equal(styleOf(el.querySelector("li"), "margin-top"), id === "normal" ? "0pt" : "18pt");
    const li = el.querySelector("li"), mark = li.getAttribute("data-cs-style");
    li.removeAttribute("data-cs-style");
    assert.equal(S.read(li), mark, "read by its look");
    li.setAttribute("data-cs-style", mark);
  }
  S.clear([el.querySelector("li")]);
  assert.deepEqual(indent(el), ["18pt", "4pt", "-9pt"]);
  assert.equal(S.fromSelection(el.querySelector("li")).indentLeftPt, null);
  const short = body('<ul><li style="margin: 1pt 2pt 3pt 4pt">α</li></ul>');
  S.apply([short.querySelector("li")], def("quote"));
  assert.deepEqual(["top", "right", "bottom", "left"].map((side) => styleOf(short.querySelector("li"), `margin-${side}`)), ["8pt", "2pt", "8pt", "4pt"]);
});

test("a style on a list item does not show on the items of its sub-list", () => {
  const inner = '<ul><li>παιδί</li><li style="color: #008000">δεύτερο</li></ul>';
  const el = body(`<ul><li>γονέας <b>έντονο</b> <a href="https://example.com/">σύνδεσμος</a>${inner}</li></ul>`);
  const li = el.querySelector("li"), sub = () => li.querySelector("ul");
  S.apply([li], def("quote"));
  for (const name of ["font-family", "font-size", "font-style", "color"]) assert.equal(styleOf(li, name), null, name);
  const spans = [...li.querySelectorAll("span")];
  assert.deepEqual(spans.map((s) => s.textContent), ["γονέας έντονο σύνδεσμος"]);
  assert.equal(styleOf(spans[0], "font-style"), "italic");
  assert.equal(styleOf(li, "text-align"), "center");
  assert.equal(styleOf(sub(), "text-align"), "left");
  assert.deepEqual([S.read(li), S.read(spans[0]), S.read(sub().firstChild)], ["quote", null, "normal"]);
  assert.deepEqual(lint(el), []);
  const once = el.innerHTML;
  S.applyAgain(el, set(), "quote");
  assert.equal(el.innerHTML, once);
  S.apply([li], def("heading1"));
  assert.equal(li.querySelectorAll("span").length, 1);
  assert.equal(sub().outerHTML, inner, "the sub-list is as it was");
  S.apply([li], def("strong"));
  assert.equal(sub().querySelectorAll("span").length, 0);
  assert.equal(li.querySelector('[data-cs-style="heading1"] > [data-cs-style="strong"]').textContent, "γονέας έντονο ");
  S.clear([li]);
  assert.equal(li.querySelectorAll('[data-cs-style="strong"], [data-cs-style="heading1"]').length, 0);
  assert.equal(sub().outerHTML, inner);
  // What the item said itself, its sub-items go on showing.
  const plain = body(`<ul><li style="color: #c00000; line-height: 1.5">α${inner}</li></ul>`);
  S.apply([plain.querySelector("li")], def("normal"));
  assert.equal(plain.querySelector("li > ul").getAttribute("style"), "color: #c00000; line-height: 1.5; mso-line-height-alt: 150%");
  // An item that was styled before it got a sub-list.
  const late = body("<ul><li>α</li></ul>");
  S.apply([late.querySelector("li")], def("heading1"));
  late.querySelector("li").insertAdjacentHTML("beforeend", inner);
  S.applyAgain(late, set(), "heading1");
  assert.equal(late.querySelector("li > ul").outerHTML, inner);
  assert.equal(styleOf(late.querySelector("li"), "font-size"), null);
});

test("nothing to do and a bad range are refused, with nothing changed", () => {
  const el = body("<p>Καλημέρα</p><div><p>α</p></div><table><tbody><tr><td>β</td></tr></tbody></table><p><br></p>"), html = el.innerHTML;
  const p = el.firstChild, reason = (blocks, id, opts) => S.apply(blocks, def(id), opts).reason;
  for (const range of [{ from: NaN }, { from: 1.5 }, { to: "3" }, { to: Infinity }]) assert.equal(reason([p], "strong", range), "range");
  assert.equal(reason([p], "strong", { from: 5, to: 2 }), "nothing");
  assert.equal(reason([p], "strong", { from: 90, to: 99 }), "nothing");
  assert.equal(reason([el.lastChild], "strong"), "nothing");
  assert.equal(reason([el.querySelector("td")], "quote"), "nothing");
  assert.equal(reason([el.children[1]], "quote"), "nothing");
  assert.equal(el.innerHTML, html);
  assert.equal(S.apply([p], def("strong"), { from: -5, to: 99 }).ok, true);
  assert.equal(p.querySelector("span").textContent, "Καλημέρα");
});

test("odd arguments give an answer and change nothing", () => {
  const el = body('<p data-cs-style="heading1">α</p>'), html = el.innerHTML, p = el.firstChild;
  for (const blocks of [null, undefined, "p", {}, [], [null], ["p"], [[]], [[null]], [[p, p]], [p, [p]]]) {
    assert.equal(S.apply(blocks, def("quote")).reason, "selection");
    assert.equal(S.clear(blocks).reason, "selection");
  }
  for (const all of [[null], "x", {}, 5, [{ id: "a" }]]) {
    assert.equal(S.resolve(all, "a"), null);
    assert.equal(S.applyAgain(el, all, 'a"]').reason, "style");
    assert.equal(S.remove(el, all, 'a"]').reason, "style");
    assert.equal(S.rename(all, "a", "b").ok, false);
    assert.equal(S.read(p, all), "heading1");
  }
  for (const root of [null, undefined, "x", {}, [null]]) {
    assert.equal(S.applyAgain(root, set(), "quote").reason, "selection");
    assert.equal(S.remove(root, [...set(), custom()], "mine").reason, "selection");
  }
  for (const node of [null, undefined, "x", {}, p.firstChild]) {
    assert.deepEqual([S.read(node), S.fromSelection(node), S.wrapLoose(node), S.afterEnter(node, p), S.afterEnter(p, node)], [null, null, null, null, null]);
  }
  assert.equal(S.apply([p], { ...def("normal"), kind: "character" }).reason, "style");
  assert.equal(el.innerHTML, html);
});

test("a character of two units is not split", () => {
  const el = body("<p>α😀β</p>");
  S.apply([el.firstChild], def("strong"), { from: 2, to: 4 });
  assert.equal(el.querySelector("span").textContent, "😀β");
  const end = body("<p>α😀β</p>");
  S.apply([end.firstChild], def("strong"), { from: 0, to: 2 });
  assert.equal(end.querySelector("span").textContent, "α😀");
});

test("deep and long paragraphs are quick", () => {
  const deep = body("<p></p>");
  let at = deep.firstChild;
  for (let i = 0; i < 3000; i += 1) at = at.appendChild(deep.ownerDocument.createElement("span"));
  at.textContent = "βαθιά";
  const long = body(`<p>${"<b>λέξη</b> <i>δύο</i> ".repeat(1500)}</p>`);
  for (const p of [deep.firstChild, long.firstChild]) {
    const text = p.textContent, start = performance.now();
    S.apply([p], def("strong"), { from: 1, to: text.length });
    assert.ok(performance.now() - start < 2000);
    assert.equal(p.textContent, text);
  }
});

test("a paragraph with a typed legal number keeps its hanging indent under a style", () => {
  const html = '<p style="margin-top: 0pt; margin-bottom: 13pt; margin-left: 39.6pt; text-indent: -21.6pt">'
    + '<span data-cs-num="l2 dot n1.1. t0pt b13pt">1.1.&nbsp; </span>Text</p>';
  const el = body(html + html);
  for (const id of ["heading1", "intense-quote", "normal"]) {
    const styled = S.apply([el.firstChild], def(id)).blocks[0];
    assert.deepEqual([styleOf(styled, "margin-left"), styleOf(styled, "text-indent")], ["39.6pt", "-21.6pt"], id);
    assert.equal(styleOf(styled, "margin-top"), { "heading1": "18pt", "intense-quote": "18pt", "normal": "0pt" }[id]);
    assert.equal(styled.querySelector("[data-cs-num]").textContent, "1.1.\u00a0 ");
    assert.deepEqual(lint(el), []);
  }
  const plain = S.bare([el.firstChild], set())[0];
  assert.deepEqual([styleOf(plain, "margin-left"), styleOf(plain, "text-indent"), plain.hasAttribute("data-cs-style")], ["39.6pt", "-21.6pt", false]);
  assert.deepEqual(lint(el), []);
  // the shorthand holds the indent too
  const short = body('<p style="margin: 1pt 2pt 3pt 18pt; text-indent: -18pt"><span data-cs-num="l1 dot n1.">1.&nbsp;&nbsp; </span>a</p>');
  const kept = S.apply([short.firstChild], def("heading2")).blocks[0];
  assert.deepEqual(["margin-left", "margin-top", "text-indent"].map((name) => styleOf(kept, name)), ["18pt", "8pt", "-18pt"]);
});

// ---- read, new style, apply again, rename, remove ----

test("read matches the look of an unmarked paragraph", () => {
  const el = body('<p>a</p><h1>b</h1><p>c</p><p style="color: #123456">d</p>');
  assert.equal(S.read(el.children[0]), "normal");
  assert.equal(S.read(el.children[1]), null);
  S.apply([el.children[2]], def("heading2"));
  el.children[2].removeAttribute("data-cs-style");
  assert.equal(S.read(el.children[2]), "heading2");
  assert.equal(S.read(el.children[3]), null);
  assert.equal(S.read(el), null);
});

test("bare() takes away what a paragraph style owns, and the mark", () => {
  const el = body('<h1 id="a">x <span style="color: #c00000">y</span></h1><p style="letter-spacing: 1pt">z</p><ul><li>i<ul><li>j</li></ul></li></ul>');
  const blocks = S.apply([el.children[0], el.children[1], el.querySelector("li")], def("quote")).blocks;
  const plain = S.bare(S.apply(blocks, def("normal")).blocks, set());
  assert.equal(plain[0].outerHTML, '<p id="a">x <span style="color: #c00000">y</span></p>');
  assert.equal(plain[1].outerHTML, '<p style="letter-spacing: 1pt">z</p>');
  assert.equal(el.querySelector("ul").outerHTML, "<ul><li>i<ul><li>j</li></ul></li></ul>");
  assert.equal(S.read(plain[0]), "normal");
  assert.deepEqual(lint(el), []);
});

test("read answers only with a style of the set", () => {
  const el = body('<p data-cs-style="gone">α <span data-cs-style="quote">β</span></p><pre>γ</pre><p data-cs-style="strong" style="font-size: 9pt">δ</p>');
  assert.equal(S.read(el.children[0]), "normal");
  assert.equal(S.read(el.querySelector("span")), null);
  assert.equal(S.read(el.children[1]), null);
  assert.equal(S.read(el.children[2]), null);
  // A set changed in place is a new set.
  const all = [...set(), custom({ sizePt: 9 })];
  assert.equal(S.read(el.children[2], all), "mine");
  all.at(-1).sizePt = 8;
  assert.equal(S.read(el.children[2], all), null);
});

test("a line spacing of a style has its value for Word, and goes with the style", () => {
  const spaced = custom({ lineSpacing: 1.5 }), el = body("<p>a</p>");
  S.apply([el.firstChild], spaced, { set: [...set(), spaced] });
  assert.match(el.firstChild.getAttribute("style"), /line-height: 1\.5; mso-line-height-alt: 150%/);
  assert.equal(S.read(el.firstChild, [...set(), spaced]), "mine");
  S.apply([el.firstChild], def("normal"), { set: [...set(), spaced] });
  assert.doesNotMatch(el.innerHTML, /line-height/);
});

test("a line height in per cent is a multiple", () => {
  const el = body('<p style="line-height: 115%; margin-top: 0pt; margin-bottom: 0pt">α</p>');
  const made = S.fromSelection(el.firstChild);
  assert.equal(made.lineSpacing, 1.15);
  assert.equal(S.read(el.firstChild, [...set(), made]), "custom");
});

test("new style from selection takes what all of the text has", () => {
  const el = body('<p style="text-align: center; margin-top: 3pt; margin-bottom: 0pt; line-height: 1.5">'
    + '<b><span style="color: #c00000; font-size: 15pt">a</span></b><span style="color: #c00000; font-size: 15pt"><b>b</b></span></p>');
  const made = S.fromSelection(el.firstChild, { id: "mine", name: "Mine" });
  assert.equal(S.validate(made).ok, true);
  assert.deepEqual([made.basedOn, made.next, made.bold, made.italic, made.color, made.sizePt, made.align, made.lineSpacing, made.spaceBeforePt],
    ["normal", "mine", true, false, "#c00000", 15, "center", 1.5, 3]);
  const other = body("<p>z</p>");
  S.apply([other.firstChild], made, { set: [...set(), made] });
  assert.equal(S.read(other.firstChild, [...set(), made]), "mine");
});

test("new style from a plain paragraph in a quote is not the quote", () => {
  const el = body("<p>a</p>");
  S.apply([el.firstChild], def("quote"));
  el.firstChild.setAttribute("style", "margin-top: 0pt; margin-bottom: 0pt");
  const made = S.fromSelection(el.firstChild);
  assert.deepEqual([made.basedOn, made.italic, made.align, made.color], ["quote", false, "left", "auto"]);
});

test("apply again changes every marked block and leaves quotes alone", () => {
  const quote = '<blockquote type="cite"><h1 data-cs-style="heading1">old</h1></blockquote>';
  const el = body(`<p>a</p><p>b <span>c</span></p>${quote}`);
  S.apply([el.children[0]], def("heading1"));
  S.apply([el.children[1]], def("strong"), { from: 2, to: 3 });
  const changed = set().map((d) => (d.id === "heading1" ? { ...d, color: "#00ff00" } : d.id === "strong" ? { ...d, bold: false, color: "#0000ff" } : d));
  assert.equal(S.applyAgain(el, changed, "heading1").blocks.length, 1);
  assert.equal(S.applyAgain([el], changed, "strong").blocks.length, 1);
  assert.equal(styleOf(el.querySelector("h1"), "color"), "#00ff00");
  assert.equal(el.querySelector("span[data-cs-style]").getAttribute("style"), "font-weight: normal; color: #0000ff");
  assert.ok(el.innerHTML.endsWith(quote));
  assert.equal(S.applyAgain(el, changed, "nothing").ok, false);
});

test("apply again with the set before the change tells the style from the writer", () => {
  const mark = (more) => ({ id: "mark", name: "Mark", kind: "character", sizePt: 9, ...more });
  const old = [...set(), mark({ highlight: "#ffff00" })], now = [...set(), mark({ sizePt: 10 })];
  const el = body("<p>αβγ</p><p>δεζ</p>");
  S.apply([...el.children], old.at(-1), { set: old });
  CS.char.setRun(el.children[1], 0, 3, "font-size", "20pt");
  S.applyAgain(el, now, "mark", { was: old });
  assert.equal(el.children[0].innerHTML, '<span style="font-size: 10pt" data-cs-style="mark">αβγ</span>');
  assert.equal(el.children[1].innerHTML, '<span style="font-size: 10pt" data-cs-style="mark"><span style="font-size: 20pt">δεζ</span></span>');
  const once = el.innerHTML;
  S.applyAgain(el, now, "mark", { was: now });
  assert.equal(el.innerHTML, once);
});

test("rename keeps the id; remove keeps the look", () => {
  const all = [...set(), custom({ id: "a", basedOn: "heading1", color: "#c00000" }), custom({ id: "b", basedOn: "a", next: "a", sizePt: 9 })];
  assert.equal(S.rename(all, "a", "New").set.find((d) => d.id === "a").name, "New");
  assert.equal(S.rename(all, "a", "").ok, false);
  const el = body("<p>a</p><p>b</p>");
  S.apply([el.children[0]], all.find((d) => d.id === "a"), { set: all });
  S.apply([el.children[1]], all.find((d) => d.id === "b"), { set: all });
  const before = S.resolve(all, "b"), looks = [...el.children].map((n) => n.getAttribute("style"));
  const result = S.remove(el, all, "a");
  assert.equal(result.blocks.length, 1);
  assert.equal(el.children[0].hasAttribute("data-cs-style"), false);
  assert.deepEqual([...el.children].map((n) => n.getAttribute("style")), looks);
  const after = S.resolve(result.set, "b");
  assert.deepEqual({ ...after, basedOn: null, next: null }, { ...before, basedOn: null, next: null });
  assert.equal(after.next, "normal");
  assert.equal(S.remove(el, all, "quote").reason, "builtin");
});

// ---- Normal repairs ----

const second = (el) => [el.children[0], el.children[1]];

test("after Enter at the end of a heading the new paragraph is Normal", () => {
  for (const html of ['<h1 data-cs-style="heading1">a</h1><h1 data-cs-style="heading1"><span style="color: #ff0000"><br></span></h1>', "<h2>a</h2><p><br></p>"]) {
    const el = body(html), before = el.innerHTML;
    const change = S.afterEnter(...second(el));
    assert.equal(el.innerHTML, before, "nothing is changed");
    assert.equal(change.node, el.children[1]);
    assert.equal(change.replacement.localName, "p");
    assert.equal(change.replacement.getAttribute("data-cs-style"), "normal");
    assert.equal(change.replacement.innerHTML, "<br>");
  }
});

test("afterEnter after a list, and where nothing is to do", () => {
  const list = body("<ul><li>a</li></ul><p><br></p>");
  assert.equal(S.afterEnter(...second(list)).replacement.getAttribute("data-cs-style"), "normal");
  const none = [
    "<p>a</p><p><br></p>", '<p data-cs-style="gone">a</p><p><br></p>', '<p data-cs-style="code">a</p><p><br></p>', "<h1>a</h1><h1>b</h1>",
    '<p data-cs-style="no-spacing">a</p><p><br></p>',
  ];
  for (const html of none) assert.equal(S.afterEnter(...second(body(html))), null, html);
  assert.equal(S.afterEnter(null, null), null);
  const heading = body("<h1>τίτλος</h1><h1><br></h1>");
  assert.equal(S.afterEnter(...second(heading), [custom()]).replacement.getAttribute("data-cs-style"), "normal");
  const done = body("<h1>a</h1><p><br></p>");
  S.afterEnter(...second(done)).node.replaceWith(S.afterEnter(...second(done)).replacement);
  assert.equal(S.afterEnter(...second(done)), null);
});

function perform(root, change) {
  for (const { first, last, replacement } of change.items) {
    if (!first) {
      root.append(replacement);
      continue;
    }
    first.before(replacement);
    for (let n = first; n;) {
      const next = n === last ? null : n.nextSibling;
      n.remove();
      n = next;
    }
  }
}

test("text without a paragraph is wrapped, outside fences only", () => {
  const signature = '<div class="moz-signature">name<br>line</div>';
  const el = body(`one <b>bold</b><br>two<p>kept</p>tail<table><tbody><tr><td>cell</td></tr></tbody></table>${signature}`);
  const before = el.innerHTML;
  const change = S.wrapLoose(el);
  assert.equal(el.innerHTML, before, "nothing is changed");
  perform(el, change);
  assert.deepEqual([...el.children].map((n) => n.localName), ["p", "p", "p", "p", "table", "div"]);
  assert.equal(el.textContent, "one boldtwokepttailcellnameline");
  assert.equal(el.lastChild.outerHTML, signature);
  assert.equal(S.wrapLoose(el), null);
});

test("an empty message gets one Normal paragraph", () => {
  for (const html of ["", "<br>", "\n<br>"]) {
    const el = body(html);
    perform(el, S.wrapLoose(el));
    assert.equal(el.children.length, 1);
    assert.equal(el.firstElementChild.getAttribute("data-cs-style"), "normal");
    assert.equal(el.firstElementChild.innerHTML, "<br>");
  }
  assert.equal(S.wrapLoose(body("<p><br></p>")), null);
});
