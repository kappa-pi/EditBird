/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cardOf, emlOf, isTnef, kindOf, messageName, opens, replaces, safeName, validReading,
} from "../../src/ui/shared/reading.js";

test("the setting keeps only what it knows", () => {
  assert.deepEqual(validReading(undefined), { enabled: true, show: "now" });
  assert.deepEqual(validReading({ enabled: false, show: "ask", other: 1 }), { enabled: false, show: "ask" });
  assert.deepEqual(validReading({ enabled: "no", show: "later" }), { enabled: true, show: "now" });
});

test("a TNEF part is known by its type or its name", () => {
  assert.equal(isTnef({ contentType: "application/ms-tnef", name: "x" }), true);
  assert.equal(isTnef({ contentType: "application/vnd.ms-tnef", name: "" }), true);
  assert.equal(isTnef({ contentType: "application/octet-stream", name: "WINMAIL.DAT" }), true);
  assert.equal(isTnef({ contentType: "application/octet-stream", name: "winmail.dat.zip" }), false);
});

test("a file name has no path, no unseen character and hides no extension", () => {
  assert.equal(safeName("..\\..\\evil\u202efdp.exe"), "evilfdp.exe");
  assert.equal(safeName("/etc/passwd"), "passwd");
  assert.equal(safeName("invoice.pdf.exe . . "), "invoice.pdf.exe");
  assert.equal(safeName("a\u0000b\tc\r\n.txt"), "abc.txt");
  assert.equal(safeName("what?<now>.txt"), "what__now_.txt");
  assert.equal(safeName("CON.txt"), "_CON.txt");
  assert.equal(safeName("lpt1"), "_lpt1");
  assert.equal(safeName(".hidden"), "hidden");
  assert.equal(safeName("  ... "), "file");
  assert.equal(safeName(undefined, "winmail.dat"), "winmail.dat");
  assert.equal(safeName("Σχέδια ορόφου.pdf"), "Σχέδια ορόφου.pdf");
  const long = safeName(`${"a".repeat(400)}.pdf.exe`);
  assert.equal(long.length, 180);
  assert.ok(long.endsWith(".exe"));
});

test("the kind of a file", () => {
  assert.equal(kindOf("a.PDF", false), "readingKindPdf");
  assert.equal(kindOf("a.dwg", false), "readingKindDrawing");
  assert.equal(kindOf("a.pdf.exe", true), "readingKindRuns");
  assert.equal(kindOf("noextension", false), "readingKindFile");
});

test("only a file of a known kind that cannot run programs is opened", () => {
  for (const name of ["a.pdf", "a.docx", "a.dwg", "a.eml", "a.zip"]) assert.equal(opens(name, false), true, name);
  assert.equal(opens("a.pdf", true), false);
  for (const name of ["noextension", "a.xyz", "a.dat", "a.rdp"]) assert.equal(opens(name, false), false, name);
});

test("a forward: which files take the place of the winmail.dat", () => {
  const good = { name: "a.pdf" }, risky = { name: "a.exe", risky: true }, cut = { name: "b.pdf", truncated: true };
  const view = { html: "<p>x</p>", whole: true };
  assert.deepEqual(replaces({ view, files: [good] }, true), { use: [good], whole: true });
  assert.deepEqual(replaces({ view, files: [] }, true), { use: [], whole: true });
  // something would be lost: the winmail.dat stays beside them
  assert.deepEqual(replaces({ view, files: [good] }, false), { use: [good], whole: false });
  assert.deepEqual(replaces({ view, files: [good, risky, cut] }, true), { use: [good], whole: false });
  assert.equal(replaces({ view: { ...view, whole: false }, files: [good] }, true).whole, false);
  // no body: nothing to quote
  assert.equal(replaces({ view: { html: "", text: "", whole: true }, files: [good] }, false).whole, true);
});

test("a message inside a message is written as .eml", () => {
  assert.equal(messageName("minutes.tnef"), "minutes.eml");
  assert.equal(messageName(""), "message.eml");
  const inner = { subject: "inner", text: "in", html: "", files: [], meeting: null, contact: null };
  const eml = emlOf({
    subject: "Θέμα\r\nBcc: x@example.com",
    text: "plain", html: "<p><img src=\"cid:p\"></p>",
    files: [
      { name: "p.png", type: "image/png", bytes: Uint8Array.of(1, 2, 3), cid: "p", inline: true },
      { name: "a \"b\".txt", type: "bad\r\ntype", bytes: Uint8Array.of(65), inline: false },
      { name: "inner.tnef", embedded: true, message: inner, inline: false },
    ],
    meeting: { ics: "BEGIN:VCALENDAR" }, contact: null,
  });
  const head = eml.slice(0, eml.indexOf("Content-Type:"));
  assert.match(head, /^Subject: =\?UTF-8\?B\?/);
  assert.doesNotMatch(head, /^Bcc:/m);
  assert.match(eml, /multipart\/mixed/);
  assert.match(eml, /multipart\/alternative/);
  assert.match(eml, /multipart\/related/);
  assert.match(eml, /Content-ID: <p>/);
  assert.match(eml, /Content-Type: application\/octet-stream\r\n[^]*filename\*=UTF-8''a%20_b_\.txt/);
  assert.match(eml, /Content-Type: message\/rfc822\r\nContent-Disposition: attachment; filename\*=UTF-8''inner\.eml\r\n\r\nSubject: inner\r\n/);
  assert.match(eml, /text\/calendar/);
  assert.doesNotMatch(eml, /(^|[^\r])\n/);
});

const word = (key, value) => (value === undefined ? key : `${key}:${value}`);

test("the card of a meeting and of a contact", () => {
  const meeting = {
    type: "request", method: "REQUEST", subject: "Review", allDay: false,
    start: "2026-01-12T08:00:00.000Z", end: "2026-01-12T09:30:00.000Z", location: "Room 2", recurrence: "",
    organizer: { name: "Olga", email: "olga@example.com" },
    attendees: Array.from({ length: 23 }, (_, i) => ({ name: `P${i}`, email: "" })),
  };
  const card = cardOf({ meeting, contact: null }, word, "en");
  assert.equal(card.title, "readingMeeting");
  assert.deepEqual(card.rows.map((r) => r[0]), ["readingWhen", "readingWhere", "readingOrganizer", "readingAttendees"]);
  assert.equal(card.rows[2][1], "Olga <olga@example.com>");
  assert.match(card.rows[3][1], /P19; readingMore:3$/);
  const day = cardOf({ meeting: { ...meeting, type: "cancel", allDay: true, start: "2026-01-11T22:00:00.000Z", end: "2026-01-12T22:00:00.000Z" } }, word, "en");
  assert.equal(day.title, "readingMeetingCancel");
  assert.equal(day.rows[0][1], "Monday, January 12, 2026 (readingAllDay)");
  const contact = cardOf({
    meeting: null,
    contact: { name: "N", title: "Engineer", company: "Acme", emails: ["n@example.com"], phones: [{ number: "1" }, { number: "2" }] },
  }, word, "en");
  assert.equal(contact.subject, "N");
  assert.deepEqual(contact.rows.map((r) => r[1]), ["Engineer, Acme", "n@example.com", "1; 2"]);
  assert.equal(cardOf({ meeting: null, contact: null }, word, "en"), null);
});
