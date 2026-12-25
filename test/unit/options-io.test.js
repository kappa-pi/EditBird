/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The section "Export and import settings": what it decides, and the section itself in jsdom.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/style.js";
import "../../src/engine/para.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";
import "../../src/engine/table-models.js";
import "../../src/engine/picture.js";
import "../../src/engine/blocks.js";
import "../../src/ui/shared/settings-io.js";
import "../../src/ui/options/io.js";
import { validSettings } from "../../src/ui/shared/settings.js";

const { CS } = globalThis;
const IO = CS.optionsIo;
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const en = JSON.parse(read("../fixtures/options-io/messages.en.json"));
const el = JSON.parse(read("../fixtures/options-io/messages.el.json"));
const { window } = new JSDOM("");

const text = (table) => (name, subs = []) => (table[name]?.message ?? "").replace(/\$(\d)/g, (all, n) => String(subs[n - 1] ?? ""));
globalThis.messenger = { i18n: { getMessage: text(en), getUILanguage: () => "en" }, runtime: { getURL: (p) => p } };

const style = (id, name, sizePt) => Object.fromEntries(Object.entries(
  CS.style.validate({ id, name, kind: "paragraph", sizePt }).def).filter(([, v]) => v !== null));
const block = (id, name, more = {}) => CS.blocks.validate({ id, name, html: `<p>${name}</p>`, created: 1, changed: 2, ...more }).block;
const border = (name, color = "#808080") => ({ name, border: { width: 0.75, style: "solid", color } });
const store = (...blocks) => ({ version: 1, blocks });
const TRACKER = "<p><img src=\"https://tracker.invalid/open.png\" width=\"1\" height=\"1\">Υπογραφή</p>";

const mine = () => ({
  settings: validSettings({ language: "en" }),
  styles: [style("letter", "Letter", 11), style("keep", "Δικό μου", 9)],
  borderStyles: [border("Thin grey")],
  blocks: store(block("b1", "Greeting", { shortName: "hi" })),
  recentColors: ["#ff0000"],
});
const theirs = () => ({
  settings: validSettings({ language: "el" }),
  styles: [style("letter", "Letter", 14), style("new", "<b>Νέο</b>", 10)],
  borderStyles: [border("Thin grey")],
  blocks: store(block("b9", "Tracked", { html: TRACKER, shortName: "hi" })),
});
const fileOf = (snapshot) => IO.exportOf(snapshot, {}).json;

// storage.local in memory.
function memory(value = {}) {
  const area = {
    value: structuredClone(value),
    writes: [],
    get: async () => structuredClone(area.value),
    set: async (next) => {
      area.writes.push(structuredClone(next));
      Object.assign(area.value, structuredClone(next));
    },
  };
  return area;
}
const fileLike = (content, name = "settings.json", size = content.length) => ({ name, size, text: async () => content });

function transfer(area, content = fileOf(theirs()), more = {}) {
  const saved = [], applied = [];
  const session = IO.createTransfer({
    storage: area, window, download: async (name, json) => saved.push([name, json]), pickFile: async () => fileLike(content),
    now: () => new Date(2026, 0, 5), applied: async (next) => applied.push(next), ...more,
  });
  return { session, saved, applied };
}
const keys = (lines) => lines.map(([key]) => key);

test("the file name has the local date", () => {
  assert.equal(IO.fileName(new Date(2026, 11, 3, 23, 59)), "compose-studio-settings-2026-12-03.json");
});

test("export: the chosen parts, their counts, the file handed to download", async () => {
  const area = memory(mine());
  const { session, saved } = transfer(area);
  await session.refresh();
  assert.deepEqual(session.state.counts, { dropped: 0, settings: 1, styles: 2, borderStyles: 1, blocks: 1 });
  await session.exportNow({ blocks: false, settings: false });
  assert.equal(saved[0][0], "compose-studio-settings-2026-01-05.json");
  assert.deepEqual(Object.keys(JSON.parse(saved[0][1]).parts), ["styles", "borderStyles"]);
  assert.deepEqual(session.state.status.slice(1), [["optionsIoCount", { key: "settingsIoPartStyles" }, 2],
    ["optionsIoCount", { key: "settingsIoPartBorderStyles" }, 1]]);
  assert.equal(area.writes.length, 0);

  const empty = transfer(memory({ recentColors: [] }));
  await empty.session.exportNow({});
  assert.deepEqual([keys(empty.session.state.status), empty.saved.length], [["optionsIoNothing"], 0]);

  const broken = transfer(memory({ styles: [{ id: 3 }, style("a", "A", 9)] }), "", { download: async () => { throw new Error("no"); } });
  await broken.session.exportNow({});
  assert.deepEqual(keys(broken.session.state.status), ["optionsIoExportFailed"]);
});

