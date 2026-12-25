/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/fields.js";
import "../../src/engine/blocks.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const B = CS.blocks;

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const block = (more = {}) => ({ name: "Greeting", html: "<p>Hello</p>", ...more });
const storeOf = (...blocks) => blocks.reduce((store, one, i) => {
  const result = B.add(store, one, { now: 1000 + i, id: `id${i}` });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.store;
}, B.emptyStore());
const reasons = (result) => result.errors.map((e) => `${e.field}:${e.reason}`);

test("validate keeps the known fields only", () => {
  const { ok, block: out } = B.validate({ ...block(), id: "a", extra: 1, __proto__x: 2 });
  assert.equal(ok, true);
  assert.deepEqual(Object.keys(out), ["id", "name", "shortName", "key", "category", "html", "text",
    "pictures", "created", "changed"]);
});

test("validate refuses what is not a block", () => {
  for (const value of [null, undefined, 3, "x", [], true]) {
    assert.equal(B.validate(value).ok, false);
  }
  const bad = (more) => reasons(B.validate({ ...block(), id: "a", ...more }));
  assert.deepEqual(bad({ name: "" }), ["name:missing"]);
  assert.deepEqual(bad({ name: 5 }), ["name:not-text", "name:missing"]);
  assert.deepEqual(bad({ name: "x".repeat(101) }), ["name:too-long"]);
  assert.deepEqual(bad({ id: "../x" }), ["id:bad-id"]);
  assert.deepEqual(bad({ shortName: "two words" }), ["shortName:white-space"]);
  assert.deepEqual(bad({ key: "<script>" }), ["key:bad-key"]);
  assert.deepEqual(bad({ html: "x".repeat(B.LIMITS.html + 1) }), ["html:too-long"]);
  assert.deepEqual(bad({ html: "", text: "" }), ["html:empty"]);
  assert.deepEqual(bad({ html: { toString: () => "x" } }), ["html:not-text", "html:empty"]);
  assert.deepEqual(bad({ pictures: "x" }), ["pictures:not-a-list"]);
  assert.deepEqual(bad({ pictures: Array.from({ length: 21 }, () => ({ data: PNG })) }), ["pictures:too-many"]);
  assert.deepEqual(bad({ pictures: [{}] }), ["pictures:bad-picture"]);
  assert.deepEqual(bad({ pictures: [{ cid: "a b" }] }), ["pictures:bad-cid"]);
  for (const data of ["file:///x.png", "https://example.com/a.png", "data:text/html;base64,AAAA",
    "data:image/svg+xml;base64,AAAA", `${PNG}"onerror=x`]) {
    assert.deepEqual(bad({ pictures: [{ data }] }), ["pictures:bad-data"], data);
  }
});

test("add, update and remove leave the store they were given alone", () => {
  const first = storeOf(block({ shortName: "hi", key: "Ctrl+Shift+1" }));
  const copy = JSON.stringify(first);
  const added = B.add(first, block({ name: "Other" }), { now: 5 });
  assert.equal(added.ok, true);
  assert.match(added.block.id, /^b/);
  assert.equal(added.store.blocks.length, 2);
  const changed = B.update(first, "id0", { name: "New", id: "zz", created: 9 }, { now: 2000 });
  assert.deepEqual([changed.block.name, changed.block.id, changed.block.created, changed.block.changed],
    ["New", "id0", 1000, 2000]);
  assert.equal(B.remove(first, "id0").store.blocks.length, 0);
  assert.equal(JSON.stringify(first), copy);
  assert.deepEqual(reasons(B.remove(first, "nope")), ["id:not-found"]);
  assert.deepEqual(reasons(B.update(first, "nope", {})), ["id:not-found"]);
  assert.deepEqual(reasons(B.add(first, block({ shortName: "HI" }))), ["shortName:duplicate"]);
  assert.deepEqual(reasons(B.add(first, block({ key: "Ctrl+Shift+1" }))), ["key:duplicate"]);
  assert.deepEqual(reasons(B.add(first, null)), [":not-a-block"]);
});

