/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readClip } from "../../tools/make-expected.mjs";
import "../../src/engine/legal.js";
import "../../src/engine/sanitize.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const L = CS.legal;

const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;
const lint = (body) => CS.out.lintHtml(body.innerHTML, { window }).filter((f) => f.severity === "error");
const paragraphs = (body) => [...body.querySelectorAll("p")];
const plainText = (element) => element.textContent.replace(/[\u00a0 ]+/g, " ").trim();
const texts = (body) => paragraphs(body).map(plainText);
const styleOf = (element, name) => CS.cssText.getProp(element.getAttribute("style") || "", name);
const five = () => bodyOf("<p>a</p><p>b</p><p>c</p><p>d</p><p>e</p>");

// A document with a level for each paragraph; 0 leaves it plain.
function numbered(levels, opts) {
  const body = five();
  const p = paragraphs(body);
  levels.forEach((level, i) => {
    if (level) assert.equal(L.apply([p[i]], { level, ...opts }).ok, true);
  });
  return { body, p };
}

test("paragraphs get numbers, a marker and a hanging indent", () => {
  const { body, p } = numbered([1, 2, 3, 2, 1]);
  assert.deepEqual(texts(body), ["1. a", "1.1. b", "1.1.1. c", "1.2. d", "2. e"]);
  assert.deepEqual(p.slice(0, 3).map((e) => [styleOf(e, "margin-left"), styleOf(e, "text-indent")]),
    [["18pt", "-18pt"], ["39.6pt", "-21.6pt"], ["61.2pt", "-25.2pt"]]);
  assert.equal(p[1].firstChild.localName, "span");
  assert.equal(p[1].firstChild.getAttribute("data-cs-num"), "l2 dot n1.1. t0pt b0pt");
  // What is pasted or inserted again keeps the numbering.
  const cleaned = CS.sanitize.clean(body.innerHTML, { window });
  assert.deepEqual(cleaned, { html: body.innerHTML, removed: [] });
  assert.deepEqual(lint(body), []);
});

test("the schemes", () => {
  const show = (opts) => texts(numbered([1, 2, 3, 4, 1], opts).body);
  assert.deepEqual(show({ scheme: "1.1.1" }), ["1 a", "1.1 b", "1.1.1 c", "1.1.1.1 d", "2 e"]);
  assert.deepEqual(show({ scheme: "article" }), ["Article 1 a", "1.1 b", "1.1.1 c", "1.1.1.1 d", "Article 2 e"]);
  assert.deepEqual(show({ alpha: true }), ["1. a", "1.1. b", "(a) c", "(i) d", "2. e"]);
  assert.deepEqual(show({ scheme: "article", word: "\u0386\u03c1\u03b8\u03c1\u03bf" }).slice(0, 2),
    ["\u0386\u03c1\u03b8\u03c1\u03bf 1 a", "1.1 b"]);
  const other = numbered([1, 2, 1, 0, 0], { scheme: "article", word: "Chapter" });
  assert.equal(plainText(other.p[0]), "Chapter 1 a");
  L.demote([other.p[2]]);
  assert.equal(plainText(other.p[2]), "1.2 c");
  L.apply([other.p[0]], { scheme: "1.1.1." });
  assert.deepEqual(texts(other.body).slice(0, 3), ["1. a", "1.1. b", "1.2. c"]);
  assert.equal(L.apply([other.p[0]], { word: "two words" }).reason, "value");
  const { body } = numbered([1, 2, 0, 0, 0], { scheme: "article" });
  assert.deepEqual([styleOf(paragraphs(body)[0], "margin-left"), styleOf(paragraphs(body)[0], "text-indent")], ["0pt", "0pt"]);
  assert.deepEqual(lint(body), []);
});

test("a new scheme counts for the whole run", () => {
  const { body, p } = numbered([1, 2, 1, 0, 0]);
  L.apply([p[1]], { scheme: "article" });
  assert.deepEqual(texts(body).slice(0, 3), ["Article 1 a", "1.1 b", "Article 2 c"]);
  L.apply([p[2]], { scheme: "1.1.1." });
  assert.deepEqual(texts(body).slice(0, 3), ["1. a", "1.1. b", "2. c"]);
});

