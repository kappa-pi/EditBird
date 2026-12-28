/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import { RULE_SAMPLES } from "./samples.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const clean = (html, options) => CS.sanitize.clean(html, { window, ...options });
const removedNames = (result, kind) =>
  result.removed.filter((r) => r.kind === kind).map((r) => r.name);

const unchanged = (html) => {
  const result = clean(html);
  assert.equal(result.html, html);
  assert.deepEqual(result.removed, []);
};

// Attributes of the configuration

const IMG = "<img src=\"cid:a@example.com\"";
const CELL = (attr) => `<table><tbody><tr><td ${attr}>x</td></tr></tbody></table>`;
const ATTRIBUTES = [
  ["hspace", `${IMG} hspace="12">`],
  ["vspace", `${IMG} vspace="4">`],
  ["align", CELL("align=\"center\"")],
  ["valign", CELL("valign=\"middle\"")],
  ["bgcolor", CELL("bgcolor=\"#ff0000\"")],
  ["border", "<table border=\"1\"><tbody><tr><td>x</td></tr></tbody></table>"],
  ["cellpadding", "<table cellpadding=\"3\"><tbody><tr><td>x</td></tr></tbody></table>"],
  ["cellspacing", "<table cellspacing=\"0\"><tbody><tr><td>x</td></tr></tbody></table>"],
  ["width", CELL("width=\"100\"")],
  ["height", CELL("height=\"20\"")],
  ["nowrap", CELL("nowrap=\"\"")],
  ["colspan", CELL("colspan=\"2\"")],
  ["rowspan", CELL("rowspan=\"2\"")],
  ["start", "<ol start=\"4\"><li>x</li></ol>"],
  ["type", "<ol type=\"a\"><li>x</li></ol>"],
  ["value", "<ol><li value=\"4\">x</li></ol>"],
  ["color", "<font color=\"#ff0000\">x</font>"],
  ["face", "<font face=\"Arial, sans-serif\">x</font>"],
  ["size", "<font size=\"4\">x</font>"],
  ["data-cs-style", "<p data-cs-style=\"quote: 1\">x</p>"],
  ["data-cs-num", "<span data-cs-num=\"2.1\">2.1</span>"],
];

for (const [name, html] of ATTRIBUTES) {
  test(`attribute ${name} survives`, () => unchanged(html));
}

test("other data- attributes are removed and reported", () => {
  const result = clean("<p data-x=\"1\" data-cs-other=\"2\">x</p>");
  assert.equal(result.html, "<p>x</p>");
  assert.deepEqual(removedNames(result, "attribute").sort(), ["data-cs-other", "data-x"]);
});

// Forbidden tags

const FORBIDDEN = [
  ["style", "<style>p{color:red}</style><p>x</p>"],
  ["form", "<form action=\"https://example.com/\"><p>x</p></form>"],
  ["input", "<p>x<input type=\"text\"></p>"],
  ["button", "<p><button>x</button></p>"],
  ["select", "<select><option>x</option></select>"],
  ["textarea", "<textarea>x</textarea>"],
  ["svg", "<p>x</p><svg><circle r=\"1\"></circle></svg>"],
  ["math", "<p>x</p><math><mi>y</mi></math>"],
  ["audio", "<p>x</p><audio src=\"https://example.com/a.mp3\"></audio>"],
  ["video", "<p>x</p><video src=\"https://example.com/a.mp4\"></video>"],
  ["script", "<script>window.x = 1</script><p>x</p>"],
  ["iframe", "<p>x</p><iframe src=\"https://example.com/\"></iframe>"],
];

for (const [tag, html] of FORBIDDEN) {
  test(`tag ${tag} is removed and reported`, () => {
    const result = clean(html);
    assert.doesNotMatch(result.html, new RegExp(`<${tag}[\\s>]`, "i"));
    assert.ok(removedNames(result, "tag").includes(tag), JSON.stringify(result.removed));
  });
}

// Addresses

test("http, https, mailto, tel and cid addresses pass", () => {
  unchanged("<a href=\"http://example.com/\">a</a><a href=\"HTTPS://example.com/\">b</a>"
    + "<a href=\"mailto:someone@example.com\">c</a><a href=\"tel:+000\">d</a>"
    + "<img src=\"cid:part@example.com\">");
});