test("a store from storage keeps what is good and names the rest", () => {
  const good = { ...block(), id: "a", shortName: "x" };
  const { store, skipped, changed } = B.validateStore({
    version: 1,
    blocks: [good, null, { ...good }, { ...good, id: "b" }, { ...good, id: "c", shortName: "", name: "" }],
  });
  // A block is not lost because another one has its short name.
  assert.deepEqual(store.blocks.map((b) => [b.id, b.shortName]), [["a", "x"], ["b", ""]]);
  assert.deepEqual(skipped.map((s) => `${s.index}:${s.field}:${s.reason}`), [
    "1::not-a-block", "2:id:duplicate", "4:name:missing",
  ]);
  assert.deepEqual(changed.map((s) => `${s.index}:${s.field}:${s.reason}`), ["3:shortName:in-use"]);
  for (const bad of [5, "x", [], { blocks: "x" }, { version: 2, blocks: [] }]) {
    const result = B.validateStore(bad);
    assert.deepEqual(result.store, B.emptyStore());
    assert.equal(result.skipped.length, 1);
  }
  assert.deepEqual(B.validateStore(undefined), { store: B.emptyStore(), skipped: [], changed: [], omitted: 0 });
});

test("find looks in name, short name and category, without accents", () => {
  const store = storeOf(
    block({ name: "Closing", category: "Letters", shortName: "cl" }),
    block({ name: "\u03a7\u03b1\u03b9\u03c1\u03b5\u03c4\u03b9\u03c3\u03bc\u03cc\u03c2", category: "Letters" }),
    block({ name: "Address", shortName: "letters" }),
  );
  const names = (query) => B.find(store, query).map((b) => b.name);
  // The block whose short name is asked for comes first; the order of the others follows the
  // locale of the reader.
  assert.equal(names("letters")[0], "Address");
  assert.equal(names("letters").length, 3);
  assert.deepEqual(names("clos lett"), ["Closing"]);
  assert.deepEqual(names("\u03a7\u0391\u0399\u03a1\u0395\u03a4\u0399\u03a3\u039c\u039f\u03a3"), ["\u03a7\u03b1\u03b9\u03c1\u03b5\u03c4\u03b9\u03c3\u03bc\u03cc\u03c2"]);
  assert.equal(names("").length, 3);
  assert.equal(names("zzz").length, 0);
});

test("the short name before the caret", () => {
  const store = storeOf(block({ shortName: "sig" }), block({ name: "Long", shortName: ";sig" }),
    block({ name: "No short" }));
  const at = (text) => {
    const found = B.byShortName(store, text);
    return found && `${found.block.name}:${found.typed}`;
  };
  assert.equal(at("sig"), "Greeting:sig");
  assert.equal(at("Kind regards,\u00a0SIG"), "Greeting:SIG");
  assert.equal(at("a (sig"), "Greeting:sig");
  assert.equal(at("a ;sig"), "Long:;sig");
  assert.equal(at("design"), null);
  assert.equal(at("sig "), null);
  assert.equal(at(""), null);
  assert.equal(at(null), null);
});

test("export and import give the same store", () => {
  const store = storeOf(block({ shortName: "a", category: "c", pictures: [{ cid: "p1", data: PNG }] }),
    block({ name: "Second", text: "plain", html: "" }));
  const text = B.exportJson(store);
  assert.equal(JSON.parse(text).version, 1);
  const result = B.importJson(`\ufeff${text}`);
  assert.equal(result.ok, true);
  assert.equal(result.added, 2);
  assert.deepEqual(result.store, store);
});

test("import refuses what is not an exported file and keeps the store", () => {
  const store = storeOf(block());
  const cases = [[5, "not-text"], ["{", "not-json"], ["[]", "not-blocks"], ["{\"blocks\":[]}", "not-blocks"],
    [JSON.stringify({ format: "compose-studio-blocks", version: 2, blocks: [] }), "unknown-version"],
    [JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks: [null, 1] }), "nothing-usable"],
    [" ".repeat(B.LIMITS.file + 1), "too-large"]];
  for (const [input, error] of cases) {
    const result = B.importJson(input, { store });
    assert.equal(result.ok, false);
    assert.equal(result.error, error);
    assert.deepEqual(result.store, store);
  }
});

