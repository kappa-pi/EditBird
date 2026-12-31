/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The Quick Parts window as a page: the real library.html with its scripts in jsdom, a stand-in
// for the mail program and for the compose tab.

import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

import { html } from "../fixtures/library-window/engine.js";
import { LOCALES, fakeMail } from "../fixtures/library-window/compose.js";

const errors = [];
console.error = (...args) => errors.push(args.join(" "));
let opened = 0;
// The page lets go of a saved file after a minute; the test does not wait for that.
const realTimeout = globalThis.setTimeout;
// A test that waits for a message that does not answer makes that wait short.
let wait = null;
globalThis.setTimeout = (run, ms, ...args) => {
  const timer = realTimeout(run, ms === 10000 && wait !== null ? wait : ms, ...args);
  if (ms > 5000) timer.unref();
  return timer;
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, what = "") {
  for (let i = 0; i < 300; i++) {
    // the action that showed it has ended by then too
    if (check()) return sleep(5);
    await sleep(10);
  }
  assert.fail(`not reached: ${what || check}`);
}

const block = (id, name, content, more) => ({
  id, name, shortName: "", key: "", category: "", html: content, text: content.replace(/<[^>]*>/g, ""),
  pictures: [], created: 1000, changed: 1000, ...more,
});
const BLOCKS = [
  block("g", "Greeting", "<p>Καλημέρα σας</p>", { shortName: "hi", category: "Letters" }),
  block("o", "Offer", "<p>Dear {{to.firstName}}, offer {{ref}} at {{price}}</p>", { category: "Letters" }),
  block("p", "Plain", "<p>Plain words</p>"),
];
const stored = (blocks) => ({ quickParts: { version: 1, blocks: structuredClone(blocks) } });

async function openPage({ data = stored(BLOCKS), query = "window=1", ...more } = {}) {
  const mail = fakeMail({ data: structuredClone(data), ...more });
  const dom = new JSDOM(html, { url: `https://page.invalid/ui/library/library.html?${query}` });
  const { window } = dom;
  const page = { mail, window, document: window.document, closed: 0, blobs: [] };
  window.close = () => { page.closed += 1; };
  window.URL.createObjectURL = (blob) => {
    page.blobs.push(blob);
    return "blob:test";
  };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () { page.downloaded = this.download; };
  Object.assign(globalThis, { window, document: window.document, messenger: mail.messenger, browser: mail.messenger });
  const module = await import(`../../src/ui/library/library.js?page=${++opened}`);
  await module.ready;

  page.$ = (id) => window.document.getElementById(id);
  page.key = (target, key, extra) => (typeof target === "string" ? page.$(target) : target)
    .dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  page.type = (id, value, event = "input") => {
    page.$(id).value = value;
    page.$(id).dispatchEvent(new window.Event(event, { bubbles: true }));
  };
  page.click = (id) => page.$(id).click();
  page.view = () => [...window.document.querySelectorAll("#view-main, .view")].find((v) => !v.hidden).id;
  page.names = () => [...page.$("list").querySelectorAll(".name")].map((n) => n.textContent);
  page.chosen = () => page.$("list").querySelector("[aria-selected=true] .name")?.textContent;
  page.notice = () => page.$("notice").textContent;
  page.blocks = () => mail.data.quickParts.blocks;
  page.file = async (file) => {
    Object.defineProperty(page.$("import-file"), "files", { value: [file], configurable: true });
    page.$("import-file").dispatchEvent(new window.Event("change"));
  };
  return page;
}

// Every control of the view has a name, every row of buttons one tab stop, and every control is
// a tab stop or a button of such a row.
function checkControls(page) {
  const shown = (e) => !e.closest("[hidden]");
  const controls = [...page.document.querySelectorAll("button, input, select, textarea, [role=listbox], [role=region]")]
    .filter(shown);
  assert.ok(controls.length > 1);
  for (const control of controls) {
    const named = control.getAttribute("aria-label") || control.getAttribute("aria-labelledby")
      || control.labels?.[0]?.textContent.trim() || (control.localName === "button" && control.textContent.trim());
    assert.ok(named, `no name: ${control.id || control.outerHTML}`);
    if (control.disabled) continue;
    const row = control.localName === "button" && control.closest("[role=toolbar]");
    if (row) {
      assert.equal([...row.querySelectorAll("button")].filter((b) => b.tabIndex === 0 && !b.disabled).length, 1,
        `one tab stop in the row of ${control.id}`);
    } else assert.ok(control.tabIndex >= 0, `not reached by Tab: ${control.id}`);
  }
}

