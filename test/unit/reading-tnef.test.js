/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import "../../src/reading/codepage.js";
import "../../src/reading/tnef.js";
import {
  GUID, IID_MESSAGE, PT, ansi, ascii, attribute, concat, props, renderData, stream, u32, winmail,
} from "../fixtures/reading/tnef-writer.js";

const { tnef } = globalThis.CS.reading;
const codes = (result) => result.warnings.map((w) => w.code);
const bytes = (...values) => Uint8Array.from(values);

test("a stream needs the signature", () => {
  const result = tnef.parse(ascii("this is a text file"));
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), ["signature"]);
});

test("attributes of the message are read, with level and checksum", () => {
  const result = tnef.parse(winmail({
    messageClass: "IPM.Note", subject: "Monthly figures", body: "Two lines\r\nof text",
  }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings, []);
  const a = result.attributes;
  assert.equal(a.messageClass, "IPM.Note");
  assert.equal(a.subject, "Monthly figures");
  assert.equal(a.body, "Two lines\r\nof text");
  assert.equal(a.codepage, 1252);
  assert.deepEqual(a.list.map((r) => [r.level, r.id, r.checksum]), [
    [1, 0x9006, true], [1, 0x9007, true], [1, 0x8008, true], [1, 0x8004, true], [1, 0x800c, true],
  ]);
});

test("a wrong checksum is reported and the data is kept", () => {
  const result = tnef.parse(stream(attribute(1, 0x8004, ascii("Plan\0"), { sum: 1 })));
  assert.equal(result.attributes.subject, "Plan");
  assert.deepEqual(codes(result), ["checksum"]);
});

test("every property type is read, single and multi-value", () => {
  const list = [
    [0x6001, PT.short, -2], [0x6002, PT.long, -70000], [0x6003, PT.float, 1.5],
    [0x6004, PT.double, -2.25], [0x6005, PT.currency, 12.5], [0x6006, PT.appTime, 45000.5],
    [0x6007, PT.error, 0x80004005], [0x6008, PT.boolean, true], [0x6009, PT.int64, -5000000000],
    [0x600a, PT.string8, "Caf\u00e9"], [0x600b, PT.unicode, "\u03a3\u03c7\u03ad\u03b4\u03b9\u03bf"],
    [0x600c, PT.sysTime, Date.UTC(2026, 0, 2, 10, 30)], [0x600d, PT.clsid, GUID.address],
    [0x600e, PT.binary, bytes(1, 2, 3, 4, 5)],
    { id: 0x600f, type: PT.short, values: [1, 2, 3] },
    { id: 0x6010, type: PT.long, values: [] },
    { id: 0x6011, type: PT.unicode, values: ["a", "bc", "def"] },
    { id: 0x6012, type: PT.string8, values: ["x", "yz"] },
    { id: 0x6013, type: PT.binary, values: [bytes(9), bytes(8, 7)] },
    [0x6014, PT.long, 77],
  ];
  const result = tnef.parse(winmail({ props: list }));
  assert.deepEqual(result.warnings, []);
  const read = result.attributes.props;
  const value = (id) => tnef.get(read, id);
  const values = (id) => read.find((p) => p.id === id).values;
  assert.equal(value(0x6001), -2);
  assert.equal(value(0x6002), -70000);
  assert.equal(value(0x6003), 1.5);
  assert.equal(value(0x6004), -2.25);
  assert.equal(value(0x6005), 12.5);
  assert.equal(value(0x6006), 45000.5);
  assert.equal(value(0x6007), 0x80004005);
  assert.equal(value(0x6008), true);
  assert.equal(value(0x6009), -5000000000);
  assert.equal(value(0x600a), "Caf\u00e9");
  assert.equal(value(0x600b), "\u03a3\u03c7\u03ad\u03b4\u03b9\u03bf");
  assert.equal(value(0x600c), Date.UTC(2026, 0, 2, 10, 30));
  assert.equal(value(0x600d), GUID.address);
  assert.deepEqual([...value(0x600e)], [1, 2, 3, 4, 5]);
  assert.deepEqual(values(0x600f), [1, 2, 3]);
  assert.deepEqual(values(0x6010), []);
  assert.deepEqual(values(0x6011), ["a", "bc", "def"]);
  assert.deepEqual(values(0x6012), ["x", "yz"]);
  assert.deepEqual(values(0x6013).map((v) => [...v]), [[9], [8, 7]]);
  assert.equal(value(0x6014), 77, "the list stays aligned after all of them");
});

test("named properties are found by their set, not by their number in the stream", () => {
  const result = tnef.parse(winmail({
    props: [
      { id: 0x8001, guid: GUID.appointment, lid: 0x8208, type: PT.unicode, value: "Room 2" },
      { id: 0x8002, guid: GUID.common, name: "Keywords", type: PT.unicode, values: ["a", "b"] },
      [0x6000, PT.long, 1],
    ],
  }));
  assert.deepEqual(result.warnings, []);
  const read = result.attributes.props;
  assert.equal(tnef.named(read, GUID.appointment, 0x8208), "Room 2");
  assert.equal(tnef.named(read, GUID.common, 0x8208), null);
  assert.equal(read[1].name, "Keywords");
  assert.deepEqual(read[1].values, ["a", "b"]);
  assert.equal(tnef.get(read, 0x6000), 1);
});

test("an unknown property type ends its list with a warning", () => {
  const result = tnef.parse(winmail({ props: [[0x6001, PT.long, 5], [0x6002, 0x99, bytes(1)]] }));
  assert.equal(result.ok, true);
  assert.equal(tnef.get(result.attributes.props, 0x6001), 5);
  assert.deepEqual(codes(result), ["properties"]);
});

test("attachments: long name, type, content id, position and data", () => {
  const data = bytes(0x89, 0x50, 0x4e, 0x47);
  const result = tnef.parse(winmail({
    attachments: [
      {
        title: "PHOTO~1.PNG", data, position: 12,
        props: [
          [0x3704, PT.string8, "PHOTO~1.PNG"], [0x3707, PT.unicode, "photo of the site.png"],
          [0x370e, PT.string8, "image/png"], [0x3712, PT.string8, "<part1@example.com>"],
        ],
      },
      { title: "notes.txt", data: ascii("note") },
      { data: ascii("?"), props: [[0x370e, PT.string8, "not a type"]] },
    ],
  }));
  assert.deepEqual(result.warnings, []);
  const [picture, notes, bare] = result.attachments;
  assert.equal(picture.name, "photo of the site.png");
  assert.equal(picture.type, "image/png");
  assert.equal(picture.cid, "part1@example.com");
  assert.equal(picture.position, 12);
  assert.deepEqual(picture.bytes, data);
  assert.equal(notes.name, "notes.txt");
  assert.equal(notes.type, "text/plain");
  assert.equal(notes.position, null);
  assert.equal(bare.name, "attachment-3");
  assert.equal(bare.type, "application/octet-stream");
});

test("data may come from the MAPI property, and a name is made safe", () => {
  const result = tnef.parse(winmail({
    attachments: [{
      props: [
        [0x3701, PT.binary, ascii("abc")],
        [0x3707, PT.unicode, "..\\..\\x\u202efdp.exe . "],
      ],
    }],
  }));
  assert.equal(result.attachments[0].name, "_.._xfdp.exe");
  assert.equal(new TextDecoder().decode(result.attachments[0].bytes), "abc");
  assert.equal(tnef.safeName("CON.txt"), "_CON.txt");
  assert.equal(tnef.safeName(`${"a".repeat(300)}.pdf`).length, 200);
});

const embedded = (inner, title) => ({
  props: [
    [0x3001, PT.unicode, title], [0x3705, PT.long, 5],
    { id: 0x3701, type: PT.object, value: concat(IID_MESSAGE, inner) },
  ],
});

test("attachments without the attribute that starts them stay apart", () => {
  const file = (name, text) => [
    attribute(2, 0x8010, ascii(`${name}\0`), { type: 1 }), attribute(2, 0x800f, ascii(text)),
  ];
  const parsed = tnef.parse(stream(...file("one.txt", "1"), ...file("two.txt", "2"), ...file("three.txt", "3")));
  assert.deepEqual(parsed.attachments.map((a) => [a.name, String.fromCharCode(...a.bytes)]),
    [["one.txt", "1"], ["two.txt", "2"], ["three.txt", "3"]]);
  assert.deepEqual(parsed.warnings.map((w) => w.code), ["attachments"]);
});

test("a long name is not cut in the middle of a character", () => {
  const name = `${"a".repeat(195)}\u{1f600}\u{1f600}.txt`;
  const { attachments } = tnef.parse(winmail({ attachments: [{ props: [[0x3707, PT.unicode, name]] }] }));
  assert.equal(attachments[0].name, `${"a".repeat(195)}.txt`);
});

test("a message inside a message is read", () => {
  const inner = winmail({ subject: "Inner", attachments: [{ title: "a.txt", data: ascii("x") }] });
  const result = tnef.parse(winmail({ attachments: [embedded(inner, "Forwarded mail")] }));
  assert.deepEqual(result.warnings, []);
  const [item] = result.attachments;
  assert.equal(item.embedded, true);
  assert.equal(item.name, "Forwarded mail.tnef");
  assert.equal(item.type, "application/ms-tnef");
  assert.deepEqual(item.bytes, inner);
  assert.equal(item.message.attributes.subject, "Inner");
  assert.equal(item.message.attachments[0].name, "a.txt");
});

test("messages are read to a set depth", () => {
  let inner = winmail({ subject: "level 0" });
  for (let i = 1; i <= tnef.limits.depth + 2; i += 1) {
    inner = winmail({ subject: `level ${i}`, attachments: [embedded(inner, `m${i}`)] });
  }
  const result = tnef.parse(inner);
  assert.deepEqual(codes(result), ["depth"]);
  let levels = 0;
  for (let m = result; m.attachments[0]?.message; m = m.attachments[0].message) levels += 1;
  assert.equal(levels, tnef.limits.depth);
});

test("the recipient table and the sender are read", () => {
  const from = concat(Uint8Array.of(4, 0, 0, 0, 4, 0, 22, 0), ascii("Ann\0"), ascii("SMTP:ann@example.com\0\0"));
  const result = tnef.parse(stream(
    attribute(1, 0x8000, from),
    attribute(1, 0x9004, concat(u32(1), props([[0x3001, PT.unicode, "Bo"], [0x0c15, PT.long, 1]]))),
  ));
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.attributes.from, { name: "Ann", address: "ann@example.com" });
  assert.equal(tnef.get(result.attributes.recipients[0], 0x3001), "Bo");
});

test("a cut stream gives what came before the cut", () => {
  const whole = winmail({
    subject: "Cut", attachments: [{ title: "a.bin", data: new Uint8Array(100).fill(7) }],
  });
  const result = tnef.parse(whole.subarray(0, whole.length - 30));
  assert.equal(result.ok, true);
  assert.equal(result.attributes.subject, "Cut");
  assert.equal(result.attachments[0].truncated, true);
  assert.equal(result.attachments[0].bytes.length, 72);
  assert.deepEqual(codes(result), ["truncated"]);
});

test("bytes after the last attribute are reported", () => {
  const result = tnef.parse(concat(winmail({ subject: "s" }), ascii("junk")));
  assert.equal(result.attributes.subject, "s");
  assert.deepEqual(codes(result), ["truncated"]);
});

test("an ArrayBuffer and a view of another kind are accepted", () => {
  const whole = winmail({ subject: "views" });
  assert.equal(tnef.parse(whole.slice().buffer).attributes.subject, "views");
  assert.equal(tnef.parse(new DataView(whole.slice().buffer)).attributes.subject, "views");
  assert.equal(tnef.parse(ansi("x")).ok, false);
  assert.equal(renderData().length, 14);
});
