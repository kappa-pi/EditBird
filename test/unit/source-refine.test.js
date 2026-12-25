/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Inside an edited block only what was edited is cleaned; the rest goes back byte-equal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { readFile } from "node:fs/promises";
import { CS, window, doc, body, generator, message } from "../fixtures/source/messages.js";

const reply = await readFile(new URL("../fixtures/source/reply.html", import.meta.url), "utf8");
const html = (nodes) => [...nodes].map((n) => (n.nodeType === 1 ? n.outerHTML : n.nodeType === 8 ? `<!--${n.data}-->` : n.textContent)).join("");
const whole = (root) => ({ first: root.firstChild, last: root.lastChild });
const found = (result, kind, name) => result.removed.filter((r) => r.kind === kind && r.name === name);

// The text of the message with one edit, prepared; and the message as Apply leaves it.
function edited(root, edit, run = whole(root)) {
  const made = CS.source.toText(CS.island.run(run.first, run.last));
  const text = edit(made.text);
  assert.notEqual(text, made.text, "the edit is in the text");
  const result = CS.source.prepare(text, made.folds, { window, root, run });
  assert.deepEqual(result.problems, []);
  return { result, after: applied(root, result.change) };
}
function applied(root, change) {
  const copy = root.cloneNode(true);
  const at = (node) => copy.childNodes[[...root.childNodes].indexOf(node)];
  for (const e of (change || []).map((x) => ({ ...x, first: x.first && at(x.first), last: x.last && at(x.last), anchor: x.anchor && at(x.anchor) }))) {
    const nodes = e.nodes.map((n) => doc.importNode(n, true));
    if (e.kind === "insert") {
      if (e.where === "inside") copy.append(...nodes);
      else e.anchor[e.where](...nodes);
      continue;
    }
    const old = CS.island.run(e.first, e.last);
    e.first.before(...nodes);
    for (const n of old) n.remove();
  }
  return copy;
}

test("one word edited in a quote: everything else of the quote is byte-equal", () => {
  for (const [from, to] of [["Dear all", "Hello"], ["dimensions", "sizes"], ["Span", "Length"], ["6.40", "7.10"]]) {
    const root = body(reply);
    const { result, after } = edited(root, (t) => t.replace(from, to));
    assert.deepEqual(result.change.map((e) => [e.kind, e.part]), [["fence", "quote"]], from);
    assert.deepEqual([result.removed, result.lint.filter((f) => f.added)], [[], []], from);
    assert.equal(html(after.childNodes), html(root.childNodes).replace(from, to), from);
    assert.ok(after.querySelector("blockquote style"), from);
  }
});

test("in the own text too: what stood there and was not edited stays", () => {
  const root = body('<div class="x" onclick="a()"><!--n--><p class="MsoNormal" style="mso-list: l0">one <o:p>two</o:p></p>\n  <p>three</p></div>');
  const { result, after } = edited(root, (t) => t.replace("three", "four"));
  assert.deepEqual(result.removed, []);
  assert.equal(html(after.childNodes), html(root.childNodes).replace("three", "four"));
});

test("a changed attribute is cleaned alone; one that was there stays, one that was taken out goes", () => {
  const root = body('<blockquote type="cite"><p class="a" style="mso-list: l0" onclick="old()">text <b onfocus="old()">b</b></p></blockquote>');
  let { result, after } = edited(root, (t) => t.replace('class="a"', 'title="t" onmouseover="new()"'));
  assert.deepEqual(result.removed.map((r) => [r.kind, r.name, r.where]), [["attribute", "onmouseover", "block 1: blockquote > p “text b”"]]);
  const p = after.querySelector("p");
  assert.deepEqual([...p.attributes].map((a) => `${a.name}=${a.value}`).sort(), ["onclick=old()", "style=mso-list: l0", "title=t"]);
  assert.equal(p.innerHTML, 'text <b onfocus="old()">b</b>');
  ({ result, after } = edited(root, (t) => t.replace('style="mso-list: l0"', 'style="mso-list: l0; color: red"')));
  assert.equal(after.querySelector("p").getAttribute("style"), "color: red");
  assert.equal(found(result, "style", "mso-list").length, 1);
  // an element that does not stay with its new attribute goes with its content
  ({ result } = edited(root, (t) => t.replace('class="a"', 'class="a" hidden=""')));
  assert.ok(result.removed.length);
});

test("a new address must be allowed, a picture written into the message stays whole", () => {
  const picture = `data:image/png;base64,${"iVBOR".repeat(400)}`;
  const root = body('<blockquote type="cite"><style>p { margin: 0 }</style><p><img src="file:///old.png" alt="a"><a href="x">l</a></p></blockquote>');
  let { result, after } = edited(root, (t) => t.replace('href="x"', 'href="javascript:1"'));
  assert.deepEqual(result.removed.map((r) => [r.kind, r.name, r.value]), [["address", "href", "javascript:1"]]);
  assert.equal(after.querySelector("p").innerHTML, '<img src="file:///old.png" alt="a"><a>l</a>');
  ({ after } = edited(root, (t) => t.replace('src="file:///old.png"', `src="${picture}"`)));
  assert.equal(after.querySelector("img").getAttribute("src"), picture);
  assert.ok(after.querySelector("style"));
});

