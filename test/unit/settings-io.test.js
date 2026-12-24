/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/char.js";
import "../../src/engine/para.js";
import "../../src/engine/style.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";
import "../../src/engine/table-models.js";
import "../../src/engine/picture.js";
import "../../src/engine/blocks.js";
import "../../src/ui/shared/settings-io.js";
import { validSettings } from "../../src/ui/shared/settings.js";

const { CS } = globalThis;
const IO = CS.settingsIo;
const { window } = new JSDOM("");
const VALIDATORS = { validators: { settings: validSettings } };
const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

function savedTable(name, text) {
  const doc = window.document.implementation.createHTMLDocument("");
  doc.body.innerHTML = CS.table.create(window.document, { rows: 2, cols: 2, widthPx: 300 });
  const table = doc.body.querySelector("table");
  table.rows[0].cells[0].textContent = text;
  return CS.table.model.save(table, { name, text: true });
}

const style = (id, name, more) => CS.style.validate({ id, name, kind: "paragraph", ...more }).def;
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
const tableStyle = (name) => ({ ...CS.table.style.get("Banded"), name });
const block = (id, name, more = {}) => CS.blocks.validate({
  id, name, html: `<p>${name}</p>`, created: 1, changed: 2, ...more,
}).block;
const store = (...blocks) => ({ version: 1, blocks });

function storage() {
  return {
    settings: validSettings({ language: "el", pasteWord: "merge" }),
    styles: [compact(style("letter", "Letter", { sizePt: 11 })),
      compact(style("small", "Small", { basedOn: "letter", sizePt: 9 }))],
    tableStyles: [tableStyle("Offer")],
    tables: [savedTable("Price list", "Item")],
    borderStyles: [{ name: "Thin grey", border: { width: 0.75, style: "solid", color: "#808080" } }],
    blocks: store(block("b1", "Greeting", { shortName: "hi" }),
      block("b2", "Closing", { pictures: [{ cid: "csb-1", data: PIXEL }] })),
    toolBounds: { left: 1, top: 2, width: 380, height: 700 },
    recentColors: ["#ff0000"],
  };
}

const exportOf = (snapshot, opts) => IO.exportAll(snapshot, { ...VALIDATORS, ...opts });
const importOf = (text, current = {}, opts = {}) => IO.importAll(text, current, { ...VALIDATORS, ...opts });
const file = (parts, more = {}) =>
  JSON.stringify({ format: "compose-studio-settings", version: 1, parts, ...more });

// Whatever an import answers as `next` passes the check of the engine that reads it. An entry that
// was stored before is held to no check: it has to come back as it was, which other tests see to.
function assertValid(next, current) {
  const stored = new Set(Object.values(current ?? {}).flatMap((v) => (Array.isArray(v) ? v : v?.blocks ?? [])));
  next = Object.fromEntries(Object.entries(next).map(([key, value]) =>
    [key, Array.isArray(value) ? value.filter((v) => !stored.has(v)) : value]));
  for (const [key, value] of Object.entries(next)) {
    assert.ok(IO.PARTS.includes(key), key);
    if (key === "settings") assert.deepStrictEqual(validSettings(value), value);
    else if (key === "styles") {
      for (const def of value) assert.equal(CS.style.validate(def).ok, true, JSON.stringify(def));
      assert.equal(CS.style.validateSet(value).ok, true, JSON.stringify(value));
    } else if (key === "tableStyles") {
      for (const s of value) {
        assert.deepEqual(CS.table.style.validate(s), []);
        assert.ok(s.name.trim());
      }
    } else if (key === "tables") for (const m of value) assert.deepEqual(CS.table.model.validate(m), []);
    else if (key === "borderStyles") {
      for (const b of value) {
        assert.deepEqual(Object.keys(b), ["name", "border"]);
        const css = CS.picture.attributes({ border: b.border }).style;
        assert.equal(CS.cssText.getProp(css, "border"),
          `${CS.cssText.fmtPt(b.border.width)} ${b.border.style} ${b.border.color}`);
      }
    } else {
      const read = CS.blocks.validateStore(value);
      assert.deepEqual([read.skipped, read.changed, read.omitted], [[], [], 0]);
      assert.deepStrictEqual(read.store, value);
    }
    if (key !== "settings") {
      const list = key === "blocks" ? value.blocks : value;
      assert.ok(list.length <= 600, `${key}: ${list.length}`);
    }
  }
}

