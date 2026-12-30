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
import "../../src/engine/list.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const L = CS.list;

// A detached copy to work on, as the caller makes one.
function copy(html) {
  const doc = window.document.implementation.createHTMLDocument("");
  const root = doc.createElement("div");
  root.innerHTML = html;
  return root;
}

// The structure in short: tag:style(start) and the items, "-" before a paragraph.
function shape(node) {
  const text = (element) => [...element.childNodes]
    .filter((child) => !/^(ul|ol)$/.test(child.localName)).map((child) => child.textContent).join("").trim();
  return [...node.children].map((child) => {
    if (!/^(ul|ol)$/.test(child.localName)) return `-${child.textContent}`;
    const start = child.getAttribute("start");
    const style = CS.cssText.getProp(child.getAttribute("style") || "", "list-style-type");
    const items = [...child.children].map((item) => {
      const value = item.getAttribute("value");
      const lists = shape({ children: [...item.children].filter((e) => /^(ul|ol)$/.test(e.localName)) });
      return `${text(item)}${value ? `=${value}` : ""}${lists ? `[${lists}]` : ""}`;
    });
    return `${child.localName}${style ? `:${style}` : ""}${start ? `(${start})` : ""}{${items.join(" ")}}`;
  }).join(" ");
}

const items = (root) => [...root.querySelectorAll("li")];
const item = (root, text) => items(root).find((li) => li.firstChild.textContent === text);
const lint = (root) => CS.out.lintHtml(root.innerHTML, { window });

// The margins every list and item has.
const M0 = "margin-top: 0pt; margin-bottom: 0pt";
const start = (root) => root.firstChild.getAttribute("start");
const values = (root) => items(root).map((li) => li.getAttribute("value"));

const nested = () => copy("<ol><li>a<ul><li>b</li><li>c<ol><li>d</li></ol></li></ul></li><li>e</li></ol>");

test("read gives lists, items, levels, styles and numbers", () => {
  const root = copy('<ol start="3" type="a"><li value="3">x<ul><li>y</li></ul></li><li>z</li>'
    + '<li value="9">w</li></ol><p>p</p><ul style="list-style-type: square"><li>s</li></ul>');
  const [first, second] = L.read(root).lists;
  assert.deepEqual([first.kind, first.style, first.start, first.level], ["number", "lower-alpha", 3, 1]);
  assert.deepEqual(first.items.map((i) => i.value), [3, 4, 9]);
  assert.equal(first.items[0].el, item(root, "x"));
  const [sub] = first.items[0].lists;
  assert.deepEqual([sub.kind, sub.style, sub.level, sub.start], ["bullet", "circle", 2, null]);
  assert.deepEqual([second.kind, second.style, second.items[0].value], ["bullet", "square", null]);
  assert.equal(L.read(first.el).lists[0].el, first.el);
});

test("read says when a tree is not valid", () => {
  const valid = (html) => L.read(copy(html)).valid;
  assert.equal(valid('<ol type="a"><li>a<ul type="square"><li>b</li></ul></li></ol><ul><li>c</li></ul>'), true);
  assert.equal(valid("<p>a</p>"), true);
  assert.equal(valid("<ul><li>a</li><ul><li>b</li></ul></ul>"), false);
  assert.equal(valid('<ul type="a"><li>a</li></ul>'), false);
  assert.equal(valid('<ol style="list-style-type: disc"><li>a</li></ol>'), false);
});

