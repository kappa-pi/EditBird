/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Word's list paragraphs as real lists.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readClip } from "../../tools/make-expected.mjs";

const { CS } = globalThis;
const { window } = new JSDOM("");

const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;
const run = (clip, options) => CS.paste.run(clip, { window, mode: "keep", ...options });
const lint = (html) => CS.out.lintHtml(html, { window });
const styleOf = (element, name) => CS.cssText.getProp(element?.getAttribute("style") || "", name);
// The left margin in pt, written as the shorthand or on its own.
const leftOf = (element) => CS.cssText.toPt(new Map(CS.cssText.parseDecls(element.getAttribute("style") || "")
  .flatMap((d) => CS.paste.officeCss.expand(d.name, d.value))).get("margin-left") ?? "0pt");

const page = (rules, content) => "<html><head><meta name=ProgId content=Word.Document><style><!--\n"
  + `p.MsoNormal {margin:0cm; font-size:11.0pt; font-family:Calibri}\n${rules}\n--></style></head>`
  + `<body><!--StartFragment-->${content}<!--EndFragment--></body></html>`;

// A list paragraph the way Word writes it.
function item(where, marker, text, style = "", font = "") {
  const list = where.replace(/^(\d+):(\d+):(\d+)$/, "l$1 level$2 lfo$3");
  return `<p class=MsoNormal style='text-indent:-18.0pt;mso-list:${list};${style}'><![if !supportLists]>`
    + `<span style='${font}'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>`
    + `&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>`;
}

// The structure in short: tag:style(start), the items with their value, "-" before a paragraph.
function shape(node) {
  return [...node.children].map((child) => {
    if (child.localName === "table") return `table{${[...child.querySelectorAll("td")].map(shape).join(" | ")}}`;
    if (!/^(ul|ol)$/.test(child.localName)) return `-${child.textContent.trim()}`;
    const start = child.getAttribute("start");
    const items = [...child.children].map((li) => {
      const lists = [...li.children].filter((e) => /^(ul|ol)$/.test(e.localName));
      const text = [...li.childNodes].filter((n) => !lists.includes(n)).map((n) => n.textContent).join("").trim();
      const value = li.getAttribute("value");
      return `${text}${value ? `=${value}` : ""}${lists.length ? `[${shape({ children: lists })}]` : ""}`;
    });
    return `${child.localName}:${styleOf(child, "list-style-type")}${start ? `(${start})` : ""}{${items.join(" ")}}`;
  }).join(" ");
}

const converted = (rules, content, options) => {
  const result = run({ html: page(rules, content) }, options);
  assert.deepEqual(lint(result.html), [], result.html);
  return bodyOf(result.html);
};

const BULLETS = "@list l1:level1 {mso-level-number-format:bullet; mso-level-text:\uf0b7; font-family:Symbol}\n"
  + "@list l1:level2 {mso-level-number-format:bullet; mso-level-text:o; font-family:\"Courier New\"}\n"
  + "@list l1:level3 {mso-level-number-format:bullet; mso-level-text:\uf0a7; font-family:Wingdings}";

const OUTLINE = "@list l0:level1 {margin-left:36.0pt; text-indent:-18.0pt}\n"
  + "@list l0:level2 {mso-level-number-format:alpha-lower; margin-left:72.0pt; text-indent:-18.0pt}\n"
  + "@list l0:level3 {mso-level-number-format:roman-lower; margin-left:108.0pt; text-indent:-9.0pt}";

test("the Word clip: the bullet list is real, the outline numbering stays text", async () => {
  const result = run(await readClip("word"));
  const body = bodyOf(result.html);
  assert.deepEqual(lint(result.html), []);
  assert.equal(body.querySelectorAll("ol").length, 0);
  const [list, second] = body.querySelectorAll("ul");
  assert.equal(second, undefined);
  assert.equal(shape({ children: [list] }), "ul:disc{bullet one bullet two bullet sub}");
  assert.equal(list.getAttribute("type"), "disc");
  assert.deepEqual([...list.children].map(leftOf), [0, 0, 18]);
  assert.doesNotMatch(list.outerHTML, /text-indent|mso-|Symbol|Times New Roman|\u00b7/);
  const typed = [...body.querySelectorAll("p")].filter((p) => /^(\d+\.)+\s/.test(p.textContent));
  assert.equal(typed.length, 6);
});