test("replace: newer replaces, older stays, taken short names are cleared", () => {
  const store = storeOf(block({ shortName: "a", key: "Alt+1" }), block({ name: "Keep" }));
  const file = JSON.stringify({
    format: "compose-studio-blocks",
    version: 1,
    blocks: [
      { ...store.blocks[0], name: "Newer", changed: 5000 },
      { ...store.blocks[1], name: "Older", changed: 1 },
      { id: "n1", name: "Clash", text: "t", shortName: "A", key: "Alt+1" },
      { id: "n1", name: "Twice", text: "t" },
      { id: "n2", name: "", text: "t" },
    ],
  });
  const result = B.importJson(file, { store, merge: "replace" });
  assert.deepEqual([result.added, result.replaced], [1, 1]);
  assert.deepEqual(result.store.blocks.map((b) => [b.name, b.shortName, b.key]),
    [["Newer", "a", "Alt+1"], ["Keep", "", ""], ["Clash", "", ""]]);
  assert.deepEqual(result.skipped.map((s) => `${s.index}:${s.reason}`), ["1:not-newer", "3:duplicate", "4:missing"]);
  assert.deepEqual(result.changed.map((s) => `${s.field}:${s.reason}`), ["shortName:in-use", "key:in-use"]);
  // No block of the store is replaced without "replace".
  for (const merge of [true, false, undefined]) {
    const added = B.importJson(file, { store, merge });
    assert.deepEqual([added.ok, added.added, added.replaced], [true, 1, 0]);
    assert.deepEqual(added.store.blocks.slice(0, 2), store.blocks);
    assert.deepEqual(added.skipped.map((s) => `${s.index}:${s.reason}`), ["0:exists", "1:exists", "3:duplicate", "4:missing"]);
  }
});

