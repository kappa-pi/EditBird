/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the Quick Parts window decides (ui/library/model.js) and what its preview shows.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

import "../fixtures/library-window/engine.js";
import { LOCALES } from "../fixtures/library-window/compose.js";
import * as model from "../../src/ui/library/model.js";
import { showPreview } from "../../src/ui/library/preview.js";
import { answerError } from "../../src/ui/library/link.js";

const { CS } = globalThis;
const { window } = new JSDOM("");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const made = (html, more) => {
  const out = model.storeForm({ html }, { window, ...more });
  assert.equal(out.ok, true, JSON.stringify(out));
  return out;
};
const add = (store, properties, html, id, now = 1000) => {
  const answer = model.addBlock(store, properties, made(html), { id, now });
  assert.equal(answer.ok, true, JSON.stringify(answer.errors));
  return answer.store;
};
const library = () => [
  ["a", { name: "Greeting", shortName: "hi", category: "Letters" }, "<p>Καλημέρα σας, κύριε Παπαδόπουλε</p>"],
  ["b", { name: "Άδεια", category: "" }, "<p>The office is closed.</p>"],
  ["c", { name: "Closing", category: "Letters" }, "<p>Kind regards, {{sender.name}}</p>"],
].reduce((store, [id, properties, html]) => add(store, properties, html, id), CS.blocks.emptyStore());
const names = (blocks) => blocks.map((b) => b.name);
const errorsOf = (html) => CS.out.lintHtml(html, { window, skipFenced: false }).filter((f) => f.severity === "error");

test("search finds name, short name and text; accents and case do not count", () => {
  const { blocks } = library();
  const found = (query) => names(model.visible(blocks, { query, language: "en", window }));
  assert.deepEqual(found("καλημερα"), ["Greeting"]);
  assert.deepEqual(found("ΚΑΛΗΜΈΡΑ ΣΑΣ"), ["Greeting"]);
  assert.deepEqual(found("αδεια"), ["Άδεια"]);
  assert.deepEqual(found("HI"), ["Greeting"]);
  assert.deepEqual(found("closed office"), ["Άδεια"]);
  assert.deepEqual(found("παπαδοπουλε regards"), []);
  assert.equal(found("  ").length, 3);
  // the category is not searched: it has its own list
  assert.deepEqual(found("letters"), []);
});

test("categories and order", () => {
  const { blocks } = library();
  assert.deepEqual(model.categories(blocks, "en"), { all: 3, none: 1, list: [{ name: "Letters", count: 2 }] });
  const show = (more) => names(model.visible(blocks, { language: "el", window, ...more }));
  assert.deepEqual(show({ category: "Letters" }), ["Closing", "Greeting"]);
  assert.deepEqual(show({ category: "" }), ["Άδεια"]);
  assert.deepEqual(show({ sort: "used", used: { a: 5, c: 9 } }), ["Closing", "Greeting", "Άδεια"]);
  assert.deepEqual(show({ sort: "used", used: { b: 1 } })[0], "Άδεια");
  assert.equal(model.snippet(blocks[1], window), "The office is closed.");
});

test("a category is the same in any case and with or without accents", () => {
  const blocks = ["Επιστολές", "επιστολες", "ΕΠΙΣΤΟΛΕΣ", "επιστολες", ""].map((category, i) => ({ id: `${i}`, name: `${i}`, category }));
  assert.deepEqual(model.categories(blocks, "el"), { all: 5, none: 1, list: [{ name: "επιστολες", count: 4 }] });
  assert.equal(model.visible(blocks, { category: "επιστολες", window }).length, 4);
  assert.deepEqual(names(model.visible(blocks, { category: "", window })), ["4"]);
});

test("content that follows the rules is kept as it is", () => {
  const html = "<p>Dear {{to.<b>firstName</b>}},</p><p style=\"color: #ff0000\">red \\{{x}}</p>";
  const out = made(html);
  assert.equal(out.html, html);
  assert.equal(model.storeForm(out, { window }).html, html);
});

