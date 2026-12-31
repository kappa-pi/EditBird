/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The page of the source window: the real HTML file with its scripts, a stand-in mail program and
// compose side. jsdom has no layout, so wrapping and scrolling are not covered here.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import test, { after } from "node:test";
import { JSDOM } from "jsdom";

import { composeSide } from "../fixtures/source-window/compose.js";

const url = (path) => new URL(path, import.meta.url);
const read = (path) => readFileSync(url(path), "utf8");
const en = JSON.parse(read("../../src/_locales/en/messages.json")); // some texts are those of the library window
const PICTURE = `data:image/png;base64,${"iVBORw0KGgo".repeat(20)}`;
const MESSAGE = `<p>own w1.</p>\n<p><img src="${PICTURE}" width="3" height="3"></p>\n`
  + '<div class="moz-cite-prefix">Someone wrote:<br></div>\n<blockquote type="cite"><p>quoted q1.</p></blockquote>';

const dom = new JSDOM(read("../../src/ui/source/source.html"), {
  runScripts: "outside-only", pretendToBeVisual: true, url: "https://example.com/ui/source/source.html?tab=5",
});
const { window } = dom;
const { document } = window;
const errors = [];
window.addEventListener("error", (e) => errors.push(e.message));
// the classic scripts of the page, in its own order
for (const script of document.querySelectorAll("script:not([type])")) {
  window.eval(read(`../../src/ui/source/${script.getAttribute("src")}`));
}

