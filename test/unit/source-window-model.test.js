/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The pure part of the source window, its texts and its colours.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";

import { CS, window, body } from "../fixtures/source/messages.js";
import { createEditor } from "../../src/ui/source/editor.js";
import {
  BOUNDS, counts, errorName, find, fontStep, heights, indent, isMatch, lineStarts, locate, offsetAt, oneRow, outdent, partName, positionAt,
  problemText, readAnswer, removedTexts, replaceAll, ruleNames, tooLarge, validBounds, validPrefs, lintText,
} from "../../src/ui/source/model.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const source = (name) => read(`../../src/ui/source/${name}`);
const en = JSON.parse(read("../fixtures/source-window/messages.en.json"));
const el = JSON.parse(read("../fixtures/source-window/messages.el.json"));

test("stored values are checked when read", () => {
  assert.deepEqual(validPrefs(undefined), { fontSize: 14, wrap: true });
  assert.deepEqual(validPrefs({ fontSize: 20, wrap: false }), { fontSize: 20, wrap: false });
  assert.deepEqual(validPrefs({ fontSize: 99, wrap: "no" }), { fontSize: 14, wrap: true });
  assert.equal(fontStep(28, 1), 28);
  assert.equal(fontStep(10, -1), 10);
  assert.equal(fontStep(14, 1), 15);
  assert.deepEqual(validBounds({ width: 100, height: 9000 }), BOUNDS);
  assert.deepEqual(validBounds({ left: 0, top: 5, width: 480, height: 360 }), { left: 0, top: 5, width: 480, height: 360 });
});

test("lines and columns", () => {
  const text = "ab\n\ncde\n";
  const starts = lineStarts(text);
  assert.deepEqual(starts, [0, 3, 4, 8]);
  for (let offset = 0; offset <= text.length; offset += 1) {
    const { line, column } = positionAt(starts, offset);
    assert.equal(offsetAt(starts, text.length, line, column), offset);
    assert.equal(line, text.slice(0, offset).split("\n").length);
  }
  assert.equal(offsetAt(starts, text.length, 1, 99), 2);
  assert.equal(offsetAt(starts, text.length, 99, 1), 8);
  assert.equal(offsetAt(starts, text.length, -1, -1), 0);
});

test("line numbers stay in step with wrapped lines", () => {
  const made = heights([1, 3, 1, 2], 10);
  assert.deepEqual([1, 2, 3, 4].map((n) => made.top(n)), [0, 10, 40, 50]);
  assert.equal(made.total, 70);
  assert.equal(made.height(2), 30);
  assert.deepEqual(made.visible(0, 10, 0), { first: 1, last: 2 });
  assert.deepEqual(made.visible(25, 20, 0), { first: 2, last: 3 });
  assert.deepEqual(made.visible(60, 500, 1), { first: 3, last: 4 });
  assert.ok(oneRow("short", 80));
  assert.ok(oneRow("Ένα μικρό κείμενο, one row", 40));
  assert.ok(!oneRow("x".repeat(81), 80));
  assert.ok(!oneRow("漢".repeat(41), 80), "wide characters are measured");
  assert.ok(!oneRow("\u0531".repeat(41), 80), "so are letters another font may draw");
  assert.ok(!oneRow(`${"x".repeat(50)}\u00ad`, 80));
});

// The editor in a page with a faked layout: 8 px a character, 20 px a row, 10 px padding on each side.
function layout(width) {
  const { window: w } = new JSDOM('<div id="g"><div></div></div><div id="b"></div><textarea id="t"></textarea><div id="m"></div>', { pretendToBeVisual: true });
  const $ = (id) => w.document.getElementById(id);
  const asked = [];
  $("t").style.cssText = "line-height: 20px; padding: 0 10px";
  Object.defineProperty($("t"), "clientWidth", { value: width });
  w.Element.prototype.getBoundingClientRect = function rect() {
    const n = this.textContent.length;
    if (this.localName === "span") return { width: n * 8, height: 20 };
    asked.push(this.textContent);
    return { width, height: Math.ceil(n / Math.floor((width - 20) / 8)) * 20 };
  };
  return { editor: createEditor({ textarea: $("t"), gutter: $("g"), mirror: $("m"), band: $("b") }), asked, gutter: $("g") };
}

