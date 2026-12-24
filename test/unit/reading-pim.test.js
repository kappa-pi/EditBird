/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import "../../src/reading/codepage.js";
import "../../src/reading/html.js";
import "../../src/reading/tnef.js";
import "../../src/reading/rtf.js";
import "../../src/reading/pim.js";
import "../../src/reading/restore.js";
import { GUID, PT, ascii, concat, utf8, winmail } from "../fixtures/reading/tnef-writer.js";

const { restore } = globalThis.CS.reading;

const named = (guid, lid, type, value) => ({ id: 0x8000 + (lid & 0x7ff), guid, lid, type, value });
const appointment = (lid, type, value) => named(GUID.appointment, lid, type, value);
const unfold = (text) => text.replace(/\r\n /g, "");

const MEETING = {
  messageClass: "IPM.Microsoft Schedule.MtgReq",
  subject: "Site review; phase 2",
  props: [
    [0x1000, PT.unicode, "Bring the drawings.\r\nSecond line, with a comma"],
    [0x0042, PT.unicode, "Olga Organiser"], [0x5d02, PT.unicode, "olga@example.com"],
    [0x3007, PT.sysTime, Date.UTC(2026, 0, 1, 9, 0)],
    appointment(0x820d, PT.sysTime, Date.UTC(2026, 0, 12, 8, 0)),
    appointment(0x820e, PT.sysTime, Date.UTC(2026, 0, 12, 9, 30)),
    appointment(0x8208, PT.unicode, "Room 2, ground floor"),
    appointment(0x8232, PT.unicode, "every Monday from 10:00 to 11:30"),
    appointment(0x8201, PT.long, 3),
    named(GUID.meeting, 0x23, PT.binary, Uint8Array.of(0x04, 0x00, 0xab, 0x0f)),
  ],
  recipients: [
    [[0x3001, PT.unicode, "Olga Organiser"], [0x39fe, PT.unicode, "olga@example.com"],
      [0x5ffd, PT.long, 3], [0x0c15, PT.long, 1]],
    [[0x3001, PT.unicode, "Rex \"R\" Required"], [0x39fe, PT.unicode, "rex@example.com"],
      [0x0c15, PT.long, 1]],
    [[0x3001, PT.unicode, "Opal Optional"], [0x3003, PT.unicode, "opal@example.com"],
      [0x0c15, PT.long, 2]],
    [[0x3001, PT.unicode, "No Address"], [0x3003, PT.unicode, "/O=ORG/OU=UNIT/CN=NOBODY"],
      [0x0c15, PT.long, 1]],
  ],
};

