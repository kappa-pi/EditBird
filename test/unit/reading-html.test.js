/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/paste/office-css.js";
import "../../src/reading/codepage.js";
import "../../src/reading/html.js";
import "../../src/reading/tnef.js";
import "../../src/reading/rtf.js";
import "../../src/reading/pim.js";
import "../../src/reading/restore.js";
import {
  IID_MESSAGE, PT, ascii, compressedRtf, concat, utf8, winmail,
} from "../fixtures/reading/tnef-writer.js";

const { reading } = globalThis.CS;
const { html } = reading;
const { window } = new JSDOM("");
const restore = (bytes) => reading.restore(bytes, { window });
const codes = (result) => result.warnings.map((w) => w.code);
const binary = (source, more = []) => winmail({ props: [[0x1013, PT.binary, utf8(source)], ...more] });
const body = (source, more) => restore(binary(source, more));
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const message = (inner) => ({
  props: [[0x3705, PT.long, 5], [0x3001, PT.unicode, "inner"], [0x3701, PT.object, concat(IID_MESSAGE, inner)]],
});

// Runs one body and fails when it takes long; the slow ones took minutes.
function quick(source) {
  const input = binary(source);
  const started = performance.now();
  const result = restore(input);
  assert.ok(performance.now() - started < 5000);
  return result;
}

test("many NUL characters in front of a body do not slow it down", () => {
  const nuls = new Uint8Array(1000000);
  const started = performance.now();
  const result = restore(winmail({ props: [[0x1013, PT.binary, concat(nuls, ascii("<p>x</p>"))]] }));
  assert.equal(result.html, "<p>x</p>");
  assert.equal(restore(winmail({ props: [[0x1000, PT.binary, concat(nuls, ascii("x"))]] })).text, "x");
  assert.ok(performance.now() - started < 5000);
});

test("formats that the parser opens again in every paragraph are refused before it runs", () => {
  const fonts = Array.from({ length: 500 }, (_, i) => `<font color=#${100000 + i}>`).join("");
  for (const source of [
    `<p>${fonts}${"<p>word".repeat(2000)}`,
    `<svg><title>${fonts}${"<p>word".repeat(2000)}</title></svg>`,
    `<script><!--<script></script><!--</script>${fonts}${"<p>word".repeat(2000)}-->`,
    `<p>${fonts}${"<p>word".repeat(2000)}<a title="`,
  ]) {
    const result = quick(source);
    assert.equal(result.html, "");
    assert.deepEqual(codes(result), ["limit"]);
    assert.ok(result.text.startsWith("word\nword\n"));
    assert.equal(result.bodySource, "html-text");
  }
});

test("nesting that end tags seem to close is refused before the parser runs", () => {
  for (const unit of ["<div></x>", "<div></p>", "<li><dd>", "<blockquote></b>", "<span></div>",
    "<svg><td>", "<math><html>", "<object><table>", "<frameset><dt>"]) {
    const result = quick(`<!-->${unit.repeat(6000)}word`);
    assert.equal(result.html, "", unit);
    assert.deepEqual(codes(result), ["limit"]);
    assert.equal(result.text, "word");
  }
});

test("too many elements, attributes, tags or characters", () => {
  const { limits } = html;
  const attributes = (n) => Array.from({ length: n }, (_, i) => ` a${i}`).join("");
  for (const source of [
    "<b>x</b>".repeat(limits.elements + 1), "<!---->".repeat(limits.elements + 1),
    `<p${attributes(limits.attributes + 1)}>`, `<p${attributes(150)}>`.repeat(1000), "</x>".repeat(5 * limits.elements),
    "a".repeat(limits.html + 1),
  ]) {
    assert.notEqual(html.check(source), "");
    assert.deepEqual(codes(quick(`${source}word`)), ["limit"]);
  }
  assert.equal(html.check("<b>x</b>".repeat(limits.elements)), "");
});

test("bodies as mail programs write them pass the check", () => {
  for (const source of [
    "<p>one<p>two<br>three".repeat(2000),
    "<ul><li>a<li>b<ul><li>c</ul></ul>".repeat(1000),
    "<table><tr><td>a<td>b<tr><td>c</table>".repeat(1000),
    `${"<blockquote><div>".repeat(200)}x${"</div></blockquote>".repeat(200)}`,
    "<b><i>a</b>b</i><p>c".repeat(20),
  ]) {
    assert.equal(html.check(source), "", source.slice(0, 40));
    assert.notEqual(quick(source).html, "");
  }
});

