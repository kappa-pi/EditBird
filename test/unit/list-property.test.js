/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Random operations on random lists. After every one the tree has to be valid, no list may
// stand directly in a list, the output rules may find no error, and the text stays as it was.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/list.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const L = CS.list;

// A small fixed-seed generator, so that a failure can be run again.
function generator(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { int, pick, chance: (p) => next() < p };
}

let serial = 0;
// A word that stands in the message once: lost, doubled or moved text shows.
const word = () => `t${(serial += 1)}.`;
const wordsOf = (node) => node.textContent.match(/t\d+\./g) || [];

function randomList(rng, level) {
  const tag = rng.pick(["ul", "ol"]);
  const attributes = rng.pick(["", "", ' type="a"', ' start="3"', ' style="margin-left: 12pt; margin-top: 6px"']);
  const item = () => {
    const own = rng.pick(["", "", ' style="margin: 0cm 0cm 8pt"', ' style="margin-left: -6pt"', ' value="2"']);
    const content = rng.pick([word(), `<b>${word()}</b> ${word()}`, `<p>${word()}</p>`, "<br>"]);
    const sub = level < 4 && rng.chance(0.25) ? randomList(rng, level + 1) : "";
    const tail = sub && rng.chance(0.4) ? word() : "";
    const stray = rng.chance(0.08) ? rng.pick([word(), "<br>", `<p>${word()}</p>`]) : "";
    return `<li${own}>${content}${sub}${tail}</li>${stray}`;
  };
  return `<${tag}${attributes}>${Array.from({ length: rng.int(1, 4) }, item).join("")}</${tag}>`;
}

function randomRoot(rng) {
  const doc = window.document.implementation.createHTMLDocument("");
  const root = doc.createElement("div");
  const part = () => {
    if (rng.chance(0.3)) return `<p>${word()}</p>`;
    if (rng.chance(0.1)) return `<table width="300" cellspacing="0" cellpadding="0" style="width: 300px; border-collapse: collapse"><tbody><tr><td width="300" style="width: 300px; font-family: serif; font-size: 11pt">${randomList(rng, 1)}</td></tr></tbody></table>`;
    return randomList(rng, 1);
  };
  root.innerHTML = Array.from({ length: rng.int(1, 4) }, part).join("");
  const words = wordsOf(root);
  L.normalize(root);
  assert.deepEqual(wordsOf(root), words, "normalize keeps the order of the text");
  return root;
}

function check(root, label) {
  for (const list of root.querySelectorAll("ul, ol")) {
    assert.doesNotMatch(list.parentElement.localName, /^(ul|ol)$/, `${label}: list in list`);
    assert.ok(list.children.length > 0, `${label}: empty list`);
    for (const child of list.childNodes) assert.equal(child.localName, "li", `${label}: ${child.nodeName} in list`);
  }
  for (const item of root.querySelectorAll("li")) {
    assert.match(item.parentElement.localName, /^(ul|ol)$/, `${label}: li without list`);
  }
  const errors = CS.out.lintHtml(root.innerHTML, { window }).filter((f) => f.severity === "error");
  assert.deepEqual(errors, [], `${label}\n${root.innerHTML}`);
}

// What Tab in the editor does: the item goes into a list of its own, directly in its list.
function nativeTab(item) {
  const list = item.parentElement;
  const inner = list.cloneNode(false);
  inner.removeAttribute("start");
  item.before(inner);
  inner.appendChild(item);
}

// What Enter does: the new item copies the attributes, value among them.
function nativeEnter(item) {
  const next = item.cloneNode(false);
  next.textContent = word();
  item.after(next);
}

function operate(rng, root) {
  const items = [...root.querySelectorAll("li")];
  const lists = [...root.querySelectorAll("ul, ol")];
  const paragraphs = [...root.querySelectorAll("p")].filter((p) => !p.closest("li"));
  const some = () => Array.from({ length: rng.int(1, 3) }, () => rng.pick(items));
  const run = () => {
    const first = rng.int(0, items.length - 1);
    return items.slice(first, first + rng.int(1, 5));
  };
  const names = [
    "setType", "setStart", "restart", "continuePrevious", "indent", "indent", "indent", "outdent",
    "outdent", "scheme", "toParagraphs", "fromParagraphs", "fromParagraphs", "tab", "enter",
  ];
  const name = rng.pick(names);
  if (name === "fromParagraphs") {
    if (!paragraphs.length) return ["nothing", null];
    const from = rng.int(0, paragraphs.length - 1);
    return [name, L.fromParagraphs(paragraphs.slice(from, from + rng.int(1, 3)), { kind: rng.pick(["bullet", "number"]) })];
  }
  if (!items.length) return ["nothing", null];
  if (name === "tab") {
    nativeTab(rng.pick(items));
    return [name, L.normalize(root)];
  }
  if (name === "enter") {
    nativeEnter(rng.pick(items));
    return [name, L.normalize(root)];
  }
  const kind = rng.pick(["bullet", "number"]);
  const calls = {
    setType: () => L.setType(rng.pick(lists), { kind, style: rng.pick(L.styles(kind)) }),
    setStart: () => L.setStart(rng.pick(lists), rng.int(-1, 9)),
    restart: () => L.restart(rng.pick(items), rng.int(1, 9)),
    continuePrevious: () => L.continuePrevious(rng.pick(lists)),
    indent: () => L.indent(rng.chance(0.5) ? run() : some()),
    outdent: () => L.outdent(rng.chance(0.5) ? run() : some()),
    scheme: () => L.scheme(rng.pick(lists), rng.pick(L.schemes())),
    toParagraphs: () => L.toParagraphs(rng.chance(0.5) ? run() : some()),
  };
  return [name, calls[name]()];
}

test("random operations on random lists keep the tree, the rules and the text", () => {
  const done = new Map();
  for (let seed = 1; seed <= 400; seed += 1) {
    const rng = generator(seed);
    const root = randomRoot(rng);
    check(root, `seed ${seed} start`);
    for (let step = 1; step <= 25; step += 1) {
      const before = root.innerHTML;
      const words = wordsOf(root);
      const [name, result] = operate(rng, root);
      if (!result) continue;
      const label = `seed ${seed} step ${step} ${name} ${result.reason ?? ""}`;
      if (!result.ok) {
        assert.equal(root.innerHTML, before, `${label}: refused but changed`);
        assert.equal(result.caret, null);
        continue;
      }
      done.set(name, (done.get(name) || 0) + 1);
      for (const element of result.selection) assert.ok(root.contains(element), `${label}: selection left the tree`);
      const after = wordsOf(root);
      if (name === "enter") assert.equal(after.length, words.length + 1, label);
      else assert.deepEqual(after, words, `${label}\n${before}\n${root.innerHTML}`);
      // normalize must find nothing left to repair.
      check(root, label);
      const copy = root.cloneNode(true);
      L.normalize(copy);
      assert.equal(copy.innerHTML, root.innerHTML, `${label}: normalize changes a finished tree`);
    }
  }
  // Every operation has to have done its work often enough to say something.
  for (const name of ["setType", "setStart", "restart", "continuePrevious", "indent", "outdent", "scheme",
    "toParagraphs", "fromParagraphs", "tab", "enter"]) {
    assert.ok(done.get(name) > 50, `${name}: ${done.get(name)}`);
  }
});