for (const type of ["png", "jpeg", "gif", "webp", "bmp"]) {
  test(`a data: ${type} picture passes on img`, () => {
    unchanged(`<img src="data:image/${type};base64,AAAA">`);
  });
}

test("data: is refused for SVG, on links and outside img", () => {
  for (const html of [
    "<img src=\"data:image/svg+xml;base64,AAAA\">",
    "<img src=\"data:text/html,x\">",
    "<a href=\"data:image/png;base64,AAAA\">x</a>",
    "<table background=\"data:image/png;base64,AAAA\"></table>",
  ]) {
    const result = clean(html);
    assert.doesNotMatch(result.html, /data:/, html);
    assert.equal(removedNames(result, "address").length, 1, html);
  }
});

test("file:, blob:, javascript: and relative addresses are removed", () => {
  const result = clean("<img src=\"file:///tmp/a.png\"><img src=\"blob:abc\">"
    + "<a href=\"javascript:alert(1)\">x</a><a href=\"page.html\">y</a>"
    + "<img src=\"//host/a.png\">");
  assert.equal(result.html, "<img><img><a>x</a><a>y</a><img>");
  assert.deepEqual(Object.fromEntries(result.removed.map((r) => [`${r.kind} ${r.name}`, r.count])),
    { "address src": 3, "address href": 2 });
});

test("srcset, background, action and formaction are removed whatever their address", () => {
  const remote = "https://example.com/a.png";
  for (const [html, want, name] of [
    [`<img src="${remote}" srcset="${remote} 1x">`, `<img src="${remote}">`, "srcset"],
    [`<table background="${remote}"><tbody><tr><td background="${remote}" bgcolor="#ff0000">x</td></tr></tbody></table>`,
      "<table><tbody><tr><td bgcolor=\"#ff0000\">x</td></tr></tbody></table>", "background"],
    [`<div background="${remote}">x</div>`, "<div>x</div>", "background"],
    [`<div action="${remote}" formaction="${remote}">x</div>`, "<div>x</div>", "action"],
  ]) {
    const result = clean(html, { keepUrls: [remote] });
    assert.equal(result.html, want, html);
    assert.ok(removedNames(result, "address").includes(name), html);
  }
});

test("addresses in keepUrls pass unchanged", () => {
  const kept = "imap://example.com/INBOX?part=1.2";
  const html = `<img src="${kept}">`;
  assert.equal(clean(html, { keepUrls: [kept] }).html, html);
  assert.equal(clean(html).html, "<img>");
});

test("keepUrls never lets a script address through", () => {
  const url = "javascript:alert(1)";
  assert.equal(clean(`<a href="${url}">x</a>`, { keepUrls: [url] }).html, "<a>x</a>");
});

for (const url of ["file:///tmp/a.png", "FILE:///tmp/a.png", "blob:https://example.com/1",
  "data:text/html;base64,PHA+", "data:image/svg+xml;base64,AAAA", "vbscript:msgbox(1)"]) {
  test(`keepUrls does not let ${url} through`, () => {
    const result = clean(`<a href="${url}">x</a><img src="${url}">`, { keepUrls: [url] });
    assert.equal(result.html, "<a>x</a><img>");
    assert.deepEqual(removedNames(result, "address").sort(), ["href", "src"]);
  });
}

test("a data: picture in keepUrls still passes on img only", () => {
  const url = "data:image/png;base64,AAAA";
  assert.equal(clean(`<img src="${url}"><a href="${url}">x</a>`, { keepUrls: [url] }).html,
    `<img src="${url}"><a>x</a>`);
});

test("messagePictures keeps the address of a stored message's picture, on img src only", () => {
  const url = "mailbox:///~/Inbox?number=1&part=1.2";
  const html = `<img src="${url.replace(/&/g, "&amp;")}">`;
  assert.equal(clean(html, { messagePictures: true }).html, html);
  assert.equal(clean("<img src=\"imap://example.com/INBOX?part=1.2\">", { messagePictures: true }).html,
    "<img src=\"imap://example.com/INBOX?part=1.2\">");
  assert.equal(clean(html).html, "<img>");
  assert.equal(clean(`<a href="${url}">x</a>`, { messagePictures: true }).html, "<a>x</a>");
});

