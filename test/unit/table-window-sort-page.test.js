/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The sort form in the table window: the real HTML file and its scripts in jsdom, with a fake
// messenger and a fake compose side.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { composeSide } from "../fixtures/table-window/compose.js";

const PAGE = new URL("../../src/ui/table/table.html", import.meta.url);
const html = readFileSync(PAGE, "utf8");
const asked = new Set(); // names of texts the page asked for

const tick = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve));
};

// The globals of an extension page. language: that of the system.
async function open(side, { language = "en", settings } = {}) {
  const listeners = [];
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/g, ""),
    { url: "http://localhost/ui/table/table.html?tab=3" });
  const page = { window: dom.window, document: dom.window.document, errors: [] };
  dom.window.close = () => {};
  Object.defineProperty(dom.window.navigator, "language", { value: language, configurable: true });
  const messenger = {
    i18n: {
      getMessage: (name, subs = []) => {
        asked.add(name);
        return name === "decimalMark" ? "." : [name, ...subs].join(" ");
      },
      getUILanguage: () => "en",
    },
    runtime: { getURL: (path) => path, onMessage: { addListener: (f) => listeners.push(f) } },
    storage: {
      local: { get: async () => (settings ? { settings } : {}), set: async () => {} },
      onChanged: { addListener: () => {} },
    },
    tabs: { sendMessage: (tabId, message) => side.send(structuredClone(message)) },
  };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document,
    location: dom.window.location, messenger, browser: messenger,
    // no layout here, so nothing has a size that changes
    ResizeObserver: class { observe() {} } });
  console.error = (...parts) => page.errors.push(parts.join(" "));
  // the scripts of the file, in their order
  for (const [, type, src] of html.matchAll(/<script( type="module")? src="([^"]+)"><\/script>/g)) {
    if (!type) await import(new URL(src, PAGE).href);
    else page.app = await (await import(new URL("page.js", PAGE).href)).start();
  }
  await tick();
  page.hear = (message) => { for (const f of listeners) f(message); };
  return page;
}

const $ = (page, selector) => page.document.querySelector(selector);
const cells = (page) => Array.from(page.document.querySelectorAll(".paper td, .paper th"));
const shown = (page) => cells(page).map((c) => c.textContent);
const selected = (page) => cells(page).filter((c) => c.getAttribute("aria-selected") === "true")
  .map((c) => c.textContent);
