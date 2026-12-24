/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/reply-header.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const { build, languageOf } = CS.replyHeader;
const UTC = { timeZone: "UTC" };

const message = (more) => ({
  author: "Alex Example <alex@example.com>",
  recipients: ["Sam Sample <sam@example.org>", "plain@example.net"],
  ccList: ["\"Demo, Robin\" <robin@example.com>"],
  date: new Date("2026-10-15T14:17:00Z"),
  subject: "Invented subject",
  headers: {},
  ...more,
});

const cellText = (html) => {
  const cell = new window.DOMParser().parseFromString(html, "text/html").querySelector("td");
  for (const br of cell.querySelectorAll("br")) br.replaceWith("\n");
  return cell.textContent;
};

test("the block has From, Sent, To, Cc and Subject in that order with bold labels", () => {
  const { html, text } = build(message(), UTC);
  const lines = [
    "From: Alex Example <alex@example.com>",
    "Sent: Thursday, October 15, 2026 2:17 PM",
    "To: Sam Sample <sam@example.org>; plain@example.net",
    "Cc: Demo, Robin <robin@example.com>",
    "Subject: Invented subject",
  ];
  assert.equal(cellText(html), lines.join("\n"));
  assert.equal(text, ["________________________________", ...lines].join("\n"));
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  assert.deepEqual([...doc.querySelectorAll("b")].map((b) => b.textContent),
    ["From:", "Sent:", "To:", "Cc:", "Subject:"]);
  assert.match(doc.querySelector("td").getAttribute("style"), /border-top: 1pt solid #e1e1e1/);
});

test("Cc and Sent are left out when there is nothing to say", () => {
  for (const ccList of [[], undefined, [""]]) {
    assert.doesNotMatch(build(message({ ccList }), UTC).text, /^Cc:/m);
  }
  for (const date of [undefined, null, "", "not a date"]) {
    assert.doesNotMatch(build(message({ date }), UTC).text, /^Sent:/m);
  }
  assert.match(build(message({ recipients: [] }), UTC).text, /^To:$/m);
});

test("the output passes the output rules in every language and the sanitiser leaves it", () => {
  for (const language of CS.replyHeader.languages()) {
    for (const font of [undefined, "Times New Roman", "Aptos", "No Such Font"]) {
      const { html } = build(message(), { ...UTC, language, font, size: 10.5 });
      assert.deepEqual(CS.out.lintHtml(html, { window, skipFenced: false }), [], `${language} ${font}`);
      const cleaned = CS.sanitize.clean(html, { window });
      assert.deepEqual(cleaned.removed, []);
      assert.equal(cleaned.html, html);
    }
  }
});

test("labels and long dates per language", () => {
  const expected = {
    en: [["From:", "Sent:", "To:", "Cc:", "Subject:"], /^Thursday, October 15, 2026 2:17 PM$/],
    el: [["Από:", "Αποστολή:", "Προς:", "Κοιν.:", "Θέμα:"], /^Πέμπτη, 15 Οκτωβρίου 2026 2:17 μμ$/],
    de: [["Von:", "Gesendet:", "An:", "Cc:", "Betreff:"], /^Donnerstag, 15\. Oktober 2026 14:17$/],
    fr: [["De :", "Envoyé :", "À :", "Cc :", "Objet :"], /^jeudi 15 octobre 2026 14:17$/],
    it: [["Da:", "Inviato:", "A:", "Cc:", "Oggetto:"], /^giovedì 15 ottobre 2026 14:17$/],
    es: [["De:", "Enviado:", "Para:", "CC:", "Asunto:"], /^jueves, 15 de octubre de 2026,? 14:17$/],
  };
  for (const [language, [labels, date]] of Object.entries(expected)) {
    const lines = build(message(), { ...UTC, language }).text.split("\n").slice(1);
    lines.forEach((line, i) => assert.ok(line.startsWith(`${labels[i]} `), `${language}: ${line}`));
    assert.match(lines[1].slice(labels[1].length + 1), date, language);
  }
});

test("the Greek long date has one form, at every hour and for a Greek reader too", () => {
  const sent = (date, opts) => build({ date }, { ...UTC, language: "el", ...opts }).text.split("\n")[2];
  assert.equal(sent("2026-03-01T09:05:00Z"), "Αποστολή: Κυριακή, 1 Μαρτίου 2026 9:05 πμ");
  assert.equal(sent("2026-03-01T00:05:00Z"), "Αποστολή: Κυριακή, 1 Μαρτίου 2026 12:05 πμ");
  assert.equal(sent("2026-03-01T12:30:00Z"), "Αποστολή: Κυριακή, 1 Μαρτίου 2026 12:30 μμ");
  assert.equal(sent("2026-12-31T23:59:00Z", { timeZone: "Europe/Athens" }),
    "Αποστολή: Παρασκευή, 1 Ιανουαρίου 2027 1:59 πμ");
  assert.equal(sent("2026-03-01T09:05:00Z", { language: "en", date: "locale", locale: "el" }),
    "Sent: Κυριακή, 1 Μαρτίου 2026 9:05 πμ");
});

test("date forms: ISO, the reader's locale, a locale that is not one", () => {
  const sent = (opts) => /^Sent: (.*)$/m.exec(build(message(), { language: "en", ...opts }).text)[1];
  assert.equal(sent({ ...UTC, date: "iso" }), "2026-10-15 14:17");
  assert.equal(sent({ timeZone: "Europe/Athens", date: "iso" }), "2026-10-15 17:17");
  assert.equal(sent({ ...UTC, date: "locale", locale: "de-DE" }), "Donnerstag, 15. Oktober 2026 14:17");
  assert.equal(sent({ ...UTC, date: "locale", locale: "!!" }), "Thursday, October 15, 2026 2:17 PM");
  // a date that arrived through a message as text
  assert.equal(build(message({ date: "2026-01-02T00:05:00Z" }), { ...UTC, date: "iso" }).text
    .split("\n")[2], "Sent: 2026-01-02 00:05");
});

test("the date header stands in for a date that is missing or not readable", () => {
  const headers = { date: ["Thu, 15 Oct 2026 17:17:00 +0300 (EEST)"] };
  for (const date of [undefined, null, new Date(NaN), "no date"]) {
    assert.equal(build(message({ date, headers }), { ...UTC, date: "iso" }).text.split("\n")[2],
      "Sent: 2026-10-15 14:17");
  }
  assert.match(build(message({ headers }), { ...UTC, date: "iso" }).text, /^Sent: 2026-10-15 14:17$/m);
  assert.doesNotMatch(build(message({ date: true, headers: { date: ["x"] } }), UTC).text, /^Sent:/m);
});

// Values no caller should give, and broken stored settings.
const ODD = [null, undefined, "", "x", "Mars/Phobos", 0, 5, NaN, true, [], ["a", null], {}, { length: 2 },
  Object.create(null), Symbol("s"), 1n, () => 1, { toString() { throw new Error("no"); } }, new Date(NaN),
  { [Symbol.toStringTag]: "Date" }, new Map()];

test("no option and no message makes build throw; what was not usable is named", () => {
  for (const value of ODD) {
    for (const name of ["language", "date", "locale", "timeZone", "addresses", "font", "size"]) {
      for (const date of ["long", "iso", "locale"]) {
        const { html, text } = build(message(), { date, [name]: value });
        assert.deepEqual(CS.out.lintHtml(html, { window }), []);
        assert.match(text, /^Sent: ./m);
      }
    }
    for (const name of ["author", "recipients", "ccList", "date", "subject", "headers"]) {
      assert.match(build(message({ [name]: value }), UTC).text, /^Subject:/m);
      assert.match(build(message({ [name]: [value] }), UTC).text, /^Subject:/m);
    }
    for (const name of ["subject", "date", "content-language", "accept-language"]) {
      build(message({ headers: { [name]: value } }), UTC);
      build(message({ headers: { [name]: [value] } }), UTC);
    }
    assert.match(build(value, value).text, /Subject:$/);
    assert.equal(languageOf(value), "en");
    assert.equal(typeof CS.replyHeader.address(value).name, "string");
  }
  const here = build(message(), { language: "en" });
  assert.deepEqual(here.warnings, []);
  for (const date of ["long", "iso"]) {
    const bad = build(message(), { language: "en", date, timeZone: "Mars/Phobos" });
    assert.equal(bad.text, build(message(), { language: "en", date }).text, "local time");
    assert.deepEqual(bad.warnings, ["time-zone"]);
  }
  const locale = build(message(), { ...UTC, language: "de", date: "locale", locale: null });
  assert.match(locale.text, /^Gesendet: Donnerstag, 15\. Oktober 2026 14:17$/m);
  assert.deepEqual(locale.warnings, ["locale"]);
  assert.deepEqual(build(message(), { font: "x; color: red" }).warnings, ["font"]);
  assert.match(build(message(), { font: "x; color: red" }).html, /font-family: Calibri, /);
});

test("lines longer than any real one are cut before the work, and a warning says so", () => {
  const long = build(message({ subject: "Ω".repeat(5e6) }), { ...UTC, language: "en" });
  assert.equal(long.text.split("\n").at(-1), `Subject: ${"Ω".repeat(10000)}…`);
  assert.deepEqual(long.warnings, ["subject-cut"]);
  const list = Array.from({ length: 20000 }, (_, i) => `Name ${i} <u${i}@example.com>`);
  const many = build(message({ recipients: list }), { ...UTC, language: "en" });
  assert.deepEqual(many.warnings, ["people-cut"]);
  const to = many.text.split("\n")[3].slice("To: ".length).split("; ");
  const rest = Number(/^… \(\+(\d+)\)$/.exec(to.at(-1))[1]);
  assert.deepEqual(to.slice(0, -1), list.slice(0, 20000 - rest), "whole entries only");
  assert.equal(build(message({ recipients: ["<".repeat(2e5)] }), { ...UTC, language: "en" }).text
    .split("\n")[3], "To: … (+1)");
  // a large distribution is written whole
  const some = build(message({ recipients: list.slice(0, 1500), subject: "s".repeat(2000) }), UTC);
  assert.deepEqual(some.warnings, []);
  assert.ok(some.text.includes("Name 1499 <u1499@example.com>"));
  // many "@" and no address, and option values far longer than any name
  const start = performance.now();
  const ats = `${"a@".repeat(2e5)} x`;
  assert.deepEqual(CS.replyHeader.address(ats), { name: ats, address: "" });
  const tag = `en-x-${"abcdefgh-".repeat(1e5)}a`;
  assert.deepEqual(build(message(), { date: "locale", locale: tag }).warnings, ["locale"]);
  assert.deepEqual(build(message(), { timeZone: "a".repeat(1e6) }).warnings, ["time-zone"]);
  assert.ok(performance.now() - start < 2000);
  for (const [entry, mail] of [["a@b", "a@b"], ["a@@b", "a@@b"], ["@a@b", "@a@b"], ["@b", ""], ["a@", ""],
    ["a@b c", ""], ["a<@b", ""]]) {
    assert.equal(CS.replyHeader.address(entry).address, mail, entry);
  }
});

test("controls that turn the writing direction do not get into the block", () => {
  const { html, text } = build(message({ author: "Κώστας\u202emoc.live@x <k@example.com>",
    subject: "a\u2066b\u2069", recipients: ["x\u202b <y@example.com>"] }), UTC);
  assert.doesNotMatch(html + text, /[\u202a-\u202e\u2066-\u2069]/);
  assert.match(text, /^From: Κώσταςmoc\.live@x <k@example\.com>$/m);
});

test("names with or without addresses", () => {
  const { text } = build(message({ recipients: ["plain@example.net", "Sam <sam@example.org>",
    "same@example.com <same@example.com>"] }), { ...UTC, addresses: false });
  assert.match(text, /^From: Alex Example$/m);
  assert.match(text, /^To: plain@example\.net; Sam; same@example\.com$/m);
  assert.match(text, /^Cc: Demo, Robin$/m);
});

test("font and size; values that are not a font or a size cannot leave the attribute", () => {
  const style = (opts) => /<td width="100%" style="([^"]*)">/.exec(build(message(), opts).html)[1];
  assert.match(style({}), /font-family: Calibri, Carlito, Arial, sans-serif; font-size: 11pt$/);
  assert.match(style({ font: "Times New Roman", size: 12 }),
    /font-family: 'Times New Roman', Times, serif; font-size: 12pt$/);
  const hostile = style({ font: "x\"><img src=y onerror=z>; color: red", size: "12pt; x: y" });
  assert.match(hostile, /font-size: 11pt$/);
  assert.doesNotMatch(build(message(), { font: "a\"><script>", size: -1 }).html, /<script|<img/);
});