test("a __proto__ entry of a file changes no prototype", () => {
  const text = "{\"format\":\"compose-studio-blocks\",\"version\":1,\"blocks\":[{\"id\":\"p\",\"name\":\"n\","
    + "\"text\":\"t\",\"__proto__\":{\"polluted\":1}}]}";
  const result = B.importJson(text);
  assert.equal(result.ok, true);
  assert.equal(result.store.blocks[0].polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test("a selection becomes the parts of a block", () => {
  const result = B.fromSelection(
    `<p>One <b>two</b></p><p><img src="${PNG}" width="1" height="1"><img src="${PNG}"><img src="cid:q@x">`
      + "<img src=\"file:///x/a.png\"><img src=\"https://example.com/a.png\"></p><script>bad()</script>",
    { window, pictures: { "cid:q@x": PNG } },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.block.pictures, [{ cid: "csb-1", data: PNG }]);
  assert.equal(result.block.text, "One two");
  assert.deepEqual(result.warnings, ["picture-lost"]);
  assert.equal(result.block.html.match(/cid:csb-1/g).length, 3);
  assert.doesNotMatch(result.block.html, /script|file:|data:/);
  assert.equal(B.fromSelection("<p> </p>", { window }).ok, false);
});

test("what is inserted is sanitised, has its pictures and its fields", () => {
  const stored = block({
    id: "a",
    html: "<p onclick=\"x()\">Dear {{to.firstName}}, <a href=\"{{link}}\">here</a> {{other}}</p>"
      + "<p><img src=\"cid:csb-1\" width=\"1\" height=\"1\"><img src=\"cid:gone\"></p><iframe></iframe>"
      + "<a href=\"javascript:alert(1)\">x</a>",
    pictures: [{ cid: "csb-1", data: PNG }],
  });
  const result = B.toInsert(stored, { "to.firstName": "<img src=x onerror=alert(1)>" }, { window });
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.html, /onclick|<iframe|javascript:|<img src=x/);
  assert.match(result.html, /Dear &lt;img src=x onerror=alert\(1\)&gt;,/);
  assert.match(result.html, new RegExp(`src="${PNG}"`));
  assert.deepEqual(result.warnings, ["picture-lost"]);
  assert.deepEqual(result.unknown, ["other"]);
});

test("a block with text only is inserted line by line, a bad block not at all", () => {
  const result = B.toInsert({ id: "a", name: "n", text: "a <b>\n{{date}}" }, { date: "today" }, { window });
  assert.equal(result.html, "a &lt;b&gt;<br>today");
  assert.equal(B.toInsert({ name: "n" }, {}, { window }).ok, false);
  assert.deepEqual(reasons(B.toInsert(block({ id: "a" }), {})), ["window:missing"]);
  assert.deepEqual(B.fromSelection("<p>x</p>").warnings, ["no-window"]);
});

test("a shortcut needs a modifier and must not be one of the editor", () => {
  const keyOf = (key) => {
    const result = B.validate({ ...block(), id: "a", key });
    return result.ok ? result.block.key : reasons(result).join();
  };
  for (const key of ["A", "Shift+A", "1", "Space", "Home", "Ctrl+V", "Command+B", "Ctrl+Ctrl+1", "Ctrl+Shift+V", "Ctrl+Shift+Z",
    "Ctrl+Alt+Delete", "Ctrl+Alt+E", "Ctrl+0", "F3", "F7", "Shift+F10", "Alt+F4", "Ctrl+F4", "Ctrl+", "+", "ctrl+shift+1",
    "Ctrl+MacCtrl+Alt+Shift+1"]) {
    assert.equal(keyOf(key), "key:bad-key", key);
  }
  for (const key of ["Ctrl+Shift+1", "Alt+1", "Alt+Shift+Q", "Ctrl+1", "F8", "Shift+F2", "Command+Shift+9", "Ctrl+Period"]) {
    assert.equal(keyOf(key), key);
  }
  assert.equal(keyOf("Shift+Ctrl+1"), "Ctrl+Shift+1");
});

test("a stored or imported block with a bad shortcut comes in without it", () => {
  const blocks = [{ ...block(), id: "a", key: "Ctrl+V" }, { ...block(), id: "b", key: 5 }, { ...block(), id: "c", key: "A", name: "" }];
  const file = JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks });
  for (const result of [B.validateStore({ version: 1, blocks }), B.importJson(file)]) {
    assert.deepEqual(result.store.blocks.map((b) => [b.id, b.key]), [["a", ""], ["b", ""]]);
    assert.deepEqual(result.changed.map((s) => `${s.index}:${s.field}:${s.reason}`), ["0:key:bad-key", "1:key:not-text"]);
    assert.deepEqual(result.skipped.map((s) => `${s.index}:${s.field}:${s.reason}`), ["2:name:missing"]);
  }
});

test("the report of a hostile file has a limit", () => {
  const many = `{"format":"compose-studio-blocks","version":1,"blocks":[${"0,".repeat(1000000)}${JSON.stringify({ ...block(), id: "a" })}]}`;
  const result = B.importJson(many);
  assert.equal(result.error, "nothing-usable");
  assert.equal(result.skipped.length, B.LIMITS.report);
  assert.equal(result.omitted, 1000001 - B.LIMITS.report);
  const stored = B.validateStore({ version: 1, blocks: [{ ...block(), id: "a" }, ...Array(5000).fill(0)] });
  assert.deepEqual([stored.store.blocks.length, stored.skipped.length, stored.omitted], [1, 200, 4800]);
  // Nested or cut into pieces so that reading it takes the memory.
  assert.equal(B.importJson("[".repeat(1000000)).error, "too-large");
  assert.equal(B.importJson(`[${"{},".repeat(200000)}0]`).error, "too-large");
  assert.equal(B.importJson(JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks: [{ ...block(), id: "a", text: "[{\\\"".repeat(9000) }] })).added, 1);
});

