/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/island.js";
import "../../src/engine/para.js";
import "../../src/engine/table-model.js";
import "../../src/engine/box.js";

const { CS } = globalThis;
const B = CS.box;
const { window } = new JSDOM("");
const body = (html) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document.body;
const lint = (el) => CS.out.lintHtml(el.innerHTML, { window }).filter((f) => f.severity === "error");
const bar = { widthPt: 3, style: "solid", color: "#1f5fbf" };
// What read() gives for the parts a spec names.
const readAs = (node, spec) => {
  const found = B.read(node), named = B.validate(spec), out = {};
  for (const part of Object.keys(named)) {
    out[part] = ["borders", "paddingPt", "marginPt"].includes(part)
      ? Object.fromEntries(Object.keys(named[part]).map((side) => [side, found[part][side]])) : found[part];
  }
  return out;
};
const assertBox = (node, spec) => assert.deepEqual(readAs(node, spec), B.validate(spec));
const cellStyle = (el, name) => CS.cssText.getProp(el.querySelector("td").getAttribute("style"), name);
const NOTE = { borders: { left: bar }, fill: "#f2f2f2", paddingPt: 6 };
const ALL = { borders: { top: bar, right: bar, bottom: bar, left: bar }, fill: null, paddingPt: 3 };

test("validate takes a spec and refuses what is wrong", () => {
  assert.deepEqual(B.validate({ borders: { top: { widthPt: 1 } } }),
    { borders: { top: { widthPt: 1, style: "solid", color: "#000000" } } });
  assert.deepEqual(B.validate({ borders: { left: null }, fill: null, paddingPt: 7.1, marginPt: { left: 36 }, widthPx: null }),
    { borders: { left: null }, fill: null, paddingPt: { top: 6.75, right: 6.75, bottom: 6.75, left: 6.75 }, marginPt: { left: 36 }, widthPx: null });
  const bad = [null, {}, { borders: {} }, { fill: "x" }, { fill: "#fff", extra: 1 }, { borders: { middle: bar } },
    { borders: { top: { ...bar, widthPt: 9 } } }, { borders: { top: { ...bar, style: "groove" } } },
    { borders: { top: { ...bar, color: "url(a)" } } }, { fill: "#fff", paddingPt: -1 }, { fill: "#fff", widthPx: 1.5 },
    { fill: "#fff", paddingPt: { top: "1" } }, { fill: "#fff", paddingPt: { middle: 1 } }, { fill: "#fff", marginPt: -1 }, { paddingPt: {} }];
  for (const spec of bad) assert.equal(B.validate(spec), null, JSON.stringify(spec));
});

test("one paragraph in a box, read back, and out again unchanged", () => {
  const source = '<p style="font-family: Arial, sans-serif; font-size: 10pt; margin-top: 0pt; margin-bottom: 0pt">Σημείωση <b>εδώ</b></p>';
  const el = body(`<p>a</p>${source}<p>b</p>`);
  const before = el.innerHTML;
  const result = B.apply([el.children[1]], NOTE);
  assert.equal(result.ok, true);
  const table = result.boxes[0], cell = table.querySelector("td");
  assert.equal(table.getAttribute("cellpadding"), "8");
  assert.equal(cell.getAttribute("bgcolor"), "#f2f2f2");
  assert.equal(CS.cssText.getProp(cell.getAttribute("style"), "padding"), "6pt");
  assert.equal(CS.cssText.getProp(cell.getAttribute("style"), "border-left"), "3pt solid #1f5fbf");
  assert.equal(CS.cssText.getProp(cell.getAttribute("style"), "font-size"), "10pt");
  assert.equal(cell.innerHTML, source);
  assert.deepEqual(lint(el), []);
  assertBox(cell.firstChild, NOTE);
  assertBox(table, NOTE);
  assert.deepEqual(B.validate(B.read(table)), B.read(table));
  assert.equal(B.read(el.firstChild), null);
  assert.equal(B.remove(cell.firstChild).ok, true);
  assert.equal(el.innerHTML, before);
});