test("wrapped lines: the padding counts, a line is measured once, and nothing is kept of old ones", () => {
  const { editor, asked, gutter } = layout(100); // 80 px inside: ten characters
  editor.setText(`${"x".repeat(10)}\n${"y".repeat(11)}\nz`);
  assert.deepEqual(asked, ["y".repeat(11)], "ten characters fit, eleven do not");
  assert.deepEqual([...gutter.firstElementChild.children].map((n) => n.style.top), ["0px", "20px", "60px"]);
  asked.length = 0;
  editor.setText(`${"y".repeat(11)}\n${"y".repeat(11)}`);
  assert.deepEqual(asked, []);
  for (let i = 0; i < 200; i += 1) editor.setText(`${"word ".repeat(20)}${i}\n${"y".repeat(11)}`);
  assert.equal(asked.length, 200);
  assert.equal(editor.kept(), 2);
});

const apply = (text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to);

test("Tab indents by two spaces and Shift+Tab takes them away", () => {
  const caret = indent("abc", 1, 1);
  assert.equal(apply("abc", caret), "a  bc");
  assert.deepEqual([caret.start, caret.end], [3, 3]);
  const text = "one\ntwo\nthree";
  const both = indent(text, 1, 8); // ends at the start of the third line: that one stays
  assert.equal(apply(text, both), "  one\n  two\nthree");
  assert.deepEqual([both.start, both.end], [3, 12]);
  const back = outdent(apply(text, both), 3, 12);
  assert.equal(apply("  one\n  two\nthree", back), text);
  assert.deepEqual([back.start, back.end], [1, 8]);
  assert.equal(outdent(text, 0, 5), null);
  assert.equal(apply("\n  a", outdent("\n  a", 0, 0) ?? { from: 0, to: 0, insert: "" }), "\n  a");
  assert.equal(apply("  a", outdent("  a", 0, 0)), "a");
  // an empty line gets no white space
  const gaps = indent("a\n\nb", 0, 4);
  assert.deepEqual([apply("a\n\nb", gaps), gaps.start, gaps.end], ["  a\n\n  b", 0, 8]);
  assert.equal(indent("a\n\n\nb", 2, 3), null);
});

test("find and replace", () => {
  const text = "Άλφα άλφα ΆΛΦΑ a.b axb";
  assert.deepEqual(find(text, "άλφα"), { start: 0, end: 4, wrapped: false });
  assert.deepEqual(find(text, "άλφα", { matchCase: true }), { start: 5, end: 9, wrapped: false });
  assert.deepEqual(find(text, "άλφα", { from: 11 }), { start: 0, end: 4, wrapped: true });
  assert.deepEqual(find(text, "άλφα", { from: 10, backwards: true }), { start: 5, end: 9, wrapped: false });
  assert.deepEqual(find(text, "άλφα", { from: 0, backwards: true }), { start: 10, end: 14, wrapped: true });
  assert.deepEqual(find(text, "a.b"), { start: 15, end: 18, wrapped: false }, "no character is special");
  assert.equal(find(text, "none"), null);
  assert.equal(find(text, ""), null);
  assert.deepEqual(find("aaa", "aa", { from: 3, backwards: true }), { start: 1, end: 3, wrapped: false }, "overlapping ones too");
  assert.deepEqual(find("😀😀😀", "😀😀", { from: 0, backwards: true }), { start: 2, end: 6, wrapped: true });
  assert.ok(isMatch("ΆΛΦΑ", "άλφα"));
  assert.ok(!isMatch("ΆΛΦΑ", "άλφα", true));
  assert.ok(!isMatch("άλφα ", "άλφα"));
  const made = replaceAll(text, "άλφα", "$& x");
  assert.equal(made.count, 3);
  assert.equal(apply(text, made), "$& x $& x $& x a.b axb", "the replacement is taken as it is");
  assert.equal(replaceAll(text, "none", "x"), null);
});

test("counts: characters, lines, pictures folded", () => {
  const folds = [{ id: 1, value: "data:image/png;base64,AAAA" }, { id: 2, value: "data:image/png;base64,BBBB" }, { id: 3, value: "long" }];
  const text = 'a…[fold 1, 1 B]\n…[fold 1, 1 B] x…[fold 3, 4 B]';
  assert.deepEqual(counts(text, folds), { characters: text.length, lines: 2, pictures: 1 });
  assert.deepEqual(counts("", undefined), { characters: 0, lines: 1, pictures: 0 });
});

