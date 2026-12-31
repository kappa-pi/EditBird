/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The table window as a page: the real HTML file and its scripts in jsdom, with a fake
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

// The globals of an extension page. Returns what the test looks at.
async function open(side, { query = "tab=3", storage = {}, boot = false, broken = false } = {}) {
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/g, ""),
    { url: `http://localhost/ui/table/table.html?${query}` });
  const page = { dom, window: dom.window, document: dom.window.document, closed: 0, errors: [] };
  dom.window.close = () => { page.closed += 1; };
  const listeners = { storage: [], message: [] };
  page.tell = (message) => listeners.message.map((listener) => listener(structuredClone(message)));
  const store = async (values) => {
    const changes = Object.fromEntries(Object.entries(structuredClone(values))
      .map(([key, newValue]) => [key, { newValue }]));
    Object.assign(storage, structuredClone(values));
    for (const listener of listeners.storage) listener(changes, "local");
  };
  page.store = store;
  const refuse = async () => { throw new Error("no storage"); };
  const messenger = {
    i18n: {
      getMessage: (name, subs = []) => {
        asked.add(name);
        return name === "decimalMark" ? "." : [name, ...subs].join(" ");
      },
      getUILanguage: () => "en",
    },
    runtime: {
      getURL: (path) => path,
      onMessage: { addListener: (listener) => listeners.message.push(listener) },
    },
    storage: {
      local: broken ? { get: refuse, set: refuse }
        : { get: async () => structuredClone(storage), set: store },
      session: { remove: async () => {} },
      onChanged: { addListener: (listener) => listeners.storage.push(listener) },
    },
    tabs: {
      sendMessage: (tabId, message) => {
        assert.equal(tabId, 3);
        return side.send(structuredClone(message));
      },
    },
  };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document,
    location: dom.window.location, messenger, browser: messenger,
    // no layout here, so nothing has a size that changes
    ResizeObserver: class { observe() {} } });
  console.error = (...parts) => page.errors.push(parts.join(" "));
  // the scripts of the file, in their order
  for (const [, type, src] of html.matchAll(/<script( type="module")? src="([^"]+)"><\/script>/g)) {
    if (!type) await import(new URL(src, PAGE).href);
    else if (boot) await import(new URL(src, PAGE).href);
    else page.app = await (await import(new URL("page.js", PAGE).href)).start();
  }
  await tick();
  return page;
}

const hidden = (el) => Boolean(el.closest("[hidden]"));
const controls = (page) => Array.from(page.document.querySelectorAll("button, input, select"))
  .filter((el) => !hidden(el));
const nameOf = (el) => el.getAttribute("aria-label") || el.textContent.trim() || el.title
  || (el.id && el.ownerDocument.querySelector(`label[for="${el.id}"]`)?.textContent.trim());
const byKey = (page, key) => Array.from(page.document.querySelectorAll(`[data-i18n="${key}"]`))
  .find((el) => !hidden(el));
const press = (target, key, more = {}) => target.dispatchEvent(new target.ownerDocument.defaultView
  .KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
const mouse = (target, type, more = {}) => target.dispatchEvent(new target.ownerDocument.defaultView
  .MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...more }));
const click = async (page, key) => {
  const element = byKey(page, key);
  assert.ok(element, `no control ${key}`);
  assert.equal(element.disabled, false, `${key} is disabled`);
  element.click();
  await tick();
};
const cells = (page) => Array.from(page.document.querySelectorAll(".paper td, .paper th"));
const selected = (page) => cells(page).filter((c) => c.getAttribute("aria-selected") === "true")
  .map((c) => c.textContent);
const notice = (page) => page.document.querySelector("#notice").textContent;

const TABLE = '<table style="border-collapse: collapse; width: 300px">'
  + '<tbody><tr><td style="width: 100px">a1</td><td style="width: 100px">b1</td>'
  + '<td style="width: 100px">c1</td></tr><tr><td>a2</td><td>b2</td><td>c2</td></tr>'
  + "<tr><td>a3</td><td>b3</td><td>c3</td></tr></tbody></table>";