const notice = (page) => $(page, "#notice").textContent;
const press = (target, key, more = {}) => target.dispatchEvent(new target.ownerDocument.defaultView
  .KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
const click = async (page, selector) => {
  const element = $(page, selector);
  assert.ok(element, `no control ${selector}`);
  assert.equal(element.disabled, false, `${selector} is disabled`);
  element.click();
  await tick();
};
const set = (page, id, value) => {
  const element = $(page, `#${id}`);
  element.value = value;
  assert.equal(element.value, value, `${id} has no choice ${value}`);
  element.dispatchEvent(new page.window.Event("change", { bubbles: true }));
};
const choices = (page, id) => Array.from($(page, `#${id}`).options, (o) => o.textContent);

const table = (rows, more = "") => `<table${more}><tbody>${rows.map((r) => `<tr>${r.map((c) => (
  c.startsWith("<td") ? c : `<td>${c}</td>`)).join("")}</tr>`).join("")}</tbody></table>`;
const PRICES = table([["Είδος", "Ποσό"], ["Χαρτί", "1.200,50"], ["Άμμος", "90,00"],
  ["Βαφή", "300,10"]]);

test("the form names the columns, is reached and left by keys, and every control has a name", async () => {
  const side = composeSide({ table: PRICES, cell: { row: 1, col: 1 } });
  const page = await open(side);
  const button = $(page, "#sort");
  button.focus();
  await click(page, "#sort");
  const form = $(page, '[role="dialog"]');
  assert.equal(form.getAttribute("aria-modal"), "true");
  assert.equal($(page, "#sort-title").textContent, "tableWinSortTitle");
  assert.equal($(page, ".shell").inert, true);
  assert.deepEqual(choices(page, "sort-column-1"), ["Είδος", "Ποσό"]);
  assert.deepEqual(choices(page, "sort-column-2"), ["tableWinSortNone", "Είδος", "Ποσό"]);
  assert.equal($(page, "#sort-column-1").value, "1");
  assert.equal($(page, "#sort-column-2").value, "");
  assert.equal($(page, "#sort-header").checked, true);
  $(page, "#sort-header").click();
  assert.deepEqual(choices(page, "sort-column-1"),
    ["tableWinColumnNumber 1", "tableWinColumnNumber 2"]);
  assert.equal($(page, "#sort-column-1").value, "1");
  // Tab goes round all the controls of the form
  const controls = Array.from(form.querySelectorAll("select, input, button"));
  assert.equal(controls.length, 13);
  const seen = new Set();
  for (let i = 0; i < controls.length; i += 1) {
    const active = page.document.activeElement;
    seen.add(active);
    assert.ok(active.getAttribute("aria-label") || active.textContent.trim()
      || $(page, `label[for="${active.id}"]`)?.textContent.trim(), active.outerHTML);
    assert.ok(active.tabIndex >= 0);
    press(active, "Tab");
  }
  assert.equal(seen.size, controls.length);
  press(page.document.activeElement, "Tab", { shiftKey: true });
  assert.equal(page.document.activeElement.id, "sort-cancel");
  // Escape and Cancel change nothing
  press(page.document.activeElement, "Escape");
  await tick();
  assert.equal($(page, '[role="dialog"]'), null);
  assert.equal(page.document.activeElement, button);
  await click(page, "#sort");
  await click(page, "#sort-cancel");
  assert.equal($(page, '[role="dialog"]'), null);
  assert.equal($(page, "#undo").disabled, true);
  assert.deepEqual(side.log, [{ cs: "tableWin.read" }]);
  assert.deepEqual(page.errors, []);
});

test("sort, undo, redo and Apply: the message gets the sorted table in the same message", async () => {
  const side = composeSide({ table: PRICES, cell: { row: 2, col: 1 } });
  const page = await open(side, { language: "el" });
  await click(page, "#sort");
  press($(page, "#sort-column-1"), "Enter");
  await tick();
  assert.deepEqual(shown(page),
    ["Είδος", "Ποσό", "Άμμος", "90,00", "Βαφή", "300,10", "Χαρτί", "1.200,50"]);
  assert.deepEqual(selected(page), ["Άμμος", "90,00"]);
  assert.equal(notice(page),
    "tableWinSortDone 3 tableWinSortComma Ποσό tableWinSortByValues");
  assert.equal(side.table, PRICES);
  await click(page, "#undo");
  assert.deepEqual(shown(page).slice(2, 4), ["Χαρτί", "1.200,50"]);
  assert.equal(notice(page), "");
  assert.equal($(page, "#apply").disabled, true);
  await click(page, "#redo");
  assert.deepEqual(shown(page).slice(2, 4), ["Άμμος", "90,00"]);
  await click(page, "#apply");
  const sent = side.log.at(-1);
  assert.deepEqual(Object.keys(sent).sort(), ["cs", "html", "token"]);
  assert.equal(sent.cs, "tableWin.apply");
  assert.equal(sent.html, table([["Είδος", "Ποσό"], ["Άμμος", "90,00"], ["Βαφή", "300,10"],
    ["Χαρτί", "1.200,50"]]));
  assert.equal(side.table, sent.html);
});

test("after a sort the changes are not offered for a table that changed in the message", async () => {
  const rows = [["Name"], ["a"], ["b"], ["c"]];
  const side = composeSide({ table: table(rows), cell: { row: 1, col: 0 } });
  const page = await open(side);
  await click(page, "#sort");
  set(page, "sort-direction-1", "desc");
  await click(page, "#sort-ok");
  cells(page)[1].click();
  await tick();
  await click(page, '[data-i18n="tableWinDeleteRows"]');
  assert.deepEqual(shown(page), ["Name", "b", "a"]);
  const edited = table([["Name"], ["z"], ["b"], ["c"]]);
  side.edit(edited);
  await click(page, "#apply");
  const dialog = $(page, '[role="alertdialog"]');
  assert.equal(dialog.querySelector("p").textContent, "tableWinStaleSorted");
  assert.deepEqual(Array.from(dialog.querySelectorAll("button"), (b) => b.textContent),
    ["tableWinReadAgain", "tableWinCancel"]);
  assert.equal(page.document.activeElement.textContent, "tableWinCancel");
  assert.equal(side.table, edited);
  await click(page, '[role="alertdialog"] [data-i18n="tableWinReadAgain"]');
  assert.deepEqual(shown(page), ["Name", "z", "b", "c"]);
  assert.equal(side.table, edited);
  assert.deepEqual(page.errors, []);
});

test("the chosen keys, type and order are used; the system language decides what reads both ways", async () => {
  for (const [language, first] of [["el", "2"], ["en", "1.500"]]) {
    const page = await open(composeSide({ table: table([["n"], ["1.500"], ["2"]]) }), { language });
    await click(page, "#sort");
    await click(page, "#sort-ok");
    assert.equal(shown(page)[1], first, language);
    assert.match(notice(page), /tableWinSortByLanguage/);
  }
  const page = await open(composeSide({ table: table([["g", "n"], ["a", "2"], ["b", "10"],
    ["a", "10"]]) }));
  await click(page, "#sort");
  set(page, "sort-column-1", "0");
  set(page, "sort-direction-1", "desc");
  set(page, "sort-column-3", "1");
  set(page, "sort-type-3", "text");
  set(page, "sort-direction-3", "desc");
  await click(page, "#sort-ok");
  assert.deepEqual(shown(page), ["g", "n", "b", "10", "a", "2", "a", "10"]);
  await click(page, "#sort");
  set(page, "sort-column-1", "1");
  set(page, "sort-format", "comma");
  await click(page, "#sort-ok");
  assert.match(notice(page), /tableWinSortByOption/);
  await click(page, "#sort");
  set(page, "sort-column-1", "1");
  await click(page, "#sort-ok");
  assert.match(notice(page), /^tableWinSortUnchanged/);
});

test("a selection of rows is sorted alone, and unread cells are said", async () => {
  const page = await open(composeSide({ table: table([["9"], ["8"], ["7"], ["x"], ["5"], ["4"],
    ["3"], ["2"]]) }));
  const heads = page.document.querySelectorAll(".heads.rows button");
  heads[1].click();
  heads[6].dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, shiftKey: true }));
  await click(page, "#sort");
  assert.equal($(page, '[role="dialog"] .hint').textContent, "tableWinSortPart");
  await click(page, "#sort-ok");
  assert.deepEqual(shown(page), ["9", "3", "4", "5", "7", "8", "x", "2"]);
  assert.deepEqual(selected(page), ["3"]);
  assert.match(notice(page), /tableSortUnread 1$/);
});

