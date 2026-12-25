/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/island.js";

const { CS } = globalThis;
const page = (html) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document;
const id = (doc, name) => doc.getElementById(name);
const names = (nodes) => nodes.map((n) => (n.nodeType === 3 ? n.data : n.id || n.nodeName.toLowerCase()));
const range = (doc, a, ao, b = a, bo = ao) => {
  const r = doc.createRange();
  r.setStart(a, ao);
  r.setEnd(b, bo);
  return r;
};
const TABLE = '<table id="t"><tbody><tr><td id="c">x</td></tr></tbody></table>';

test("paths lead back to the same node", () => {
  const doc = page('<p>a</p><div><b id="b">c</b></div>');
  const path = CS.island.pathOf(id(doc, "b"), doc.body);
  assert.deepEqual(path, [1, 0]);
  assert.equal(CS.island.resolve(path, doc.body), id(doc, "b"));
  assert.equal(CS.island.resolve([5, 0], doc.body), null);
  assert.equal(CS.island.pathOf(doc.createElement("p"), doc.body), null);
});

test("fenceOf finds the quote, its prefix, a forwarded message and the signature", () => {
  const doc = page('<blockquote type="cite"><p id="q">q</p></blockquote><div class="moz-cite-prefix" id="p">w</div>'
    + '<div class="moz-forward-container" id="f">f</div><div class="moz-signature"><b id="s">s</b></div><blockquote id="own">o</blockquote>');
  for (const name of ["q", "p", "f", "s"]) assert.ok(CS.island.fenceOf(id(doc, name)), name);
  assert.equal(CS.island.fenceOf(id(doc, "own")), null);
});

test("a table is its own island; a cell stands for the outermost table", () => {
  const doc = page(`<p>a</p><table id="o"><tbody><tr><td>${TABLE}</td></tr></tbody></table><p>b</p>`);
  const found = CS.island.of(doc, id(doc, "c"));
  assert.equal(found.ok, true);
  assert.equal(found.kind, "table");
  assert.deepEqual(names(found.island), ["o", "o"]);
});

test("a list item stands for the outermost list", () => {
  const doc = page('<ul id="u"><li>a<ul><li id="i">b</li></ul></li></ul>');
  const found = CS.island.of(doc, id(doc, "i"));
  assert.equal(found.kind, "list");
  assert.deepEqual(names(found.island), ["u", "u"]);
});

test("a picture is a target; in a paragraph its island is the paragraph", () => {
  const doc = page('<p id="p">a <img id="m" src="cid:x@example.com"> b</p>');
  const found = CS.island.of(doc, id(doc, "m"));
  assert.equal(found.kind, "picture");
  assert.deepEqual(names(found.target), ["m", "m"]);
  assert.deepEqual(names(found.island), ["p", "p"]);
});

test("white space next to the island is taken in", () => {
  const doc = page(`<p id="a">a</p>\n${TABLE}\n<p id="b">b</p>`);
  const found = CS.island.of(doc, id(doc, "t"));
  assert.deepEqual(names(found.island), ["\n", "\n"]);
  assert.equal(found.edge.ws, true);
});

test("a <br> behind the island: forward to the next block, else back", () => {
  let doc = page(`<p>a</p>${TABLE}<br><p id="b">b</p>`);
  let found = CS.island.of(doc, id(doc, "t"));
  assert.equal(found.edge.br, "forward");
  assert.deepEqual(names(found.island), ["t", "b"]);
  doc = page(`<p id="a">a</p>${TABLE}<br>`);
  found = CS.island.of(doc, id(doc, "t"));
  assert.equal(found.edge.br, "back");
  assert.deepEqual(names(found.island), ["a", "t"]); // the <br> stays behind the island
});

test("an island never takes in a quote or a signature", () => {
  const doc = page(`<div class="moz-cite-prefix">w</div>${TABLE}<br><div class="moz-signature">s</div>`);
  const found = CS.island.of(doc, id(doc, "t"));
  assert.equal(found.ok, true);
  assert.equal(found.edge.br, "newline");
  assert.ok(!found.island.some((n) => CS.island.fenceOf(n)));
});

test("a table in a <p>, and an element with an inline parent, enlarge the island", () => {
  const doc = page('<div><p id="p">lead</p><font id="f">x<b id="b">y</b></font></div>');
  id(doc, "p").insertAdjacentHTML("beforeend", TABLE);
  assert.deepEqual(names(CS.island.of(doc, id(doc, "t")).island), ["p", "p"]);
  assert.deepEqual(names(CS.island.of(doc, id(doc, "b")).island), ["f", "f"]);
});

test("a caret takes its block, a selection the run of blocks", () => {
  const doc = page('<p id="a">one</p><p id="b">two</p><p id="c">three</p>');
  const t = (name) => id(doc, name).firstChild;
  assert.deepEqual(names(CS.island.of(doc, range(doc, t("b"), 1)).target), ["b", "b"]);
  assert.deepEqual(names(CS.island.of(doc, range(doc, t("a"), 1, t("b"), 2)).target), ["a", "b"]);
});

test("bare text takes its whole line with the <br> that ends it", () => {
  const doc = page("one <b>two</b> three<br>four<br>");
  const found = CS.island.of(doc, range(doc, doc.body.firstChild, 1));
  assert.deepEqual(names(found.target), ["one ", "br"]);
});

