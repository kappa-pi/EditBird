/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The bytes Word and Excel put on the clipboard for whole selections (test/clips/real-*), and the
// rules that came out of them: line widths, list spacing, picture types, colours, column widths, size.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import "../../tools/make-expected.mjs";

const { CS } = globalThis;
const { window } = new JSDOM("");

const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;
const paste = (html, options) => CS.paste.run({ html }, { window, mode: "keep", ...options });
const file = (name) => readFile(new URL(`../clips/${name}`, import.meta.url), "utf8");
// As the paste event carries it: the page without the header that counts its bytes.
const real = async (name) => (await file(`real-${name}.cfhtml`)).replace(/^[\s\S]*?(?=<html)/, "");
const styleOf = (element) => {
  const styles = CS.paste.officeCss.createStyles();
  return styles.of(element);
};
const colorOf = (element) => {
  for (let node = element; node && node.localName !== "body"; node = node.parentElement) {
    if (styleOf(node).has("color")) return styleOf(node).get("color");
  }
  return null;
};
const WORD = (body, style = "") => `<html><head><meta name=ProgId content=Word.Document><style>${style}</style></head>`
  + `<body><!--StartFragment-->${body}<!--EndFragment--></body></html>`;
const EXCEL = (rows, style = "") => "<html><head><meta name=ProgId content=Excel.Sheet><style>td {color: black; font-size: 11.0pt; "
  + `font-family: Calibri, sans-serif; vertical-align: bottom; white-space: nowrap} ${style}</style></head>`
  + `<body><table width=200 style='width:150pt'><!--StartFragment--><col width=100 span=2 style='width:75pt'>${rows}<!--EndFragment--></table></body></html>`;

const NAMES = ["word-document", "word-table", "word-list", "word-text", "excel-range"];

test("the header of a stored clip counts its bytes right", async () => {
  for (const name of NAMES) {
    const bytes = await readFile(new URL(`../clips/real-${name}.cfhtml`, import.meta.url));
    const at = (key) => Number(new RegExp(`${key}:(\\d+)`).exec(bytes.toString("latin1"))[1]);
    assert.match(bytes.subarray(0, at("StartFragment")).toString(), /<!--StartFragment-->$/);
    assert.match(bytes.subarray(at("EndFragment")).toString(), /^<!--EndFragment-->/);
    assert.equal(at("EndHTML"), bytes.length);
  }
});

