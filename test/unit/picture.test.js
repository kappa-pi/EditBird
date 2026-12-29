/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/vendor/purify.min.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/picture.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const P = CS.picture;

test("fit keeps the ratio and does not enlarge unless asked", () => {
  assert.deepEqual(P.fit({ width: 800, height: 400 }, { width: 200, height: 200 }), { width: 200, height: 100, scale: 0.25 });
  assert.deepEqual(P.fit({ width: 10, height: 20 }, { width: 100, height: 100 }), { width: 10, height: 20, scale: 1 });
  assert.deepEqual(P.fit({ width: 10, height: 20 }, { width: 100, height: 100 }, { enlarge: true }),
    { width: 50, height: 100, scale: 5 });
  for (const bad of [null, {}, { width: 0, height: 1 }, { width: Number.NaN, height: 1 }, { width: Infinity, height: 1 }]) {
    assert.equal(P.fit(bad, { width: 1, height: 1 }), null);
    assert.equal(P.fit({ width: 1, height: 1 }, bad), null);
  }
});

// Turns and mirrors a small picture cell by cell and takes the crop from it.
function show(grid, rotation, flip) {
  let out = grid;
  for (let turn = 0; turn < rotation / 90; turn += 1) {
    const old = out;
    out = old[0].map((_, x) => old.map((row) => row[x]).reverse());
  }
  if (flip.horizontal) out = out.map((row) => [...row].reverse());
  if (flip.vertical) out = [...out].reverse();
  return out;
}

test("a crop of the shown picture names the same cells of the source", () => {
  const source = Array.from({ length: 4 }, (_, y) => Array.from({ length: 6 }, (__, x) => `${x},${y}`));
  let cases = 0;
  for (const rotation of [0, 90, 180, 270]) {
    for (const flip of [{}, { horizontal: true }, { vertical: true }, { horizontal: true, vertical: true }]) {
      const shown = show(source, rotation, flip);
      for (const [x, y, width, height] of [[0, 0, 1, 1], [1, 2, 3, 2], [2, 1, 2, 3]]) {
        const rect = P.cropRect({ width: 6, height: 4 }, { x, y, width, height }, rotation, flip);
        const wanted = shown.slice(y, y + height).flatMap((row) => row.slice(x, x + width)).sort();
        const got = source.slice(rect.y, rect.y + rect.height).flatMap((row) => row.slice(rect.x, rect.x + rect.width)).sort();
        assert.deepEqual(got, wanted, `${rotation} ${JSON.stringify(flip)} ${x},${y}`);
        assert.deepEqual([rect.outWidth, rect.outHeight], [width, height]);
        cases += 1;
      }
    }
  }
  assert.equal(cases, 48);
});

test("cropRect stays inside and takes odd values", () => {
  const all = P.cropRect({ width: 6, height: 4 }, null, -90);
  assert.deepEqual([all.x, all.y, all.width, all.height, all.outWidth, all.outHeight, all.rotation], [0, 0, 6, 4, 4, 6, 270]);
  const out = P.cropRect({ width: 6, height: 4 }, { x: -50, y: 99, width: 1000, height: -3 });
  assert.deepEqual([out.x, out.y, out.width, out.height], [0, 3, 6, 1]);
  assert.equal(P.cropRect({ width: 6, height: 4 }, null, 45), null);
  assert.equal(P.cropRect({ width: 6, height: 4 }, { x: Number.NaN, y: 0, width: 1, height: 1 }), null);
  assert.equal(P.cropRect(null, null), null);
});

test("output size follows the shown size and never exceeds the source", () => {
  const natural = { width: 4000, height: 3000 };
  assert.deepEqual(P.outputSize(natural, null, { width: 400 }),
    { width: 400, height: 300, shownWidth: 400, shownHeight: 300, resample: true });
  assert.deepEqual(P.outputSize(natural, null, { width: 400 }, 192),
    { width: 800, height: 600, shownWidth: 400, shownHeight: 300, resample: true });
  assert.deepEqual(P.outputSize(natural, { x: 0, y: 0, width: 200, height: 100 }, { width: 400 }, 192),
    { width: 200, height: 100, shownWidth: 400, shownHeight: 200, resample: false });
  assert.deepEqual(P.outputSize(natural, null, null),
    { width: 4000, height: 3000, shownWidth: 4000, shownHeight: 3000, resample: false });
  assert.equal(P.outputSize(null, null, null), null);
  assert.equal(P.outputSize(natural, null, null, 0), null);
});