test("the last of several loose lines takes the lines before it into the island", () => {
  const doc = page('<p id="k">k</p>one<br>two<br>three<br>');
  const line = (n) => CS.island.of(doc, range(doc, doc.body.childNodes[n], 1));
  assert.deepEqual(names(line(3).island), ["two", "br"]); // text follows
  assert.deepEqual(names(line(5).target), ["three", "br"]);
  assert.deepEqual(names(line(5).island), ["one", "br"]);
  assert.equal(line(5).edge.lines, true);
});

test("an end in a line of loose text takes the whole line, and the next one that starts with a space", () => {
  const ends = (html, name = "t") => {
    const doc = page(html), { first, last } = CS.island.expand(id(doc, name), id(doc, name));
    return names([first, last]);
  };
  const T = '<span id="t">x</span>';
  assert.deepEqual(ends(`<p id="a">a</p>one ${T} two<p id="z">z</p>`), ["one ", " two"]);
  assert.deepEqual(ends(`<p>a</p>one ${T}<p id="z">z</p>`), ["one ", "t"]);
  assert.deepEqual(ends(`<p id="p"><b id="b">one </b>${T}<i id="i"> two</i></p>`), ["p", "p"]);
  assert.deepEqual(ends(`<div>x<br id="b">one ${T} two<br id="c">next<p>z</p></div>`), ["one ", "c"]);
  assert.deepEqual(ends(`<div>one ${T}<br>\n  next<br id="c">last<p>z</p></div>`), ["one ", "c"]);
  // a block between lines: only a space right beside it takes the line in
  assert.deepEqual(ends(`<div>one <p id="t">x</p> two<p>z</p></div>`), ["one ", " two"]);
  assert.deepEqual(ends(`<div>one<p id="t">x</p>two<p>z</p></div>`), ["t", "t"]);
  // never over a quote, nor over what holds one
  assert.deepEqual(ends(`<blockquote type="cite">q</blockquote>one ${T} two<blockquote type="cite">q</blockquote>`), ["one ", " two"]);
  assert.deepEqual(ends(`one ${T} two<span><blockquote type="cite">q</blockquote></span>`), ["one ", " two"]);
});

test("allLines goes to the next block or quote on both sides", () => {
  const doc = page('<p>a</p>one<br>two<span id="t">x</span><br><br>three<blockquote type="cite">q</blockquote>');
  const { first, last } = CS.island.allLines(id(doc, "t"), id(doc, "t"));
  assert.deepEqual(names([first, last]), ["one", "three"]);
});

test("a target in a fence is refused", () => {
  const doc = page('<p>a</p><blockquote type="cite"><p id="q">q</p></blockquote>');
  assert.deepEqual(CS.island.of(doc, id(doc, "q")), { ok: false, reason: "fence" });
  assert.deepEqual(CS.island.of(doc, range(doc, id(doc, "q").firstChild, 0)), { ok: false, reason: "fence" });
});

const FENCED = '<p id="a">own</p><blockquote type="cite"><p id="q">quoted</p></blockquote><p id="b">more</p>';
const texts = (found) => found.ranges.map((r) => r.toString());

test("own() leaves out the fence and keeps the text on both sides", () => {
  const doc = page(FENCED);
  const own = id(doc, "a").firstChild, quoted = id(doc, "q").firstChild, more = id(doc, "b").firstChild;
  let found = CS.island.own(doc, range(doc, own, 1, more, 2));
  assert.deepEqual([texts(found), found.crossed], [["wn", "mo"], true]);
  found = CS.island.own(doc, range(doc, own, 1, quoted, 3));
  assert.deepEqual([texts(found), found.crossed], [["wn"], true]);
  found = CS.island.own(doc, range(doc, quoted, 1, more, 2));
  assert.deepEqual([texts(found), found.crossed], [["mo"], true]);
  found = CS.island.own(doc, range(doc, own, 0, more, 4)); // the parts are ranges of the message itself
  assert.deepEqual(names(CS.island.of(doc, found.ranges[0]).target), ["a", "a"]);
  assert.deepEqual(names(CS.island.of(doc, found.ranges[1]).target), ["b", "b"]);
});

test("own() of a selection inside a fence, or without own text, is empty", () => {
  const doc = page('<p id="a"></p>\n<blockquote type="cite"><p id="q">quoted</p></blockquote>\n');
  const quoted = id(doc, "q").firstChild;
  assert.deepEqual(CS.island.own(doc, range(doc, quoted, 1, quoted, 3)).ranges, []);
  assert.deepEqual(CS.island.own(doc, range(doc, quoted, 1)).ranges, []);
  assert.deepEqual(CS.island.own(doc, range(doc, doc.body, 0, doc.body, doc.body.childNodes.length)).ranges, []);
});

test("a boundary at the edge of a fence is outside it", () => {
  const doc = page(FENCED);
  const own = id(doc, "a").firstChild, quoted = id(doc, "q").firstChild;
  let found = CS.island.own(doc, range(doc, own, 0, quoted, 0));
  assert.deepEqual([texts(found), found.crossed], [["own"], false]);
  found = CS.island.own(doc, range(doc, doc.body, 0, doc.body, 1));
  assert.deepEqual([texts(found), found.crossed], [["own"], false]);
  found = CS.island.own(doc, range(doc, own, 1));
  assert.deepEqual([found.ranges.length, found.crossed], [1, false]);
});
