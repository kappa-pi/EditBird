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

test("merge: without a size in the message the columns grow to the size that it shows", async () => {
  const clip = await real("excel-range");
  const merged = (target) => {
    const { html } = paste(clip, { mode: "merge", target });
    return { html, widths: [...bodyOf(html).querySelectorAll("col")].map((col) => Number(col.getAttribute("width"))) };
  };
  const own = [176, 161, 59, 73, 66, 103, 88, 81];
  const shown = merged({ shownPt: 22 });
  assert.deepEqual(shown.widths, own.map((w) => 2 * w));
  assert.doesNotMatch(shown.html, /font-size/);
  for (const shownPt of [9, 11, 0, NaN, undefined]) assert.deepEqual(merged({ shownPt }).widths, own);
  assert.deepEqual(merged({ sizePt: 11, shownPt: 22 }).widths, own);
});

test("a mail copied from the reading window: only the tables of Word and Outlook are read as theirs", () => {
  const cells = "<td width=100 style='padding:0cm 5.4pt 0cm 5.4pt;font-size:11.0pt'><p class=MsoNormal>one</p></td><td width=50 style='font-size:11.0pt'><p class=MsoNormal>two</p></td>";
  const clip = (table, row = "") => `<div class="WordSection1"><p class="MsoNormal" style="margin:0cm;font-size:11.0pt">Dear all</p><table ${table}><tr ${row}>${cells}</tr></table></div>`;
  const widths = (html, options) => {
    const { html: result, warnings } = paste(html, options);
    assert.deepEqual(warnings, []);
    return [...tablesOf(bodyOf(result)), ...cellsOf(bodyOf(result))];
  };
  const large = { mode: "merge", target: { sizePt: 22 } };
  for (const [table, row] of [["class=MsoNormalTable", ""], ["class='MsoTableGrid'", ""], ["", "style='mso-yfti-irow:0'"], ["style='mso-yfti-tbllook:1184'", ""]]) {
    assert.deepEqual(widths(clip(table, row)), ["150", "86", "50"], table + row);
    assert.deepEqual(widths(clip(table, row), large), ["300", "172", "100"], table + row);
  }
  // A table of a web page in the same mail: its widths are without the padding, and nothing widens it.
  assert.deepEqual(widths(clip("class=offer")), [null, "100", "50"]);
  assert.deepEqual(widths(clip("width=150"), large), ["150", "100", "50"]);
  // A clip that names Word as its program holds only tables of Word.
  assert.deepEqual(widths(WORD(clip(""))), ["150", "86", "50"]);
  // Without any class the rows still say who wrote the table.
  const bare = "<table><tr style='mso-yfti-irow:0'><td width=100 style='font-size:11.0pt'>one</td></tr></table>";
  assert.equal(CS.paste.detect(bare).source, "office");
  assert.deepEqual(widths(bare, large), ["200", "200"]);
});

