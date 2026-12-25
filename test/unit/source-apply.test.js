/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { readFile } from "node:fs/promises";
import { CS, window, body, generator, message } from "../fixtures/source/messages.js";

const reply = await readFile(new URL("../fixtures/source/reply.html", import.meta.url), "utf8");
const prepare = (text, folds = [], ctx = {}) => CS.source.prepare(text, folds, { window, ...ctx });
const html = (nodes) => nodes.map((n) => (n.nodeType === 1 ? n.outerHTML : n.textContent)).join("");
const found = (result, kind, name) => result.removed.filter((r) => r.kind === kind && r.name === name);
const whole = (root) => ({ first: root.firstChild, last: root.lastChild });
const textOf = (root) => CS.source.toText(root.childNodes);

test("clean text passes as it is", () => {
  const text = '<p style="margin-top: 0pt; margin-bottom: 0pt">Hello <a href="https://example.com/">site</a></p>';
  const result = prepare(text);
  assert.deepEqual([result.problems, result.removed, result.lint, result.change], [[], [], [], null]);
  assert.equal(html(result.nodes), text);
});

test("what the sanitiser removes is listed with element, place and reason", () => {
  const result = prepare([
    '<p>first</p>',
    '<p onclick="x()">second <a href="javascript:alert(1)">link</a><script>alert(2)</script></p>',
    '<div><img src="file:///tmp/a.png" onerror="x()"><img src="images/b.png"></div>',
    '<table><tbody><tr><td style="color: red; position: fixed">cell</td></tr></tbody></table>',
    '<p style="display: none">hidden <b onclick="y()">inside</b></p><form><input></form><!--note-->',
  ].join("\n"));
  assert.deepEqual(result.problems, []);
  const out = html(result.nodes);
  assert.doesNotMatch(out, /onclick|javascript|<script|onerror|file:|images\/b|position|hidden|<form|<input|note/);
  assert.match(out, /second <a>link<\/a>/);

  const [onclick] = found(result, "attribute", "onclick");
  assert.match(onclick.where, /^block 2: p “second link/);
  assert.equal(onclick.why, "scripts are not allowed in a message");
  assert.match(found(result, "tag", "script")[0].where, /^block 2: p > script/);
  const [link] = found(result, "address", "href");
  assert.deepEqual([link.value, link.where], ["javascript:alert(1)", "block 2: p > a “link”"]);
  const sources = found(result, "address", "src").map((r) => r.why);
  assert.deepEqual(sources, ["it points to a file on this computer", "it is not a full address"]);
  assert.match(found(result, "style", "position")[0].where, /^block 4: table > tbody > tr > td “cell”/);
  assert.match(found(result, "hidden", "p")[0].where, /^block 5: p/);
  assert.equal(found(result, "tag", "form")[0].why, "forms do not work in mail");
  assert.equal(found(result, "comment", "#comment").length, 1);
  // every entry can be read by a person
  for (const r of result.removed) assert.ok(r.kind && r.name && r.where && r.why, JSON.stringify(r));
});

test("the counts of the list are those of the sanitiser", () => {
  const text = '<p onclick="1">a</p><p onclick="1">a</p><o:p></o:p><iframe src="https://example.com/"></iframe>'
    + '<svg><circle></circle></svg><meta charset="utf-8"><p data-x="1">b</p>';
  const result = prepare(text);
  const total = (list) => list.reduce((out, r) => ({ ...out, [`${r.kind} ${r.name}`]: (out[`${r.kind} ${r.name}`] || 0) + r.count }), {});
  assert.deepEqual(total(result.removed), total(CS.sanitize.clean(text, { window }).removed));
});

test("addresses the message already holds are kept, new ones follow the sanitiser", () => {
  const root = body('<p><img src="pictures/old.png"><a href="ms-word:ofe|u|https://example.com/a.docx">doc</a> text</p>');
  const made = textOf(root);
  const ctx = { root, run: whole(root) };
  const text = made.text.replace("text", 'more <img src="pictures/new.png"> <a href="https://example.com/new">n</a>');
  const result = prepare(text, made.folds, ctx);
  const out = html(result.nodes);
  assert.match(out, /pictures\/old\.png/);
  assert.match(out, /ms-word:ofe/);
  assert.match(out, /https:\/\/example\.com\/new/);
  assert.doesNotMatch(out, /pictures\/new/);
  assert.equal(found(result, "address", "src").length, 1);
  // known addresses can also be given
  assert.match(html(prepare('<img src="x.png">', [], { known: ["x.png"] }).nodes), /x\.png/);
  assert.doesNotMatch(html(prepare('<a href="javascript:x()">x</a>', [], { known: ["javascript:x()"] }).nodes), /javascript/);
});