test("several paragraphs go into one box; another spec changes it in place", () => {
  const el = body("<p>a</p>\n<p>b</p><p>c</p>");
  const { boxes } = B.apply([el.children[0], el.children[1]], ALL);
  assert.equal(boxes.length, 1);
  assert.equal(el.querySelectorAll("table").length, 1);
  assert.equal(boxes[0].textContent, "a\nb");
  assert.deepEqual(lint(el), []);
  const again = B.apply([boxes[0].querySelector("p")], { ...NOTE, borders: { top: null, right: null, bottom: null, left: bar } });
  assert.equal(again.boxes[0], boxes[0]);
  assert.equal(el.querySelectorAll("table").length, 1);
  assertBox(boxes[0], NOTE);
  assert.equal(B.read(boxes[0]).borders.top, null);
});

test("a box and the paragraph after it become one box", () => {
  const el = body("<p>a</p><p>b</p>");
  B.apply([el.children[0]], ALL);
  const result = B.apply([el.querySelector("td p"), el.children[1]], NOTE);
  assert.equal(result.ok, true);
  assert.equal(el.querySelectorAll("table").length, 1);
  assert.equal(el.querySelector("td").innerHTML, "<p>a</p><p>b</p>");
  assertBox(el.firstChild, { ...ALL, ...NOTE, borders: ALL.borders });
});

test("lines of loose text are made paragraphs", () => {
  const el = body("one<br>two<br>three");
  const range = el.ownerDocument.createRange();
  range.setStart(el.childNodes[0], 0);
  range.setEnd(el.childNodes[2], 2);
  const result = B.apply(CS.para.paragraphsIn(el, range), ALL);
  assert.equal(result.ok, true);
  assert.equal(el.querySelector("td").innerHTML, "<p>one</p><p>two</p>");
  assert.equal(el.lastChild.data, "three");
});

test("a box inside a table cell", () => {
  const el = body('<table width="100" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="50" style="width: 50px">x<br></td><td width="50" style="width: 50px"><p>y</p></td></tr></tbody></table>');
  const inner = el.querySelector("p");
  assert.equal(B.read(inner), null);
  assert.equal(B.apply([inner], NOTE).ok, true);
  assert.equal(el.querySelectorAll("table").length, 2);
  assertBox(inner, NOTE);
  assert.deepEqual(lint(el), []);
  B.remove(inner);
  assert.equal(el.querySelectorAll("table").length, 1);
});

test("a box inside list items keeps the list", () => {
  const el = body("<ul><li>a <b>b</b><ul><li>sub</li></ul></li><li>c</li><li></li></ul>");
  const before = el.innerHTML;
  const items = [...el.firstChild.children];
  const result = B.apply(items, NOTE);
  assert.equal(result.boxes.length, 3);
  assert.deepEqual([...el.firstChild.children], items);
  assert.equal(items[0].firstChild.localName, "table");
  assert.equal(items[0].lastChild.localName, "ul");
  assertBox(items[0], NOTE);
  assert.deepEqual(lint(el), []);
  assert.equal(B.apply(items, ALL).boxes[0], result.boxes[0]);
  assert.equal(el.querySelectorAll("table").length, 3);
  for (const li of items) B.remove(li);
  assert.equal(el.innerHTML, before.replace("<li></li>", "<li><br></li>"));
});

test("a box round paragraphs inside a list item", () => {
  const el = body("<ol><li><p>a</p><p>b</p></li></ol>");
  assert.equal(B.apply([...el.querySelectorAll("p")], ALL).ok, true);
  assert.equal(el.querySelector("li > table td").innerHTML, "<p>a</p><p>b</p>");
});

test("refused selections leave the message as it was", () => {
  const html = '<p>a</p><p>between</p><p>c</p><div><p>d</p></div><blockquote type="cite"><p>q</p></blockquote>';
  const el = body(html);
  const p = el.querySelectorAll("p");
  assert.equal(B.apply([p[0], p[2]], ALL).reason, "not-together");
  assert.equal(B.apply([p[0], p[3]], ALL).reason, "not-together");
  assert.equal(B.apply([p[4]], ALL).reason, "fence");
  assert.equal(B.apply([], ALL).reason, "selection");
  assert.equal(B.apply([p[0]], {}).reason, "value");
  assert.equal(B.remove(p[0]).ok, false);
  assert.equal(el.innerHTML, html);
});

