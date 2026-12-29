/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Detection, the style block, Word lists and tables, Excel tables, pictures, the clip tool.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { readClip, runClip } from "../../tools/make-expected.mjs";
import { readReplacement, scrubText } from "../../tools/scrub-clip.mjs";

const { CS } = globalThis;
const { window } = new JSDOM("");

const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;
const paste = (html, options) => CS.paste.run({ html }, { window, mode: "keep", ...options });
const errors = (html) => CS.out.lintHtml(html, { window }).filter((f) => f.severity === "error");
const received = (name) => readFile(new URL(`../clips/received-${name}.html`, import.meta.url), "utf8");

test("detect names the program that wrote the clip", async () => {
  const meta = (id) => `<html><head><meta name=ProgId content=${id}></head><body>x</body></html>`;
  assert.equal(CS.paste.detect(meta("Word.Document")).source, "word");
  assert.equal(CS.paste.detect(meta("Excel.Sheet")).source, "excel");
  assert.equal(CS.paste.detect(meta("PowerPoint.Slide")).source, "powerpoint");
  assert.equal(CS.paste.detect('<p class="MsoNormal">x</p>').source, "word");
  assert.equal(CS.paste.detect('<p style="mso-margin-top-alt:auto">x</p>').source, "office");
  assert.equal(CS.paste.detect("<p>x</p>").source, "other");
  assert.equal(CS.paste.detect("<p>x</p>").hasStyle, false);
  assert.equal(CS.paste.detect(meta("Word.Document")).named, true);
  assert.equal(CS.paste.detect('<p class="MsoNormal">x</p>').named, false);
  assert.equal((await readClip("word")).html.startsWith("Version:"), true);
  for (const name of ["word", "excel"]) {
    assert.equal(CS.paste.detect(await received(name)).source, name);
  }
});

test("split takes the fragment, the style blocks and the list rules", async () => {
  const { html } = await readClip("word");
  const parts = CS.paste.split(html);
  assert.doesNotMatch(parts.fragment, /Version:|StartFragment|EndFragment|<style/);
  assert.match(parts.styleText, /MsoNormal/);
  assert.ok(Object.keys(parts.lists).includes("l0:level1"));
});

