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
import { PT, ansi, utf8, utf16, concat, winmail } from "../fixtures/reading/tnef-writer.js";

const { reading } = globalThis.CS;
const { codepage } = reading;
const { window } = new JSDOM("");
const restore = (bytes) => reading.restore(bytes, { window });

const KALIMERA = "\u039a\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1";
const KALIMERA_737 = Uint8Array.of(0x89, 0x98, 0xa2, 0x9e, 0xa3, 0xe2, 0xa8, 0x98);
const KALIMERA_1253 = Uint8Array.of(0xca, 0xe1, 0xeb, 0xe7, 0xec, 0xdd, 0xf1, 0xe1);

test("Greek 1253 and 737, Western 1252, UTF-8 and UTF-16 are decoded", () => {
  assert.equal(codepage.decode(KALIMERA_1253, 1253), KALIMERA);
  assert.equal(codepage.decode(KALIMERA_737, 737), KALIMERA);
  assert.equal(codepage.decode(Uint8Array.of(0x80, 0x92, 0xe9), 1252), "\u20ac\u2019\u00e9");
  assert.equal(codepage.decode(utf8(KALIMERA), 65001), KALIMERA);
  assert.equal(codepage.decode(utf16(KALIMERA), 1200), KALIMERA);
  assert.equal(codepage.decode(Uint8Array.of(0x81, 0x82), 437), "\u00fc\u00e9");
  assert.equal(codepage.decode(Uint8Array.of(0x9b), 850), "\u00f8");
});

test("supported code pages are known, others are read as 1252", () => {
  for (const cp of [437, 737, 850, 852, 855, 857, 862, 869, 874, 932, 936, 949, 950, 1200, 1250, 1251, 1252, 1253, 28597, 65001]) {
    assert.equal(codepage.supported(cp), true, String(cp));
  }
  assert.equal(codepage.supported(65000), false);
  assert.equal(codepage.decode(Uint8Array.of(0xe9), 65000), "\u00e9");
  const result = restore(winmail({ codepage: 65000, subject: "s" }));
  assert.deepEqual(result.warnings.map((w) => w.code), ["codepage"]);
});

test("the DOS code pages the platform does not have", () => {
  for (const [cp, byte, sign] of [[852, 0xa5, "\u0105"], [855, 0xa0, "\u0430"], [857, 0x98, "\u0130"],
    [862, 0x80, "\u05d0"], [869, 0x86, "\u0386"], [869, 0xd6, "\u03b1"]]) {
    assert.equal(codepage.decode(Uint8Array.of(byte), cp), sign, `${cp} ${byte}`);
  }
});

test("a charset name gives the number", () => {
  assert.equal(codepage.fromName("Windows-1253"), 1253);
  assert.equal(codepage.fromName("ISO-8859-7"), 28597);
  assert.equal(codepage.fromName("utf-8"), 65001);
  assert.equal(codepage.fromName("cp737"), 737);
  assert.equal(codepage.fromName("cp869"), 869);
  assert.equal(codepage.fromName("utf8"), 65001);
  assert.equal(codepage.fromName("greek"), 28597);
  assert.equal(codepage.fromName("latin1"), 1252);
  assert.equal(codepage.fromName("gb2312"), 936);
  assert.equal(codepage.fromName("nothing"), null);
});

test("attOemCodepage decides for 8-bit strings, names and the plain body", () => {
  for (const [cp, word] of [[1253, KALIMERA_1253], [737, KALIMERA_737]]) {
    const result = restore(winmail({
      codepage: cp,
      props: [[0x0037, PT.string8, word], [0x1000, PT.string8, word]],
      attachments: [{ data: utf8("x"), props: [[0x3707, PT.string8, concat(word, ansi(".txt"))]] }],
    }));
    assert.equal(result.subject, KALIMERA, String(cp));
    assert.equal(result.text, KALIMERA);
    assert.equal(result.files[0].name, `${KALIMERA}.txt`);
  }
});

test("PR_INTERNET_CPID decides for the HTML body", () => {
  const html = concat(ansi("<p>"), KALIMERA_1253, ansi("</p>"));
  const result = restore(winmail({
    codepage: 1252, props: [[0x3fde, PT.long, 1253], [0x1013, PT.binary, html]],
  }));
  assert.equal(result.html, `<p>${KALIMERA}</p>`);
  const unicode = restore(winmail({
    codepage: 1253, props: [[0x3fde, PT.long, 65001], [0x1013, PT.binary, utf8(`<p>${KALIMERA}</p>`)]],
  }));
  assert.equal(unicode.html, `<p>${KALIMERA}</p>`);
});

test("without PR_INTERNET_CPID the meta element, a byte order mark or the stream decides", () => {
  const meta = concat(ansi("<meta charset=\"windows-1253\"><p>"), KALIMERA_1253, ansi("</p>"));
  assert.equal(restore(winmail({ props: [[0x1013, PT.binary, meta]] })).html, `<p>${KALIMERA}</p>`);
  const marked = concat(Uint8Array.of(0xef, 0xbb, 0xbf), utf8(`<p>${KALIMERA}</p>`));
  assert.equal(restore(winmail({ props: [[0x1013, PT.binary, marked]] })).html, `<p>${KALIMERA}</p>`);
  const bare = concat(ansi("<p>"), KALIMERA_1253, ansi("</p>"));
  const result = restore(winmail({ codepage: 1253, props: [[0x1013, PT.binary, bare]] }));
  assert.equal(result.html, `<p>${KALIMERA}</p>`);
});

test("without attOemCodepage the code page properties are used", () => {
  const result = restore(winmail({
    codepage: null, props: [[0x3ffd, PT.long, 1253], [0x0037, PT.string8, KALIMERA_1253]],
  }));
  assert.equal(result.subject, KALIMERA);
});