const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "</td></tr></table><script>alert(1)</script>",
  "\"'&amp;<!--",
  "<b>x</b> & \"y\"",
  "a\r\nBcc: other@example.com",
  "<a href=\"javascript:alert(1)\">go</a>",
  "]]>\u0000\u0007",
];

test("a hostile subject or display name stays text", () => {
  for (const value of HOSTILE) {
    const quoted = `"${value.replace(/(["\\])/g, "\\$1")}" <x@example.com>`;
    const { html } = build(message({ subject: value, author: quoted, recipients: [value],
      ccList: [`${value} <y@example.com>`] }), UTC);
    const doc = new window.DOMParser().parseFromString(html, "text/html");
    const tags = new Set([...doc.body.querySelectorAll("*")].map((e) => e.localName));
    assert.deepEqual([...tags].sort(), ["b", "br", "table", "tbody", "td", "tr"], value);
    assert.equal(doc.querySelectorAll("br").length, 4, value);
    assert.equal(doc.querySelectorAll("b").length, 5, value);
    const shown = value.replace(/[\p{Cc}\s]+/gu, " ").trim();
    assert.ok(cellText(html).includes(`Subject: ${shown}`), value);
  }
});

test("Greek names and a Greek subject are written as they are", () => {
  const { text } = build(message({ author: "Ελένη Δοκιμαστική <eleni@example.com>",
    recipients: ["Νίκος Φανταστικός <nikos@example.org>"], ccList: [],
    subject: "ΑΠ: Δοκιμή" }), UTC);
  assert.match(text, /^Από: Ελένη Δοκιμαστική <eleni@example\.com>$/m);
  assert.match(text, /^Προς: Νίκος Φανταστικός <nikos@example\.org>$/m);
  assert.match(text, /^Θέμα: ΑΠ: Δοκιμή$/m);
});