test("a paragraph added without a level takes that of the item before", () => {
  const { body, p } = numbered([1, 2, 0, 0, 0], { scheme: "1.1.1" });
  L.apply([p[2]]);
  assert.deepEqual(texts(body).slice(0, 3), ["1 a", "1.1 b", "1.2 c"]);
});

test("a heading without a number and a restart mark start again", () => {
  const body = bodyOf("<p>a</p><h2>T</h2><p>b</p><p>plain</p><p>c</p>");
  const p = paragraphs(body);
  L.apply([p[0], p[1], p[3]]);
  assert.deepEqual(texts(body), ["1. a", "1. b", "plain", "2. c"]);
  L.restart(p[3], 7);
  assert.deepEqual(texts(body), ["1. a", "1. b", "plain", "7. c"]);
  L.restart(p[3], null);
  assert.deepEqual(texts(body), ["1. a", "1. b", "plain", "2. c"]);
});

test("cells and quotes are apart, fenced text is not touched", () => {
  const body = bodyOf("<p>a</p><table><tbody><tr><td><p>x</p></td></tr></tbody></table><p>b</p>"
    + "<blockquote type=\"cite\"><p><span data-cs-num=\"9.\">9. </span>quoted</p></blockquote><ul><li><p>l</p></li></ul>");
  const p = paragraphs(body);
  assert.equal(L.apply(p).ok, true);
  assert.deepEqual(texts(body), ["1. a", "1. x", "2. b", "9. quoted", "l"]);
  assert.deepEqual(L.apply([p[3]]), { ok: false, reason: "selection", items: [] });
});

test("promote, demote and the levels they have", () => {
  const { body, p } = numbered([1, 1, 1, 0, 0]);
  assert.equal(L.demote([p[1]]).ok, true);
  assert.deepEqual(texts(body).slice(0, 3), ["1. a", "1.1. b", "2. c"]);
  assert.equal(styleOf(p[1], "margin-left"), "39.6pt");
  assert.equal(L.promote([p[1]]).ok, true);
  assert.deepEqual(texts(body).slice(0, 3), ["1. a", "2. b", "3. c"]);
  const before = body.innerHTML;
  assert.equal(L.promote([p[0]]).reason, "level");
  assert.equal(L.demote([p[4]]).reason, "selection");
  assert.equal(body.innerHTML, before);
  for (let i = 0; i < 12; i += 1) L.demote([p[2]]);
  assert.equal(L.read(body).runs[0].items[2].level, L.MAX_LEVEL);
});

test("remove takes the numbers away and puts the indents back", () => {
  const body = bodyOf("<p style=\"margin: 4pt 0pt 4pt 36pt; text-indent: 12pt\">a</p><p><b>b</b></p><p>c</p>");
  const p = paragraphs(body);
  L.apply(p);
  L.remove([p[0], p[1]]);
  assert.equal(p[0].textContent, "a");
  assert.equal(p[1].innerHTML, "<b>b</b>");
  assert.deepEqual([styleOf(p[0], "margin-left"), styleOf(p[0], "text-indent")], ["36pt", "12pt"]);
  assert.deepEqual([styleOf(p[1], "margin-left"), styleOf(p[1], "text-indent")], [null, null]);
  assert.equal(plainText(p[2]), "1. c");
  assert.deepEqual(lint(body), []);
});

test("what was typed into a number stays", () => {
  const { body, p } = numbered([1, 1, 0, 0, 0]);
  p[0].firstChild.append("typed ");
  p[1].firstChild.textContent = "7.  own ";
  L.renumber(body);
  // A number that numbering did not write is text.
  assert.deepEqual(texts(body).slice(0, 2), ["1. typed a", "2. 7. own b"]);
  assert.equal(p[0].firstChild.textContent, "1.\u00a0\u00a0 ");
  p[0].firstChild.prepend("x ");
  L.renumber(body);
  assert.equal(plainText(p[0]), "1. x typed a");
  // Typed in front of the number.
  p[0].prepend("y ");
  L.renumber(body);
  assert.equal(plainText(p[0]), "1. y x typed a");
});

test("two numbers in one paragraph become one, a second run of renumber changes nothing", () => {
  const { body, p } = numbered([1, 1, 1, 0, 0]);
  p[0].append(...p[1].childNodes);
  p[1].remove();
  // The paragraph that was joined, and the one that moved up.
  assert.equal(L.renumber(body).changed, 2);
  assert.deepEqual(texts(body).slice(0, 2), ["1. ab", "2. c"]);
  assert.equal(body.querySelectorAll("span").length, 2);
  const after = body.innerHTML;
  assert.equal(L.renumber(body).changed, 0);
  assert.equal(body.innerHTML, after);
});