test("setType writes the style and the type attribute that Outlook reads", () => {
  const types = { disc: "disc", circle: "circle", square: "square", decimal: "1", "lower-alpha": "a",
    "upper-alpha": "A", "lower-roman": "i", "upper-roman": "I" };
  for (const kind of ["bullet", "number"]) {
    for (const style of L.styles(kind)) {
      const root = copy('<ul style="list-style: none; color: #000000"><li type="disc">a</li></ul>');
      const result = L.setType(root.firstChild, { kind, style });
      const list = root.firstChild;
      assert.equal(result.ok, true);
      assert.deepEqual(result.selection, [list]);
      assert.equal(result.caret, list.firstChild);
      assert.equal(list.localName, kind === "number" ? "ol" : "ul");
      assert.equal(list.getAttribute("type"), types[style]);
      assert.equal(list.getAttribute("style"), `color: #000000; list-style-type: ${style}; ${M0}`);
      assert.equal(list.firstChild.getAttribute("type"), null);
    }
  }
  const root = copy('<ol start="4"><li value="4">a</li></ol>');
  L.setType(root.firstChild, { kind: "bullet" });
  assert.equal(root.innerHTML, `<ul style="${M0}; list-style-type: disc" type="disc"><li style="${M0}">a</li></ul>`);
  for (const [type, reason] of [[{ kind: "number", style: "disc" }, "value"], [{ kind: "x" }, "value"], [null, "value"]]) {
    assert.deepEqual(L.setType(root.firstChild, type), { ok: false, caret: null, selection: null, reason });
  }
  assert.equal(L.setType(copy("<ul><li>a</li></ul>").querySelector("li"), { kind: "bullet" }).reason, "selection");
});

test("setStart: start on the list and value on its first item, both gone for 1", () => {
  const root = copy('<ol><li>a</li><li value="7">b</li></ol>');
  assert.equal(L.setStart(root.firstChild, 5).ok, true);
  assert.deepEqual([start(root), values(root)], ["5", ["5", null]]);
  assert.deepEqual(lint(root), []);
  L.setStart(root.firstChild, 1);
  assert.deepEqual([start(root), values(root)], [null, [null, null]]);
  assert.equal(L.setStart(root.firstChild, 0).ok, true);
  assert.equal(L.setStart(root.firstChild, -1).reason, "value");
  assert.equal(L.setStart(root.firstChild, 1.5).reason, "value");
  assert.equal(L.setStart(copy('<ol type="a"><li>a</li></ol>').firstChild, 0).reason, "value");
  assert.equal(L.setStart(copy("<ul><li>a</li></ul>").firstChild, 2).reason, "not-numbered");
});

test("an operation brings the tree into one form first, a refused one changes nothing", () => {
  const html = '<ol start="4" type="a"><li>a</li><p>x</p><li>b</li></ol>';
  const root = copy(html);
  assert.equal(L.setType(root.firstChild, { kind: "number", style: "disc" }).ok, false);
  assert.equal(L.indent(item(root, "a")).reason, "first-item");
  assert.equal(root.innerHTML, html);
  assert.equal(L.setType(root.firstChild, { kind: "number" }).ok, true);
  assert.equal(root.innerHTML, `<ol start="4" type="1" style="list-style-type: decimal; ${M0}">`
    + `<li style="${M0}" value="4">a<p>x</p></li><li style="${M0}">b</li></ol>`);
  assert.deepEqual(lint(root), []);
  // What stands between two items belongs to the first one, and the second goes under that.
  const under = copy(html);
  assert.equal(L.indent(item(under, "b")).ok, true);
  assert.equal(under.querySelector("li").lastChild.localName, "ol");
  // Nothing changes its place when what was no item stands between or before the chosen ones.
  const mixed = "<ol><li>z</li><li>a</li><p>x</p><li>b</li><p>y</p><li>c</li></ol>";
  for (const operation of [
    (r) => L.indent([item(r, "a"), item(r, "b"), item(r, "c")]),
    (r) => L.restart(item(r, "b")),
    (r) => L.toParagraphs([item(r, "a"), item(r, "b")]),
    (r) => L.outdent([item(r, "a"), item(r, "b")]),
  ]) {
    const r = copy(mixed);
    assert.equal(operation(r).ok, true);
    assert.equal(r.textContent, "zaxbyc");
  }
  const alone = copy("<ol><p>x</p><li>a</li></ol>").firstChild;
  alone.remove();
  assert.equal(L.restart(alone.lastChild).reason, "no-parent");
  assert.equal(alone.innerHTML, "<p>x</p><li>a</li>");
  // Letters and roman numbers have no zero.
  const zero = copy("<ol start=\"0\"><li>a</li><li>b</li></ol>");
  L.setType(zero.firstChild, { kind: "number", style: "lower-roman" });
  assert.deepEqual([start(zero), values(zero)], [null, [null, null]]);
});

