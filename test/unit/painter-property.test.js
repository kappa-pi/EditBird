/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Random documents, ranges and formats for the format painter.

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

// What the compose window hands over: the look of text that nobody formats, the styles, the margins.
const BASE = {
  font: "Arial", sizePt: 11, bold: false, italic: false, underline: false, strike: false, script: "none",
  color: "#000000", highlight: "none",
};
const GIVEN = { base: BASE, set: CS.style.builtins(), margins: () => ({ topPt: 12, bottomPt: 12 }) };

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

const WORDS = ["λέξη", "Ώρα", "καλημέρα", "w", "3rd", "12.5", "a,b", "(x)", "απ’", "Α.Π.Θ.", "e-mail"];
const words = (rng) => Array.from({ length: rng.int(1, 3) }, () => rng.pick(WORDS)).join(" ");

const WRAPS = [
  (t) => `<b>${t}</b>`, (t) => `<i>${t}</i>`, (t) => `<u>${t}</u>`, (t) => `<s>${t}</s>`, (t) => `<em>${t}</em>`,
  (t) => `<sub>${t}</sub>`, (t) => `<sup>${t}</sup>`, (t) => `<mark>${t}</mark>`, (t) => `<small>${t}</small>`,
  (t) => `<span style="color: #008000">${t}</span>`, (t) => `<span style="font-size: 13pt">${t}</span>`,
  (t) => `<span style="font: italic bold 9pt Verdana, sans-serif">${t}</span>`,
  (t) => `<span style="background-color: #00ffff; font-family: Georgia, serif">${t}</span>`,
  (t) => `<span style="text-decoration: underline line-through">${t}</span>`,
  (t) => `<span style="font-weight: normal; font-style: normal; vertical-align: super">${t}</span>`,
  (t) => `<font color="#ff0000" face="Arial, sans-serif">${t}</font>`,
  (t) => `<span data-cs-style="emphasis" style="font-style: italic">${t}</span>`,
];
function inline(rng, depth, link) {
  return Array.from({ length: rng.int(1, 3) }, () => {
    const kind = rng.int(0, 9);
    if (kind < 3 || depth > 2) return `${words(rng)} `;
    if (kind === 3 && !link) return `<a href="https://example.com/">${inline(rng, depth + 1, true)}</a>`;
    if (kind === 4) return `${words(rng)}<br>${words(rng)}`;
    if (kind === 5 && rng.chance(0.4)) return `${words(rng)}<img src="cid:a@example.com" width="2" height="2">`;
    return rng.pick(WRAPS)(inline(rng, depth + 1, link));
  }).join("");
}
const blockStyle = (rng) => rng.pick([
  "", "", ' style="font-family: Arial, sans-serif; font-size: 11pt"', ' style="text-decoration: underline"',
  ' style="font-weight: bold; color: #0000ff"', ' style="margin-top: 6pt; margin-bottom: 0pt; text-align: center"',
  ' style="line-height: 14pt; mso-line-height-rule: exactly"',
]);
// Lines ended by <br>, in a <div> or bare in the body, now and then with a quote between them.
function looseLines(rng) {
  const quote = rng.chance(0.3) ? '<blockquote type="cite">quoted</blockquote>' : "<br>";
  const lines = `${inline(rng, 0)}<br>${inline(rng, 0)}${quote}${inline(rng, 0)}`;
  return rng.chance(0.5) ? `<div>${lines}</div>` : lines;
}
function message(rng, loose) {
  const block = () => rng.pick([
    () => `<p${blockStyle(rng)}>${inline(rng, 0)}</p>`,
    () => `<p${blockStyle(rng)}>${inline(rng, 0)}</p>`,
    () => `<h2>${inline(rng, 0)}</h2>`,
    () => `<ul><li${blockStyle(rng)}>${inline(rng, 0)}</li><li>${inline(rng, 0)}<ol><li>${inline(rng, 0)}</li></ol></li></ul>`,
    () => `<table width="200" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>`
      + `<th width="100" style="width: 100px; font-family: Arial, sans-serif; font-size: 10pt">${inline(rng, 0)}</th>`
      + `<td width="100" style="width: 100px; font-family: Arial, sans-serif; font-size: 10pt"><p>${inline(rng, 0)}</p></td></tr></tbody></table>`,
    () => (loose ? looseLines(rng) : `<div${blockStyle(rng)}>${inline(rng, 0)}</div>`),
  ])();
  const quote = rng.chance(0.3) ? '<blockquote type="cite"><p><b>quoted</b></p></blockquote>' : "";
  return `${block()}${quote}${Array.from({ length: rng.int(1, 3) }, block).join("")}`;
}