test("what the engine says has a text of the window", () => {
  const fold = { id: 1, standIn: "data:image/png;base64,…[fold 1, 1 kB]", value: `data:image/png;base64,${"A".repeat(900)}` };
  const messages = [
    `<img src="${fold.standIn.replace("fold 1", "fold 9")}">`, `<img src="${fold.standIn.replace(" kB", "")}">`,
    `<img alt="x ${fold.standIn}">`, "<p>x</p>".repeat(40001), "<p>a</p>" + " ".repeat(2001),
    Array.from({ length: 60 }, () => '<img src="…[fold 9, 1 kB]">').join(""),
  ].map((text) => CS.source.prepare(text, [fold], { window }).problems.map((p) => p.message));
  for (const found of messages) {
    assert.ok(found.length);
    for (const message of found) {
      const [name, sub] = problemText(message);
      assert.ok(name !== "sourceWinProblemOther" && en[name], message);
      if (sub?.key) assert.ok(en[sub.key], sub.key);
    }
  }
  assert.equal(tooLarge("the message is too large to edit: more than 40000 elements and comments"), "sourceWinTooTags");
  assert.deepEqual(problemText("new words"), ["sourceWinProblemOther", "new words"]);

  const nasty = '<p onclick="1" data-x="2" style="position: fixed">a<script>1</script><!--c--><a href="javascript:1">b</a>'
    + '<a href="file:///tmp/a">c</a><a href="rel.html">d</a><a href="ftp2:x">e</a><img src="data:text/html,x"></p>'
    + "<style>p{}</style><iframe></iframe><object></object><form></form><o:p></o:p><p hidden>h</p>";
  const marks = '<blockquote type="cite" class="moz-signature">q</blockquote>';
  const root = body("<p>own</p>"), run = { first: root.firstChild, last: root.lastChild };
  const removed = [CS.source.prepare(nasty, [], { window }), CS.source.prepare(marks, [], { window, root, run })].flatMap((r) => r.removed);
  assert.ok(removed.length > 14);
  assert.deepEqual(removed.slice(-2).map((r) => [removedTexts(r).what, removedTexts(r).why[0]]).sort(), [
    [["sourceWinWhatMark", "class"], "sourceWinWhyMark"], [["sourceWinWhatMark", "type"], "sourceWinWhyMark"]]);
  for (const r of removed) {
    const { what, where, why } = removedTexts(r);
    assert.ok(en[what[0]] && en[where[0]] && en[why[0]], JSON.stringify(r));
    if (why[0] === "sourceWinWhyElement") assert.match(r.why, /element is not allowed/);
  }
  for (const rule of [...CS.out.rules(), "not-checked"]) assert.ok(ruleNames().includes(rule), rule);
  for (const rule of ruleNames()) {
    const made = lintText({ rule, severity: "error", where: "message" });
    assert.ok(en[made.rule[0]] && en[made.severity], rule);
  }
  const { lint } = CS.source.prepare("<p>a</p>\n<p>b <i>c</p>", [], { window });
  assert.deepEqual(lint.map(lintText), [{ severity: null, rule: ["sourceWinRuleClosedTag", "i", 2, 6], where: null }]);
});

test("go to: the place of each removed entry in the text", () => {
  const lines = [
    "<p>first onclick= stays text</p>",
    '<p onclick="x()">second <a href="javascript:alert(1)">link</a></p>',
    "<table>", "  <tbody>", "    <tr>", '      <td style="color: red; position: fixed">cell</td>', "    </tr>", "  </tbody>", "</table>",
    '<p style="display: none">hidden</p>',
    "<p><b>bold</b> <b onfocus='a > b'>other</b></p>",
    "<div><form><input></form></div>",
  ];
  const text = lines.join("\n");
  const { removed } = CS.source.prepare(text, [], { window });
  const starts = lineStarts(text);
  const at = (name) => {
    const offset = locate(window, text, removed.find((r) => r.name === name));
    return { ...positionAt(starts, offset), found: text.slice(offset, offset + 7) };
  };
  assert.deepEqual(at("onclick"), { line: 2, column: 4, found: "onclick" });
  assert.equal(at("href").found, 'href="j');
  assert.deepEqual([at("position").line, at("position").found], [6, "positio"]);
  assert.equal(at("p").line, 10);
  assert.deepEqual([at("onfocus").line, at("onfocus").found], [11, "onfocus"]);
  assert.equal(at("form").found, "<form><");
  assert.equal(locate(window, text, { where: "" }), null);
});