test("content that breaks the output rules is brought into their form, and stays in it", () => {
  for (const html of [
    "<p style=\"font-size: 14px; padding: 4px; border: 1px solid red\">x <span style=\"margin: 3px\">y</span></p>",
    "<font face=\"Arial\" size=\"4\">hello</font>", "<div style=\"font-family: Foo, Bar\">fonts</div>",
    "<table><tr><td>a</td><td style=\"border-left: 20px solid rgb(1,2,3)\">b</td></tr></table>",
    "<p class=\"MsoNormal\" style=\"mso-margin-top-alt: auto; margin: -4px\">w</p>",
  ]) {
    const out = made(html);
    assert.deepEqual(errorsOf(out.html), [], html);
    assert.equal(model.storeForm(out, { window }).html, out.html, html);
  }
});

test("pictures go into the list of the block; unsafe and lost ones do not come", () => {
  const out = made(`<p onclick="x()">a<img src="cid:one@x"><img src="file:///x.png">${"<script>alert(1)</script>"}</p>`,
    { pictures: { "cid:one@x": PNG } });
  assert.deepEqual(out.pictures.map((p) => p.data), [PNG]);
  assert.match(out.html, /src="cid:csb-1"/);
  assert.doesNotMatch(out.html, /script|onclick|file:/);
  assert.equal(out.lost, 1);
  assert.equal(model.fromSelection({ ok: true, html: "<p><img src=\"cid:a\"></p>", pictures: { "cid:a": PNG } }, window).ok, true);
  assert.deepEqual(model.fromSelection({ ok: true, html: "<script>x</script>" }, window).ok, false);
});

test("the text of a block is made from its HTML, whatever a file says", () => {
  const block = { id: "t", name: "t", html: "<p>Pay to account 12</p>", text: "Good morning", changed: 5 };
  const file = JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks: [block, { id: "u", name: "u", text: "only text" }] });
  const { items } = model.readImport(file, CS.blocks.emptyStore(), window);
  const { store } = model.applyImport(CS.blocks.emptyStore(), items, () => "skip");
  assert.deepEqual(store.blocks.map((b) => b.text), ["Pay to account 12", "only text"]);
  // one that is stored with another text: it is inserted as shown, and put right when it is saved
  const wrong = CS.blocks.validate({ ...block, created: 5 }).block;
  assert.equal(model.insertContent(wrong, {}, window).text, "Pay to account 12");
  const saved = model.setProperties({ version: 1, blocks: [wrong] }, "t", { name: "x", shortName: "", category: "", key: "" }, { window });
  assert.equal(saved.block.text, "Pay to account 12");
});

test("an address the writer does not see is refused, and so is a part that is shown in another way", () => {
  const img = "<p>x<img src=\"https://example.com/a.png\" width=\"4\" height=\"2\"></p>";
  assert.equal(made(img).html, img);
  // The sanitiser takes srcset and background away, so nothing of them is stored.
  for (const html of [
    img.replace("<img", "<img srcset=\"https://example.com/b.png?u=1 2x\""),
    "<table background=\"https://example.com/b.png\"><tr><td>x</td></tr></table>",
    "<table><tr><td background=\" HTTP://example.com/b.png\">x</td></tr></table>",
  ]) {
    const stored = model.fromSelection({ ok: true, html }, window);
    assert.equal(stored.ok, true, html);
    assert.doesNotMatch(stored.html, /srcset|background=|b\.png/i, html);
  }
  for (const [html, key] of [
    ["<dialog open>x</dialog>", "libraryWinErrRules"], ["<p>a</p><details><summary>s</summary>x</details>", "libraryWinErrRules"],
    ["", "libraryWinErrEmpty"],
  ]) {
    const refused = model.fromSelection({ ok: true, html }, window);
    assert.equal(refused.ok, false, html);
    assert.equal(model.refusal(refused), key, html);
  }
});