test("a table of one cell without the mark is no box and is never repainted", () => {
  const layout = '<table width="600" bgcolor="#ffffff" cellpadding="20"><tbody><tr><td bgcolor="#ffffff" style="border: 1px solid #000000">'
    + "<h1>Ενημερωτικό</h1><ul><li>α</li><li>β</li></ul><p>κείμενο</p></td></tr></tbody></table>";
  const el = body(layout), outer = el.firstChild;
  assert.equal(B.read(el.querySelector("p")), null);
  assert.equal(B.remove(el.querySelector("p")).ok, false);
  const { boxes } = B.apply([el.querySelectorAll("li")[1]], NOTE);
  assert.equal(boxes[0].parentNode, el.querySelectorAll("li")[1]);
  assert.equal(B.apply([el.querySelector("p")], NOTE).ok, true);
  assert.equal(outer.querySelectorAll("table").length, 2);
  B.remove(el.querySelectorAll("li")[1]);
  B.remove(el.querySelector("p"));
  assert.equal(el.innerHTML, layout);
});

// As the paste engine writes a bordered paragraph of a clip.
const PASTED = '<table cellspacing="0" cellpadding="0" style="border-collapse: collapse; margin-top: 0pt; margin-right: 0pt; margin-bottom: 8pt; margin-left: 36pt" data-cs-style="box">'
  + '<tbody><tr><td width="100%" style="border: 1.0pt solid #000000; padding: 1pt 4pt; background-color: #ffff00; font-family: Calibri, sans-serif; font-size: 11pt; width: 100%" bgcolor="#ffff00">'
  + '<p style="margin: 0pt">Πλαίσιο από άλλο πρόγραμμα</p></td></tr></tbody></table>';

test("apply changes only what the spec names", () => {
  const el = body(PASTED), p = el.querySelector("p");
  assert.deepEqual(B.read(p).paddingPt, { top: 1, right: 4, bottom: 1, left: 4 });
  assert.deepEqual(B.read(p).marginPt, { top: 0, right: 0, bottom: 8, left: 36 });
  assert.equal(B.read(p).widthPx, null);
  assert.equal(B.apply([p], B.read(p)).ok, true);
  assert.equal(el.innerHTML, PASTED);
  B.apply([p], { fill: "#eeeeee" });
  assert.equal(el.innerHTML, PASTED.replaceAll("#ffff00", "#eeeeee"));
  B.apply([p], { borders: { top: null }, paddingPt: { left: 9 } });
  assert.equal(cellStyle(el, "border-top"), null);
  assert.equal(cellStyle(el, "border-bottom"), "1pt solid #000000");
  assert.deepEqual(B.read(p).paddingPt, { top: 1, right: 4, bottom: 1, left: 9 });
  assert.equal(el.firstChild.hasAttribute("width"), false);
  B.apply([p], { marginPt: { left: 0 } });
  assert.equal(el.firstChild.getAttribute("width"), "100%");
  B.apply([p], { widthPx: 300 });
  assert.equal(cellStyle(el, "width"), "300px");
  assert.deepEqual(lint(el), []);
});

test("a box that would show nothing is refused", () => {
  const el = body(PASTED + "<p>μετά</p>"), html = el.innerHTML;
  assert.equal(B.apply([el.querySelector("p")], { borders: { top: null, right: null, bottom: null, left: null }, fill: null }).reason, "empty");
  assert.equal(B.apply([el.lastChild], { paddingPt: 6 }).reason, "value");
  assert.equal(el.innerHTML, html);
});