const imgOf = (made) => {
  const doc = new window.DOMParser().parseFromString("<!DOCTYPE html><body><p><img src=\"cid:a\"></p>", "text/html");
  const img = doc.querySelector("img");
  for (const [name, value] of Object.entries(made.attrs)) if (value !== null) img.setAttribute(name, value);
  if (made.style) img.setAttribute("style", made.style);
  if (made.paragraph) img.parentElement.setAttribute("style", `text-align: ${made.paragraph}`);
  return img;
};

test("what attributes() writes passes the output rules and reads back", () => {
  let cases = 0;
  for (const align of ["inline", "left", "center", "right"]) {
    for (const wrap of [false, true]) {
      for (const border of [null, { width: 1.5, style: "dashed", color: "#ff0000" }]) {
        const settings = { widthPx: 120, heightPx: 80, align, wrap, border, hspace: 10, vspace: 0 };
        const made = P.attributes(settings);
        const img = imgOf(made);
        const wrapped = wrap && (align === "left" || align === "right");
        assert.deepEqual(CS.out.lintHtml(img.parentElement.outerHTML, { window }).map((f) => f.rule), border ? ["picture-border"] : []);
        assert.deepEqual(P.read(img), { ...settings, wrap: wrapped, hspace: wrapped ? 10 : null, vspace: wrapped ? 0 : null });
        cases += 1;
      }
    }
  }
  assert.equal(cases, 16);
});

test("a wrapped picture has align, hspace, float and margin", () => {
  const made = P.attributes({ widthPx: 100, heightPx: 50, align: "right", wrap: true });
  assert.deepEqual(made.attrs, { width: "100", height: "50", align: "right", hspace: "12", vspace: "6", border: null });
  assert.equal(made.style, "float: right; margin: 4.5pt 9pt");
});

test("the rest of the style stays, what is written again goes", () => {
  const made = P.attributes({ widthPx: 1, heightPx: 1 },
    "border-radius: 4px; box-shadow: 1px 1px #000; float: left; width: 50%; margin: 2px; border-top-width: 9px");
  assert.equal(made.style, "border-radius: 4px; box-shadow: 1px 1px #000");
});

test("a picture with its border drawn in has no rounded corners that would cut it", () => {
  const img = imgOf({ attrs: { border: "3" }, style: "margin: 2pt; border-radius: 4px; border-top-left-radius: 9px; box-shadow: 1px 1px #000; border: 2pt solid #c00000; width: 20px", paragraph: null });
  P.drawnBorder(img, { dataUrl: "data:image/png;base64,AA==", width: 28, height: 26 });
  assert.equal(img.getAttribute("style"), "margin: 2pt; box-shadow: 1px 1px #000; width: 28px");
  assert.equal(img.hasAttribute("border"), false);
});

test("hostile settings", () => {
  const made = P.attributes({
    widthPx: 1e9, heightPx: 1e300, align: "toString", wrap: true,
    border: { width: 99, style: "url(x)", color: "red;position:fixed" }, hspace: -5,
  }, null);
  assert.deepEqual(made.attrs, { width: "1", height: "10000", align: null, hspace: null, vspace: null, border: null });
  assert.equal(made.style, "border: 6pt solid #000000");
  assert.equal(P.attributes({ align: "left", wrap: true, hspace: "x", vspace: 1e9 }).attrs.vspace, "200");
  assert.equal(P.attributes({ align: "left", wrap: true, hspace: "x" }).attrs.hspace, "12");
});

test("read takes foreign pictures", () => {
  const img = imgOf({ attrs: { align: "LEFT" }, style: "width: 75pt; border: solid red", paragraph: null });
  assert.deepEqual(P.read(img), {
    widthPx: 100, heightPx: null, align: "left", wrap: true,
    border: { width: 2.25, style: "solid", color: "#ff0000" }, hspace: 0, vspace: 0,
  });
  assert.equal(P.read(imgOf({ attrs: { width: "x" }, style: "border: 1px none", paragraph: null })).border, null);
});