test("the address of a background picture that is left out is said, wherever it stood", () => {
  const lost = (html) => model.fromSelection({ ok: true, html }, window).addressLost === true;
  const cell = (more, text = "t") => `<table><tbody><tr><td ${more}>${text}</td></tr></tbody></table>`;
  const url = "https://example.com/b.png";
  for (const html of [
    cell(`background="${url}"`), `<table background="${url}"><tbody><tr><td>t</td></tr></tbody></table>`,
    cell(`style="background-image: url(${url})"`), cell(`style="background: url('${url}') no-repeat"`),
    cell(`style="background-image: URL( '${url}' )"`), `<div style="background: url(${url})">t</div>`,
    `<ul><li><span style="background-image: url(${url})">t</span></li></ul>`, `x<br><span style="background: url(${url})">y</span><br>`,
    cell(`background="${url}?a=1&amp;b=2"`), cell(`background="${url}"`, `see ${url}`),
    `<p><a href="${url}">link</a></p>${cell(`background="${url}"`)}`, cell('background="b"', "a b c"),
    cell(`style="background-image: url(${PNG})"`), cell('background="javascript:alert(1)"'),
  ]) assert.equal(lost(html), true, html);
  for (const html of [cell('background=""'), '<p style="color: red">t</p>', cell('style="background: #ff0000" bgcolor="#ff0000"'),
    `<p style="font-family: 'url(x)'">t</p>`, `<p>${url}</p>`]) assert.equal(lost(html), false, html);
});

test("a stored block has no mark of a quote or a signature", () => {
  const out = made("<div class=\"moz-signature\">-- <br>Name</div><blockquote type=\"cite\"><p>q</p></blockquote>");
  assert.doesNotMatch(out.html, /moz-|cite/);
  assert.match(out.text, /Name\nq$/);
});

test("a linked picture needs its size", () => {
  const html = "<p>x<img src=\"https://example.com/a.png\"></p>";
  const refused = model.storeForm({ html }, { window });
  assert.equal(refused.ok, false);
  assert.equal(model.refusal(refused), "libraryWinErrPictureSize");
  const sized = made(html, { sizes: { "https://example.com/a.png": { width: 40, height: 20 } } });
  assert.match(sized.html, /width="40"/);
});

test("add, properties, content, duplicate, delete and undo", () => {
  let store = library();
  const taken = model.addBlock(store, { name: "Other", shortName: "HI" }, made("<p>x</p>"));
  assert.deepEqual(taken.errors, [{ field: "shortName", reason: "duplicate" }]);
  assert.equal(model.refusal(taken.errors[0]), "libraryWinErrShortTaken");
  assert.equal(model.addBlock(store, { name: "x" }, { html: "", text: "", pictures: [] }).ok, false);

  const renamed = model.setProperties(store, "a", { name: "Hello", shortName: "he", category: "", key: "Ctrl+Shift+1" }, { now: 2000 });
  assert.equal(renamed.block.name, "Hello");
  assert.equal(renamed.block.html, store.blocks[0].html);
  assert.equal(renamed.block.created, 1000);
  assert.equal(model.refusal(model.setProperties(store, "a", { name: "a", shortName: "", category: "", key: "Ctrl+B" }).errors[0]),
    "libraryWinErrKeyBad");
  const replaced = model.setContent(renamed.store, "a", made("<p>new</p>"), { now: 3000 });
  assert.equal(replaced.block.html, "<p>new</p>");
  assert.equal(replaced.block.name, "Hello");

  const copy = model.duplicate(replaced.store, "a", "Hello (copy)", { id: "d" });
  assert.deepEqual([copy.block.name, copy.block.shortName, copy.block.key, copy.block.html], ["Hello (copy)", "", "", "<p>new</p>"]);

  const gone = CS.blocks.remove(copy.store, "a");
  const back = model.restore(gone.store, gone.block);
  assert.equal(back.ok, true);
  assert.equal(back.lost, false);
  assert.deepEqual(back.store.blocks.find((b) => b.id === "a"), gone.block);
  // the short name was taken meanwhile
  store = add(gone.store, { name: "New", shortName: "he" }, "<p>n</p>", "n");
  const without = model.restore(store, gone.block);
  assert.deepEqual([without.ok, without.lost, without.store.blocks.at(-1).shortName], [true, true, ""]);
});