test("long style values and style sheets end quickly", () => {
  for (const source of [
    `<p style="color:${"a".repeat(500000)}">word`, `<p style="color:a${" ".repeat(500000)}b">word`,
    `<p style='font-family:${"\"".repeat(500000)}'>word`,
    `<style>p{color:${"a".repeat(200000)}}</style><p>word`,
    `<style>${"p,".repeat(40000)}p{${"color:red;".repeat(15000)}}</style>${"<p>word".repeat(2000)}`,
  ]) {
    assert.match(quick(source).html, /word/);
  }
});

test("the words of a body", () => {
  const text = (source) => html.toText(source).text;
  assert.equal(text("<p>a  b\n c</p><p>d<br>e</p>"), "a b c\nd\ne");
  assert.equal(text("a<br><br>b"), "a\n\nb");
  assert.equal(text("<table><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td>c</td></tr></table>d"), "a\tb\nc\nd");
  assert.equal(text("<pre>a\n  b</pre>c"), "a\n  b\nc");
  assert.equal(text("&lt;&Alpha;&amp;&euro;&#8364;&#x20AC;&#128;&nbsp;x&unknown;"), "<\u0391&\u20ac\u20ac\u20ac\u20ac x&unknown;");
  assert.equal(text("<style>p{}</style><script>a<b</script><title>t</title>x"), "x");
  assert.equal(text("a <!-- hidden --> b<!--> c <!-- open"), "a b c open");
  assert.equal(text("1 < 2 <b title='a>b'>c</b> <a \"d"), "1 < 2 c <a \"d");
  assert.deepEqual(html.toText("abcdef", 3), { text: "abc", cut: true });
});

test("text is never lost: refused, without a window, hidden, or a failing sanitiser", () => {
  const nested = body(`${"<div>".repeat(600)}Important &amp; long`);
  assert.deepEqual([nested.html, nested.text, nested.bodySource], ["", "Important & long", "html-text"]);
  const alone = reading.restore(binary("<p>one</p><p>two</p>"), {});
  assert.deepEqual([alone.html, alone.text, codes(alone)], ["", "one\ntwo", ["no-window"]]);
  const hidden = body("<div style=\"display:none\">only this</div>");
  assert.deepEqual([hidden.html, hidden.text, codes(hidden)], ["", "only this", ["hidden"]]);
  const saved = withClean(() => {
    throw new Error("broken");
  }, () => body("<p>word</p>"));
  assert.deepEqual([saved.html, saved.text, codes(saved)], ["", "word", ["exception"]]);
  const plain = body(`${"<div>".repeat(600)}x`, [[0x1000, PT.unicode, "plain"]]);
  assert.deepEqual([plain.text, plain.bodySource], ["plain", "text"]);
  assert.deepEqual(codes(body("<style>p{}</style>")), ["empty"]);
});

function withClean(replacement, work) {
  const { sanitize } = globalThis.CS;
  const kept = sanitize.clean;
  sanitize.clean = replacement;
  try {
    return work();
  } finally {
    sanitize.clean = kept;
  }
}

test("a body in HTML only gives its text as well", () => {
  const result = body("<p>one</p><p>two</p>");
  assert.equal(result.html, "<p>one</p><p>two</p>");
  assert.equal(result.text, "one\ntwo");
  assert.equal(result.bodySource, "html");
});

test("a meeting and a contact take their words from an HTML body", () => {
  const of = (messageClass) => restore(winmail({
    messageClass, props: [[0x1013, PT.binary, ascii("<p>Bring</p><p>the plans</p>")], [0x3001, PT.unicode, "N"]],
  }));
  const { meeting } = of("IPM.Schedule.Meeting.Request");
  assert.equal(meeting.description, "Bring\nthe plans");
  assert.match(meeting.ics, /DESCRIPTION:Bring\\nthe plans/);
  assert.equal(of("IPM.Contact").contact.notes, "Bring\nthe plans");
});

test("a contact, a meeting or a message inside a message is read in the same call", () => {
  const contact = winmail({ messageClass: "IPM.Contact", props: [[0x3001, PT.unicode, "Ada Example"]] });
  const deep = winmail({ subject: "deep", props: [[0x1013, PT.binary, ascii("<p>x</p>")]] });
  const { files } = restore(winmail({
    attachments: [message(contact), message(winmail({ attachments: [message(deep)] })), { title: "a.txt" }],
  }));
  assert.equal(files[0].message.contact.name, "Ada Example");
  assert.equal(files[1].message.files[0].message.html, "<p>x</p>");
  assert.equal(files[2].message, null);
});