test("an empty library says how a block is made", async () => {
  const page = await openPage({ data: {} });
  assert.equal(page.$("empty").textContent, LOCALES.en.libraryWinEmptyLibrary.message);
  assert.equal(page.$("insert").disabled, true);
  assert.equal(page.$("serves").textContent, "Message: Offer");
  assert.equal(page.document.title, "Quick Parts");
  checkControls(page);
  page.click("export");
  await until(() => page.notice() === LOCALES.en.libraryWinExportNothing.message);
  page.key("list", "Enter");
  page.key("list", "Delete");
  page.key("list", "F2");
  await sleep(30);
  assert.equal(page.view(), "view-main");
  page.key(page.document.body, "Escape");
  assert.equal(page.closed, 1);
  assert.deepEqual(errors, []);
});

test("the list: order, categories, search, arrows and preview", async () => {
  const page = await openPage();
  assert.deepEqual(page.names(), ["Greeting", "Offer", "Plain"]);
  assert.equal(page.chosen(), "Greeting");
  await until(() => page.$("preview").textContent === "Καλημέρα σας", "preview");
  checkControls(page);

  page.key("list", "ArrowDown");
  assert.equal(page.chosen(), "Offer");
  assert.equal(page.$("list").getAttribute("aria-activedescendant"), "block-o");
  await until(() => page.$("preview").querySelectorAll("mark").length === 3, "marks");
  assert.equal(page.$("preview-about").textContent, "Fields: {{to.firstName}}, {{ref}}, {{price}}");
  page.key("list", "End");
  assert.equal(page.chosen(), "Plain");
  page.key("list", "Home");
  assert.equal(page.chosen(), "Greeting");

  page.type("search", "καλημερα");
  assert.deepEqual(page.names(), ["Greeting"]);
  page.type("search", "nothing at all");
  assert.equal(page.$("empty").textContent, LOCALES.en.libraryWinNoMatch.message);
  page.key("search", "Escape");
  assert.equal(page.$("search").value, "");
  assert.equal(page.closed, 0);

  const categories = () => [...page.$("categories").children].map((c) => c.textContent);
  assert.deepEqual(categories(), ["All (3)", "Letters (2)", "Without category (1)"]);
  page.key("categories", "ArrowDown");
  assert.deepEqual(page.names(), ["Greeting", "Offer"]);
  page.key("categories", "End");
  assert.deepEqual(page.names(), ["Plain"]);
  page.$("categories").children[0].click();
  assert.equal(page.names().length, 3);

  // one row of buttons: the arrows move in it
  page.$("insert").focus();
  page.key("insert", "ArrowRight");
  assert.equal(page.document.activeElement.id, "insert-close");
  page.key(page.document.activeElement, "End");
  assert.equal(page.document.activeElement.id, "delete");
  page.key(page.document.activeElement, "ArrowRight");
  assert.equal(page.document.activeElement.id, "insert");
  assert.deepEqual(errors, []);
});

test("every address a block loads is named under its preview", async () => {
  const hidden = "<p>x<img src=\"https://example.com/a.png\" srcset=\"https://example.com/t.png 2x\" width=\"4\" height=\"2\"></p>";
  const page = await openPage({ data: stored([block("a", "A", hidden), BLOCKS[2]]) });
  const loads = page.$("preview-loads");
  await until(() => !loads.hidden, "addresses");
  // The srcset is taken away by the sanitiser and loads nothing.
  assert.deepEqual([...loads.querySelectorAll("li")].map((li) => li.textContent), ["https://example.com/a.png"]);
  page.key("list", "End");
  await until(() => page.$("preview").textContent === "Plain words", "preview");
  assert.equal(loads.hidden, true);
  assert.equal(loads.textContent, "");

  // an empty answer is refused before the form opens
  page.mail.selection = { ok: true };
  page.click("save-selection");
  await until(() => page.notice() === LOCALES.en.libraryWinErrEmpty.message, "empty");
  assert.equal(page.view(), "view-main");
  assert.deepEqual(errors, []);
});

