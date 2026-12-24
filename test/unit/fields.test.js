/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/engine/fields.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const F = CS.fields;
const fill = (html, values) => F.fill(html, values, { window });

test("the placeholders of a piece of HTML", () => {
  const found = F.list("<p>{{ to.firstName }} {{x}} {{x}} \\{{no}} {{ }} {{1a}}</p>"
    + "<a href=\"mailto:{{to.address}}\">{{su<b>bject</b>}}</a>", { window });
  assert.deepEqual(found.map((f) => `${f.name}:${f.count}:${f.builtIn}`),
    ["to.firstName:1:true", "x:2:false", "subject:1:true", "to.address:1:true"]);
});

test("fields are filled, unknown ones stay and are named", () => {
  const result = fill("<p>Dear {{name}}, {{missing}} {{constructor}} {{__x}}</p>", { name: "Ann" });
  assert.equal(result.html, "<p>Dear Ann, {{missing}} {{constructor}} {{__x}}</p>");
  assert.deepEqual(result.unknown.sort(), ["constructor", "missing"]);
  assert.equal(result.filled, 1);
});

test("a value never becomes markup", () => {
  const hostile = "\"><script>alert(1)</script><p x=\"";
  const result = fill("<p title=\"{{v}}\">{{v}}<img alt=\"{{v}}\" src=\"cid:a\"></p>", { v: hostile });
  const body = new window.DOMParser().parseFromString(result.html, "text/html").body;
  assert.equal(body.querySelectorAll("*").length, 2);
  assert.equal(body.firstChild.textContent, hostile);
  assert.equal(body.firstChild.title, hostile);
});

test("a value is not expanded again, and \\{{ is literal", () => {
  assert.equal(fill("{{a}} \\{{b}} \\{{", { a: "{{b}}", b: "no" }).html, "{{b}} {{b}} {{");
});

test("style, class and src are not filled", () => {
  const html = "<p style=\"color: {{c}}\" class=\"{{c}}\"><img src=\"cid:{{c}}\"></p>";
  assert.equal(fill(html, { c: "red" }).html, html);
});

test("addresses take only safe values", () => {
  const link = (href, values) => fill(`<a href="${href}">x</a>`, values).html;
  assert.equal(link("{{u}}", { u: "https://example.com/a?b=1" }), "<a href=\"https://example.com/a?b=1\">x</a>");
  for (const u of ["javascript:alert(1)", "file:///x", "data:text/html,x", "relative", " https://x"]) {
    assert.equal(link("{{u}}", { u }), "<a href=\"{{u}}\">x</a>", u);
  }
  assert.equal(link("mailto:{{a}}?subject={{s}}", { a: "a@example.com", s: "a b&cc=c@example.com" }),
    "<a href=\"mailto:a@example.com?subject=a%20b%26cc%3Dc@example.com\">x</a>");
  assert.equal(link("https://example.com/{{s}}", { s: "\ud800" }), "<a href=\"https://example.com/%EF%BF%BD\">x</a>");
});

test("a placeholder split by formatting is filled, one split by a block is not", () => {
  assert.equal(fill("<p>a {{<b>na</b><i>me}</i>} z</p>", { name: "Ann" }).html, "<p>a Ann<b></b><i></i> z</p>");
  const split = "<p>{{na</p><p>me}}</p>";
  assert.equal(fill(split, { name: "Ann" }).html, split);
  assert.equal(fill("{{na<br>me}}", { name: "Ann" }).filled, 0);
});

test("values are one line of clean text", () => {
  assert.equal(fill("{{a}}", { a: "x\r\ny\u0000\u202ez" }).html, "x yz");
  assert.equal(fill("{{a}}{{b}}{{c}}", { a: {}, b: 7, c: null }).html, "{{a}}7{{c}}");
  assert.equal(fill("{{a}}", { a: "x".repeat(20000) }).html.length, 10000);
});

test("fillText for a subject line", () => {
  assert.deepEqual(F.fillText("Re: {{a}} {{b}} \\{{a}}", { a: "<x>" }),
    { text: "Re: <x> {{b}} {{a}}", unknown: ["b"] });
});

test("mailboxes", () => {
  assert.deepEqual(F.parseMailbox("\"Doe, Jane\" <jane@example.com>"), { name: "Doe, Jane", address: "jane@example.com" });
  assert.deepEqual(F.parseMailbox("jane@example.com"), { name: "", address: "jane@example.com" });
  assert.deepEqual(F.parseMailbox("jane@example.com <jane@example.com>"), { name: "", address: "jane@example.com" });
  assert.deepEqual(F.parseMailbox("Team list"), { name: "Team list", address: "" });
  assert.equal(F.parseMailbox({ id: "1", type: "contact" }), null);
  assert.equal(F.parseMailbox("  "), null);
});