test("export and import give every part back as it was", () => {
  const now = storage();
  const { json, counts } = exportOf(now);
  assert.deepEqual(counts,
    { dropped: 0, settings: 1, styles: 2, tableStyles: 1, tables: 1, borderStyles: 1, blocks: 2 });
  assert.equal(JSON.parse(json).version, 1);
  assert.doesNotMatch(json, /toolBounds|recentColors|#ff0000"/, "only what the writer set up");
  for (const mode of ["merge", "replace"]) {
    const { next, report } = importOf(json, {}, { mode });
    assert.equal(report.ok, true);
    assert.deepEqual(report.conflicts, []);
    assertValid(next);
    for (const part of ["styles", "tableStyles", "tables", "borderStyles", "blocks"]) {
      assert.deepStrictEqual(next[part], now[part], `${mode} ${part}`);
      assert.equal(report.parts[part].dropped, 0);
    }
    assert.deepStrictEqual(next.settings, now.settings);
  }
  const again = importOf(json, now);
  assert.deepEqual(again.next, {}, "nothing to write");
  assert.equal(again.report.parts.blocks.same, 2);
  assert.equal(again.report.parts.styles.same, 2);
});

test("a part can be left out of the file, or of the import", () => {
  const { json, counts } = exportOf(storage(), { parts: { blocks: false, tables: false } });
  assert.equal(counts.blocks, undefined);
  assert.deepEqual(Object.keys(JSON.parse(json).parts),
    ["settings", "styles", "tableStyles", "borderStyles"]);
  const only = importOf(exportOf(storage()).json, {}, { mode: { styles: "skip", blocks: "replace" } });
  assert.equal(only.next.styles, undefined);
  assert.ok(only.next.blocks);
  assert.deepEqual(Object.keys(importOf(exportOf(storage()).json, {}, { mode: "skip" }).next), []);
});

test("built-in styles that were not changed are not the writer's own", () => {
  const set = CS.style.validateSet(storage().styles).set.map(compact);
  set.find((d) => d.id === "heading1").sizePt = 30;
  const { json, counts } = exportOf({ styles: set });
  assert.equal(counts.styles, 3);
  assert.deepEqual(JSON.parse(json).parts.styles.map((d) => d.id).sort(), ["heading1", "letter", "small"]);
});

test("entries of the same name: kept, replaced or both, as the caller says", () => {
  const now = storage();
  const theirs = storage();
  theirs.styles[0].sizePt = 14;
  theirs.tableStyles[0].bandRows = 2;
  theirs.tables = [savedTable("Price list", "Other")];
  theirs.borderStyles[0].border.width = 2.25;
  theirs.blocks = store(block("zz", "Greeting", { html: "<p>Hello</p>", shortName: "hi" }),
    block("b2", "Closing 2"));
  const json = exportOf(theirs).json;
  const asked = [];
  const kept = importOf(json, now, { sameName: (part, name) => { asked.push(`${part}:${name}`); return "keep"; } });
  assert.deepEqual(asked.sort(), ["blocks:Closing 2", "blocks:Greeting", "borderStyles:Thin grey",
    "styles:Letter", "tableStyles:Offer", "tables:Price list"]);
  assert.deepEqual(Object.keys(kept.next), []);
  assert.equal(kept.report.conflicts.length, 6);
  assert.equal(importOf(json, now).report.parts.blocks.kept, 2, "kept when nothing is said");

  const replaced = importOf(json, now, { sameName: "replace" });
  assertValid(replaced.next);
  assert.equal(replaced.next.styles[0].sizePt, 14);
  assert.equal(replaced.next.tables.length, 1);
  assert.deepEqual(replaced.next.blocks.blocks.map((b) => [b.id, b.name]), [["b1", "Greeting"], ["b2", "Closing 2"]]);
  assert.equal(replaced.report.parts.blocks.replaced, 2);

  const both = importOf(json, now, { sameName: "both" });
  assertValid(both.next);
  assert.deepEqual(both.next.styles.map((d) => d.name), ["Letter", "Small", "Letter (2)"]);
  assert.deepEqual(both.next.tables.map((t) => t.name), ["Price list", "Price list (2)"]);
  assert.deepEqual(both.next.tableStyles.map((t) => t.name), ["Offer", "Offer (2)"]);
  assert.deepEqual(both.next.blocks.blocks.map((b) => [b.id, b.name, b.shortName]), [
    ["b1", "Greeting", "hi"], ["b2", "Closing", ""], ["zz", "Greeting (2)", ""], ["b2-2", "Closing 2", ""]]);
  assert.equal(both.report.parts.blocks.changed, 1, "the short name stays with the block that had it");
});

test("styles that name each other follow a new id", () => {
  const mine = { styles: [compact(style("a", "Mine", { sizePt: 20 }))] };
  const theirs = { styles: [compact(style("a", "Theirs", { sizePt: 8 })), compact(style("c", "Child", { basedOn: "a" }))] };
  const { next } = importOf(exportOf(theirs).json, mine, { sameName: "both" });
  assertValid(next);
  assert.deepEqual(next.styles.map((d) => [d.id, d.basedOn]), [["a", undefined], ["a-2", undefined], ["c", "a-2"]]);
  const orphan = importOf(file({ styles: [{ id: "c", name: "C", kind: "paragraph", basedOn: "gone" }] }));
  assertValid(orphan.next);
  assert.equal(orphan.next.styles[0].basedOn, "normal");
  assert.equal(orphan.report.parts.styles.repaired, 1);
});

test("unknown parts and fields are left out and counted", () => {
  const parts = JSON.parse(exportOf(storage()).json).parts;
  parts.macros = [1];
  parts.settings.run = "x";
  parts.settings.open = "everywhere";
  parts.styles[0].onload = "x";
  parts.styles[1].sizePt = 4000;
  parts.tableStyles[0].script = "x";
  parts.tableStyles[0].parts.band1.glow = true;
  parts.tables[0].extra = 1;
  parts.borderStyles[0].border.shadow = "x";
  parts.blocks.blocks[0].autorun = true;
  const { next, report } = importOf(file(parts, { note: "x" }));
  assertValid(next);
  assert.deepEqual([report.unknownParts, report.unknownFields], [1, 1]);
  assert.deepEqual(Object.fromEntries(Object.entries(report.parts).map(([k, v]) => [k, v.fields])),
    { settings: 2, styles: 2, tableStyles: 2, tables: 1, borderStyles: 1, blocks: 1 });
  assert.doesNotMatch(JSON.stringify(next), /onload|script|glow|extra|shadow|autorun|macros|"run"/);
});

test("what a check refuses does not come in", () => {
  const bad = file({
    styles: [{ id: "normal", name: "N", kind: "character" }, { id: "x y", name: "X", kind: "paragraph" }, null],
    tableStyles: [CS.table.style.get("Grid") && { ...CS.table.style.get("Grid"), name: "" }, { name: "n", parts: 3 }],
    tables: [{ version: 1 }, "table"],
    borderStyles: [{ name: "a", border: { width: 40, style: "solid", color: "#000000" } },
      { name: "b", border: { width: 1, style: "wavy", color: "#000000" } },
      { name: "c", border: { width: 1, style: "solid", color: "url(x)" } },
      { name: "d\u0007", border: { width: 1, style: "solid", color: "#000000" } }],
    blocks: { version: 1, blocks: [{ id: "a" }] },
  });
  const now = storage();
  const { next, report } = importOf(bad, now, { mode: "replace" });
  assert.deepEqual(next, {}, "a list of bad entries does not empty what is there");
  for (const part of ["styles", "tableStyles", "tables", "borderStyles", "blocks"]) {
    assert.equal(report.parts[part].error, "nothing-usable", part);
    assert.equal(report.parts[part].key, "settingsIoNothingUsable");
  }
});

test("a newer file and a file that is none are refused with a sentence", () => {
  for (const [text, error, key] of [
    [file({}, { version: 2 }), "newer-version", "settingsIoNewerVersion"],
    [file({}, { version: "1" }), "not-settings", "settingsIoNotSettings"],
    ["{}", "not-settings", "settingsIoNotSettings"],
    ["[", "not-json", "settingsIoNotJson"],
    [null, "not-text", "settingsIoNotText"],
    [`${"[".repeat(100)}${"]".repeat(100)}`, "too-large", "settingsIoTooLarge"],
  ]) {
    const { next, report } = importOf(text, storage());
    assert.deepEqual([next, report.ok, report.error, report.key], [{}, false, error, key]);
  }
  const newer = importOf(file({ blocks: { version: 2, blocks: [] } }), storage(), { mode: "replace" });
  assert.equal(newer.report.parts.blocks.error, "newer-part");
  assert.deepEqual(newer.next, {});
});

const border = (name, width = 1) => ({ name, border: { width, style: "solid", color: "#000000" } });
const many = (n, name = "b") => Array.from({ length: n }, (_, i) => border(`${name}${i}`));

test("what is stored and was not met stays byte-equal at its place, readable or not", () => {
  const odd = [null, 5, "x", { name: "from later", border: { width: 1, style: "solid", color: "#000000" }, more: 1 }, { version: 7 }];
  const current = {
    borderStyles: [...many(120), ...odd, ...many(130, "c")],
    tableStyles: [tableStyle("Offer"), { name: "later", parts: 5 }],
    tables: [savedTable("Mine", "a"), { ...savedTable("Later", "b"), extra: true }, { version: 9, name: "Next" }],
    styles: [compact(style("own", "Own", { basedOn: "gone" })), { id: "later", name: "Later", kind: "shape" }, compact(CS.style.builtins()[1])],
    blocks: store({ id: "bad" }, block("b1", "One"), { ...block("b2", "Two"), more: 1 }),
  };
  const before = structuredClone(current);
  const theirs = {
    borderStyles: [border("b7", 2), border("new")], tableStyles: [tableStyle("New")], tables: [savedTable("New", "c")],
    styles: [compact(style("later", "New"))], blocks: store(block("b9", "New")),
  };
  const { next, report } = importOf(file(theirs), current, { sameName: "replace" });
  assert.deepStrictEqual(current, before, "what is handed over is not changed");
  assert.equal(next.borderStyles.length, 255, "250 and more stay; no room for a new one");
  assert.deepEqual(next.borderStyles[7], border("b7", 2));
  next.borderStyles[7] = before.borderStyles[7];
  assert.deepStrictEqual(next.borderStyles, before.borderStyles);
  assert.deepEqual([report.parts.borderStyles.replaced, report.parts.borderStyles.dropped], [1, 1]);
  assert.equal(report.parts.borderStyles.unreadable, 4);
  for (const part of ["tableStyles", "tables", "styles"]) {
    assert.deepStrictEqual(next[part].slice(0, -1), before[part], part);
    assert.equal(report.parts[part].added, 1, part);
  }
  assert.deepEqual([report.parts.tableStyles.unreadable, report.parts.tables.unreadable, report.parts.styles.unreadable], [1, 1, 1]);
  assert.equal(next.styles.at(-1).id, "later-2", "the id of an entry that cannot be read is taken");
  assert.deepStrictEqual(next.blocks.blocks.slice(0, 3), before.blocks.blocks);
  assert.equal(next.blocks.blocks[3].id, "b9");
});

test("blocks that do not fit the store: the part is not written, the report gives both sizes", () => {
  const picture = (n) => `data:image/png;base64,${"A".repeat(n * 1024 * 1024)}`;
  const large = (id, name, ...sizes) => block(id, name,
    { pictures: sizes.map((n, i) => ({ cid: `csb-${i + 1}`, data: picture(n) })) });
  const mine = { blocks: store(block("a", "Signature"), large("b", "Plan", 7, 7), large("c", "Photo", 7)), borderStyles: [] };
  const theirs = { blocks: store(large("a", "Signature", 7)), borderStyles: [border("new")] };
  const text = file(theirs);
  const { next, report } = importOf(text, mine, { sameName: "replace" });
  assert.deepEqual(Object.keys(next), ["borderStyles"], "the other parts are written");
  const found = report.parts.blocks;
  assert.deepEqual([found.error, found.key, found.subs], ["store-full", "settingsIoStoreFull", [29, 25]]);
  assert.ok(found.needed > found.limit && found.limit === CS.blocks.LIMITS.store);
  assert.deepEqual([found.added, found.replaced, found.removed], [0, 0, 0]);
  assert.equal(importOf(text, mine, { sameName: "both" }).next.blocks, undefined);
  assert.equal(importOf(text, mine).report.parts.blocks.error, null, "kept: nothing to write");
  assert.equal(importOf(text, mine, { mode: "replace" }).next.blocks.blocks.length, 1);
});

test("a stored part of a newer version is not written over by replace; one that is no part is", () => {
  const text = file({ blocks: store(block("a", "A")), tables: [savedTable("T", "x")] });
  const newer = importOf(text, { blocks: { version: 2, blocks: [], more: 1 }, tables: "x" }, { mode: "replace" });
  assert.equal(newer.next.blocks, undefined);
  assert.equal(newer.report.parts.blocks.key, "settingsIoNewerPart");
  assert.equal(newer.next.tables.length, 1);
});

test("replace counts what goes", () => {
  const mine = { borderStyles: [border("a"), border("b"), border("c"), null] };
  const { next, report } = importOf(file({ borderStyles: [border("a"), border("B", 2), border("d")] }), mine, { mode: "replace" });
  assert.equal(next.borderStyles.length, 3);
  const { added, replaced, same, removed, unreadable } = report.parts.borderStyles;
  assert.deepEqual({ added, replaced, same, removed, unreadable }, { added: 1, replaced: 1, same: 1, removed: 2, unreadable: 1 });
  assert.deepEqual(report.conflicts, []);
});

test("a conflict names both entries and how they met", () => {
  const mine = { blocks: store(block("a", "Greeting"), block("b", "Closing")), borderStyles: [border("Thin")] };
  const theirs = { blocks: store(block("a", "Address"), block("z", "closing", { html: "<p>x</p>" })), borderStyles: [border("thin", 2)] };
  const asked = [];
  const { report } = importOf(file(theirs), mine, { sameName: (...args) => { asked.push(args); return "keep"; } });
  assert.deepEqual(report.conflicts, [
    { part: "borderStyles", name: "thin", by: "name", index: 0, mine: { name: "Thin" }, theirs: { name: "thin" }, choice: "keep" },
    { part: "blocks", name: "Address", by: "id", index: 0, mine: { id: "a", name: "Greeting" }, theirs: { id: "a", name: "Address" }, choice: "keep" },
    { part: "blocks", name: "closing", by: "name", index: 1, mine: { id: "b", name: "Closing" }, theirs: { id: "z", name: "closing" }, choice: "keep" },
  ]);
  assert.deepEqual(asked.map(([part, name, c]) => [part, name, c.by, c.mine.name]),
    [["borderStyles", "thin", "name", "Thin"], ["blocks", "Address", "id", "Greeting"], ["blocks", "closing", "name", "Closing"]]);
});

test("both: the same file a second time adds nothing", () => {
  const mine = storage();
  const theirs = storage();
  theirs.styles = [compact(style("letter", "Letter", { sizePt: 14, next: "small" })), compact(style("small", "Small", { basedOn: "letter", sizePt: 7 }))];
  theirs.tableStyles[0].bandRows = 2;
  theirs.tables = [savedTable("Price list", "Other")];
  theirs.borderStyles[0].border.width = 2.25;
  theirs.blocks = store(block("zz", "Greeting", { html: "<p>Hello</p>", shortName: "hi" }), block("b2", "Closing 2"));
  const text = exportOf(theirs).json;
  const once = importOf(text, mine, { sameName: "both" });
  assert.deepEqual(once.next.styles.slice(2).map((d) => [d.id, d.name, d.basedOn, d.next]),
    [["letter-2", "Letter (2)", undefined, "small-2"], ["small-2", "Small (2)", "letter-2", undefined]]);
  const twice = importOf(text, { ...mine, ...once.next }, { sameName: "both" });
  assert.deepEqual(twice.next, {});
  for (const part of ["styles", "tableStyles", "tables", "borderStyles", "blocks"]) {
    assert.equal(twice.report.parts[part].added, 0, part);
    assert.equal(twice.report.parts[part].same, theirs[part].length ?? theirs[part].blocks.length, part);
  }
  theirs.styles[0].sizePt = 15;
  const other = importOf(exportOf(theirs).json, { ...mine, ...once.next }, { sameName: "both" });
  assert.deepEqual(other.next.styles.slice(4).map((d) => [d.name, d.basedOn]), [["Letter (3)", undefined], ["Small (3)", "letter-3"]],
    "a style based on one that is new is new as well");
});

test("an entry that says the same is met before one with its id", () => {
  const mine = { blocks: store(block("a", "One"), block("b", "Two")) };
  const { next, report } = importOf(file({ blocks: store(block("a", "Two")) }), mine, { sameName: "replace" });
  assert.deepEqual([report.parts.blocks.same, report.conflicts, next], [1, [], {}]);
});

test("a style with the name of a built-in one meets it", () => {
  const text = file({ styles: [{ id: "other", name: "heading 1", kind: "paragraph", sizePt: 40 }, { id: "c", name: "C", kind: "paragraph", basedOn: "other" }] });
  const kept = importOf(text);
  assert.deepEqual(kept.report.conflicts.map((c) => [c.by, c.mine.id, c.choice]), [["name", "heading1", "keep"]]);
  assert.deepEqual(kept.next.styles.map((d) => [d.id, d.basedOn]), [["c", "heading1"]]);
  const replaced = importOf(text, {}, { sameName: "replace" }).next.styles;
  assert.deepEqual(replaced.map((d) => [d.id, d.sizePt, d.basedOn]), [["heading1", 40, undefined], ["c", undefined, "heading1"]]);
  const both = importOf(text, {}, { sameName: "both" }).next.styles;
  assert.deepEqual(both.map((d) => [d.id, d.name]), [["other", "heading 1 (2)"], ["c", "C"]]);
  const changed = importOf(file({ styles: [{ id: "heading1", name: "Heading 1", kind: "paragraph", sizePt: 40 }] }));
  assert.deepEqual([changed.report.conflicts, changed.report.parts.styles.added], [[], 1], "a changed built-in style comes in");
});

test("a short name or shortcut of mine stays with my block; the report names who lost it", () => {
  const mine = { blocks: store(block("a", "A"), block("b", "B", { shortName: "Χαίρε", key: "Alt+Shift+K" })) };
  const theirs = file({ blocks: store(block("a", "A", { html: "<p>new</p>", shortName: "χαιρε", key: "Alt+Shift+K" }),
    { ...block("n", "N"), key: "Ctrl+A" }) });
  const { next, report } = importOf(theirs, mine, { sameName: "replace" });
  assert.deepStrictEqual(next.blocks.blocks[1], mine.blocks.blocks[1]);
  assert.deepEqual(next.blocks.blocks.map((b) => [b.id, b.shortName, b.key]), [["a", "", ""], ["b", "Χαίρε", "Alt+Shift+K"], ["n", "", ""]]);
  assert.equal(report.parts.blocks.changed, 2);
  assert.deepEqual(report.parts.blocks.lost, [{ id: "a", name: "A", fields: ["shortName", "key"] }, { id: "n", name: "N", fields: ["key"] }]);
  assertValid(next);
});

test("the addresses blocks would load from are listed, and nothing is taken out", () => {
  const html = '<p style="background: u\\72l(//a.example/1.png)"><img src="HTTPS://b.example/t.gif"><img src="cid:csb-1">'
    + '<img srcset="x.png 1x, https://c.example/2.png 2x"><a href="https://link.example/">l</a>'
    + '<table background="\\\\d.example\\3.png"><tbody><tr><td>a</td></tr></tbody></table><img src="&#104;ttp://e.example/4"></p>'
    + '<style>@import "https://f.example/5.css"; p { background: url(data:image/png;base64,AA//BB) }</style>';
  const text = file({ blocks: store(block("a", "Plain"), block("b", "Far", { html })) });
  const { next, report } = importOf(text, {}, { window });
  assert.deepEqual(report.parts.blocks.remote, [{ index: 1, name: "Far", count: 6, addresses: [
    "//a.example/1.png", "HTTPS://b.example/t.gif", "https://c.example/2.png", "\\\\d.example\\3.png", "http://e.example/4",
    "https://f.example/5.css"] }]);
  assert.equal(next.blocks.blocks[1].html, html);
  const lots = Array.from({ length: 150 }, (_, i) => `<img src="https://x.example/${i}${"y".repeat(400)}">`).join("");
  const [one] = importOf(file({ blocks: store(block("a", "A", { html: lots })) }), {}, { window }).report.parts.blocks.remote;
  assert.deepEqual([one.count, one.addresses.length, one.addresses[0].length], [150, 100, 300]);
  assert.equal(importOf(text).report.parts.blocks.remote, null, "without a parser it is not known");
  const long = (id) => block(id, id, { html: "a".repeat(400000) });
  const much = importOf(file({ blocks: store(..."abcdefgh".split("").map(long)) }), {}, { window }).report.parts.blocks.remote;
  assert.deepEqual(much, [{ index: 7, name: "h", count: null, addresses: [] }], "what was not looked at is named");
});

test("an empty part is not written to a file; a mode of a wrong type imports nothing", () => {
  const { json, counts } = exportOf({ styles: [], tables: [], blocks: store(), borderStyles: [border("a")] });
  assert.deepEqual(Object.keys(JSON.parse(json).parts), ["borderStyles"]);
  assert.deepEqual(counts, { dropped: 0, borderStyles: 1 });
  assert.equal(JSON.parse(exportOf({ borderStyles: many(250) }).json).parts.borderStyles.length, 250);
  for (const mode of [null, 5, true, [], "all", { borderStyles: 5 }, { borderStyles: null }]) {
    const { next, report } = importOf(json, {}, { mode });
    assert.deepEqual([next, report.parts.borderStyles.mode], [{}, "skip"], JSON.stringify(mode));
  }
  for (const mode of [undefined, {}, { borderStyles: undefined }, { tables: "skip" }]) {
    assert.equal(importOf(json, {}, { mode }).next.borderStyles.length, 1);
  }
});

test("limits: 200 entries of a list, and those of the Quick Parts", () => {
  const borders = many(250);
  const one = importOf(file({ borderStyles: borders }));
  assert.equal(one.next.borderStyles.length, 200);
  assert.equal(one.report.parts.borderStyles.dropped, 50);
  const more = importOf(file({ borderStyles: borders.slice(0, 30).map((b) => ({ ...b, name: `n${b.name}` })) }),
    { borderStyles: borders.slice(0, 190) });
  assert.equal(more.next.borderStyles.length, 200);
  assert.deepEqual([more.report.parts.borderStyles.added, more.report.parts.borderStyles.dropped], [10, 20]);
  const blocks = (from, n) => store(...Array.from({ length: n }, (_, i) => block(`i${from + i}`, `n${from + i}`)));
  const full = importOf(file({ blocks: blocks(1000, 20) }), { blocks: blocks(0, 490) });
  assert.equal(full.next.blocks.blocks.length, CS.blocks.LIMITS.blocks);
  assert.deepEqual([full.report.parts.blocks.added, full.report.parts.blocks.dropped], [10, 10]);
  const styles = Array.from({ length: 213 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, kind: "paragraph" }));
  const over = importOf(file({ styles: [{ ...styles[0], sizePt: 30 }] }), { styles }, { sameName: "replace" });
  assert.deepEqual([over.next, over.report.parts.styles.key], [{}, "settingsIoTooMany"], "more than CS.style takes");
});