test("hostile markers and arguments", () => {
  const body = bodyOf("<p><span data-cs-num=\"l99 r99999999 n&lt;b&gt; m1e9pt zz __proto__\">x</span></p>"
    + `<p><span data-cs-num="${"l2 ".repeat(1000)}">y</span></p><p><span data-cs-num="">z</span></p>`);
  L.renumber(body);
  assert.deepEqual(texts(body), ["1. x", "1.1. y", "1.2. z"]);
  const [p] = paragraphs(body);
  for (const opts of [{ level: 0 }, { level: 1.5 }, { level: 10 }, { scheme: "toString" }, { restart: -1 }]) {
    assert.equal(L.apply([p], opts).reason, "value", JSON.stringify(opts));
  }
  assert.equal(L.apply([]).reason, "selection");
  assert.equal(L.apply(null).reason, "selection");
  assert.equal(L.apply([paragraphs(five())[0], p]).reason, "selection");
  assert.equal(L.remove([]).reason, "selection");
  assert.equal(L.restart(p, "1").reason, "value");
});

test("adopt marks the typed numbers of the Word clip", async () => {
  const result = CS.paste.run(await readClip("word"), { window, mode: "keep" });
  const body = bodyOf(result.html);
  const before = body.textContent;
  const styles = paragraphs(body).map((p) => p.getAttribute("style"));
  const adopted = L.adopt(body);
  assert.equal(adopted.ok, true);
  assert.equal(adopted.items.length, 6);
  assert.equal(body.textContent, before);
  assert.deepEqual(paragraphs(body).map((p) => p.getAttribute("style")), styles);
  const typed = adopted.items.map((p) => /^[\d.]+/.exec(p.textContent)[0]);
  const items = L.read(body).runs.flatMap((run) => run.items);
  assert.deepEqual(items.map((i) => i.number), typed);
  L.renumber(body);
  assert.deepEqual(L.read(body).runs.flatMap((run) => run.items).map((i) => i.text), typed);
  assert.deepEqual(lint(body), []);
});

test("adopt keeps numbers that do not follow, and leaves other text alone", () => {
  const typed = (text) => `<p style="margin: 0pt 0pt 0pt 18pt; text-indent: -18pt">${text}</p>`;
  const body = bodyOf([
    typed("3.1.&nbsp; a"), typed("3.2.&nbsp; b"), typed("5.&nbsp;&nbsp; c"),
    typed("(h)&nbsp; d"), typed("(i)&nbsp; e"), typed("(ii)&nbsp; f"),
  ].join("") + "<p>3.5&nbsp;km to go</p><p>2026 was good</p><p>1. one space only</p>"
    + "<p>Article 4 of the law</p><p><span style=\"font-size: 11pt\">Article 7&nbsp;&nbsp; </span>Scope</p>");
  const before = body.textContent;
  assert.equal(L.adopt(body).items.length, 7);
  assert.equal(body.textContent, before);
  const numbers = () => L.read(body).runs.flatMap((run) => run.items).map((i) => i.number);
  assert.deepEqual(numbers().slice(0, 6), ["3.1.", "3.2.", "5.", "(h)", "(i)", "(ii)"]);
  L.renumber(body);
  assert.deepEqual(texts(body).slice(6, 10), ["3.5 km to go", "2026 was good", "1. one space only", "Article 4 of the law"]);
  assert.match(plainText(paragraphs(body).at(-1)), /7.* Scope$/);
  assert.equal(L.adopt(bodyOf("<p>nothing</p>")).reason, "nothing");
});

test("adopt keeps a first level with a dot above numbers without one", () => {
  const body = bodyOf("<p>x</p>").ownerDocument.body;
  body.innerHTML = "<p>1.&nbsp;&nbsp; a</p><p>1.1&nbsp;&nbsp; b</p><p>Article 2</p>";
  L.adopt(body);
  L.renumber(body);
  assert.deepEqual(texts(body).slice(0, 2), ["1. a", "1.1 b"]);
});