test("a style with line spacing is exported and imported (engine/para.js)", async () => {
  const spaced = { ...style("wide", "Wide", 11), lineSpacing: 1.5 };
  const area = memory({});
  const { session } = transfer(area, fileOf({ styles: [spaced] }));
  await session.choose();
  await session.doImport();
  assert.equal(area.value.styles[0].lineSpacing, 1.5);
});

test("a file is shown before anything is written: new, same name, addresses", async () => {
  const area = memory(mine());
  const { session } = transfer(area);
  await session.choose();
  const { view, preview } = session.state;
  assert.equal(view, "preview");
  assert.equal(area.writes.length, 0);
  const { parts } = preview.report;
  assert.deepEqual([parts.styles.added, parts.styles.kept, parts.borderStyles.same, parts.blocks.added, parts.blocks.changed],
    [1, 1, 1, 1, 1]);
  assert.deepEqual(parts.blocks.remote[0].addresses, ["https://tracker.invalid/open.png"]);
  assert.deepEqual(preview.conflicts.styles.map((c) => [c.mine.name, c.theirs.name, c.choice]), [["Letter", "Letter", "keep"]]);
  assert.ok(keys(IO.linesOf(parts.blocks)).includes("settingsIoLostShortName"));
});

test("Import writes what CS.settingsIo answers; keep is the default", async () => {
  const area = memory(mine());
  const { session, applied } = transfer(area);
  assert.equal(await session.doImport(), false, "nothing without a file");
  await session.choose();
  await session.doImport();
  assert.equal(session.state.view, "done");
  assert.deepEqual(keys(session.state.status), ["optionsIoDone"]);
  assert.equal(area.writes.length, 1);
  assert.equal(applied.length, 1);
  assert.equal(area.value.styles.find((s) => s.name === "Letter").sizePt, 11);
  assert.equal(area.value.styles.length, 3);
  assert.equal(area.value.blocks.blocks.length, 2);
  assert.equal(area.value.blocks.blocks[1].shortName, "");
  assert.deepEqual(area.value.recentColors, ["#ff0000"]);
  assert.equal(await session.doImport(), false, "not twice");
});

test("the choices: per entry, for all, keep both, replace, skip", async () => {
  const area = memory(mine());
  const { session } = transfer(area);
  await session.choose();
  const [conflict] = session.state.preview.conflicts.styles;
  assert.equal(session.setChoice("styles", conflict.index, "both"), true);
  await session.flush();
  assert.equal(session.state.preview.report.parts.styles.added, 2);
  session.setChoice("styles", null, "replace");
  session.setMode("borderStyles", "replace");
  session.setMode("settings", "skip");
  session.setMode("blocks", "skip");
  assert.equal(session.setMode("blocks", "destroy"), false);
  assert.equal(session.setChoice("styles", null, "destroy"), false);
  // Import takes the choices also when the preview was not made again yet
  await session.doImport();
  assert.deepEqual(Object.keys(area.writes[0]).sort(), ["borderStyles", "styles"]);
  assert.equal(area.value.styles.find((s) => s.name === "Letter").sizePt, 14);
  assert.equal(area.value.styles.find((s) => s.name === "Δικό μου").sizePt, 9, "an entry that was not asked about stays");
  assert.equal(session.state.result.parts.styles.replaced, 1);
});

test("replace says what goes before it goes", async () => {
  const area = memory(mine());
  const { session } = transfer(area);
  await session.choose();
  session.setMode("styles", "replace");
  await session.flush();
  assert.equal(session.state.preview.report.parts.styles.removed, 1);
  assert.ok(keys(IO.linesOf(session.state.preview.report.parts.styles)).includes("settingsIoRemoved"));
  assert.equal(area.writes.length, 0);
});