test("a refusal is one sentence and the table stays", async () => {
  const merged = table([["h", "h"], ['<td rowspan="2">b</td>', "1"], ["2"], ["a", "3"]]);
  const side = composeSide({ table: merged });
  const page = await open(side);
  await click(page, "#sort");
  await click(page, "#sort-ok");
  assert.equal(notice(page), "tableSortRowSpan");
  assert.equal($(page, "#undo").disabled, true);
  assert.equal($(page, "#apply").disabled, true);
  const one = await open(composeSide({ table: table([["a", "b"]]) }));
  assert.equal($(one, "#sort").disabled, true);
});

test("a table with a table style has its bands right after the sort", async () => {
  const page = await open(composeSide({ table: table([["h"], ["d"], ["c"], ["b"], ["a"]],
    ' style="width: 300px; border-collapse: collapse"') }));
  $(page, "#tab-styles").click();
  set(page, "style", "style:Accent 1 banded");
  await tick();
  const fills = () => cells(page).map((c) => c.style.backgroundColor);
  const before = fills();
  assert.notEqual(before[1], before[2]);
  $(page, "#tab-layout").click();
  await click(page, "#sort");
  await click(page, "#sort-ok");
  assert.deepEqual(shown(page), ["h", "a", "b", "c", "d"]);
  assert.deepEqual(fills(), before);
});

test("with the header row of a table style the header choice is on and off the Tab round", async () => {
  const page = await open(composeSide({ table: table([["h"], ["b"], ["a"]],
    ' style="width: 300px; border-collapse: collapse" data-cs-table-style="Banded"') }));
  await click(page, "#sort");
  const choice = $(page, "#sort-header");
  assert.deepEqual([choice.checked, choice.disabled], [true, true]);
  const stops = [];
  for (let i = 0; i < 13; i += 1) {
    stops.push(page.document.activeElement.id);
    press(page.document.activeElement, "Tab");
  }
  assert.equal(stops.includes("sort-header"), false);
  assert.equal(stops[12], stops[0]);
  assert.equal(new Set(stops).size, 12);
  await click(page, "#sort-ok");
  assert.deepEqual(shown(page), ["h", "a", "b"]);
});

