/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import "../../src/engine/css-text.js";

const css = globalThis.CS.cssText;
const decl = (name, value, important = false) => ({ name, value, important });

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
const WORD_STYLE = "margin-top:0cm;margin-bottom:.0001pt;mso-pagination:widow-orphan;\r\n"
  + "font-size:11.0pt;font-family:\"Calibri\",sans-serif;mso-ascii-theme-font:minor-latin;\r\n"
  + "mso-fareast-language:EN-US";

// parseDecls

test("parseDecls keeps the order of declarations", () => {
  assert.deepEqual(css.parseDecls("color: red; margin: 0; width: 2px"),
    [decl("color", "red"), decl("margin", "0"), decl("width", "2px")]);
});

test("parseDecls keeps unknown and mso properties", () => {
  const names = css.parseDecls("mso-line-height-rule: exactly; -x-thing: 1; tab-stops: 36pt")
    .map((d) => d.name);
  assert.deepEqual(names, ["mso-line-height-rule", "-x-thing", "tab-stops"]);
});

test("parseDecls keeps a semicolon and a colon inside quotes", () => {
  assert.deepEqual(css.parseDecls("mso-level-text: \"a;b:c\"; color: red"),
    [decl("mso-level-text", "\"a;b:c\""), decl("color", "red")]);
});

test("parseDecls keeps a data address inside url()", () => {
  assert.deepEqual(css.parseDecls(`background-image: url(${PNG}); color: red`),
    [decl("background-image", `url(${PNG})`), decl("color", "red")]);
});

test("parseDecls keeps a quoted url() with semicolons", () => {
  assert.equal(css.parseDecls("background: url('a;b.png') no-repeat")[0].value,
    "url('a;b.png') no-repeat");
});

test("parseDecls does not read a comment inside an unquoted url()", () => {
  assert.equal(css.parseDecls("background: url(http://example.com/a/*b.png)")[0].value,
    "url(http://example.com/a/*b.png)");
});

test("parseDecls drops comments", () => {
  assert.deepEqual(css.parseDecls("/* a; b: c */ color: red /* d */; width: 1px"),
    [decl("color", "red"), decl("width", "1px")]);
});

test("parseDecls accepts a missing last semicolon and a trailing one", () => {
  assert.equal(css.parseDecls("color: red; width: 1px").length, 2);
  assert.equal(css.parseDecls("color: red; width: 1px;").length, 2);
});

test("parseDecls lower-cases upper-case names and keeps value case", () => {
  assert.deepEqual(css.parseDecls("FONT-Family: Aptos"), [decl("font-family", "Aptos")]);
});

test("parseDecls keeps duplicate names", () => {
  assert.deepEqual(css.parseDecls("color: red; color: blue").map((d) => d.value),
    ["red", "blue"]);
});

test("parseDecls reads !important", () => {
  assert.deepEqual(css.parseDecls("color: red ! IMPORTANT"), [decl("color", "red", true)]);
});

test("parseDecls skips parts without a name or a value", () => {
  assert.deepEqual(css.parseDecls("junk; color:; : red; width: 1px"), [decl("width", "1px")]);
});

test("parseDecls joins a value that Word wrapped over two lines", () => {
  assert.equal(css.parseDecls("font-family:\"Times New\r\nRoman\",serif")[0].value,
    "\"Times New Roman\",serif");
});

test("parseDecls returns nothing for empty input", () => {
  assert.deepEqual(css.parseDecls(""), []);
  assert.deepEqual(css.parseDecls(null), []);
});

test("scan says whether the text was clean", () => {
  assert.equal(css.scan("color: red; font-family: 'A B'").clean, true);
  for (const text of ["color: red /* x */", "font-family: \"a", "junk", "a: \\41"]) {
    assert.equal(css.scan(text).clean, false, text);
  }
});

// serializeDecls, getProp, setProps

test("serializeDecls joins with a semicolon and writes !important", () => {
  assert.equal(css.serializeDecls([decl("color", "red"), decl("width", "1px", true)]),
    "color: red; width: 1px !important");
});

test("a Word style attribute survives a round trip", () => {
  const once = css.parseDecls(WORD_STYLE);
  assert.equal(once.length, 7);
  assert.deepEqual(css.parseDecls(css.serializeDecls(once)), once);
});

test("text with mso properties and a data address comes back unchanged", () => {
  const text = "mso-line-height-rule: exactly; mso-bidi-font-family: \"Times New Roman\"; "
    + `background-image: url(${PNG}); line-height: 12pt`;
  assert.equal(css.serializeDecls(css.parseDecls(text)), text);
});

test("getProp returns the last of duplicate names", () => {
  assert.equal(css.getProp("color: red; color: blue", "COLOR"), "blue");
});

test("getProp returns null for a missing name", () => {
  assert.equal(css.getProp("color: red", "width"), null);
});

test("setProps replaces in place", () => {
  assert.equal(css.setProps("a: 1; color: red; b: 2", { color: "blue" }),
    "a: 1; color: blue; b: 2");
});