test("text typed into the number span is kept whole", () => {
  const typed = (before, opts) => {
    const { body, p } = numbered([1, 0, 0, 0, 0], opts);
    p[0].firstChild.prepend(before);
    assert.equal(L.renumber(body).ok, true);
    return texts(body)[0];
  };
  for (const before of ["On 1.1.2026 ", "The 2.5% ", "In 2024 ", "See 1.2. and ", "12 months ", "(a) or (b) ", "1. "]) {
    assert.equal(typed(before), `1. ${before}a`);
  }
  assert.equal(typed("The Article 1 ", { scheme: "article" }), "Article 1 The Article 1 a");
  // Typed over the number.
  const { body, p } = numbered([1, 1, 0, 0, 0]);
  p[0].firstChild.textContent = "3rd phase ";
  p[1].firstChild.textContent = "12 months ";
  L.renumber(body);
  assert.deepEqual(texts(body).slice(0, 2), ["1. 3rd phase a", "2. 12 months b"]);
});

test("a level without a parent shows 1 for it, and the parent does not count", () => {
  assert.deepEqual(texts(numbered([2, 2, 1, 2, 0]).body).slice(0, 4), ["1.1. a", "1.2. b", "1. c", "1.1. d"]);
  assert.deepEqual(texts(numbered([1, 3, 2, 3, 1]).body), ["1. a", "1.1.1. b", "1.1. c", "1.1.1. d", "2. e"]);
});

test("a paragraph inside a number span is refused", () => {
  const body = bodyOf("<div><span data-cs-num=\"l1\"><p>x</p></span></div>");
  const before = body.innerHTML;
  assert.deepEqual(L.apply(paragraphs(body), { level: 1 }), { ok: false, reason: "selection", items: [] });
  assert.equal(L.adopt(body).ok, false);
  assert.equal(body.innerHTML, before);
});

test("the space above and below", () => {
  const body = bodyOf("<p>a</p><p style=\"margin-left: 2em\">b</p><p style=\"margin: 3pt 0pt\">c</p><div>d</div><p style=\"margin-left: 5vw\">e</p>");
  const blocks = [...body.children];
  const styles = blocks.map((e) => e.getAttribute("style"));
  const space = (e) => [styleOf(e, "margin-top"), styleOf(e, "margin-bottom")];
  const given = L.apply(blocks.slice(0, 3), { spacing: { before: 6, after: 12 } });
  assert.deepEqual(given.warnings, []);
  assert.deepEqual(blocks.slice(0, 3).map(space), [["6pt", "12pt"], ["6pt", "12pt"], ["3pt", "3pt"]]);
  assert.deepEqual(lint(bodyOf(blocks.slice(0, 3).map((e) => e.outerHTML).join(""))), []);
  // Nothing to say for a <div>; a <p> gets 0 with a warning; an indent that cannot be kept is named.
  assert.deepEqual(L.apply([blocks[3]]).warnings, []);
  assert.deepEqual(L.apply([blocks[4]]).warnings.sort(), ["indent", "spacing"]);
  L.remove(blocks);
  assert.deepEqual(blocks.slice(0, 2).map((e) => e.getAttribute("style")), styles.slice(0, 2));
  assert.deepEqual(space(blocks[2]), ["3pt", "3pt"]);
  assert.equal(blocks[3].hasAttribute("style"), false);
  // The space is changed after numbering: that one stays.
  L.apply([blocks[0]]);
  blocks[0].setAttribute("style", blocks[0].getAttribute("style").replace("margin-top: 0pt", "margin-top: 4pt"));
  L.remove([blocks[0]]);
  assert.deepEqual(space(blocks[0]), ["4pt", "0pt"]);
  const map = new Map([[blocks[0], { before: 1, after: 2 }]]);
  blocks[0].removeAttribute("style");
  L.apply([blocks[0]], { spacing: map });
  assert.deepEqual(space(blocks[0]), ["1pt", "2pt"]);
  for (const spacing of [null, 5, { before: 1 }, { before: -1, after: 1 }, new Map([[blocks[0], 5]])]) {
    assert.equal(L.apply([blocks[0]], { spacing }).reason, "value");
  }
});