test("real clips: no lint error, no Office leftovers, no local address, in both ways", async () => {
  for (const name of NAMES) {
    for (const mode of ["keep", "merge"]) {
      const { html, warnings, source } = paste(await real(name), { mode, target: { fontFamily: "Georgia", sizePt: 13, color: "#1f497d" } });
      assert.equal(source, name.split("-")[0]);
      assert.deepEqual(warnings, []);
      assert.deepEqual(CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error"), []);
      assert.doesNotMatch(html, /\sclass=|<style|mso-(?!line-height-rule)|file:|<o:|<v:|<!--|xmlns/i);
    }
  }
});

test("Word table lines have the width that Word shows, not the one it writes for browsers", async () => {
  for (const name of ["word-table", "word-document"]) {
    for (const mode of ["keep", "merge"]) {
      const widths = new Set();
      const cells = [...bodyOf(paste(await real(name), { mode }).html).querySelectorAll("td")];
      assert.equal(cells.length, 15);
      for (const cell of cells) {
        for (const line of Object.values(CS.paste.officeCss.borderSides(styleOf(cell)))) {
          if (line !== "none") widths.add(line);
        }
      }
      assert.deepEqual([...widths].sort(), [".5pt solid #808080", "2.25pt solid #1f4e79"]);
    }
  }
});

test("true line width: a side without a line gets none, a double line stays whole, a paragraph too", () => {
  const cell = (style) => styleOf(bodyOf(paste(WORD(`<table><tr><td width=90 style='${style}'>x</td></tr></table>`)).html).querySelector("td"));
  const sides = (style) => CS.paste.officeCss.borderSides(cell(style));
  assert.deepEqual(sides("border:solid windowtext 1.0pt;border-top:none;mso-border-top-alt:solid windowtext .5pt;mso-border-alt:solid windowtext .5pt"),
    { top: "none", right: ".5pt solid #000000", bottom: ".5pt solid #000000", left: ".5pt solid #000000" });
  assert.equal(sides("border:double windowtext 2.25pt;mso-border-alt:double windowtext .75pt").top, "2.25pt double #000000");
  assert.equal(sides("border:solid red 1.0pt;mso-border-alt:red .75pt").left, ".75pt solid #ff0000");
  assert.equal(sides("border:solid red 1.0pt;mso-border-top-alt:solid red 1.5pt").top, "1.5pt solid #ff0000");
  assert.equal(sides("border:solid red 1.0pt;mso-border-top-alt:solid red 1.5pt").left, "1.0pt solid #ff0000");
  const box = bodyOf(paste(WORD("<p class=MsoNormal style='border:solid windowtext 1.0pt;mso-border-alt:solid windowtext .5pt'>x</p>")).html);
  assert.equal(CS.paste.officeCss.borderSides(styleOf(box.querySelector("td"))).top, ".5pt solid #000000");
});

test("a Word list copied by itself has no space between its items", async () => {
  const items = [...bodyOf(paste(await real("word-list")).html).querySelectorAll("li")];
  assert.equal(items.length, 8);
  assert.deepEqual(items.map((li) => styleOf(li).get("margin-bottom")), ["0pt", "0pt", "0pt", "0pt", "0pt", "0pt", "0pt", "8.0pt"]);
  assert.ok(items.every((li) => styleOf(li).get("margin-top") === "0pt"));
});

test("no space between paragraphs of one style only where Word says so", () => {
  const style = "p.A, p.ACxSpLast, p.B {margin-top: 6.0pt; margin-bottom: 8.0pt; mso-add-space: auto} p.C {margin-top: 6.0pt; margin-bottom: 8.0pt}";
  const body = bodyOf(paste(WORD("<p class=A>1</p>\n<p class=ACxSpLast>2</p><p class=B>3</p><p class=C>4</p><p class=C>5</p>", style)).html);
  const margins = [...body.querySelectorAll("p")].map((p) => [styleOf(p).get("margin-top"), styleOf(p).get("margin-bottom")].join(" "));
  assert.deepEqual(margins, ["6.0pt 0pt", "0pt 8.0pt", "6.0pt 8.0pt", "6.0pt 8.0pt", "6.0pt 8.0pt"]);
});

test("the type of a picture follows its bytes", async () => {
  const { labelled } = CS.paste.pictures;
  const [png, jpeg, gif] = ["iVBORw0KGgoAAAANSUhEUg==", "/9j/4AAQSkZJRg==", "R0lGODlhAQABAA=="];
  assert.equal(labelled(`data:image/png;base64,${jpeg}`), `data:image/jpeg;base64,${jpeg}`);
  assert.equal(labelled(`data:image/jpeg;base64,${png}`), `data:image/png;base64,${png}`);
  assert.equal(labelled(`data:image/bmp;base64,\r\n${gif}`), `data:image/gif;base64,\r\n${gif}`);
  for (const same of [`data:image/png;base64,${png}`, `data:image/jpg;base64,${jpeg}`, "data:image/png;base64,AAAA", "data:image/webp;base64,UklGRg==", "https://example.org/a.png"]) {
    assert.equal(labelled(same), same);
  }
  const odd = { toString: () => `data:image/png;base64,${jpeg}` };
  for (const same of [undefined, null, 5, odd]) assert.equal(labelled(same), same);
  const [img] = bodyOf(paste(await real("word-document")).html).querySelectorAll("img");
  assert.match(img.getAttribute("src"), /^data:image\/jpeg;base64,\/9j\//);
  assert.deepEqual([img.getAttribute("width"), img.getAttribute("height")], ["151", "75"]);
  const files = [{ name: "a.png", type: "image/png", dataUrl: `data:image/png;base64,${jpeg}` }];
  const offered = CS.paste.run({ html: "<p>x <img src='file:///a.png' width=5 height=5></p>", files }, { window, mode: "keep" });
  assert.match(offered.html, /src="data:image\/jpeg;/);
  const strange = CS.paste.run({ html: "<p>x <img src='file:///a.png' width=5 height=5></p>", files: [{ name: "a.png", dataUrl: odd }] }, { window, mode: "keep" });
  assert.ok(strange.warnings.every((w) => w.id !== "fallback"));
});

test("the fixed black of Word and Excel is not written, except on a fill", async () => {
  const sheet = paste(await real("excel-range")).html;
  assert.doesNotMatch(sheet, /[^-]color: #000000/);
  const cell = (text) => [...bodyOf(sheet).querySelectorAll("td")].find((td) => td.textContent === text);
  assert.equal(colorOf(cell("Pier")), null);
  assert.equal(colorOf(cell("Item")), "#ffffff");
  assert.equal(colorOf(cell("Βάθρο")), "#c00000");
  for (const black of ["black", "#000000", "windowtext", "rgb(0, 0, 0)"]) {
    const filled = bodyOf(paste(EXCEL("<tr><td class=a>one</td><td class=b>two</td></tr>", `.a, .b {color: ${black}} .b {background: yellow}`)).html);
    assert.deepEqual([...filled.querySelectorAll("td")].map(colorOf), [null, "#000000"], black);
    const text = bodyOf(paste(WORD(`<p class=MsoNormal style='color:${black}'>plain <span style='background:yellow'>marked</span> <b>bold</b></p>`
      + `<p class=MsoNormal style='color:red'>red <i style='color:${black}'>black</i></p><p><font color="${black}">old</font></p>`)).html);
    assert.equal(colorOf(text.querySelector("p")), null);
    assert.equal(colorOf(text.querySelector("b")), null);
    assert.equal(colorOf(text.querySelector("span")), "#000000");
    // Inside coloured text only the black itself keeps it from being red.
    assert.equal(colorOf(text.querySelector("i")), "#000000");
    assert.equal(text.querySelector("font"), null);
  }
  const web = "<style>p {color: black}</style><p>x</p>";
  assert.equal(colorOf(bodyOf(paste(web).html).querySelector("p")), "#000000");
});

test("text without a colour takes the one of the message, not that of the cell or item around it", async () => {
  const clip = await real("word-text");
  const within = async (place, mode = "keep") => {
    const body = bodyOf(paste(clip, { mode, place, target: { color: "#1f497d" } }).html);
    const find = (text) => [...body.querySelectorAll("*")].findLast((e) => e.textContent.includes(text));
    return [colorOf(find("Opening")), colorOf(find("redtext"))];
  };
  assert.deepEqual(await within({ color: "#1f497d", base: "#203040" }), ["#203040", "#c00000"]);
  assert.deepEqual(await within({ color: "#1f497d", base: null }), [null, "#c00000"]);
  assert.deepEqual(await within(undefined), [null, "#c00000"]);
  assert.equal((await within(undefined, "merge"))[0], "#1f497d");
  // Black without a second colour to write stays, or it would turn into the colour of the cell.
  const cell = (place) => colorOf(bodyOf(paste(EXCEL("<tr><td>one</td><td>two</td></tr>"), { place }).html).querySelector("td"));
  assert.equal(cell({ color: "#1f497d", base: null }), "#000000");
  assert.equal(cell({ color: "#1f497d", base: "#203040" }), "#203040");
});

test("a Word table has the width of its columns, a given width stays", async () => {
  const table = bodyOf(paste(await real("word-table")).html).querySelector("table");
  // 113 + 170 + 94 + 132, as the cells say, two lines of 3 px and three of 2/3 px
  assert.equal(table.getAttribute("width"), "517");
  assert.equal(styleOf(table).get("width"), "517px");
  const given = (attributes, width = "90") => bodyOf(paste(WORD(`<table ${attributes}><tr><td width=${width}>x</td></tr></table>`)).html).querySelector("table");
  assert.equal(given("width=300").getAttribute("width"), "300");
  assert.equal(given("style='width:100.0%'").getAttribute("width"), null);
  assert.equal(given("", "50%").getAttribute("width"), null);
});

test("merge: columns grow with larger text and never shrink", async () => {
  const clip = await real("excel-range");
  const widths = (sizePt) => {
    const body = bodyOf(paste(clip, { mode: "merge", target: { sizePt } }).html);
    const { rows } = body.querySelector("table");
    for (const cell of rows[1].cells) assert.equal(styleOf(cell).get("width"), `${cell.getAttribute("width")}px`);
    return [...body.querySelectorAll("col")].map((col) => Number(col.getAttribute("width")));
  };
  const own = [176, 161, 59, 73, 66, 103, 88, 81];
  for (const sizePt of [undefined, 9, 11]) assert.deepEqual(widths(sizePt), own);
  assert.deepEqual(widths(22), own.map((w) => 2 * w));
  // The size is that of most of the text, wherever the clip says it; without one nothing grows.
  const width = (html) => bodyOf(paste(html, { mode: "merge", target: { sizePt: 22 } }).html).querySelector("td").getAttribute("width");
  const sheet = (style) => "<html><head><meta name=ProgId content=Excel.Sheet><style>.a {font-size: 11.0pt} .t {font-size: 20.0pt}</style></head><body><table>"
    + `<tr><td width=100 class=${style}>most of the text</td></tr><tr><td class=t>title</td></tr></table></body></html>`;
  assert.equal(width(sheet("a")), "200");
  assert.equal(width(sheet("t")), "110");
  assert.equal(width("<html><head><meta name=ProgId content=Excel.Sheet></head><body><table><tr><td width=100></td><td></td></tr><tr><td></td><td></td></tr></table></body></html>"), "100");
});

const tablesOf = (body) => [...body.querySelectorAll("table")].map((table) => table.getAttribute("width"));
const cellsOf = (body) => [...body.querySelectorAll("td, th")].map((cell) => cell.getAttribute("width"));

test("a Word table whose cells name no lines is converted, not handed on", async () => {
  const clip = await file("made-word-tables.html");
  const convert = (options) => {
    const { html, warnings, source } = paste(clip, options);
    assert.equal(source, "word");
    assert.deepEqual(warnings, []);
    assert.deepEqual(CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error"), []);
    return bodyOf(html);
  };
  const keep = convert();
  assert.deepEqual([tablesOf(keep), cellsOf(keep)], [["500", "201"], ["186", "286", "86", "86"]]);
  const [name, role, ruled, bare] = keep.querySelectorAll("td");
  assert.equal(styleOf(name).get("background-color"), "#d9d9d9");
  for (const cell of [name, role, ruled, bare]) {
    assert.match(styleOf(cell).get("font-family"), /^Calibri,/);
    assert.equal(styleOf(cell).get("font-size"), "11.0pt");
  }
  assert.equal(colorOf(role.querySelector("span")), "#c00000");
  const line = ".5pt solid #000000";
  assert.deepEqual(CS.paste.officeCss.borderSides(styleOf(ruled)), { top: line, right: line, bottom: line, left: line });
  assert.equal(CS.paste.officeCss.borderSides(styleOf(bare)), null);

  const merged = convert({ mode: "merge", target: { fontFamily: "Georgia", sizePt: 13, color: "#1f497d" } });
  assert.deepEqual([tablesOf(merged), cellsOf(merged)], [["591", "238"], ["220", "338", "102", "102"]]);
  assert.equal(styleOf(merged.querySelector("td")).get("background-color"), "#d9d9d9");
  assert.match(styleOf(merged.querySelector("td")).get("font-family"), /^Georgia,/);
});

test("no table of a Word clip costs the paste", () => {
  const line = "border:solid black 1.0pt";
  for (const [table, widths] of [
    ["<tr><td width=400>a</td><td width=50>b</td></tr>", ["450"]],
    [`<tr><td width=100 style='border:inherit'>a</td><td width=50 style='${line}'>b</td></tr>`, ["153"]],
    ["<tr></tr><tr><td width=80>a</td><td width=90>b</td></tr>", ["170"]],
    ["", [null]],
    [`<tr><td width=400 style='${line}'><table><tr><td width=100>in</td><td width=60>ner</td></tr></table></td></tr>`, ["403", "160"]],
    ["<tr><td width=100 style='mso-border-alt:solid windowtext .5pt'>a</td><td width=50 style='mso-border-top-alt:solid red .75pt'>b</td></tr>", ["150"]],
    ["<tr><td width=100 rowspan=2>a</td><td width=50 colspan=2>b</td></tr><tr><td width=20>c</td><td width=30>d</td></tr>", ["150"]],
  ]) {
    for (const mode of ["keep", "merge"]) {
      const { html, warnings } = paste(WORD(`<p class=MsoNormal>x</p><table>${table}</table>`), { mode });
      assert.deepEqual(warnings, [], table);
      assert.deepEqual(tablesOf(bodyOf(html)), widths, table);
    }
  }
});

test("merge widens the tables of Word and Excel only", async () => {
  const merged = (html, sizePt) => {
    const body = bodyOf(paste(html, { mode: "merge", target: { sizePt } }).html);
    return [...tablesOf(body), ...cellsOf(body)];
  };
  const web = "<table width=600 style='font-size:10pt'><tr><td width=200>one</td><td width=400>two two two</td></tr></table>";
  for (const sizePt of [12, 20]) {
    assert.deepEqual(merged(web, sizePt), ["600", "200", "400"]);
    assert.deepEqual(merged(`<html><head><meta name=ProgId content=PowerPoint.Slide></head><body>${web}</body></html>`, sizePt), ["600", "200", "400"]);
  }
  const sheet = "<html><head><meta name=ProgId content=Excel.Sheet><style>td {font-size: 11.0pt}</style></head><body><table>"
    + "<tr><td width=100>one</td><td width=50>two</td></tr></table></body></html>";
  assert.deepEqual(merged(sheet, 22), [null, "200", "100"]);
  assert.deepEqual(merged(await file("made-word-tables.html"), 22), ["1000", "402", "372", "572", "172", "172"]);
});

test("a width never leaves the numbers", async () => {
  const widths = (html, sizePt) => {
    const result = paste(html, { mode: "merge", target: { sizePt } }).html;
    assert.doesNotMatch(result, /width[^;>]*(?:Infinity|NaN|e\+|\d{5})/);
    return cellsOf(bodyOf(result));
  };
  const clip = await file("made-word-tables.html");
  for (const sizePt of [1e308, Infinity, NaN]) assert.deepEqual(widths(clip, sizePt), ["186", "286", "86", "86"]);
  const table = (style, width = 100) => WORD(`<p style='${style}'>most of the text of this clip</p><table><tr><td width=${width}>x</td></tr></table>`);
  assert.deepEqual(widths(table("font-size:.0001pt"), 13), ["100"]);
  // Four times is the most that a table grows.
  assert.deepEqual(widths(table("font-size:9.0pt"), 36), ["400"]);
  assert.deepEqual(widths(table("font-size:9.0pt"), 37), ["100"]);
});

test("a cell does not repeat what its row says or what changes nothing", async () => {
  const row = (html) => bodyOf(paste(EXCEL(html)).html).querySelector("tr");
  const same = row("<tr><td>12.50</td><td align=right>two words</td></tr>");
  assert.equal(same.getAttribute("valign"), "bottom");
  assert.doesNotMatch(same.innerHTML, /vertical-align|\salign=/);
  assert.equal(styleOf(same.cells[0]).has("white-space"), false);
  assert.equal(styleOf(same.cells[1]).get("white-space"), "nowrap");
  assert.equal(styleOf(same.cells[1]).get("text-align"), "right");
  const mixed = row("<tr><td>one</td><td style='vertical-align:top'>two</td></tr>");
  assert.equal(mixed.hasAttribute("valign"), false);
  assert.deepEqual([...mixed.cells].map((c) => styleOf(c).get("vertical-align")), ["bottom", "top"]);
  for (const text of ["a-b", "13/06/2026", "1 200"]) {
    assert.equal(styleOf(row(`<tr><td>${text}</td><td>x</td></tr>`).cells[0]).get("white-space"), "nowrap", text);
  }
});