test("keepUrls does not keep a srcset", () => {
  const list = "imap://example.com/INBOX?part=1.2 1x";
  assert.equal(clean(`<img srcset="${list}">`, { keepUrls: [list] }).html, "<img>");
});

test("a link to a place inside the message stays", () => {
  unchanged("<a name=\"_Part1\"></a><a href=\"#_Part1\">jump</a>");
});

test("a # address passes on links only, and not without a name", () => {
  const result = clean("<a href=\"#\">x</a><img src=\"#a\"><a href=\"page.html#a\">y</a>");
  assert.equal(result.html, "<a>x</a><img><a>y</a>");
  assert.deepEqual(removedNames(result, "address").sort(), ["href", "src"]);
});

test("the mid: address of a quote stays, on cite only", () => {
  unchanged("<blockquote type=\"cite\" cite=\"mid:abc@example.com\">q</blockquote>");
  assert.equal(clean("<a href=\"mid:abc@example.com\">x</a>").html, "<a>x</a>");
});

// Hidden content

test("hidden elements go with their content and are reported", () => {
  const result = clean("<p>a<span style=\"display:none;mso-hide:all\">secret</span></p>"
    + "<p style=\"visibility:hidden\">secret <b>too</b></p><p>b</p>");
  assert.equal(result.html, "<p>a</p><p>b</p>");
  assert.deepEqual(result.removed, [
    { kind: "hidden", name: "span", count: 1 },
    { kind: "hidden", name: "p", count: 1 },
  ]);
});

for (const [name, html] of Object.entries({
  "upper case and !important": "<p style=\"DISPLAY: None !important; display: block\">secret</p>",
  "a table row": "<table><tbody><tr style=\"visibility: collapse\"><td>secret</td></tr></tbody></table>",
  "the hidden attribute": "<div hidden=\"\">secret</div>",
  "a forbidden element": "<form style=\"display: none\">secret</form>",
  "an Office element": "<p>x<o:p style=\"display: none\">secret</o:p></p>",
  "a form with a control named remove":
    "<form style=\"display: none\">secret<input name=\"remove\"></form>",
  "the whole body": "<html><body style=\"display: none\"><p>secret</p></body></html>",
})) {
  test(`hidden content does not come back: ${name}`, () => {
    const result = clean(html);
    assert.doesNotMatch(result.html, /secret/);
    assert.equal(removedNames(result, "hidden").length, 1, JSON.stringify(result.removed));
  });
}

test("what is visible stays visible", () => {
  assert.equal(clean("<p style=\"display: none; display: block\">x</p>").html, "<p>x</p>");
  assert.equal(clean("<p hidden=\"\" style=\"display: block\">x</p>").html, "<p>x</p>");
  const result = clean("<a href=\"https://example.com/\" style=\"mso-hide: all\">x</a>");
  assert.equal(result.html, "<a href=\"https://example.com/\">x</a>");
  assert.deepEqual(result.removed, [{ kind: "style", name: "mso-hide", count: 1 }]);
});

// Style attributes

test("mso-line-height-rule survives next to a removed mso property", () => {
  const result = clean("<p style=\"line-height: 12pt; mso-line-height-rule: exactly; "
    + "mso-pagination: none\">x</p>");
  assert.equal(result.html,
    "<p style=\"line-height: 12pt; mso-line-height-rule: exactly\">x</p>");
  assert.deepEqual(result.removed, [{ kind: "style", name: "mso-pagination", count: 1 }]);
});

test("a line height for Word survives beside the one for the others", () => {
  unchanged("<p style=\"line-height: 1.5; mso-line-height-alt: 150%\">x</p>");
});

test("float, border-radius and box-shadow survive", () => {
  unchanged("<img style=\"float: right; border-radius: 4px; box-shadow: 1px 1px 2px #000000\">");
});

test("properties outside the list are removed and counted", () => {
  const result = clean("<p style=\"position: fixed; color: #000000\">x</p>"
    + "<p style=\"position: absolute\">y</p>");
  assert.equal(result.html, "<p style=\"color: #000000\">x</p><p>y</p>");
  assert.deepEqual(result.removed, [{ kind: "style", name: "position", count: 2 }]);
});