test("style block: element before class before element.class, the inline style wins", () => {
  const html = '<html><head><style><!-- p {color:red; margin-bottom:1pt} .a {color:green; font-size:12px}'
    + " p.a {color:blue} td {color:windowtext; background:#FFCC00 none; font:italic bold 10pt/12pt Arial}"
    + ' --></style></head><body><!--StartFragment--><p class=a>one</p><p class=a style="color:#000001">two</p>'
    + "<table><tr><td><span>cell</span></td></tr></table><!--EndFragment--></body></html>";
  const body = bodyOf(paste(html).html);
  const [one, two] = body.querySelectorAll("p");
  assert.match(one.getAttribute("style"), /color: #0000ff/);
  assert.match(one.getAttribute("style"), /font-size: 9pt/);
  assert.match(two.getAttribute("style"), /color: #000001/);
  const cell = body.querySelector("td");
  const declared = cell.getAttribute("style");
  assert.match(declared, /(^|; )color: #000000/);
  assert.match(declared, /background-color: #ffcc00/);
  assert.match(declared, /font-style: italic/);
  assert.match(declared, /font-weight: bold/);
  assert.match(declared, /font-size: 10pt/);
  assert.match(declared, /font-family: Arial, /);
  assert.doesNotMatch(declared, /(^|; )(font|background):/);
  // Inherited properties stand on the cell, not on its children.
  assert.equal(body.querySelector("td span"), null);
});

test("Word lists: typed markers stay as text, never left of the text edge", async () => {
  const body = bodyOf(CS.paste.run(await readClip("word"), { window, mode: "keep", lists: "typed" }).html);
  const items = [...body.querySelectorAll("p")].filter((p) => /^((\d+\.)+|•)\s/.test(p.textContent));
  assert.equal(items.length, 9);
  for (const item of items) {
    const value = (name) => CS.cssText.toPt(
      new Map(CS.paste.officeCss.expand("margin", /margin: ([^;]+)/.exec(item.getAttribute("style"))[1]))
        .get(name) ?? CS.cssText.getProp(item.getAttribute("style"), name) ?? "0pt");
    const indent = CS.cssText.toPt(CS.cssText.getProp(item.getAttribute("style"), "text-indent"));
    assert.ok(value("margin-left") + indent >= 0, item.textContent);
    for (const side of ["margin-top", "margin-bottom", "margin-left"]) assert.ok(value(side) >= 0);
    assert.doesNotMatch(item.innerHTML, /Symbol|Wingdings|Courier|Times New Roman/);
  }
});

test("Word tables: padding taken off the widths, fill as bgcolor, font in the cell", async () => {
  const body = bodyOf(runClip(await readClip("word"), "keep").html);
  const table = body.querySelector("table");
  assert.equal(table.getAttribute("cellspacing"), "0");
  assert.match(table.getAttribute("style"), /border-collapse: collapse/);
  const cells = [...body.querySelectorAll("td")];
  assert.deepEqual(cells.map((c) => c.getAttribute("width")), ["346", "146", "106", "66", "146", "106", "66"]);
  assert.equal(cells[0].getAttribute("bgcolor"), "#22b4e6");
  for (const cell of cells) assert.match(cell.getAttribute("style"), /font-family: [^;]+; font-size: 12\.0pt/);
});

const SHEET = '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet>'
  + "<style><!-- td {font-size:11.0pt; font-family:Calibri; color:windowtext} --></style></head><body>"
  + '<table width=300 style="width:225pt"><!--StartFragment-->'
  + "<col width=100 style='width:75pt'><col width=100 style='display:none'><col width=100 style='width:75pt'>"
  + "<tr height=20><td colspan=3 height=20>Title</td></tr>"
  + "<tr height=20 style='display:none'><td>gone</td><td>gone</td><td>gone</td></tr>"
  + "<tr height=20><td rowspan=2>Both</td><td>hidden</td><td x:num>5</td></tr>"
  + "<tr height=30 style='height:22.5pt'><td>hidden</td><td></td></tr>"
  + "<!--EndFragment--></table></body></html>";

test("Excel: widths on every cell, hidden rows and columns gone, numbers to the right", () => {
  const result = paste(SHEET);
  const body = bodyOf(result.html);
  assert.equal(result.source, "excel");
  assert.deepEqual(errors(result.html), []);
  assert.doesNotMatch(result.html, /gone|hidden|display/);
  assert.equal(result.cells, 4);
  const cells = [...body.querySelectorAll("td")];
  assert.deepEqual(cells.map((c) => c.getAttribute("width")), ["200", "100", "100", "100"]);
  assert.equal(cells[0].getAttribute("colspan"), "2");
  assert.equal(cells[1].getAttribute("rowspan"), "2");
  assert.match(cells[2].getAttribute("style"), /text-align: right/);
  // The empty cell holds a line break.
  assert.equal(cells[3].innerHTML, "<br>");
  for (const cell of cells) {
    assert.match(cell.getAttribute("style"), /font-family: Calibri, /);
    // Black is the automatic colour of a sheet: it is not written, and no other colour is.
    assert.doesNotMatch(cell.getAttribute("style"), /color/);
  }
  assert.equal(body.querySelector("table").getAttribute("cellspacing"), "0");
});

const hexBytes = (text) => Buffer.from(text, "latin1").toString("hex");
const PNG_END = "IEND\u00aeB`\u0082";
const PNG = `\u0089PNG-one${PNG_END}`;
// 600 x 300 twips are 40 x 20 px.
const RTF = "{\\rtf1 text {\\*\\shppict{\\pict{\\*\\picprop{\\sp{\\sn a}{\\sv 1}}}\\picw1\\picwgoal600\\pichgoal300\\pngblip\\bliptag-7"
  + `{\\*\\blipuid 00ff}\r\n${hexBytes(PNG)}\r\n}}{\\nonshppict{\\pict\\wmetafile8 0102}}`
  + `{\\pict\\picwgoal600\\pichgoal300\\jpegblip\\bin4 {}}{}}}`;

test("pictures of the RTF: PNG and JPEG in order, metafile twins left out", () => {
  const found = CS.paste.pictures.rtfPictures(RTF);
  assert.deepEqual(found.map((p) => p.type), ["png", "jpeg"]);
  assert.equal(found[0].base64, Buffer.from(PNG, "latin1").toString("base64"));
  assert.deepEqual(found.map((p) => [p.width, p.height]), [[40, 20], [40, 20]]);
  // The size shown is the wanted size times the scale.
  const [half] = CS.paste.pictures.rtfPictures(RTF.replace("\\picwgoal600\\pichgoal300",
    "\\picwgoal1200\\pichgoal600\\picscalex50\\picscaley50"));
  assert.deepEqual([half.width, half.height, half.goalWidth, half.goalHeight], [40, 20, 80, 40]);
  assert.equal(Buffer.from(found[1].base64, "base64").toString("latin1"), "{}}{");
  assert.deepEqual(CS.paste.pictures.rtfPictures(""), []);
  assert.deepEqual(CS.paste.pictures.rtfPictures(undefined), []);
});

test("pictures of a cut RTF are not taken", async () => {
  const { rtf } = await readClip("word");
  assert.equal(CS.paste.pictures.rtfPictures(rtf).length, 1);
  const data = rtf.indexOf("\\pngblip");
  assert.deepEqual(CS.paste.pictures.rtfPictures(rtf.slice(0, data + 200)), []);
  assert.deepEqual(CS.paste.pictures.rtfPictures(`${rtf.slice(0, data + 200)}}}}`), []);
  assert.deepEqual(CS.paste.pictures.rtfPictures(`{\\rtf1{\\pict\\pngblip ${hexBytes("\u0089PNG-one")}}}`), []);
});

test("pictures: kept, taken from the offered file or the RTF, else a placeholder", () => {
  const data = "data:image/png;filename=a.png;base64,iVBORw0KGgo=";
  const images = (list) => bodyOf(list.map((src) => `<img src="${src}" width="40" height="20">`).join(""));
  const sources = (body) => [...body.querySelectorAll("img")].map((img) => img.getAttribute("src"));

  let body = images([data, "file:///tmp/b.png"]);
  let done = CS.paste.pictures.resolve(body, { files: [{ name: "B.png", dataUrl: data }], rtf: RTF });
  assert.deepEqual(done.map((d) => d.status), ["kept", "file"]);
  assert.deepEqual(sources(body), [data, data]);

  body = images(["file:///tmp/a.png", "file:///tmp/b.jpg", "file:///tmp/c.png"]);
  const [, , other] = body.querySelectorAll("img");
  other.setAttribute("width", "43");
  done = CS.paste.pictures.resolve(body, { files: [], rtf: RTF });
  assert.deepEqual(done.map((d) => d.status), ["rtf", "rtf", "placeholder"]);
  assert.match(sources(body)[0], /^data:image\/png;base64,/);
  assert.match(sources(body)[1], /^data:image\/jpeg;base64,/);
  const last = body.querySelectorAll("img")[2];
  assert.deepEqual([last.getAttribute("width"), last.getAttribute("height"), last.getAttribute("alt")], ["43", "20", "Picture"]);
});

test("a picture of the RTF goes to the <img> of its size, never to another one", async () => {
  const { rtf } = await readClip("word");
  const file = (width, height) => `<img width=${width} height=${height} src="file:///tmp/clip_image001.png">`;
  const resolve = (html, options) => {
    const body = bodyOf(html);
    const status = CS.paste.pictures.resolve(body, { rtf, ...options }).map((p) => p.status);
    return { status, sources: [...body.querySelectorAll("img")].map((img) => img.getAttribute("src")) };
  };
  // A drawn shape, then the picture of the RTF (96 x 48).
  const shapeFirst = resolve(file(122, 56) + file(96, 48));
  assert.deepEqual(shapeFirst.status, ["placeholder", "rtf"]);
  const [, bytes] = shapeFirst.sources;
  // A web picture before it does not shift anything; 2 px more or less are the same size.
  assert.deepEqual(resolve(`<img src="https://example.org/a.png">${file(98, 46)}`).status, ["kept", "rtf"]);
  assert.deepEqual(resolve(file(99, 48)).status, ["placeholder"]);
  assert.deepEqual(resolve('<img src="file:///tmp/a.png">').status, ["placeholder"]);
  // The picture is there already: the shape of the same size does not show it again.
  assert.deepEqual(resolve(`<img src="${bytes}">${file(96, 48)}`).status, ["kept", "placeholder"]);
  // Two of one size and one picture: nothing says which one it is.
  assert.deepEqual(resolve(file(96, 48) + file(96, 48)).status, ["placeholder", "placeholder"]);
  // A resized picture is used: the <img> has the wanted size times the scale.
  const halved = rtf.replace("\\picscalex100\\picscaley100", "\\picscalex50\\picscaley50");
  assert.notEqual(halved, rtf);
  assert.deepEqual(resolve(file(96, 48), { rtf: halved }).status, ["placeholder"]);
  const resized = resolve(file(48, 24), { rtf: halved });
  assert.deepEqual(resized.status, ["rtf"]);
  assert.equal(resized.sources[0], resolve(file(96, 48)).sources[0]);
  // A cropped picture holds more than the document shows.
  assert.deepEqual(resolve(file(96, 48), { rtf: rtf.replace("\\piccropl0", "\\piccropl300") }).status, ["placeholder"]);
});

test("an offered picture file needs the name of the <img>, or a clip with nothing else", () => {
  const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const status = (html, name) => CS.paste.pictures.resolve(bodyOf(html), { files: [{ name, dataUrl }] })
    .map((p) => p.status);
  const one = '<img width=5 height=5 src="file:///tmp/clip_image001.png">';
  const two = '<img width=5 height=5 src="file:///tmp/clip_image002.png">';
  assert.deepEqual(status(`<p>${one}</p>`, "image.png"), ["file"]);
  assert.deepEqual(status(one + two, "image.png"), ["placeholder", "placeholder"]);
  assert.deepEqual(status(one + two, "clip_image002.png"), ["placeholder", "file"]);
  assert.deepEqual(status(`<table><tr><td>${one}</td></tr></table>`, "image.png"), ["placeholder"]);
  assert.deepEqual(status(`<table><tr><td>${one}</td></tr></table>`, "clip_image001.png"), ["file"]);
});

test("a picture without a size stays; the caller can give the size", () => {
  const html = '<p>x <img src="https://example.org/a.png" alt="logo"> <img src="https://example.org/b.png" width="20"></p>';
  const without = paste(html);
  assert.deepEqual(without.warnings, [{ id: "picture-unsized", count: 2 }]);
  assert.match(without.html, /<img src="https:\/\/example\.org\/a\.png" alt="logo">/);
  assert.deepEqual(errors(without.html).map((f) => f.rule), ["img-size", "img-size"]);
  const sizes = { "https://example.org/a.png": { width: 40, height: 30 }, "https://example.org/b.png": { width: 40, height: 30 } };
  for (const pictureSizes of [sizes, new Map(Object.entries(sizes))]) {
    const result = paste(html, { pictureSizes });
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(errors(result.html), []);
    const [a, b] = bodyOf(result.html).querySelectorAll("img");
    assert.deepEqual([a, b].map((img) => `${img.getAttribute("width")}x${img.getAttribute("height")}`), ["40x30", "20x15"]);
  }
  for (const pictureSizes of [5, "x", { "https://example.org/a.png": { width: -1, height: "x" } }]) {
    assert.deepEqual(paste(html, { pictureSizes }).warnings, [{ id: "picture-unsized", count: 2 }]);
  }
});

test("a picture file that cannot be had is reported and no file address stays", async () => {
  const clip = await readClip("word");
  clip.html = clip.html.replace(/src="?data:image\/png;base64,[A-Za-z0-9+/=\s]+"?/, 'src="file:///tmp/clip_image001.png"');
  const fromRtf = runClip(clip, "keep");
  assert.deepEqual(fromRtf.pictures, [{ index: 0, status: "rtf" }]);
  assert.deepEqual(fromRtf.warnings, [{ id: "picture-replaced", count: 1 }]);
  const missing = runClip({ ...clip, rtf: "" }, "keep");
  assert.deepEqual(missing.warnings, [{ id: "picture-missing", count: 1 }]);
  for (const result of [fromRtf, missing]) {
    assert.doesNotMatch(result.html, /file:/);
    assert.deepEqual(errors(result.html), []);
  }
});

test("what a paste event delivers from Word, Excel and PowerPoint gives no lint error", async () => {
  for (const name of ["word", "excel", "ppttext"]) {
    for (const mode of ["keep", "merge"]) {
      const result = paste(await received(name), { mode, target: { fontFamily: "Arial", sizePt: 10 } });
      assert.ok(result.html.includes("SAMPLE"), name);
      assert.deepEqual(errors(result.html), []);
      assert.doesNotMatch(result.html, /\sclass=|<style|mso-(?!line-height-rule)|file:/);
    }
  }
});

test("scrub-clip replaces the user name in both path forms and nothing else", () => {
  const folder = ["Us", "ers"].join("");
  const forward = ["C:", folder, "Some One", "AppData"].join("/");
  const back = ["C:", folder, "someone", "AppData"].join("\\");
  const encoded = ["C%3A", folder, "Some%20One", "x"].join("%5C");
  const out = scrubText(`${forward} ${back} ${encoded} Some other text`);
  assert.doesNotMatch(out, /some ?one|Some%20One/i);
  assert.ok(out.endsWith(" Some other text"));
  assert.equal(out.split("user").length - 1, 3);
});

test("scrub-clip replaces a given text everywhere, as written", () => {
  assert.deepEqual(readReplacement("one=two=three"), ["one", "two=three"]);
  assert.equal(readReplacement("one"), null);
  assert.equal(readReplacement("=one"), null);
  assert.equal(scrubText("ONE one ONE$& x", [["ONE", "$1"]]), "$1 one $1$& x");
});

// One page as Word writes it, with these rules and this content.
const page = (rules, content) => "<html><head><meta name=ProgId content=Word.Document><style><!--\n"
  + `${rules}\n--></style></head><body><!--StartFragment-->${content}<!--EndFragment--></body></html>`;
const styleOf = (element, name) => CS.cssText.getProp(element?.getAttribute("style") || "", name);

test("a real list item gets no indent of its own from mso-list", () => {
  const result = paste(page("li.MsoListParagraph {margin:0cm; margin-left:36.0pt; font-size:11.0pt}\n"
    + "@list l0:level1 {text-indent:-18.0pt; font-family:Symbol;}",
  "<ul style='margin-top:0cm'><li class=MsoListParagraph style='margin-left:0cm;mso-list:l0 level1 lfo1'>first</li>"
    + "<li><p class=x style='margin:0cm;mso-list:l0 level1 lfo1'>second</p></li></ul>"));
  const [first, second] = bodyOf(result.html).querySelectorAll("li");
  assert.equal(styleOf(first, "margin"), "0pt");
  assert.equal(styleOf(second.firstElementChild, "margin"), "0pt");
  assert.doesNotMatch(result.html, /text-indent|mso-/);
});

test("a list marker of a symbol font keeps the font when no other character shows it", () => {
  const item = (character) => "<p class=MsoListParagraph style='text-indent:-18pt;mso-list:l0 level1 lfo1'>"
    + `<span style='font-family:Wingdings'><span style='mso-list:Ignore'>${character}<span style='font:7.0pt "Times New Roman"'>`
    + "&nbsp;&nbsp; </span></span></span>text</p>";
  const known = paste(page("", item("\u00a7")), { lists: "typed" });
  assert.match(known.html, /\u25aa/);
  assert.doesNotMatch(known.html, /Wingdings/);
  for (const mode of ["keep", "merge"]) {
    const other = paste(page("", item("\uf0e0")),
      { mode, lists: "typed", target: { fontFamily: "Arial", sizePt: 10 } });
    assert.match(styleOf(bodyOf(other.html).querySelector("p span"), "font-family"), /^Wingdings/);
    assert.deepEqual(errors(other.html), []);
  }
});

test("merge: the colour of the clip stays on its own fills", () => {
  const html = page("p {color:#333333} table {color:#123456}",
    "<p>plain <span style='color:red'>red</span> <span style='background:yellow'>marked</span></p>"
    + "<table><tr><th style='background:#000;color:#fff'>dark <b style='color:lime'>head</b></th><td bgcolor=navy>navy</td><td>none</td></tr></table>");
  const body = bodyOf(paste(html, { mode: "merge", target: { fontFamily: "Arial", sizePt: 10, color: "#1f3864" } }).html);
  assert.equal(styleOf(body.querySelector("p"), "color"), "#1f3864");
  assert.deepEqual([...body.querySelectorAll("p span")].map((e) => styleOf(e, "color")), ["#333333"]);
  assert.deepEqual([...body.querySelectorAll("th, td")].map((e) => styleOf(e, "color")), ["#ffffff", "#123456", "#1f3864"]);
  assert.equal(styleOf(body.querySelector("th b"), "color"), "#00ff00");
});

test("a paragraph or div with a border becomes a table of one cell", () => {
  const html = page("p {margin:0cm; font-size:11.0pt; font-family:Calibri} p.x {border:none; border-bottom:solid windowtext 1.0pt;"
    + " padding:0cm 0cm 1.0pt 0cm; margin-bottom:6.0pt} div.y {border:solid windowtext 1.0pt; padding:1.0pt 4.0pt; margin-left:18pt; background:#EEEEEE}",
  "<p class=x>title</p><div class=y><p style='border:none;padding:0cm'>boxed</p><p>twice</p></div><h2 style='border-top:1pt dotted red'>head</h2>");
  for (const mode of ["keep", "merge"]) {
    const result = paste(html, { mode, target: { fontFamily: "Arial", sizePt: 10 } });
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(CS.out.lintHtml(result.html, { window }), []);
    const [title, box, head] = bodyOf(result.html).querySelectorAll("table");
    assert.deepEqual([title, box, head].map((e) => e.getAttribute("data-cs-style")), ["box", "box", "box"]);
    assert.equal(styleOf(title, "margin"), "0pt 0pt 6.0pt");
    assert.equal(title.getAttribute("width"), "100%");
    const cell = title.querySelector("td");
    assert.equal(styleOf(cell, "border-bottom"), "1.0pt solid #000000");
    assert.equal(styleOf(cell, "border"), null);
    assert.equal(styleOf(cell, "padding"), "0pt 0pt 1.0pt");
    assert.equal(styleOf(cell.querySelector("p"), "margin"), "0pt");
    assert.equal(styleOf(box, "margin"), "0pt 0pt 0pt 18pt");
    assert.equal(box.hasAttribute("width"), false);
    assert.equal(styleOf(box.querySelector("td"), "border"), "1.0pt solid #000000");
    assert.equal(box.querySelector("td").getAttribute("bgcolor"), "#eeeeee");
    assert.equal(box.querySelectorAll("p").length, 2);
    assert.equal(styleOf(head.querySelector("td"), "border-top"), "1pt dotted #ff0000");
    assert.equal(head.querySelector("td > h2").textContent, "head");
  }
  // A table of one cell that the clip has itself is no box.
  const own = paste("<table><tr><td style='border:1pt solid red'>x</td></tr></table>").html;
  assert.equal(bodyOf(own).querySelector("table").hasAttribute("data-cs-style"), false);
  // Elsewhere a border is still given up, with the warning.
  assert.deepEqual(paste("<ul><li style='border:1pt solid red'>x</li></ul>").warnings, [{ id: "border-removed", count: 1 }]);
});

test("borders of a cell are written once, in the shortest form", () => {
  const { borderSides, writeBorders, createStyles } = CS.paste.officeCss;
  const short = (text, bare = true) => {
    const map = new Map(createStyles().read(text));
    writeBorders(map, borderSides(map), bare);
    return [...map].map(([name, value]) => `${name}: ${value}`).join("; ");
  };
  const line = "1pt solid #ff0000";
  assert.equal(short(`border:none;border-top:${line};border-right:${line};border-bottom:${line};border-left:${line}`), `border: ${line}`);
  assert.equal(short(`border:${line};border-top:none;border-left:none;border-right:none`), `border-bottom: ${line}`);
  assert.equal(short(`border:${line};border-top:none;border-left:none`, false), `border: ${line}; border-top: none; border-left: none`);
  assert.equal(short("border:none"), "");
  assert.equal(short("border:none", false), "border: none");
  assert.equal(short("border-style:solid dashed;border-width:1pt 2pt;border-color:red"),
    "border: 2pt dashed #ff0000; border-top: 1pt solid #ff0000; border-bottom: 1pt solid #ff0000");
  assert.equal(short("border:0 solid red;border-left:thick double"), "border-left: thick double");
  assert.equal(borderSides(new Map([["border", "inherit"]])), null);
  assert.equal(borderSides(new Map([["color", "#000000"]])), null);
});

test("important, transparent, mixed and system colours", () => {
  const body = bodyOf(paste(page("p {color:red !important; font-size:10pt} td.d {background:none} .f {color:rgba(0,0,0,.5)}"
    + " .g {color:hsl(120,100%,25%)} .h {color:hsl(0.5turn 100% 50% / 50%)} .i {color:GrayText} .j {color:rgb(0 0 255 / 1)}",
  "<p style='color:blue;font-size:12pt'>a</p><p style='color:blue !important'>b</p>"
    + "<table><tr><td class=d bgcolor=yellow>d</td><td style='background:rgba(0,0,0,0)'>e</td></tr></table>"
    + "<div class=f>f</div><div class=g>g</div><div class=h>h</div><div class=i>i</div><div class=j>j</div>")).html);
  assert.deepEqual([...body.querySelectorAll("p")].map((p) => [styleOf(p, "color"), styleOf(p, "font-size")]),
    [["#ff0000", "12pt"], ["#0000ff", "10pt"]]);
  for (const cell of body.querySelectorAll("td")) {
    assert.equal(cell.hasAttribute("bgcolor"), false);
    assert.equal(styleOf(cell, "background-color"), null);
  }
  assert.deepEqual([...body.querySelectorAll("div")].map((e) => styleOf(e, "color")),
    ["#808080", "#008000", "#80ffff", "#6d6d6d", "#0000ff"]);
});

test("a first line never starts left of the text", () => {
  const body = bodyOf(paste("<p style='margin:-10pt -5pt;text-indent:-18pt'>a</p><p style='text-indent:-18pt;margin-left:36pt'>b</p>").html);
  assert.deepEqual([...body.querySelectorAll("p")].map((p) => styleOf(p, "margin")
    ?? styleOf(p, "margin-left")), ["0pt 0pt 0pt 18pt", "36pt"]);
});

test("text the writer did not see is left out", () => {
  const result = paste(page("", "<p>a<span style='mso-hide:all'>H1</span><span style='font-size:0'>H2</span><b style='opacity:0'>H3</b></p>"
    + "<p style='font-size:0'>H4</p><table><tr><td style='font-size:0'>H5<img width=5 height=5 src='https://example.org/a.png'>"
    + "<span style='font-size:9pt'>seen</span></td><td style='opacity:0'>H6</td><td>c</td></tr></table>"));
  assert.doesNotMatch(result.html, /H\d|font-size: 0/);
  assert.deepEqual(result.warnings, [{ id: "hidden-removed", count: 6 }]);
  const body = bodyOf(result.html);
  assert.equal(body.querySelectorAll("p").length, 1);
  assert.equal(body.querySelectorAll("td").length, 3);
  assert.equal(body.querySelector("td img + span").textContent, "seen");
});

test("the base font goes to paragraphs and cells, not to headings", () => {
  const html = page("p.MsoNormal {font-size:11.0pt; font-family:Aptos}", "<h2>H</h2><pre>x</pre><p>a</p><p>&nbsp;</p>bare");
  const body = bodyOf(paste(html).html);
  assert.equal(styleOf(body.querySelector("h2"), "font-size"), null);
  assert.equal(styleOf(body.querySelector("pre"), "font-family"), null);
  // The replacements of a font the output rules know.
  for (const p of body.querySelectorAll("p, span")) {
    assert.equal(styleOf(p, "font-family"), "Aptos, Calibri, Arial, Helvetica, sans-serif");
    assert.equal(styleOf(p, "font-size"), "11.0pt");
  }
  assert.equal(CS.paste.officeCss.fontFamily('"Odd Font", serif'), "'Odd Font', serif");
  const merged = bodyOf(paste(html, { mode: "merge", target: { fontFamily: "Arial", sizePt: 10 } }).html);
  for (const p of merged.querySelectorAll("p")) assert.match(styleOf(p, "font-family"), /^Arial,/);
});

test("mso-hide hides only in a clip of an Office program", () => {
  const content = "<p>a<span style='mso-hide:all'>H1</span></p>";
  const from = (id) => `<html><head><meta name=ProgId content=${id}></head><body>${content}</body></html>`;
  for (const id of ["Word.Document", "Excel.Sheet", "PowerPoint.Slide"]) {
    const result = paste(from(id));
    assert.doesNotMatch(result.html, /H1/, id);
    assert.deepEqual(result.warnings, [{ id: "hidden-removed", count: 1 }], id);
  }
  // A web page or a newsletter that carries the property: the text is shown there.
  for (const html of [content, from("OneNote.File"), `<style>.x {color: red}</style>${content}`]) {
    const result = paste(html);
    assert.match(result.html, /H1/, html);
    assert.doesNotMatch(result.html, /mso-/);
    assert.deepEqual(result.warnings, []);
  }
});

test("the base font of an Excel clip goes to header cells as to data cells", () => {
  const html = "<html><head><meta name=ProgId content=Excel.Sheet><style><!--\n"
    + "td {font-size:11.0pt; font-family:Calibri, sans-serif}\n--></style></head><body>"
    + "<table><tr><th>head</th><th><b>bold</b></th><th style='font-size:14pt'>large</th></tr>"
    + "<tr><td>data</td><td>more</td><td>last</td></tr></table></body></html>";
  const cells = [...bodyOf(paste(html).html).querySelectorAll("th, td")];
  assert.equal(cells.length, 6);
  for (const cell of cells) {
    assert.match(styleOf(cell, "font-family"), /^Calibri,/, cell.textContent);
    assert.equal(styleOf(cell, "font-size"), cell.textContent === "large" ? "14pt" : "11.0pt");
  }
});

const CLOSED = new Set(("a abbr address b big blockquote br caption center cite code col colgroup del div em font h1 h2 h3 h4 h5 h6 "
  + "hr i img ins kbd li mark ol p pre q s samp small span strike strong sub sup table tbody td tfoot th thead tr tt u ul var").split(" "));
const OTHERS = ("acronym article aside bdi bdo blink button canvas data datalist dd details dfn dialog dir dl dt fieldset "
  + "figcaption figure footer form header hgroup label legend listing main map marquee menu meter nav nobr noembed noframes "
  + "noscript object optgroup option output picture plaintext progress rp rt ruby search section select spacer summary svg "
  + "template textarea time wbr xmp x-card").split(" ");

test("a pasted part holds only elements of the closed list, wherever they stood", () => {
  const places = [(x) => `<p>one</p>${x}<p>two</p>`, (x) => x, (x) => `<div>a ${x} b</div>`, (x) => `<div><p>a</p>${x}</div>`,
    (x) => `<table><tr><td>${x}</td><td>b</td></tr></table>`, (x) => `<ul><li>${x}</li></ul>`, (x) => `<p>a ${x} b</p>`,
    (x) => `<span style="color: red">${x}</span>`, (x) => `<blockquote>${x}</blockquote>`];
  for (const tag of OTHERS) {
    for (const place of places) {
      for (const mode of ["keep", "merge"]) {
        for (const inner of [`<${tag}>x</${tag}>`, `<${tag} style="color: #ff0000; border: 1px solid">x<p>y</p></${tag}>`]) {
          const { html } = paste(place(inner), { mode });
          const found = [...bodyOf(html).querySelectorAll("*")].map((e) => e.localName).filter((name) => !CLOSED.has(name));
          assert.deepEqual(found, [], `${mode} ${place(inner)} -> ${html}`);
        }
      }
    }
  }
});

test("parts of a page become paragraphs, their words stay in order", () => {
  const shape = (html) => [...bodyOf(paste(html).html).querySelectorAll("p, div, ul, li, pre, img")].map((e) => `${e.localName}:${e.textContent}`);
  assert.deepEqual(shape("<dl><dt>term</dt><dd>what it is</dd><dt></dt></dl>"), ["p:term", "p:what it is"]);
  assert.deepEqual(shape("<dl><dd>a <b>b</b><p>c</p>d</dd></dl>"), ["div:a bcd", "p:a b", "p:c", "p:d"]);
  assert.deepEqual(shape("<fieldset><legend>name</legend>inside</fieldset>"), ["p:name", "p:inside"]);
  assert.deepEqual(shape("<section>one</section><section>two<p>three</p></section>"), ["p:one", "p:two", "p:three"]);
  assert.deepEqual(shape("<menu><li>a</li></menu><xmp>b <i></xmp>"), ["ul:a", "li:a", "pre:b <i>"]);
  assert.deepEqual(shape('<figure><img src="https://example.org/a.png" width="4" height="3"><figcaption>below</figcaption></figure>'),
    ["p:", "img:", "p:below"]);
  assert.match(paste('<dl><dt style="font-weight: bold">term</dt><dd>text</dd></dl>').html,
    /<p style="font-weight: bold; margin-top: 0pt; margin-bottom: 0pt">term<\/p><p style="margin-left: 30pt; margin-top: 0pt; margin-bottom: 0pt">text<\/p>/);
  assert.equal(paste("<p>long<wbr>word <nobr>no break</nobr></p>").html, "<p>longword no break</p>");
});

test("controls, players and drawings go with what is in them; a label and a button leave their words", () => {
  const result = paste("<p>a<select><option>one</option></select><textarea>two</textarea><canvas>three</canvas><video>four</video>"
    + "<progress>five</progress><button>six</button><label>seven</label></p><dialog open>eight</dialog>");
  assert.equal(bodyOf(result.html).textContent, "asixseven");
  assert.deepEqual(result.warnings, [{ id: "content-removed", count: 6 }]);
});

test("a quote of the clip gets no mark of a fence", () => {
  const html = '<div class="moz-cite-prefix">On a day, someone wrote:</div><blockquote type="cite" cite="mid:a@example.org"><p>words</p></blockquote>'
    + '<div class="moz-signature">name</div>';
  for (const mode of ["keep", "merge"]) {
    const body = bodyOf(paste(html, { mode }).html);
    assert.equal(body.querySelectorAll("[type], [cite], [class]").length, 0);
    assert.equal(body.querySelector("blockquote p").textContent, "words");
  }
});

test("a cid: picture of another message becomes the placeholder, one of this message stays", () => {
  const html = '<p><img src="cid:one@x" width="4" height="3"> <img src="cid:two@x" width="4" height="3"></p>';
  const result = paste(html, { keepUrls: ["cid:two@x"] });
  assert.deepEqual(result.pictures.map((p) => p.status), ["placeholder", "kept"]);
  assert.deepEqual(result.warnings, [{ id: "picture-missing", count: 1 }]);
  assert.doesNotMatch(result.html, /one@x/);
});

test("a line spacing in the form of this add-on stays whole, another value for Word goes", () => {
  const full = "line-height: 1.5; mso-line-height-alt: 150%";
  const target = { fontFamily: "Georgia, serif", sizePt: 13 };
  const styleOf = (html, what, mode) => bodyOf(paste(html, { mode, target }).html).querySelector(what).getAttribute("style") ?? "";
  for (const mode of ["keep", "merge"]) {
    for (const [html, what] of [[`<p style="${full}">x</p>`, "p"], [`<ul><li style="${full}">x</li></ul>`, "li"], [`<h2 style="${full}">x</h2>`, "h2"],
      [`<table><tr><td style="${full}">x</td></tr></table>`, "td"], [`<style>.a {${full}}</style><p class="a">x</p>`, "p"],
      [`<p class="MsoNormal" style="${full}">x</p>`, "p"], [`<p style="${full}"><!--StartFragment-->x<!--EndFragment--></p>`, "span"]]) {
      assert.ok(styleOf(html, what, mode).includes(full), `${mode} ${html}`);
      assert.deepEqual(CS.out.lintHtml(paste(html, { mode, target }).html, { window }).filter((f) => f.rule === "line-height-word"), []);
    }
    for (const [css, line] of [["line-height: 150%; mso-line-height-alt: 0pt", "150%"], ["line-height: 1.5; mso-line-height-alt: 0pt", "1.5"], ["line-height: 1.5; mso-line-height-alt: 120%", "1.5"],
      ["line-height: 14pt; mso-line-height-alt: 0pt; mso-line-height-rule: exactly", "14pt"], ["mso-line-height-alt: 150%", null]]) {
      const style = styleOf(`<p class="MsoNormal" style="${css}">x</p>`, "p", mode);
      assert.doesNotMatch(style, /mso-line-height-alt/, css);
      assert.equal(CS.cssText.getProp(style, "line-height"), line, css);
    }
  }
});

test("an item outside a list gets one, a list without items gets an item", () => {
  const shape = (html) => [...bodyOf(paste(html).html).querySelectorAll("*")].map((e) => `${e.localName}:${e.textContent}`);
  assert.deepEqual(shape("<p>one</p><li>a</li> <li>b</li><p>two</p><li>c</li>"),
    ["p:one", "ul:ab", "li:a", "li:b", "p:two", "ul:c", "li:c"]);
  assert.deepEqual(shape("<p>one</p><ol>x</ol><ul> </ul>"), ["p:one", "ol:x", "li:x"]);
});

test("the last resort for a caller: the cleaned fragment, else the text", () => {
  const ask = (clip) => CS.paste.fallback(clip, { window });
  const html = '<p class="MsoNormal"><img alt="~:\\Users\\someone\\a.png" src="https://example.org/a.png">still <b>here</b></p>'.replace("~", "C");
  const { html: cleaned, asText } = ask({ html, plain: "still here" });
  assert.equal(asText, false);
  assert.match(cleaned, /still <b>here<\/b>/);
  assert.doesNotMatch(cleaned, /class=|someone/);
  assert.deepEqual(ask({ html: "", plain: "a < b" }), { html: "a &lt; b", asText: true });
  assert.deepEqual(ask({ html: "<script>x()</script>", plain: "" }), { html: "", asText: false });
});

test("a local address is found in every form, and web addresses are none", () => {
  // ~ stands for the letter of a drive
  const has = (html) => CS.paste.hasLocalAddress(html.replaceAll("~", "c"), window);
  const local = [
    '<img src="file:///~:/a/p.png">', '<a href="FILE:///tmp/x">x</a>', '<img alt="a>b" src="file:///~:/a/p.png">',
    '<table background="file:///~:/a/bg.png"><tr><td>x</td></tr></table>', '<img src="&#102;ile:///~:/a/p.png">',
    '<img srcset="https://example.org/a.png 1x, file:///~:/a/p.png 2x">', '<p style="background-image: url(file:///~:/a/p.png)">x</p>',
    '<p style="background: url(\\66 ile:///~:/a/p.png)">x</p>', '<img src="\\\\server\\share\\p.png">', '<img src="~:\\a\\p.png">',
    '<img src="~:/a/p.png">', '<img src="~|/a/p.png">', '<img\nsrc\n=\n"file:///~:/a/p.png">', '<img src=" \tfi\nle:///~:/a/p.png">',
    '<input type="image" src="file:///~:/a/p.png">', '<video poster="file:///~:/a/p.png"></video>', '<img src="https://example.org/a.png" title="~:\\a\\p.png">',
    '<template><img src="file:///~:/a/p.png"></template>', "<!-- file:///~:/a/p.png --><p>x</p>", '<object data="file:///~:/a/p.swf"></object>',
    "<p style=\"background: url('\\\\\\\\server\\\\share\\\\p.png')\">x</p>",
  ];
  for (const html of local) assert.equal(has(html), true, html);
  const others = [
    "<p>see file:///~:/a/p.png and ~:\\a</p>", '<img src="https://example.org/file:/a.png">', '<a href="mailto:a@example.org">x</a>',
    '<img src="data:image/png;base64,AAAA">', '<img src="mailbox:///~:/a/Inbox?number=1&amp;part=1.2">', '<img src="cid:a@example.org">',
    '<p style="color: red; margin: 0">x</p>', '<a href="//example.org/a">x</a>', '<a title="ratio a: b, or 1:2" href="http://example.org">x</a>',
    "Version:0.9\r\nSourceURL:file:///~:/a/b.htm\r\n<html><body><p>x</p></body></html>",
  ];
  for (const html of others) assert.equal(has(html), false, html);
});