test("restart splits the list at the item", () => {
  const root = copy('<ol style="list-style-type: decimal" id="x"><li>a</li><li>b</li><li>c</li></ol>');
  const result = L.restart(item(root, "b"), 4);
  assert.equal(shape(root), "ol:decimal{a} ol:decimal(4){b=4 c}");
  assert.equal(result.caret, item(root, "b"));
  assert.deepEqual(result.selection, [root.lastChild]);
  assert.equal(root.lastChild.getAttribute("id"), null);
  assert.deepEqual(lint(root), []);
  // Without a number it starts again at 1, said on both places.
  const again = copy("<ol><li>a</li><li>b</li></ol>");
  L.restart(item(again, "b"));
  assert.equal(shape(again), "ol{a} ol(1){b=1}");
  L.restart(item(again, "a"), 2);
  assert.equal(shape(again), "ol(2){a=2} ol(1){b=1}");
  // Inside a nested list the two parts stay in their item.
  const deep = copy("<ul><li>x<ol><li>a</li><li>b</li></ol></li></ul>");
  L.restart(item(deep, "b"), 3);
  assert.equal(shape(deep), "ul{x[ol{a} ol(3){b=3}]}");
  assert.equal(L.restart(item(nested(), "b")).reason, "not-numbered");
  assert.equal(L.restart(copy("<p>a</p>").firstChild).reason, "selection");
});

test("continuePrevious joins neighbours, else numbers on from the list before", () => {
  const root = copy('<ol><li>a</li></ol>\n<ol start="5" type="a"><li value="5">b</li></ol>');
  const joined = L.continuePrevious(root.lastElementChild);
  assert.equal(shape(root), "ol{a b}");
  assert.deepEqual(joined.selection, [item(root, "b")]);

  const apart = copy('<ol start="3"><li value="3">a</li><li>b</li></ol><p>x</p><ul><li>u</li></ul><ol><li>c</li></ol>');
  assert.equal(L.continuePrevious(apart.lastElementChild).ok, true);
  assert.equal(shape(apart), "ol(3){a=3 b} -x ul{u} ol(5){c=5}");
  assert.deepEqual(lint(apart), []);

  const bullets = copy("<ul><li>a</li></ul><p>x</p><ul><li>b</li></ul>");
  assert.equal(L.continuePrevious(bullets.lastElementChild).reason, "not-numbered");
  assert.equal(L.continuePrevious(bullets.firstElementChild).reason, "no-previous");
  // A list in a table cell is not the list before.
  const celled = copy("<table><tbody><tr><td><ol><li>a</li></ol></td><td><ol><li>b</li></ol></td></tr></tbody></table>");
  assert.equal(L.continuePrevious(celled.querySelectorAll("ol")[1]).reason, "no-previous");
  // The list of the same level under the item before.
  const under = copy("<ol><li>a<ol><li>b</li></ol></li><li>c<ol><li>d</li></ol></li></ol>");
  L.continuePrevious(under.querySelectorAll("ol")[2]);
  assert.equal(shape(under), "ol{a[ol{b}] c[ol(2){d=2}]}");
});

test("indent puts items into a list in the item before", () => {
  const root = copy("<ol><li>a</li><li>b</li><li>c</li><li>d</li></ol>");
  const result = L.indent([item(root, "c"), item(root, "b")]);
  assert.equal(shape(root), "ol{a[ol:lower-alpha{b c}] d}");
  assert.deepEqual(result.selection, [item(root, "b"), item(root, "c")]);
  L.indent(item(root, "d"));
  assert.equal(shape(root), "ol{a[ol:lower-alpha{b c d}]}");
  L.indent(item(root, "d"));
  assert.equal(shape(root), "ol{a[ol:lower-alpha{b c[ol:lower-roman{d}]}]}");
  const before = root.innerHTML;
  assert.equal(L.indent(item(root, "a")).reason, "first-item");
  assert.equal(L.indent([item(root, "c"), item(root, "a")]).reason, "first-item");
  assert.equal(L.indent(copy("<p>a</p>").firstChild).reason, "selection");
  assert.equal(root.innerHTML, before);
  assert.deepEqual(lint(root), []);
});