test("an item from another run takes the form most items have", () => {
  const body = bodyOf("<p>a</p><p>b</p><p>c</p><h2>T</h2><p>d</p><p>e</p>");
  const p = paragraphs(body);
  L.apply(p.slice(0, 3), { level: 1 });
  L.apply(p.slice(3), { scheme: "article", alpha: true });
  body.prepend(p[3]);
  const result = L.renumber(body);
  assert.deepEqual(texts(body), ["1. d", "2. a", "3. b", "4. c", "Article 1 e"]);
  assert.deepEqual([styleOf(p[3], "margin-left"), styleOf(p[3], "text-indent")], ["18pt", "-18pt"]);
  assert.deepEqual(result.items, [p[3], p[0], p[1], p[2], p[4]]);
  assert.equal(result.changed, 5);
});

test("a number span inside another one is gone after one pass", () => {
  const body = bodyOf("<p><span data-cs-num=\"l1 dot n4.\">4.&nbsp;&nbsp; <span data-cs-num=\"l1 dot n5.\">5.&nbsp;&nbsp; </span>x</span>y</p>");
  L.renumber(body);
  assert.deepEqual(texts(body), ["1. xy"]);
  assert.equal(L.renumber(body).changed, 0);
});

test("a marker of a stranger cannot ask for any indent", () => {
  const body = bodyOf(["m9999.9999pt i-9999pt", "m-20pt", "m900em", "mauto i300%", "m1e3pt"]
    .map((words) => `<p><span data-cs-num="l1 n1. ${words}">1. </span>x</p>`).join(""));
  L.remove(paragraphs(body));
  for (const p of paragraphs(body)) {
    assert.equal(styleOf(p, "text-indent"), null);
    assert.match(styleOf(p, "margin-left") ?? "auto", /^auto$/);
  }
});

test("adopted numbers keep their space, and dates and quantities are no numbers", () => {
  const body = bodyOf("<p>1.\tone</p><p>1.1.&nbsp;&nbsp;&nbsp; two</p><p>24.12.2026\tdate</p><p>3.5\tkm</p><p>2.5&nbsp; %</p>"
    + "<p style=\"margin: 0pt 0pt 0pt 18pt; text-indent: -18pt\">3.5 km of road</p><p>999999.1\tx</p><p>1.2.\tthree</p>");
  const before = body.innerHTML.replace(/<\/?span[^>]*>/g, "");
  assert.equal(L.adopt(body).items.length, 3);
  assert.deepEqual(L.renumber(body), { ok: true, reason: null, items: [], changed: 0 });
  assert.equal(body.innerHTML.replace(/<\/?span[^>]*>/g, ""), before);
});

test("adopt takes the paragraphs the caller names, also with one space", () => {
  const item = (text) => `<p style="margin: 0pt 0pt 0pt 18pt; text-indent: -18pt">${text}</p>`;
  const body = bodyOf(item("1. one") + item("2. two") + item("3. three"));
  assert.equal(L.adopt(body).reason, "nothing");
  const p = paragraphs(body);
  assert.deepEqual(L.adopt(p.slice(0, 2)).items, p.slice(0, 2));
  assert.equal(p[2].querySelector("span"), null);
});

test("adopt tells (i) the letter from (i) the number by the indent", () => {
  const item = (left, text) => `<p style="margin: 0pt 0pt 0pt ${left}pt">${text}</p>`;
  const levels = (html) => {
    const body = bodyOf(html);
    L.adopt(body);
    return L.read(body).runs.flatMap((run) => run.items).map((i) => i.level);
  };
  assert.deepEqual(levels(item(36, "(h)\ta") + item(54, "(i)\tb") + item(54, "(ii)\tc") + item(36, "(i)\td")), [3, 4, 4, 3]);
  assert.deepEqual(levels(item(36, "(h)\ta") + item(36, "(i)\tb") + item(36, "(j)\tc")), [3, 3, 3]);
});

test("adopt takes an article with its title, not a sentence", () => {
  const body = bodyOf("<p>Article 1 Definitions</p><p>Article 2</p><p>Article 3 of the law</p><p>Article 4 Applies here.</p>");
  assert.deepEqual(L.adopt(body).items, paragraphs(body).slice(0, 2));
});