test("an unchanged message gives no change and no list", () => {
  const root = body(reply);
  const made = textOf(root);
  const result = prepare(made.text, made.folds, { root, run: whole(root) });
  assert.deepEqual(result, { nodes: [], removed: [], lint: [], problems: [], change: null });
});

test("only what was edited is cleaned: the quote keeps its style sheet", () => {
  const root = body(reply.replace("</blockquote>", "</blockquote>\n<p>below</p>"));
  const before = root.querySelector("blockquote").outerHTML;
  const made = textOf(root);
  const text = made.text.replace("revised", "new").replace("<p>below</p>", '<p onclick="1">under</p>');
  const result = prepare(text, made.folds, { root, run: whole(root) });
  assert.deepEqual(result.removed.map((r) => r.name), ["onclick"]);
  assert.deepEqual(result.change.map((e) => e.kind), ["own", "own"]);
  assert.deepEqual(result.change.flatMap((e) => e.nodes), result.nodes);
  assert.equal(root.querySelector("blockquote").outerHTML, before);
  assert.doesNotMatch(html(result.nodes), /<blockquote|onclick/);
});

test("the neighbour of something new goes back as it is", () => {
  const root = body('<p>one <img src="cid:a@example.com" moz-do-not-send="false"></p>');
  const made = textOf(root);
  const result = prepare(`${made.text}\n<p>new</p>`, made.folds, { root, run: whole(root) });
  assert.deepEqual([result.removed, result.change.length], [[], 1]);
  assert.equal(result.nodes[0].outerHTML, root.firstChild.outerHTML);
  assert.equal(result.nodes.at(-1).textContent, "new");
});

test("the block number in the list counts blocks, not comments", () => {
  const root = body("<!--a--><p>one</p>\n<!--b--><p>two</p>");
  const made = textOf(root);
  const result = prepare(made.text.replace("<p>two", '<p onclick="1">2'), made.folds, { root, run: whole(root) });
  assert.match(result.removed[0].where, /^block 2: p/);
});

test("in an edited quote only the edit is cleaned and reported", () => {
  const root = body(reply);
  const made = textOf(root);
  const result = prepare(made.text.replace("Dear all", '<b onclick="x()">Hello</b>'), made.folds, { root, run: whole(root) });
  assert.deepEqual(result.change.map((e) => [e.kind, e.part]), [["fence", "quote"]]);
  assert.deepEqual(result.removed.map((r) => [r.kind, r.name]), [["attribute", "onclick"]]);
  assert.match(html(result.nodes), /<style/);
});

test("lint is the output rules of the cleaned result", () => {
  const result = prepare('<p style="font-size: 16px">x</p>');
  assert.deepEqual(result.lint.map((f) => f.rule), ["pt-sizes"]);
  assert.equal(result.problems.length, 0);
});

test("a damaged stand-in stops it: no nodes", () => {
  const root = body(`<p><img src="data:image/png;base64,${"A".repeat(400)}"></p>`);
  const made = textOf(root);
  const result = prepare(made.text.replace("fold 1", "fold 3"), made.folds, { root, run: whole(root) });
  assert.equal(result.nodes, null);
  assert.equal(result.change, null);
  assert.equal(result.problems[0].line, 1);
});

test("a text that is too large is refused clearly and fast", () => {
  const cases = {
    characters: "a".repeat(2000001),
    elements: "<br>".repeat(40001),
    deep: "<div>".repeat(5000),
    "deep inline": "<b><i>".repeat(5000),
    "deep in cells": "<div><table><tr><td></div>".repeat(7000),
    "deep and wide": `${"<div>".repeat(290)}${"<b>x</b>".repeat(39000)}`,
    "formats that come back": "<p><font size=1><font size=2><font size=3>x".repeat(20000),
    options: `<select>${"<option>x".repeat(39000)}`,
    slots: "<slot>x</slot>".repeat(9000),
    comments: "<!---->".repeat(40001),
    "bogus comments": "<?x>".repeat(40001),
    "white space": `<p>…${" ".repeat(100000)}x</p>`,
    attributes: `<p ${Array.from({ length: 5000 }, (_, i) => `a${i}`).join(" ")}>x</p>`,
  };
  for (const [what, text] of Object.entries(cases)) {
    const start = performance.now();
    const result = prepare(text);
    assert.equal(result.nodes, null, what);
    assert.match(result.problems[0].message, /too large to apply/, what);
    assert.ok(performance.now() - start < 1000, what);
  }
});