test("indent stops at nine levels", () => {
  const root = copy("<ul><li>0</li><li>1</li></ul>");
  for (let level = 2; level <= 9; level += 1) {
    assert.equal(L.indent(item(root, String(level - 1))).ok, true, String(level));
    item(root, String(level - 1)).after(Object.assign(root.ownerDocument.createElement("li"), { textContent: String(level) }));
  }
  assert.equal(L.indent(item(root, "9")).reason, "too-deep");
  assert.equal(Math.max(...[...root.querySelectorAll("ul")].map((list) => {
    let level = 0;
    for (let node = list; node !== root; node = node.parentElement) level += node.localName === "ul" ? 1 : 0;
    return level;
  })), 9);
});

test("outdent moves an item behind the one that holds its list", () => {
  const root = nested();
  L.outdent(item(root, "b"));
  assert.equal(shape(root), "ol{a b[ul:circle{c[ol{d}]}] e}");
  const last = nested();
  const result = L.outdent(item(last, "d"));
  assert.equal(shape(last), "ol{a[ul{b c d}] e}");
  assert.equal(result.caret, item(last, "d"));
  const both = copy("<ol><li>a<ol><li>b</li><li>c</li></ol>tail</li></ol>");
  L.outdent([item(both, "b"), item(both, "c")]);
  assert.equal(shape(both), "ol{a b ctail}");
  // Text behind the list keeps its place, on a line of its own.
  assert.equal(item(both, "c").innerHTML, `c<p style="${M0}">tail</p>`);
  // A second list of the same item goes with the raised item too, behind the text.
  const two = copy("<ol><li>a<ol><li>b</li></ol>tail<ul><li>c</li></ul></li></ol>");
  L.outdent(item(two, "b"));
  assert.equal(two.textContent, "abtailc");
  assert.equal(two.querySelectorAll("li")[1].querySelector("ul").textContent, "c");
});

test("indent gives a new list the kind it is asked for, where there is none to join", () => {
  const typed = (type, html = "<ol><li>a</li><li>b</li></ol>") => {
    const root = copy(html);
    assert.equal(L.indent([item(root, "b")], { typeOf: (li) => (li === item(root, "b") ? type : null) }).ok, true);
    return shape(root);
  };
  assert.equal(typed({ kind: "bullet", style: "circle" }), typed({ kind: "bullet", style: "circle" }, "<ol><li>a<ul type=\"circle\" style=\"list-style-type: circle\"></ul></li><li>b</li></ol>"));
  assert.match(typed({ kind: "bullet", style: "circle" }), /ul:circle/);
  assert.equal(typed({ kind: "bullet", style: "decimal" }), typed(null), "a style that does not fit its kind is not taken");
  assert.equal(typed(undefined), typed(null));
});

test("repair joins what is no item to the item beside it, and no number changes", () => {
  const stray = copy("<ol><li>a</li> text <b>bold</b><li>c</li><br><li>d</li></ol>");
  L.repair(stray);
  const items = [...stray.firstChild.children];
  assert.deepEqual(items.map((e) => e.localName), ["li", "li", "li"]);
  assert.equal(items[0].innerHTML, `a<p style="${M0}"> text <b>bold</b></p>`);
  assert.equal(items[1].innerHTML, "c<br>");
  const front = copy("<ol>front<li>a</li></ol>");
  L.repair(front);
  assert.equal(front.firstChild.children.length, 1);
  assert.equal(front.querySelector("li").innerHTML, `<p style="${M0}">front</p>a`);
});

test("outdent at the first level makes a paragraph and the numbers go on", () => {
  const root = copy('<ol><li>a</li><li style="margin: 3pt 0pt 6pt 18pt; font-size: 12pt" dir="ltr">b</li><li>c</li></ol>');
  const result = L.outdent(item(root, "b"));
  assert.equal(shape(root), "ol{a} -b ol(2){c=2}");
  const [p] = result.selection;
  assert.equal(p.localName, "p");
  assert.equal(p.getAttribute("style"), "font-size: 12pt; margin-top: 3pt; margin-bottom: 6pt");
  assert.equal(p.getAttribute("dir"), "ltr");
  assert.deepEqual(lint(root), []);
  // The nested lists of the item stay behind the paragraph.
  const held = nested();
  L.outdent(item(held, "a"));
  assert.equal(shape(held), "-a ul{b c[ol{d}]} ol{e}");
  const empty = copy("<ul><li><br></li></ul>");
  L.outdent(empty.querySelector("li"));
  assert.equal(empty.innerHTML, '<p style="margin-top: 0pt; margin-bottom: 0pt"><br></p>');
  assert.equal(L.outdent(copy("<ul><li>a</li></ul>").querySelector("ul")).reason, "selection");
  const loose = window.document.createElement("ul");
  loose.innerHTML = "<li>a</li>";
  assert.equal(L.outdent(loose.firstChild).reason, "no-parent");
});

