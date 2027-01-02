/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Import and export of the Quick Parts window against random and hostile files: nothing throws,
// and what comes into the library is valid, follows the output rules and carries nothing active.
// The random numbers are seeded, so a failure repeats.

import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

import "../fixtures/library-window/engine.js";
import * as model from "../../src/ui/library/model.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const FILES = 10000;
const LIBRARIES = 200;

function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { next, below, pick: (list) => list[below(list.length)], chance: (p) => next() < p };
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const WORDS = ["Dear", "Καλημέρα", "offer", "Ά", "ς", "12 €", "{{ref}}", "{{to.firstName}}", "\\{{x}}", "a  b", "&amp;", "&lt;b&gt;",
  "\u00a0", "\ud800", "\u0000", "\u202e", "\ufeff", "\ue000", "\""];
const SAFE = [
  (w) => `<p>${w}</p>`, (w) => `<p style="color: #ff0000">${w}</p>`, (w) => `<p><b>${w}</b> <i>${w}</i></p>`,
  (w) => `<ul><li>${w}</li><li>${w}</li></ul>`, (w) => `<table><tr><td>${w}</td><td style="border: 1px solid #000000">${w}</td></tr></table>`,
  (w) => `<div style="font-family: Arial; font-size: 14pt">${w}</div>`, (w) => `<p><a href="https://example.com/?q=${w}">${w}</a></p>`,
  (w) => `<blockquote>${w}</blockquote>`, (w) => `<h2>${w}</h2>`, (w) => `<pre>${w}\n  ${w}</pre>`,
  (w) => `<p><font face="Arial" size="4">${w}</font></p>`,
];
const HOSTILE = [
  "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<svg onload=alert(1)><script>x</script></svg>",
  "<iframe srcdoc=\"<script>x</script>\"></iframe>", "<a href=\"javascript:alert(1)\">j</a>", "<a href=\"&#106;ava\tscript:x\">j</a>",
  "<a href=\"data:text/html,<script>x</script>\">d</a>", "<a href=\"vbscript:x\">v</a>", "<form action=\"https://example.com\"><input></form>",
  "<object data=\"x\"></object><embed src=\"x\">", "<meta http-equiv=\"refresh\" content=\"0;url=https://example.com\">",
  "<link rel=stylesheet href=https://example.com/x.css>", "<style>@import url(https://example.com/x.css); p{}</style>",
  "<p style=\"background: url(javascript:alert(1))\">u</p>", "<p style=\"width: expression(alert(1)); behavior: url(x.htc)\">e</p>",
  "<p style=\"position: fixed; -moz-binding: url(x); background-image: url(https://example.com/t.gif)\">p</p>",
  "<base href=\"https://example.com/\">", "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>", "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">",
  "<template><img src=x onerror=alert(1)></template>", "<!--[if mso]><script>x</script><![endif]-->",
  "<table background=\"https://example.com/b.png\"><tr><td colspan=\"100000\" rowspan=\"-3\">c</td></tr></table>",
  "<img src=\"https://example.com/a.png\">", "<img src=\"https://example.com/a.png\" width=\"10\" height=\"10\" srcset=\"x 2x\">",
  "<img src=\"cid:unknown\">", "<img src=\"file:///etc/passwd\" width=\"1\" height=\"1\">", "<img src=\"data:image/svg+xml,<svg onload=alert(1)>\">",
  "<video autoplay><source src=x onerror=alert(1)></video>", "<audio src=x onplay=alert(1)></audio>", "<body onload=alert(1)>",
  "<div contenteditable onfocus=alert(1) autofocus tabindex=0>f</div>", "<p id=\"list\" name=\"cookie\" class=\"MsoNormal\">c</p>",
  "<a href=\"https://example.com\" ping=\"https://example.com/p\" target=\"_top\">l</a>", "<p title=\"{{ref}}\">{{<b>ref</b>}}</p>",
  "<button formaction=\"javascript:x\">b</button>", "<isindex action=x>", "<p></p></p></div></table>", "<p unclosed", "<<<>>>",
];

function content(r, hostile) {
  const parts = [];
  for (let i = r.below(4); i >= 0; i--) parts.push(hostile && r.chance(0.6) ? r.pick(HOSTILE) : r.pick(SAFE)(r.pick(WORDS)));
  let html = parts.join("");
  if (r.chance(0.1)) html = `<div>${html}</div>`;
  if (hostile && r.chance(0.03)) html = "<div>".repeat(200 + r.below(500)) + html;
  if (hostile && r.chance(0.1)) html = html.slice(0, r.below(html.length + 1));
  return html;
}

const JUNK = [null, true, 0, -1, 1e308, "", " ", "x", "__proto__", "constructor", "a b", "x".repeat(101), "../..", [], {}, [1], { a: 1 }, "Ctrl+B",
  "Ctrl+Shift+1", "data:text/html,x", "<script>", "\u0000", "2026-01-01"];