test("Enter inserts a block without fields; the last used one can come first", async () => {
  const page = await openPage();
  page.key("list", "End");
  page.key("list", "Enter");
  await until(() => page.mail.inserted.length === 1, "inserted");
  assert.deepEqual(page.mail.inserted[0], { tabId: 10, html: "<p>Plain words</p>", text: "Plain words" });
  assert.deepEqual(page.mail.sent.map((m) => m.cs), ["block.context", "block.insert"]);
  await until(() => page.notice() === "“Plain” was inserted.", "notice");
  assert.ok(page.mail.data.quickPartsUsed.p > 0);
  page.type("sort", "used", "change");
  assert.equal(page.names()[0], "Plain");
  assert.deepEqual(errors, []);
});

test("fields: known ones are filled, the others asked, the last values offered", async () => {
  const page = await openPage();
  page.key("list", "ArrowDown");
  page.click("insert");
  await until(() => page.view() === "view-fields", "form");
  const inputs = () => [...page.$("field-rows").querySelectorAll("input")];
  assert.deepEqual(inputs().map((i) => i.dataset.field), ["ref", "price"]);
  assert.equal(page.document.activeElement, inputs()[0]);
  checkControls(page);
  assert.equal(page.$("fields-preview").querySelector("p").textContent, "Dear Jane, offer {{ref}} at {{price}}");
  page.type("field-0", "A<7>");
  await until(() => page.$("fields-preview").textContent === "Dear Jane, offer A<7> at {{price}}", "live preview");

  // one field left empty: asked first
  page.key(inputs()[0], "Enter");
  await until(() => page.view() === "ask", "question");
  assert.match(page.$("ask-text").textContent, /\{\{price\}\}/);
  // the keyboard is on the harmless answer
  assert.equal(page.document.activeElement, page.$("ask-buttons").lastElementChild);
  checkControls(page);
  page.key(page.document.activeElement, "Escape");
  await until(() => page.view() === "view-fields", "back");
  assert.equal(page.mail.inserted.length, 0);

  page.type("field-1", "12 €");
  page.key(inputs()[1], "Enter");
  await until(() => page.view() === "view-main", "inserted");
  assert.equal(page.mail.inserted[0].html, "<p>Dear Jane, offer A&lt;7&gt; at 12 €</p>");
  assert.deepEqual(page.mail.data.quickPartsValues, { ref: "A<7>", price: "12 €" });

  page.click("insert-close");
  await until(() => page.view() === "view-fields", "form again");
  assert.deepEqual(inputs().map((i) => i.value), ["A<7>", "12 €"]);
  page.click("fields-insert-close");
  await until(() => page.closed === 1, "closed");
  assert.equal(page.mail.focused, 1);
  assert.equal(page.mail.inserted.length, 2);
  assert.deepEqual(errors, []);
});

test("Escape in the form asks when something was typed", async () => {
  const page = await openPage();
  page.key("list", "ArrowDown");
  page.key("list", "Enter");
  await until(() => page.view() === "view-fields", "form");
  page.type("field-0", "typed");
  page.key("field-0", "Escape");
  await until(() => page.view() === "ask", "question");
  page.click("ask-keep");
  await until(() => page.view() === "view-fields", "kept");
  assert.equal(page.$("field-0").value, "typed");
  page.click("fields-cancel");
  await until(() => page.view() === "ask", "question");
  page.click("ask-discard");
  await until(() => page.view() === "view-main", "discarded");
  assert.equal(page.mail.inserted.length, 0);
});