test("toParagraphs takes items of any level out of their lists", () => {
  const root = nested();
  const result = L.toParagraphs(items(root));
  assert.equal(shape(root), "-a -b -c -d -e");
  assert.equal(result.selection.length, 5);
  assert.deepEqual(lint(root), []);
  const one = nested();
  L.toParagraphs(item(one, "c"));
  assert.equal(shape(one), "ol{a[ul{b}]} -c ol{d} ol(2){e=2}");
  // The items after it keep their number, their look and the place of their level.
  const middle = copy("<ol><li>a<ol type=\"a\"><li>b</li><li>c</li><li>d</li></ol>tail</li><li>e</li></ol>");
  L.toParagraphs(item(middle, "c"));
  assert.equal(shape(middle), "ol{a[ol:lower-alpha{b}]} -c ol:lower-alpha(2){d=2} -tail ol(2){e=2}");
  assert.equal(CS.cssText.getProp(item(middle, "d").getAttribute("style"), "margin-left"), "36pt");
  assert.equal(CS.cssText.getProp(item(middle, "e").getAttribute("style"), "margin-left"), null);
  assert.deepEqual(lint(middle), []);
});

test("fromParagraphs: paragraphs that follow each other become one list", () => {
  const root = copy('<p style="margin: 0pt 0pt 8pt 36pt; text-indent: -18pt; color: #ff0000" align="center">a</p>\n'
    + "<div>b <b>bold</b></div><h2>h</h2><table><tbody><tr><td>t</td></tr></tbody></table><p><br></p>");
  const blocks = [...root.querySelectorAll(":scope > p, :scope > div, :scope > h2")];
  assert.equal(L.fromParagraphs(root.querySelector("table"), { kind: "bullet" }).reason, "not-a-paragraph");
  assert.equal(L.fromParagraphs(root.querySelector("td"), { kind: "bullet" }).reason, "not-a-paragraph");
  const result = L.fromParagraphs(blocks, { kind: "number", style: "upper-roman" });
  assert.equal(result.ok, true);
  assert.equal(result.selection.length, 4);
  const [first, second] = root.querySelectorAll("ol");
  assert.equal(first.getAttribute("type"), "I");
  assert.equal(first.children.length, 3);
  assert.equal(first.children[0].getAttribute("style"),
    "color: #ff0000; text-align: center; margin-top: 0pt; margin-bottom: 8pt");
  assert.equal(first.children[1].innerHTML, "b <b>bold</b>");
  assert.equal(first.children[2].firstChild.localName, "h2");
  assert.equal(second.innerHTML, '<li style="margin-top: 0pt; margin-bottom: 0pt"><br></li>');
  root.querySelector("table").remove();
  assert.deepEqual(lint(root), []);
  assert.equal(L.fromParagraphs(copy("<p>a</p>").firstChild, {}).reason, "value");
});

test("scheme styles every level of the tree, and a level made later", () => {
  const root = nested();
  root.querySelector("ol").lastElementChild.insertAdjacentHTML("afterend", "<li>f</li><li>g</li>");
  const result = L.scheme(root.querySelectorAll("ol")[1], "numbers");
  assert.equal(result.ok, true);
  assert.equal(shape(root), "ol:decimal{a[ol:lower-alpha{b c[ol:lower-roman{d}]}] e f g}");
  L.indent(item(root, "f"));
  L.indent(item(root, "g"));
  L.indent(item(root, "g"));
  assert.equal(shape(root), "ol:decimal{a[ol:lower-alpha{b c[ol:lower-roman{d}]}] e[ol:lower-alpha{f[ol:lower-roman{g}]}]}");
  L.scheme(root.firstChild, "bullets");
  assert.equal(shape(root), "ul:disc{a[ul:circle{b c[ul:square{d}]}] e[ul:circle{f[ul:square{g}]}]}");
  assert.equal(L.scheme(root.firstChild, "legal").reason, "value");
  assert.deepEqual(lint(root), []);
});