test("the true line width counts in every clip that states it", () => {
  const clip = "<table><tr><td style='border:solid #000 1.0pt;mso-border-alt:solid #000 .5pt'>x</td></tr></table>";
  assert.equal(CS.paste.detect(clip).source, "office");
  for (const mode of ["keep", "merge"]) {
    assert.equal(CS.paste.officeCss.borderSides(styleOf(bodyOf(paste(clip, { mode }).html).querySelector("td"))).top, ".5pt solid #000000");
  }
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

// ---- mails that classic Outlook wrote (test/clips/real-outlook-*), as a selection copied from the reading window ----
const outlook = (name) => file(`real-outlook-${name}.html`);
const cut = (text, from, to) => text.slice(text.indexOf(from), text.lastIndexOf(to) + to.length);
// The same after a web mail: classes renamed, or gone.
const renamed = (html) => html.replace(/class="(Mso\w+)"/g, 'class="x_$1"');
const classless = (html) => html.replace(/ class="Mso\w+"/g, "");
const TARGET = { fontFamily: "Georgia", sizePt: 13, color: "#1f497d" };

test("tables of an Outlook mail are told as Outlook's, also from the selection alone and with renamed classes", async () => {
  const page = await outlook("tables");
  const selection = cut(page, "<table", "</table>");
  assert.doesNotMatch(selection, /mso-/);
  assert.deepEqual(CS.paste.detect(page), { source: "word", hasStyle: true, named: true });
  const styles = CS.paste.officeCss.createStyles();
  for (const clip of [selection, renamed(selection), classless(selection)]) {
    assert.deepEqual(CS.paste.detect(clip), { source: "word", hasStyle: false, named: false });
    const tables = [...bodyOf(clip).querySelectorAll("table")];
    assert.deepEqual(tables.map((table) => CS.paste.isWordTable(table, styles)), [true, true, true]);
  }
  for (const mode of ["keep", "merge"]) {
    const { html, warnings } = paste(selection, { mode, target: TARGET });
    assert.deepEqual(warnings, []);
    assert.deepEqual(CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error"), []);
    assert.equal(paste(renamed(selection), { mode, target: TARGET }).html, html);
    assert.equal(paste(classless(selection), { mode, target: TARGET }).html, html);
    const body = bodyOf(html);
    // 147 px less the padding of 2 x 5.4 pt; the table with its lines of 1 pt
    assert.deepEqual(tablesOf(body), ["446", "244", "244"]);
    const [table] = body.querySelectorAll("table");
    assert.deepEqual([...table.rows].map((tr) => tr.cells.length), [3, 3, 3, 2, 3, 2]);
    assert.deepEqual([...table.rows[0].cells].map((c) => c.getAttribute("width")), ["133", "133", "133"]);
    const line = "1.0pt solid #000000";
    assert.deepEqual(CS.paste.officeCss.borderSides(styleOf(table.rows[0].cells[0])), { top: line, right: line, bottom: line, left: line });
    assert.equal(CS.paste.officeCss.borderSides(styleOf(table.rows[5].cells[1])).bottom, "2.25pt double #ff0000");
    assert.deepEqual([0, 2, 3, 4].map((i) => styleOf(table.rows[i].cells[0]).get("background-color")), ["#2f5597", "#dae3f3", "#fff2cc", "#e2f0d9"]);
    assert.equal(colorOf([...table.rows[0].cells[0].querySelectorAll("*")].at(-1)), "#ffffff");
  }
  // The page brings the size of its text, so its tables grow; the selection does not say one.
  const large = { mode: "merge", target: { sizePt: 24 } };
  assert.deepEqual(tablesOf(bodyOf(paste(page, large).html)), ["892", "488", "488"]);
  assert.deepEqual(tablesOf(bodyOf(paste(selection, large).html)), ["446", "244", "244"]);
});

test("one of the two signs of a Word cell alone does not make a web table Word's", async () => {
  const cell = (style) => `<table><tr><td width=200 style="${style}">x</td></tr></table>`;
  for (const style of ["border: 1px solid windowtext; padding: 4px", "border: 1px solid #000; padding: 0cm 5.4pt 0cm 5.4pt",
    "border: 1px solid windowtext; padding: 0cm 5.4pt 3pt", "color: windowtext; padding: 0cm 5.4pt 0cm 5.4pt",
    // Word writes all four sides, the zeros with their unit.
    "border: 1px solid windowtext; padding: 0 5.4pt", "border: 1px solid windowtext; padding: 0cm 5.4pt", "border: 1px solid windowtext; padding: 0 5.4pt 0 5.4pt"]) {
    assert.equal(CS.paste.detect(cell(style)).source, "other", style);
  }
  for (const style of ["border:solid windowtext 1.0pt;padding:0in 5.4pt 0in 5.4pt", "padding: 0cm 5.4pt 0cm 5.4pt; border-width: 1pt; border-top: 1pt solid windowtext;"]) {
    assert.equal(CS.paste.detect(cell(style)).source, "word", style);
  }
  assert.equal(CS.paste.detect("<p>border: windowtext; padding: 0cm 5.4pt 0cm 5.4pt</p><table><tr><td>x</td></tr></table>").source, "other");
});

test("a class or a cell of Word counts in a tag only, not in words, a title or a comment", () => {
  const cell = "<td style='border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt'>";
  for (const [clip, source] of [["<p style='mso-margin-top-alt:auto'>write class=MsoNormal there</p>", "office"],
    ["<p style='mso-margin-top-alt:auto' title='write class=MsoNormal there'>x</p>", "office"], ["<!-- <p class=MsoNormal> --><p>x</p>", "other"],
    [`<!-- ${cell} --><p>t</p>`, "other"], [`<!--><table><tr>${cell}t</td></tr></table>`, "word"], ["<p title='a > b' class=MsoNormal>x</p>", "word"],
    ["<!--[if !supportLists]><!--><p\nCLASS = 'MsoNormal'>x</p><!--<![endif]-->", "word"], ["<p data-class=MsoNormal>x</p>", "other"]]) {
    assert.equal(CS.paste.detect(clip).source, source, clip);
  }
  const { html } = paste("<p style='mso-margin-top-alt:auto'>write class=MsoNormal there</p>");
  assert.doesNotMatch(html, /margin/);
  for (const clip of ["<td 5.4pt ".repeat(60000), "<table x_Mso ".repeat(60000), `<td style='${"padding:7.2px;".repeat(20000)}' width=1>`, "<a ".repeat(60000), "<!--".repeat(60000), "a".repeat(200000), '<a "'.repeat(60000), "<a '<a \"".repeat(30000)]) {
    const before = performance.now();
    CS.paste.detect(`${clip} class=Mso <a ${clip}`);
    assert.ok(performance.now() - before < 1000, clip.slice(0, 12));
  }
});

test("tables of Outlook without lines, or as a web mail writes them, are told by Word's padding and the width said twice", async () => {
  const selection = classless(cut(await outlook("tables"), "<table", "</table>"));
  const bare = selection.replace(/border(?:-\w+)*:(?!collapse)[^;"]*;/g, "");
  assert.doesNotMatch(bare, /windowtext|Mso\w+Table/);
  const padding = (value) => (text) => text.replace(/padding:0cm 5\.4pt 0cm 5\.4pt/g, value);
  const all = [["446", "244", "244"], ["133", "133", "133"]];
  for (const [what, clip, [tables, cells]] of [
    ["no lines", bare, [["441", "240", "240"], all[1]]],
    ["black lines", selection.replace(/windowtext/g, "#000000"), all],
    ["short padding", padding("padding:0cm 5.4pt")(selection), all],
    ["padding in px", padding("padding:0px 7.2px")(selection), all],
    ["padding side by side", padding("padding-top:0in;padding-right:5.4pt;padding-bottom:0in;padding-left:5.4pt")(selection), all],
    ["renamed class, no padding", '<table class="x_MsoNormalTable"><tr><td width=100>a</td><td width=50>b</td></tr></table>', [["150"], ["100", "50"]]],
    ["renamed twice", '<table class="x_x_MsoTableGrid"><tr><td width=100 style="padding:0cm 3.0pt 0cm 3.0pt">a</td></tr></table>', [["100"], ["92"]]],
  ]) {
    assert.equal(CS.paste.detect(clip).source, "word", what);
    for (const mode of ["keep", "merge"]) {
      const { html, warnings } = paste(clip, { mode, target: TARGET });
      assert.deepEqual(warnings, [], what);
      const body = bodyOf(html);
      assert.deepEqual(tablesOf(body), tables, what);
      assert.deepEqual([...body.querySelector("tr").cells].map((c) => c.getAttribute("width")), cells, what);
      // What was pasted and is copied again is no table of Word: its widths are without the padding.
      if (!/class="x_/.test(clip)) assert.equal(CS.paste.detect(html).source, "other", what);
    }
  }
  // In larger text such a table grows, and only once.
  const sized = `<div style="font-size:11.0pt">${bare}</div>`;
  assert.deepEqual(tablesOf(bodyOf(paste(sized, { mode: "merge", target: { sizePt: 22 } }).html)), ["882", "480", "480"]);
  // One sign alone, or a width that does not agree.
  for (const cell of ['width=200 style="width:150.0pt;padding:4px"', 'width=200 style="width:100.0pt;padding:0cm 5.4pt"', 'width=200 style="width:200px;padding:0cm 5.4pt"',
    'width=200 style="padding:0cm 5.4pt"', 'style="width:150.0pt;padding:0cm 5.4pt"', 'width=200 style="width:150.0pt;padding:5.4pt"', 'width=200 style="width:150.0pt;padding:0 15.4pt"']) {
    assert.equal(CS.paste.detect(`<table><tr><td ${cell}>x</td></tr></table>`).source, "other", cell);
  }
  assert.equal(CS.paste.detect('<table title="x_MsoNormalTable"><tr><td>x_Mso</td></tr></table>').source, "other");
});

// One line for each item: its text, its mark, how many lists it stands in and its left margin.
const outline = (body) => [...body.querySelectorAll("li")].map((li) => {
  let depth = 0;
  for (let node = li.parentElement; node; node = node.parentElement) if (node.matches("ul, ol")) depth += 1;
  const own = [...li.childNodes].filter((node) => !node.matches?.("ul, ol")).map((node) => node.textContent).join("").trim();
  const margin = (styleOf(li).get("margin-left") ?? "").replace(/^0pt$/, "");
  return `${own}|${styleOf(li.parentElement).get("list-style-type") ?? li.parentElement.localName}|${depth}|${margin}`;
});

test("lists of an Outlook mail keep their marks and levels", async () => {
  const page = await outlook("lists");
  const selection = cut(page, "<ol", "</ol>");
  assert.deepEqual([CS.paste.detect(page).source, CS.paste.detect(selection).source, CS.paste.detect(renamed(selection)).source], ["word", "word", "office"]);
  for (const clip of [page, selection, renamed(selection)]) {
    for (const mode of ["keep", "merge"]) {
      const { html, warnings } = paste(clip, { mode, target: TARGET });
      assert.deepEqual(warnings, []);
      assert.deepEqual(CS.out.lintHtml(html, { window }), []);
      const body = bodyOf(html);
      assert.equal(CS.list.read(body).valid, true);
      assert.deepEqual(outline(body), ["First step|decimal|1|", "Second step|decimal|1|", "Third step|decimal|1|", "Apples|disc|1|", "Pears|disc|1|",
        "Level one|decimal|1|", "Level two|lower-alpha|2|", "Level three|lower-roman|3|", "Level two again|lower-alpha|2|", "Level one again|decimal|1|",
        "a bullet below a number|circle|2|"]);
    }
  }
});

test("a list directly in a list, without an item before it, keeps its marks and its level", () => {
  for (const [html, lines] of [
    ['<ol start="2" type="1"><ul type="circle"><li>a</li></ul></ol>', ["a|circle|1|36pt"]],
    ['<ul><ol type="a"><li>a</li><li>b</li></ol></ul>', ["a|lower-alpha|1|36pt", "b|lower-alpha|1|36pt"]],
    ['<ol start="2"><ol type="a"><li>a</li></ol></ol>', ["a|lower-alpha|1|36pt"]],
    ['<ol start="4"><!-- x --> <ol type="a"><li>a</li></ol><li>four</li><li>five</li></ol>', ["a|lower-alpha|1|36pt", "four|ol|1|", "five|ol|1|"]],
    ['<ol><ol type="a"><ol type="i"><li>a</li></ol></ol></ol>', ["a|lower-roman|1|72pt"]],
    ['<ol><ul type="circle"><li>a</li></ul><ol type="a"><li>b</li></ol><li>c</li></ol>', ["a|circle|1|36pt", "b|lower-alpha|1|36pt", "c|ol|1|"]],
    // Without a kind of its own a bullet follows its level.
    ["<ul><ul><li>a<ul><li>b</li></ul></li></ul></ul>", ["a|circle|1|36pt", "b|square|2|"]],
    ["<ol><li>one</li><ul><ol type='i'><li>a</li></ol></ul><li>two</li></ol>", ["one|ol|1|", "a|lower-roman|2|36pt", "two|ol|1|"]],
    // What was right stays as it was.
    ["<ol><li>one</li><ul type='circle'><li>a</li></ul><li>two</li></ol>", ["one|ol|1|", "a|circle|2|", "two|ol|1|"]],
    ["<ol style='margin-left:18pt'><ul type='circle'><li style='margin-left:6pt'>a</li></ul></ol>", ["a|circle|1|60pt"]],
    // A list that ends with an item stands directly before: the inner list goes into that item.
    ['<ol><li>one</li><li>two</li></ol>\n<!-- x --><ol start="3"><ul type="circle"><li>a</li><li>b</li></ul></ol>', ["one|ol|1|", "two|ol|1|", "a|circle|2|", "b|circle|2|"]],
    ['<ul><li>one</li></ul><ul><ul><li>a</li></ul></ul>', ["one|ul|1|", "a|ul|2|"]],
    ['<ul><li>one</li></ul><ol start="2"><ol type="a"><li>a</li></ol><li>two</li></ol>', ["one|ul|1|", "a|lower-alpha|2|", "two|ol|1|"]],
    ['<ol><li>one</li></ol><ol start="2"><ul type="circle"><li>a</li></ul></ol><ol start="2"><ol type="a"><li>b</li></ol></ol>', ["one|ol|1|", "a|circle|2|", "b|lower-alpha|1|36pt"]],
    ['<ol><li>one</li></ol><ol><ol><ol type="i"><li>a</li></ol></ol></ol>', ["one|ol|1|", "a|lower-roman|2|36pt"]],
    // Not directly before, or no item at its end.
    ['<ol><li>one</li></ol><p>x</p><ol start="2"><ul type="circle"><li>a</li></ul></ol>', ["one|ol|1|", "a|circle|1|36pt"]],
    ['<ol><li>one</li></ol>x<ol start="2"><ul type="circle"><li>a</li></ul></ol>', ["one|ol|1|", "a|circle|1|36pt"]],
    ['<ol><li>one</li><ul type="disc"><li>c</li></ul></ol><ol start="2"><ul type="circle"><li>a</li></ul></ol>', ["one|ol|1|", "c|disc|2|", "a|circle|1|36pt"]],
    ['<ol><ul type="disc"><li>c</li></ul></ol><ol start="2"><ul type="circle"><li>a</li></ul></ol>', ["c|disc|1|36pt", "a|circle|1|36pt"]],
    // Word counts and places a second list in one item wrongly.
    ['<ol><li>one<ul type="disc"><li>c</li></ul></li></ol><ol start="2"><ol type="a"><li>a</li></ol></ol>', ["one|ol|1|", "c|disc|2|", "a|lower-alpha|1|36pt"]],
    ['<ol><li>one</li></ol><ol start="2"><ul type="circle"><li>a</li></ul><ol type="a"><li>b</li></ol></ol>', ["one|ol|1|", "a|circle|1|36pt", "b|lower-alpha|1|36pt"]],
    // An item that would hand its look on to the list.
    ['<ol><li dir="rtl">one</li></ol><ol start="2"><ul type="circle"><li>a</li></ul></ol>', ["one|ol|1|", "a|circle|1|36pt"]],
  ]) {
    for (const mode of ["keep", "merge"]) {
      const { html: result, warnings } = paste(html, { mode });
      assert.deepEqual(warnings, [], html);
      assert.deepEqual(CS.out.lintHtml(result, { window }), [], html);
      assert.deepEqual(outline(bodyOf(result)), lines, html);
      assert.equal(CS.list.read(bodyOf(result)).valid, true);
    }
  }
  const [four] = [...bodyOf(paste('<ol start="4"><ol type="a"><li>a</li></ol><li>four</li></ol>').html).querySelectorAll("li")].slice(1);
  assert.equal(four.getAttribute("value"), "4");
  const rtl = bodyOf(paste('<ol dir="rtl" style="color:#c00000"><ul type="circle"><li>a</li></ul></ol>').html);
  assert.equal(rtl.querySelector("ul").getAttribute("dir"), "rtl");
  assert.equal(styleOf(rtl.querySelector("li")).get("margin-right"), "36pt");
  assert.equal(colorOf(rtl.querySelector("li")), "#c00000");
  const colors = (style, inner = "") => [...bodyOf(paste(`<ol><li style="${style}">one</li></ol><ol><ul type="circle"><li style="${inner}">a</li></ul></ol>`).html).querySelectorAll("li")].map(colorOf);
  assert.deepEqual(colors("color:#c00000"), ["#c00000", null]);
  assert.deepEqual(colors("color:#c00000", "color:#1f497d"), ["#c00000", "#1f497d"]);
});

test("a list item keeps a margin in em, rem or %", () => {
  const margins = (html, options) => {
    const { html: result, warnings } = paste(html, options);
    assert.deepEqual(warnings, []);
    assert.deepEqual(CS.out.lintHtml(result, { window }), [], html);
    return [...bodyOf(result).querySelectorAll("li")].map((li) => ["top", "right", "bottom", "left"].map((side) => styleOf(li).get(`margin-${side}`) ?? "-").join(" "));
  };
  const lifted = (style) => `<ol><ul type="circle"><li style="${style}">a</li></ul></ol>`, plain = (style) => `<ul><li style="${style}">a</li></ul>`;
  for (const [html, want] of [
    [plain("margin-left:2em"), "0pt - 0pt 24pt"], [lifted("margin-left:2em"), "0pt - 0pt 60pt"],
    [plain("margin:.5em 0 .5em 2em"), "6pt 0pt 6pt 24pt"], [plain("font-size:20pt;margin-left:2rem"), "0pt - 0pt 24pt"],
    [plain("font-size:20pt;margin-left:2em"), "0pt - 0pt 40pt"],
    [`<div style="font-size:10pt">${plain("margin-left:2em")}</div>`, "0pt - 0pt 20pt"],
    // A size that is itself counted from the one around it.
    [plain("font-size:1.5em;margin-left:2em"), "0pt - 0pt 36pt"], [plain("font-size:150%;margin-left:2em"), "0pt - 0pt 36pt"],
    [plain("font:2em Arial;margin-left:1em"), "0pt - 0pt 24pt"], [plain("font-size:1.5em;font-size:10pt;margin-left:2em"), "0pt - 0pt 20pt"],
    [`<div style="font-size:20pt"><ul style="font-size:.5em"><li style="margin-left:2em">a</li></ul></div>`, "0pt - 0pt 20pt"],
    [`<div style="font-size:20pt">${plain("font-size:2rem;margin-left:1em")}</div>`, "0pt - 0pt 24pt"],
    [`<style>ul{font-size:10pt}.a{font-size:2em}</style><ul><li class="a" style="margin-left:2em">a</li></ul>`, "0pt - 0pt 40pt"],
    ['<ol><li>one</li></ol><ol start="2"><ul type="circle"><li style="margin-left:1em">a</li></ul></ol>', ["0pt - 0pt -", "0pt - 0pt 12pt"]],
    // The one that counts, by the rules of a style sheet.
    [plain("margin-left:10pt;margin-left:2em"), "0pt - 0pt 24pt"], [plain("margin-left:2em;margin-left:10pt"), "0pt - 0pt 10pt"],
    [`<style>li{margin-left:2em}.a{margin-left:3em}</style><ul><li class="a">a</li></ul>`, "0pt - 0pt 36pt"],
    [plain("margin-left:-2em"), "0pt - 0pt 0pt"], [lifted("margin-left:-2em"), "0pt - 0pt 36pt"],
    // The place is not known.
    [plain("margin-left:5%"), "0pt - 0pt -"], [lifted("margin-left:5%"), "0pt - 0pt 36pt"],
  ]) for (const mode of ["keep", "merge"]) assert.deepEqual(margins(html, { mode }), [want].flat(), html);
  // 700 px are 525 pt, less 30 pt for each list around the item.
  for (const [html, want] of [[plain("margin-left:10%"), "0pt - 0pt 49.5pt"], [lifted("margin-left:10%"), "0pt - 0pt 82.5pt"],
    [`<table><tr><td>${plain("margin-left:10%")}</td></tr></table>`, "0pt - 0pt -"]]) {
    for (const mode of ["keep", "merge"]) assert.deepEqual(margins(html, { mode, target: { roomPx: 700 } }), [want], html);
  }
  // Other elements are read as before.
  assert.equal(paste('<p style="margin-left:2em">x</p>').html, "<p>x</p>");
  assert.equal(paste('<p style="font-size:1.5em">x</p>').html, "<p>x</p>");
  assert.match(paste('<style>p{margin-left:10pt}</style><p style="margin-left:2em">x</p>').html, /margin-left: 10pt/);
  assert.equal(CS.paste.fallback({ html: plain("margin-left:2em") }, { window }).html.includes("em"), false);
  // The Reading part hands match() the declarations of an element as they are, and gets them back so.
  const { match } = CS.paste.officeCss.compile("p, li { color: red; margin-top: 1em }");
  for (const tag of ["p", "li"]) assert.deepEqual([...match(tag, [], false, [["margin-left", "2em", false]])], [["color", "#ff0000"], ["margin-left", "2em"]]);
  assert.deepEqual(CS.paste.officeCss.expand("margin", "2em 0"), [["margin-right", "0pt"], ["margin-left", "0pt"]]);
});

test("a list after a coloured item does not take its colour", () => {
  const colors = (html, options) => {
    const { html: result, warnings } = paste(html, options);
    assert.deepEqual(warnings, []);
    assert.deepEqual(CS.out.lintHtml(result, { window }), [], html);
    const body = bodyOf(result);
    assert.equal(CS.list.read(body).valid, true);
    const walker = body.ownerDocument.createTreeWalker(body, 4), found = [];
    while (walker.nextNode()) if (walker.currentNode.data.trim()) found.push(`${walker.currentNode.data.trim()} ${colorOf(walker.currentNode.parentElement)}`);
    return found.join(", ");
  };
  const red = "color:#c00000";
  const word = (level, style, text) => `<p class=MsoListParagraph style='${style}mso-list:l0 level${level} lfo1'><span style='mso-list:Ignore'>${level === 1 ? "1." : "a."}&nbsp;</span>${text}</p>`;
  for (const [html, want] of [
    [`<ol><li>one</li><li style="${red}">two</li><ul><li>a</li></ul><li>three</li></ol>`, "one null, two #c00000, a null, three null"],
    [`<ol><li style="${red}"><b>two</b> x<p>y</p>z</li><ul><li>a</li></ul></ol>`, "two #c00000, x #c00000, y #c00000, z #c00000, a null"],
    [`<ol><li style="${red}">two</li><ul type="disc"><li>a</li></ul><ol type="a"><li>b</li></ol></ol>`, "two #c00000, a null, b null"],
    // A list that stands in the item in the clip has its colour, also when another one joins it.
    [`<ol><li style="${red}">two<ul><li>own</li></ul></li><ul><li>a</li></ul></ol>`, "two #c00000, own #c00000, a null"],
    [`<ol><li style="${red}">two<ul><li>own</li></ul></li></ol>`, "two #c00000, own #c00000"],
    // Word's black is the colour of the message.
    [WORD(`<ol><li class=MsoNormal style="${red}">two</li><ul><li class=MsoNormal style="color:black">a</li></ul></ol>`), "two #c00000, a null"],
    [WORD(word(1, `${red};`, "two") + word(2, "", "a") + word(2, "color:black;", "b")), "two #c00000, a null, b null"],
    // A colour around the lists is said on the inner one.
    [`<ol style="color:#1f497d"><li style="${red}">two</li><ul><li>a</li></ul></ol>`, "two #c00000, a #1f497d"],
    [`<ol><li style="${red}">two</li><ul><li style="color:#008000">a</li></ul></ol>`, "two #c00000, a #008000"],
  ]) assert.equal(colors(html), want, html);
  // The number keeps the colour wherever the list has one of its own.
  const [li] = bodyOf(paste(`<ol><li style="${red}">two</li><ul><li style="color:#008000">a</li></ul></ol>`).html).querySelectorAll("li");
  assert.equal(styleOf(li).get("color"), "#c00000");
  // Light text goes nowhere without its fill.
  const { html } = paste('<ol><li style="color:white;background:navy">two</li><ul><li>a</li></ul></ol>');
  assert.match(html, /<span style="color: #ffffff; background-color: #000080">two<\/span>/);
  assert.equal(colors(`<ol><li style="${red}">two</li><ul><li>a</li></ul></ol>`, { mode: "merge", target: TARGET }), "two #1f497d, a #1f497d");
});

test("a list after an item with a fill does not stand on it", () => {
  const fills = (html) => {
    const { html: result, warnings } = paste(html);
    assert.deepEqual(warnings, []);
    assert.deepEqual(CS.out.lintHtml(result, { window }), [], html);
    return [...bodyOf(result).querySelectorAll("li, li span, ul, ol")].filter((el) => styleOf(el).get("background-color"))
      .map((el) => `${el.localName} ${styleOf(el).get("background-color")} ${el.textContent.trim()}`);
  };
  const fill = "background:#ffff00", span = ["span #ffff00 two"];
  for (const [html, want] of [
    [`<ol><li>one</li><li style="${fill}">two</li><ul><li>a</li></ul><li>three</li></ol>`, span],
    [`<ol><li style="${fill};color:#c00000">two</li><ul><li style="color:#008000">a</li></ul></ol>`, span],
    [`<ol style="color:#1f497d"><li style="${fill};color:#c00000">two</li><ul><li>a</li></ul></ol>`, span],
    // Nothing goes where no list would stand on it.
    [`<ol><li style="${fill}">two</li><li>three</li></ol>`, ["li #ffff00 two"]],
    [`<ol><li style="${fill}">two<ul><li>own</li></ul></li></ol>`, ["li #ffff00 twoown"]],
    [`<ol><li style="${fill}">two</li><ul><li style="background:#ddebf7">a</li></ul></ol>`, ["li #ffff00 twoa", "li #ddebf7 a"]],
  ]) assert.deepEqual(fills(html), want, html);
});

test("merge: a table grows no wider than its place, and its columns keep their shares", async () => {
  const merged = async (name, target) => {
    const body = bodyOf(paste(await real(name), { mode: "merge", target }).html);
    return { table: Number(tablesOf(body)[0]), cols: [...body.querySelectorAll("col")].map((c) => Number(c.getAttribute("width"))), cells: cellsOf(body).slice(0, 4).map(Number) };
  };
  const own = [176, 161, 59, 73, 66, 103, 88, 81], total = 807;
  const { cols } = await merged("excel-range", { shownPt: 12.75, roomPx: 874 });
  assert.ok(cols.reduce((a, b) => a + b, 0) <= 874 && cols.reduce((a, b) => a + b, 0) > 874 - cols.length);
  cols.forEach((w, i) => assert.ok(Math.abs(w / own[i] - 874 / total) < 0.02, `${w}`));
  // Enough room: as without a limit. Less than the table has: its own width.
  assert.deepEqual((await merged("excel-range", { sizePt: 22, roomPx: 5000 })).cols, own.map((w) => 2 * w));
  for (const roomPx of [807, 300, 1]) assert.deepEqual((await merged("excel-range", { sizePt: 22, roomPx })).cols, own);
  for (const roomPx of [0, -5, NaN, undefined]) assert.deepEqual((await merged("excel-range", { sizePt: 22, roomPx })).cols, own.map((w) => 2 * w));
  assert.equal((await merged("word-table", { sizePt: 22, roomPx: 700 })).table, 700);
  assert.equal((await merged("word-table", { sizePt: 22, roomPx: 500 })).table, 517);
  // An indent of the table's own takes its part of the place; one that hangs out on the left gives none.
  const indented = (margin) => WORD(`<table class=MsoNormalTable style='margin-left:${margin}'><tr><td width=300 style='font-size:10.0pt'>one</td><td width=300 style='font-size:10.0pt'>two</td></tr></table>`);
  for (const [margin, width] of [["60.0pt", 620], ["-5.4pt", 700], ["600.0pt", 600]]) {
    const body = bodyOf(paste(indented(margin), { mode: "merge", target: { sizePt: 20, roomPx: 700 } }).html);
    assert.equal(cellsOf(body).map(Number).reduce((a, b) => a + b, 0), width, margin);
  }
  // A table in a table grows as the one around it.
  const inner = "<table class=MsoNormalTable><tr><td width=100 style='font-size:11.0pt'>in</td></tr></table>";
  const clip = WORD(`<table class=MsoNormalTable><tr><td width=400 style='font-size:11.0pt'>${inner}</td></tr></table>`);
  assert.deepEqual(tablesOf(bodyOf(paste(clip, { mode: "merge", target: { sizePt: 22, roomPx: 600 } }).html)), ["600", "150"]);
});

test("only a property says that Word wrote a clip, not its words", () => {
  const table = "<table width=300><tr><td width=300 style='padding:0 10pt;font-size:10pt'>x</td></tr></table>";
  for (const words of ["mso-yfti-irow", "mso-list", "MsoNormal"]) {
    const { html, source } = paste(`<p style='mso-margin-top-alt:auto'>about ${words}</p>${table}`, { mode: "merge", target: { sizePt: 20 } });
    assert.equal(source, "office");
    assert.doesNotMatch(html, /<p[^>]*margin/, words);
    assert.deepEqual(tablesOf(bodyOf(html)), ["300"], words);
  }
  for (const mark of ["<p style='mso-list:l0 level1 lfo1'>x</p>", "<p class='a MsoNormal' style='mso-margin-top-alt:auto'>x</p>"]) {
    assert.match(paste(mark).html, /margin-top: 0pt/, mark);
  }
});

test("the true width of a line counts only for a line of the same style", () => {
  const top = (style) => CS.paste.officeCss.borderSides(styleOf(bodyOf(paste(`<table><tr><td style='${style}'>x</td></tr></table>`).html).querySelector("td"))).top;
  assert.equal(top("border:solid #333 1.0pt;mso-border-alt:double #333 1.5pt"), "1.0pt solid #333333");
  assert.equal(top("border:dashed #333 1.0pt;mso-border-alt:solid #333 .5pt"), "1.0pt dashed #333333");
  assert.equal(top("border:dashed #333 1.0pt;mso-border-alt:dashed #333 .5pt"), ".5pt dashed #333333");
  // A line that only Word has, or none named: the width still counts.
  assert.equal(top("border:dashed #333 1.0pt;mso-border-alt:dash-small-gap #333 .5pt"), ".5pt dashed #333333");
  assert.equal(top("border:dashed #333 1.0pt;mso-border-alt:#333 .5pt"), ".5pt dashed #333333");
  assert.equal(top("border:dashed #333 1.0pt;mso-border-alt:#333 .5pt;mso-border-top-alt:solid #333 .25pt"), "1.0pt dashed #333333");
});