// Every control is a Tab stop, or is reached with arrow keys from the one stop of its row.
function assertReachable(page) {
  const { document } = page;
  const groups = new Map();
  for (const el of controls(page)) {
    if (el.disabled) continue;
    const group = el.closest('[role="toolbar"], [role="tablist"], [role="grid"]');
    if (el.localName !== "button" || !group) {
      assert.ok(el.tabIndex >= 0, `no Tab stop: ${el.outerHTML}`);
      continue;
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(el);
  }
  for (const [group, list] of groups) {
    const stops = list.filter((el) => el.tabIndex === 0);
    assert.equal(stops.length, 1, `Tab stops of ${group.outerHTML.slice(0, 120)}`);
    if (group.matches(".picker")) continue;
    const seen = new Set();
    stops[0].focus();
    const key = group.matches(".rows") ? "ArrowDown" : "ArrowRight";
    for (let i = 0; i < list.length; i += 1) {
      seen.add(document.activeElement);
      press(document.activeElement, key);
    }
    assert.equal(seen.size, list.length, `arrows in ${group.outerHTML.slice(0, 120)}`);
  }
}

const assertNamed = (page) => {
  for (const el of controls(page)) assert.ok(nameOf(el), `no name: ${el.outerHTML}`);
};

test("boot.js opens the window on the table of the message", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side, { boot: true });
  assert.deepEqual(side.log, [{ cs: "tableWin.read" }]);
  assert.deepEqual(cells(page).map((c) => c.textContent),
    ["a1", "b1", "c1", "a2", "b2", "c2", "a3", "b3", "c3"]);
  assert.equal(page.document.activeElement, cells(page)[0]);
  assert.deepEqual(page.errors, []);
});

test("every control has a name and is reached with Tab and arrows, in every tab", async () => {
  const page = await open(composeSide({ table: TABLE }));
  const tabs = Array.from(page.document.querySelectorAll('[role="tab"]'));
  assert.equal(tabs.length, 5);
  for (const tab of tabs) {
    tab.click();
    assertNamed(page);
    assertReachable(page);
  }
  assert.equal(page.document.querySelector('.paper [role="grid"]').getAttribute("aria-label"),
    "tableWinGrid");
  assert.deepEqual(page.errors, []);
});

test("cells are selected by keyboard, pointer and heads", async () => {
  const page = await open(composeSide({ table: TABLE, cell: { row: 1, col: 1 } }));
  const at = () => page.document.activeElement;
  assert.deepEqual(selected(page), ["b2"]);
  press(at(), "ArrowRight");
  assert.deepEqual(selected(page), ["c2"]);
  press(at(), "ArrowLeft", { shiftKey: true });
  assert.deepEqual(selected(page), ["b2", "c2"]);
  press(at(), "Tab");
  assert.deepEqual(selected(page), ["c2"]);
  press(at(), "a", { ctrlKey: true });
  assert.equal(selected(page).length, 9);
  mouse(cells(page)[0], "mousedown");
  mouse(cells(page)[4], "mouseover");
  mouse(page.document.body, "mouseup");
  mouse(cells(page)[8], "mouseover");
  assert.deepEqual(selected(page), ["a1", "b1", "a2", "b2"]);
  mouse(cells(page)[8], "mousedown", { shiftKey: true });
  assert.equal(selected(page).length, 9);
  const heads = (cls) => page.document.querySelectorAll(`.heads.${cls} button`);
  mouse(heads("columns")[1], "mousedown");
  assert.deepEqual(selected(page), ["b1", "b2", "b3"]);
  heads("rows")[2].click();
  assert.deepEqual(selected(page), ["a3", "b3", "c3"]);
  page.document.querySelector(".corner").click();
  assert.equal(selected(page).length, 9);
});