test("deep nesting and odd arguments are refused at once", () => {
  const functions = { apply: L.apply, renumber: L.renumber, promote: L.promote, demote: L.demote, restart: L.restart, remove: L.remove, adopt: L.adopt, read: L.read };
  const body = bodyOf("");
  const doc = body.ownerDocument;
  let inner = body;
  for (let i = 0; i < 3000; i += 1) inner = inner.appendChild(doc.createElement("div"));
  inner.textContent = "x";
  const start = performance.now();
  for (const [name, fn] of Object.entries(functions)) {
    assert.equal(fn(inner).reason, "too-deep", name);
    assert.equal(fn(body).ok, false, name);
  }
  assert.ok(performance.now() - start < 1000);
  for (const odd of [null, undefined, "x", 5, {}, [], [null, 5], Symbol("x"), 10n, doc.createTextNode("x")]) {
    for (const [name, fn] of Object.entries(functions)) assert.equal(fn(odd).reason, "selection", name);
  }
  const { p, body: good } = numbered([1, 2, 0, 0, 0]);
  for (const odd of [null, 5, "x", Symbol("x"), { word: Symbol("x") }, { scheme: Symbol("x") }, { level: 1n }, { spacing: Symbol("x") }]) {
    for (const [name, fn] of Object.entries(functions)) assert.equal(typeof fn(name === "renumber" || name === "read" ? good : [p[0]], odd).ok, "boolean", name);
  }
  assert.equal(L.isItem(null), false);
});

// ---- random operations --------------------------------------------------------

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

// The count of the test's own: the model is a list of { words, item } or { words, heading }.
function runsOf(model) {
  const runs = [];
  let run = null;
  for (const entry of model) {
    if (entry.heading) run = null;
    if (!entry.item) continue;
    if (!run || (entry.item.restart !== null && entry.item.level === 1)) {
      run = [];
      runs.push(run);
    }
    run.push(entry);
  }
  return runs;
}

const ABC = "abcdefghijklmnopqrstuvwxyz";
const ROMAN = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv",
  "xvi", "xvii", "xviii", "xix", "xx"];
const small = (n) => (n <= 20 ? ROMAN[n] : null);

// The number each item has to show; null where the test's table of roman numbers ends.
function expected(model) {
  const labels = new Map();
  for (const run of runsOf(model)) {
    // The form most items have; of two with the same count that of the first item.
    const forms = [];
    for (const { item } of run) {
      if (!item.scheme) continue;
      const same = forms.find((f) => f.scheme === item.scheme && f.alpha === item.alpha);
      if (same) same.count += 1;
      else forms.push({ scheme: item.scheme, alpha: item.alpha, count: 1 });
    }
    const most = Math.max(...forms.map((f) => f.count));
    const { scheme, alpha } = forms.find((f) => f.count === most) ?? { scheme: "1.1.1.", alpha: false };
    const count = Array(9).fill(null);
    for (const entry of run) {
      const { level, restart } = entry.item;
      Object.assign(entry.item, { scheme, alpha });
      if (restart !== null) count[level - 1] = restart;
      else count[level - 1] = count[level - 1] === null ? 1 : count[level - 1] + 1;
      count.fill(null, level);
      // A missing parent is shown as 1 and does not count.
      const path = count.slice(0, level).map((one) => one ?? 1).join(".");
      const n = count[level - 1];
      let label = scheme === "1.1.1." ? `${path}.` : scheme === "1.1.1" || level > 1 ? path : `Article ${path}`;
      if (alpha && level >= 3) {
        const form = ["a", "i", "A", "I", "a", "i", "A"][level - 3];
        const text = form.toLowerCase() === "a"
          ? (n === 0 ? "0" : ABC[(n - 1) % 26].repeat(Math.ceil(n / 26)))
          : (n === 0 ? "0" : small(n));
        label = text === null ? null : `(${form === form.toLowerCase() ? text : text.toUpperCase()})`;
      }
      labels.set(entry, label);
    }
  }
  return labels;
}

function levelBefore(model, at) {
  for (const run of runsOf(model)) {
    const i = run.indexOf(model[at]);
    if (i >= 0) return i > 0 ? run[i - 1].item.level : 1;
  }
  return 1;
}