test("setProps appends a new name", () => {
  assert.equal(css.setProps("color: red", { width: "1px" }), "color: red; width: 1px");
});

test("setProps removes every declaration of a name with null", () => {
  assert.equal(css.setProps("color: red; width: 1px; color: blue", { color: null }),
    "width: 1px");
});

test("setProps leaves one declaration where the effective one stood", () => {
  assert.equal(css.setProps("color: red; width: 1px; color: blue", { Color: "green" }),
    "width: 1px; color: green");
});

test("setProps keeps mso properties it was not asked about", () => {
  assert.equal(css.setProps("mso-list: l0 level1 lfo1; margin-left: 36pt", { "margin-left": "0pt" }),
    "mso-list: l0 level1 lfo1; margin-left: 0pt");
});

// parseRules

test("parseRules splits selectors and declarations", () => {
  assert.deepEqual(css.parseRules("p.MsoNormal, li.MsoNormal\n{margin:0cm;}"),
    [{ selectors: ["p.MsoNormal", "li.MsoNormal"], decls: [decl("margin", "0cm")] }]);
});

test("parseRules accepts a block wrapped in an HTML comment", () => {
  const rules = css.parseRules("<!--\n/* Font */\n td {color:red;}\n-->");
  assert.deepEqual(rules, [{ selectors: ["td"], decls: [decl("color", "red")] }]);
});

test("parseRules returns @list rules", () => {
  const rules = css.parseRules(
    "@list l0:level1 {mso-level-number-format:bullet; mso-level-text:\\F0B7;}");
  assert.equal(rules[0].atList, "l0:level1");
  assert.equal(rules[0].decls.length, 2);
});

test("parseRules skips @page, @font-face and @media blocks", () => {
  const rules = css.parseRules("@font-face {font-family:\"A}B\";} @page WordSection1 {size:1pt;}"
    + " @media print { p {color:red} } @import url(x.css); .xl65 {color:blue}");
  assert.deepEqual(rules.map((r) => r.selectors), [[".xl65"]]);
});

test("parseRules keeps a brace inside a quoted value", () => {
  const rules = css.parseRules("p {mso-style-name:\"a}b\"; color:red}");
  assert.equal(rules[0].decls.length, 2);
});

// matchSimple, specificity

test("matchSimple reads a tag", () => {
  assert.deepEqual(css.matchSimple("TD"), { tag: "td", classes: [] });
});

test("matchSimple reads a class", () => {
  assert.deepEqual(css.matchSimple(".xl65"), { tag: null, classes: ["xl65"] });
});

test("matchSimple reads a tag with classes", () => {
  assert.deepEqual(css.matchSimple("p.MsoNormal"), { tag: "p", classes: ["MsoNormal"] });
  assert.deepEqual(css.matchSimple("p.a.b"), { tag: "p", classes: ["a", "b"] });
});

test("matchSimple refuses anything else", () => {
  for (const s of ["div p", "a:visited", "#id", "p > a", "[x]", "*", "", "p.", "a, b"]) {
    assert.equal(css.matchSimple(s), null, s);
  }
});

test("specificity orders element, class, element with class", () => {
  const order = ["p", ".a", "p.a", "p.a.b"].map((s) => css.specificity(s));
  assert.deepEqual([...order].sort((x, y) => x - y), order);
  assert.equal(new Set(order).size, 4);
  assert.equal(css.specificity("div p"), null);
});

// toPt, fmtPt

test("toPt converts px and pt", () => {
  assert.equal(css.toPt("16px"), 12);
  assert.equal(css.toPt("11.0pt"), 11);
});

test("toPt converts inches, centimetres, millimetres and picas", () => {
  assert.equal(css.toPt("1in"), 72);
  assert.equal(css.toPt("2.54cm"), 72);
  assert.equal(css.toPt("25.4mm"), 72);
  assert.equal(css.toPt("2pc"), 24);
  assert.equal(css.toPt("-.5IN"), -36);
});

test("toPt returns null for relative units and keywords", () => {
  for (const v of ["2em", "50%", "auto", "medium", "12", "", "1 pt", "1rem"]) {
    assert.equal(css.toPt(v), null, v);
  }
  assert.equal(css.toPt("0"), 0);
});

test("fmtPt writes at most two decimals without trailing zeros", () => {
  assert.equal(css.fmtPt(12), "12pt");
  assert.equal(css.fmtPt(10.5), "10.5pt");
  assert.equal(css.fmtPt(1 / 3), "0.33pt");
  assert.equal(css.fmtPt(2.999), "3pt");
  assert.equal(css.fmtPt(-0.001), "0pt");
  assert.equal(css.fmtPt(NaN), null);
});

// normalizeColor

test("normalizeColor expands and lower-cases hex colours", () => {
  assert.equal(css.normalizeColor("#AbC"), "#aabbcc");
  assert.equal(css.normalizeColor("#1F5FBF"), "#1f5fbf");
});