test("the limits hold for all messages of a stream together", () => {
  const inner = winmail({ props: [[0x1013, PT.binary, ascii("<b>x</b>".repeat(html.limits.elements - 100))]] });
  const { files } = restore(winmail({ attachments: Array.from({ length: 10 }, () => message(inner)) }));
  assert.equal(files.filter((f) => f.message.html).length, 1);
  assert.ok(files.every((f) => f.message.text.startsWith("xxx")));
  assert.notEqual(restore(files[9].bytes).html, "");
});

test("the rules of a style sheet and the colour of a background reach the elements", () => {
  const sheet = "<style><!-- p.MsoNormal {margin:0cm;font-size:11.0pt;} td {color:#112233} --></style>";
  const result = body(`${sheet}<p class=MsoNormal style="font-size:9.0pt">a</p>`
    + "<table><tr><td style=\"background:#D9E2F3\">b</td></tr></table><p>c</p>");
  assert.match(result.html, /<p class="MsoNormal" style="[^"]*margin-bottom: 0pt[^"]*">/);
  assert.match(result.html, /font-size: 9\.0pt/);
  assert.doesNotMatch(result.html, /11\.0pt/);
  assert.match(result.html, /<td style="[^"]*background-color: #d9e2f3[^"]*">/i);
  assert.match(result.html, /<td style="[^"]*color: #112233/);
  assert.match(result.html, /<p>c<\/p>/);
});

test("with a body, html and text are never both empty", () => {
  const sheet = body("<style>p{}</style>");
  assert.deepEqual([sheet.html, sheet.text, sheet.bodySource], ["", "<style>p{}</style>", "html-text"]);
  const unclosed = body("<iframe><a \"word<font color=red>");
  assert.match(unclosed.text, /word/);
  const meeting = restore(winmail({
    messageClass: "IPM.Appointment", props: [[0x1013, PT.binary, ascii("<style>p{}</style>")]],
  }));
  assert.equal(meeting.meeting.description, "");
  const rtfBody = (source) => restore(winmail({ props: [[0x1009, PT.binary, compressedRtf(ascii(source))]] }));
  const hidden = rtfBody("{\\rtf1 {\\v secret}}");
  assert.deepEqual([hidden.text, hidden.bodySource, codes(hidden)], ["secret", "rtf-text", ["hidden"]]);
  const suppressed = rtfBody("{\\rtf1\\fromhtml1 \\htmlrtf kept\\htmlrtf0 }");
  assert.equal(suppressed.text, "kept");
  const blank = restore(winmail({ props: [[0x1000, PT.unicode, "  "]] }));
  assert.deepEqual([blank.text, blank.bodySource], ["  ", "text"]);
});