test("a style value with url() or expression() is removed", () => {
  const result = clean("<p style=\"background-color: url(https://example.com/x); "
    + "width: expression(alert(1)); height: 1px\">x</p>");
  assert.equal(result.html, "<p style=\"height: 1px\">x</p>");
});

test("a string broken over lines cannot hide a property from the filter", () => {
  const result = clean("<p style=\"font-family: 'a\n; position: fixed; color: '\">x</p>");
  const p = new window.DOMParser().parseFromString(result.html, "text/html").querySelector("p");
  const names = CS.cssText.parseDecls(p.getAttribute("style") || "").map((d) => d.name);
  assert.ok(!names.includes("position"));
  assert.doesNotMatch(p.getAttribute("style") || "", /\n/);
});

test("comments are removed from a style attribute", () => {
  assert.equal(clean("<p style=\"color: #000000 /* x */\">x</p>").html,
    "<p style=\"color: #000000\">x</p>");
});

test("parts of a style attribute that cannot be read are reported", () => {
  const result = clean("<p style=\"@import url(x.css); color: red\">x</p>");
  assert.equal(result.html, "<p style=\"color: red\">x</p>");
  assert.deepEqual(result.removed, [{ kind: "style", name: "(unreadable)", count: 1 }]);
  assert.deepEqual(clean("<p style=\"color: ; width: 1px /* a */\">x</p>").removed,
    [{ kind: "style", name: "(unreadable)", count: 2 }]);
});

for (const value of ["image-set('https://example.com/a.png' 1x)",
  "-webkit-image-set('https://example.com/a.png' 1x)", "image('https://example.com/a.png')",
  "cross-fade('https://example.com/a.png', #ffffff)", "src('https://example.com/a.png')",
  "-moz-element(#a)", "paint(a)"]) {
  test(`a style value with ${value.split("(")[0]}() is removed`, () => {
    const result = clean(`<p style="background-color: ${value}">x</p>`);
    assert.equal(result.html, "<p>x</p>");
    assert.deepEqual(removedNames(result, "style"), ["background-color"]);
  });
}

test("colour functions, calc() and function names inside a font name pass", () => {
  unchanged("<p style=\"color: RGB(1, 2, 3); background-color: hsla(0, 0%, 0%, 1); "
    + "width: calc(100% - (2 * 3px)); font-family: 'Image(1)', serif\">x</p>");
});

// Office leftovers

test("comments and Office elements go, their text stays", () => {
  const result = clean("<!--[if gte mso 9]><xml></xml><![endif]--><p>a<o:p>b</o:p></p>");
  assert.equal(result.html, "<p>ab</p>");
  assert.ok(removedNames(result, "comment").includes("#comment"));
  assert.ok(removedNames(result, "tag").includes("o:p"));
});

test("a whole document is reduced to its body and the head is reported", () => {
  const result = clean("<html><head><meta charset=\"utf-8\"><style>p{}</style></head>"
    + "<body><p>x</p></body></html>");
  assert.equal(result.html, "<p>x</p>");
  assert.deepEqual(removedNames(result, "tag").sort(), ["meta", "style"]);
});

test("plain text and empty input pass", () => {
  unchanged("");
  unchanged("just text");
});

test("clean needs a window", () => {
  assert.throws(() => CS.sanitize.clean("<p></p>", {}), TypeError);
});

// Hostile input

const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "<scr<script>ipt>alert(1)</script>",
  "<a href=\"jav&#x09;ascript:alert(1)\">x</a>",
  "<a href=\" JaVaScRiPt:alert(1)\">x</a>",
  "<a href=\"vbscript:msgbox(1)\">x</a>",
  "<svg onload=alert(1)><script>alert(2)</script></svg>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>",
  "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
  "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\"></noscript>",
  "<div style=\"background:url(javascript:alert(1))\">x</div>",
  "<div style=\"width: expr\\65ssion(alert(1)); behavior: url(x.htc); -moz-binding: url(x)\">x</div>",
  "<object data=\"file:///tmp/x\"></object><embed src=\"file:///tmp/y\">",
  "<base href=\"file:///tmp/\"><link rel=\"stylesheet\" href=\"https://example.com/a.css\">",
  "<meta http-equiv=\"refresh\" content=\"0;url=https://example.com/\">",
  "<template><img src=x onerror=alert(1)><script>alert(1)</script></template>",
  "<img name=\"body\"><input name=\"attributes\"><form id=\"x\"><input name=\"childNodes\"></form>",
  "<video><source onerror=\"alert(1)\" src=\"blob:x\"></video>",
  "<table background=\"file:///tmp/a.png\"><tbody><tr><td background=\"javascript:1\">x</td></tr></tbody></table>",
];

