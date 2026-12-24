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
import { PT, ascii, compressedRtf, concat, storedRtf, u32, winmail } from "../fixtures/reading/tnef-writer.js";

const { reading } = globalThis.CS;
const { rtf } = reading;
const { window } = new JSDOM("");
const restore = (bytes) => reading.restore(bytes, { window });
const hex = (text) => Uint8Array.from(text.match(/[0-9a-f]{2}/g), (h) => parseInt(h, 16));
const latin = (bytes) => String.fromCharCode(...bytes);
const extract = (source) => rtf.extract(ascii(source));

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);

// The two examples of [MS-OXRTFCP], part 4.
const SPEC_1 = hex("2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0");
const SPEC_2 = hex("1a0000001c0000004c5a4675e2d44b51410004205758595a0d6e7d010eb0");

test("LZFu: the dictionary and the examples of the specification", () => {
  assert.equal(rtf.preloadLength, 207);
  const first = rtf.decompress(SPEC_1);
  assert.equal(latin(first.bytes), "{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n");
  assert.equal(first.crcOk, true);
  assert.equal(first.complete, true);
  const second = rtf.decompress(SPEC_2);
  assert.equal(latin(second.bytes), "{\\rtf1 WXYZWXYZWXYZWXYZWXYZ}");
  assert.equal(second.crcOk, true);
});

test("LZFu: the writer of the tests, the stored form and plain RTF", () => {
  for (let length = 5; length < 40; length += 1) {
    const source = ascii("{\\rtf1 abcdefghijklmnopqrstuvwxyz0123456789}".slice(0, length));
    const result = rtf.decompress(compressedRtf(source));
    assert.deepEqual([...result.bytes], [...source], `length ${length}`);
    assert.equal(result.crcOk && result.complete, true);
  }
  const source = ascii("{\\rtf1 x}");
  assert.deepEqual([...rtf.decompress(storedRtf(source)).bytes], [...source]);
  assert.deepEqual([...rtf.decompress(source).bytes], [...source]);
  assert.equal(rtf.decompress(new Uint8Array(40)), null);
});

test("a wrong CRC is reported and the body is still shown", () => {
  const packed = compressedRtf(ascii("{\\rtf1 hello}"));
  packed.set(u32(1), 12);
  assert.equal(rtf.decompress(packed).crcOk, false);
  const result = restore(winmail({ props: [[0x1009, PT.binary, packed]] }));
  assert.equal(result.text, "hello");
  assert.deepEqual(result.warnings.map((w) => w.code), ["rtf-crc"]);
});

const ENCAPSULATED = [
  "{\\rtf1\\ansi\\ansicpg1253\\fromhtml1 \\deff0{\\fonttbl\r\n{\\f0\\fswiss\\fcharset0 Arial;}",
  "{\\f1\\fswiss\\fcharset161 Arial Greek;}{\\f2\\fnil\\fcharset2 Wingdings;}}\r\n",
  "{\\colortbl\\red0\\green0\\blue0;}\\uc1\\pard\\plain\r\n",
  "{\\*\\htmltag19 <html>}{\\*\\htmltag34 <head>}{\\*\\htmltag41 </head>}{\\*\\htmltag50 <body lang=EN>}\r\n",
  "{\\*\\htmltag64 <p class=\"a\">}\\htmlrtf {\\f0 \\htmlrtf0 Price \\{net\\} < 5 \\'80 & more\\~x",
  "{\\*\\htmltag84 <b>}\\htmlrtf \\b \\htmlrtf0 bold{\\*\\htmltag92 </b>}\\htmlrtf\\par}\\htmlrtf0 \r\n",
  "{\\*\\htmltag72 </p>}\r\n",
  "{\\*\\htmltag64 <p>}\\htmlrtf {\\f1 \\htmlrtf0 \\'ca\\'e1\\'eb\\'e7 \\u945?\\lquote q\\rquote ",
  "{\\*\\mhtmltag64 <img src=\"old\">}{\\pntext\\f2 l\\tab}\\htmlrtf\\par}\\htmlrtf0 {\\*\\htmltag72 </p>}\r\n",
  "{\\*\\htmltag148 <img src=\"cid:logo@example.com\">}{\\*\\htmltag148 <script>alert(1)</script>}",
  "{\\*\\htmltag58 </body>}{\\*\\htmltag27 </html>}}",
].join("");

test("HTML comes back out of encapsulated RTF", () => {
  const result = extract(ENCAPSULATED);
  assert.equal(result.kind, "html");
  assert.equal(result.content, "<html><head></head><body lang=EN>"
    + "<p class=\"a\">Price {net} &lt; 5 \u20ac &amp; more&nbsp;x<b>bold</b></p>"
    + "<p>\u039a\u03b1\u03bb\u03b7 \u03b1\u2018q\u2019l\t</p>"
    + "<img src=\"cid:logo@example.com\"><script>alert(1)</script></body></html>");
});

test("plain text from other RTF", () => {
  const result = extract("{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}{\\f1\\fcharset2 Symbol;}}"
    + "{\\stylesheet{Normal;}}{\\info{\\title no}}\\pard First\\par Second\\tab x\\line "
    + "{\\f1\\'b7}\\'e9 \\u-10179?\\u-8704?\\emdash\\{\\}\\\\ {\\*\\generator none;}{\\pict 0102}"
    + "\\trowd a\\cell b\\cell\\row \\bin3 }}}end\\par }");
  assert.equal(result.kind, "text");
  assert.equal(result.content, "First\nSecond\tx\n\u2022\u00e9 \u{1f600}\u2014{}\\ a\tb\t\nend");
});

