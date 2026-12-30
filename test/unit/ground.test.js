/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Text on fills in a dark editor: what is a pale fill, the style sheet for them, and the colour the
// panel reads. That it shows and that the message stays as it is: test/e2e/text.js.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import "../../src/compose/ground.js";

const { channels, kindOf, layers, dim, sheet, plain } = globalThis.CS.ground;
const PAGE = [42, 42, 46];

test("computed colours are read in the forms the program writes", () => {
  assert.deepEqual(channels("rgb(221, 235, 247)"), [221, 235, 247, 1]);
  assert.deepEqual(channels("rgba(0, 0, 0, 0)"), [0, 0, 0, 0]);
  assert.deepEqual(channels("color(srgb 0.00392157 0.00392157 0.00392157)"), [1, 1, 1, 1]);
  assert.deepEqual(channels("color(srgb 1 0 0 / 0.5)"), [255, 0, 0, 0.5]);
  for (const other of ["", "transparent", "color(display-p3 1 0 0)", null]) assert.equal(channels(other), null, String(other));
});

test("a fill is pale when black reads better on it than the text of the editor", () => {
  for (const pale of [[221, 235, 247, 1], [255, 242, 204, 1], [255, 255, 0, 1], [226, 239, 218, 1], [255, 255, 255, 1]]) {
    assert.equal(kindOf(pale, PAGE), "pale", String(pale));
  }
  for (const dark of [[31, 56, 100, 1], [0, 0, 0, 1], [192, 0, 0, 1], [255, 255, 255, 0.1]]) assert.equal(kindOf(dark, PAGE), "dark", String(dark));
  assert.equal(kindOf([255, 255, 255, 0], PAGE), null);
  assert.equal(kindOf(null, PAGE), null);
});

test("a half-clear fill is judged with what lies under it, a gradient by its worst place", () => {
  assert.equal(kindOf([255, 255, 0, 0.3], PAGE), "dark");
  assert.equal(kindOf([255, 255, 0, 0.3], [255, 255, 255]), "pale");
  const gradient = (stops) => layers("rgba(0, 0, 0, 0)", `linear-gradient(${stops})`);
  assert.equal(kindOf(gradient("rgb(255, 255, 0), rgb(255, 242, 204) 80%"), PAGE), "pale");
  assert.equal(kindOf(gradient("to right, rgb(0, 0, 80), rgb(31, 56, 100)"), PAGE), "dark");
  assert.deepEqual(layers("rgb(255, 255, 255)", "linear-gradient(rgba(0, 0, 0, 0), rgb(0, 0, 0))"), [[255, 255, 255, 1], [0, 0, 0, 1]]);
  assert.deepEqual(layers("rgb(1, 2, 3)", 'url("x.png")'), [[1, 2, 3, 1]]);
  assert.deepEqual(layers("rgba(0, 0, 0, 0)", "none"), []);
});

test("text is too dark for the page only when white paper would serve it better", () => {
  for (const c of [[192, 0, 0, 1], [0, 0, 0, 1], [0, 0, 255, 1], [112, 48, 160, 1]]) assert.equal(dim(c, PAGE), true, String(c));
  for (const c of [[255, 255, 255, 1], [0, 176, 80, 1], [255, 192, 0, 1], null]) assert.equal(dim(c, PAGE), false, String(c));
  assert.equal(dim([192, 0, 0, 1], [255, 255, 204]), false);
});

