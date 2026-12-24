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
  GUID, IID_MESSAGE, PT, ascii, attribute, compressedRtf, concat, stream, u16, u32, winmail,
} from "../fixtures/reading/tnef-writer.js";

const { reading } = globalThis.CS;
const { tnef, rtf } = reading;
const { window } = new JSDOM("");
const restore = (bytes) => reading.restore(bytes, { window });
const codes = (result) => result.warnings.map((w) => w.code);

// Runs one input and fails on anything that escaped the guards.
function survives(input) {
  const parsed = tnef.parse(input);
  assert.equal(typeof parsed.ok, "boolean");
  const result = restore(input);
  assert.ok(Array.isArray(result.files));
  const faults = [...parsed.warnings, ...result.warnings].filter((w) => w.code === "exception");
  assert.deepEqual(faults, []);
  return result;
}

test("nothing, a few bytes and the wrong type", () => {
  for (const input of [new Uint8Array(0), Uint8Array.of(0x78), Uint8Array.of(0x78, 0x9f, 0x3e, 0x22),
    u32(0), null, undefined, "text", 17, {}, [1, 2]]) {
    survives(input);
  }
  assert.deepEqual(codes(restore(new Uint8Array(0))), ["signature"]);
  assert.deepEqual(codes(restore(Uint8Array.of(0x78, 0x9f, 0x3e, 0x22))), ["truncated"]);
  assert.deepEqual(codes(restore(null)), ["input"]);
});

test("lengths and counts that do not fit", () => {
  const huge = attribute(1, 0x9003, concat(u32(0xffffffff), u16(PT.binary), u16(0x1013), u32(0xffffffff)));
  assert.deepEqual(codes(survives(stream(huge))), ["limit", "properties"]);
  const long = attribute(1, 0x8004, ascii("x"), { length: 0xffffffff });
  assert.deepEqual(codes(survives(stream(long))), ["truncated"]);
  const value = attribute(1, 0x9003,
    concat(u32(1), u16(PT.binary), u16(0x1013), u32(1), u32(0x7fffffff), ascii("abc")));
  assert.deepEqual(codes(survives(stream(value))), ["properties"]);
  const rows = attribute(1, 0x9004, u32(0xffffffff));
  assert.deepEqual(codes(survives(stream(rows))), ["limit"]);
  const level = concat(Uint8Array.of(9), new Uint8Array(20));
  assert.deepEqual(codes(survives(stream(level))), ["stream"]);
});

test("limits on attributes and attachments give one warning each", () => {
  const empty = attribute(1, 0x1234, new Uint8Array(0));
  const many = stream(...Array.from({ length: tnef.limits.attributes + 10 }, () => empty));
  assert.deepEqual(codes(survives(many)), ["limit"]);
  const attachments = winmail({
    attachments: Array.from({ length: tnef.limits.attachments + 5 }, () => ({})),
  });
  const parsed = tnef.parse(attachments);
  assert.equal(parsed.attachments.length, tnef.limits.attachments);
  assert.deepEqual(codes(parsed), ["limit"]);
});

test("values without bytes and too many properties end quickly", () => {
  const nulls = concat(...Array.from({ length: 4096 }, () => concat(u16(0x1001), u16(0x6000), u32(4096))));
  const one = attribute(1, 0x9003, concat(u32(4096), nulls));
  const started = performance.now();
  const result = survives(stream(...Array.from({ length: 40 }, () => one)));
  assert.deepEqual(codes(result), ["limit"]);
  assert.ok(performance.now() - started < 5000);
});

test("a stream over the size limit is refused", () => {
  const big = new Uint8Array(tnef.limits.bytes + 1);
  big.set(winmail({}));
  assert.deepEqual(codes(restore(big)), ["limit"]);
});

test("RTF: a size in the header that is not true, deep nesting and long words", () => {
  const packed = compressedRtf(ascii("{\\rtf1 abc}"));
  packed.set(u32(0xffffffff), 4);
  const result = rtf.decompress(packed);
  assert.equal(result.complete, false);
  assert.ok(result.bytes.length < 200);
  const deep = rtf.extract(ascii(`{\\rtf1 ${"{".repeat(100000)}x${"}".repeat(100000)}y}`));
  assert.equal(deep.cut, true);
  assert.equal(deep.content, "xy");
  rtf.extract(ascii(`{\\rtf1 \\${"a".repeat(100000)} \\u99999999999 \\bin999999999 x`));
  rtf.extract(ascii("{\\rtf1 \\'zz \\' \\"));
  rtf.extract(ascii("}}}}}{{{"));
});

test("an HTML body over the limit is not shown", () => {
  const html = new Uint8Array(4 * 1024 * 1024 + 1).fill(0x61);
  const result = restore(winmail({ props: [[0x1013, PT.binary, html], [0x1000, PT.unicode, "plain"]] }));
  assert.equal(result.html, "");
  assert.equal(result.text, "plain");
  assert.deepEqual(codes(result), ["limit"]);
});