test("built-in fields", () => {
  const values = F.values(
    {
      to: ["\"Doe, Jane\" <jane@example.com>", "Dr. John Roe <john@example.com>", "x@example.com"],
      from: "Sam Poe <sam@example.com>",
      subject: "Plans",
    },
    { now: Date.UTC(2026, 11, 24, 13, 5), locale: "en-GB", timeZone: "UTC" },
  );
  assert.deepEqual(values, {
    date: "24 December 2026",
    time: "13:05",
    "to.fullName": "Jane Doe",
    "to.firstName": "Jane",
    "to.address": "jane@example.com",
    "to.all": "Jane Doe, Dr. John Roe, x@example.com",
    "sender.name": "Sam Poe",
    subject: "Plans",
  });
  assert.equal(F.values({ to: ["Dr. John Roe <j@example.com>"] }, {})["to.firstName"], "John");
});

test("what is not known is left out, a bad locale does not fail", () => {
  const values = F.values({ to: ["x@example.com"] }, { now: 0, locale: "!!", timeZone: "UTC" });
  assert.deepEqual(Object.keys(values).sort(), ["date", "time", "to.address", "to.all"]);
  assert.deepEqual(F.values({}, { now: Number.NaN }), {});
  const greek = F.values({}, { now: Date.UTC(2026, 11, 24), locale: "el-GR", timeZone: "UTC" });
  assert.match(greek.date, /\u0394\u03b5\u03ba\u03b5\u03bc\u03b2\u03c1\u03af\u03bf\u03c5 2026/);
});

test("HTML that is too deep or too large is refused before it is parsed", () => {
  const cases = [
    ["<span>".repeat(80000), "too-deep"],
    ["<div>".repeat(400) + "<p>x</p>".repeat(5000), "too-deep"],
    [`<a href="x" title="</a>">${"<span title='>'>".repeat(501)}`, "too-deep"],
    ["<b>x</b>".repeat(20000), "too-large"],
    // The parser opens every <b> again in each paragraph.
    [Array.from({ length: 200 }, (_, i) => `<b id="i${i}">`).join("") + "<p>x</p>".repeat(1000), "too-large"],
    [`<p ${Array.from({ length: 50000 }, (_, i) => `a${i}`).join(" ")}>x</p>`, "too-large"],
    // Tags in places where a reader could take them for text.
    [`<svg><style>${"<b>".repeat(5000)}`, "too-large"],
    [`<select><title>${"<b>".repeat(5000)}`, "too-large"],
    [`<style></style/<script>${"<span>".repeat(5000)}`, "too-deep"],
  ];
  for (const [html, reason] of cases) {
    const start = performance.now();
    assert.equal(F.checkHtml(html), reason, html.slice(0, 40));
    assert.deepEqual(F.fill(html, { a: "x" }, { window }), { ok: false, reason, html, unknown: [], filled: 0 });
    assert.deepEqual(F.list(html, { window }), []);
    assert.equal(F.escape(html, { window }).html, html);
    assert.ok(performance.now() - start < 1000, html.slice(0, 40));
  }
});

test("HTML of a usual size is taken", () => {
  const row = `<tr>${"<td><p><b>x</b></p></td>".repeat(8)}</tr>`;
  for (const html of [
    `<table>${row.repeat(200)}</table>`, "<p>x".repeat(3000), "<ul><li>a".repeat(20), "<br>".repeat(3000),
    `<style>${"<b>".repeat(5000)}</style><!-- ${"<b>".repeat(5000)} -->`, "a < b ".repeat(5000), "<p title=\"", "",
  ]) assert.equal(F.checkHtml(html), null, html.slice(0, 40));
  // The depth of what the parser makes counts too.
  assert.equal(F.parse("<div>".repeat(300), { window }).reason, null);
});

test("raw text is no place for a value", () => {
  const html = "<script>var a = '{{v}}'</script><style>{{v}}</style><textarea>{{v}}</textarea><title>{{v}}</title>";
  const result = fill(html, { v: "<x>" });
  assert.equal(result.html, html);
  assert.equal(result.filled, 0);
  assert.deepEqual(F.list(html, { window }), []);
});