test("a part that does not fit is not written, the others are, and the choice stays open", async () => {
  const html = `<p>${"a".repeat(200000)}</p>`;
  const many = (prefix, n) => store(...Array.from({ length: n }, (unused, i) => block(`${prefix}${i}`, `${prefix} ${i}`, { html })));
  const full = many("m", 100);
  const incoming = many("t", 80);
  incoming.blocks[0] = { ...incoming.blocks[0], id: "m0", name: "m 0" };
  const area = memory({ blocks: full });
  const { session } = transfer(area, fileOf({ blocks: incoming, borderStyles: [border("Blue", "#0000ff")] }));
  await session.choose();
  const found = session.state.preview.report.parts.blocks;
  if (found.error) {
    assert.equal(found.error, "store-full");
    assert.deepEqual(keys(IO.linesOf(found)), ["settingsIoStoreFull"]);
  }
  await session.doImport();
  assert.deepEqual(Object.keys(area.writes[0]), found.error ? ["borderStyles"] : ["borderStyles", "blocks"]);
  assert.equal(found.error, "store-full", "the test needs a store that overflows");
  assert.equal(area.value.blocks.blocks.length, 100);
});

test("a refused file says why and nothing is offered", async () => {
  for (const [content, key] of [["{", "settingsIoNotJson"], ["{}", "settingsIoNotSettings"],
    [JSON.stringify({ format: "compose-studio-settings", version: 2, parts: {} }), "settingsIoNewerVersion"],
    [JSON.stringify({ format: "compose-studio-settings", version: 1, parts: { other: 1 } }), "optionsIoEmptyFile"]]) {
    const area = memory(mine());
    const { session } = transfer(area, content);
    await session.choose();
    assert.equal(session.state.view, "idle", content);
    assert.equal(session.state.status[0][0], key, content);
    assert.equal(await session.doImport(), false);
    assert.equal(area.writes.length, 0);
  }
  const huge = transfer(memory(), "", { pickFile: async () => ({ name: "x", size: 1e9, text: () => assert.fail("not read") }) });
  await huge.session.choose();
  assert.deepEqual(keys(huge.session.state.status), ["settingsIoTooLarge"]);
  const unreadable = transfer(memory(), "", { pickFile: async () => ({ name: "x", size: 1, text: async () => { throw new Error("no"); } }) });
  await unreadable.session.choose();
  assert.deepEqual(keys(unreadable.session.state.status), ["settingsIoNotText"]);
  const none = transfer(memory(), "", { pickFile: async () => null });
  assert.equal(await none.session.choose(), false);
});

test("settings that changed meanwhile are not written over; the choices for them go", async () => {
  const area = memory(mine());
  const { session } = transfer(area);
  await session.choose();
  session.setChoice("styles", null, "replace");
  await session.flush();
  area.value.styles[0] = style("letter", "Letter", 20);
  area.value.recentColors = ["#000000"];
  await session.doImport();
  assert.equal(area.writes.length, 0);
  assert.deepEqual(keys(session.state.status), ["optionsIoChangedMeanwhile"]);
  assert.equal(session.state.view, "preview");
  assert.equal(session.state.preview.conflicts.styles[0].choice, "keep");
  await session.doImport();
  assert.equal(area.value.styles[0].sizePt, 20);
});

test("storage that cannot be read or written is said; nothing is lost", async () => {
  const area = memory(mine());
  area.set = async () => { throw new Error("quota"); };
  const { session, applied } = transfer(area);
  await session.choose();
  await session.doImport();
  assert.deepEqual([keys(session.state.status), session.state.view, applied.length], [["optionsIoSaveFailed"], "preview", 0]);
  const deaf = transfer({ get: async () => { throw new Error("x"); } });
  await deaf.session.choose();
  assert.deepEqual(keys(deaf.session.state.status), ["optionsIoReadFailed"]);
});