test("without the check of the options they stay out", () => {
  const json = exportOf(storage()).json;
  const { next, report } = IO.importAll(json, {}, {});
  assert.equal(next.settings, undefined);
  assert.equal(report.parts.settings.error, "no-validator");
  assert.equal(IO.exportAll(storage(), {}).counts.settings, undefined);
});

// ---- hostile and broken files ---------------------------------------------------------

// A generator with a seed, so that a failing file can be made again.
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NASTY = [null, true, false, 0, -1, 1, 2, 1e308, -0.5, 4000, "", " ", "x", "1", "#000000", "solid",
  "<script>alert(1)</script>", "javascript:alert(1)", "url(file:///x)", "data:text/html,x", "\u0000\u0007",
  "\u202e", "__proto__", "constructor", "a".repeat(3000), [], {}, [[]], [null], { __proto__x: 1 },
  { toString: "x" }, { valueOf: 1 }, { length: 1e9 }, "paragraph", "merge", "normal", PIXEL];
const KEYS = ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty", "name", "id", "kind",
  "parts", "version", "blocks", "html", "border", "width", "style", "color", "sections", "basedOn",
  "next", "borders", "cells", "rows", "content", "attrs", "onload"];

function containers(value, out = []) {
  if (value && typeof value === "object") {
    out.push(value);
    for (const child of Object.values(value)) containers(child, out);
  }
  return out;
}