test("a message that changed is never written to silently", async () => {
  const page = await openPage();
  page.key("list", "End");
  const change = () => { page.mail.insertAnswers.push({ ok: false, error: "changed" }); };
  change();
  page.click("insert");
  await until(() => page.view() === "ask", "question");
  assert.deepEqual([...page.$("ask-buttons").children].map((b) => b.id), ["ask-go", "ask-read", "ask-cancel"]);
  page.click("ask-cancel");
  await until(() => page.view() === "view-main");
  assert.equal(page.mail.inserted.length, 0);

  change();
  await sleep(20);
  page.click("insert");
  await until(() => page.view() === "ask", "question");
  page.click("ask-read");
  await until(() => page.notice() === LOCALES.en.libraryWinReadDone.message, "read again");
  assert.equal(page.mail.inserted.length, 0);

  change();
  await sleep(20);
  page.click("insert");
  await until(() => page.view() === "ask", "question");
  page.click("ask-go");
  await until(() => page.mail.inserted.length === 1, "inserted with the new state");

  // with fields: the recipient changes between reading and inserting
  page.key("list", "ArrowUp");
  await sleep(20);
  page.click("insert");
  await until(() => page.view() === "view-fields", "form");
  page.type("field-0", "R1");
  page.type("field-1", "5");
  page.mail.message = { ...page.mail.message, token: "t2", to: [{ name: "John Roe", email: "john@example.com" }] };
  page.click("fields-insert");
  await until(() => page.view() === "ask", "question");
  page.click("ask-read");
  await until(() => page.view() === "view-fields" && page.$("fields-preview").textContent.includes("John"), "new values");
  assert.equal(page.$("field-0").value, "R1");
  page.click("fields-insert");
  await until(() => page.mail.inserted.length === 2, "inserted");
  assert.equal(page.mail.inserted[1].html, "<p>Dear John, offer R1 at 5</p>");
  assert.deepEqual(errors, []);
});

test("save the selection, with each refusal as a sentence", async () => {
  const page = await openPage();
  page.click("save-selection");
  await until(() => page.view() === "view-props", "form");
  assert.equal(page.$("props-preview").textContent, "Selected words");
  assert.equal(page.document.activeElement.id, "name");
  checkControls(page);

  page.key("name", "Enter");
  await until(() => page.$("props-error").textContent === LOCALES.en.libraryWinErrNameMissing.message, "name refused");
  assert.equal(page.$("name").getAttribute("aria-invalid"), "true");
  page.type("name", "Selected");
  page.type("short-name", "hi");
  page.click("props-save");
  await until(() => page.$("props-error").textContent === LOCALES.en.libraryWinErrShortTaken.message, "short name refused");

  page.key("short-name", "Escape");
  await until(() => page.view() === "ask", "question");
  page.click("ask-keep");
  await until(() => page.view() === "view-props");
  page.type("short-name", "sel");
  page.type("category", "New ones");
  assert.ok(page.$("key").closest("[hidden]"));
  page.key("category", "Enter");
  await until(() => page.view() === "view-main", "saved");
  const added = page.blocks().at(-1);
  assert.deepEqual([added.name, added.shortName, added.category, added.key, added.html],
    ["Selected", "sel", "New ones", "", "<p>Selected words</p>"]);
  assert.equal(page.chosen(), "Selected");
  assert.deepEqual(errors, []);
});

test("an answer that is an error is one sentence", async () => {
  const page = await openPage();
  for (const [error, key] of [["no-selection", "libraryWinMsgNoSelection"], ["plain-text", "libraryWinMsgPlainText"],
    ["too-large", "libraryWinErrTooBig"], ["failed", "libraryWinMsgFailed"]]) {
    page.mail.selection = { ok: false, error };
    page.click("save-selection");
    await until(() => page.notice() === LOCALES.en[key].message, error);
  }
  page.mail.selection = undefined;
  page.click("replace");
  await until(() => page.notice() === LOCALES.en.libraryWinMsgNotReady.message, "no answer");
  for (const [error, key] of [["fence", "libraryWinMsgFence"], ["not-applied", "libraryWinMsgNotApplied"],
    ["not-restored", "libraryWinMsgNotRestored"], ["hidden-style", "errorHiddenStyle"]]) {
    page.mail.insertAnswers.push({ ok: false, error });
    await sleep(10);
    page.click("insert");
    await until(() => page.notice() === LOCALES.en[key].message, error);
  }
  page.mail.windows.length = 0;
  page.mail.messenger.tabs.sendMessage = async () => { throw new Error("closed"); };
  page.click("insert");
  await until(() => page.notice() === LOCALES.en.libraryWinMsgNotReady.message, "no tab");
  assert.equal(page.view(), "view-main");
  assert.deepEqual(errors, []);
});