test("a level made by indent follows the scheme and the levels already there", () => {
  const root = copy("<ol><li>0</li><li>1</li></ol>");
  L.scheme(root.firstChild, "numbers");
  for (let level = 2; level <= 9; level += 1) {
    L.indent(item(root, String(level - 1)));
    item(root, String(level - 1)).after(Object.assign(root.ownerDocument.createElement("li"), { textContent: String(level) }));
  }
  const style = [...root.querySelectorAll("ol")].map((list) => list.getAttribute("type"));
  assert.deepEqual(style, ["1", "a", "i", "1", "a", "i", "1", "a", "i"].slice(0, style.length));
  assert.equal(style.length, 9);
  // A style somebody chose for a level is taken again.
  const chosen = copy('<ol><li>a<ol type="A"><li>b</li></ol></li><li>c</li><li>d</li></ol>');
  L.indent(item(chosen, "d"));
  assert.equal(chosen.querySelectorAll("ol")[2].getAttribute("type"), "A");
});

test("moved sublists keep following the scheme", () => {
  const root = copy("<ol><li>a</li><li>b</li></ol>");
  root.querySelector("li + li").insertAdjacentHTML("beforeend", '<ol type="a"><li>c</li></ol>');
  L.indent(item(root, "b"));
  assert.equal(shape(root), "ol{a[ol:lower-alpha{b[ol:lower-roman{c}]}]}");
  L.outdent(item(root, "b"));
  assert.equal(shape(root), "ol{a b[ol:lower-alpha{c}]}");
});

test("repair moves a list out of a list into the item before", () => {
  // What Tab gives in the editor.
  const root = copy("<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>");
  assert.equal(L.indent(item(root, "c")).reason, "invalid-tree");
  assert.equal(L.repair(root).ok, true);
  assert.equal(shape(root), "ul{a[ul{b}] c}");
  const twice = copy("<ol><li>a<ol><li>b</li></ol></li><ol><ol><li>c</li></ol><li>d</li></ol></ol>");
  L.repair(twice);
  assert.equal(twice.querySelector("ol > ol, ul > ul"), null);
  assert.equal(twice.textContent, "abcd");
  const first = copy("<ul><ul><li>a</li></ul><li>b</li></ul>");
  L.repair(first);
  assert.equal(shape(first), "ul{a b}");
});

test("repair puts what is no item into the item beside it, in its place", () => {
  const root = copy("<ol>front<li>a</li>\n<ul><li>b</li></ul>\n text <b>bold</b><li>c</li><p>para</p></ol>");
  L.repair(root);
  const own = [...root.firstChild.children];
  assert.deepEqual(own.map((e) => e.localName), ["li", "li"]);
  assert.deepEqual(own.map((e) => e.textContent.replace(/\s+/g, "")), ["frontabtextbold", "cpara"]);
  const alone = copy("<ul>text</ul>");
  L.repair(alone);
  assert.equal(alone.innerHTML, "<ul><li>text</li></ul>");
});

test("normalize completes the style and its type attribute", () => {
  const pair = (html) => {
    const root = copy(html);
    L.normalize(root);
    const list = root.firstChild;
    return [list.getAttribute("type"), CS.cssText.getProp(list.getAttribute("style"), "list-style-type")];
  };
  assert.deepEqual(pair('<ol style="list-style-type: lower-roman"><li>a</li></ol>'), ["i", "lower-roman"]);
  assert.deepEqual(pair('<ol type="A"><li>a</li></ol>'), ["A", "upper-alpha"]);
  assert.deepEqual(pair('<ul style="list-style: square inside"><li>a</li></ul>'), ["square", "square"]);
  assert.deepEqual(pair('<ol type="a" style="list-style: upper-latin"><li>a</li></ol>'), ["A", "upper-alpha"]);
  // A list that says nothing, and a style without a type attribute, stay as they are.
  assert.deepEqual(pair("<ol><li>a</li></ol>"), [null, null]);
  assert.deepEqual(pair('<ul style="list-style: none"><li>a</li></ul>'), [null, "none"]);
  assert.deepEqual(pair('<ol style="list-style-type: lower-greek"><li>a</li></ol>'), [null, "lower-greek"]);
});