test("a caption block passes the output rules and the sanitiser, and reads back", () => {
  const picture = '<img src="cid:part1@example.org" width="200" height="150" alt="Tree">';
  const text = 'Figure 1: <b>a & "b"</b>';
  const parse = (html) => new window.DOMParser().parseFromString(html, "text/html");
  for (const align of ["inline", "left", "center", "right"]) {
    for (const wrap of [false, true]) {
      const settings = { text, widthPx: 200, align, wrap, hspace: 16, vspace: 8, font: { family: "Calibri, Carlito, Arial, sans-serif", sizePt: 11 } };
      const html = P.caption(settings, picture);
      // the place on the right needs the block that CS.table.seat() puts round it in the message
      const placed = align === "right" && !wrap ? `<div align="right">${html}</div>` : html;
      assert.deepEqual(CS.out.lintHtml(placed, { window }), [], `${align} ${wrap}`);
      const clean = CS.sanitize.clean(html, { window });
      assert.deepEqual([clean.html, clean.removed], [html, []]);
      const doc = parse(html), img = doc.querySelector("img"), found = P.captionOf(img);
      const floats = wrap && (align === "left" || align === "right");
      assert.deepEqual([found.text, found.widthPx, found.align, found.wrap, found.hspace, found.vspace],
        [text, 200, align, floats, floats ? 16 : null, floats ? 8 : null]);
      assert.equal(found.cell.textContent, text);
      assert.equal(img.outerHTML, picture);
      assert.equal(doc.querySelectorAll("b").length, 0);
    }
  }
  assert.equal(P.captionOf(parse(P.caption({ text: "x", widthPx: 9 }, `<a href="https://example.org/">${picture}</a>`)).querySelector("img")).text, "x");
  assert.match(P.caption({ text: null, widthPx: 9 }, picture), /<br><\/td><\/tr><\/tbody><\/table>$/);
  assert.match(P.caption({ text: "x", widthPx: 9, font: { family: 'a"; color: red', sizePt: 0 } }, picture), /padding: 3pt 0pt 0pt">x</);
  for (const settings of [null, {}, { text: "", widthPx: 9 }, { text: " \n ", widthPx: 9 }, { text: "x" }, { text: "x", widthPx: 0 }]) {
    assert.equal(P.caption(settings, picture), null);
  }
  assert.equal(P.caption({ text: "x", widthPx: 9 }, ""), null);
});

test("only a marked table of the form is a caption block", () => {
  const block = P.caption({ text: "x", widthPx: 9 }, "<img>");
  const of = (html) => P.captionOf(new window.DOMParser().parseFromString(html, "text/html").querySelector("img"));
  assert.equal(of(block).text, "x");
  assert.equal(of(block.replace("x</td>", "<b>one</b><br>two <p>three</p></td>")).text, "one two three");
  for (const other of [block.replace(' data-cs-style="caption"', ""), block.replace("<img>", "<img>text"), block.replace("<img>", "<img><img>"),
    block.replace("x</td>", "x</td><td>y</td>"), block.replace("x</td>", "<img></td>"), block.replace("</tbody>", "<tr><td>y</td></tr></tbody>"),
    "<img>", "<table><tr><td><img></td></tr><tr><td>x</td></tr></table>"]) {
    assert.equal(of(other), null, other);
  }
  for (const none of [null, undefined, "x", 5, {}, window.document, window.document.createElement("p")]) assert.equal(P.captionOf(none), null);
});

test("bytes of a data: address", () => {
  for (const length of [0, 1, 2, 3, 100, 101]) {
    const url = `data:image/png;base64,${Buffer.alloc(length).toString("base64")}`;
    assert.equal(P.dataUrlBytes(url), length);
  }
  assert.equal(P.dataUrlBytes("data:text/plain,a%20b"), 3);
  assert.equal(P.dataUrlBytes("data:image/png;filename=a.png;base64,QUJD\r\nRA=="), 4);
  assert.equal(P.dataUrlBytes("https://example.com/a.png"), null);
  assert.equal(P.dataUrlBytes("data:nocomma"), null);
  assert.equal(P.dataUrlBytes(null), null);
});

test("when to offer compression", () => {
  const small = { width: 200, height: 100 };
  assert.equal(P.needsCompress(3 * 1024 * 1024), true);
  assert.equal(P.needsCompress(300 * 1024, small), true);
  assert.equal(P.needsCompress(300 * 1024, { width: 1000, height: 1000 }), false);
  assert.equal(P.needsCompress(100 * 1024, small), false);
  assert.equal(P.needsCompress(300 * 1024), false);
  assert.equal(P.needsCompress(null, small), false);
});

test("the limit of a side keeps the ratio", () => {
  assert.deepEqual(P.fit({ width: 30000, height: 300 }, { width: 20000, height: 20000 }),
    { width: 10000, height: 100, scale: 1 / 3 });
  const out = P.outputSize({ width: 20000, height: 1000 }, null, null);
  assert.deepEqual([out.width, out.height, out.shownWidth, out.shownHeight], [10000, 500, 10000, 500]);
  assert.deepEqual(P.attributes({ widthPx: 20000, heightPx: 1000 }).attrs.height, "500");
  for (const width of [1e6 + 1, 1e21]) {
    assert.equal(P.cropRect({ width, height: 10 }, null), null);
    assert.equal(P.fit({ width, height: 10 }, { width: 10, height: 10 }), null);
    assert.equal(P.outputSize({ width, height: 10 }, null, null), null);
  }
});

test("without one side the size of the picture is left alone", () => {
  for (const settings of [{ widthPx: 10 }, { heightPx: 10 }, {}, { widthPx: 10, heightPx: -1 }, null]) {
    const made = P.attributes(settings);
    assert.equal("width" in made.attrs || "height" in made.attrs, false);
    assert.deepEqual(made.warnings, ["size"]);
  }
  assert.deepEqual(P.attributes({ widthPx: 1, heightPx: 1 }).warnings, []);
});

test("a border that lets the page through has the colour that is seen on white", () => {
  for (const [color, want] of [["rgba(255, 0, 0, 0.5)", "#ff8080"], ["#0000ff80", "#7f7fff"], ["#f008", "#ff7777"], ["rgb(0 0 0 / 25%)", "#bfbfbf"], ["rgba(1, 2, 3, 1)", "#010203"], ["rgba(9, 9, 9, 0)", "#ffffff"]]) {
    assert.equal(P.read(imgOf({ attrs: {}, style: `border: 2pt solid ${color}` })).border.color, want, color);
  }
  for (const [color, is] of [["rgba(255, 0, 0, 0.5)", true], ["", true], ["hsl(0, 1%, 1%)", false], ["currentcolor", false], ["rgba(1, 2, 3, x)", false]]) {
    assert.equal(P.isColorRead(imgOf({ attrs: {}, style: `border: 2pt solid ${color}` })), is, color);
  }
});

test("a border that is too thin to be drawn is none", () => {
  const style = (width) => P.attributes({ widthPx: 1, heightPx: 1, border: { width } }).style;
  assert.deepEqual([style(0.004), style(0.24), style(0.25)], ["", "", "border: 0.25pt solid #000000"]);
});

test("read takes the forms other programs write", () => {
  const read = (attrs, style = null) => P.read(imgOf({ attrs, style, paragraph: null }));
  const sides = (attrs, style) => {
    const { widthPx, heightPx } = read(attrs, style);
    return [widthPx, heightPx];
  };
  assert.deepEqual(sides({ width: "320px", height: " 200.4 " }), [320, 200]);
  assert.deepEqual(sides({ width: "100%", height: "2e2" }), [null, 2]);
  assert.deepEqual(sides({ width: "auto", height: "-5" }, "height: 75pt"), [null, 100]);
  assert.deepEqual(read({ border: "2" }).border, { width: 1.5, style: "solid", color: "#000000" });
  assert.equal(read({ border: "0" }).border, null);
  assert.equal(read({ border: "2" }, "border: none").border, null);
  const wrapped = read({ hspace: "3", vspace: "4" }, "float: right; margin: 0 0 7.5pt 11.25pt");
  assert.deepEqual([wrapped.hspace, wrapped.vspace], [15, 10]);
  const attribute = read({ align: "left", hspace: "3", vspace: "4" });
  assert.deepEqual([attribute.hspace, attribute.vspace], [3, 4]);
  assert.equal(read({}, "display: block; margin: 0 auto").align, "center");
  for (const none of [null, undefined, "x", 5, {}, window.document]) assert.equal(P.read(none), null);
});

test("no function throws on odd arguments", () => {
  const odd = [null, undefined, Symbol("x"), 10n, "x", 5, [], {}, () => 1, { width: Symbol("x"), height: 1n }];
  for (const one of odd) {
    for (const two of odd) {
      P.fit(one, two, two);
      P.cropRect({ width: 5, height: 5 }, one, two, one);
      P.outputSize(one, two, one, two);
      P.attributes({ widthPx: one, heightPx: two, align: one, wrap: 1, border: { width: 1, style: one, color: two }, hspace: one }, two);
      P.attributes(one, two);
      P.caption({ text: one, widthPx: 5, align: two, wrap: one, hspace: two, font: one }, "<img>");
      P.caption(one, two);
      P.needsCompress(one, two);
    }
    P.dataUrlBytes(one);
  }
  assert.equal(P.cropRect({ width: 5, height: 5 }, null, 90n), null);
});