test("a row, a cell and an item that are new are cleaned as what they are", () => {
  const root = body('<blockquote type="cite"><table class="t" onclick="old()"><tbody><tr><td>a</td><td>b</td></tr></tbody></table><ul><li>i</li></ul></blockquote>');
  const { result, after: grown } = edited(root, (t) => t.replace("</tr>", '</tr><tr onclick="new()"><td>c</td><td>d</td></tr>'));
  assert.deepEqual(result.removed.map((r) => [r.name, r.where]), [["onclick", "block 1: blockquote > table > tbody > tr “cd”"]]);
  assert.equal(grown.querySelector("table").outerHTML,
    '<table class="t" onclick="old()"><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>');
  let { after } = edited(root, (t) => t.replace("<td>b</td>", "<td>b</td><td>new</td>"));
  assert.equal(after.querySelector("tr").innerHTML, "<td>a</td><td>b</td><td>new</td>");
  ({ after } = edited(root, (t) => t.replace("<li>i</li>", "<li>i</li><li>k</li>")));
  assert.equal(after.querySelector("ul").innerHTML, "<li>i</li><li>k</li>");
});

test("an edited style sheet is taken out and listed, the text beside it is not touched", () => {
  const root = body('<blockquote type="cite"><style>p { margin: 0 }</style><p onclick="old()">t</p></blockquote>');
  const { result, after } = edited(root, (t) => t.replace("margin: 0", "margin: 1pt"));
  assert.deepEqual(result.removed.map((r) => [r.kind, r.name]), [["tag", "style"]]);
  assert.equal(after.querySelector("blockquote").innerHTML, '<p onclick="old()">t</p>');
});

test("lint: what the edit brought in is told from what was there, with the block", () => {
  const root = body('<p>first</p><table cellspacing="0"><tbody><tr><td>a</td><td>b</td></tr></tbody></table><p style="font-size: 16px">x</p>');
  let { result } = edited(root, (t) => t.replace(">a<", ">c<"));
  assert.ok(result.lint.length > 2);
  assert.deepEqual(result.lint.filter((f) => f.added), []);
  assert.ok(result.lint.every((f) => f.where.startsWith("block 2: table")), JSON.stringify(result.lint));
  ({ result } = edited(root, (t) => t.replace("<p>first", '<p style="font-size: 12px">first').replace(">b<", ">d<")));
  assert.deepEqual(result.lint.filter((f) => f.added).map((f) => [f.rule, f.where]), [["pt-sizes", "block 1: p “first”"]]);
});

test("random: one word edited in a quote, everything else byte-equal (300 messages)", (t) => {
  let checked = 0;
  for (let seed = 7001; seed <= 7300; seed += 1) {
    const rng = generator(seed);
    const root = message(rng, { fences: true });
    // the quote holds what mail programs write and the sanitiser would remove
    const quote = root.querySelector("blockquote[type=cite]");
    quote.append(...message(rng).childNodes);
    const all = [...quote.querySelectorAll("*")].filter((n) => !n.closest("style"));
    for (let i = 0; i < 6; i += 1) {
      const el = rng.pick(all);
      if (rng.chance(0.4)) el.setAttribute("style", "mso-list: l0 level1; position: relative");
      if (rng.chance(0.3)) el.setAttribute("onclick", "x()");
      if (rng.chance(0.3)) el.setAttribute("_moz_dirty", "");
      if (rng.chance(0.3) && el.localName === "p") el.append(doc.createElement("o:p"), doc.createComment("[if !mso]>x<![endif]"));
    }
    const before = html(root.childNodes);
    // the words of the generator stand once each
    const words = [...quote.textContent.matchAll(/\bw\d+\./g)].map((m) => m[0]).filter((w) => before.split(w).length === 2);
    if (!words.length) continue;
    const word = rng.pick(words);
    const made = CS.source.toText(root.childNodes);
    if (made.text.split(word).length !== 2) continue;
    const result = CS.source.prepare(made.text.replace(word, "νέο"), made.folds, { window, root, run: whole(root) });
    assert.deepEqual([result.problems, result.removed], [[], []], `seed ${seed}`);
    assert.equal(html(applied(root, result.change).childNodes), before.replace(word, "νέο"), `seed ${seed}`);
    checked += 1;
  }
  t.diagnostic(`${checked} of 300 messages had a word to edit`);
  assert.ok(checked > 150, String(checked));
});