function hostile(rand, base) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const kind = rand();
  if (kind < 0.04) return String.fromCharCode(...Array.from({ length: Math.floor(rand() * 80) }, () => Math.floor(rand() * 300)));
  if (kind < 0.1) return base.slice(0, Math.floor(rand() * base.length));
  if (kind < 0.16) {
    const at = Math.floor(rand() * base.length);
    return base.slice(0, at) + pick(["\"", "{", "}", "[", "]", ",", ":", "\\", "9", "e"]) + base.slice(at + 1);
  }
  const data = JSON.parse(base);
  const changes = 1 + Math.floor(rand() * 6);
  for (let i = 0; i < changes; i += 1) {
    const all = containers(rand() < 0.95 ? data.parts : data);
    if (all.length === 0) break;
    const target = pick(all);
    const keys = Object.keys(target);
    const what = rand();
    const value = rand() < 0.8 ? structuredClone(pick(NASTY)) : structuredClone(pick(all));
    // As JSON.parse makes it: an own entry, also for "__proto__".
    const set = (key, v) => Object.defineProperty(target, key, { value: v, enumerable: true, writable: true, configurable: true });
    try {
      if (what < 0.5 && keys.length) set(pick(keys), value);
      else if (what < 0.65 && keys.length) delete target[pick(keys)];
      else if (what < 0.85) set(Array.isArray(target) ? String(target.length) : pick(KEYS), value);
      else if (Array.isArray(target) && target.length) {
        const copies = Math.floor(rand() * 40);
        for (let n = 0; n < copies; n += 1) target.push(structuredClone(target[0]));
      } else set(pick(KEYS), value);
      JSON.stringify(data);
    } catch {
      // A change that made a ring is taken back with the file.
      return base;
    }
  }
  return JSON.stringify(data);
}