test("copies of a stand-in cannot fill the memory", () => {
  const made = textOf(body(`<p><img src="data:image/png;base64,${"A".repeat(1000000)}"></p>`));
  const result = prepare(made.text.repeat(100), made.folds);
  assert.equal(result.nodes, null);
  assert.match(result.problems[0].message, /stand-ins stand for more than/);
});

test("long runs of white space and many comments in a message are read in time", () => {
  const root = body(`<p style="color:${" ".repeat(200000)}red">a${" ".repeat(200000)}b</p>${"<!--c-->".repeat(20000)}`);
  const start = performance.now();
  const made = textOf(root);
  assert.equal(CS.source.fromText(made.text, made.folds, window.document).problems.length, 0);
  assert.ok(performance.now() - start < 10000);
});

test("end tags that may be left out do not count as depth; quoted > is no tag end", () => {
  assert.deepEqual(prepare("<ul>" + "<li>a".repeat(1000) + "</ul>" + "<p>b".repeat(1000)).problems, []);
  assert.deepEqual(prepare(`<p title="${"> <div ".repeat(1000)}">x</p>`).problems, []);
});

test("hostile text never throws and ends in time", () => {
  const rng = generator(7);
  const bits = ["<", ">", "</", "p", "table", "td", "script", "style", " ", "=", "\"", "'", "<!--", "-->", "&", "#", "…[fold 1",
    "data:", "\n", "x", "<svg>", "<math>", "<plaintext>", "<template>", "<noscript>", "<select>", "</p>", "<a href=", "\u0000"];
  const start = performance.now();
  for (let i = 0; i < 400; i += 1) {
    const text = Array.from({ length: rng.int(1, 60) }, () => rng.pick(bits)).join("");
    const result = prepare(text);
    assert.ok(Array.isArray(result.problems), text);
    assert.ok(result.nodes === null || Array.isArray(result.nodes), text);
    if (result.nodes) assert.doesNotMatch(html(result.nodes), /<script[\s>]/i, text);
    for (const p of result.problems) assert.doesNotMatch(p.message, /could not be applied/, text);
  }
  for (const text of [`<p ${"<a ".repeat(100000)}"`, `<a"${"<a".repeat(200000)}`, "<!--".repeat(100000), "<".repeat(200000), "&".repeat(500000)]) {
    assert.ok(Array.isArray(prepare(text).problems));
  }
  assert.ok(performance.now() - start < 30000);
});

test("a large message is prepared in seconds", (t) => {
  const row = `<tr>${'<td style="width: 100px" width="100">cell text</td>'.repeat(10)}</tr>`;
  const text = `<table><tbody>${row.repeat(500)}</tbody></table>`;
  const start = performance.now();
  const result = prepare(text);
  const ms = Math.round(performance.now() - start);
  assert.deepEqual(result.problems, []);
  t.diagnostic(`5000 cells, ${text.length} characters: ${ms} ms`);
  assert.ok(ms < 20000);
});

// The DOM that comes back

test("a line break at the start of preserved text is kept", () => {
  for (const text of ["<pre>\n\nα\nβ</pre>", "<pre>\n\n\nα</pre>", "<pre><b>\nα</b></pre>", "<pre>α</pre>", "<pre>\n\n<b>α</b></pre>", "<p>a&#13;\nb</p>"]) {
    const raw = CS.source.fromText(text, [], window.document).nodes;
    const result = prepare(text);
    assert.deepEqual([result.removed, result.problems], [[], []], text);
    assert.deepEqual(result.nodes.map((n) => n.textContent), raw.map((n) => n.textContent), text);
    assert.ok(CS.source.same(result.nodes, raw), text);
  }
  const root = body("<p>x</p><pre>\n\nπρώτη γραμμή\nδεύτερη</pre>");
  const made = textOf(root);
  const [entry] = prepare(made.text.replace("δεύτερη", "δεύτερη!"), made.folds, { root, run: whole(root) }).change;
  assert.equal(entry.nodes[0].textContent, "\nπρώτη γραμμή\nδεύτερη!");
});