test("structure and format change the copy only; Apply sends it, undo takes it back", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  assert.equal(cells(page).length, 12);
  assert.equal(side.table, TABLE);
  press(page.document.body, "z", { ctrlKey: true });
  assert.equal(cells(page).length, 9);
  press(page.document.body, "y", { ctrlKey: true });
  assert.equal(cells(page).length, 12);
  await click(page, "tableWinUndo");
  await click(page, "tableWinRedo");

  page.document.querySelector("#tab-cells").click();
  await click(page, "tableWinAlignCenter");
  assert.equal(byKey(page, "tableWinAlignCenter").getAttribute("aria-pressed"), "true");
  page.document.querySelector("#panel-cells .swatch").click();
  await tick();
  page.document.querySelector("#tab-borders").click();
  await click(page, "tableWinSideAll");
  assert.equal(byKey(page, "tableWinSideAll").getAttribute("aria-pressed"), "true");
  await click(page, "tableWinSideNone");
  assert.equal(byKey(page, "tableWinSideAll").getAttribute("aria-pressed"), "false");
  page.document.querySelector("#tab-size").click();
  const width = page.document.querySelector("#column-width");
  width.value = "2,5";
  width.dispatchEvent(new page.window.Event("input"));
  press(width, "Enter");
  await tick();
  assert.equal(width.value, "2.5");
  await click(page, "tableWinAlignCenter");
  page.document.querySelector("#tab-styles").click();
  const style = page.document.querySelector("#style");
  style.value = "style:Grid";
  style.dispatchEvent(new page.window.Event("change"));
  await tick();
  assert.equal(style.value, "style:Grid");
  await click(page, "tableWinBandedRows");
  await click(page, "tableWinApplyAgain");

  await click(page, "tableWinApply");
  assert.equal(side.log.filter((m) => m.cs === "tableWin.apply").length, 1);
  assert.match(side.table, /data-cs-table-style/);
  assert.equal(notice(page), "tableWinApplied");
  assert.equal(page.closed, 0);
  await click(page, "tableWinOk");
  assert.equal(side.log.filter((m) => m.cs === "tableWin.apply").length, 1);
  assert.equal(page.closed, 1);
  assert.deepEqual(page.errors, []);
});

test("delete table, apply, and the window offers a new one", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinDeleteTable");
  assert.equal(cells(page).length, 0);
  assert.ok(byKey(page, "tableWinDeleted"));
  await click(page, "tableWinApply");
  assert.equal(side.table, null);
  assert.equal(notice(page), "tableWinRemoved");
  assert.ok(byKey(page, "tableWinInsert"));
});

test("a message that changed is not overwritten without a choice", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  const edited = TABLE.replace("b2", "typed meanwhile");
  side.edit(edited);
  await click(page, "tableWinOk");
  assert.equal(side.table, edited);
  const dialog = () => page.document.querySelector('[role="alertdialog"]');
  assert.equal(dialog().querySelector("p").textContent, "tableWinStale");
  assert.equal(page.document.activeElement.textContent, "tableWinCancel");
  press(page.document.activeElement, "Escape");
  await tick();
  assert.equal(dialog(), null);
  assert.equal(side.table, edited);
  assert.equal(page.closed, 0);

  await click(page, "tableWinOk");
  await click(page, "tableWinApplyToNew");
  assert.match(side.table, /typed meanwhile/);
  assert.equal((side.table.match(/<tr/g) ?? []).length, 4);
  assert.equal(page.closed, 1);
});

test("after a change of shape only reading again is offered", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  const other = TABLE.replace("<tr><td>a3</td><td>b3</td><td>c3</td></tr>", "");
  side.edit(other);
  await click(page, "tableWinApply");
  assert.equal(byKey(page, "tableWinApplyToNew"), undefined);
  assert.equal(page.document.querySelector("#question").textContent, "tableWinStaleNoReplay");
  await click(page, "tableWinReadAgain");
  assert.equal(cells(page).length, 6);
  assert.equal(side.table, other);
});

test("Cancel asks only when there is something to lose", async () => {
  const side = composeSide({ table: TABLE });
  let page = await open(side);
  press(cells(page)[0], "Escape");
  await tick();
  assert.equal(page.closed, 1);
  page = await open(side);
  await click(page, "tableWinInsertRight");
  await click(page, "tableWinCancel");
  await click(page, "tableWinKeepEditing");
  assert.equal(page.closed, 0);
  press(cells(page)[0], "Escape");
  await tick();
  await click(page, "tableWinDiscardYes");
  assert.equal(page.closed, 1);
  assert.equal(side.table, TABLE);
});

test("Enter on the table applies and closes", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertRight");
  press(cells(page)[0], "Enter");
  await tick();
  assert.equal(page.closed, 1);
  assert.notEqual(side.table, TABLE);
});