test("go to: attributes by name, properties in the style, the comment that is meant", () => {
  const place = (text, entry) => {
    const offset = locate(window, text, entry);
    return offset === null ? null : text.slice(offset, offset + 12);
  };
  const tricky = '<p title="onclick here" data-onclick="1" onclick="x()" style="color: red; background-color: blue; color : \'x\'">t</p>';
  assert.equal(place(tricky, { kind: "attribute", name: "onclick", where: "block 1: p “t”" }), 'onclick="x()');
  assert.equal(place('<p style="background-color: blue; color: red">t</p>', { kind: "style", name: "color", where: "block 1: p “t”" }), 'color: red">');
  assert.equal(place("<p title=a>t</p><p TITLE = b>u</p>", { kind: "attribute", name: "title", where: "block 2: p “u”" }), "TITLE = b>u<");
  const comments = "<!--one--><p>a<!--two--></p><!--three--><!--one--><p>b</p><!--one-->";
  const at = (block, value) => locate(window, comments, { kind: "comment", name: "#comment", value, where: `block ${block}` });
  assert.equal(at("1: between the blocks", "one"), 0);
  assert.equal(at("1: p", "two"), comments.indexOf("<!--two"));
  assert.equal(at("2: between the blocks", "three"), comments.indexOf("<!--three"));
  assert.equal(at("2: between the blocks", "one"), comments.indexOf("<!--one", 5));
  assert.equal(at("3: between the blocks", "one"), comments.lastIndexOf("<!--one"));
  // a finding of the output check has the same kind of place
  const text = '<p>a</p><table><tbody><tr><td>1</td><td style="font-size: 12px">2</td></tr></tbody></table>';
  const finding = CS.source.prepare(text, [], { window }).lint.find((f) => f.rule === "pt-sizes");
  assert.equal(finding.where, "block 2: table > tbody > tr > td “2”");
  assert.equal(place(text, finding), '<td style="f');
  assert.deepEqual(lintText(finding).where, ["sourceWinWhereBlock", "2", "table > tbody > tr > td “2”"]);
});

test("names from outside never reach what every object has", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    const { what, why } = removedTexts({ kind: name, name: "x", where: "", why: name });
    assert.deepEqual([what[0], why[0]], ["sourceWinWhatTag", "sourceWinWhyElement"]);
    assert.equal(lintText({ rule: name, severity: "error", where: "message" }).rule[0], "sourceWinRuleOther");
    assert.equal(partName({ kind: name }), "sourceWinPartHolds");
    assert.equal(errorName(name), "sourceWinErrorFailed");
  }
});

test("an answer is checked whole; what is wrong in it is not used", () => {
  const good = {
    ok: true, scope: "own", text: "<p>a</p>", token: { id: 1 }, addresses: ["cid:a"], extra: 1,
    folds: [{ id: 1, standIn: "…[fold 1, 1 B]", value: "x", more: 1 }],
    parts: [{ kind: "own", readOnly: false, edited: true, blocks: 1, excerpt: "a" }],
  };
  const reading = { cs: "source.read", scope: "own" }, applying = { cs: "source.apply", scope: "own" };
  const taken = readAnswer(good, reading);
  assert.equal(taken.ok, true);
  assert.deepEqual(Object.keys(taken).sort(), ["addresses", "folds", "ok", "parts", "text", "token"]);
  assert.deepEqual(taken.folds, [{ id: 1, standIn: "…[fold 1, 1 B]", value: "x" }]);
  assert.equal(readAnswer({ ...good, steps: 2, token: null }, applying).steps, 2);
  const wrong = [
    { ok: 1 }, { ok: "true" }, { text: 5 }, { text: undefined }, { folds: {} }, { folds: [null] }, { folds: [{ id: "1", standIn: "", value: "" }] },
    { addresses: "a" }, { addresses: [1] }, { parts: { length: 1 } }, { parts: [null] }, { parts: [{ kind: 1, readOnly: true, edited: false }] },
    { token: null }, { token: undefined }, { scope: "whole" }, { part: "same" }, { part: null }, { folds: new Array(3) },
  ];
  for (const w of wrong) assert.deepEqual(readAnswer({ ...good, ...w }, reading), { ok: false, error: "bad-answer" }, JSON.stringify(w));
  for (const steps of [undefined, -1, 1.5, "1"]) assert.equal(readAnswer({ ...good, steps }, applying).error, "bad-answer");
  for (const none of [null, undefined, "x", 5]) assert.equal(readAnswer(none, reading).error, "not-ready");
  assert.deepEqual(readAnswer({ ok: false, error: "removed", removed: [{ kind: "tag", name: "p", where: "", why: "", value: null }] }, applying).removed.length, 1);
  assert.deepEqual(readAnswer({ ok: false, error: "not-applied", steps: 0, where: { kind: "quote", excerpt: "x", more: 1 } }, applying),
    { ok: false, error: "not-applied", steps: 0, where: { kind: "quote", excerpt: "x" } });
  assert.deepEqual(readAnswer({ ok: false, error: "part-too-large", size: 5, limit: 4 }, applying), { ok: false, error: "part-too-large", size: 5, limit: 4 });
  assert.equal(readAnswer({ ...good, parts: [{ ...good.parts[0], empty: true }] }, reading).parts[0].empty, true);
  for (const w of [{ error: 1 }, { error: "problems", problems: 1 }, { error: "problems", problems: [{ line: 1 }] }, { error: "removed", removed: [1] }, { error: "fence", fence: [null] },
    { error: "not-applied", where: "p" }, { error: "not-applied", where: { kind: "quote" } }, { error: "part-too-large", size: "1" }]) {
    assert.equal(readAnswer({ ok: false, ...w }, applying).error, "bad-answer", JSON.stringify(w));
  }
});

