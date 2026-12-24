/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Random runs of styles, direct formats, "apply again" and boxes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/char.js";
import "../../src/engine/para.js";
import "../../src/engine/table-model.js";
import "../../src/engine/style.js";
import "../../src/engine/box.js";

const { CS } = globalThis;
const S = CS.style;
const { window } = new JSDOM("");

function generator(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { int, pick: (list) => list[int(0, list.length - 1)], chance: (p) => next() < p };
}

const CUSTOM = [
  { id: "red-head", name: "Red head", kind: "paragraph", basedOn: "heading2", color: "#c00000" },
  { id: "narrow", name: "Narrow", kind: "paragraph", basedOn: "normal", indentLeftPt: 20, firstLinePt: -10, lineSpacing: { exactPt: 14 }, align: "justify" },
  { id: "marked", name: "Marked", kind: "character", highlight: "#ffff00", sizePt: 9, underline: true },
];
const SPEC = [
  { borders: { left: { widthPt: 3, style: "solid", color: "#1f5fbf" } }, fill: null, paddingPt: 6 },
  { borders: {}, fill: "#fff2cc", paddingPt: 3 },
  { borders: { top: { widthPt: 0.75, style: "dashed", color: "#000000" }, bottom: { widthPt: 2.25, style: "double", color: "#808080" } }, fill: "#eeeeee", paddingPt: 0 },
];

// What the writer sets by hand; no style here has one of these values.
const USER = { size: [7.5, 13, 21], color: ["#ff0000", "#00b050"] };

let serial = 0;
const words = (rng) => Array.from({ length: rng.int(1, 4) }, () => `${rng.pick(["λέξη", "Ώρα", "w"])}${(serial += 1)}.`).join(" ");
function message(rng) {
  const block = () => rng.pick([
    () => `<p>${words(rng)} <b>${words(rng)}</b></p>`,
    () => `<p><a href="https://example.com/">${words(rng)}</a> ${words(rng)}<br>${words(rng)}</p>`,
    () => `<ul><li>${words(rng)}</li><li><span style="color: #008000">${words(rng)}</span></li></ul>`,
    () => `<ol><li style="margin-left: 18pt; margin-top: 0pt; margin-bottom: 0pt">${words(rng)}<ul><li>${words(rng)}</li><li>${words(rng)}</li></ul></li><li>${words(rng)}</li></ol>`,
    () => `<table width="200" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr><td width="100" style="width: 100px"><p>${words(rng)}</p></td><td width="100" style="width: 100px"><p>${words(rng)}</p></td></tr></tbody></table>`,
  ])();
  return `${Array.from({ length: rng.int(2, 5) }, block).join("")}<blockquote type="cite"><p data-cs-style="heading1">quoted ${words(rng)}</p></blockquote>`;
}

const text = (el) => el.textContent.replace(/\s+/g, "");
// Of every character what the writer set by hand on it: tags, sizes and colours.
function byHand(root) {
  const out = [], walker = root.ownerDocument.createTreeWalker(root, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const found = [];
    for (let el = n.parentNode; el !== root; el = el.parentNode) {
      const style = el.getAttribute("style") || "";
      const size = CS.cssText.toPt(CS.cssText.getProp(style, "font-size") ?? ""), color = CS.cssText.getProp(style, "color");
      if (/^(B|I|U|S|A)$/.test(el.nodeName)) found.push(el.nodeName);
      if (USER.size.includes(size)) found.push(size);
      if (USER.color.includes(color)) found.push(color);
    }
    const key = [...new Set(found)].sort().join(" ");
    for (const c of n.data) if (/\S/.test(c)) out.push(`${c} ${key}`);
  }
  return out;
}
const indents = (root) => [...root.querySelectorAll("li")].map((li) => CS.cssText.getProp(li.getAttribute("style") || "", "margin-left"));
const paragraphs = (el) => [...el.querySelectorAll("p,h1,h2,h3,li")].filter((n) => !n.closest("blockquote"));
const some = (rng, list) => {
  const from = rng.int(0, list.length - 1);
  return list.slice(from, from + rng.int(1, 3));
};