test("what is stored is read once more directly before the write", async () => {
  const area = memory(mine());
  const get = area.get;
  let reads = 0, change = 0;
  area.get = async () => {
    reads += 1;
    // Another window writes after the second read of "Import" has been asked for.
    if (reads === change) area.value.styles = [style("letter", "Letter", 30)];
    return get.call(area);
  };
  const { session } = transfer(area);
  await session.choose();
  change = reads + 2;
  await session.doImport();
  assert.equal(area.writes.length, 0);
  assert.deepEqual(keys(session.state.status), ["optionsIoChangedMeanwhile"]);
  assert.equal(session.state.view, "preview");
  assert.equal(area.value.styles[0].sizePt, 30);
});

test("an entry that is left out is named with the reason", async () => {
  const area = memory(mine());
  const bad = { name: "<img src=x onerror=alert(1)>", border: { width: "wide" } };
  const nameless = { border: null };
  const { session } = transfer(area, JSON.stringify({
    format: JSON.parse(fileOf(theirs())).format, version: 1,
    parts: {
      settings: { language: "el", pasteWord: "nonsense" },
      borderStyles: [border("Blue", "#0000ff"), bad, nameless],
      blocks: store(block("b1", "One"), block("b1", "Two")),
    },
  }));
  await session.choose();
  const { parts } = session.state.preview.report;
  assert.deepEqual(parts.borderStyles.refused, [{ name: bad.name, reason: "invalid" }, { name: "", reason: "invalid" }]);
  assert.deepEqual(parts.blocks.refused, [{ name: "Two", reason: "same-id" }]);
  assert.deepEqual(parts.settings.refused, [{ name: "pasteWord", reason: "option" }]);
  assert.deepEqual(IO.linesOf(parts.blocks).filter(([k]) => k.startsWith("optionsIoRefused")),
    [["optionsIoRefused"], ["optionsIoRefusedSameId", "Two"]]);
});

test("no more than 100 entries of a part are named, and the rest are counted", async () => {
  const many = Array.from({ length: 150 }, (unused, i) => ({ name: `n${i}`.padEnd(200, "x") }));
  const { session } = transfer(memory(mine()), JSON.stringify({
    format: JSON.parse(fileOf(theirs())).format, version: 1,
    parts: { borderStyles: [border("Blue", "#0000ff"), ...many] },
  }));
  await session.choose();
  const found = session.state.preview.report.parts.borderStyles;
  assert.equal(found.dropped, 150);
  assert.equal(found.refused.length, 100);
  assert.equal(found.refused[0].name.length, 100);
  assert.deepEqual(IO.linesOf(found).at(-1), ["optionsIoRefusedMore", 50]);
});

// ---- the section in jsdom ------------------------------------------------------