const message = new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${MESSAGE}`, "text/html").body;
const side = composeSide({ CS: window.CS, window, body: message });
const stored = {};
let closed = 0, subject = "Drawing";
const listeners = [];
const messenger = {
  i18n: {
    getMessage: (name, subs = []) => (en[name]?.message ?? "").replace(/\$(\d)/g, (all, n) => subs[n - 1] ?? ""),
    getUILanguage: () => "en-US",
  },
  storage: { local: { get: async () => ({ ...stored }), set: async (values) => Object.assign(stored, values) }, session: { remove: async () => {} } },
  tabs: { sendMessage: async (id, m) => (id === 5 ? side.send(m) : undefined), onRemoved: { addListener: (fn) => listeners.push(fn) } },
  compose: { getComposeDetails: async () => ({ subject }) },
  runtime: { onMessage: { addListener: (fn) => listeners.push(fn) }, getURL: (p) => p },
  windows: { getCurrent: async () => ({ id: 9, left: 1, top: 2, width: 760, height: 560 }) },
};
Object.assign(globalThis, { window, document, messenger, browser: messenger });
window.close = () => { closed += 1; };

const page = await (await import("../../src/ui/source/source.js")).ready;
after(() => page.stop());

const $ = (id) => document.getElementById(id);
const field = $("source");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const key = (element, name, more = {}) => {
  const event = new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more });
  element.dispatchEvent(event);
  return event;
};
const type = (text) => {
  field.value = text;
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
};

test("the page loads the message and nothing fails", () => {
  assert.deepEqual(errors, []);
  assert.equal(document.title, "Drawing - HTML source");
  assert.match(field.value, /^<p>own w1\.<\/p>\n<p><img src="data:image\/png;base64,…\[fold 1, /);
  assert.equal($("parts-after").children.length, 2);
  assert.match($("parts-after").textContent, /Quoted message \(read-only\): quoted q1\./);
  assert.equal($("parts-before").hidden, true);
  assert.match($("counts").textContent, /lines: 2, pictures folded: 1$/);
  assert.equal($("position").textContent, "Line 1, column 1");
  assert.equal($("notice").textContent, "");
  assert.equal(document.activeElement, field);
  assert.equal($("gutter").textContent, "12");
});

test("the window says which message it is about, also after the subject changed", async () => {
  assert.equal($("serves").textContent, "Message: Drawing");
  for (const [now, line, title] of [["", "Message: (no subject)", "HTML source"], ["Drawing", "Message: Drawing", "Drawing - HTML source"]]) {
    subject = now;
    window.dispatchEvent(new window.Event("focus"));
    await wait(20);
    assert.deepEqual([$("serves").textContent, document.title], [line, title]);
  }
});

test("own parts beside the edited one: one that is empty is not listed, another one says how to edit it", async () => {
  const more = new window.DOMParser().parseFromString("<p><br></p><blockquote type='cite'><p>q2</p></blockquote><p>later</p>", "text/html");
  const added = [...more.body.childNodes].map((n) => document.importNode(n, true));
  message.append(...added);
  $("read").click();
  await wait(50);
  const rows = [...$("parts-after").children].map((li) => li.textContent);
  assert.equal(rows.length, 4);
  assert.equal(rows[3], en.sourceWinPartOther.message.replace("$1", "later"));
  for (const node of added) node.remove();
  $("read").click();
  await wait(50);
  assert.equal($("parts-after").children.length, 2);
});

const controls = () => [...document.querySelectorAll("button, input, select, textarea")];
const name = (control) => control.getAttribute("aria-label") || control.closest("label")?.textContent.trim()
  || (control.tagName === "BUTTON" ? control.textContent.trim() : "");

function reachable() {
  for (const control of controls()) {
    assert.ok(name(control), `${control.id} has no name`);
    const row = control.closest("[role=toolbar]");
    if (!row || control.disabled || control.closest("[hidden]")) {
      assert.ok(control.tabIndex >= 0 || row || control.closest("#ask-list, #reports"), control.id);
    } else {
      const stops = [...row.querySelectorAll("button:not(:disabled)")].filter((b) => !b.hidden && b.tabIndex === 0);
      assert.equal(stops.length, 1, `one tab stop in the row of ${control.id}`);
    }
  }
}

test("every control has a name, and Tab reaches every control", () => {
  reachable();
  for (const row of document.querySelectorAll("[role=toolbar]")) assert.ok(row.getAttribute("aria-label"));
  // the arrow keys reach the rest of a row
  const seen = new Set();
  let at = $("smaller");
  at.focus();
  for (let i = 0; i < 6; i += 1) {
    seen.add(document.activeElement.id);
    key(document.activeElement, "ArrowRight");
  }
  assert.deepEqual([...seen], ["smaller", "larger", "open-find", "open-replace", "open-line"]);
});

test("font size and wrapping are stored", () => {
  $("larger").click();
  $("wrap").checked = false;
  $("wrap").dispatchEvent(new window.Event("change"));
  assert.deepEqual(stored.sourceView, { fontSize: 15, wrap: false });
  assert.equal(field.getAttribute("wrap"), "off");
  assert.equal(field.style.fontSize, `${15 / 16}rem`);
  $("wrap").checked = true;
  $("wrap").dispatchEvent(new window.Event("change"));
});

test("Tab and Shift+Tab indent; Escape then Tab leaves the field", async () => {
  const before = field.value;
  field.focus();
  field.setSelectionRange(0, field.value.indexOf("\n") + 3);
  assert.ok(key(field, "Tab").defaultPrevented);
  assert.equal(field.value, before.replace(/^/gm, "  "));
  assert.ok(key(field, "Tab", { shiftKey: true }).defaultPrevented);
  assert.equal(field.value, before);
  key(field, "Escape");
  assert.equal($("ask").hidden, true);
  assert.equal($("hint").textContent, en.sourceWinTabFree.message);
  assert.ok(!key(field, "Tab").defaultPrevented);
  assert.equal(field.value, before);
});

test("find, replace and go to line stay inside the page", async () => {
  field.focus();
  field.setSelectionRange(0, 0);
  assert.ok(key(field, "f", { ctrlKey: true, code: "KeyF" }).defaultPrevented);
  assert.equal($("find-bar").hidden, false);
  assert.equal($("replacement").closest("label").hidden, true);
  assert.equal(document.activeElement, $("query"));
  $("query").value = "P>";
  key($("query"), "Enter");
  assert.deepEqual([field.selectionStart, field.selectionEnd], [1, 3]);
  assert.equal(document.activeElement, $("query"), "Enter finds the next one again");
  key($("query"), "Enter", { shiftKey: true });
  assert.ok(field.selectionStart > 3, "backwards, round the end");
  assert.equal($("found").textContent, en.sourceWinWrapped.message);
  assert.equal(closed, 0);

  // a Greek keyboard gives another letter for the same key
  assert.ok(key($("query"), "η", { ctrlKey: true, code: "KeyH" }).defaultPrevented);
  assert.equal($("replacement").closest("label").hidden, false);
  reachable();
  const before = field.value;
  $("query").value = "w1";
  $("replacement").value = "w2";
  $("replace-all").click();
  assert.equal(field.value, before.replace("w1", "w2"));
  assert.match($("found").textContent, /Replacements made: 1/);
  $("query").value = "w2";
  $("next").click();
  $("replacement").value = "w1";
  $("replace").click();
  assert.equal(field.value, before);
  key($("query"), "Escape");
  assert.equal($("find-bar").hidden, true);
  assert.equal(closed, 0);

  assert.ok(key(field, "g", { ctrlKey: true, code: "KeyG" }).defaultPrevented);
  $("line").value = "2";
  key($("line"), "Enter");
  assert.equal($("line-bar").hidden, true);
  assert.equal(field.selectionStart, field.value.indexOf("\n") + 1);
  assert.equal($("position").textContent, "Line 2, column 1");
  assert.equal(document.querySelector("#gutter .marked").textContent, "2");
  assert.equal($("band").hidden, false);
});

test("reports: a damaged stand-in and what will be removed, each with its place", async () => {
  const before = field.value;
  type(before.replace("[fold 1", "[fold 8").replace("<p>own", '<p onclick="x()">own'));
  await wait(1200);
  const rows = () => [...$("reports").querySelectorAll("li")].map((li) => li.textContent);
  assert.match(rows()[0], /^Line 2, column \d+: There is no folded value number 8\.$/);
  field.setSelectionRange(0, 0);
  $("reports").querySelector("button").click();
  await wait(10);
  assert.match($("position").textContent, /^Line 2, column/);

  type(before.replace("<p>own", '<p onclick="x()">own'));
  await wait(1200);
  assert.match(rows()[0], /^Will be removed: attribute onclick\. Where: block 1, p “own w1\.”\. Why: scripts/);
  $("reports").querySelector("button").click();
  await wait(10);
  assert.equal($("position").textContent, "Line 1, column 4");
  assert.match($("summary").textContent, /to be removed: 1/);

  // a row of the output check has a place in the text as well
  type(before.replace("<p>own", '<p>a</p>\n<p style="font-size: 14px">own'));
  await wait(1200);
  const at = rows().findIndex((row) => row.includes("Where: block 2, p “own"));
  assert.ok(at >= 0, rows().join(" | "));
  field.setSelectionRange(0, 0);
  $("reports").querySelectorAll("li")[at].querySelector("button").click();
  await wait(10);
  assert.equal($("position").textContent, "Line 2, column 1");
  type(before.replace("<p>own", '<p onclick="x()">own'));
  await wait(1200);
});

test("Apply asks, the question keeps the keyboard, go to jumps", async () => {
  $("apply").focus();
  $("apply").click();
  await wait(50);
  assert.equal($("ask").hidden, false);
  assert.equal($("ask").querySelector("[role=alertdialog]").getAttribute("aria-labelledby"), "ask-title");
  assert.equal(document.activeElement.dataset.choice, "back");
  reachable();
  key(document.activeElement, "Tab");
  assert.ok($("ask").contains(document.activeElement));
  key(document.activeElement, "Escape");
  await wait(20);
  assert.equal($("ask").hidden, true);
  assert.equal(side.sent("source.apply"), 0);

  $("apply").click();
  await wait(50);
  $("ask-list").querySelector("button").click();
  await wait(20);
  assert.equal($("ask").hidden, true);
  assert.equal($("position").textContent, "Line 1, column 4");

  $("apply").click();
  await wait(50);
  $("ask-buttons").querySelector("[data-choice=apply]").click();
  await wait(50);
  assert.equal(side.sent("source.apply"), 0, "nothing but what is removed was new");
  assert.equal($("notice").textContent, en.sourceWinNothing.message);
  assert.ok(!field.value.includes("onclick"));
});

test("the list of a question has a name and one tab stop, the arrow keys move in it", async () => {
  const before = field.value;
  type(before.replace("<p>own", '<p onclick="x()" onfocus="y()">own'));
  $("apply").click();
  await wait(50);
  assert.equal($("ask-list").getAttribute("aria-labelledby"), "ask-title");
  const stops = [...$("ask-list").querySelectorAll("button")];
  assert.deepEqual(stops.map((b) => b.tabIndex), [0, -1]);
  key(document.activeElement, "Tab");
  assert.equal(document.activeElement, stops[0]);
  key(stops[0], "ArrowDown");
  assert.equal(document.activeElement, stops[1]);
  key(stops[1], "Tab");
  assert.equal(document.activeElement.dataset.choice, "back");
  key(document.activeElement, "Escape");
  await wait(20);
  type(before);
  assert.equal($("find-bar").getAttribute("aria-label"), en.sourceWinFind.message);
});

test("keys: one without a name, F3, a line that is not there", () => {
  const nameless = new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true });
  Object.defineProperty(nameless, "key", { value: undefined });
  field.dispatchEvent(nameless);
  assert.deepEqual(errors, []);
  key(field, "f", { ctrlKey: true, code: "KeyF" });
  $("query").value = "p>";
  key($("query"), "Escape");
  field.setSelectionRange(0, 0);
  assert.ok(key(field, "F3").defaultPrevented);
  assert.deepEqual([field.selectionStart, field.selectionEnd], [1, 3]);
  key(field, "F3");
  assert.ok(field.selectionStart > 3);
  key(field, "F3", { shiftKey: true });
  assert.equal(field.selectionStart, 1);
  key(field, "g", { ctrlKey: true, code: "KeyG" });
  for (const wrong of ["0", "3", "x", "1.5", ""]) {
    $("line").value = wrong;
    key($("line"), "Enter");
    assert.equal($("line-bar").hidden, false);
    assert.equal($("line-note").textContent, "Type a line number from 1 to 2.");
  }
  assert.equal(field.selectionStart, 1);
  key($("line"), "Escape");
});

test("whole message shows its warning and no read-only lines", async () => {
  $("scope").value = "whole";
  $("scope").dispatchEvent(new window.Event("change"));
  await wait(50);
  assert.equal($("warning").hidden, false);
  assert.match(field.value, /blockquote type="cite"/);
  assert.equal($("parts-after").hidden, true);
  $("scope").value = "own";
  $("scope").dispatchEvent(new window.Event("change"));
  await wait(50);
  assert.equal($("warning").hidden, true);
});

test("Enter runs OK, Escape cancels and asks first when there are changes", async () => {
  type(field.value.replace("own", "my"));
  $("wrap").focus();
  key($("wrap"), "Escape");
  await wait(30);
  assert.equal($("ask").hidden, false);
  assert.equal(document.activeElement.dataset.choice, "keep");
  key(document.activeElement, "Escape");
  await wait(20);
  assert.equal(closed, 0);
  // on a check box Enter is the box's
  const wrap = $("wrap").checked;
  key($("wrap"), "Enter");
  assert.equal($("wrap").checked, !wrap);
  $("wrap").click();
  await wait(30);
  assert.equal(side.sent("source.apply"), 0);
  key(document.body, "Enter");
  await wait(80);
  // the lint of the edited block may ask
  $("ask-buttons").querySelector("[data-choice=apply]")?.click();
  await wait(50);
  assert.equal(message.querySelector("p").textContent, "my w1.");
  assert.equal(closed, 1);
});

test("2,000,000 characters: a key does no work on the whole text", async () => {
  const line = `<p>${"λέξη ".repeat(18)}</p>`;
  const big = Array.from({ length: Math.ceil(2000000 / (line.length + 1)) }, () => line).join("\n").slice(0, 2000000);
  field.value = big;
  const times = [];
  for (let i = 0; i < 50; i += 1) {
    const at = performance.now();
    field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a", bubbles: true }));
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    field.dispatchEvent(new window.KeyboardEvent("keyup", { key: "a", bubbles: true }));
    times.push(performance.now() - at);
  }
  const start = performance.now();
  page.editor.flush();
  const count = performance.now() - start;
  const worst = Math.max(...times);
  console.log(`source window, ${big.length} characters in jsdom: worst key ${worst.toFixed(2)} ms, count after the pause ${count.toFixed(0)} ms, `
    + `${$("gutter").firstElementChild.children.length} line numbers drawn`);
  assert.ok(worst < 16, `${worst} ms`);
  assert.ok($("gutter").firstElementChild.children.length < 100);
  assert.match($("counts").textContent, /Characters: 2,000,000/);
  assert.deepEqual(errors, []);
});

test("a change that no longer fits: the text goes below the editor, to copy from", async () => {
  $("read").click();
  await wait(50);
  $("ask-buttons").querySelector("[data-choice=discard]")?.click();
  await wait(50);
  type(field.value.replace("my", "our"));
  message.querySelector("p").textContent = "typed meanwhile";
  $("apply").click();
  await wait(50);
  assert.equal($("ask-text").textContent, en.sourceWinStaleDiffers.message);
  assert.deepEqual([...$("ask-buttons").children].map((b) => b.dataset.choice), ["read", "cancel"]);
  $("ask-buttons").firstElementChild.click();
  await wait(50);
  assert.equal($("kept").hidden, false);
  assert.match($("kept-text").value, /^<p>our w1/);
  assert.match(field.value, /^<p>typed meanwhile/);
  assert.equal($("notice").textContent, en.sourceWinKeptSaid.message);
  $("kept-drop").click();
  assert.equal($("kept").hidden, true);
  assert.equal(page.flow.dirty(), false);
});

test("the window tells the background page whether it holds edits, and stays with them when its compose tab goes", async () => {
  const answers = listeners.map((fn) => fn({ cs: "source?", tabId: 5 })).filter(Boolean);
  assert.deepEqual(await answers[0], { windowId: 9, dirty: false });
  type(field.value.replace("typed", "edited"));
  assert.deepEqual(await listeners[0]({ cs: "source?", tabId: 5 }), { windowId: 9, dirty: true });
  const before = closed;
  // listeners: the message of the background page, the tab that is gone
  for (const fn of listeners) fn(6);
  assert.equal($("notice").textContent.includes(en.sourceWinComposeGone.message), false);
  for (const fn of listeners) fn(5);
  assert.equal(closed, before);
  assert.equal($("notice").textContent, en.sourceWinComposeGone.message);
  assert.ok(["apply", "ok", "check", "read", "scope"].every((id) => $(id).disabled));
  assert.equal(field.readOnly, true);
  assert.match(field.value, /^<p>edited meanwhile/);
  assert.equal(listeners.map((fn) => fn({ cs: "source?", tabId: 6 })).filter(Boolean).length, 0);
});