test("escape() keeps what fill() would change", () => {
  for (const html of [
    "<p>{{x}} \\{{x}} {{{x}}} {{ x }} {{ \\{{</p>", "<p>{{<b>x</b>}} <i>\\{{</i></p>",
    "<a href=\"https://example.com/{{x}}\" title=\"{{x}} \\{{\">y</a>",
  ]) {
    const escaped = F.escape(html, { window });
    assert.equal(escaped.ok, true);
    assert.equal(fill(escaped.html, { x: "value" }).html, html);
    assert.deepEqual(F.list(escaped.html, { window }), []);
  }
});

test("the values of one filling have a limit", () => {
  const html = "{{a}}{{b}}".repeat(300);
  const result = fill(html, { a: "x".repeat(9000), b: "" });
  assert.equal(result.html.length <= 1000000 + html.length, true);
  assert.deepEqual(result.unknown, ["a", "b"]);
  assert.equal(result.html.endsWith("{{a}}{{b}}"), true);
  assert.equal(F.fillText("{{a}}".repeat(300), { a: "x".repeat(9000) }).unknown.length, 1);
});

test("spaces in an address", () => {
  const link = (u) => fill("<a href=\"{{u}}\">x</a>", { u }).html.slice(9, -7);
  assert.equal(link("https://example.com/a b?c=d e"), "https://example.com/a%20b?c=d%20e");
  assert.equal(link("tel:+30 210 000 0000"), "tel:+302100000000");
  assert.equal(link("mailto:a@example.com?subject=a b"), "mailto:a@example.com?subject=a%20b");
  for (const u of ["https://exam ple.com/", "https://example.com .example.net", "mailto:a b@example.com", "tel:", "https://example.com/\""]) {
    assert.equal(link(u), "{{u}}", u);
  }
});

test("names of people and companies", () => {
  const names = (to) => {
    const values = F.values({ to }, { now: 0 });
    return [values["to.firstName"], values["to.fullName"]];
  };
  assert.deepEqual(names("'Jane Doe' <jane@example.com>"), ["Jane", "Jane Doe"]);
  assert.deepEqual(names("\"ACME, Inc.\" <info@example.com>"), ["ACME, Inc.", "ACME, Inc."]);
  assert.deepEqual(names("\"ACME, \u0391.\u0395.\" <info@example.com>"), ["ACME, \u0391.\u0395.", "ACME, \u0391.\u0395."]);
  assert.deepEqual(names("\"Smith, John, PhD\" <j@example.com>"), ["John", "John Smith, PhD"]);
  assert.deepEqual(names("\"Doe, Jane (ACME Ltd)\" <jane@example.com>"), ["Jane", "Jane Doe (ACME Ltd)"]);
  assert.deepEqual(names("\"Doe, Jane, Bob\" <x@example.com>"), ["Doe", "Doe, Jane, Bob"]);
  assert.deepEqual(names("Jane Doe, Jr. <jane@example.com>"), ["Jane", "Jane Doe, Jr."]);
  const two = F.values({ to: "a@example.com, \"Doe, Bob\" <b@example.com>, Poe, Ann <c@example.com>" }, { now: 0 });
  assert.equal(two["to.all"], "a@example.com, Bob Doe, Ann Poe");
  assert.equal(two["to.address"], "a@example.com");
});

test("values() takes any argument, a bad option gives way alone", () => {
  const now = Date.UTC(2026, 11, 24, 13, 5);
  const good = F.values({}, { now, locale: "en-GB", timeZone: "UTC" });
  assert.deepEqual(F.values({}, { now, locale: "en-GB", timeZone: "UTC", dateStyle: "bogus", timeStyle: 5 }), good);
  assert.match(F.values({}, { now, locale: "!!", timeZone: "UTC" }).time, /05/);
  assert.equal(F.values({}, { now, locale: "en-GB", timeZone: "Nowhere/None" }).date, "24 December 2026");
  const odd = [null, undefined, 5, "x", [], Symbol("x"), 10n, { to: Symbol("x"), from: 1n, subject: [] }, Object.create(null)];
  for (const context of odd) {
    for (const opts of [null, undefined, 5, "x", { now: Symbol("x") }, { now: 5n }, { locale: Symbol("x"), timeZone: {} }]) {
      F.values(context, opts);
    }
    F.fillText(context, context);
    F.parseMailbox(context);
    assert.equal(F.fill(context, context, null).reason, "no-window");
    assert.equal(F.fill(context, context, { window: {} }).ok, false);
    assert.equal(F.fill(context, context, { window }).ok, true);
    assert.deepEqual(F.list("{{x}}", context), []);
  }
});