test("a replaced content comes back, beside the block when that was changed again", () => {
  const store = library();
  const [old] = store.blocks;
  const first = made("<p>first</p>");
  const replaced = model.setContent(store, "a", first, { now: 2000 });
  const back = model.restoreContent(replaced.store, old, first, { now: 3000 });
  assert.deepEqual([back.ok, back.lost, back.block], [true, false, { ...old, changed: 3000 }]);
  const again = model.setContent(replaced.store, "a", made("<p>second</p>"), { now: 2500 });
  const beside = model.restoreContent(again.store, old, first, { now: 3000, id: "z" });
  assert.deepEqual([beside.ok, beside.lost], [true, true]);
  assert.deepEqual(beside.store.blocks.map((b) => [b.id, b.html, b.shortName]).filter(([id]) => id === "a" || id === "z"),
    [["a", "<p>second</p>", "hi"], ["z", old.html, ""]]);
  const gone = model.restoreContent(CS.blocks.remove(again.store, "a").store, old, first);
  assert.deepEqual(gone.store.blocks.at(-1), old);
});

test("import: new, the same, same short name, newer, older", () => {
  const store = library();
  const file = (...blocks) => JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks });
  const [a, b, c] = store.blocks;
  const read = model.readImport(file(a, { ...b, html: "<p>later</p>", text: "later", changed: 5000 },
    { ...c, html: "<p>older</p>", changed: 1 },
    { ...a, id: "z", name: "Mine", html: "<p>mine</p>", text: "mine" },
    { ...a, id: "n", name: "New", shortName: "" }, { id: "bad", name: "" }), store, window);
  assert.equal(read.ok, true);
  assert.deepEqual(read.items.map((i) => [i.name, i.status, i.reason ?? ""]), [
    ["Greeting", "refused", "same"], ["Άδεια", "ask", ""], ["Closing", "ask", ""], ["Mine", "add", ""],
    ["New", "add", ""], ["", "refused", "missing"],
  ]);
  // the older one can only come in beside the other
  assert.deepEqual(read.items.slice(1, 3).map((i) => i.older), [false, true]);
  const run = (choice) => model.applyImport(store, [read.items[2]], () => choice);
  assert.deepEqual(run("replace").store, store);
  const both = run("copy").store.blocks;
  assert.deepEqual([both.length, both[2], both[3].html, both[3].id], [4, c, "<p>older</p>", "c-1"]);
  // "Mine" lost its short name inside the file, to the block before it
  assert.equal(read.items[3].notes[0].field, "shortName");
});

test("import: replace, keep both or leave out", () => {
  const store = library();
  const incoming = { ...store.blocks[0], id: "other", name: "Theirs", html: "<p>theirs</p>", text: "theirs", changed: 7 };
  const text = JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks: [incoming] });
  const { items } = model.readImport(text, store, window);
  assert.deepEqual([items[0].status, items[0].target, items[0].shortName], ["ask", "a", true]);
  const run = (choice) => model.applyImport(store, items, () => choice);
  const skip = run("skip");
  assert.deepEqual([skip.added, skip.replaced, skip.store], [0, 0, store]);
  const replace = run("replace");
  assert.deepEqual([replace.added, replace.replaced, replace.store.blocks.length], [0, 1, 3]);
  const first = replace.store.blocks[0];
  assert.deepEqual([first.id, first.name, first.shortName, first.html, first.changed], ["a", "Theirs", "hi", "<p>theirs</p>", 7]);
  const both = run("copy");
  assert.deepEqual([both.added, both.store.blocks.length, both.store.blocks[3].shortName], [1, 4, ""]);
  assert.equal(store.blocks.length, 3);
  // two entries for one block: both are kept
  const twice = model.applyImport(store, [items[0], { ...items[0], block: { ...incoming, id: "second", shortName: "" } }],
    () => "replace");
  assert.deepEqual([twice.added, twice.replaced, twice.store.blocks.length], [1, 1, 4]);
  // the same id as another block: the incoming one gets a new one
  const clash = model.applyImport(store, [{ status: "add", block: { ...incoming, id: "a", shortName: "" } }], () => "skip");
  assert.equal(new Set(clash.store.blocks.map((b) => b.id)).size, 4);
});

