/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The smallest runs that a change replaces, the work in steps, tags that are left open, and the marks of
// parts of others in the writer's own text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CS, window, body, generator } from "../fixtures/source/messages.js";

const whole = (root) => ({ first: root.firstChild, last: root.lastChild });
const html = (nodes) => nodes.map((n) => (n.nodeType === 1 ? n.outerHTML : n.textContent)).join("");
const door = (more) => ({ solid: CS.island.solid, survives: () => true, limit: 20000, ...more });
function change(root, edit, more) {
  const made = CS.source.toText([...root.childNodes]);
  return CS.source.prepare(edit(made.text), made.folds, { window, root, run: whole(root), known: CS.source.known(root), door: door(more) });
}
const table = (rows, columns) => `<table><tbody>${Array.from({ length: rows }, (_, r) => `<tr>${
  Array.from({ length: columns }, (__, c) => `<td>${r}.${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const what = (spot) => html(CS.island.run(spot.first, spot.last));

test("one word in a quote: only its paragraph, or the text of its cell, is replaced", () => {
  const root = body(`<p>own</p><blockquote type="cite"><p>one</p><table><tbody><tr><td></td><td>cell</td></tr></tbody></table><p>two</p></blockquote>`);
  let [entry] = change(root, (t) => t.replace("two", "TWO")).change;
  assert.deepEqual([entry.kind, entry.spots.map(what), entry.spots.map((s) => html(s.nodes))], ["fence", ["<p>two</p>"], ["<p>TWO</p>"]]);
  [entry] = change(root, (t) => t.replace("cell", "CELL")).change;
  assert.deepEqual([entry.spots.map(what), entry.spots.map((s) => html(s.nodes))], [["cell"], ["CELL"]]);
});

test("a row, an item or an inline element cannot be replaced alone: the table, the list, the paragraph is", () => {
  const spots = (inner, from, to) => change(body(inner), (t) => t.replace(from, to)).change[0].spots.map(what);
  assert.deepEqual(spots("<p>a</p><ul><li>x</li><li>y</li></ul>", "x", "X"), ["<ul><li>x</li><li>y</li></ul>"]);
  assert.deepEqual(spots("<p>a</p><p>one <b>bold</b></p>", "bold", "BOLD"), ["<p>one <b>bold</b></p>"]);
  assert.deepEqual(spots(`<p>a</p>${table(2, 1)}`, "</tr>", "</tr><tr><td>new</td></tr>"), [table(2, 1)]);
});

test("something taken out at the start or within an element is a change of the message", () => {
  const cases = [
    ["<ul><li>a</li><li>b</li><li>c</li></ul>", "<li>a</li>", "<ul><li>b</li><li>c</li></ul>"],
    ["<ul><li>a</li><li>b</li><li>c</li></ul>", "<li>b</li>", "<ul><li>a</li><li>c</li></ul>"],
    ["<div><p>a</p><p>b</p></div>", "<p>a</p>", "<div><p>b</p></div>"],
    ["<p><b>a</b><i>c</i></p>", "<b>a</b>", "<p><i>c</i></p>"],
    ["<p><style>p{color:red}</style>alpha</p>", "<style>p{color:red}</style>", "<p>alpha</p>"],
    ["<table><tbody><tr><td><style>p{color:red}</style>alpha</td></tr></tbody></table>", "<style>p{color:red}</style>",
      "<table><tbody><tr><td>alpha</td></tr></tbody></table>"],
  ];
  for (const [inner, gone, wanted] of cases) {
    for (const [open, close] of [["", ""], ['<blockquote type="cite">', "</blockquote>"]]) {
      const root = body(open + inner + close);
      const { change: made } = change(root, (t) => t.replace(gone, ""), { survives: () => false });
      const spots = made.flatMap((e) => e.spots);
      assert.ok(spots.length, `no place for ${gone} of ${inner}`);
      for (const spot of spots) {
        const old = CS.island.run(spot.first, spot.last);
        spot.first.before(...spot.nodes.map((n) => root.ownerDocument.importNode(n, true)));
        for (const n of old) n.remove();
      }
      assert.equal(root.innerHTML.replace(/\n\s*/g, ""), open + wanted + close);
    }
  }
});

test("two places: one run in own text; in a part of others two when what stands between would change", () => {
  const inner = `<p>one</p>${table(1, 2)}<p>two</p>`;
  const edit = (t) => t.replace("one", "ONE").replace("two", "TWO");
  const count = (text, more) => change(body(text), edit, more).change[0].spots.length;
  const quoted = `<blockquote type="cite">${inner}</blockquote>`;
  assert.equal(count(quoted), 1);
  assert.equal(count(quoted, { survives: () => false }), 2);
  assert.equal(count(`<div>${inner}</div>`, { survives: () => false }), 1);
  // and when one run would be too large
  assert.equal(count(`<div>${inner}</div>`, { limit: 6 }), 2);
});

test("random: the runs give what the whole entry gives (400 edits)", () => {
  const { pick } = generator(4711);
  const bits = ["<p>a w1</p>", "<p>b <b>w2</b> c</p>", `${table(2, 2)}`, "<ul><li>w3</li><li>d</li></ul>", "<div><p>w4</p><p>e</p></div>",
    '<blockquote type="cite"><p>w5</p><div><p>f</p></div></blockquote>', "<p><br></p>"];
  for (let i = 0; i < 400; i += 1) {
    const inner = Array.from({ length: 5 }, () => pick(bits)).join("");
    const survives = pick([() => true, () => false]), limit = pick([8, 20000]);
    const root = body(inner), wanted = body(inner);
    const edit = (t) => {
      const words = [...t.matchAll(/w\d|\d\.\d/g)];
      let out = t;
      for (const at of new Set([pick(words.length ? words : [{ index: 0 }]), pick(words.length ? words : [{ index: 0 }])].map((w) => w.index))) {
        if (words.length) out = `${out.slice(0, at)}X${out.slice(at + 1)}`;
      }
      return out;
    };
    let text = null;
    const once = (t) => (text ??= edit(t));
    const result = change(root, once, { survives, limit });
    if (!result.change) continue;
    const plain = change(wanted, once, { survives, limit });
    for (const e of plain.change) {
      if (e.kind === "insert") continue;
      const old = CS.island.run(e.first, e.last);
      old[0].before(...e.nodes.map((n) => window.document.importNode(n, true)));
      for (const n of old) n.remove();
    }
    if (result.change.some((e) => e.kind === "insert")) continue;
    for (const spot of result.change.flatMap((e) => e.spots).reverse()) {
      const old = CS.island.run(spot.first, spot.last);
      old[0].before(...spot.nodes.map((n) => window.document.importNode(n, true)));
      for (const n of old) n.remove();
    }
    assert.equal(root.innerHTML, wanted.innerHTML, inner);
  }
});

test("in steps the result is the same, and an exception is a problem", () => {
  const root = body(`<p>own</p>${table(20, 20)}<blockquote type="cite"><p>q</p></blockquote>`);
  const made = CS.source.toText([...root.childNodes]);
  const text = made.text.replace("10.10", "TEN").replace(">q<", ">Q<");
  const ctx = { window, root, run: whole(root), known: CS.source.known(root) };
  const steps = CS.source.prepareSteps(text, made.folds, ctx);
  let n = 0, step = steps.next();
  for (; !step.done; step = steps.next()) n += 1;
  assert.ok(n > 10, String(n));
  assert.equal(html(step.value.nodes), html(CS.source.prepare(text, made.folds, ctx).nodes));
  const strange = { toString() { throw new Error("no text"); } };
  assert.match(CS.source.prepareSteps(strange, [], ctx).next().value.problems[0].message, /no text/);
});

test("an inline tag that is left open ends with its block, and is reported", () => {
  const read = (text) => CS.source.fromText(text, [], window.document);
  const cases = [
    ["<p>one <b>two</p><p>three</p>", "<p>one <b>two</b></p><p>three</p>", [[1, 8, "b"]]],
    ["<p>a <b><i>b</p>\n<p>c</p>", "<p>a <b><i>b</i></b></p><p>c</p>", [[1, 6, "b"], [1, 9, "i"]]],
    ['<p>x</p>\n<p><a href="https://example.com/">y</p><p>z</p>', '<p>x</p><p><a href="https://example.com/">y</a></p><p>z</p>', [[2, 4, "a"]]],
    ["<table><tbody><tr><td><b>x</td><td>y</td></tr></tbody></table>",
      "<table><tbody><tr><td><b>x</b></td><td>y</td></tr></tbody></table>", [[1, 23, "b"]]],
    ["loose <b>text<p>block</p>", "loose <b>text</b><p>block</p>", [[1, 7, "b"]]],
    ["<p>end <span>open", "<p>end <span>open</span></p>", [[1, 8, "span"]]],
  ];
  for (const [text, wanted, closed] of cases) {
    const made = read(text);
    assert.equal(html(made.nodes).replace(/\n/g, ""), wanted, text);
    assert.deepEqual(made.closed.map((c) => [c.line, c.column, c.tag]), closed, text);
  }
  // closed ones, around blocks too, stay as they are
  for (const text of ["<b><p>a</p></b>", "<p><b><i>x</b></i></p>", '<p title="<b>">x</p>', "<!--<b>--><p>x</p>", "<style><b></style><p>x</p>"]) {
    assert.equal(read(text).closed, undefined, text);
  }
  const root = body("<p>one</p><p>two</p>");
  const result = change(root, (t) => t.replace("<p>one", "<p><b>one"));
  assert.deepEqual(result.lint.filter((f) => f.rule === "closed-tag").map((f) => [f.tag, f.line, f.column, f.severity, f.added]), [["b", 1, 4, "warn", true]]);
  assert.deepEqual(result.change.map((e) => html(e.nodes)), ["<p><b>one</b></p>"]);
});

test("own text brings no mark of a quote, a reply line, a forwarded message or a signature", () => {
  const root = body('<p>own</p><blockquote type="cite"><p>q</p></blockquote>');
  const typed = '<blockquote type="CITE"><p>t</p></blockquote><p class="moz-signature mine">n</p><div class="moz-cite-prefix">w</div>';
  const result = change(root, (t) => t.replace("<p>own</p>", `<p>own</p>${typed}`));
  const out = html(result.change.flatMap((e) => e.nodes));
  assert.match(out, /<blockquote><p>t<\/p><\/blockquote><p class="mine">n<\/p><div>w<\/div>/);
  assert.deepEqual(result.removed.map((r) => [r.kind, r.name, r.count]).sort(), [["mark", "class", 1], ["mark", "class", 1], ["mark", "type", 1]]);
  for (const r of result.removed) assert.match(r.where, /^block \d/);
  // a part that has its mark keeps it
  const inQuote = change(root, (t) => t.replace(">q<", ">Q<"));
  assert.deepEqual([inQuote.removed, inQuote.change[0].kind], [[], "fence"]);
  const kept = change(body('<div class="moz-signature x">s</div>'), (t) => t.replace(">s<", ">S<").replace("signature x", "signature y"));
  assert.match(html(kept.change[0].nodes), /class="moz-signature y"/);
  // the sanitiser alone, as the library uses it
  const clean = (text, own) => CS.sanitize.clean(text, { window, own }).html;
  assert.equal(clean('<blockquote type="cite" cite="mid:a">x</blockquote>', true), '<blockquote cite="mid:a">x</blockquote>');
  assert.equal(clean('<blockquote type="cite">x</blockquote>', false), '<blockquote type="cite">x</blockquote>');
  assert.equal(clean('<ol type="a"><li>x</li></ol>', true), '<ol type="a"><li>x</li></ol>');
});