test("a deeply nested HTML body is not shown; an ordinary one with many parts is", () => {
  const of = (html) => restore(winmail({ props: [[0x1013, PT.binary, ascii(html)]] }));
  const started = performance.now();
  for (const html of ["<div>".repeat(20000), "<b><i>".repeat(5000)]) {
    const result = of(`${html}word`);
    assert.equal(result.html, "");
    assert.equal(result.text, "word");
    assert.deepEqual(codes(result), ["limit"]);
  }
  assert.ok(performance.now() - started < 5000);
  const flat = of("<!--[if mso]><div><![endif]--><div><p>a<br><span>b</span></div>".repeat(2000));
  assert.deepEqual(codes(flat), []);
  assert.ok(flat.html.length > 10000);
});

test("values of another type than expected and names of built-in members", () => {
  for (const name of ["constructor", "__proto__", "toString"]) {
    const result = survives(winmail({ messageClass: name, attachments: [{ title: `a.${name}` }] }));
    assert.equal(result.messageClass, name);
    assert.equal(result.files[0].type, "application/octet-stream");
  }
  const odd = [0x0060, 0x0061, 0x3007, 0x3a42, 0x0c15, 0x3fde, 0x1013, 0x1009, 0x3001]
    .map((id) => [id, PT.double, 1e300]);
  for (const messageClass of ["IPM.Appointment", "IPM.Contact"]) {
    survives(winmail({ messageClass, props: odd, recipients: [odd], attachments: [{ props: odd }] }));
  }
});

// ---- random run ----

function random(seed) {
  let a = seed;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % below);
  };
}

const RTF = "{\\rtf1\\ansi\\ansicpg1253\\fromhtml1 \\deff0{\\fonttbl{\\f0\\fcharset161 Arial;}{\\f1\\fcharset2 Wingdings;}}"
  + "{\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 \\'ca\\u945?\\uc2\\u946??{\\f1 l}\\bin2 ab\\htmlrtf\\par}\\htmlrtf0 "
  + "{\\*\\htmltag72 </p>}{\\*\\htmltag84 <img src=\"cid:p@example.com\">}}";

function sample(rtfSource) {
  const inner = winmail({ subject: "inner", attachments: [{ title: "i.txt", data: ascii("i") }] });
  return winmail({
    codepage: 1253,
    messageClass: "IPM.Schedule.Meeting.Request",
    subject: "sample",
    props: [
      [0x1009, PT.binary, compressedRtf(ascii(rtfSource))], [0x3fde, PT.long, 1253],
      { id: 0x8001, guid: GUID.appointment, lid: 0x820d, type: PT.sysTime, value: 1760000000000 },
      { id: 0x8002, guid: GUID.common, name: "Keywords", type: PT.unicode, values: ["a", "b"] },
    ],
    recipients: [[[0x3001, PT.unicode, "A"], [0x39fe, PT.string8, "a@example.com"]]],
    attachments: [
      { title: "p.png", data: ascii("png"), props: [[0x3712, PT.string8, "p@example.com"]] },
      {
        props: [[0x3705, PT.long, 5], { id: 0x3701, type: PT.object, value: concat(IID_MESSAGE, inner) }],
      },
    ],
  });
}

function mutate(source, pick) {
  let bytes = source.slice();
  const times = 1 + pick(6);
  for (let i = 0; i < times; i += 1) {
    const at = pick(bytes.length || 1);
    switch (pick(7)) {
      case 0: bytes[at] = pick(256); break;
      case 1: bytes[at] ^= 1 << pick(8); break;
      case 2: bytes = bytes.slice(0, at); break;
      case 3: bytes.set(u32([0, 1, 0x7fffffff, 0xffffffff, 0x80000000, 4097][pick(6)]).subarray(0, bytes.length - at), at); break;
      case 4: bytes = concat(bytes.subarray(0, at), bytes.subarray(at + 1 + pick(40))); break;
      case 5: bytes = concat(bytes.subarray(0, at), bytes.subarray(pick(bytes.length || 1)).slice(0, pick(200)), bytes.subarray(at)); break;
      default: bytes.fill(pick(2) * 255, at, at + pick(60));
    }
  }
  return bytes;
}

test("10,000 mutated inputs neither throw nor hang", (t) => {
  const pick = random(20261224);
  const base = sample(RTF);
  assert.deepEqual(codes(survives(base)), []);
  const started = performance.now();
  let slowest = 0;
  let withHtml = 0;
  let notTnef = 0;
  for (let i = 0; i < 10000; i += 1) {
    let input;
    if (i % 4 === 0) {
      // Damage the RTF before it is packed, so that its reader sees it.
      input = sample(new TextDecoder("latin1").decode(mutate(ascii(RTF), pick)));
    } else if (i % 50 === 1) {
      input = concat(stream(), Uint8Array.from({ length: pick(600) }, () => pick(256)));
    } else {
      input = mutate(base, pick);
    }
    const before = performance.now();
    const result = survives(input);
    slowest = Math.max(slowest, performance.now() - before);
    if (result.html) withHtml += 1;
    if (!result.ok) notTnef += 1;
  }
  const total = performance.now() - started;
  t.diagnostic(`10000 inputs: ${Math.round(total)} ms, slowest ${Math.round(slowest)} ms, `
    + `${withHtml} with HTML, ${notTnef} refused`);
  assert.ok(slowest < 5000, `slowest ${slowest} ms`);
  assert.ok(withHtml > 1000);
});