test("a message that never answers is one sentence, and the window goes on", async () => {
  const page = await openPage();
  const send = page.mail.messenger.tabs.sendMessage;
  let silent = "block.selection";
  page.mail.messenger.tabs.sendMessage = (tab, message) => (message.cs === silent ? new Promise(() => {}) : send(tab, message));
  wait = 500;
  try {
    page.click("save-selection");
    await until(() => !page.$("working").hidden, "working");
    await until(() => page.notice() === LOCALES.en.libraryWinMsgNotReady.message, "selection");
    assert.equal(page.$("working").hidden, true);
    silent = "block.insert";
    page.key("list", "End");
    page.click("insert");
    await until(() => page.notice() === LOCALES.en.libraryWinMsgNoAnswer.message, "insert");
    assert.equal(page.mail.data.quickPartsUsed, undefined);
    silent = "";
    page.click("insert");
    await until(() => page.mail.inserted.length === 1, "inserted");
  } finally {
    wait = null;
  }
  assert.deepEqual(errors, []);
});

test("the line of the message shows the answer to the last question", async () => {
  const page = await openPage();
  const answers = [];
  page.mail.messenger.compose.getComposeDetails = () => new Promise((done) => { answers.push(done); });
  page.window.dispatchEvent(new page.window.Event("focus"));
  page.window.dispatchEvent(new page.window.Event("focus"));
  await until(() => answers.length === 2, "two questions");
  answers[1]({ subject: "New" });
  await until(() => page.$("serves").textContent === "Message: New", "new");
  answers[0]({ subject: "Old" });
  await sleep(20);
  assert.equal(page.$("serves").textContent, "Message: New");
});

const TWO = [{ id: 1, type: "messageCompose", focused: false }, { id: 2, type: "messageCompose", focused: true }];

test("the window serves the compose window it was opened from, and closes with it", async () => {
  const page = await openPage({ windows: structuredClone(TWO) });
  page.key("list", "End");
  page.click("insert");
  await until(() => page.mail.inserted.length === 1, "inserted");
  assert.equal(page.mail.inserted[0].tabId, 10);
  page.mail.messenger.windows.onRemoved.emit(2);
  assert.equal(page.closed, 0);
  page.mail.messenger.windows.onRemoved.emit(1);
  assert.equal(page.closed, 1);
  assert.deepEqual(errors, []);
});

test("a compose window that is gone already closes the window; without one nothing is served", async () => {
  const gone = await openPage({ query: "window=7" });
  assert.equal(gone.closed, 1);
  const none = await openPage({ query: "window=", windows: structuredClone(TWO) });
  assert.equal(none.closed, 0);
  assert.equal(none.$("serves").textContent, LOCALES.en.libraryWinNoMessage.message);
  none.key("list", "End");
  none.click("insert");
  await until(() => none.notice() === LOCALES.en.libraryWinMsgNotReady.message, "refused");
  assert.equal(none.mail.sent.length, 0);
  assert.deepEqual(errors, []);
});

test("a message without a subject, and a block asked for in the address", async () => {
  const message = { token: "t1", to: [], cc: [], bcc: [], from: { name: "", email: "" }, subject: "" };
  const page = await openPage({ query: "window=1&block=o", message });
  assert.equal(page.$("serves").textContent, "Message: (no subject)");
  assert.equal(page.chosen(), "Offer");
  const other = await openPage({ query: "window=1&block=nothing" });
  assert.equal(other.chosen(), "Greeting");
  assert.deepEqual(errors, []);
});

test("asked by the event page, a window answers for its own compose window only", async () => {
  const page = await openPage({ windows: structuredClone(TWO) });
  const ask = async (message) => (await Promise.all(page.mail.messenger.runtime.onMessage.emit(message))).filter((a) => a !== undefined);
  assert.deepEqual(await ask({ cs: "library?", compose: 1 }), [{ windowId: 99 }]);
  assert.deepEqual(await ask({ cs: "library?", compose: 2 }), []);
  assert.deepEqual(await ask({ cs: "library.show", compose: 2, block: "o" }), []);
  assert.equal(page.chosen(), "Greeting");
  assert.deepEqual(await ask({ cs: "library.show", compose: 1, block: "o" }), [true]);
  assert.equal(page.chosen(), "Offer");
  assert.deepEqual(await ask({ cs: "library.save", compose: 2 }), []);
  assert.equal(page.view(), "view-main");
  assert.deepEqual(await ask({ cs: "library.save", compose: 1 }), [true]);
  await until(() => page.view() === "view-props", "the form of the new block");
  assert.deepEqual(errors, []);
});