test("1,000 rows say Working and are sorted; 2,000 rows are more than the window opens", async () => {
  const many = (n) => table([["name", "n", "d", "e", "f"], ...Array.from({ length: n - 1 },
    (_, i) => [`w${(i * 7919) % n}`, String(i), "x", "y", "z"])]);
  const page = await open(composeSide({ table: many(1000) }));
  await click(page, "#sort");
  set(page, "sort-column-1", "0");
  const start = performance.now();
  $(page, "#sort-ok").click();
  await null;
  await null;
  assert.equal(notice(page), "tableWinWorking");
  while (notice(page) === "tableWinWorking") await tick(1);
  const ms = Math.round(performance.now() - start);
  assert.match(notice(page), /^tableWinSortDone 999/);
  assert.deepEqual([shown(page)[5], shown(page)[10]], ["w0", "w1"]);
  console.log(`# 1,000 rows x 5 columns sorted in the page (jsdom) in ${ms} ms`);
  const over = await open(composeSide({ table: many(2000) }));
  assert.equal(notice(over), "tableWinErrTooLarge");
});

test("that the table is gone stays said after a sort, a refusal and undo", async () => {
  const page = await open(composeSide({ table: PRICES }));
  page.hear({ cs: "tableWin.gone", tab: 3, what: "table" });
  assert.equal(notice(page), "tableWinLostTable");
  await click(page, "#sort");
  await click(page, "#sort-ok");
  assert.equal(notice(page), "tableWinLostTable tableWinSortDone 3 tableWinSortAsText Είδος");
  assert.equal($(page, "#ok").disabled, true);
  await click(page, "#undo");
  assert.equal(notice(page), "tableWinLostTable");
  const merged = await open(composeSide({ table: table([["h"], ['<td rowspan="2">b</td>'], [], ["a"]]) }));
  merged.hear({ cs: "tableWin.gone", tab: 3, what: "table" });
  await click(merged, "#sort");
  await click(merged, "#sort-ok");
  assert.equal(notice(merged), "tableWinLostTable tableSortRowSpan");
});

test("the buttons of the sort form stay in sight when it scrolls", () => {
  const css = readFileSync(new URL("table.css", PAGE), "utf8");
  assert.match(css, /\.dialog\.sort \.foot \{[^}]*position: sticky; bottom: 0;[^}]*background:/);
});

test("the texts of the sort are those of the window and of the sort", () => {
  const foreign = [...asked].filter((name) => !/^table(Win|Sort)/.test(name) && name !== "decimalMark");
  assert.deepEqual(foreign, []);
  console.log(`# texts asked: ${[...asked].filter((n) => /Sort/.test(n)).sort().join(" ")}`);
});

test("the language chosen in the options reads a number that reads both ways", async () => {
  for (const [chosen, system, first] of [["el", "en", "2"], ["en", "el", "1.500"], ["auto", "el", "2"]]) {
    const page = await open(composeSide({ table: table([["n"], ["1.500"], ["2"]]) }),
      { language: system, settings: { language: chosen } });
    await click(page, "#sort");
    await click(page, "#sort-ok");
    assert.equal(shown(page)[1], first, `${chosen} on a ${system} system`);
  }
});

test("the form comes back with the last choice, at once and with the reason after a refusal", async () => {
  const page = await open(composeSide({ table: PRICES }));
  await click(page, "#sort");
  set(page, "sort-column-1", "1");
  set(page, "sort-direction-1", "desc");
  set(page, "sort-format", "comma");
  set(page, "sort-column-2", "0");
  await click(page, "#sort-ok");
  assert.equal($(page, '[role="dialog"]'), null);
  await click(page, "#sort");
  assert.deepEqual(["sort-column-1", "sort-direction-1", "sort-format", "sort-column-2"]
    .map((id) => $(page, `#${id}`).value), ["1", "desc", "comma", "0"]);
  assert.equal($(page, "#sort-why"), null);
  await click(page, "#sort-cancel");

  const merged = await open(composeSide({ table:
    table([["h", "h"], ['<td rowspan="2">b</td>', "1"], ["2"], ["a", "3"]]) }));
  await click(merged, "#sort");
  set(merged, "sort-direction-1", "desc");
  await click(merged, "#sort-ok");
  assert.equal($(merged, "#sort-why").textContent, "tableSortRowSpan");
  assert.equal($(merged, "#sort-why").getAttribute("role"), "alert");
  assert.equal($(merged, "#sort-direction-1").value, "desc");
  await click(merged, "#sort-cancel");
  assert.equal($(merged, '[role="dialog"]'), null);
  assert.equal(notice(merged), "tableSortRowSpan");
});