test("the language is guessed from the headers, else English", () => {
  const cases = [
    ["en", {}],
    ["en", { subject: "RE: Plan" }],
    ["el", { subject: "Re: Σχέδια" }],
    ["en", { subject: "Bar Φ16" }],
    ["el", { subject: "ΠΡΘ: 123" }],
    ["de", { subject: "AW: Plan" }],
    ["de", { subject: "WG: Plan" }],
    ["fr", { subject: "TR: Plan" }],
    ["fr", { subject: "RE : Plan" }],
    ["it", { subject: "R: Piano" }],
    ["es", { subject: "RV: Plano" }],
    ["en", { subject: "constructor: x" }],
    ["en", { subject: "RE: AW: Plan" }],
    ["it", { headers: { "content-language": ["it-IT"] } }],
    ["fr", { headers: { "accept-language": ["fr-FR, en-US"] } }],
    ["en", { headers: { "content-language": ["en-GB"], "accept-language": ["de-DE"] } }],
    ["en", { headers: { "content-language": ["ja"] } }],
    ["es", { headers: { "accept-language": ["es;q=0.8"] } }],
    // a prefix is written in capitals; one letter counts only when no header names a language
    ["en", { subject: "tr: belge" }],
    ["en", { subject: "r: Plan" }],
    ["en", { subject: "I: love this", headers: { "accept-language": ["en-US"] } }],
    ["it", { subject: "I: Piano", headers: { "content-language": ["it-IT"] } }],
  ];
  for (const [language, more] of cases) {
    assert.equal(languageOf(message(more)), language, JSON.stringify(more));
  }
  // the subject as sent wins over the one of the message list
  assert.equal(languageOf(message({ subject: "Plan", headers: { subject: ["AW: Plan"] } })), "de");
  assert.match(build(message({ subject: "AW: Plan" }), { language: "auto" }).text, /^Von: /m);
  assert.match(build(message({ subject: "AW: Plan" }), { language: "en" }).text, /^From: /m);
});

test("a message with nothing in it still gives a block", () => {
  const { html, text } = build({});
  assert.deepEqual(CS.out.lintHtml(html, { window }), []);
  assert.equal(text, "________________________________\nFrom:\nTo:\nSubject:");
});