test("random: where nothing was removed the result is the text (400 messages)", (t) => {
  let checked = 0;
  for (let seed = 5001; seed <= 5400; seed += 1) {
    const made = textOf(message(generator(seed)));
    const raw = CS.source.fromText(made.text, made.folds, window.document).nodes;
    const result = prepare(made.text, made.folds);
    assert.deepEqual(result.problems, [], `seed ${seed}`);
    if (result.removed.length) continue;
    checked += 1;
    assert.ok(CS.source.same(result.nodes, raw), `seed ${seed}`);
    assert.equal(result.nodes.map((n) => n.textContent).join(""), raw.map((n) => n.textContent).join(""), `seed ${seed}`);
  }
  t.diagnostic(`${checked} of 400 messages lost nothing`);
  assert.ok(checked > 50, String(checked));
});

test("several stretches are cleaned each for itself", () => {
  const root = body('<p>a</p><blockquote type="cite">q</blockquote><p>b</p><div class="moz-signature">s</div><p>c</p>');
  const made = textOf(root);
  const text = made.text.replace("<p>a", "<p>a<b onclick=1>A</b>").replace("<p>b", "<p>b<plaintext>B").replace("<p>c", "<p>C");
  const result = prepare(text.replace("<plaintext>", ""), made.folds, { root, run: whole(root) });
  assert.deepEqual(result.change.map((e) => html(e.nodes)), ["<p>a<b>A</b></p>", "<p>bB</p>", "<p>C</p>"]);
  assert.deepEqual(result.removed.map((r) => [r.name, r.where]), [["onclick", "block 1: p > b “A”"]]);
});

test("a comment alone needs no step", () => {
  const root = body("<p>a</p>");
  const made = textOf(root);
  const result = prepare(`${made.text}<!--x-->`, made.folds, { root, run: whole(root) });
  assert.deepEqual([result.change, result.nodes, result.removed.map((r) => r.kind)], [null, [], ["comment"]]);
});

test("a picture's own mark stays, hidden content does not", () => {
  const text = '<p><img src="https://example.com/a.png" moz-do-not-send="true">α</p>';
  const result = prepare(text);
  assert.deepEqual([html(result.nodes), result.removed], [text, []]);
  const hidden = prepare('<p>α<template><b onclick="1">β</b></template><span style="font-size: 0">γ</span></p>');
  assert.equal(html(hidden.nodes), "<p>α<span>γ</span></p>");
  assert.match(found(hidden, "attribute", "onclick")[0].where, /p > template > b/);
});

// Time and size

test("texts and messages that took long are done in time", (t) => {
  const deep = `<div onclick="1">${"<div>".repeat(200)}${"κείμενο ".repeat(3000)}`;
  const many = Array.from({ length: 8000 }, (_, i) => `<p on${i}="1" style="x${i}: 1">α</p>`).join("");
  const cases = {
    "words like stand-ins": "ab\n… fold ".repeat(100000),
    "damaged stand-ins": `<p title="${"[fold 1 ".repeat(100000)}">x</p>`,
    "one removal above a long text": deep, "many kinds of removals": many,
    "long style value": `<p style="font-family: ${"a".repeat(300000)}">x</p>`, quotes: `<p style='width: ${'\\"'.repeat(100000)}'>x</p>`,
  };
  for (const [what, text] of Object.entries(cases)) {
    const start = performance.now();
    const result = prepare(text);
    const ms = Math.round(performance.now() - start);
    t.diagnostic(`${what}: ${ms} ms`);
    assert.ok(ms < 5000, `${what}: ${ms} ms`);
    assert.ok(result.problems.length <= 51 && result.removed.length <= 201, what);
  }
  const root = body(Array.from({ length: 3000 }, (_, i) => `<div class="moz-signature">υ${i}</div><p>δικό ${i}</p>`).join(""));
  const made = textOf(root);
  const start = performance.now();
  const result = prepare(made.text.replace(/δικό/g, "άλλο"), made.folds, { root, run: whole(root) });
  assert.equal(result.change.length, 3000);
  assert.ok(performance.now() - start < 5000);
});

