/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A small writer of TNEF streams for the tests. All content is invented.

export const PT = {
  short: 0x02, long: 0x03, float: 0x04, double: 0x05, currency: 0x06, appTime: 0x07, error: 0x0a,
  boolean: 0x0b, object: 0x0d, int64: 0x14, string8: 0x1e, unicode: 0x1f, sysTime: 0x40,
  clsid: 0x48, binary: 0x102,
};

export const GUID = {
  appointment: "00062002-0000-0000-c000-000000000046",
  common: "00062008-0000-0000-c000-000000000046",
  address: "00062004-0000-0000-c000-000000000046",
  meeting: "6ed8da90-450b-101b-98da-00aa003f1305",
};

export const IID_MESSAGE = guidBytes("00020307-0000-0000-c000-000000000046");

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function u16(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value & 0xffff, true);
  return out;
}

export function u32(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

export const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
export const utf8 = (text) => new TextEncoder().encode(text);
export const utf16 = (text) => concat(...Array.from({ length: text.length }, (_, i) => u16(text.charCodeAt(i))));
const zero = (bytes) => concat(bytes, new Uint8Array(1));
const padded = (bytes) => concat(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4));

// The bytes of a text in a one-byte code page of the platform.
export function ansi(text, label = "windows-1252") {
  const all = new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  return Uint8Array.from(text, (c) => {
    const byte = all.indexOf(c);
    if (byte < 0) throw new Error(`${c} is not in ${label}`);
    return byte;
  });
}

function guidBytes(text) {
  const b = Uint8Array.from(text.replaceAll("-", "").match(/../g), (h) => parseInt(h, 16));
  return Uint8Array.from([b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.subarray(8)]);
}

export function fileTime(ms) {
  const value = (BigInt(ms) + 11644473600000n) * 10000n;
  return concat(u32(Number(value & 0xffffffffn)), u32(Number(value >> 32n)));
}

function int64(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, BigInt(value), true);
  return out;
}

function float(size, value) {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  if (size === 4) view.setFloat32(0, value, true);
  else view.setFloat64(0, value, true);
  return out;
}

// One value of a property, without its length and padding. A string8 value may
// be given as bytes, for code pages other than 1252.
function encode(type, value) {
  switch (type) {
    case PT.short: return u16(value);
    case PT.long:
    case PT.error: return u32(value);
    case PT.boolean: return u16(value ? 1 : 0);
    case PT.float: return float(4, value);
    case PT.double:
    case PT.appTime: return float(8, value);
    case PT.currency: return int64(Math.round(value * 10000));
    case PT.int64: return int64(value);
    case PT.sysTime: return fileTime(value);
    case PT.clsid: return guidBytes(value);
    case PT.string8: return zero(value instanceof Uint8Array ? value : ansi(value));
    case PT.unicode: return concat(utf16(value), new Uint8Array(2));
    default: return value;
  }
}

// prop: [id, type, value] or {id, type, value, values, guid, lid, name}.
function property(prop) {
  const p = Array.isArray(prop) ? { id: prop[0], type: prop[1], value: prop[2] } : prop;
  const multi = p.values !== undefined;
  const id = p.id ?? 0x8000;
  const parts = [u16(p.type | (multi ? 0x1000 : 0)), u16(id)];
  if (id >= 0x8000) {
    parts.push(guidBytes(p.guid));
    if (p.name !== undefined) {
      const name = concat(utf16(p.name), new Uint8Array(2));
      parts.push(u32(1), u32(name.length), padded(name));
    } else {
      parts.push(u32(0), u32(p.lid));
    }
  }
  const values = multi ? p.values : [p.value];
  const variable = [PT.object, PT.string8, PT.unicode, PT.binary].includes(p.type);
  if (variable || multi) parts.push(u32(values.length));
  for (const value of values) {
    const bytes = encode(p.type, value);
    if (variable) parts.push(u32(bytes.length));
    parts.push(padded(bytes));
  }
  return concat(...parts);
}

export const props = (list) => concat(u32(list.length), ...list.map(property));
export const recipientTable = (rows) => concat(u32(rows.length), ...rows.map(props));

const checksum = (data) => data.reduce((sum, b) => (sum + b) & 0xffff, 0);

export function attribute(level, id, data, { type = 6, sum, length } = {}) {
  return concat(Uint8Array.of(level), u16(id), u16(type), u32(length ?? data.length), data,
    u16(sum ?? checksum(data)));
}

export const stream = (...attributes) => concat(u32(0x223e9f78), u16(0x0101), ...attributes);

export function renderData(position = 0xffffffff, kind = 1) {
  return concat(u16(kind), u32(position), u16(0), u16(0), u32(0));
}

// {codepage, messageClass, subject, body, props, recipients, attachments}
// attachment: {title, data, props, position}
export function winmail(spec = {}) {
  const parts = [attribute(1, 0x9006, u32(0x00010000))];
  if (spec.codepage !== null) {
    parts.push(attribute(1, 0x9007, concat(u32(spec.codepage ?? 1252), u32(0))));
  }
  if (spec.messageClass) parts.push(attribute(1, 0x8008, zero(ascii(spec.messageClass)), { type: 7 }));
  if (spec.subject) parts.push(attribute(1, 0x8004, zero(ansi(spec.subject)), { type: 1 }));
  if (spec.body) parts.push(attribute(1, 0x800c, zero(ansi(spec.body)), { type: 2 }));
  if (spec.props) parts.push(attribute(1, 0x9003, props(spec.props)));
  if (spec.recipients) parts.push(attribute(1, 0x9004, recipientTable(spec.recipients)));
  for (const a of spec.attachments ?? []) {
    parts.push(attribute(2, 0x9002, renderData(a.position)));
    if (a.title) parts.push(attribute(2, 0x8010, zero(ansi(a.title)), { type: 1 }));
    if (a.data) parts.push(attribute(2, 0x800f, a.data));
    if (a.props) parts.push(attribute(2, 0x9005, props(a.props)));
  }
  return stream(...parts);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const rtfCrc = (data) => data.reduce((v, b) => (CRC_TABLE[(v ^ b) & 0xff] ^ (v >>> 8)) >>> 0, 0);

const header = (data, size, kind, crc) => concat(u32(data.length + 12), u32(size), ascii(kind), u32(crc), data);

// PR_RTF_COMPRESSED holding the text as it is.
export const storedRtf = (rtf) => header(rtf, rtf.length, "MELA", 0);

// PR_RTF_COMPRESSED in LZFu form, with literals only and the end marker.
export function compressedRtf(rtf) {
  const out = [];
  const write = (207 + rtf.length) % 4096;
  for (let at = 0; at <= rtf.length; at += 8) {
    const run = rtf.subarray(at, at + 8);
    if (run.length < 8) {
      // The end marker: a reference to the writing position.
      out.push(1 << run.length, ...run, write >> 4, (write & 0x0f) << 4);
    } else {
      out.push(0, ...run);
    }
  }
  const data = Uint8Array.from(out);
  return header(data, rtf.length, "LZFu", rtfCrc(data));
}