test("a short name matches without accents and in any form of them", () => {
  const store = storeOf(block({ shortName: "\u03c4\u03ad\u03bb\u03bf\u03c2" }), block({ name: "Two", shortName: "\u03c5\u03c0" }));
  const typed = (text) => B.byShortName(store, text)?.typed ?? null;
  assert.equal(typed("x \u03a4\u0395\u039b\u039f\u03a3"), "\u03a4\u0395\u039b\u039f\u03a3");
  assert.equal(typed("\u03c4\u03ad\u03bb\u03bf\u03c2"), "\u03c4\u03ad\u03bb\u03bf\u03c2");
  // Typed as a letter and an accent: all of it is replaced.
  assert.equal(typed("x \u03c5\u0301\u03c0"), "\u03c5\u0301\u03c0");
  assert.equal(typed("x\u03c5\u03c0"), null);
  assert.equal(typed(`${"x".repeat(300)} \u03c5\u03c0`), "\u03c5\u03c0");
  assert.deepEqual(reasons(B.add(store, block({ shortName: "\u03a5\u03a0" }))), ["shortName:duplicate"]);
});

test("a selection keeps no id without a link and names the lost pictures", () => {
  const result = B.fromSelection("<p id=\"a\">x</p><p id=\"b\">y</p><a name=\"c\" href=\"#b\">z</a><img src=\"cid:gone\">"
    + "<img src=\"file:///x.png\">", { window });
  assert.equal(result.block.html, "<p>x</p><p id=\"b\">y</p><a href=\"#b\">z</a>");
  assert.deepEqual(result.warnings, ["picture-lost"]);
  assert.deepEqual(result.lost, ["cid:gone", "file:///x.png"]);
  const many = B.fromSelection(`x${`<img src="cid:${"y".repeat(500)}">`.repeat(50)}`, { window });
  assert.deepEqual([many.lost.length, many.lost[0].length], [20, 200]);
});

test("a block has no mark of a quote, a forwarded message or a signature", () => {
  const html = "<div class=\"moz-cite-prefix\">On Monday:</div>"
    + "<blockquote type=\"cite\" cite=\"mid:x@example.com\" style=\"margin-left: 6pt\"><p>quoted</p></blockquote>"
    + "<div class=\"moz-forward-container\">f</div><pre class=\"a MOZ-Signature b\">-- \nname</pre>";
  const clean = "<div>On Monday:</div><blockquote style=\"margin-left: 6pt\"><p>quoted</p></blockquote>"
    + "<div>f</div><pre class=\"a b\">-- \nname</pre>";
  assert.equal(B.fromSelection(html, { window }).block.html, clean);
  assert.equal(B.fromSelection("<p action=\"https://example.com\" formaction=\"https://example.com\">x</p>", { window }).block.html, "<p>x</p>");
  // one that was stored with the marks is inserted without them
  assert.equal(CS.blocks.toInsert({ id: "q", name: "q", html }, {}, { window }).html, clean);
});

test("the plain text of the HTML of a block", () => {
  const { html, text } = CS.blocks.fromSelection("<p>Dear {{to.<b>firstName</b>}},</p><ul><li>a</li><li>b</li></ul>", { window }).block;
  assert.equal(text, "Dear {{to.firstName}},\na\nb");
  assert.equal(B.plainText(html, { window }), text);
  assert.equal(B.plainText("<div>".repeat(600), { window }), "");
});

test("braces of a selection are fields, or text when the caller says so", () => {
  const html = "<p>Write {{subject}} and \\{{x}}</p>";
  assert.equal(B.fromSelection(html, { window }).block.html, html);
  const { block: literal } = B.fromSelection(html, { window, literal: true });
  assert.equal(B.toInsert({ ...literal, id: "a", name: "n" }, { subject: "no", x: "no" }, { window }).html, html);
});

test("a text block keeps its indents and spaces", () => {
  const html = (text) => B.toInsert({ id: "a", name: "n", text }, {}, { window }).html;
  assert.equal(html("a\r\n  b\tc   d e\n f"), "a<br>&nbsp;&nbsp;b&nbsp;&nbsp;&nbsp; c&nbsp;&nbsp; d e<br>&nbsp;f");
});