test("normalize keeps the numbers a list shows", () => {
  const shown = (html) => {
    const root = copy(html);
    L.normalize(root);
    const once = root.innerHTML;
    L.normalize(root);
    assert.equal(root.innerHTML, once);
    return [start(root), values(root)];
  };
  assert.deepEqual(shown('<ol start="1"><li value="1">a</li><li>b</li></ol>'), ["1", ["1", null]]);
  assert.deepEqual(shown('<ol><li value="1">a</li><li value="2">b</li><li value="5">c</li></ol>'), ["1", ["1", null, "5"]]);
  assert.deepEqual(shown('<ol reversed start="3"><li>a</li></ol>'), ["3", ["3"]]);
  assert.deepEqual(shown('<ol type="a" start="0"><li>a</li></ol>'), [null, [null]]);
});

test("normalize: copied values go, margins of lists move to the items in pt", () => {
  const root = copy('<ol start="3"><li>a</li><li value="3">b</li></ol>'
    + '<ol><li value="4">c</li><li value="4">d</li></ol>'
    + '<ul style="margin: -5px 0px 8px 24px; padding-left: 0px"><li style="margin-left: -4pt; text-indent: -18pt">e</li>'
    + '<li style="margin: 4px 0px; padding: 2px">f</li></ul>');
  assert.equal(L.normalize(root).ok, true);
  const [three, four, bullets] = root.children;
  assert.equal(three.outerHTML, `<ol start="3" style="${M0}"><li style="${M0}" value="3">a</li><li style="${M0}">b</li></ol>`);
  assert.equal(four.getAttribute("start"), "4");
  assert.equal(four.lastChild.getAttribute("value"), null);
  assert.equal(bullets.getAttribute("style"), M0);
  assert.equal(bullets.children[0].getAttribute("style"), "margin-top: 0pt; margin-bottom: 0pt; margin-left: 18pt");
  assert.equal(bullets.children[1].getAttribute("style"),
    "margin-top: 3pt; margin-right: 0pt; margin-bottom: 6pt; margin-left: 18pt");
  assert.deepEqual(lint(root), []);
  const once = root.innerHTML;
  L.normalize(root);
  assert.equal(root.innerHTML, once);
});

test("what the engine writes passes the sanitiser unchanged", () => {
  const root = copy("<p>a</p><p>b</p><p>c</p>");
  L.fromParagraphs([...root.children], { kind: "number" });
  L.indent(item(root, "b"));
  L.setStart(root.firstChild, 3);
  const again = CS.sanitize.clean(root.innerHTML, { window });
  assert.equal(again.html, root.innerHTML);
  assert.deepEqual(again.removed, []);
});

test("the engine file uses no DOM global and no import", async () => {
  assert.deepEqual(L.schemes(), ["numbers", "bullets"]);
  const made = L.create(window.document, { kind: "number", start: 4 });
  assert.equal(made.outerHTML, '<ol type="1" style="list-style-type: decimal; margin-top: 0pt; margin-bottom: 0pt" start="4"></ol>');
});

test("dash and Greek letters: the style, its type attribute, and a second look at it", () => {
  const root = copy("<ul><li>a</li></ul>");
  assert.equal(L.setType(root.firstChild, { kind: "bullet", style: "dash" }).ok, true);
  let list = root.firstChild;
  assert.equal(CS.cssText.getProp(list.getAttribute("style"), "list-style-type"), "'– '");
  assert.equal(list.getAttribute("type"), "disc");
  assert.equal(L.read(root).lists[0].style, "dash");
  assert.equal(L.setType(list, { kind: "number", style: "lower-greek" }).ok, true);
  list = root.firstChild;
  assert.equal(list.getAttribute("type"), null);
  assert.equal(L.read(root).lists[0].style, "lower-greek");
  assert.equal(L.kindOfStyle("dash"), "bullet");
  assert.equal(L.kindOfStyle("lower-greek"), "number");
  assert.equal(L.kindOfStyle("stars"), null);
  assert.deepEqual(L.more("bullet"), ["dash"]);
});