function format(rng) {
  const some = (value) => (rng.chance(0.35) ? value() : null);
  const bool = () => rng.chance(0.5);
  return P.validate({
    char: {
      font: some(() => rng.pick(["Arial", "Times New Roman", "Aptos", "serif", "My Font"])),
      sizePt: some(() => rng.pick([8, 11, 14.5, 24])),
      bold: some(bool), italic: some(bool), underline: some(bool), strike: some(bool),
      script: some(() => rng.pick(["sub", "sup", "none"])),
      color: some(() => rng.pick(["#c00000", "#1f3864"])),
      highlight: some(() => rng.pick(["#ffff00", "none"])),
    },
    para: rng.chance(0.6) ? {
      align: some(() => rng.pick(["left", "center", "right", "justify"])),
      lineSpacing: some(() => rng.pick([1, 1.5, { exactPt: 16 }])),
      spaceBeforePt: some(() => rng.pick([0, 6])), spaceAfterPt: some(() => rng.pick([0, 12])),
      indentLeftPt: some(() => rng.pick([0, 36])), indentRightPt: some(() => rng.pick([0, 18])),
      firstLinePt: some(() => rng.pick([-18, 0, 18])),
      styleId: some(() => rng.pick(["normal", "quote"])),
    } : {},
    charStyleId: rng.chance(0.15) ? "strong" : null,
  }).format;
}

// The text nodes with their place counted in characters only, which making paragraphs keeps.
function textsOf(root) {
  const out = [], walker = root.ownerDocument.createTreeWalker(root, 4);
  let pos = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    out.push({ node: n, pos, len: n.data.length });
    pos += n.data.length;
  }
  return { list: out, length: pos };
}
function rangeAt(root, from, to) {
  const { list } = textsOf(root);
  const start = list.find((t) => from >= t.pos && from < t.pos + t.len) || list[list.length - 1];
  const end = from === to ? start : list.find((t) => to > t.pos && to <= t.pos + t.len);
  return { startNode: start.node, startOffset: from - start.pos, endNode: end.node, endOffset: to - end.pos };
}