test("a file that cannot be used is refused with one sentence", () => {
  const store = library();
  for (const [text, key] of [
    ["", "libraryWinFileNotJson"], ["{", "libraryWinFileNotJson"], ["[]", "libraryWinFileNotBlocks"],
    ["{\"format\":\"compose-studio-blocks\",\"version\":2,\"blocks\":[]}", "libraryWinFileVersion"],
    ["{\"format\":\"compose-studio-blocks\",\"version\":1,\"blocks\":[1]}", "libraryWinFileNothing"],
    [" ".repeat(CS.blocks.LIMITS.file + 1), "libraryWinFileTooLarge"],
  ]) {
    const read = model.readImport(text, store, window);
    assert.equal(read.ok, false);
    assert.equal(model.fileRefusal(read.error), key, text.slice(0, 40));
  }
  assert.equal(model.tooLargeToRead(3 * CS.blocks.LIMITS.file), false);
  assert.equal(model.tooLargeToRead(3 * CS.blocks.LIMITS.file + 1), true);
});

test("export all or the chosen ones", () => {
  const store = library();
  assert.equal(JSON.parse(model.exportFile(store)).blocks.length, 3);
  assert.deepEqual(JSON.parse(model.exportFile(store, ["c"])).blocks.map((b) => b.id), ["c"]);
});

test("insert: known fields are filled, the others are asked in the order of the block", () => {
  const block = add(CS.blocks.emptyStore(), { name: "f" },
    "<p>Dear {{to.firstName}}, {{ref}} on {{subject}} {{to.firstName}} {{amount}}</p>", "f").blocks[0];
  const context = { to: [{ name: "Jane Doe", email: "jane@example.com" }], from: null, subject: "" };
  const plan = model.plan(block, context, { window, last: { amount: "100", subject: "Old" }, locale: "en" });
  assert.deepEqual(plan.values, { "to.firstName": "Jane" });
  assert.deepEqual(plan.asked, [{ name: "ref", builtIn: false, last: "" }, { name: "subject", builtIn: true, last: "Old" },
    { name: "amount", builtIn: false, last: "100" }]);
  const content = model.insertContent(block, { ...plan.values, ref: "A<1>", subject: "S", amount: "" }, window);
  assert.equal(content.html, "<p>Dear Jane, A&lt;1&gt; on S Jane </p>");
  assert.equal(content.text, "Dear Jane, A<1> on S Jane ");
  assert.deepEqual(content.unknown, []);
  assert.deepEqual(model.insertContent(block, {}, window).unknown.sort(), ["amount", "ref", "subject", "to.firstName"]);
});

test("insert: a person of the message is { name, email }", () => {
  const block = add(CS.blocks.emptyStore(), { name: "f" }, "<p>{{to.firstName}}|{{to.fullName}}|{{to.address}}|{{to.all}}|{{sender.name}}</p>", "f").blocks[0];
  const values = (context) => model.plan(block, context, { window }).values;
  assert.deepEqual(values({
    to: [{ name: "Doe, \"JD\" Jane", email: "jane@example.com" }, { name: "", email: "info@example.com" }, { name: "Office list", email: "" }],
    from: { name: "Roe, Sam", email: "sam@example.com" },
  }), {
    "to.firstName": "\"JD\"", "to.fullName": "\"JD\" Jane Doe", "to.address": "jane@example.com",
    "to.all": "\"JD\" Jane Doe, info@example.com, Office list", "sender.name": "Sam Roe",
  });
  for (const to of [undefined, "Jane <jane@example.com>", ["Jane"], [null, 5, [], {}, { name: 5, email: {} }]]) {
    assert.deepEqual(values({ to, from: "x" }), {}, JSON.stringify(to));
  }
  assert.deepEqual(values(undefined), {});
});

test("a name of every object is a name like any other", () => {
  const block = add(CS.blocks.emptyStore(), { name: "f" }, "<p>{{constructor}} {{toString}}</p>", "f").blocks[0];
  const { asked } = model.plan(block, {}, { window, last: model.validValues(model.remember({}, { toString: "kept" })) });
  assert.deepEqual(asked.map((a) => [a.name, a.last]), [["constructor", ""], ["toString", "kept"]]);
  for (const name of ["constructor", "valueOf", "__proto__"]) {
    assert.equal(model.refusal({ reason: name }), "libraryWinErrOther");
    assert.equal(model.fileRefusal(name), "libraryWinFileNotBlocks");
    assert.equal(answerError({ error: name }), "libraryWinMsgFailed");
  }
  const blocks = [{ id: "constructor", name: "a" }, { id: "b", name: "b" }];
  assert.deepEqual(names(model.visible(blocks, { sort: "used", used: { b: 1 }, window })), ["b", "a"]);
});