test("lists: \"typed\" keeps every list as text", async () => {
  const result = run(await readClip("word"), { lists: "typed" });
  assert.doesNotMatch(result.html, /<[uo]l[ >]/);
  assert.equal([...bodyOf(result.html).querySelectorAll("p")].filter((p) => /^\u2022\s/.test(p.textContent)).length, 3);
});

test("levels become nested lists with the style of each level", () => {
  const body = converted(OUTLINE, item("0:1:1", "1.", "a") + item("0:2:1", "a.", "b") + item("0:3:1", "i.", "c")
    + item("0:3:1", "ii.", "d") + item("0:2:1", "b.", "e") + item("0:1:1", "2.", "f"));
  assert.equal(shape(body), "ol:decimal{a[ol:lower-alpha{b[ol:lower-roman{c d}] e}] f}");
  assert.deepEqual([...body.querySelectorAll("ol")].map((l) => l.getAttribute("type")), ["1", "a", "i"]);
  assert.equal(body.querySelector("li").getAttribute("style").includes("font-size: 11"), true);
  assert.equal(leftOf(body.querySelector("li")), 0);
  const bullets = converted(BULLETS, item("1:1:2", "\u00b7", "a", "", "font-family:Symbol")
    + item("1:2:2", "o", "b", "", "font-family:\"Courier New\"") + item("1:3:2", "\u00a7", "c", "", "font-family:Wingdings"));
  assert.equal(shape(bullets), "ul:disc{a[ul:circle{b[ul:square{c}]}]}");
});

test("a list interrupted by a paragraph goes on with Word's number", () => {
  const body = converted(OUTLINE, item("0:1:1", "1.", "a") + item("0:1:1", "2.", "b")
    + "<p class=MsoNormal>between</p>" + item("0:1:1", "3.", "c") + item("0:2:1", "a.", "d")
    + "<p class=MsoNormal>again</p>" + item("0:2:1", "b.", "e") + item("0:1:1", "4.", "f"));
  assert.equal(shape(body),
    "ol:decimal{a b} -between ol:decimal(3){c=3[ol:lower-alpha{d}]} -again ol:lower-alpha(2){e=2} ol:decimal(4){f=4}");
  // The level without its parent keeps the indent.
  assert.equal(leftOf(body.querySelectorAll("li")[4]), 36);
});

test("a number that jumps starts a list of its own, and another list another one", () => {
  const body = converted(OUTLINE, item("0:1:1", "5.", "a") + item("0:1:1", "1.", "b") + item("0:1:2", "2.", "c"));
  assert.equal(shape(body), "ol:decimal(5){a=5} ol:decimal{b} ol:decimal(2){c=2}");
});

test("letters and roman numbers are read as Word writes them", () => {
  const rules = "@list l0:level1 {mso-level-number-format:alpha-upper; mso-level-text:\"\\(%1\\)\"; mso-level-start-at:26}\n"
    + "@list l2:level1 {mso-level-number-format:roman-upper}";
  const body = converted(rules, item("0:1:1", "(Z)", "a") + item("0:1:1", "(AA)", "b")
    + item("2:1:2", "XIV.", "c") + item("2:1:2", "XV.", "d"));
  assert.equal(shape(body), "ol:upper-alpha(26){a=26 b} ol:upper-roman(14){c=14 d}");
});

test("lists inside table cells stay in their cell", () => {
  const body = converted(OUTLINE, "<table><tr><td>" + item("0:1:1", "1.", "a") + "</td><td>"
    + item("0:1:1", "2.", "b") + item("0:1:1", "3.", "c") + "</td></tr></table>");
  assert.equal(shape(body), "table{ol:decimal{a} | ol:decimal(2){b=2 c}}");
});