test("a meeting request gives its fields and an .ics text", () => {
  const { meeting, messageClass, contact } = restore(winmail(MEETING));
  assert.equal(messageClass, "IPM.Schedule.Meeting.Request");
  assert.equal(contact, null);
  assert.equal(meeting.type, "request");
  assert.equal(meeting.subject, "Site review; phase 2");
  assert.equal(meeting.start, "2026-01-12T08:00:00Z");
  assert.equal(meeting.end, "2026-01-12T09:30:00Z");
  assert.equal(meeting.location, "Room 2, ground floor");
  assert.equal(meeting.recurrence, "every Monday from 10:00 to 11:30");
  assert.deepEqual(meeting.organizer, { name: "Olga Organiser", email: "olga@example.com" });
  assert.deepEqual(meeting.attendees.map((a) => [a.name, a.email, a.role]), [
    ["Rex \"R\" Required", "rex@example.com", "required"],
    ["Opal Optional", "opal@example.com", "optional"],
    ["No Address", "", "required"],
  ]);
  const ics = meeting.ics;
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(ics.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(ics.replace(/\r\n/g, ""), /[\r\n]/);
  const lines = unfold(ics).split("\r\n");
  for (const line of [
    "METHOD:REQUEST", "UID:0400AB0F", "DTSTAMP:20260101T090000Z", "DTSTART:20260112T080000Z",
    "DTEND:20260112T093000Z", "SEQUENCE:3", "SUMMARY:Site review\\; phase 2",
    "LOCATION:Room 2\\, ground floor",
    "DESCRIPTION:every Monday from 10:00 to 11:30\\n\\nBring the drawings.\\nSecond line\\, with a comma",
    "ORGANIZER;CN=\"Olga Organiser\":mailto:olga@example.com",
    "ATTENDEE;CN=\"Rex R Required\";ROLE=REQ-PARTICIPANT:mailto:rex@example.com",
    "ATTENDEE;CN=\"Opal Optional\";ROLE=OPT-PARTICIPANT:mailto:opal@example.com",
  ]) {
    assert.ok(lines.includes(line), line);
  }
});

test("an all-day meeting that was cancelled", () => {
  const { meeting } = restore(winmail({
    messageClass: "IPM.Schedule.Meeting.Canceled",
    subject: "Holiday",
    props: [
      appointment(0x820d, PT.sysTime, Date.UTC(2026, 0, 11, 22, 0)),
      appointment(0x820e, PT.sysTime, Date.UTC(2026, 0, 12, 22, 0)),
      appointment(0x8215, PT.boolean, true),
      appointment(0x823b, PT.unicode, "Ann; Bo"),
    ],
  }));
  assert.equal(meeting.method, "CANCEL");
  assert.equal(meeting.allDay, true);
  assert.deepEqual(meeting.attendees.map((a) => a.name), ["Ann", "Bo"]);
  assert.match(meeting.ics, /DTSTART;VALUE=DATE:20260112\r\n/);
  assert.match(meeting.ics, /DTEND;VALUE=DATE:20260113\r\n/);
  assert.match(meeting.ics, /STATUS:CANCELLED\r\n/);
  assert.match(meeting.ics, /UID:\d{8}T\d{6}Z-\d{8}T\d{6}Z@compose-studio\.invalid\r\n/);
});

test("an answer names the sender as the attendee", () => {
  const { meeting } = restore(winmail({
    messageClass: "IPM.Schedule.Meeting.Resp.Neg",
    props: [
      [0x0c1a, PT.unicode, "Rex"], [0x0c1f, PT.unicode, "rex@example.com"],
      appointment(0x820d, PT.sysTime, Date.UTC(2026, 0, 12, 8, 0)),
    ],
    recipients: [[[0x3001, PT.unicode, "Olga"], [0x39fe, PT.unicode, "olga@example.com"]]],
  }));
  assert.equal(meeting.type, "declined");
  assert.equal(meeting.method, "REPLY");
  assert.equal(meeting.organizer.email, "olga@example.com");
  assert.match(unfold(meeting.ics), /ATTENDEE;CN="Rex";ROLE=REQ-PARTICIPANT;PARTSTAT=DECLINED:mailto:rex@example\.com/);
});

test("a UID that came from iCalendar is kept", () => {
  const id = concat(new Uint8Array(36), Uint8Array.of(17, 0, 0, 0), ascii("vCal-Uid"),
    Uint8Array.of(1, 0, 0, 0), utf8("abc-123@example.com\0"));
  const { meeting } = restore(winmail({
    messageClass: "IPM.Appointment", props: [named(GUID.meeting, 0x03, PT.binary, id)],
  }));
  assert.equal(meeting.method, "PUBLISH");
  assert.equal(meeting.uid, "abc-123@example.com");
});

test("the date attributes are the last resort and stay local", () => {
  const u16s = (...v) => Uint8Array.from(v.flatMap((n) => [n & 0xff, n >> 8]));
  const source = winmail({ messageClass: "IPM.Appointment" });
  const date = u16s(2026, 3, 4, 15, 30, 0, 3);
  const sum = date.reduce((s, b) => s + b, 0);
  const { meeting } = restore(concat(source, Uint8Array.of(1), u16s(0x0006, 3), u16s(14, 0), date, u16s(sum)));
  assert.equal(meeting.start, "2026-03-04T15:30:00");
  assert.match(meeting.ics, /DTSTART:20260304T153000\r\n/);
});

test("a contact gives its fields and a .vcf text", () => {
  const address = (lid, value) => named(GUID.address, lid, PT.unicode, value);
  const { contact, meeting } = restore(winmail({
    messageClass: "IPM.Contact",
    subject: "Kim Sample",
    props: [
      [0x3001, PT.unicode, "Kim Sample"], [0x3a06, PT.unicode, "Kim"], [0x3a11, PT.unicode, "Sample"],
      [0x3a45, PT.unicode, "Dr"], [0x3a16, PT.unicode, "Example; Works"], [0x3a17, PT.unicode, "Engineer"],
      [0x3a08, PT.unicode, "+00 111"], [0x3a1c, PT.unicode, "+00 222"],
      [0x3a5d, PT.unicode, "1 Home Road"], [0x3a59, PT.unicode, "Hometown"],
      [0x3a42, PT.sysTime, Date.UTC(1980, 4, 16, 21, 0)],
      [0x1000, PT.unicode, "Met at the fair"],
      address(0x8083, "kim@example.com"),
      address(0x8093, "/O=ORG/CN=KIM"), address(0x8094, "kim.second@example.org"),
      address(0x8045, "2 Work Street"), address(0x8046, "Worktown"), address(0x8048, "12345"),
      address(0x802b, "https://example.com/kim"),
    ],
  }));
  assert.equal(meeting, null);
  assert.equal(contact.name, "Kim Sample");
  assert.deepEqual(contact.emails, ["kim@example.com", "kim.second@example.org"]);
  assert.deepEqual(contact.phones, [{ type: "work", number: "+00 111" }, { type: "mobile", number: "+00 222" }]);
  assert.equal(contact.birthday, "1980-05-17");
  const lines = unfold(contact.vcf).split("\r\n");
  for (const line of [
    "VERSION:3.0", "N:Sample;Kim;;Dr;", "FN:Kim Sample", "ORG:Example\\; Works;", "TITLE:Engineer",
    "EMAIL;TYPE=INTERNET:kim@example.com", "TEL;TYPE=CELL:+00 222",
    "ADR;TYPE=WORK:;;2 Work Street;Worktown;;12345;", "ADR;TYPE=HOME:;;1 Home Road;Hometown;;;",
    "URL:https://example.com/kim", "BDAY:1980-05-17", "NOTE:Met at the fair",
  ]) {
    assert.ok(lines.includes(line), line);
  }
});

test("a long Greek line is folded between characters", () => {
  const long = "\u03b1".repeat(200);
  const { contact } = restore(winmail({ messageClass: "IPM.Contact", props: [[0x3001, PT.unicode, long]] }));
  assert.ok(contact.vcf.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(unfold(contact.vcf).includes(`FN:${long}`));
});

test("an address with a control character is no address", () => {
  const { meeting } = restore(winmail({
    ...MEETING, recipients: [[[0x3001, PT.unicode, "Rex"], [0x39fe, PT.unicode, "rex@exa\u0001mple.com"]]],
  }));
  assert.deepEqual(meeting.attendees.map((a) => [a.name, a.email]), [["Rex", ""]]);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(meeting.ics.replaceAll("\r\n", ""), /[\u0000-\u001f\u007f-\u009f]/);
});

test("every long value is cut, not only the notes", () => {
  const long = "x".repeat(50000);
  const { meeting } = restore(winmail({
    ...MEETING, props: [[0x0037, PT.unicode, long], appointment(0x8208, PT.unicode, long)],
    recipients: [[[0x3001, PT.unicode, long], [0x39fe, PT.unicode, "rex@example.com"]]],
  }));
  assert.deepEqual([meeting.subject, meeting.location, meeting.attendees[0].name].map((v) => v.length),
    [4096, 4096, 256]);
  const { contact } = restore(winmail({
    messageClass: "IPM.Contact", props: [[0x3001, PT.unicode, "N"], [0x3a16, PT.unicode, long]],
  }));
  assert.equal(contact.company.length, 4096);
});

test("a time counts only when it is stored as one; DTSTAMP is in UTC", () => {
  const { meeting } = restore(winmail({
    messageClass: "IPM.Appointment",
    props: [appointment(0x820d, PT.long, 5), [0x0060, PT.double, 7], [0x0e06, PT.sysTime, Date.UTC(2026, 1, 2, 3, 4)]],
  }));
  assert.equal(meeting.start, "");
  assert.match(meeting.ics, /DTSTAMP:20260202T030400Z/);
});

test("the note that a meeting was passed on is nothing to import", () => {
  const { meeting } = restore(winmail({ ...MEETING, messageClass: "IPM.Schedule.Meeting.Notification.Forward" }));
  assert.deepEqual([meeting.type, meeting.ics], ["forwarded", null]);
});

test("an ordinary message has neither", () => {
  const result = restore(winmail({ messageClass: "IPM.Note", subject: "x" }));
  assert.equal(result.meeting, null);
  assert.equal(result.contact, null);
});