test("the styles of the body element are kept on a div around its content", () => {
  const result = body("<style>body{color:#112233}</style><body style=\"font-size:9.0pt\"><p>a</p></body>");
  assert.match(result.html, /^<div style="[^"]*"><p>a<\/p><\/div>$/);
  assert.match(result.html, /font-size: 9\.0pt/);
  assert.match(result.html, /color: #112233/);
  assert.equal(result.text, "a");
  assert.equal(body("<body style=\"word-wrap:break-word\"><p>a</p></body>").html, "<p>a</p>");
  assert.equal(body("<body style=\"color:red\"></body>").html, "");
});

test("remote pictures are taken out and listed", () => {
  const result = body("<img src=\"https://example.com/a.gif?id=1\"><img src=\" //example.com/b.gif\">"
    + "<img src=\"cid:x\" srcset=\"https://example.com/c.gif 2x\"><table background=\"http://example.com/d.gif\"><tr><td>x</table>"
    + "<img src=\"ht\ntps://example.com/e.gif\"><a href=\"https://example.com/\">y</a>");
  assert.doesNotMatch(result.html, /example\.com\/[a-e]/);
  assert.match(result.html, /href="https:\/\/example\.com\/"/);
  assert.deepEqual(result.removed.filter((r) => r.kind === "remote-picture").map((r) => r.name).slice(0, 4), [
    "https://example.com/a.gif?id=1", "//example.com/b.gif", "https://example.com/c.gif 2x",
    "http://example.com/d.gif",
  ]);
});

test("pictures: which address means which file, and their type from the first bytes", () => {
  const source = "<img src=\"cid:A%20b\"><img src=\"cid:chart.png\"><img src=\"image003.png\"><img src=\"cid:none\">";
  const result = restore(winmail({
    props: [[0x1013, PT.binary, ascii(source)]],
    attachments: [
      { title: "one.gif", data: PNG, props: [[0x3712, PT.unicode, "a b"]] },
      { title: "chart.png", data: ascii("<html>") },
      { title: "x.png", data: PNG, props: [[0x3713, PT.unicode, "image003.png"]] },
    ],
  }));
  assert.deepEqual(result.pictures, [
    { address: "cid:A%20b", file: 0 }, { address: "cid:chart.png", file: 1 }, { address: "cid:x.png", file: 2 },
  ]);
  assert.deepEqual(result.files.map((f) => [f.type, f.inline]), [
    ["image/png", true], ["application/octet-stream", true], ["image/png", true],
  ]);
});

test("a file keeps what the container says about it", () => {
  const { files } = restore(winmail({
    attachments: [{
      title: "a.txt", position: 7,
      props: [[0x7ffe, PT.boolean, true], [0x3008, PT.sysTime, Date.UTC(2026, 0, 2, 3, 4, 5)]],
    }, { title: "b.txt" }],
  }));
  assert.deepEqual(files.map((f) => [f.hidden, f.position, f.truncated, f.modified]),
    [[true, 7, false, "2026-01-02T03:04:05.000Z"], [false, null, false, ""]]);
});

test("files that can run code are marked", () => {
  const names = ["a.exe", "b.PDF.lnk", "c.html", "d.svg", "e.pdf", "f.docx", "g.png", "h.dwg"];
  const { files } = restore(winmail({
    attachments: [...names.map((title) => ({ title, data: ascii("x") })), { title: "i.txt", data: ascii("MZx") },
      { title: "j.dat", data: ascii("x"), props: [[0x370e, PT.unicode, "text/html"]] }],
  }));
  assert.deepEqual(files.filter((f) => f.risky).map((f) => f.name),
    ["a.exe", "b.PDF.lnk", "c.html", "d.svg", "i.txt", "j.dat"]);
});

test("files that connect to another computer, fetch data or unpack programs are marked too", () => {
  const names = ["desk.rdp", "query.iqy", "note.one", "sheet.slk", "box.wsb", "pack.cab", "find.search-ms", "link.odc", "base.accdb", "look.theme"];
  const { files } = restore(winmail({ attachments: names.map((title) => ({ title, data: ascii("x") })) }));
  assert.deepEqual(files.filter((f) => !f.risky), []);
});

test("an HTML body without a code page is UTF-8 when all of it is", () => {
  const greek = "\u039a\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1";
  assert.equal(body(`<p>${greek}</p>`).html, `<p>${greek}</p>`);
  assert.equal(body(`<p>${greek}</p>`, [[0x3fde, PT.long, 28591]]).html, `<p>${greek}</p>`);
  // a code page that says something else stays the last word
  assert.notEqual(body(`<p>${greek}</p>`, [[0x3fde, PT.long, 1253]]).html, `<p>${greek}</p>`);
  // Latin-1 text is no UTF-8
  const latin = Uint8Array.from("<p>caf\u00e9</p>", (c) => c.charCodeAt(0));
  assert.equal(restore(winmail({ props: [[0x1013, PT.binary, latin]] })).html, "<p>caf\u00e9</p>");
});

test("the meta element wins over a code page number that says ASCII or Latin-1", () => {
  const greek = "\u039a\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1";
  for (const [cpid, charset] of [[20127, "utf-8"], [28591, "utf8"], [20127, "utf-16"]]) {
    const result = body(`<meta charset=${charset}><p>${greek}</p>`, [[0x3fde, PT.long, cpid]]);
    assert.equal(result.html, `<p>${greek}</p>`, charset);
  }
});

test("hidden text and unknown code pages of an RTF body are reported", () => {
  const result = restore(winmail({
    props: [[0x1009, PT.binary, compressedRtf(ascii("{\\rtf1\\ansicpg99999 a\\'e1{\\v secret}b}"))]],
  }));
  assert.equal(result.text, "a\u00e1b");
  assert.deepEqual(codes(result), ["codepage"]);
  assert.deepEqual(result.removed, [{ kind: "hidden", name: "rtf", count: 6 }]);
});