test("the replacement after \\u follows \\uc", () => {
  const source = "{\\rtf1 {\\uc2 \\u945\\'3f\\'3f A}{\\uc0 \\u946 B} \\u947?C {\\u948}D}";
  assert.equal(extract(source).content, "\u03b1 A\u03b2B \u03b3C \u03b4D");
});

test("RTF that is not compressed has the same limit", () => {
  const raw = new Uint8Array(rtf.limits.rtf + 10).fill(0x61);
  raw.set(ascii("{\\rtf1 "));
  const result = rtf.decompress(raw);
  assert.equal(result.bytes.length, rtf.limits.rtf);
  assert.equal(result.complete, false);
});

test("hidden text is left out and counted; the text of an object is kept", () => {
  const hidden = extract("{\\rtf1 a{\\v secret}b\\v c\\v0 d\\v e\\plain f}");
  assert.deepEqual([hidden.content, hidden.hidden], ["abdf", 8]);
  const object = "{\\rtf1 a{\\object\\objemb{\\*\\objclass X}{\\*\\objdata 0102}{\\result shown}}b}";
  assert.equal(extract(object).content, "ashownb");
});

test("\\fromhtml may stand behind a long font table, but not behind text", () => {
  const fonts = Array.from({ length: 200 }, (_, i) => `{\\f${i} Name${i};}`).join("");
  const late = extract(`{\\rtf1\\ansi{\\fonttbl${fonts}}\\fromhtml1 {\\*\\htmltag64 <p>}x}`);
  assert.deepEqual([late.kind, late.content], ["html", "<p>x"]);
  const text = extract("{\\rtf1 abc\\fromhtml1 d}");
  assert.deepEqual([text.kind, text.content], ["text", "abcd"]);
});

test("an unknown code page is reported and half a character is replaced", () => {
  const unknown = extract("{\\rtf1\\ansicpg99999 \\'e1}");
  assert.deepEqual([unknown.content, unknown.unknown], ["\u00e1", [99999]]);
  assert.equal(extract("{\\rtf1 x\\u-10179?y}").content, "x\ufffdy");
  assert.equal(extract("{\\rtf1 \\u-10179?\\u-8704?}").content, "\u{1f600}");
});

test("PR_HTML wins over the RTF body; the plain body is the text", () => {
  const result = restore(winmail({
    props: [
      [0x1000, PT.unicode, "plain"], [0x1013, PT.binary, ascii("<p>from PR_HTML</p>")],
      [0x1009, PT.binary, compressedRtf(ascii(ENCAPSULATED))],
    ],
  }));
  assert.equal(result.html, "<p>from PR_HTML</p>");
  assert.equal(result.text, "plain");
  assert.equal(result.bodySource, "html");
});

test("the HTML goes through the sanitiser and pictures are matched by content id", () => {
  const picture = (name, cid) => ({
    data: concat(PNG, ascii(name)),
    props: [[0x3707, PT.unicode, name], ...(cid ? [[0x3712, PT.unicode, cid]] : [])],
  });
  const result = restore(winmail({
    props: [[0x1009, PT.binary, compressedRtf(ascii(ENCAPSULATED))]],
    attachments: [
      picture("logo.png", "LOGO@example.com"), picture("other.png", "other@example.com"),
      picture("logo.png"),
    ],
  }));
  assert.deepEqual(result.warnings, []);
  assert.equal(result.bodySource, "rtf-html");
  assert.match(result.html, /<img src="cid:logo@example\.com">/);
  assert.doesNotMatch(result.html, /script|alert/);
  assert.ok(result.removed.some((r) => r.kind === "tag" && r.name === "script"));
  assert.deepEqual(result.files.map((f) => [f.name, f.cid, f.inline, f.type]), [
    ["logo.png", "LOGO@example.com", true, "image/png"],
    ["other.png", "other@example.com", false, "image/png"],
    ["logo (2).png", "", false, "image/png"],
  ]);
});

test("a picture without a content id is matched by its file name", () => {
  const result = restore(winmail({
    props: [[0x1013, PT.binary, ascii("<img src=\"cid:chart%201.png\">")]],
    attachments: [{ title: "chart 1.png", data: ascii("p") }],
  }));
  assert.equal(result.files[0].inline, true);
  assert.equal(result.files[0].cid, "chart 1.png");
});

test("a plain RTF body and a plain text body", () => {
  const fromRtf = restore(winmail({
    props: [[0x1009, PT.binary, compressedRtf(ascii("{\\rtf1 one\\par two\\par }"))]],
  }));
  assert.equal(fromRtf.text, "one\ntwo");
  assert.equal(fromRtf.html, "");
  assert.equal(fromRtf.bodySource, "rtf-text");
  const fromAttribute = restore(winmail({ body: "from attBody" }));
  assert.equal(fromAttribute.text, "from attBody");
  assert.equal(fromAttribute.bodySource, "text");
});

test("without a window no HTML is returned", () => {
  const result = reading.restore(winmail({ props: [[0x1013, PT.binary, ascii("<p>x</p>")]] }));
  assert.equal(result.html, "");
  assert.equal(result.text, "x");
  assert.deepEqual(result.warnings.map((w) => w.code), ["no-window"]);
});

test("the files are copies and an inner message is offered as a file", () => {
  const source = winmail({ attachments: [{ title: "a.bin", data: ascii("abc") }] });
  const [file] = restore(source).files;
  assert.equal(file.bytes.buffer.byteLength, 3);
  assert.equal(file.embedded, false);
});