async function section(area, content = fileOf(theirs()), language = "en") {
  const dom = new JSDOM("<!doctype html><body><select id=\"language\"><option value=\"en\"></option><option value=\"el\"></option></select><div></div></body>");
  const doc = dom.window.document;
  globalThis.document = doc;
  globalThis.messenger.i18n = { getMessage: text(language === "el" ? el : en), getUILanguage: () => language };
  // The texts of a chosen language are read from the add-on.
  globalThis.fetch = async (path) => ({ json: async () => (String(path).includes("/el/") ? el : en) });
  const saved = [];
  const mounted = IO.mount(doc.querySelector("div"), {
    storage: area, download: async (name, json) => saved.push([name, json]), pickFile: async () => fileLike(content),
    now: () => new Date(2026, 0, 5),
    applied: undefined,
  });
  await mounted.ready;
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const $ = (s) => doc.querySelector(s);
  const $$ = (s) => [...doc.querySelectorAll(s)];
  const press = (target, name) => {
    const event = new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  const change = async (element, value) => {
    element.value = value;
    element.dispatchEvent(new dom.window.Event("change"));
    await mounted.session.flush();
  };
  return { dom, doc, $, $$, press, change, settle, saved, ...mounted };
}

function checkControls(page) {
  for (const control of page.$$("section button, section input, section select")) {
    const name = control.getAttribute("aria-label") ?? (control.localName === "button"
      ? control.textContent : control.closest("label")?.textContent);
    assert.ok(name?.trim(), control.outerHTML);
    assert.notEqual(control.getAttribute("tabindex") === "-1" && !control.closest("[role=toolbar]"), true);
  }
  for (const row of page.$$("[role=toolbar]")) {
    assert.ok(row.getAttribute("aria-label"));
    if (row.closest("[hidden]")) continue;
    const buttons = [...row.querySelectorAll("button")];
    assert.equal(buttons.filter((b) => b.tabIndex === 0).length, 1);
    buttons[0].focus();
    const reached = new Set();
    for (let i = 0; i < buttons.length; i += 1) {
      reached.add(page.doc.activeElement);
      page.press(page.doc.activeElement, "ArrowRight");
    }
    assert.equal(reached.size, buttons.length, row.outerHTML);
  }
}

test("the section: export with its counts, the preview, the import and its result", async () => {
  const area = memory(mine());
  const page = await section(area);
  assert.equal(page.$("h2").textContent, en.optionsIoTitle.message);
  assert.deepEqual(page.$$(".export .count").map((c) => c.textContent), ["", "(2)", "(0)", "(0)", "(1)", "(1)"]);
  assert.deepEqual(page.$$(".export input").map((i) => i.disabled), [false, false, true, true, false, false]);
  assert.match(page.$(".file-name").textContent, /compose-studio-settings-2026-01-05\.json/);
  checkControls(page);
  page.$(".export input[data-part=blocks]").checked = false;
  page.press(page.$(".export input[data-part=styles]"), "Enter");
  await page.settle();
  assert.deepEqual(Object.keys(JSON.parse(page.saved[0][1]).parts), ["settings", "styles", "borderStyles"]);
  assert.match(page.$(".status").textContent, /compose-studio-settings-2026-01-05\.json.*Text styles: 2/);

  page.$("[data-do=choose]").click();
  await page.settle();
  assert.equal(area.writes.length, 0);
  assert.deepEqual(page.$$(".preview fieldset").map((f) => f.dataset.part), ["settings", "styles", "borderStyles", "blocks"]);
  assert.deepEqual(page.$$(".addresses li").map((li) => li.textContent), ["https://tracker.invalid/open.png"]);
  assert.equal(page.$$("section img, section b, section a[href]").length, 0, "names and addresses are text");
  assert.ok(page.$(".preview").textContent.includes("Yours: \"Letter\". In the file: \"Letter\"."));
  checkControls(page);

  const one = page.$("select[data-id^=\"one:styles\"]");
  one.focus();
  await page.change(one, "both");
  assert.equal(page.doc.activeElement.dataset.id, one.dataset.id, "the list keeps the keyboard");
  assert.equal(page.$("select[data-id=\"all:styles\"]").value, "both");
  await page.change(page.$("select[data-id=\"all:styles\"]"), "keep");
  await page.change(page.$("select[data-id=\"mode:settings\"]"), "replace");

  page.$("[data-do=import]").click();
  await page.settle();
  assert.equal(area.writes.length, 1);
  assert.equal(page.$("#language").value, "el", "the page shows the imported settings");
  assert.ok(page.$$(".preview [data-part=styles] p").length > 0);
  assert.match(page.$(".preview").textContent, /Προστέθηκαν 1/, "in the imported language");
  assert.equal(page.$("h2").textContent, el.optionsIoTitle.message);
  assert.equal(page.$$(".preview button").length, 0);
});

test("the section: Escape asks before choices go; Enter does not import from a list", async () => {
  const area = memory(mine());
  const page = await section(area);
  page.$("[data-do=choose]").click();
  await page.settle();
  // nothing chosen yet: Escape drops the file without a question
  page.press(page.$("[data-do=cancel]"), "Escape");
  assert.equal(page.$$(".preview *").length, 0);
  assert.equal(page.doc.activeElement, page.$("[data-do=choose]"));

  page.$("[data-do=choose]").click();
  await page.settle();
  await page.change(page.$("select[data-id=\"mode:blocks\"]"), "skip");
  page.press(page.$("select[data-id=\"mode:blocks\"]"), "Enter");
  await page.settle();
  assert.equal(area.writes.length, 0);
  page.press(page.$("select[data-id=\"mode:blocks\"]"), "Escape");
  assert.equal(page.$(".discard").hidden, false);
  assert.equal(page.doc.activeElement, page.$("[data-do=back]"));
  checkControls(page);
  page.press(page.$("[data-do=back]"), "Escape");
  assert.equal(page.$(".discard").hidden, true);
  assert.equal(page.session.state.view, "preview");
  page.$("[data-do=cancel]").click();
  page.$("[data-do=discard]").click();
  assert.equal(page.session.state.view, "idle");
  assert.equal(area.writes.length, 0);

  page.$("[data-do=choose]").click();
  await page.settle();
  page.press(page.$(".preview h3"), "Enter");
  await page.settle();
  assert.equal(area.writes.length, 0, "Enter outside the buttons of the preview does not import");
  page.$("[data-do=import]").click();
  await page.settle();
  assert.equal(area.writes.length, 1);
});

test("the section says that it is working before it reads much text", async () => {
  const area = memory(mine());
  const page = await section(area, `${fileOf(theirs())}${" ".repeat(1100000)}`);
  const said = [];
  const spot = page.$(".working");
  const seen = new page.dom.window.MutationObserver(() => said.push(spot.textContent));
  seen.observe(spot, { childList: true });
  await page.session.choose();
  await page.settle();
  seen.disconnect();
  assert.equal(said[0], en.optionsIoWorking.message);
  assert.equal(spot.textContent, "");
  assert.equal(page.session.state.view, "preview");
});

test("the section: a refused file shows the engine's sentence, in Greek", async () => {
  const area = memory({ settings: validSettings({}) });
  const page = await section(area, "not a file", "el");
  page.$("[data-do=choose]").click();
  await page.settle();
  assert.equal(page.$(".status").textContent, el.settingsIoNotJson.message);
  assert.equal(page.$("h2").textContent, el.optionsIoTitle.message);
});

test("the section without what it is handed: the browser's own download and file dialog", async () => {
  const dom = new JSDOM("<!doctype html><body><div></div></body>", { url: "https://extension.invalid/" });
  const { window: view } = dom;
  globalThis.document = view.document;
  globalThis.messenger.i18n = { getMessage: text(en), getUILanguage: () => "en" };
  const clicked = [];
  view.URL.createObjectURL = () => "blob:x";
  view.URL.revokeObjectURL = () => {};
  view.HTMLAnchorElement.prototype.click = function () { clicked.push(this.download); };
  view.HTMLInputElement.prototype.showPicker = undefined;
  const click = view.HTMLInputElement.prototype.click;
  view.HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return click.call(this);
    clicked.push("file");
    this.dispatchEvent(new view.Event("cancel"));
    return undefined;
  };
  globalThis.messenger.storage = { local: memory(mine()) };
  const mounted = IO.mount(view.document.querySelector("div"));
  await mounted.ready;
  await mounted.session.exportNow({});
  await mounted.session.choose();
  assert.match(clicked[0], /^compose-studio-settings-\d{4}-\d\d-\d\d\.json$/);
  assert.equal(clicked[1], "file");
});