const value = (r, good) => (r.chance(0.07) ? r.pick(JUNK) : good);

function fileBlock(r, i) {
  const pictures = r.chance(0.12)
    ? Array.from({ length: r.chance(0.05) ? 25 : 1 + r.below(2) }, (_, n) => ({
      cid: value(r, `csb-${n + 1}`), data: value(r, r.pick([PNG, PNG, "data:image/svg+xml,<svg/>", "https://example.com/x.png", "data:image/png;base64,@@"])),
    }))
    : [];
  const block = {
    id: value(r, r.chance(0.3) ? r.pick(["a", "b", "c"]) : `f${i}`),
    name: value(r, r.pick(["Greeting", "Καλημέρα", "x", `n${i}`, "<img src=x onerror=alert(1)>"])),
    shortName: value(r, r.chance(0.5) ? r.pick(["hi", "HI", "sig", `s${i}`]) : ""),
    key: value(r, r.chance(0.2) ? r.pick(["Ctrl+Shift+1", "ctrl+shift+1", "Ctrl+B", "Alt+Shift+G"]) : ""),
    category: value(r, r.pick(["", "Letters", "<b>"])),
    html: value(r, content(r, r.chance(0.7)) + pictures.map((p) => `<img src="cid:${p.cid}" width="5" height="5">`).join("")),
    text: value(r, r.pick(WORDS)),
    pictures: value(r, pictures),
    created: value(r, r.below(10)),
    changed: value(r, r.below(10)),
  };
  if (r.chance(0.05)) delete block[r.pick(Object.keys(block))];
  if (r.chance(0.05)) block[r.pick(["__proto__x", "onload", "extra"])] = r.pick(JUNK);
  return r.chance(0.03) ? r.pick(JUNK) : block;
}

function damage(r, text) {
  const at = r.below(text.length + 1);
  return r.pick([
    () => text.slice(0, at),
    () => text.slice(at),
    () => text.slice(0, at) + r.pick(["\u0000", "}", "{", "\"", ",", "\\", "[[[[", "\ufeff", "\ud800", "NaN"]) + text.slice(at),
    () => text.slice(0, at) + text.slice(at + 1 + r.below(20)),
    () => `\ufeff${text}`,
    () => text.replace("\"blocks\":[", "\"__proto__\":{\"polluted\":true},\"blocks\":[{\"__proto__\":{\"polluted\":true}},"),
    () => text + text,
  ])();
}

function makeFile(r, i) {
  const kind = r.next();
  if (kind < 0.04) return Array.from({ length: r.below(200) }, () => String.fromCharCode(r.below(r.chance(0.5) ? 128 : 65536))).join("");
  if (kind < 0.07) return r.pick(["", "null", "0", "\"\"", "[]", "{}", "[".repeat(50000), "{\"a\":".repeat(5000), "<html></html>", "PK\u0003\u0004"]);
  const file = {
    format: r.chance(0.04) ? r.pick(JUNK) : "editbird-blocks",
    version: r.chance(0.04) ? r.pick([2, "1", 0, null]) : 1,
    blocks: r.chance(0.03) ? r.pick(JUNK) : Array.from({ length: r.chance(0.6) ? 1 : r.below(4) }, (_, n) => fileBlock(r, `${i}-${n}`)),
  };
  const text = JSON.stringify(file);
  return r.chance(0.12) ? damage(r, text) : text;
}