test("both languages have the same texts, every text that is named exists and none is left over", () => {
  assert.deepEqual(Object.keys(el), Object.keys(en));
  for (const table of [en, el]) {
    for (const [name, value] of Object.entries(table)) {
      assert.match(name, /^sourceWin[A-Za-z0-9]+$/);
      assert.ok(value.message.trim(), name);
    }
  }
  for (const name of Object.keys(en)) {
    const subs = (table) => [...new Set(table[name].message.match(/\$\d/g) ?? [])].sort();
    assert.deepEqual(subs(el), subs(en), name);
  }
  const code = ["source.html", "source.js", "model.js", "flow.js", "editor.js"].map(source).join("\n");
  const named = new Set([...code.matchAll(/"(sourceWin[A-Za-z0-9]*)"/g)].map((m) => m[1]));
  for (const name of named) assert.ok(en[name], `${name} has no text`);
  for (const name of Object.keys(en)) assert.ok(named.has(name), `${name} is not used`);
});

test("no unsafe way to build the page, and nothing from the network", () => {
  for (const name of ["source.js", "model.js", "flow.js", "editor.js"]) {
    assert.doesNotMatch(source(name), /innerHTML|insertAdjacentHTML|outerHTML|new Function|\beval\(|\bfetch\(|XMLHttpRequest/, name);
  }
  assert.doesNotMatch(source("source.html").replace(/<!--[^]*?-->/g, ""), /\son\w+=|<script>|https?:/);
  assert.doesNotMatch(source("source.css"), /url\(|@import/);
});

test("colours have a contrast of 4.5 to 1, lines that mean something 3 to 1, light and dark", () => {
  const css = source("source.css");
  const theme = readFileSync(new URL("../../src/ui/shared/theme.css", import.meta.url), "utf8");
  const tables = [...theme.matchAll(/:root \{([^}]*)\}/g)].map((m) => Object.fromEntries(
    [...m[1].matchAll(/--(\w+): (#[0-9a-f]{6});/g)].map((v) => [v[1], v[2]])));
  assert.equal(tables.length, 2);
  assert.match(css, /@media \(forced-colors: active\)/);
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => {
    const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  let least = 21;
  for (const t of tables) {
    for (const [ink, paper] of [["text", "back"], ["text", "field"], ["text", "note"], ["text", "mark"], ["text", "hover"],
      ["quiet", "back"], ["quiet", "field"]]) {
      const found = ratio(t[ink], t[paper]);
      least = Math.min(least, found);
      assert.ok(found >= 4.5, `${ink} on ${paper}: ${found.toFixed(2)}`);
    }
    // borders of fields and buttons, the lines of the band, the ring of the keyboard
    for (const ink of ["edge", "accent"]) {
      for (const paper of ["back", "field"]) assert.ok(ratio(t[ink], t[paper]) >= 3, `${ink} on ${paper}`);
    }
  }
  console.log(`source window: lowest text contrast ${least.toFixed(2)} : 1`);
});