test("random operations: numbers as counted apart, no text lost or moved", () => {
  const totals = { operations: 0, items: 0 };
  for (let seed = 1; seed <= 150; seed += 1) {
    const rng = generator(seed);
    const body = bodyOf("");
    const doc = body.ownerDocument;
    const model = [];
    let serial = 0;
    const word = () => `w${(serial += 1)};`;

    const insert = (at, heading) => {
      const element = doc.createElement(heading ? "h2" : rng.pick(["p", "p", "div"]));
      const text = word();
      if (rng.chance(0.3)) element.innerHTML = `<b style="font-size: 12pt">${text}</b>`;
      else element.textContent = text;
      body.insertBefore(element, body.children[at] ?? null);
      model.splice(at, 0, { words: [text], heading, item: null });
    };
    for (let i = 0; i < rng.int(2, 8); i += 1) insert(model.length, false);

    const log = [];
    for (let step = 0; step < 30; step += 1) {
      const at = rng.int(0, model.length - 1);
      const element = body.children[at];
      const entry = model[at];
      const what = rng.pick(["apply", "apply", "apply", "insert", "heading", "delete", "move", "promote",
        "demote", "remove", "restart", "scheme", "join", "type"]);
      log.push(`${what}@${at}`);
      totals.operations += 1;
      if (what === "apply" && !entry.heading) {
        const level = rng.chance(0.6) ? rng.int(1, rng.pick([2, 3, 4, 9])) : undefined;
        assert.equal(L.apply([element], { level }).ok, true);
        if (entry.item) entry.item.level = level ?? entry.item.level;
        else {
          entry.item = { level: level ?? 1, restart: null, scheme: null, alpha: false };
          if (level === undefined) entry.item.level = levelBefore(model, at);
        }
      } else if (what === "insert" || what === "heading") {
        insert(rng.int(0, model.length), what === "heading");
      } else if (what === "delete" && model.length > 2) {
        element.remove();
        model.splice(at, 1);
      } else if (what === "move") {
        element.remove();
        const [moved] = model.splice(at, 1);
        const to = rng.int(0, model.length);
        body.insertBefore(element, body.children[to] ?? null);
        model.splice(to, 0, moved);
      } else if ((what === "promote" || what === "demote") && entry.item) {
        const by = what === "promote" ? -1 : 1;
        const level = Math.min(9, Math.max(1, entry.item.level + by));
        assert.equal(L[what]([element]).ok, level !== entry.item.level, log.join(" "));
        entry.item.level = level;
      } else if (what === "remove" && entry.item) {
        assert.equal(L.remove([element]).ok, true);
        entry.item = null;
      } else if (what === "restart" && entry.item) {
        const n = rng.chance(0.3) ? null : rng.int(1, 5);
        assert.equal(L.restart(element, n).ok, true);
        entry.item.restart = n;
      } else if (what === "scheme" && entry.item) {
        const scheme = rng.pick(["1.1.1.", "1.1.1", "article"]);
        const alpha = rng.chance(0.5);
        const run = runsOf(model).find((r) => r.includes(entry));
        assert.equal(L.apply([element], { scheme, alpha }).ok, true);
        for (const one of run) Object.assign(one.item, { scheme, alpha });
      } else if (what === "join" && at + 1 < model.length && !entry.heading && !model[at + 1].heading) {
        // As Delete at the end of a paragraph: the next one comes in, with its number span.
        element.append(...body.children[at + 1].childNodes);
        body.children[at + 1].remove();
        const [next] = model.splice(at + 1, 1);
        entry.words.push(...next.words);
        entry.item ??= next.item;
      } else if (what === "type" && entry.item) {
        const text = word();
        element.querySelector("span[data-cs-num]").append(text);
        entry.words.unshift(text);
      }

      L.renumber(body);
      const where = `seed ${seed}: ${log.join(" ")}\n${body.innerHTML}`;
      const labels = expected(model);
      assert.equal(body.children.length, model.length, where);
      model.forEach((one, i) => {
        const block = body.children[i];
        const spans = block.querySelectorAll("span[data-cs-num]");
        assert.equal(spans.length, one.item ? 1 : 0, where);
        let text = block.textContent;
        if (one.item) {
          const label = labels.get(one);
          const written = spans[0].textContent.replace(/[\u00a0 ]+$/, "");
          if (label !== null) assert.equal(written, label, where);
          text = text.replace(spans[0].textContent, "");
          totals.items += 1;
        }
        assert.deepEqual(text.match(/w\d+;/g), one.words, where);
        assert.equal(text.replace(/w\d+;/g, ""), "", where);
      });
      if (step % 10 === 9) assert.deepEqual(lint(body), [], where);
    }
  }
  assert.ok(totals.operations === 4500 && totals.items > 5000, JSON.stringify(totals));
});