test("the list of problems ends after 50, with one entry for the rest", () => {
  const { problems } = prepare('<p title="… fold 1">x</p>\n'.repeat(80));
  assert.equal(problems.length, 51);
  assert.deepEqual(problems.map((p) => p.line), Array.from({ length: 51 }, (_, i) => i + 1));
  assert.match(problems[50].message, /30 more/);
});

test("the list of what is removed ends after 200, and the counts are right", () => {
  const { removed } = prepare(Array.from({ length: 300 }, (_, i) => `<p on${i}="1">α</p>`).join(""));
  assert.equal(removed.length, 201);
  assert.deepEqual([removed[200].kind, removed[200].count], ["more", 100]);
});

test("the output rules look at the first elements of a very long text, and say so", () => {
  const { lint } = prepare('<p style="font-size: 16px">x</p>'.repeat(3000));
  assert.equal(lint.at(-1).rule, "not-checked");
  assert.ok(lint.every((f) => f.rule && f.severity && f.where && f.message));
});

test("a message too deep or too large is refused, and no call throws", () => {
  const root = body("");
  let at = root;
  for (let i = 0; i < 5000; i += 1) at = at.appendChild(window.document.createElement("div"));
  at.append("βάθος");
  const S = CS.source, run = whole(root), other = [window.document.createElement("p")];
  const made = S.toText(root.childNodes);
  assert.deepEqual([made.text, made.folds], [null, []]);
  assert.match(made.problems[0].message, /nested more than 300 deep/);
  assert.equal(S.same(root.childNodes, root.childNodes), true);
  assert.deepEqual(S.change(root, run, other).map((e) => e.kind), ["refused"]);
  assert.match(prepare("<p>x</p>", [], { root, run }).problems[0].message, /too large to edit/);
  assert.match(S.toText(body("<br>".repeat(40001)).childNodes).problems[0].message, /more than 40000/);
  assert.match(S.fromText("<div>".repeat(5000), [], window.document).problems[0].message, /nested/);
});

test("arguments that stand for nothing give a result or a problem", () => {
  const S = CS.source;
  assert.deepEqual(S.toText(null), { text: "", folds: [], problems: [] });
  assert.deepEqual(S.fromText(null, null, window.document), { nodes: [], problems: [] });
  assert.equal(S.fromText("<p>x</p>", [{ id: 1 }, null, 5], window.document).nodes.length, 1);
  assert.equal(S.same(null, null), true);
  for (const ctx of [undefined, null, {}]) assert.match(S.prepare("x", [], ctx).problems[0].message, /window/);
  const strange = { toString() { throw new Error("no text"); } };
  assert.match(prepare(strange).problems[0].message, /no text/);
  for (const limits of [null, { chars: null }, { chars: "5" }, { depth: NaN }, { tags: -1 }]) {
    assert.deepEqual(prepare("<p>long enough</p>", [], { limits }).problems, []);
  }
  assert.equal(prepare("<p>x</p>", [], { limits: { tags: 0 } }).nodes, null);
});

test("random: what a limit lets through is inside the limit (1000 texts)", () => {
  const limits = { tags: 12, depth: 5, attributes: 2 };
  const bits = ["<p>", "</p>", "<div>", "</div>", "<b>", "</b>", "<a href=x>", "</a>", "<i>", "</i>", "<table>", "<tr>", "<td>", "</td>", "</table>",
    "<ul>", "<li>", "</ul>", "<svg>", "<p a b c>", "<select>", "<option>", "<template>", "</template>", "<pre>", "x", " ", "<!--x-->", "<h1>", "<nobr>", "<font size=1>"];
  const rng = generator(99);
  let accepted = 0;
  for (let i = 0; i < 1000; i += 1) {
    const text = Array.from({ length: rng.int(1, 25) }, () => rng.pick(bits)).join("");
    if (!prepare(text, [], { limits }).nodes) continue;
    accepted += 1;
    let tags = 0;
    const visit = (node, depth) => {
      if (node.nodeType !== 3) tags += 1;
      if (node.nodeType !== 1) return;
      assert.ok(depth <= 5 && node.attributes.length <= 2, text);
      for (const child of (node.content || node).childNodes) visit(child, depth + 1);
    };
    for (const node of CS.source.fromText(text, [], window.document).nodes) visit(node, 1);
    assert.ok(tags <= 12, text);
  }
  assert.ok(accepted > 300, String(accepted));
});