test("a new table from the picker goes into the message", async () => {
  const side = composeSide({ font: { family: "Cambria", sizePt: 12 } });
  const page = await open(side, { query: "tab=3&new=1" });
  assert.deepEqual(side.log, [{ cs: "tableWin.read", fresh: true }]);
  const picker = () => page.document.activeElement;
  assert.equal(picker().getAttribute("aria-label"), "tableWinSizeOf 2 5");
  const start = picker();
  assertNamed(page);
  assertReachable(page);
  start.focus();
  press(picker(), "ArrowDown");
  press(picker(), "ArrowLeft");
  assert.equal(picker().getAttribute("aria-label"), "tableWinSizeOf 3 4");
  assert.equal(page.document.querySelector("#new-rows").value, "3");
  assert.equal(cells(page).length, 12);
  await click(page, "tableWinInsert");
  assert.equal(side.inserted.length, 1);
  assert.match(side.inserted[0], /Cambria/);
  assert.match(side.inserted[0], /font-size: ?12pt/);
  assert.match(side.inserted[0], /<p><br><\/p>$/);
  assert.equal((side.inserted[0].match(/<td/g) ?? []).length, 12);
  assert.equal(page.closed, 1);
});

test("a new table asked for while the window is open", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  page.tell({ cs: "tableWin.fresh", tab: 4 });
  await tick();
  assert.equal(cells(page).length, 9);
  await click(page, "tableWinInsertBelow");
  page.tell({ cs: "tableWin.fresh", tab: 3 });
  await tick();
  assert.equal(notice(page), "tableWinFreshDirty");
  assert.equal(cells(page).length, 12);
  await click(page, "tableWinApply");
  page.tell({ cs: "tableWin.fresh", tab: 3 });
  await tick();
  assert.deepEqual(side.log.at(-1), { cs: "tableWin.read", fresh: true });
  assert.equal(cells(page).length, 10);
  await click(page, "tableWinInsert");
  assert.equal(side.inserted.length, 1);
  assert.equal(page.closed, 1);
});

test("a refused number stays with its sentence when the other one is typed", async () => {
  const page = await open(composeSide());
  const type = async (id, value) => {
    const input = page.document.querySelector(id);
    input.value = value;
    input.dispatchEvent(new page.window.Event("input"));
    press(input, "Enter");
    await tick();
  };
  await type("#new-rows", "1001");
  await type("#new-cols", "5");
  assert.equal(page.document.querySelector("#new-rows").value, "1001");
  assert.equal(byKey(page, "tableWinInsert").disabled, true);
  assert.equal(notice(page), "tableWinBadRows");
  await type("#new-rows", "3");
  assert.equal(byKey(page, "tableWinInsert").disabled, false);
  assert.equal(notice(page), "");
  assert.equal(cells(page).length, 15);
});

test("only hidden cells are hatched", () => {
  const css = readFileSync(new URL("../../src/ui/table/table.css", import.meta.url), "utf8");
  const rule = (selector) => css.split("\n").find((line) => line.startsWith(`${selector} {`));
  assert.match(rule(".paper .tw-hidden"), /repeating-linear-gradient/);
  assert.doesNotMatch(rule(".paper .tw-selected"), /repeating-linear-gradient/);
  assert.match(rule(".paper .tw-selected.tw-hidden"), /repeating-linear-gradient/);
});

test("without a table the window shows the picker; typed numbers over the limit are refused",
  async () => {
    const page = await open(composeSide());
    const rows = page.document.querySelector("#new-rows");
    const type = async (input, value) => {
      input.value = value;
      input.dispatchEvent(new page.window.Event("input"));
      press(input, "Enter");
      await tick();
    };
    await type(rows, "1001");
    assert.equal(byKey(page, "tableWinInsert").disabled, true);
    assert.equal(notice(page), "tableWinBadRows");
    await type(rows, "1000");
    await type(page.document.querySelector("#new-cols"), "63");
    assert.equal(notice(page), "tableWinErrTooLarge");
  });