test("random: several edits, and the message says what the text says (300 messages)", (t) => {
  const numbers = { same: 0, cleaned: 0 };
  for (let seed = 9001; seed <= 9300; seed += 1) {
    const rng = generator(seed);
    const root = message(rng, { fences: rng.chance(0.7) });
    for (const el of root.querySelectorAll("p, td, b")) if (rng.chance(0.2)) el.setAttribute("onclick", "x()");
    const wanted = root.cloneNode(true);
    for (let i = rng.int(1, 5); i > 0; i -= 1) {
      const all = [...wanted.querySelectorAll("*")].filter((n) => !n.closest("style"));
      if (!all.length) break;
      const el = rng.pick(all);
      const where = (n) => /^(p|b|i|h2|li|td|th|div|center)$/.test(n.localName);
      switch (rng.int(0, 5)) {
        case 0: if (where(el)) el.append(doc.createTextNode(" word")); break;
        case 1: if (!/^(tbody|tr|td|th|blockquote)$/.test(el.localName) && !el.matches(CS.island.FENCE)) el.remove(); break;
        case 2: if (/^(p|h2|div)$/.test(el.localName) && !el.matches(CS.island.FENCE)) el.after(Object.assign(doc.createElement("p"), { textContent: "new" })); break;
        case 3: el.setAttribute("title", "t"); break;
        case 4: if (el.localName === "tr") el.after(el.cloneNode(true)); break;
        default: if (where(el)) el.prepend(Object.assign(doc.createElement("b"), { textContent: "new " })); break;
      }
    }
    wanted.normalize();
    const made = CS.source.toText(wanted.childNodes);
    const result = CS.source.prepare(made.text, made.folds, { window, root, run: whole(root) });
    assert.deepEqual(result.problems, [], `seed ${seed}`);
    const after = applied(root, result.change);
    assert.equal(after.textContent.replace(/\s+/g, ""), wanted.textContent.replace(/\s+/g, ""), `seed ${seed}`);
    if (result.removed.length) numbers.cleaned += 1;
    else {
      numbers.same += 1;
      assert.ok(CS.source.same(after.childNodes, wanted.childNodes), `seed ${seed}`);
    }
  }
  t.diagnostic(JSON.stringify(numbers));
  assert.ok(numbers.same > 250, JSON.stringify(numbers));
});

test("a word deep in a large message is prepared in time", (t) => {
  const row = `<tr>${'<td style="mso-pattern: auto" onclick="x()">cell <o:p></o:p></td>'.repeat(8)}</tr>`;
  const cases = {
    "large table": `<style>p{margin:0}</style><table><tbody>${row.repeat(400)}</tbody></table><p>word</p>`,
    "word in a large table": `<table><tbody>${row.repeat(200)}<tr><td>word</td></tr>${row.repeat(200)}</tbody></table>`,
    "nested deep": `${"<div>".repeat(280)}<p>word</p>${"<p>text of a line</p>".repeat(1200)}${"</div>".repeat(280)}`,
    "one long text": `${"<div>".repeat(200)}<p>word</p><p>${"longtext".repeat(100000)}</p>${"</div>".repeat(200)}`,
    "many alike": `${"<p>same</p>".repeat(3000)}<p>word</p>${"<p>same</p>".repeat(3000)}`,
  };
  for (const [name, inner] of Object.entries(cases)) {
    const root = body(`<p>own</p><blockquote type="cite">${inner}</blockquote>`);
    const from = performance.now();
    const { result, after } = edited(root, (text) => text.replace("word", "other"));
    const ms = performance.now() - from;
    t.diagnostic(`${name}: ${ms.toFixed(0)} ms`);
    assert.deepEqual(result.removed, [], name);
    assert.equal(html(after.childNodes), html(root.childNodes).replace("word", "other"), name);
  }
});

// The part a token stands for

test("a held part is found again by its nodes and its neighbours, never by its text", () => {
  const quote = (id) => `<blockquote type="cite" id="${id}">q</blockquote>`;
  const root = body(`<p>a</p>${quote("q1")}<p id="one">same</p>${quote("q2")}<p id="two">same</p>`);
  const { hold, heldRun, ownRun } = CS.source;
  const get = (id) => root.querySelector(`#${id}`);
  const one = hold(root, ownRun(root, get("one"))), two = hold(root, ownRun(root, get("two")));
  assert.equal(heldRun(root, one).first, get("one"));
  get("one").textContent = "edited in the message";
  assert.equal(heldRun(root, one).first, get("one"));
  // all of its nodes are new, the parts around it are the same
  get("one").replaceWith(Object.assign(doc.createElement("p"), { id: "new", textContent: "same" }));
  assert.equal(heldRun(root, one).first, get("new"));
  // the part is gone: the other one with the same text is not taken for it
  get("new").remove();
  assert.equal(heldRun(root, one), null);
  assert.equal(heldRun(root, two).first, get("two"));
  // a boundary is gone: two parts may have become one
  get("q2").remove();
  assert.equal(heldRun(root, two), null);
  assert.equal(heldRun(root, null), null);
});

test("the first run: the part with the caret, else the nearest own one above, else the first", () => {
  const root = body('<blockquote type="cite" id="q0">q</blockquote><p id="a">a</p><blockquote type="cite" id="q1"><b>q</b></blockquote><p id="b">b</p><div class="moz-signature" id="s">s</div>');
  const start = (id) => CS.source.startRun(root, id && root.querySelector(id))?.first.id;
  assert.deepEqual(["#a", "#b", "#q1 b", "#s", "#q0", null].map(start), ["a", "b", "a", "b", "a", "a"]);
  assert.equal(CS.source.startRun(body('<blockquote type="cite">q</blockquote>'), null), null);
});