test("all markers of a level say what it is", () => {
  const list = (markers, rules = "") => shape(converted(rules, markers.split(" ").map((m) => item("5:1:1", m, "x")).join("")))
    .replace(/(?<=[ {])x/g, "").replace(/\u00a0+x/g, "");
  const cases = {
    "i. j. k.": "ol:lower-alpha(9){=9  }",
    "h. i. j.": "ol:lower-alpha(8){=8  }",
    "i. ii. iii.": "ol:lower-roman{  }",
    "v. vi. vii.": "ol:lower-roman(5){=5  }",
    "v. w. x.": "ol:lower-alpha(22){=22  }",
    "x. xi.": "ol:lower-roman(10){=10 }",
    "C. D. E.": "ol:upper-alpha(3){=3  }",
    "c. ci. cii.": "ol:lower-roman(100){=100  }",
    "i. i.": "ol:lower-roman{} ol:lower-roman{}",
    "i.": "ol:lower-roman{}",
    "I)": "ol:upper-roman{}",
    "v.": "ol:lower-alpha(22){=22}",
    "x.": "ol:lower-alpha(24){=24}",
    "c.": "ol:lower-alpha(3){=3}",
    "ii.": "ol:lower-roman(2){=2}",
    "z. aa.": "ol:lower-alpha(26){=26 }",
    "0. 1.": "ol:decimal(0){=0 }",
  };
  for (const [markers, expected] of Object.entries(cases)) assert.equal(list(markers), expected, markers);
  // One marker that does not fit keeps the list as text.
  for (const markers of ["z. aa. bb.", "a. 2.", "1. b.", "i. ii. d.", "iiii.", "ab.", "01. 02.", "1. \u2022", "a. B."]) {
    assert.doesNotMatch(list(markers), /[uo]l:/, markers);
  }
  const letters = "@list l5:level1 {mso-level-number-format:alpha-lower}";
  assert.equal(list("i. j.", letters), "ol:lower-alpha(9){=9 }");
  for (const markers of ["1. 2.", "a. ii.", "aa. bb."]) assert.doesNotMatch(list(markers, letters), /[uo]l:/, markers);
});

test("dots, rings and squares become a list, every other bullet keeps its look as text", () => {
  const list = (font, marker) => {
    const body = converted("", item("5:1:1", marker, "x", "", `font-family:${font}`));
    const ul = body.querySelector("ul");
    return ul ? styleOf(ul, "list-style-type") : body.textContent.replace(/\s+x$/, "");
  };
  const cases = [
    ["Symbol", "\u00b7", "disc"], ["Symbol", "\uf0b7", "disc"], ["Wingdings", "l", "disc"],
    ["\"Courier New\"", "o", "circle"], ["Wingdings", "m", "circle"], ["Wingdings", "\u00a1", "circle"],
    ["Wingdings", "\u00a7", "square"], ["Wingdings", "\uf0a7", "square"], ["Wingdings", "n", "square"],
    ["\"Wingdings 2\"", "\u0097", "disc"], ["Webdings", "g", "square"], ["Calibri", "\u25cf", "disc"],
    ["Calibri", "\u25aa", "square"], ["Wingdings", "o", "square"], ["Wingdings", "\u00a8", "square"],
    ["Wingdings", "\u00fc", "\u2713"], ["Wingdings", "\u00d8", "\u27a2"], ["Wingdings", "v", "\u2756"],
    ["Calibri", "-", "-"], ["Calibri", "\u2013", "\u2013"], ["Calibri", "\u2192", "\u2192"],
  ];
  for (const [font, marker, expected] of cases) assert.equal(list(font, marker), expected, `${font} ${marker}`);
  // The font may stand in the rule alone.
  const rule = "@list l5:level1 {mso-level-number-format:bullet; mso-level-text:n; font-family:Wingdings}";
  assert.equal(shape(converted(rule, item("5:1:1", "n", "a"))), "ul:square{a}");
});

test("a right-to-left list says so and takes its indent from the right", () => {
  const rtl = (where, marker, text, right) => item(where, marker, text, `margin-right:${right}pt;margin-left:0cm;direction:rtl`)
    .replace("<p ", "<p dir=RTL ");
  const body = converted("", rtl("5:1:1", "1.", "a", 36) + rtl("5:2:1", "a.", "b", 72) + rtl("5:1:1", "2.", "c", 54)
    + item("5:1:1", "3.", "d", "margin-left:36pt"));
  assert.equal(shape(body), "ol:decimal{a[ol:lower-alpha{b}] c} ol:decimal(3){d=3}");
  assert.deepEqual([...body.querySelectorAll("ol")].map((l) => l.getAttribute("dir")), ["rtl", "rtl", null]);
  const rights = [...body.querySelectorAll("li")].map((li) => new Map(CS.cssText.parseDecls(li.getAttribute("style"))
    .flatMap((d) => CS.paste.officeCss.expand(d.name, d.value))).get("margin-right") ?? "0pt");
  assert.deepEqual(rights.map((v) => CS.cssText.toPt(v)), [0, 0, 18, 0]);
  assert.deepEqual([...body.querySelectorAll("li")].map(leftOf), [0, 0, 0, 0]);
});

test("a marker alone in a <b> takes the <b> with it", () => {
  const body = converted("", item("5:1:1", "1.", "<b>x</b>").replace("<![if", "<b><![if").replace("<![endif]>", "<![endif]></b>"));
  assert.equal(body.querySelector("li").innerHTML, "<b>x</b>");
});

test("a list step that fails or is missing costs the lists, not the paste", async () => {
  const clip = await readClip("word");
  const step = CS.paste.wordLists;
  try {
    for (const broken of [undefined, () => { throw new Error("broken"); }]) {
      CS.paste.wordLists = broken;
      const result = run(clip);
      assert.equal(result.html, run(clip, { lists: "typed" }).html);
      assert.deepEqual(result.warnings.filter((w) => w.id !== "picture-replaced"), [{ id: "lists-typed", count: 9 }]);
      assert.deepEqual(run({ html: page("", "<p>no list</p>") }).warnings, []);
    }
  } finally {
    CS.paste.wordLists = step;
  }
});

test("lists of other programs get the output form too", () => {
  const { html } = run({ html: '<ol style="list-style: lower-alpha"><li>a</li><li value="5">b</li></ol><ul type="square"><li>c</li></ul>' });
  const [ol, ul] = bodyOf(html).children;
  assert.deepEqual([ol.getAttribute("type"), styleOf(ol, "list-style-type")], ["a", "lower-alpha"]);
  assert.deepEqual([ul.getAttribute("type"), styleOf(ul, "list-style-type")], ["square", "square"]);
  assert.equal(ol.lastChild.getAttribute("value"), "5");
  assert.deepEqual(lint(html), []);
});

test("without a list rule the typed marker says what the list is", () => {
  const body = converted("", item("5:1:1", "3)", "a") + item("5:1:1", "4)", "b") + item("6:1:2", "c.", "c")
    + item("7:1:3", "i.", "d") + item("7:1:3", "v.", "e") + item("8:1:4", "\u2022", "f") + item("9:1:5", "-", "g"));
  assert.equal(shape(body),
    "ol:decimal(3){a=3 b} ol:lower-alpha(3){c=3} ol:lower-roman{d} ol:lower-roman(5){e=5} ul:disc{f} --\u00a0 g");
});

test("pictures as bullets become a bulleted list", () => {
  const body = converted("@list l1:level1 {mso-level-number-format:image}",
    item("1:1:1", "<img width=12 height=12 src=\"file:///x/clip_image001.gif\">", "a"));
  assert.equal(shape(body), "ul:disc{a}");
  assert.equal(body.querySelector("img"), null);
});

test("what no list can show stays typed text, the whole list of it", () => {
  const cases = [
    ["@list l0:level1 {}\n@list l0:level2 {mso-level-text:\"%1\\.%2\\.\"}", item("0:1:1", "1.", "a") + item("0:2:1", "1.1.", "b")],
    ["@list l0:level1 {mso-level-text:\"Article %1\"}", item("0:1:1", "Article 1", "a")],
    ["@list l0:level1 {mso-level-number-format:alpha-lower}", item("0:1:1", "\u03b1.", "a") + item("0:1:1", "\u03b2.", "b")],
    ["@list l0:level1 {mso-level-number-format:arabic-leading-zero}", item("0:1:1", "01.", "a")],
    ["", item("0:1:1", "\u03b1.", "a")],
    ["", item("0:1:1", "2.1.", "a")],
  ];
  for (const [rules, content] of cases) {
    const body = converted(rules, content);
    assert.equal(body.querySelector("ul, ol"), null, content);
    for (const p of body.querySelectorAll("p")) assert.match(p.textContent, /^\S.*[\s\u00a0][ab]$/);
  }
});

test("numbered headings and hidden items are no list items", () => {
  const body = converted("", "<h2 style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.&nbsp; </span>head</h2>"
    + item("5:1:1", "1.", "a") + item("5:1:1", "2.", "gone", "display:none") + item("5:1:1", "3.", "c"));
  assert.equal(shape(body).replace(/-1\.\s+head/, "-head"), "-head ol:decimal{a} ol:decimal(3){c=3}");
});

test("a merge gives the list items the font of the message", () => {
  const result = run({ html: page(OUTLINE, item("0:1:1", "1.", "a")) },
    { mode: "merge", target: { fontFamily: "Arial", sizePt: 10, color: "#000000" } });
  assert.deepEqual(lint(result.html), []);
  assert.match(styleOf(bodyOf(result.html).querySelector("li"), "font-family"), /^Arial/);
});

test("list paragraphs of an Outlook clip read as html become lists too", () => {
  const html = "<p class=MsoNormal style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.&nbsp;</span>a</p>";
  const result = run({ html });
  assert.equal(shape(bodyOf(result.html)), "ol:decimal{a}");
});