function assertHarmless(html, source) {
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  const banned = "script,style,iframe,object,embed,base,link,meta,form,input,button,select,"
    + "textarea,svg,math,audio,video";
  assert.equal(doc.querySelectorAll(banned).length, 0, source);
  const all = [...doc.querySelectorAll("*")];
  for (const template of doc.querySelectorAll("template")) {
    all.push(...template.content.querySelectorAll("*"));
  }
  for (const element of all) {
    assert.doesNotMatch(element.localName, /^(script|style|svg|math)$/, source);
    for (const { name, value } of element.attributes) {
      assert.doesNotMatch(name, /^on/i, source);
      // A title is only text.
      if (name === "title" || name === "alt") continue;
      assert.doesNotMatch(value.replace(/\s/g, ""), /(javascript|vbscript|file|blob):|expression\(/i,
        source);
    }
  }
}

HOSTILE.forEach((source, index) => {
  test(`hostile input ${index + 1} comes out harmless`, () => {
    assertHarmless(clean(source).html, source);
  });
});

// Own output

for (const [name, html] of Object.entries(RULE_SAMPLES)) {
  test(`sample passes unchanged: ${name}`, () => unchanged(html));
}

// The mail program's own mark, and content nobody sees

test("moz-do-not-send stays on a picture with the values true and false only", () => {
  unchanged('<p><img src="cid:a@example.com" moz-do-not-send="false"></p>');
  unchanged('<p><img src="https://example.com/a.png" moz-do-not-send="true"></p>');
  for (const html of ['<img src="cid:a@example.com" moz-do-not-send="x">', '<a href="https://example.com/" moz-do-not-send="true">x</a>']) {
    const result = clean(html);
    assert.doesNotMatch(result.html, /moz-do-not-send/);
    assert.deepEqual(result.removed, [{ kind: "attribute", name: "moz-do-not-send", count: 1 }]);
  }
});

test("template and title go with what is in them", () => {
  const result = clean("<p>a</p><template><p>b</p></template><title>c</title>");
  assert.equal(result.html, "<p>a</p>");
  assert.deepEqual(result.removed.map((r) => `${r.kind} ${r.name}`).sort(), ["tag template", "tag title"]);
});

test("a font size of 0 is removed, so its text shows", () => {
  for (const size of ["0", "0pt", "0.0px", ".0em", "0%", "calc(0px)"]) {
    const result = clean(`<span style="color: red; font-size: ${size}">x</span>`);
    assert.equal(result.html, '<span style="color: red">x</span>', size);
    assert.deepEqual(result.removed, [{ kind: "style", name: "font-size", count: 1 }], size);
  }
  unchanged('<span style="font-size: 0.5pt">x</span>');
  unchanged('<span style="font-size: 10pt">x</span>');
});

test("long style values are read in one pass", () => {
  const start = performance.now();
  for (const value of ["a".repeat(300000), `x(${"1".repeat(300000)}`, '\\"'.repeat(150000)]) {
    clean(`<p style='width: ${value}'>x</p>`);
  }
  clean(`<p style="font-size: ${"0".repeat(300000)}q">x</p>`);
  assert.ok(performance.now() - start < 3000);
});

// The mail program writes the file name of a picture into its data: address, percent encoded.
test("a data: picture with a percent encoded file name passes on img", () => {
  const url = "data:image/png;filename=%CE%B5%CE%B9%CE%BA%CF%8C%CE%BD%CE%B1%20(1)'~!*.png;base64,AAAA";
  unchanged(`<img src="${url}">`);
  assert.doesNotMatch(CS.sanitize.clean(`<a href="${url}">x</a>`, { window }).html, /data:/);
});