function step(rng, body, set) {
  const blocks = paragraphs(body);
  const kind = rng.int(0, 7);
  if (kind <= 1) {
    const def = rng.pick(set.filter((d) => d.kind === "paragraph"));
    const result = S.apply(some(rng, blocks), def, { set });
    for (const el of result.blocks) assert.equal(S.read(el, set), def.id);
    return "style";
  }
  const block = rng.pick(blocks);
  const length = CS.char.units(block);
  const from = rng.int(0, length - 1), to = rng.int(from + 1, length);
  if (kind === 2) {
    const def = rng.pick(set.filter((d) => d.kind === "character"));
    S.apply([block], def, { set, from, to });
    const spans = [...block.querySelectorAll(`span[data-cs-style="${def.id}"]`)];
    assert.ok(spans.every((s) => S.read(s, set) === def.id));
    return "character";
  }
  if (kind === 3) {
    rng.pick([
      () => CS.char.setFormat(block, from, to, rng.pick(["bold", "italic", "underline", "strike"]), rng.chance(0.7)),
      () => CS.char.setSize(block, from, to, rng.pick(USER.size)),
      () => CS.char.setRun(block, from, to, "color", rng.pick(USER.color)),
      () => CS.char.clear(block, from, to),
    ])();
    return "direct";
  }
  if (kind === 4) {
    const i = rng.int(0, set.length - 1);
    const def = set[i], was = [...set];
    set[i] = { ...def, ...(def.kind === "paragraph" ? { color: rng.pick(["#112233", "auto"]), spaceAfterPt: rng.int(0, 9) } : { color: "#445566" }) };
    const before = body.querySelector("blockquote").outerHTML;
    S.applyAgain(body, set, def.id, { was });
    for (const el of body.querySelectorAll(`[data-cs-style="${def.id}"]`)) {
      if (!el.closest("blockquote") && el.localName !== "span") assert.equal(S.read(el, set), def.id);
    }
    assert.equal(body.querySelector("blockquote").outerHTML, before);
    return "again";
  }
  if (kind === 5) {
    const spec = rng.pick(SPEC);
    const result = CS.box.apply(rng.chance(0.6) ? [block] : some(rng, blocks), spec);
    if (result.ok) {
      for (const box of result.boxes) {
        const found = CS.box.read(box);
        assert.deepEqual(CS.box.validate({ ...found, borders: { ...found.borders, ...spec.borders }, fill: spec.fill, paddingPt: spec.paddingPt }), found);
      }
    }
    return result.ok ? "box" : "refused";
  }
  if (kind === 6) return CS.box.remove(block).ok ? "unbox" : "refused";
  S.clear(some(rng, blocks), { set });
  return "clear";
}

test("styles, direct formats, apply again and boxes: no text and no formatting of the writer lost, output rules kept", () => {
  const counts = {};
  for (let seed = 1; seed <= 300; seed += 1) {
    const rng = generator(seed);
    const body = new JSDOM(`<!DOCTYPE html><body>${message(rng)}</body>`).window.document.body;
    const set = [...S.builtins(), ...CUSTOM];
    const want = text(body);
    const done = [];
    for (let i = 0; i < 25; i += 1) {
      const before = byHand(body), indent = indents(body);
      const name = step(rng, body, set);
      done.push(name);
      counts[name] = (counts[name] || 0) + 1;
      assert.equal(text(body), want, `seed ${seed}: ${done.join(" ")}`);
      assert.deepEqual(indents(body), indent, `seed ${seed}: ${done.join(" ")}`);
      if (name !== "direct") assert.deepEqual(byHand(body), before, `seed ${seed}: ${done.join(" ")}`);
    }
    const errors = CS.out.lintHtml(body.innerHTML, { window }).filter((f) => f.severity === "error");
    assert.deepEqual(errors, [], `seed ${seed}: ${done.join(" ")}`);
  }
  for (const name of ["style", "character", "direct", "again", "box", "unbox", "clear"]) assert.ok(counts[name] > 100, `${name} ${counts[name]}`);
});