test("errors of the compose side are one sentence, with a way to try again", async () => {
  for (const [code, key] of [["plain-text", "tableWinErrPlainText"], ["fence", "tableWinErrFence"],
    ["not-ready", "tableWinErrNotReady"], ["unheard-of", "tableWinErrNotReady"]]) {
    const side = composeSide({ table: TABLE });
    side.fail = code;
    const page = await open(side);
    assert.equal(notice(page), key);
    assertNamed(page);
    side.fail = null;
    await click(page, "tableWinRetry");
    assert.equal(cells(page).length, 9);
    side.fail = code;
    await click(page, "tableWinInsertBelow");
    await click(page, "tableWinOk");
    assert.equal(notice(page), key);
    assert.equal(page.closed, 0);
  }
});

test("an undo in the message after Apply: the next Apply writes everything the window shows", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  await click(page, "tableWinApply");
  const applied = side.table;
  assert.equal(byKey(page, "tableWinApply").disabled, true);
  side.back("v1");
  page.tell({ cs: "tableWin.found", tab: 4, token: "v1" });
  await tick();
  assert.equal(notice(page), "tableWinApplied");
  page.tell({ cs: "tableWin.found", tab: 3, token: "v1" });
  await tick();
  assert.equal(notice(page), "tableWinBack");
  assert.equal(side.table, TABLE);
  await click(page, "tableWinApply");
  assert.equal(side.table, applied);
  assert.equal(notice(page), "tableWinApplied");
});

test("a table that was gone and is back can be applied again", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  page.tell({ cs: "tableWin.gone", tab: 3, what: "table" });
  await tick();
  assert.equal(byKey(page, "tableWinApply").disabled, true);
  page.tell({ cs: "tableWin.found", tab: 3, token: "v1" });
  await tick();
  assert.equal(notice(page), "tableWinBack");
  await click(page, "tableWinApply");
  assert.equal((side.table.match(/<tr/g) ?? []).length, 4);
});

test("a table that is back without changes in the window says nothing", async () => {
  const side = composeSide({ table: TABLE });
  const page = await open(side);
  page.tell({ cs: "tableWin.gone", tab: 3, what: "table" });
  await tick();
  assert.equal(notice(page), "tableWinLostTable");
  page.tell({ cs: "tableWin.found", tab: 3, token: "v1" });
  await tick();
  assert.equal(notice(page), "");
  // a state the window does not know is read
  const other = TABLE.replace("a1", "z9");
  side.edit(other);
  page.tell({ cs: "tableWin.found", tab: 3, token: "v2" });
  await tick();
  assert.equal(cells(page)[0].textContent, "z9");
});

test("why a table cannot be written back is said with a name", async () => {
  for (const [error, key] of [["picture", "tableWinErrPicture"], ["content", "tableWinErrContent"], ["unsettled", "tableWinErrUnsettled"]]) {
    const side = composeSide({ table: TABLE });
    const page = await open(side);
    await click(page, "tableWinInsertBelow");
    side.fail = error;
    side.detail = "Site plan";
    await click(page, "tableWinApply");
    assert.equal(notice(page), `${key} Site plan`);
    assert.equal(side.table, TABLE);
    assert.equal(byKey(page, "tableWinApply").disabled, false);
  }
});

test("a table that is too large is said in a sentence", async () => {
  const wide = `<table><tbody><tr>${"<td>x</td>".repeat(64)}</tr></tbody></table>`;
  const page = await open(composeSide({ table: wide }));
  assert.equal(notice(page), "tableWinErrTooLarge");
  assert.ok(byKey(page, "tableWinRetry"));
});

test("the message is shown cleaned and loads nothing; Apply keeps its addresses", async () => {
  const picture = '<img src="https://example.invalid/logo.png" width="40" height="20" alt="">';
  const side = composeSide({ table: `<table background="https://example.invalid/back.png"><tbody>`
    + `<tr><td id="notice" class="veil" data-i18n="tableWinOk" onclick="x()">${picture}`
    + `<a href="https://example.invalid/page">link</a></td></tr></tbody></table>` });
  const page = await open(side);
  const paper = page.document.querySelector(".paper");
  assert.equal(paper.querySelector("img, [href], [src], [background], [onclick], [id]"), null);
  assert.equal(paper.querySelector(".tw-picture").textContent,
    "\u25a3 40 \u00d7 20 https://example.invalid/logo.png");
  assert.equal(paper.querySelector(".veil, [data-i18n]"), null);
  await click(page, "tableWinInsertBelow");
  await click(page, "tableWinApply");
  assert.match(side.table, /src="https:\/\/example\.invalid\/logo\.png"/);
  assert.match(side.table, /href="https:\/\/example\.invalid\/page"/);
});