test("10,000 random and hostile files: no exception, every stored value passes its check", () => {
  const rand = random(20261224);
  const now = storage();
  const base = exportOf(now).json;
  const tally = { refused: 0, read: 0, written: 0 };
  for (let i = 0; i < 10000; i += 1) {
    const text = hostile(rand, base);
    const opts = {
      mode: ["merge", "replace"][i % 2],
      sameName: ["keep", "replace", "both"][i % 3],
    };
    let answer;
    try {
      answer = importOf(text, i % 5 === 0 ? {} : now, opts);
      assertValid(answer.next);
    } catch (error) {
      assert.fail(`file ${i}: ${error.message}\n${text.slice(0, 2000)}`);
    }
    if (answer.report.ok) tally.read += 1;
    else tally.refused += 1;
    tally.written += Object.keys(answer.next).length;
    assert.equal(Object.getPrototypeOf(answer.next), Object.prototype);
  }
  console.log(`settings import: 10,000 files, ${tally.read} read, ${tally.refused} refused, `
    + `${tally.written} parts written`);
  assert.equal(tally.read + tally.refused, 10000);
  assert.ok(tally.written > 5000);
  assert.equal({}.name, undefined);
});

test("hostile storage and a hostile choice do not throw", () => {
  const json = exportOf(storage()).json;
  for (const current of [null, 5, "x", { styles: "x", blocks: [], tables: {}, settings: 7, tableStyles: [null] },
    { blocks: { version: 9, blocks: [] } }]) {
    const { next, report } = importOf(json, current);
    assert.equal(report.ok, true);
    assertValid(next, current);
    assert.ok(exportOf(current).json);
  }
  const newer = importOf(json, { blocks: { version: 9, blocks: [] } });
  assert.equal(newer.next.blocks, undefined, "a store of a newer version is not written over");
  const theirs = storage();
  theirs.styles[0].sizePt = 30;
  const thrown = importOf(exportOf(theirs).json, storage(), { sameName: () => { throw new Error("x"); } });
  assert.equal(thrown.report.conflicts[0].choice, "keep");
});