test("a field may have the name of what every object has", async () => {
  const page = await openPage({ data: stored([block("c", "C", "<p>{{constructor}} {{valueOf}}</p>")]) });
  page.click("insert");
  await until(() => page.view() === "view-fields", "form");
  assert.deepEqual([...page.$("field-rows").querySelectorAll("input")].map((i) => i.value), ["", ""]);
  page.click("fields-insert");
  await until(() => page.view() === "ask", "question");
  assert.equal(page.mail.inserted.length, 0);
  page.click("ask-back");
  await until(() => page.view() === "view-fields", "back");
  page.type("field-0", "one");
  page.type("field-1", "two");
  page.click("fields-insert");
  await until(() => page.mail.inserted.length === 1, "inserted");
  assert.equal(page.mail.inserted[0].html, "<p>one two</p>");
  assert.deepEqual(page.mail.data.quickPartsValues, { constructor: "one", valueOf: "two" });
  assert.deepEqual(errors, []);
});

test("rename, replace content, duplicate, delete and undo", async () => {
  const page = await openPage();
  page.key("list", "F2");
  await until(() => page.view() === "view-props", "rename");
  assert.equal(page.document.activeElement.id, "name");
  page.type("name", "Hello");
  page.key("name", "Enter");
  await until(() => page.view() === "view-main");
  assert.equal(page.blocks()[0].name, "Hello");

  page.click("replace");
  await until(() => page.view() === "ask", "question");
  page.click("ask-replace");
  await until(() => page.view() === "view-main" && page.blocks()[0].html === "<p>Selected words</p>", "replaced");
  await sleep(20);
  page.click("duplicate");
  await until(() => page.blocks().length === 4, "copy");
  assert.equal(page.blocks()[3].name, "Hello (copy)");
  await until(() => page.chosen() === "Hello (copy)");

  await sleep(20);
  page.key("list", "Delete");
  await until(() => page.view() === "ask", "question");
  assert.equal(page.document.activeElement.id, "ask-cancel");
  assert.deepEqual([...page.$("ask-buttons").children].map((b) => b.tabIndex), [-1, 0]);
  page.click("ask-cancel");
  await until(() => page.view() === "view-main");
  assert.equal(page.blocks().length, 4);
  await sleep(20);
  page.key("list", "Delete");
  await until(() => page.view() === "ask", "question");
  page.click("ask-delete");
  await until(() => page.blocks().length === 3, "deleted");
  assert.equal(page.$("undo").hidden, false);
  checkControls(page);
  await sleep(20);
  page.click("undo");
  await until(() => page.blocks().length === 4, "back");
  await until(() => page.$("undo").textContent === LOCALES.en.libraryWinUndoReplace.message, "the replaced content is next");
  assert.deepEqual(errors, []);
});

test("undo: a replaced content and a deletion, the last first, and only in the list", async () => {
  const page = await openPage({ data: stored([{ ...BLOCKS[0], key: "Ctrl+Shift+1" }, ...BLOCKS.slice(1)]) });
  const texts = LOCALES.en;
  page.click("replace");
  await until(() => page.view() === "ask", "question");
  page.click("ask-replace");
  await until(() => page.view() === "view-main" && page.blocks()[0].html === "<p>Selected words</p>", "replaced");
  assert.equal(page.$("undo").textContent, texts.libraryWinUndoReplace.message);
  page.key("list", "End");
  page.key("list", "Delete");
  await until(() => page.view() === "ask", "question");
  assert.equal(page.$("undo").hidden, true);
  page.click("ask-delete");
  await until(() => page.view() === "view-main" && page.blocks().length === 2, "deleted");
  assert.equal(page.$("undo").textContent, texts.libraryWinUndoDelete.message);

  // not while a form is open
  page.key("list", "Home");
  page.key("list", "F2");
  await until(() => page.view() === "view-props", "form");
  assert.equal(page.$("undo").hidden, true);
  page.type("name", "Typed");
  page.click("undo");
  await sleep(20);
  assert.equal(page.$("name").value, "Typed");
  page.key("name", "Enter");
  await until(() => page.view() === "view-main", "saved");
  // the shortcut is not shown, and stays
  assert.equal(page.blocks()[0].key, "Ctrl+Shift+1");

  page.click("undo");
  await until(() => page.blocks().length === 3 && page.$("undo").textContent === texts.libraryWinUndoReplace.message, "deletion undone");
  page.click("undo");
  await until(() => page.blocks().length === 3 && page.$("undo").hidden, "content undone");
  assert.deepEqual([page.blocks()[0].name, page.blocks()[0].html], ["Typed", BLOCKS[0].html]);
  assert.deepEqual(errors, []);
});