test("models are saved, inserted, renamed and deleted", async () => {
  const storage = {};
  const side = composeSide({ table: TABLE });
  const page = await open(side, { storage });
  page.document.querySelector("#tab-styles").click();
  const name = page.document.querySelector("#model-name");
  const list = page.document.querySelector("#models");
  const choose = async (text) => {
    list.value = Array.from(list.options).find((o) => o.textContent === text).value;
    list.dispatchEvent(new page.window.Event("change"));
    await tick();
  };
  name.value = "Prices";
  await click(page, "tableWinModelSave");
  assert.equal(notice(page), "tableWinModelSaved");
  assert.deepEqual(storage.tableModels.map((m) => m.name), ["Prices"]);
  await click(page, "tableWinModelSave");
  await click(page, "tableWinReplace");
  await choose("Prices");
  await click(page, "tableWinModelInsert");
  assert.equal(side.inserted.length, 1);
  assert.equal(cells(page).length, 9);
  name.value = "Offers";
  await click(page, "tableWinModelRename");
  assert.deepEqual(storage.tableModels.map((m) => m.name), ["Offers"]);
  assert.equal(list.selectedOptions[0].textContent, "Offers");
  await click(page, "tableWinModelDelete");
  await click(page, "tableWinDeleteIt");
  assert.deepEqual(storage.tableModels, []);
  assert.deepEqual(page.errors, []);
});

test("what another window saved or deleted meanwhile is not lost and is not brought back", async () => {
  const storage = {};
  const page = await open(composeSide({ table: TABLE }), { storage });
  page.document.querySelector("#tab-styles").click();
  const name = page.document.querySelector("#model-name");
  const list = page.document.querySelector("#models");
  const names = () => Array.from(list.options, (o) => o.textContent);
  name.value = "Mine";
  await click(page, "tableWinModelSave");
  const [mine] = storage.tableModels;
  // the other window, seen by its event
  await page.store({ tableModels: [mine, { id: "o1", name: "Theirs", model: mine.model }] });
  assert.deepEqual(names(), ["Mine", "Theirs"]);
  // and one whose event did not come
  storage.tableModels = [{ id: "o2", name: "Late", model: mine.model }];
  name.value = "Second";
  await click(page, "tableWinModelSave");
  assert.deepEqual(storage.tableModels.map((m) => m.name), ["Late", "Second"]);
  assert.deepEqual(names(), ["Late", "Second"]);
  storage.tableModels = [{ id: "o3", name: "Third", model: mine.model }];
  name.value = "Third";
  await click(page, "tableWinModelSave");
  await click(page, "tableWinKeepIt");
  assert.deepEqual(storage.tableModels.map((m) => m.id), ["o3"]);
  assert.deepEqual(page.errors, []);
});

test("the window opens with a damaged storage, and with none", async () => {
  const storage = { settings: 5, recentColors: { a: 1 },
    tableModels: [{ name: { x: 1 } }, null, { name: "Bad", model: 3 }] };
  const page = await open(composeSide({ table: TABLE }), { storage });
  assert.equal(cells(page).length, 9);
  assert.match(page.document.querySelector("#models-skipped").textContent, /tableWinModelsSkipped 2/);
  const none = await open(composeSide({ table: TABLE }), { broken: true });
  assert.equal(cells(none).length, 9);
  assert.equal(notice(none), "tableWinStoreReadFailed");
  none.document.querySelector("#tab-styles").click();
  none.document.querySelector("#model-name").value = "Mine";
  await click(none, "tableWinModelSave");
  assert.equal(notice(none), "tableWinStoreFailed");
});

