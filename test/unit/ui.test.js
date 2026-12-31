/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The pure parts of the panel, the menu, the shortcuts and the texts.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { ACTIONS, MENU, PIN, TITLES } from "../../src/ui/shared/actions.js";
import { BOUNDS, DEFAULTS, addRecent, validBounds, validRecent, validSettings, validBorderStyles } from "../../src/ui/shared/settings.js";
import { FONTS, SIZES, follower, lineChoice, needsMark, parseColor, parseNumber, pressed, sentences, showNumber } from "../../src/ui/shared/view.js";

import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/check.js";
import "../../src/engine/check-report.js";

const { CS } = globalThis;
const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const en = JSON.parse(read("_locales/en/messages.json"));
const el = JSON.parse(read("_locales/el/messages.json"));
const UI = ["background.js", "ui/panel/panel.js", "ui/panel/styles-tab.js", "ui/panel/lists-tab.js", "ui/options/options.js", "ui/send/send.js",
  "ui/panel/table-group.js", "ui/table-window-host.js", "ui/options/io.js", "ui/check/check.js", "ui/check/model.js",
  "ui/panel/check-group.js", "ui/check-window-host.js", "ui/panel/layout.js",
  ...readdirSync(new URL("../../src/ui/shared/", import.meta.url)).map((f) => `ui/shared/${f}`)];