test("every text the section and the window name exists in both languages", () => {
  for (const [table, other] of [[en, el]]) assert.deepEqual(Object.keys(other), Object.keys(table));
  const source = read("../../src/ui/options/io.js");
  for (const [name] of source.matchAll(/\b(?:settingsIo|optionsIo)[A-Z][A-Za-z]+/g)) {
    if (name === "optionsIo") continue;
    assert.ok(en[name], name);
  }
  assert.doesNotMatch(source + read("../../src/ui/options/io.css"), /innerHTML|insertAdjacentHTML|outerHTML|new Function|\beval\(|\bfetch\(|url\(/);
});

test("10,000 broken files: nothing throws, nothing is written", async () => {
  const good = fileOf(theirs());
  let seed = 5;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const current = mine();
  let refused = 0;
  for (let i = 0; i < 10000; i += 1) {
    let content = good;
    for (let k = random(4) + 1; k > 0; k -= 1) {
      const at = random(content.length);
      content = content.slice(0, at) + ["", "\"", "{", "}", "1", "null", ",", "<img>", "\\"][random(9)] + content.slice(at + random(12));
    }
    const { report } = IO.dryRun(content, current, { window });
    if (!report.ok) refused += 1;
    else for (const found of Object.values(report.parts)) IO.linesOf(found);
  }
  assert.ok(refused > 1000 && refused < 10000, String(refused));
});