test("what a table of another program draws itself goes with the first change", () => {
  const el = body('<table border="1" bgcolor="#00ff00" cellpadding="10" width="99999999999999999999" data-cs-style="box"><tbody><tr>'
    + '<td style="border: 10px solid red; border-left: 1pt groove red"><p>α</p></td></tr></tbody></table>');
  const found = B.read(el.querySelector("p"));
  assert.deepEqual(found, B.validate(found));
  assert.deepEqual([found.fill, found.borders.top.widthPt, found.borders.left, found.paddingPt.top, found.widthPx], ["#00ff00", 6, null, 7.5, null]);
  B.apply([el.querySelector("p")], { fill: "#eeeeee", borders: { top: bar } });
  assert.equal(el.firstChild.hasAttribute("border"), false);
  assert.equal(el.firstChild.hasAttribute("bgcolor"), false);
});

test("a new box has the font and the size that somebody named on its cell, else none", () => {
  const fontOf = (html, pick, opts) => {
    const el = body(html);
    B.apply([pick(el)], NOTE, opts);
    assert.deepEqual(CS.out.lintHtml(el.innerHTML, { window }), []);
    return [cellStyle(el, "font-family"), cellStyle(el, "font-size")];
  };
  const caret = { font: { family: "Calibri", sizePt: 11 } };
  const first = (el) => el.querySelector("p,li");
  assert.deepEqual(fontOf("<p>γυμνή</p>", first, caret), ["Calibri, Carlito, Arial, sans-serif", "11pt"]);
  assert.deepEqual(fontOf("<ul><li>στοιχείο</li></ul>", first, caret), ["Calibri, Carlito, Arial, sans-serif", "11pt"]);
  assert.deepEqual(fontOf('<div style="font-family: Georgia, serif"><p style="font-size: 9pt">α</p></div>', first, caret), ["Georgia, serif", "9pt"]);
  assert.deepEqual(fontOf("<p>χωρίς</p>", first), [null, null]);
  assert.deepEqual(fontOf("<p>μέγεθος</p>", first, { font: { family: null, sizePt: 9 } }), [null, "9pt"]);
  assert.deepEqual(fontOf("<p>άκυρη</p>", first, { font: { family: 5, sizePt: NaN } }), [null, null]);
});

test("a box does not change how the text in it looks", () => {
  const el = body('<div style="color: #00b050"><p style="font-family: Georgia, serif; font-size: 20pt; color: #c00000">α</p><p>β</p></div><ul><li>γ <span style="color: #ff0000">δ</span></li></ul>');
  B.apply([...el.querySelectorAll("p")], NOTE, { font: { family: "Calibri", sizePt: 11 } });
  assert.deepEqual(["font-family", "font-size", "color"].map((name) => cellStyle(el, name)), ["Calibri, Carlito, Arial, sans-serif", "11pt", "#00b050"]);
  const item = el.querySelector("li");
  B.apply([item], NOTE);
  B.apply([item], ALL);
  assert.equal(cellStyle(item, "color"), null);
});

test("text without a paragraph in a box does not run into the text beside it", () => {
  const el = body(`πριν${PASTED.replace(/<p.*?<\/p>/, "μέσα <b>δύο</b><br>τρία")}μετά`);
  assert.equal(B.remove(el.querySelector("td")).ok, true);
  assert.deepEqual([...el.childNodes].map((n) => n.textContent), ["πριν", "μέσα δύο", "τρία", "μετά"]);
  assert.equal(CS.cssText.getProp(el.querySelector("p").getAttribute("style"), "font-size"), "11pt");
});

test("odd arguments are refused", () => {
  const el = body("<p>α</p><table><tbody><tr><td>β</td></tr></tbody></table>"), html = el.innerHTML;
  for (const blocks of [[null], [undefined], ["text"], [{}], [[]], [[null]], "p", null, undefined, [el], [el.querySelector("td")], [el.querySelector("tr")]]) {
    assert.equal(B.apply(blocks, NOTE).reason, "selection");
  }
  for (const node of [null, undefined, {}, el.firstChild.firstChild]) {
    assert.equal(B.read(node), null);
    assert.equal(B.remove(node).ok, false);
  }
  assert.equal(el.innerHTML, html);
});