test("the style sheet names each fill by its attributes, for a dark editor only", () => {
  const css = sheet([{ kind: "pale", style: "background: url(\"a\\b\");\ncolor: red", bgcolor: null }, { kind: "dark", style: null, bgcolor: "#1F3864" }]);
  assert.match(css, /^@media \(prefers-color-scheme: dark\) \{/);
  assert.ok(css.includes(String.raw`:where([style="background: url(\"a\\b\");\a color: red"]:not([bgcolor]))`), css);
  assert.ok(css.includes(':where(:not([style])[bgcolor="#1F3864"])'), css);
  assert.equal(css.split("{").length, css.split("}").length);
  // only links are told with force which of their two colours to take
  assert.equal(css.match(/!important/g).length, 1);
  assert.match(css, /a \{ color-scheme: var\(--editbird-ground, light dark\) !important; \}/);
});

test("the selectors find the fills they were made from and no others", () => {
  const { document } = new JSDOM('<p style="background: #ff0">a</p><p style="background: #FF0">b</p><p bgcolor="#ffff00">c</p>'
    + '<p style="background: #ff0" bgcolor="#ffff00">d</p><p style="background: &quot;\\&quot;">e</p>').window;
  const pick = (el) => {
    const css = sheet([{ kind: "pale", style: el.getAttribute("style"), bgcolor: el.getAttribute("bgcolor") }]);
    const selector = css.match(/^:where\((.*)\) \{ color/m)[1];
    return [...document.querySelectorAll(selector)].map((e) => e.textContent).join("");
  };
  for (const el of document.querySelectorAll("p")) assert.equal(pick(el), el.textContent);
});

test("a fill that says 'color: inherit' is served with force, and a pale page by itself", () => {
  const css = sheet([{ kind: "pale", style: "background: #ff0; color: inherit", bgcolor: null, inherits: true }, { kind: "pale", style: null, bgcolor: "#ffffcc", body: true }]);
  assert.match(css, /color: inherit"\]:not\(\[bgcolor\]\)\) \{ color: rgb\(from currentcolor [^;]* !important;/);
  assert.match(css, /^body:not\(\[text\]\):where\(:not\(\[style\]\)\[bgcolor="#ffffcc"\]\) \{ color: rgb\(1, 1, 1\) !important; --editbird-ground: light; \}/m);
  assert.equal(sheet([{ kind: "dark", style: null, bgcolor: "#000000", body: true }]).includes("body"), false);
});

test("the panel reads the colour as it is without the style sheet", () => {
  const page = "rgb(249, 249, 250)";
  assert.equal(plain("color(srgb 0.00392157 0.00392157 0.00392157)", page), page);
  assert.equal(plain("rgb(1, 1, 1)", page), page);
  assert.equal(plain("color(srgb 0.752941 0 0)", page), "rgb(192, 0, 0)");
  assert.equal(plain("rgb(192, 0, 0)", page), "rgb(192, 0, 0)");
  assert.equal(plain("rgba(0, 0, 0, 0.5)", page), "rgba(0, 0, 0, 0.5)");
  // on a pale page: the light text of a dark cell has no colour of its own
  assert.equal(plain("color(srgb 0.976471 0.976471 0.980392)", "rgb(1, 1, 1)"), "rgb(1, 1, 1)");
  assert.equal(plain("rgb(192, 0, 0)", "rgb(1, 1, 1)"), "rgb(192, 0, 0)");
});

// A compose window in miniature: what is sent to the background page, and when.
async function watch(html, { dark = true, answer = async () => true, body = 'style="color: rgb(249, 249, 250); background-color: rgb(42, 42, 46)"' } = {}) {
  const { window } = new JSDOM(`<body ${body}>${html}</body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  const sent = [];
  window.matchMedia = () => ({ matches: dark, addEventListener() {} });
  window.browser = { runtime: { sendMessage: (m) => { sent.push(m); return answer(sent.length); } } };
  window.console.error = () => {};
  const code = readFileSync(new URL("../../src/compose/ground.js", import.meta.url), "utf8");
  const before = window.document.documentElement.outerHTML;
  window.eval(code);
  window.eval(code);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
  await settle();
  assert.equal(window.document.documentElement.outerHTML, before);
  return { sent, settle, document: window.document };
}

test("a window has one sheet: a new fill is sent with those that are there, and with the sheet that goes", async () => {
  const { sent, settle, document } = await watch('<p style="background-color: #ffff00">a</p><p style="background-color: #ffff00">b</p>');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].cs, "ground");
  document.body.append(document.createElement("p"));
  await settle();
  assert.equal(sent.length, 1);
  document.body.lastChild.setAttribute("style", "background-color: #ddebf7");
  await settle();
  assert.equal(sent.length, 2);
  assert.ok(sent[1].css.includes("#ddebf7") && sent[1].css.includes("#ffff00"));
  assert.equal(sent[0].old, null);
  assert.equal(sent[1].old, sent[0].css);
  // a fill that left the message leaves the sheet with the next one
  document.querySelector("p").remove();
  document.querySelector("p").remove();
  await settle();
  assert.equal(sent.length, 2);
  document.body.lastChild.setAttribute("style", "background-color: #e2efda");
  await settle();
  assert.equal(sent.length, 3);
  assert.ok(sent[2].css.includes("#e2efda") && !/#ffff00|#ddebf7/.test(sent[2].css));
});

test("a change looks at what changed, not at the whole message", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => `<p style="background-color: ${i % 2 ? "#ffff00" : "#ddebf7"}">${i}</p>`).join("");
  const { sent, settle, document } = await watch(`<div id="k">${rows}</div>`), { prototype } = document.defaultView.Element, read = prototype.getAttribute;
  let asked = 0; // attributes that are read
  prototype.getAttribute = function (name) { asked++; return read.call(this, name); };
  const after = async (change) => {
    asked = 0;
    change();
    await settle();
    return asked;
  };
  const p = document.querySelectorAll("p")[7];
  assert.ok(await after(() => p.append(document.createElement("br"))) < 20, String(asked));
  assert.ok(await after(() => p.setAttribute("style", "background-color: #ddebf7")) < 20, String(asked));
  assert.equal(sent.length, 1);
  // a new fill among them is found, also inside of what is added
  await after(() => {
    const div = document.createElement("div");
    div.innerHTML = '<p>x <span style="background-color: #e2efda">y</span></p>';
    p.after(div);
  });
  assert.equal(sent.length, 2);
  assert.ok(sent[1].css.includes("#e2efda") && sent[1].css.includes("#ffff00") && sent[1].css.includes("#ddebf7"));
  // and in more elements than are looked at one by one
  await after(() => {
    const div = document.createElement("div");
    div.innerHTML = `${"<p>x</p>".repeat(200)}<p style="background-color: #fff2cc">z</p>`;
    p.after(div);
  });
  assert.equal(sent.length, 3);
  assert.ok(sent[2].css.includes("#fff2cc"));
});

test("a change that lets a rule of a style sheet reach other elements looks at them too", async () => {
  const fill = (css) => /background-color|bgcolor|:where\(\.c|:where\(p/.test(css);
  for (const [head, change] of [
    // a style sheet that is added
    ["", (d) => { const s = d.createElement("style"); s.textContent = ".c { background-color: #ffff00 }"; d.body.append(s); }],
    // a class counts with the next change
    ["<style>.c.d { background-color: #ffff00 }</style>", (d) => { d.querySelector(".c").classList.add("d"); d.body.append(d.createElement("br")); }],
    // the element beside the one that is new
    ["<style>hr + p.c { background-color: #ffff00 }</style>", (d) => d.querySelector(".c").before(d.createElement("hr"))],
  ]) {
    const { sent, settle, document } = await watch(`${head}<p>a</p><p class="c">b</p>`);
    assert.equal(sent.filter(({ css }) => fill(css)).length, 0, head);
    change(document);
    await settle();
    assert.equal(sent.filter(({ css }) => fill(css)).length, 1, head);
  }
});

test("many changes at once make one sheet, and one is asked for at a time", async () => {
  let answered;
  const { sent, settle, document } = await watch('<p style="background-color: #ffff00">a</p>', { answer: (n) => (n === 2 ? new Promise((done) => { answered = done; }) : Promise.resolve(true)) });
  const p = document.querySelector("p");
  for (let i = 0; i < 50; i++) p.setAttribute("style", `background-color: #ffff00; width: ${i}px`);
  await settle();
  assert.equal(sent.length, 2);
  p.setAttribute("style", "background-color: #ffff00; width: 60px");
  await settle();
  assert.equal(sent.length, 2);
  answered(true);
  await settle();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].old, sent[1].css);
  assert.ok(sent[2].css.includes("width: 60px") && !sent[2].css.includes("width: 49px"));
});

test("the page itself is served when it states a fill and no colour for its text", async () => {
  assert.match((await watch("<p>a</p>", { body: 'bgcolor="#ffffcc" style="background-color: #ffffcc"' })).sent[0].css, /^body:not\(\[text\]\):where/m);
  // with a colour of its own for the text only the links are served: nothing is said of the text
  const { css } = (await watch("<p>a</p>", { body: 'bgcolor="#ffffcc" text="#000080" style="background-color: #ffffcc"' })).sent[0];
  assert.match(css, /^body:where\([^{]*\) \{ --editbird-ground: light; \}$/m);
  assert.doesNotMatch(css, / color: /);
});

test("a half-clear fill is named with the fills it lies on, and the more there are the later it comes", async () => {
  const half = '<span style="background-color: rgba(255, 255, 0, 0.3)">x</span>';
  const { css } = (await watch(`<p>${half}</p><div style="background-color: #1f3864"><div style="background-color: #ffffff">${half}</div></div>`)).sent[0];
  const at = (kind) => css.split("\n").findIndex((line) => kind.test(line));
  const alone = at(/^:where\(\[style="background-color: rgba\(255/), on = at(/^:where\([^ ]* #1f3864"\][^ ]* :where\([^ ]* #ffffff"\][^ ]* :where\(\[style="background-color: rgba\(255/);
  assert.ok(alone > 0 && on > alone, css);
  assert.match(css.split("\n")[on], /--editbird-ground: light;/);
});

test("fills of a style sheet in the message, those of a quote only in quotes", async () => {
  const css = async (html) => (await watch(html)).sent[0]?.css ?? "";
  const found = await css('<style>.y { background: #ffff00 } .none { color: red } .y:hover { background-color: #ffffff }</style><p class="y">a</p><p>b</p>');
  assert.ok(found.includes(':where([class="y"]'.replace(":where(", "")) && found.includes(":where(.y) { color: "), found);
  assert.doesNotMatch(found, /hover/);
  assert.equal(await css("<style>.y { background: #ffff00 }</style><p>b</p>"), "");
});

test("a dark text colour keeps its colour and gets an edge, but not on a fill", async () => {
  const { css } = (await watch('<p><span style="color: #c00000">a <span style="background-color: #ffff00">b</span></span> <span style="color: #ffc000">c</span></p>')).sent[0];
  assert.match(css, /:where\(\[style="color: #c00000"\]:not\(\[bgcolor\]\):not\(\[color\]\)\) \{ text-shadow: var\(--editbird-edge, 0 0 1px/);
  assert.match(css, /#ffff00"\][^{]*\{ color: [^\n]*text-shadow: none; --editbird-edge: none;/);
  assert.match(css, /^:where\(table\),\n:where\(\[style="color: #ffc000"\][^{]*\{ text-shadow: none; \}/m);
  assert.equal((await watch('<p style="color: #ffc000">c</p>')).sent.length, 0);
});

test("the page turns dark while the window is open: what was learned on a light one is looked at again", async () => {
  const { sent, settle, document } = await watch('<p style="color: #c00000">a</p>', { body: 'style="color: rgb(0, 0, 0); background-color: rgb(255, 255, 255)"' });
  const edge = () => sent.filter((m) => m.css.includes("--editbird-edge,")).length;
  assert.equal(edge(), 0);
  document.body.setAttribute("style", "color: rgb(249, 249, 250); background-color: rgb(42, 42, 46)");
  await settle();
  assert.equal(edge(), 1);
});

test("nothing is sent in a light editor, and a refused sheet is sent again", async () => {
  assert.equal((await watch('<p style="background-color: #ffff00">a</p>', { dark: false })).sent.length, 0);
  const { sent, settle, document } = await watch('<p style="background-color: #ffff00">a</p>', { answer: async (n) => { if (n === 1) throw new Error("not now"); } });
  document.body.append(document.createElement("p"));
  await settle();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].css, sent[0].css);
});