// The picture window. form.js reads the outerHTML of an element it hands to the sanitiser, so it is not
// among the files that must not name it; its texts are checked with the others.
const PICTURE = readdirSync(new URL("../../src/ui/picture/", import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => `ui/picture/${f}`);
UI.push(...PICTURE.filter((path) => path !== "ui/picture/form.js"));
// The files of the table window. They read the outerHTML of a table and must not write any.
const TABLE_UI = readdirSync(new URL("../../src/ui/table/", import.meta.url)).filter((f) => f.endsWith(".js"))
  .map((f) => `ui/table/${f}`);
// The Quick Parts window. model.js reads the HTML of documents that load nothing, so for these the
// check is that none of them writes HTML.
const LIBRARY = ["ui/library/library.js", "ui/library/model.js", "ui/library/link.js", "ui/library/background.js"];
// The HTML source window: it shows the text of a message, so none of its files writes HTML either.
const SOURCE = ["ui/source/source.js", "ui/source/flow.js", "ui/source/model.js", "ui/source/editor.js", "ui/source/background.js"];

test("settings are checked when read", () => {
  assert.deepEqual(validSettings(undefined), DEFAULTS);
  assert.deepEqual(validSettings({ language: "el", open: "window", other: 1 }), { ...DEFAULTS, language: "el", open: "window" });
  assert.deepEqual(validSettings({ pasteWord: "text", pasteExcel: "merge", pasteOther: "keep" }),
    { ...DEFAULTS, pasteWord: "text", pasteExcel: "merge", pasteOther: "keep" });
  assert.deepEqual(validSettings({ pasteWord: "plain", pasteExcel: null }), DEFAULTS);
  assert.deepEqual(validSettings({ language: "fr", open: 5 }), DEFAULTS);
});

test("the bounds of the pinned window are checked when read", () => {
  assert.deepEqual(validBounds(null), BOUNDS);
  assert.deepEqual(validBounds({ left: -1200, top: 40, width: 420, height: 800 }), { left: -1200, top: 40, width: 420, height: 800 });
  assert.deepEqual(validBounds({ left: 10, width: 9000, height: "8" }), BOUNDS);
});

test("recent colours: checked, newest first, each once, eight at most", () => {
  assert.deepEqual(validRecent("#000000"), []);
  assert.deepEqual(validRecent(["#ff0000", "red", "#FF0000", 3, "#ff0000"]), ["#ff0000"]);
  assert.deepEqual(addRecent(["#000000", "#ff0000"], "#FF0000"), ["#ff0000", "#000000"]);
  const many = ["#000001", "#000002", "#000003", "#000004", "#000005", "#000006", "#000007", "#000008"];
  assert.deepEqual(addRecent(many, "#000009"), ["#000009", ...many.slice(0, 7)]);
});

test("typed numbers and colours", () => {
  for (const [text, value] of [["12", 12], ["10,5", 10.5], [" 10.5 pt ", 10.5], ["-18", -18], [".5", 0.5], ["12,5 στ.", 12.5], ["9στ", 9]]) {
    assert.equal(parseNumber(text), value, text);
  }
  for (const text of ["", "a", "1.2.3", "12px", null]) assert.ok(Number.isNaN(parseNumber(text)), String(text));
  assert.equal(showNumber(10.5), "10.5");
  assert.equal(showNumber(1.149999), "1.15");
  assert.equal(showNumber(null), "");
  assert.equal(showNumber(12.75, ","), "12,75");
  assert.equal(parseColor("FF00aa"), "#ff00aa");
  assert.equal(parseColor(" #123456 "), "#123456");
  assert.equal(parseColor("#fff"), null);
  assert.equal(parseColor("auto"), null);
});

test("the state on screen", () => {
  assert.equal(pressed(true), "true");
  assert.equal(pressed(false), "false");
  assert.equal(pressed(null), "mixed");
  assert.equal(pressed(undefined), "false");
  assert.deepEqual(lineChoice("normal"), { choice: "normal", exact: "" });
  assert.deepEqual(lineChoice({ multiple: 1.5 }), { choice: "1.5", exact: "" });
  assert.deepEqual(lineChoice({ exactPt: 18 }), { choice: "exact", exact: "18" });
  assert.deepEqual(lineChoice({ multiple: 1.15 }, ","), { choice: "1.15", exact: "" });
  assert.deepEqual(lineChoice({ exactPt: 13.5 }, ","), { choice: "exact", exact: "13,5" });
  assert.deepEqual(lineChoice(null), { choice: "", exact: "" });
});

const ERROR_CODES = ["fence", "not-applied", "plain-text", "not-ready", "bad-argument", "command-failed", "not-restored",
  "no-selection", "no-block", "no-clip", "not-pasted", "hidden-style"];

test("the mark on the button is for a failure and for what is visibly missing", () => {
  const ok = (...warnings) => needsMark({ ok: true, steps: 1, notice: null, warnings });
  assert.equal(needsMark(null), false);
  assert.equal(ok(), false);
  assert.equal(needsMark({ ok: true, steps: 1, notice: null }), false);
  assert.equal(needsMark({ ok: false, steps: 0, error: "no-clip" }), true);
  assert.equal(needsMark({ ok: true, steps: 1, notice: "fence" }), true);
  for (const id of ["content-removed", "hidden-removed", "picture-replaced", "picture-unsized", "border-removed", "html-size", "lists-typed"]) {
    assert.equal(ok(id), false, id);
  }
  for (const id of ["empty", "fallback", "text-only", "too-deep", "clip-cut", "picture-missing"]) assert.equal(ok("content-removed", id), true, id);
});

test("an answer becomes sentences that exist in both languages", () => {
  assert.deepEqual(sentences(null), []);
  assert.deepEqual(sentences({ ok: true, steps: 1, notice: null }), []);
  assert.deepEqual(sentences({ ok: true, steps: 1, notice: "block-format" }), [["noticeBlockFormat", 1]]);
  assert.deepEqual(sentences({ ok: false, steps: 2, error: "fence" }), [["errorFence"], ["noticePartial", 2]]);
  assert.deepEqual(sentences({ ok: false, steps: 0, error: "something new" }), [["errorException"]]);
  const codes = ["fence", "block-format", "not-applied", "plain-text", "not-ready", "bad-argument", "command-failed",
    "not-restored", "lists-typed", "clip-cut", "no-selection", "no-block", "no-clip", "empty", "fallback", "hidden-removed",
    "picture-replaced", "picture-missing", "picture-unsized", "border-removed", "content-removed", "html-size",
    "too-deep", "text-only", "not-pasted", "exception"];
  for (const code of codes) {
    const found = [...sentences({ ok: false, steps: 0, error: code }), ...sentences({ ok: true, steps: 0, notice: code })];
    assert.ok(found.length, code);
    for (const [name] of found) assert.ok(en[name] && el[name], name);
    if (ERROR_CODES.includes(code)) {
      assert.ok(found.some(([name]) => name !== "errorException"), code);
    }
  }
});

test("the pinned window follows the compose window that had the focus last", () => {
  const f = follower([1, 2]);
  assert.equal(f.current(), 2);
  f.focus(1);
  assert.equal(f.current(), 1);
  f.remove(1);
  assert.equal(f.current(), 2);
  f.remove(2);
  assert.equal(f.current(), null);
});

const commands = (context = vm.createContext({ CS: {} })) => {
  vm.runInContext(read("compose/commands.js"), context);
  vm.runInContext(read("compose/paste-hook.js"), context);
  vm.runInContext(read("compose/painter.js"), context);
  vm.runInContext(read("compose/picture.js"), context);
  vm.runInContext(read("compose/picture-window.js"), context);
  vm.runInContext(read("compose/styles.js"), context);
  vm.runInContext(read("compose/lists.js"), context);
  vm.runInContext(read("compose/table-window.js"), context);
  vm.runInContext(read("compose/library-window.js"), context);
  vm.runInContext(read("compose/check-window.js"), context);
  vm.runInContext(read("compose/source-window.js"), context);
  return context.CS.commands;
};

// Both the mail program and the background page put the scripts into a window that opens while the add-on starts.
test("compose scripts that are put in twice keep every command and the kind of the window", () => {
  const context = vm.createContext({ CS: {} }), once = commands(context);
  once.setPlainText(false);
  const twice = commands(context);
  for (const id of ["font.bold", "painter.pick", "picture.border", "picture.window", "paste.next", "style.apply", "list.bullets",
    "table.window", "blocks.window", "check.window", "source.window"]) assert.ok(twice.has(id), id);
  assert.equal(twice.isPlainText(), false);
});

test("a message that meets the background page going to rest is sent again, any other error is not", async () => {
  const LOST = "Could not establish connection. Receiving end does not exist.";
  const tried = async (errors) => {
    const sent = [], left = [...errors];
    const sendMessage = async (message) => {
      sent.push(message);
      if (left.length) throw new Error(left.shift());
      return "an answer";
    };
    const context = vm.createContext({ CS: {}, console: { error() {} }, setTimeout: (f) => setTimeout(f, 0), browser: { runtime: { sendMessage } } });
    vm.runInContext(read("compose/commands.js"), context);
    const got = await context.CS.commands.send({ cs: "x" }).catch((e) => e.message);
    left.splice(0, left.length, ...errors);
    await context.CS.commands.say({ ok: true });
    return [got, sent.map((m) => m.cs).join()];
  };
  assert.deepEqual(await tried([]), ["an answer", "x,report"]);
  assert.deepEqual(await tried([LOST]), ["an answer", "x,x,report,report"]);
  assert.deepEqual(await tried([LOST, LOST, LOST]), [LOST, "x,x,x,report,report,report"]);
  assert.deepEqual(await tried(["another"]), ["another", "x,report"]);
});

test("every action runs a command that exists and has a title", () => {
  const known = commands();
  for (const [name, [id]] of Object.entries(ACTIONS)) {
    assert.ok(known.has(id), `${name}: ${id}`);
    assert.ok(en[TITLES[name]], `title of ${name}`);
  }
  const panel = [...read("ui/panel/panel.js").matchAll(/"((?:font|para|insert|message|paste|painter|picture)\.[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(panel.length > 15);
  for (const id of panel) assert.ok(known.has(id), id);
  const entries = [];
  const walk = (entry) => {
    if (typeof entry === "string") entries.push(entry);
    else {
      assert.ok(en[entry.title] && el[entry.title], entry.title);
      entry.items.forEach(walk);
    }
  };
  MENU.forEach(walk);
  assert.equal(new Set(entries).size, entries.length);
  for (const name of entries) assert.ok(name === PIN || ACTIONS[name], name);
});

test("every shortcut names an action and takes Alt+Shift and a letter of its own", () => {
  const keys = Object.values(manifest.commands).map((c) => c.suggested_key.default);
  assert.equal(new Set(keys).size, keys.length);
  // (Word's own key for Normal, and the digits for the headings)
  for (const k of keys) assert.match(k, /^(Alt\+Shift\+[A-Z0-9]|Ctrl\+Shift\+N)$/);
  // Alt+Shift and the access key of a menu of the compose window opens that menu instead (English program:
  // File, Edit, View, Insert, Format, Options, Security, Tools, Help)
  for (const k of keys) assert.ok(!"FEVIOPCTH".includes(k.at(-1)), `${k} is the access key of a menu`);
  for (const name of Object.keys(manifest.commands)) {
    assert.ok(name === "_execute_compose_action" || name === PIN || ACTIONS[name], name);
  }
});

test("both languages have the same texts, and every text that is named exists", () => {
  assert.deepEqual(Object.keys(el), Object.keys(en));
  for (const table of [en, el]) {
    for (const [name, value] of Object.entries(table)) {
      assert.match(name, /^[A-Za-z0-9_]+$/);
      assert.ok(value.message.trim(), name);
    }
  }
  const pages = read("ui/options/options.html") + read("ui/send/send.html") + read("ui/picture/picture.html")
    + read("ui/table/table.html") + read("ui/library/library.html") + read("ui/check/check.html") + read("ui/source/source.html");
  const named = new Set([...JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g),
    ...pages.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1]));
  const code = [...UI, "ui/picture/form.js", ...TABLE_UI, ...LIBRARY, ...SOURCE].map(read).join("\n");
  for (const m of code.matchAll(/(?:msg\(|word\(|"data-i18n": )"(\w+)"/g)) named.add(m[1]);
  // These hand the name of a text on, in a list or an array: every name that stands in them counts.
  const handed = [...["check", "source"].flatMap((dir) => readdirSync(new URL(`../../src/ui/${dir}/`, import.meta.url))
    .filter((f) => f.endsWith(".js")).map((f) => `ui/${dir}/${f}`)), "ui/options/io.js"];
  for (const path of handed) {
    const found = [...read(path).matchAll(/["'`]((?:checkReport|checkWin|sourceWin|libraryWin|optionsIo|settingsIo)[A-Z]\w*)["'`]/g)].map((m) => m[1]);
    for (const name of found) assert.ok(en[name] && el[name], `${name} in ${path}`);
    for (const name of found) named.add(name);
  }
  for (const name of named) assert.ok(en[name], name);
  // no text that nothing names: the whole name stands in a source file, or its stem does
  const all = code + pages + JSON.stringify(manifest) + read("engine/table-sort.js") + read("engine/check-report.js");
  // the sentence of a finding is named after its kind
  const findings = new Set(CS.checkReport.ids().map(CS.checkReport.keyOf));
  for (const name of Object.keys(en)) {
    if (findings.has(name)) continue;
    const stem = name.match(/^(glyph_|case_|pictureLine_)/)?.[1] ?? (/^align[A-Z]/.test(name) ? "`align$" : null)
      ?? (/^tableWinColor/.test(name) ? "`tableWin${name" : null);
    assert.ok(all.includes(stem ?? name), `${name} is not used`);
  }
});

test("lists of the panel are those of the commands", () => {
  const rules = read("engine/output-rules.js"), char = read("engine/char.js");
  for (const name of FONTS) assert.ok(rules.includes(name), name);
  assert.ok(char.includes(SIZES.join(", ")));
});

test("no unsafe way to build a page", () => {
  for (const path of UI) assert.doesNotMatch(read(path), /innerHTML|insertAdjacentHTML|outerHTML|new Function|\beval\(/, path);
  for (const path of TABLE_UI) assert.doesNotMatch(read(path), /(inner|outer)HTML\s*\+?=[^=]|insertAdjacentHTML|new Function|\beval\(/, path);
  for (const path of [...LIBRARY, ...SOURCE]) assert.doesNotMatch(read(path), /(inner|outer)HTML\s*\+?=[^=]|insertAdjacentHTML|new Function|\beval\(/, path);
});

test("saved borders of pictures are checked when read", () => {
  const good = { name: " Thin  red ", border: { width: 1, style: "solid", color: "#C00000" } };
  assert.deepEqual(validBorderStyles([good, { name: "x", border: { width: 9, style: "solid", color: "#000000" } },
    { name: "", border: good.border }, { name: "y", border: { width: 1, style: "groove", color: "#000000" } }, null]),
  [{ name: "Thin red", border: { width: 1, style: "solid", color: "#c00000" } }]);
  assert.deepEqual(validBorderStyles("no list"), []);
});