// The word round a caret, as places in characters: the text with a line end wherever a word ends.
const WORD = /[\p{L}\p{M}\p{N}]+(?:[.'\u2019\u2010\u2011\u00ad-][\p{L}\p{M}\p{N}]+)*/gu;
function wordRound(root, node, offset) {
  let text = "", pos = 0, at = -1;
  const places = [];
  const visit = (n) => {
    if (n.nodeType === 3) {
      if (n === node) at = text.length + offset;
      for (const c of n.data.split("")) {
        text += c;
        places.push(pos++);
      }
      return;
    }
    if (n.nodeType !== 1) return;
    const ends = n.matches("br,img,p,div,h2,ul,ol,li,table,tbody,tr,th,td,blockquote");
    const end = () => {
      text += "\n";
      places.push(pos);
    };
    if (ends) end();
    n.childNodes.forEach(visit);
    if (ends) end();
  };
  root.childNodes.forEach(visit);
  for (const m of text.matchAll(WORD)) {
    if (m.index <= at && at <= m.index + m[0].length) return [places[m.index], places[m.index + m[0].length - 1] + 1];
  }
  return null;
}

// Elements that are not formatting, each with those round it. A paragraph style may change the tag.
const FORMATTING = /^(SPAN|B|STRONG|I|EM|U|S|STRIKE|DEL|SUB|SUP|FONT|MARK|SMALL)$/;
// A line that became a paragraph is a new <p>, and the <br> that ended it is gone.
function skeleton(root) {
  const skip = (el) => FORMATTING.test(el.nodeName) || el.nodeName === "BR" || (el.nodeName === "P" && !el.hasAttribute("data-o"));
  return [...root.querySelectorAll("*")].filter((el) => !skip(el)).map((el) => {
    const up = [];
    for (let n = el; n !== root; n = n.parentNode) if (!skip(n)) up.unshift(n.getAttribute("data-o"));
    return up.join(">");
  });
}

const shown = (c, field, want) => (field === "font" ? c?.toLowerCase() === want.toLowerCase() : JSON.stringify(c) === JSON.stringify(want));

function check(seed, loose) {
  const rng = generator(seed);
  const root = window.document.createElement("div");
  root.innerHTML = message(rng, loose);
  [...root.querySelectorAll("*")].forEach((el, i) => el.setAttribute("data-o", String(i)));
  const html = root.innerHTML;
  const errors = () => CS.out.lintHtml(root.innerHTML, { window }).filter((f) => f.severity === "error");
  assert.deepEqual(errors(), [], `seed ${seed}: the input passes the output rules\n${html}`);

  const { length } = textsOf(root);
  let from = rng.int(0, length - 1), to = rng.int(0, length - 1);
  if (from > to) [from, to] = [to, from];
  to = rng.chance(0.12) ? from : to + 1;
  if (rng.chance(0.15)) [from, to] = [0, length];
  const f = format(rng), opts = rng.chance(0.2) ? { ...GIVEN, paragraph: rng.chance(0.5) } : GIVEN;
  const why = () => `seed ${seed} ${loose} ${from}-${to} ${JSON.stringify(f)} ${opts.paragraph}\n${html}\n${root.innerHTML}`;

  const text = root.textContent, shape = skeleton(root);
  const breaks = root.querySelectorAll("br").length;
  const quotes = [...root.querySelectorAll("blockquote")].map((q) => q.outerHTML);
  const caretWord = () => {
    const range = rangeAt(root, from, from);
    if (range.startNode.parentElement.closest("blockquote")) return null; // a caret in a quote does nothing
    return wordRound(root, range.startNode, range.startOffset);
  };
  const word = from === to ? caretWord() : null;

  // the whole message is also given as points of the root, as after "select all"
  const all = from === 0 && to === length && rng.chance(0.5);
  const select = () => (all ? { startNode: root, startOffset: 0, endNode: root, endOffset: root.childNodes.length } : rangeAt(root, from, to));
  const result = P.apply(root, select(), f, opts);
  assert.equal(root.textContent, text, `text: ${why()}`);
  assert.deepEqual(skeleton(root), shape, `structure: ${why()}`);
  const gone = breaks - root.querySelectorAll("br").length, made = root.querySelectorAll("p:not([data-o])").length;
  assert.ok(gone >= 0 && gone <= made, `line breaks: ${why()}`);
  assert.deepEqual([...root.querySelectorAll("blockquote")].map((q) => q.outerHTML), quotes, `quote: ${why()}`);
  assert.deepEqual(errors(), [], `lint: ${why()}`);
  assert.ok(!result.warnings.some((w) => ["format", "range", "margins", "style-set"].includes(w)), `warnings ${result.warnings}: ${why()}`);
  // the line of a link cannot be taken off
  const isLinked = f.char.underline === false && root.querySelector("a") !== null;
  assert.ok(isLinked || !result.warnings.includes("kept"), `warnings ${result.warnings}: ${why()}`);

  const [a, b] = from === to ? word || [from, from] : [from, to];
  let points = 0;
  for (const t of textsOf(root).list) {
    const start = Math.max(a, t.pos), end = Math.min(b, t.pos + t.len);
    if (start >= end || t.node.parentElement.closest("blockquote")) continue;
    const got = P.pick(t.node, start - t.pos, root, BASE);
    points += 1;
    for (const [field, want] of Object.entries(f.char)) {
      if (field === "underline" && want === false && t.node.parentElement.closest("a")) continue;
      if (want !== null) assert.ok(shown(got.char[field], field, want), `${field} of "${t.node.data}" is ${got.char[field]}: ${why()}`);
    }
    if (f.charStyleId) assert.equal(got.charStyleId, f.charStyleId, `charStyleId: ${why()}`);
    if (!result.withParagraph) continue;
    const block = CS.para.blockOf(t.node, root);
    if (!block) continue; // the text of a cell that has no paragraph
    const inCell = !!block.closest("td,th");
    for (const [field, want] of Object.entries(f.para)) {
      if (want === null || (inCell && field !== "align")) continue;
      if (block.nodeName === "LI" && /^(indent|firstLine)/.test(field)) continue;
      if (field === "firstLinePt" && result.warnings.includes("first-line")) continue;
      assert.ok(shown(got.para[field], field, want), `${field} of "${t.node.data}" is ${JSON.stringify(got.para[field])}: ${why()}`);
    }
  }

  // a caret is moved along: after the first time the word is the same
  const once = root.innerHTML;
  const again = P.apply(root, select(), f, opts);
  assert.equal(root.innerHTML, once, `twice: ${why()}`);
  assert.equal(again.changed, false, `twice changed: ${why()}`);
  return { points, changed: result.changed, para: result.withParagraph, caret: from === to };
}

async function many(count, first, loose) {
  const sum = { points: 0, changed: 0, para: 0, caret: 0 };
  for (let seed = first; seed < first + count; seed++) {
    const r = check(seed, loose);
    if (seed % 200 === 0) await new Promise(setImmediate); // the ranges of the documents that are done can go
    sum.points += r.points;
    sum.changed += r.changed ? 1 : 0;
    sum.para += r.para ? 1 : 0;
    sum.caret += r.caret ? 1 : 0;
  }
  return sum;
}

const RUNS = Number(process.env.PAINTER_RUNS) || 600;

test(`random blocks, lists and tables: ${RUNS} runs`, async (t) => {
  const sum = await many(RUNS, 1, false);
  t.diagnostic(JSON.stringify(sum));
  assert.ok(sum.changed > RUNS / 2 && sum.para > RUNS / 10 && sum.caret > RUNS / 20 && sum.points > RUNS);
});

test(`random lines of loose text: ${RUNS / 2} runs`, async (t) => {
  const sum = await many(RUNS / 2, 100001, true);
  t.diagnostic(JSON.stringify(sum));
  assert.ok(sum.changed > RUNS / 4 && sum.para > RUNS / 40);
});