test("normalizeColor reads rgb() and opaque rgba()", () => {
  assert.equal(css.normalizeColor("rgb(255, 0, 16)"), "#ff0010");
  assert.equal(css.normalizeColor("rgba(0, 0, 0, 1)"), "#000000");
  assert.equal(css.normalizeColor("rgb(100% 0% 0% / 100%)"), "#ff0000");
});

test("normalizeColor reads named colours and windowtext", () => {
  assert.equal(css.normalizeColor("RebeccaPurple"), "#663399");
  assert.equal(css.normalizeColor("windowtext"), "#000000");
  assert.equal(css.colorNames().length, 149);
  for (const name of css.colorNames()) {
    assert.match(css.normalizeColor(name), /^#[0-9a-f]{6}$/, name);
  }
});

test("normalizeColor returns null for everything else", () => {
  for (const v of ["transparent", "inherit", "rgba(0,0,0,0.5)", "rgb(1,2)", "#12", "#ff000080",
    "rgb(a,b,c)", "blurple", "", "constructor"]) {
    assert.equal(css.normalizeColor(v), null, v);
  }
});

test("splitValue splits at top level only", () => {
  assert.deepEqual(css.splitValue("1pt solid rgb(0, 0, 0)"), ["1pt", "solid", "rgb(0, 0, 0)"]);
  assert.deepEqual(css.splitValue("'A, B', serif", ","), ["'A, B'", "serif"]);
});

test("setProps ignores a name that is not a property name", () => {
  for (const name of ["color; position", "x:y", "a b", "", "}p{color"]) {
    assert.equal(css.setProps("color: red", { [name]: "fixed" }), "color: red", name);
  }
  assert.equal(css.setProps("color: red", { "a b": "1", width: "1px" }), "color: red; width: 1px");
});

test("the parts of a font shorthand, and the line height a style names", () => {
  assert.deepEqual(css.fontParts("italic bold 11pt/1.5 'Two Words', serif"), {
    "font-style": "italic", "font-weight": "bold", "font-size": "11pt", "line-height": "1.5", "font-family": "'Two Words', serif",
  });
  for (const none of ["menu", "", null, undefined]) assert.deepEqual(css.fontParts(none), {});
  for (const [text, want] of [["line-height: 1.5", "1.5"], ["font: 11pt/1.5 Arial", "1.5"], ["font: 11pt / 1.5 Arial", "1.5"], ["line-height: 2; font: 11pt Arial", "normal"],
    ["font: 11pt/1.5 Arial; line-height: 2", "2"], ["color: #ff0000", null], ["font: menu", "normal"]]) {
    assert.equal(css.lineHeightOf(text), want, text);
  }
  assert.deepEqual(["1.5", ".9", "1.0", "2", "150%", "14pt", "normal", null].map(css.wordLine), ["150%", "90%", "100%", "200%", null, null, null, null]);
});

test("what takes the border of the attribute away", () => {
  for (const text of ["border: none", "border: 0", "border-style: none", "border-width: 0px", "border: 2pt #ff0000"]) assert.equal(css.dropsBorder(text), true, text);
  for (const text of ["", "border-color: #ff0000", "border: 1pt solid #000000", "border: none; border-style: solid", "border: none; border: 1pt solid"]) assert.equal(css.dropsBorder(text), false, text);
});

test("scan counts the comments and the unreadable parts it drops", () => {
  const cases = [
    ["color: red; font-size: 11pt;", 0],
    ["color: ; font-size: 11pt", 1],
    ["mso-bidi-font-family:; font-size: 11pt", 1],
    ["@import url(x.css); color: red", 1],
    ["color: /* a; b */ red; /* open", 2],
    ["font-family: '/* text */'", 0],
  ];
  for (const [text, dropped] of cases) assert.equal(css.scan(text).dropped, dropped, text);
});

test("long runs of white space are read in one pass", () => {
  const start = performance.now();
  for (const run of [" ".repeat(200000), "! ".repeat(100000), `${" ".repeat(100000)}\n`]) {
    const [decl] = css.parseDecls(`color: a${run}b`);
    assert.ok(decl.value.startsWith("a") && decl.value.endsWith("b"));
  }
  assert.ok(performance.now() - start < 2000);
  assert.equal(css.parseDecls("font-family: a  b \n\n  c")[0].value, "a  b c");
  assert.deepEqual(css.parseDecls("color: red  !  important"), [{ name: "color", value: "red", important: true }]);
});

test("setProps: a string that is not closed does not take in new declarations", () => {
  const once = css.setProps("color: red; content: '\\'", { "margin-top": "0pt" });
  assert.equal(once, "color: red; margin-top: 0pt");
  assert.equal(css.setProps(once, { "margin-top": "0pt" }), once);
  assert.equal(css.setProps("content: ';'; width: 1px", { color: "red" }), "content: ';'; width: 1px; color: red");
});