test("a picture without an address is left out and named", () => {
  const result = B.toInsert({ id: "a", name: "n", html: "<p>x<img src=\"data:image/svg+xml;base64,AAAA\"><img src=\"cid:no\"></p>" }, {}, { window });
  assert.equal(result.html, "<p>x</p>");
  assert.deepEqual([result.warnings, result.lost], [["picture-lost"], ["", "cid:no"]]);
});

test("HTML that is too deep or too large is refused with a reason", () => {
  const deep = "<span>".repeat(20000);
  assert.deepEqual(reasons(B.toInsert({ id: "a", name: "n", html: deep }, {}, { window })), ["html:too-deep"]);
  assert.deepEqual(reasons(B.toInsert({ id: "a", name: "n", text: "x\n".repeat(40000) }, {}, { window })), ["text:too-large"]);
  assert.deepEqual(B.fromSelection(`${deep}x`, { window }).warnings, ["too-deep"]);
  assert.deepEqual(B.fromSelection("x ".repeat(B.LIMITS.selection), { window }).warnings, ["too-large"]);
});

test("one picture shown many times does not make the message endless", () => {
  const data = `${PNG.slice(0, -1)}${"A".repeat(4 * 1024 * 1024)}`;
  const result = B.toInsert({ id: "a", name: "n", html: "<img src=\"cid:p\">".repeat(1000), pictures: [{ cid: "p", data }] }, {}, { window });
  assert.equal(result.ok, true);
  assert.ok(result.html.length < B.LIMITS.store + B.LIMITS.html, String(result.html.length));
  assert.deepEqual(result.warnings, ["picture-lost"]);
});

test("a store that is full can be read back from its file", () => {
  // Characters that grow most when they are written.
  const blocks = Array.from({ length: 80 }, (_, i) => ({ ...block({ html: "\u0001\"".repeat(50000) }), id: `a${i}` }));
  const { store, skipped } = B.validateStore({ version: 1, blocks });
  assert.equal(skipped.at(-1).reason, "store-full");
  const file = B.exportJson(store);
  assert.ok(file.length <= B.LIMITS.file);
  assert.deepEqual(B.importJson(file).store, store);
});

test("no function throws, a store that cannot be read whole is not changed", () => {
  const broken = { version: 1, blocks: [null, { id: "a" }, { ...block(), id: "b", shortName: "s" }] };
  for (const store of [broken, { version: 2, blocks: [] }, { version: 1 }, "x", 5]) {
    assert.deepEqual(reasons(B.add(store, block())), [":bad-store"]);
    assert.deepEqual(reasons(B.update(store, "a", {})), [":bad-store"]);
    assert.deepEqual(reasons(B.remove(store, "a")), [":bad-store"]);
    assert.equal(B.importJson(B.exportJson(storeOf(block())), { store }).error, "bad-store");
  }
  const odd = [null, undefined, Symbol("x"), 10n, "x", 5, [], {}, Object.create(null), broken];
  for (const one of odd) {
    B.find(one, one);
    B.byShortName(one, one);
    B.validate(one);
    B.validateStore(one);
    B.exportJson(one);
    B.importJson(one, one);
    B.add(storeOf(), block({ name: one }), one);
    B.add(storeOf(), block(), { now: one, id: one });
    B.toInsert(one, one, one);
    B.toInsert(block({ id: "a" }), one, { window });
    B.fromSelection(one, { window, pictures: one });
    B.fromSelection("<p>x</p>", one);
  }
  assert.equal(B.add(null, block()).ok, true);
});

test("a picture whose data address names its file, percent encoded, is kept", () => {
  const data = "data:image/png;filename=%CE%B5%20%281%29.png;base64,iVBORw0KGgo=";
  const result = B.validate({ ...block(), id: "a", pictures: [{ data }] });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.block.pictures[0].data, data);
});