test("Tab enters a row of buttons at its default", async () => {
  const page = await openPage();
  const stop = (id) => [...page.$(id).parentElement.querySelectorAll("button")].filter((b) => b.tabIndex === 0).map((b) => b.id);
  page.click("export");
  await until(() => page.view() === "view-export", "export");
  page.$("export-cancel").focus();
  assert.deepEqual(stop("export-save"), ["export-cancel"]);
  page.click("export-cancel");
  page.click("export");
  await until(() => page.view() === "view-export", "again");
  assert.deepEqual(stop("export-save"), ["export-save"]);
});

test("each action reads and writes only what it needs", async () => {
  const page = await openPage();
  const { local } = page.mail.messenger.storage;
  const calls = [];
  const { get, set } = local;
  local.get = (keys) => {
    calls.push(["get", ...[keys].flat()]);
    return get(keys);
  };
  local.set = (values) => {
    calls.push(["set", ...Object.keys(values)]);
    return set(values);
  };
  page.key("list", "End");
  page.click("insert");
  await until(() => page.notice() === "“Plain” was inserted.", "inserted");
  await sleep(20);
  const use = ["quickPartsUsed", "quickPartsValues"];
  assert.deepEqual(calls, [["get", ...use], ["set", ...use], ["get", ...use]]);
  calls.length = 0;
  page.click("duplicate");
  await until(() => page.blocks().length === 4, "copy");
  await sleep(20);
  assert.deepEqual(calls.filter(([what]) => what === "set"), [["set", "quickParts"]]);
  assert.ok(!calls.flat().includes("quickPartsUnread"));
  assert.deepEqual(errors, []);
});

test("a library of a newer version is not changed", async () => {
  const newer = { version: 2, blocks: [{ ...BLOCKS[0], more: 1 }] };
  const page = await openPage({ data: { quickParts: newer } });
  const sentence = LOCALES.en.libraryWinErrNewerStore.message;
  assert.equal(page.notice(), sentence);
  assert.equal(page.$("empty").textContent, sentence);
  page.click("save-selection");
  await until(() => page.view() === "view-props", "form");
  page.type("name", "x");
  page.key("name", "Enter");
  await until(() => page.$("props-error").textContent === sentence, "refused");
  page.click("props-cancel");
  await until(() => page.view() === "ask", "question");
  page.click("ask-discard");
  await until(() => page.view() === "view-main", "list");
  const text = JSON.stringify({ format: "editbird-blocks", version: 1, blocks: [BLOCKS[2]] });
  await page.file({ size: text.length, text: async () => text });
  await until(() => page.view() === "view-import", "file");
  page.click("import-apply");
  await until(() => page.view() === "view-main" && page.notice() === sentence, "import refused");
  assert.deepEqual(page.mail.data, { quickParts: newer });
  assert.deepEqual(errors, []);
});

test("an older block of a file comes in beside the other one only", async () => {
  const page = await openPage();
  const file = async (blocks) => {
    const text = JSON.stringify({ format: "editbird-blocks", version: 1, blocks });
    await page.file({ size: text.length, text: async () => text });
  };
  await file([]);
  await until(() => page.notice() === LOCALES.en.libraryWinFileEmpty.message, "no blocks");
  assert.equal(page.view(), "view-main");
  await file([{ ...BLOCKS[2], html: "<p>before</p>", changed: 5 }, { id: "q", html: "<p>q</p>" }]);
  await until(() => page.view() === "view-import", "list of the file");
  const rowsOf = [...page.$("import-items").children].map((li) => li.querySelector(".what").textContent);
  assert.deepEqual(rowsOf, ["Plain \u2013 is not newer than “Plain”", "(no name) \u2013 left out. It has no name."]);
  const select = page.$("import-items").querySelector("select");
  assert.deepEqual([...select.options].map((o) => o.value), ["skip", "copy"]);
  page.type("import-all", "replace", "change");
  assert.equal(select.value, "skip");
  page.type("import-all", "copy", "change");
  page.click("import-apply");
  await until(() => page.view() === "view-main", "imported");
  assert.deepEqual(page.blocks().filter((b) => b.name === "Plain").map((b) => b.html), ["<p>Plain words</p>", "<p>before</p>"]);
  assert.deepEqual(errors, []);
});