test("hidden rows are shown marked, with a sentence", async () => {
  const page = await open(composeSide({ table: TABLE.replace("<tr><td>a2", '<tr hidden=""><td>a2') }));
  assert.deepEqual(Array.from(page.document.querySelectorAll(".tw-hidden"), (c) => c.textContent),
    ["a2", "b2", "c2"]);
  assert.ok(byKey(page, "tableWinHiddenNote"));
  assert.equal(cells(page)[3].getAttribute("aria-describedby"), "hidden-note");
  assert.equal(byKey(await open(composeSide({ table: TABLE })), "tableWinHiddenNote"), undefined);
});

test("Enter on the picker inserts the size that has the keyboard", async () => {
  const side = composeSide();
  const page = await open(side);
  press(page.document.activeElement, "ArrowDown");
  press(page.document.activeElement, "Enter");
  await tick();
  assert.equal((side.inserted[0].match(/<tr/g) ?? []).length, 3);
  assert.equal(page.closed, 1);
});

test("Cancel during a send waits for the answer", async () => {
  for (const fails of [false, true]) {
    const side = composeSide({ table: TABLE });
    const page = await open(side);
    await click(page, "tableWinInsertBelow");
    let answer = null;
    side.wait = new Promise((resolve) => { answer = resolve; });
    byKey(page, "tableWinApply").click();
    byKey(page, "tableWinCancel").click();
    await tick();
    assert.equal(page.closed, 0);
    assert.equal(page.document.querySelector(".dialog"), null);
    if (fails) side.fail = "not-ready";
    answer();
    await tick();
    // applied: nothing to lose; not applied: the writer is asked
    assert.equal(page.closed, fails ? 0 : 1);
    if (fails) {
      side.wait = null;
      await click(page, "tableWinDiscardYes");
      assert.equal(page.closed, 1);
    }
  }
});

test("while the message has not answered the window shows its frame", async () => {
  const side = composeSide({ table: TABLE });
  let answer = null;
  side.wait = new Promise((resolve) => { answer = resolve; });
  const opening = open(side);
  await tick();
  assert.equal(globalThis.document.querySelector("h1").textContent, "tableWinTitle");
  assert.equal(globalThis.document.querySelector("#retry").hidden, true);
  assert.equal(globalThis.document.activeElement.id, "cancel");
  answer();
  assert.equal(cells(await opening).length, 9);
});

test("when the table or the compose window goes away the changes stay in the window", async () => {
  for (const what of ["table", "window"]) {
    const side = composeSide({ table: TABLE });
    const page = await open(side);
    page.tell({ cs: "tableWin.gone", tab: 4, what });
    await click(page, "tableWinInsertBelow");
    assert.equal(byKey(page, "tableWinOk").disabled, false);
    page.tell({ cs: "tableWin.gone", tab: 3, what });
    assert.equal(notice(page), what === "table" ? "tableWinLostTable" : "tableWinLostWindow");
    assert.equal(byKey(page, "tableWinOk").disabled, true);
    assert.equal(byKey(page, "tableWinApply").disabled, true);
    const sent = side.log.length;
    press(cells(page)[0], "Enter");
    await tick();
    assert.equal(side.log.length, sent);
    assert.equal(cells(page).length, 12);
    assert.equal(page.closed, 0);
    assert.equal(Boolean(byKey(page, "tableWinRetry")), what === "table");
  }
  const page = await open(composeSide({ table: TABLE }));
  page.tell({ cs: "tableWin.gone", tab: 3, what: "window" });
  assert.equal(page.closed, 1);
});

test("from a table in a cell the window goes to the outer one", async () => {
  const side = composeSide({ table: TABLE, around: `<table><tr><td>out${TABLE}</td></tr></table>` });
  const page = await open(side);
  await click(page, "tableWinInsertBelow");
  await click(page, "tableWinOuter");
  await click(page, "tableWinDiscardYes");
  assert.deepEqual(side.log.at(-1), { cs: "tableWin.read", token: "v1", outer: true });
  assert.match(cells(page)[0].textContent, /^out/);
  assert.equal(byKey(page, "tableWinOuter"), undefined);
});