// Active content of a stored block, looked for apart from the engine that cleaned it.
function unsafe(block) {
  const doc = new window.DOMParser().parseFromString(`<body>${block.html}`, "text/html");
  const found = [];
  const banned = "script, iframe, frame, object, embed, form, input, button, textarea, select, meta, link, base, style, svg, math, video, audio, template, noscript";
  for (const element of doc.querySelectorAll("*")) {
    if (element.matches(banned)) found.push(element.localName);
    for (const { name, value: v } of element.attributes) {
      if (/^on/i.test(name) || ["srcdoc", "formaction", "action", "ping"].includes(name)) found.push(name);
      // eslint-disable-next-line no-control-regex
      if (["href", "src", "background", "poster"].includes(name) && /^(javascript|vbscript|file|data:text)/i.test(v.replace(/[\u0000-\u0020]/g, ""))) {
        found.push(`${name}=${v}`);
      }
      if (name === "style" && /expression\(|javascript:|-moz-binding|behavior\s*:|@import/i.test(v)) found.push(v);
    }
  }
  for (const { data } of block.pictures) if (!/^data:image\/(png|jpeg|gif|bmp|webp);base64,/.test(data)) found.push(data.slice(0, 40));
  return found;
}

const linted = new Set();
function checkStore(store, seen, what) {
  const checked = CS.blocks.validateStore(store);
  assert.deepEqual([checked.skipped, checked.omitted], [[], 0], what);
  assert.deepEqual(checked.store, store, what);
  for (const block of store.blocks) {
    if (seen.has(block)) continue;
    seen.add(block);
    assert.equal(CS.blocks.validate(block).ok, true, what);
    if (linted.has(block.html)) continue;
    linted.add(block.html);
    const wrong = CS.out.lintHtml(block.html, { window, skipFenced: false }).filter((f) => f.severity === "error");
    assert.deepEqual(wrong, [], `${what}: ${block.html}`);
    assert.deepEqual(unsafe(block), [], `${what}: ${block.html}`);
  }
}

test(`${FILES} random and hostile files: no exception, only sound blocks come in`, async () => {
  const r = random(20260);
  const seen = new WeakSet();
  const count = { refusedFiles: 0, usedFiles: 0, added: 0, replaced: 0, refused: 0 };
  let store = CS.blocks.emptyStore();
  for (let i = 0; i < FILES; i++) {
    if (i % 50 === 0) await new Promise(setImmediate); // the documents that are done can go
    const text = makeFile(r, i);
    const what = `file ${i}`;
    let read;
    assert.doesNotThrow(() => { read = model.readImport(text, store, window); }, what);
    if (!read.ok) {
      count.refusedFiles++;
      assert.match(model.fileRefusal(read.error), /^libraryWinFile/, what);
      continue;
    }
    count.usedFiles++;
    let answer;
    assert.doesNotThrow(() => {
      answer = model.applyImport(store, read.items, () => r.pick(["replace", "copy", "skip"]));
    }, what);
    for (const item of read.items.filter((x) => x.status === "refused")) assert.match(model.refusal(item), /^libraryWin/, what);
    count.added += answer.added;
    count.replaced += answer.replaced;
    count.refused += read.items.filter((x) => x.status === "refused").length + answer.refused.length;
    if (answer.added || answer.replaced) checkStore(answer.store, seen, what);
    store = answer.store.blocks.length > 12 ? CS.blocks.emptyStore() : answer.store;
  }
  assert.equal({}.polluted, undefined);
  console.log(`import proof: ${FILES} files, ${count.usedFiles} used, ${count.refusedFiles} refused whole; entries added ${count.added}, `
    + `replaced ${count.replaced}, refused ${count.refused}; ${linted.size} different contents linted`);
  assert.ok(count.added > FILES / 10 && count.replaced > 100 && count.refusedFiles > FILES / 20);
});

function randomLibrary(r, number) {
  let store = CS.blocks.emptyStore();
  const size = r.below(7);
  for (let i = 0; i < size; i++) {
    const withPicture = r.chance(0.2);
    const html = content(r, r.chance(0.2)) + (withPicture ? "<p><img src=\"cid:one\" width=\"5\" height=\"5\"></p>" : "");
    const made = model.storeForm({ html }, { window, pictures: { "cid:one": PNG } });
    if (!made.ok) continue;
    const answer = model.addBlock(store, {
      name: r.pick(["Greeting", "Καλημέρα σας", "a \"b\"", "<i>", "x".repeat(100)]) + (r.chance(0.5) ? "" : ` ${i}`).slice(0, 0),
      shortName: r.chance(0.5) ? `s${number}-${i}` : "",
      category: r.pick(["", "", "Letters", "Γράμματα"]),
      key: r.chance(0.15) ? `Ctrl+Shift+${i + 1}` : "",
    }, made, { id: `l${number}-${i}`, now: 1 + r.below(1e9) });
    assert.equal(answer.ok, true, JSON.stringify(answer.errors));
    store = answer.store;
  }
  return store;
}

test(`${LIBRARIES} random libraries: export, then import into an empty one, gives the same library`, async () => {
  const r = random(7);
  let blocks = 0;
  for (let i = 0; i < LIBRARIES; i++) {
    if (i % 50 === 0) await new Promise(setImmediate); // the documents that are done can go
    const store = randomLibrary(r, i);
    blocks += store.blocks.length;
    const text = model.exportFile(store);
    if (!store.blocks.length) {
      assert.deepEqual(model.readImport(text, CS.blocks.emptyStore(), window).items, []);
      continue;
    }
    const read = model.readImport(text, CS.blocks.emptyStore(), window);
    assert.equal(read.ok, true, `library ${i}: ${read.error}`);
    const answer = model.applyImport(CS.blocks.emptyStore(), read.items, () => "skip");
    assert.deepEqual(answer.refused, [], `library ${i}`);
    assert.deepEqual(answer.store, store, `library ${i}`);
  }
  console.log(`round trip: ${LIBRARIES} libraries, ${blocks} blocks`);
  assert.ok(blocks > 400);
});