test("export the chosen blocks and import the file again", async () => {
  const page = await openPage();
  page.click("export");
  await until(() => page.view() === "view-export", "choice");
  checkControls(page);
  const boxes = () => [...page.$("export-items").querySelectorAll("input")];
  assert.equal(boxes().length, 3);
  page.$("export-all").click();
  assert.equal(page.$("export-save").disabled, true);
  boxes()[0].click();
  boxes()[2].click();
  assert.equal(page.$("export-all").indeterminate, true);
  page.click("export-save");
  await until(() => page.view() === "view-main", "saved");
  assert.equal(page.downloaded, "quick-parts.json");
  const text = await new Promise((done) => {
    const reader = new page.window.FileReader();
    reader.onload = () => done(reader.result);
    reader.readAsText(page.blobs[0]);
  });
  assert.deepEqual(JSON.parse(text).blocks.map((b) => b.name), ["Greeting", "Plain"]);

  const other = await openPage({ data: stored([{ ...BLOCKS[0], name: "Mine", id: "m" }]) });
  await other.file({ size: text.length, text: async () => text });
  await until(() => other.view() === "view-import", "list of the file");
  assert.equal(other.$("import-summary").textContent, "New: 1. Already there: 1. Cannot be imported: 0.");
  checkControls(other);
  other.type("import-all", "replace", "change");
  assert.equal(other.$("import-items").querySelector("select").value, "replace");
  other.key(other.$("import-items").querySelector("select"), "Enter");
  await until(() => other.view() === "view-main", "imported");
  assert.deepEqual(other.blocks().map((b) => [b.id, b.name]), [["m", "Greeting"], ["p", "Plain"]]);
  assert.equal(other.notice(), "Added: 1. Replaced: 1.");
  assert.deepEqual(errors, []);
});

test("a file that cannot be used is one sentence and changes nothing", async () => {
  const page = await openPage();
  const before = JSON.stringify(page.mail.data);
  for (const [file, key] of [
    [{ size: 9, text: async () => "{\"broken" }, "libraryWinFileNotJson"],
    [{ size: 2, text: async () => "[]" }, "libraryWinFileNotBlocks"],
    [{ size: 4e8, text: async () => assert.fail("a file this large is not read") }, "libraryWinFileTooLarge"],
  ]) {
    await page.file(file);
    await until(() => page.notice() === LOCALES.en[key].message, key);
    await sleep(10);
  }
  assert.equal(page.view(), "view-main");
  assert.equal(page.$("working").hidden, true);
  assert.equal(JSON.stringify(page.mail.data), before);
});

test("stored data that cannot be read is kept aside before it is written over", async () => {
  const broken = { version: 1, blocks: [BLOCKS[2], { id: "x", name: 4 }] };
  const page = await openPage({ data: { quickParts: broken } });
  assert.equal(page.notice(), LOCALES.en.libraryWinDamaged.message);
  assert.deepEqual(page.names(), ["Plain"]);
  page.click("duplicate");
  await until(() => page.mail.data.quickPartsUnread, "written");
  assert.equal(page.blocks().length, 2);
  assert.deepEqual(page.mail.data.quickPartsUnread, [broken]);
});

test("the chosen language", async () => {
  globalThis.fetch = async (path) => ({ json: async () => LOCALES[path.split("/")[1]] });
  const page = await openPage({ data: { ...stored(BLOCKS), settings: { language: "el" } } });
  assert.equal(page.document.documentElement.lang, "el");
  assert.equal(page.$("save-selection").textContent, LOCALES.el.libraryWinSaveSelection.message);
  assert.equal(page.document.title, LOCALES.el.libraryWinTitle.message);
  checkControls(page);
});
