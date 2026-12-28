/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose side of the picture window checks every part of picture-apply itself, and only the
// window of its own compose tab is answered. The editor is not here: what passes the checks ends at
// the door.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const SRC = new URL("../../src/", import.meta.url);
const PNG = "data:image/png;base64,iVBORw0KGgo=";

function compose(body, tab = 7) {
  const { window } = new JSDOM(`<body>${body}</body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  const listeners = [];
  window.document.execCommand = () => false;
  window.browser = {
    runtime: {
      onMessage: { addListener: (fn) => listeners.push(fn) },
      sendMessage: async (message) => (message.cs === "own-tab" ? tab : undefined),
    },
  };
  for (const name of ["vendor/purify.min.js", "engine/css-text.js", "engine/sanitize.js", "engine/output-rules.js",
    "engine/island.js", "engine/list.js", "engine/char.js", "engine/para.js", "engine/table-model.js", "engine/table.js", "engine/picture.js", "compose/selection.js", "compose/replace.js",
    "compose/commands.js", "compose/state.js", "compose/picture.js", "compose/own-window.js", "compose/picture-window.js"]) {
    window.eval(readFileSync(new URL(name, SRC), "utf8"));
  }
  window.CS.commands.setPlainText(false);
  return { window, CS: window.CS, listeners };
}

const BASE = { cs: "picture-apply", attrs: {}, style: {}, paragraph: "keep", link: null, caption: null };

async function picture(body = `<p><img src="${PNG}" width="20" height="10"></p>`) {
  const at = compose(body);
  const img = at.window.document.querySelector("img"), range = at.window.document.createRange();
  range.selectNode(img);
  at.window.getSelection().addRange(range);
  const read = await at.CS.pictureWindow.read({ cs: "picture-read" });
  assert.equal(read.ok, true);
  const apply = (part) => at.CS.pictureWindow.apply(at.window.JSON.parse(JSON.stringify({ ...BASE, token: read.token, ...part })));
  return { ...at, read, apply };
}

test("values the window never writes are refused", async () => {
  const { apply } = await picture();
  const refused = {
    "an unknown field": { extra: 1 },
    "a long alt text": { attrs: { alt: "a".repeat(2001) } },
    "a long link": { link: `https://example.test/${"a".repeat(5000)}` },
    "a link with a user name": { link: "https://user:pass@example.test/" },
    "a long caption": { caption: { text: "c".repeat(501), widthPx: 20, align: "inline", wrap: false, hspace: null, vspace: null } },
    "a caption field too many": { caption: { text: "c", widthPx: 20, align: "inline", wrap: false, hspace: null, vspace: null, more: 1 } },
    "a caption distance out of range": { caption: { text: "c", widthPx: 20, align: "left", wrap: true, hspace: 201, vspace: 6 } },
    "a source that is no written picture": { attrs: { src: "data:image/png,<svg onload=alert(1)>" } },
    "a huge source": { attrs: { src: `data:image/png;base64,${"A".repeat(36 * 1024 * 1024)}` } },
    "a width that is a script": { attrs: { width: "expression(alert(1))" } },
    "a width of many digits": { attrs: { width: "9".repeat(100000) } },
    "a negative height": { attrs: { height: "-5" } },
    "a huge distance": { attrs: { hspace: "99999999999" } },
    "an important style": { style: { width: "1px !important" } },
    "a calculated style": { style: { width: "calc(100% + 5000px)" } },
    "a negative margin": { style: { "margin-left": "-9999px" } },
    "a huge style width": { style: { width: "999999999px" } },
    "a set of srcset": { attrs: { srcset: "https://example.test/b.png 2x" } },
  };
  for (const [name, part] of Object.entries(refused)) assert.equal(apply(part).error, "bad-argument", name);
});

test("what the window writes passes the checks, and so does what the picture had", async () => {
  const had = `<p><a href="cid:x"><img src="${PNG}" width="50%" style="width: 12em; margin: 1px 2px"></a></p>`;
  const { apply } = await picture(had);
  const passes = {
    "what the page writes": {
      attrs: { src: PNG, width: "200", height: "100", align: "left", hspace: "12", vspace: "6", border: null, alt: "a" },
      style: { float: "left", margin: "4.5pt 9pt", border: "0.75pt solid #000000", "border-radius": "8px", "box-shadow": "2pt 2pt 4pt #808080", width: null },
      paragraph: "none", link: "https://example.test/a", force: true,
      caption: { text: "A caption", widthPx: 200, align: "left", wrap: true, hspace: 12, vspace: 6 },
    },
    "the values it was read with": { attrs: { width: "50%" }, style: { width: "12em", margin: "1px 2px" }, link: "cid:x" },
  };
  // past the checks there is no editor: anything but the refusal of a value
  for (const [name, part] of Object.entries(passes)) assert.notEqual(apply(part).error, "bad-argument", name);
});

test("only the picture window of this compose tab is answered", async () => {
  const { listeners, window } = await picture();
  const ask = (url) => listeners[0]({ cs: "picture-read" }, { url });
  const page = "moz-extension://id/ui/picture/picture.html";
  for (const url of [`${page}?tab=8`, page, "moz-extension://id/ui/panel/panel.html?tab=7",
    "moz-extension://id/ui/table/table.html?tab=7", "https://example.test/ui/picture/picture.html?tab=7", undefined]) {
    assert.equal((await ask(url)).error, "gone", String(url));
  }
  const range = window.document.createRange();
  range.selectNode(window.document.querySelector("img"));
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  assert.equal((await ask(`${page}?tab=7`)).ok, true);
  assert.equal(listeners[0]({ cs: "other" }, {}), undefined);
});