test("the window's own close button asks while there are changes, and shortcuts work in Greek", async () => {
  const page = await open(composeSide({ table: TABLE }));
  const unload = () => {
    const event = new page.window.Event("beforeunload", { cancelable: true });
    page.window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(unload(), false);
  await click(page, "tableWinInsertBelow");
  assert.equal(unload(), true);
  press(page.document.body, "ζ", { ctrlKey: true, code: "KeyZ" });
  assert.equal(cells(page).length, 9);
  press(page.document.body, "υ", { ctrlKey: true, code: "KeyY" });
  assert.equal(cells(page).length, 12);
  press(cells(page)[0], "α", { ctrlKey: true, code: "KeyA" });
  assert.equal(selected(page).length, 12);
});

const UNSORTED = "<table><tbody><tr><td>name</td></tr><tr><td>pear</td></tr>"
  + "<tr><td>apple</td></tr><tr><td>fig</td></tr></tbody></table>";

test("Escape closes the sort form and changes nothing, Enter in it sorts", async () => {
  const side = composeSide({ table: UNSORTED });
  const page = await open(side);
  const form = () => page.document.querySelector(".dialog.sort");
  const texts = () => cells(page).map((c) => c.textContent);

  await click(page, "tableWinSort");
  press(page.document.activeElement, "Escape");
  await tick();
  assert.equal(form(), null);
  assert.equal(page.document.querySelector("#apply").disabled, true);
  assert.deepEqual(texts(), ["name", "pear", "apple", "fig"]);
  assert.equal(page.closed, 0);

  await click(page, "tableWinSort");
  page.document.querySelector("#sort-direction-1").value = "desc";
  press(page.document.querySelector("#sort-direction-1"), "Enter");
  await tick();
  assert.equal(form(), null);
  assert.deepEqual(texts(), ["name", "pear", "fig", "apple"]);
  assert.equal(page.closed, 0);
  assert.equal(side.log.filter((m) => m.cs === "tableWin.apply").length, 0);
  assert.deepEqual(page.errors, []);
});

test("Tab goes through the sort form in reading order and stays in it", async () => {
  const page = await open(composeSide({ table: UNSORTED }));
  await click(page, "tableWinSort");
  const at = () => page.document.activeElement.id;
  const order = [1, 2, 3].flatMap((n) => [`sort-column-${n}`, `sort-type-${n}`,
    `sort-direction-${n}`]).concat("sort-format", "sort-header", "sort-ok", "sort-cancel");
  const seen = order.map(() => {
    const id = at();
    press(page.document.activeElement, "Tab");
    return id;
  });
  assert.deepEqual(seen, order);
  assert.equal(at(), "sort-column-1");
  press(page.document.activeElement, "Tab", { shiftKey: true });
  assert.equal(at(), "sort-cancel");
  // the window itself has no order of its own: Tab follows the page
  assert.equal(controls(page).filter((el) => el.tabIndex > 0).length, 0);
});

test("every text of the page has the prefix of the window", () => {
  // the sort form and its report share these texts with the other sort dialog
  const shared = /^tableSort(Value|NoColumn|RowSpan|NumberFormat|DateOrder|Header|Unread)$/;
  const foreign = [...asked].filter((name) => !name.startsWith("tableWin") && !shared.test(name)
    && name !== "decimalMark");
  assert.deepEqual(foreign, []);
});

test("after loading, the one Tab stop of the foot is OK, or Insert for a new table", async () => {
  const stops = (page) => Array.from(page.document.querySelectorAll(".foot button"))
    .filter((b) => !hidden(b) && b.tabIndex === 0).map((b) => b.id);
  assert.deepEqual(stops(await open(composeSide({ table: TABLE }))), ["ok"]);
  assert.deepEqual(stops(await open(composeSide({}), { query: "tab=3&new=1" })), ["insert"]);
});

test("several cells selected in the message are selected in the window", async () => {
  const side = composeSide({ table: TABLE, cell: { row: 0, col: 1 } });
  const send = side.send;
  side.send = async (message) => {
    const answer = await send(message);
    return message.cs === "tableWin.read" ? { ...answer, cellTo: { row: 1, col: 2 } } : answer;
  };
  const page = await open(side);
  assert.deepEqual(selected(page), ["b1", "c1", "b2", "c2"]);
  assert.equal(byKey(page, "tableWinUndo").title, "tableWinUndoKeys");
  assert.equal(byKey(page, "tableWinRedo").title, "tableWinRedoKeys");
});