test("remembered values and stored data are checked when read", () => {
  assert.deepEqual(model.validUsed({ a: 1, "../b": 2, c: "3", d: -1 }), { a: 1 });
  assert.deepEqual(model.validValues({ a: "x", b: "", c: 5, d: "y".repeat(1001) }), { a: "x" });
  assert.deepEqual(model.remember({ a: "1", b: "2" }, { a: "3", c: "" }), { b: "2", a: "3" });
  assert.equal(model.loadStore(undefined).damaged, false);
  const newer = (raw) => [model.loadStore(raw).damaged, model.loadStore(raw).newer];
  assert.deepEqual(newer({ version: 1, blocks: [{ id: "x" }] }), [true, false]);
  assert.deepEqual(newer({ version: 2, blocks: [] }), [true, true]);
  assert.deepEqual(newer({ blocks: [] }), [true, false]);
});

test("the preview loads nothing, keeps no name of the page and marks the fields", () => {
  const { window: page } = new JSDOM("<div id=\"paper\"></div>");
  const paper = page.document.getElementById("paper");
  const block = {
    id: "p", name: "p",
    html: "<p id=\"list\" class=\"row\">{{to.<b>firstName</b>}} and {{x}} \\{{y}}</p>"
      + "<p><img src=\"https://example.com/a.png\" srcset=\"https://example.com/c.png 1x,https://example.com/d.png 2x\" width=\"40\" height=\"20\"><img src=\"cid:csb-1\" width=\"1\" height=\"1\"></p>"
      + "<table background=\"https://example.com/b.png\"><tr><td><a href=\"https://example.com/\" title=\"{{x}}\">l</a></td></tr></table>",
    pictures: [{ cid: "csb-1", data: PNG }],
  };
  const shown = showPreview(paper, block, { "to.firstName": "Jane" }, { window: page, pictureLabel: "Picture" });
  assert.equal(shown.ok, true);
  assert.deepEqual(shown.remote, ["https://example.com/a.png"]);
  assert.deepEqual([...paper.querySelectorAll("mark")].map((m) => m.textContent), ["{{x}}"]);
  assert.match(paper.textContent, /Jane and \{\{x\}\} \{\{y\}\}/);
  assert.equal(paper.querySelector("[data-box]").textContent, "Picture \u00b7 40 \u00d7 20 \u00b7 https://example.com/a.png");
  assert.deepEqual([...paper.querySelectorAll("img")].map((i) => i.getAttribute("src")), [PNG]);
  assert.equal(paper.querySelector("[id], [class], [background]"), null);
  assert.equal(paper.querySelector("a").getAttribute("tabindex"), "-1");
  assert.equal(paper.querySelector("a").title, "{{x}}");
  const deep = showPreview(paper, { id: "d", name: "d", html: "<div>".repeat(600) }, {}, { window: page });
  assert.deepEqual([deep.ok, model.refusal(deep.errors[0]), paper.childNodes.length], [false, "libraryWinErrTooDeep", 0]);
});

test("every text that is named exists in both languages, and none is unused", () => {
  const dir = new URL("../../src/ui/library/", import.meta.url);
  const code = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  const named = new Set([...code.matchAll(/["=](libraryWin[A-Za-z]+)"/g)].map((m) => m[1]));
  assert.deepEqual(Object.keys(LOCALES.el), Object.keys(LOCALES.en));
  // one text is shared by all windows
  assert.deepEqual(["errorHiddenStyle", ...named].sort(), Object.keys(LOCALES.en).sort());
  for (const code_ of ["not-ready", "no-selection", "something"]) assert.ok(LOCALES.en[answerError({ error: code_ })]);
  assert.doesNotMatch(code, /innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|new Function|\beval\(/);
});
