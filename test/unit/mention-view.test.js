/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import test from "node:test";
import { addedEntry, addressOfEntry, contactsOfVCard, MENTION_DEFAULTS, recipientEntry, validMention }
  from "../../src/ui/shared/mention.js";

test("the setting of mentions: a broken value falls back", () => {
  for (const value of [undefined, null, 5, "x", {}, { field: "bcc" }]) assert.deepEqual(validMention(value), MENTION_DEFAULTS);
  assert.deepEqual(validMention({ field: "none", other: 1 }), { enabled: true, field: "none" });
  assert.deepEqual(validMention({ enabled: false }), { enabled: false, field: "to" });
  assert.equal(validMention({ enabled: 0 }).enabled, true);
  assert.equal(validMention({ field: "cc" }).field, "cc");
});

test("a card gives one entry for each address, the preferred one first", () => {
  const card = "BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Sam Sample\\, Archit\r\n ect\r\nN:Sample;Sam;;;\r\n"
    + "EMAIL:home@example.org\r\nitem1.EMAIL;PREF=1;TYPE=work:sam@example.com\r\nEMAIL:\r\nEND:VCARD\r\n";
  const base = { name: "Sam Sample, Architect", firstName: "Sam", lastName: "Sample" };
  assert.deepEqual(contactsOfVCard(card), [{ ...base, email: "sam@example.com" }, { ...base, email: "home@example.org" }]);
});

test("a card without a name or an address, and no card", () => {
  assert.deepEqual(contactsOfVCard("BEGIN:VCARD\nEMAIL:a@example.test\nEND:VCARD"),
    [{ name: "", firstName: "", lastName: "", email: "a@example.test" }]);
  assert.deepEqual(contactsOfVCard("BEGIN:VCARD\nFN:Nobody\nEND:VCARD"), []);
  for (const value of [undefined, null, 5, ""]) assert.deepEqual(contactsOfVCard(value), []);
});

test("the text of a recipient", () => {
  assert.equal(recipientEntry("Sam Sample", "sam@example.com"), "Sam Sample <sam@example.com>");
  assert.equal(recipientEntry("Sample, Sam", "sam@example.com"), "Sample, Sam <sam@example.com>");
  assert.equal(recipientEntry("A \"B\" <x>", "a@example.com"), "A 'B' x <a@example.com>");
  assert.equal(recipientEntry("", "a@example.com"), "a@example.com");
  assert.equal(recipientEntry("Sam\r\nBcc: x", "a@example.com"), "Sam Bcc: x <a@example.com>");
  assert.equal(addressOfEntry("\"Sample, Sam\" <Sam@Example.com>"), "sam@example.com");
  assert.equal(addressOfEntry(" a@example.com "), "a@example.com");
});

test("the text of a recipient: no name makes a second recipient", () => {
  const own = "own@example.com";
  for (const name of ["X\" <second@example.org>, \"y", "second@example.org, Boss", "second@example.org; z", "@,@", "a <second@example.org",
    "=?UTF-8?Q?second=40example.org=2C?= z", "second@example.org\u2028, z", ", ;"]) {
    const entry = recipientEntry(name, own);
    assert.ok(entry === own || entry.endsWith(` <${own}>`), entry);
    const shown = entry === own ? "" : entry.slice(0, -` <${own}>`.length);
    assert.doesNotMatch(shown, /[<>"\\;\p{Cc}]|=\?/u, entry);
    assert.ok(!(shown.includes("@") && shown.includes(",")), entry);
  }
});

test("what came into the field: one person and nothing else", () => {
  const list = ["Kim <kim@example.net>", "kim@example.net"];
  assert.equal(addedEntry(list, [...list, "Own <own@example.com>"], "own@example.com"), "Own <own@example.com>");
  assert.equal(addedEntry(list, [...list, "x", "Own <own@example.com>"], "own@example.com"), null);
  assert.equal(addedEntry(list, [...list, "x"], "own@example.com"), null);
  assert.equal(addedEntry(list, [list[0], "Own <own@example.com>"], "own@example.com"), null);
  assert.equal(addedEntry([], [], "own@example.com"), null);
});

test("a card with an odd quotation mark, and a line that would be slow to read", () => {
  const card = (name) => `BEGIN:VCARD\nFN:${name}\nEMAIL;X="a:b";PREF=1:sam@example.com\nEND:VCARD`;
  assert.deepEqual(contactsOfVCard(card("Rack 19\" wide")).map((c) => [c.name, c.email]), [["Rack 19\" wide", "sam@example.com"]]);
  const from = performance.now();
  assert.equal(contactsOfVCard(card(`${":".repeat(200000)}"`)).length, 1);
  assert.ok(performance.now() - from < 500);
  assert.equal(contactsOfVCard("BEGIN:VCARD\nEMAIL;X=\"a:sam@example.com\nEND:VCARD")[0].email, "sam@example.com");
});
