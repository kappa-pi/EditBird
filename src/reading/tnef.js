/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.reading.tnef: the TNEF container of winmail.dat, after [MS-OXTNEF].
// Needs reading/codepage.js loaded first. Nothing here throws on bad input:
// parse() keeps what it could read and says in warnings what it could not.
(function (CS) {
  "use strict";
  const reading = (CS.reading = CS.reading || {});

  const SIGNATURE = 0x223e9f78;

  const LIMITS = Object.freeze({
    bytes: 64 * 1024 * 1024, // size of the whole stream
    attributes: 20000,
    attachments: 512, // over all nested messages together
    properties: 4096, // per property list
    values: 4096, // per property
    allProperties: 65536, // over the whole stream
    allValues: 1048576, // over the whole stream
    recipients: 2048,
    depth: 4, // messages inside messages
    warnings: 100,
  });

  // Attribute numbers, without the type in the upper half.
  const ATT = Object.freeze({
    from: 0x8000, subject: 0x8004, messageClass: 0x8008, body: 0x800c,
    attachData: 0x800f, attachTitle: 0x8010, dateStart: 0x0006, dateEnd: 0x0007,
    attachRendData: 0x9002, mapiProps: 0x9003, recipTable: 0x9004, attachment: 0x9005,
    oemCodepage: 0x9007,
  });

  const PT = Object.freeze({
    short: 0x02, long: 0x03, float: 0x04, double: 0x05, currency: 0x06, appTime: 0x07,
    error: 0x0a, boolean: 0x0b, object: 0x0d, int64: 0x14, string8: 0x1e, unicode: 0x1f,
    sysTime: 0x40, clsid: 0x48, binary: 0x102,
  });

  const FIXED_SIZE = new Map([
    [0x00, 0], [0x01, 0], [PT.short, 2], [PT.long, 4], [PT.float, 4], [PT.double, 8],
    [PT.currency, 8], [PT.appTime, 8], [PT.error, 4], [PT.boolean, 2], [PT.int64, 8],
    [PT.sysTime, 8], [PT.clsid, 16],
  ]);
  const VARIABLE = new Set([PT.object, PT.string8, PT.unicode, PT.binary]);

  const TYPES_BY_EXTENSION = Object.freeze({
    bmp: "image/bmp", gif: "image/gif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    tif: "image/tiff", tiff: "image/tiff", webp: "image/webp", pdf: "application/pdf",
    txt: "text/plain", csv: "text/csv", htm: "text/html", html: "text/html", rtf: "application/rtf",
    ics: "text/calendar", vcf: "text/vcard", eml: "message/rfc822", zip: "application/zip",
    doc: "application/msword", xls: "application/vnd.ms-excel",
    ppt: "application/vnd.ms-powerpoint", msg: "application/vnd.ms-outlook",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    dwg: "image/vnd.dwg", dxf: "image/vnd.dxf",
  });

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    // An ArrayBuffer of another window is not instanceof this one.
    if (Object.prototype.toString.call(input) === "[object ArrayBuffer]") return new Uint8Array(input);
    return null;
  }

  // Reads little-endian numbers and throws past the end.
  function cursor(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const need = (n) => {
      if (n > bytes.length - at) throw new RangeError("data ends too early");
      const start = at;
      at += n;
      return start;
    };
    return {
      left: () => bytes.length - at,
      u8: () => bytes[need(1)],
      u16: () => view.getUint16(need(2), true),
      u32: () => view.getUint32(need(4), true),
      take(n) {
        const start = need(n);
        return bytes.subarray(start, start + n);
      },
      // Values are padded to four bytes; the last padding may be missing.
      pad(n) {
        at = Math.min(bytes.length, at + ((4 - (n % 4)) % 4));
      },
    };
  }

  const hex = (n, width = 2) => n.toString(16).padStart(width, "0");

  function guidText(b) {
    const h = (from, to) => Array.from(b.subarray(from, to), (x) => hex(x)).join("");
    const r = (from, to) => Array.from(b.subarray(from, to), (x) => hex(x)).reverse().join("");
    return `${r(0, 4)}-${r(4, 6)}-${r(6, 8)}-${h(8, 10)}-${h(10, 16)}`;
  }

  function cut(text) {
    const end = text.indexOf("\0");
    return end < 0 ? text : text.slice(0, end);
  }

  const string8 = (bytes, codepage) => cut(reading.codepage.decode(bytes, codepage));
  const unicode = (bytes) => cut(reading.codepage.decode(bytes, 1200));

  // FILETIME (100 ns since 1601) to milliseconds since 1970, or null.
  function fileTime(low, high) {
    const ms = Math.round((high * 4294967296 + low) / 10000) - 11644473600000;
    return low === 0 && high === 0 ? null : ms < 253402300800000 ? ms : null;
  }

  function readValue(type, raw, codepage) {
    if (type === PT.string8) return string8(raw, codepage);
    if (type === PT.unicode) return unicode(raw);
    if (type === PT.binary || type === PT.object) return raw;
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    switch (type) {
      case PT.short: return view.getInt16(0, true);
      case PT.long: return view.getInt32(0, true);
      case PT.error: return view.getUint32(0, true);
      case PT.float: return view.getFloat32(0, true);
      case PT.double:
      case PT.appTime: return view.getFloat64(0, true);
      case PT.currency: return Number(view.getBigInt64(0, true)) / 10000;
      case PT.int64: return Number(view.getBigInt64(0, true));
      case PT.boolean: return view.getUint16(0, true) !== 0;
      case PT.sysTime: return fileTime(view.getUint32(0, true), view.getUint32(4, true));
      case PT.clsid: return guidText(raw);
      default: return null;
    }
  }

  // One property list. A fault ends the list; what came before it stays.
  function readProperties(source, context, where) {
    const { warn } = context;
    const list = [];
    try {
      const count = source.u32();
      if (count > LIMITS.properties) warn("limit", `${where}: ${count} properties`);
      for (let i = 0; i < Math.min(count, LIMITS.properties); i += 1) {
        if (context.properties >= LIMITS.allProperties || context.values >= LIMITS.allValues) {
          if (!context.full) warn("limit", `${where}: too many properties in the stream`);
          context.full = true;
          break;
        }
        context.properties += 1;
        const rawType = source.u16();
        const prop = {
          id: source.u16(), type: rawType & 0x0fff, multi: (rawType & 0x1000) !== 0,
          guid: null, lid: null, name: null, raw: [], value: null, values: [],
        };
        if (prop.id >= 0x8000) {
          prop.guid = guidText(source.take(16));
          const kind = source.u32();
          if (kind === 0) {
            prop.lid = source.u32();
          } else if (kind === 1) {
            const length = source.u32();
            prop.name = unicode(source.take(length));
            source.pad(length);
          } else {
            throw new RangeError(`named property of kind ${kind}`);
          }
        }
        const variable = VARIABLE.has(prop.type);
        const size = FIXED_SIZE.get(prop.type);
        if (!variable && size === undefined) {
          throw new RangeError(`property type 0x${hex(prop.type, 4)}`);
        }
        const declared = variable || prop.multi ? source.u32() : 1;
        if (declared > LIMITS.values) throw new RangeError(`${declared} values in one property`);
        // A type without bytes has nothing to read, however many values it claims.
        const values = size === 0 ? 0 : declared;
        context.values += values;
        for (let v = 0; v < values; v += 1) {
          const length = variable ? source.u32() : size;
          prop.raw.push(source.take(length));
          source.pad(length);
        }
        list.push(prop);
      }
    } catch (error) {
      warn("properties", `${where}: ${error.message}`);
    }
    return list;
  }

  function decodeProperties(list, codepage) {
    for (const prop of list) {
      prop.values = prop.raw.map((raw) => readValue(prop.type, raw, codepage));
      prop.value = prop.values.length > 0 ? prop.values[0] : null;
    }
    return list;
  }

  // The first value of a property, by its number (below 0x8000).
  function get(list, id) {
    const found = list.find((p) => p.id === id && p.guid === null);
    return found ? found.value : null;
  }

  // A point in time, only from a property that holds one.
  function time(list, id, guid = null) {
    const found = list.find((p) => p.type === PT.sysTime && p.guid === guid
      && (guid === null ? p.id : p.lid) === id);
    return typeof found?.value === "number" ? found.value : null;
  }

  // The first value of a named property, by property set and number.
  function named(list, guid, lid) {
    const found = list.find((p) => p.lid === lid && p.guid === guid);
    return found ? found.value : null;
  }

  const text = (value) => (typeof value === "string" ? value : "");
  const number = (value) => (typeof value === "number" ? value : null);
  const binary = (value) => (value instanceof Uint8Array ? value : null);

  // A name that is safe to offer for saving.
  function safeName(name) {
    let out = text(name)
      // Control characters and the marks that turn the reading direction.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim();
    if (out.length > 200) {
      const dot = out.lastIndexOf(".");
      const extension = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : "";
      // Not in the middle of a character of two parts.
      out = out.slice(0, 200 - extension.length).replace(/[\ud800-\udbff]$/, "") + extension;
    }
    let end = out.length;
    while (end > 0 && (out[end - 1] === "." || out[end - 1] === " ")) end -= 1;
    out = out.slice(0, end).replace(/^\.+/, "");
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(out) ? `_${out}` : out;
  }

  function mimeType(tag, name) {
    const given = text(tag).trim().toLowerCase();
    if (/^[a-z0-9!#$&^_.+-]{1,64}\/[a-z0-9!#$&^_.+-]{1,128}$/.test(given)) return given;
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
    return Object.hasOwn(TYPES_BY_EXTENSION, extension) ? TYPES_BY_EXTENSION[extension]
      : "application/octet-stream";
  }

  function isStream(bytes) {
    return bytes.length >= 4
      && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) === SIGNATURE;
  }

  // The date attributes hold local time without a zone.
  function localDate(data) {
    if (data.length < 12) return null;
    const c = cursor(data);
    const [y, mo, d, h, mi, s] = [c.u16(), c.u16(), c.u16(), c.u16(), c.u16(), c.u16()];
    if (y < 1601 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) {
      return null;
    }
    const two = (n) => String(n).padStart(2, "0");
    return `${y}-${two(mo)}-${two(d)}T${two(h)}:${two(mi)}:${two(s)}`;
  }

  // attFrom: a header of four words, the display name and "SMTP:address".
  function readFrom(data, codepage) {
    try {
      const c = cursor(data);
      c.u16();
      c.u16();
      const nameLength = c.u16();
      const addressLength = c.u16();
      const name = string8(c.take(nameLength), codepage);
      const address = string8(c.take(addressLength), codepage).replace(/^smtp:/i, "");
      return { name, address };
    } catch {
      return null;
    }
  }

  // The records of one stream: level, number, data. Stops where the stream does.
  function readRecords(bytes, warn) {
    const records = [];
    const source = cursor(bytes);
    try {
      source.u32();
      source.u16();
    } catch {
      warn("truncated", "no key after the signature");
      return records;
    }
    while (source.left() > 0) {
      if (records.length >= LIMITS.attributes) {
        warn("limit", `more than ${LIMITS.attributes} attributes`);
        break;
      }
      if (source.left() < 9) {
        warn("truncated", `${source.left()} bytes after the last attribute`);
        break;
      }
      const level = source.u8();
      const id = source.u16();
      const type = source.u16();
      const length = source.u32();
      if (level !== 1 && level !== 2) {
        warn("stream", `unknown level ${level}; the rest is not read`);
        break;
      }
      const whole = length <= source.left();
      const data = source.take(whole ? length : source.left());
      let checksum = false;
      if (whole && source.left() >= 2) {
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum = (sum + data[i]) & 0xffff;
        checksum = source.u16() === sum;
        if (!checksum) warn("checksum", `attribute 0x${hex(id, 4)}`);
      } else {
        warn("truncated", `attribute 0x${hex(id, 4)} is cut off`);
      }
      records.push({ level, id, type, length, data, checksum, truncated: !whole });
      if (!whole) break;
    }
    return records;
  }

  // PR_INTERNET_CPID and PR_MESSAGE_CODEPAGE are numbers, so they can be read
  // before the strings of the list are.
  function codepageOf(props) {
    for (const id of [0x3ffd, 0x3fde]) {
      const prop = props.find((p) => p.id === id && p.type === PT.long && p.raw.length > 0);
      if (prop) return readValue(PT.long, prop.raw[0], 1252);
    }
    return null;
  }

  function finishAttachment(item, index, codepage, context, depth) {
    const { warn } = context;
    const props = decodeProperties(item.props, codepage);
    const object = props.find((p) => p.id === 0x3701 && p.guid === null);
    let bytes = binary(object?.value) ?? new Uint8Array(0);
    let embedded = false;
    let message = null;
    // A PT_OBJECT value starts with the number of its interface.
    if (object?.type === PT.object && bytes.length >= 16) {
      bytes = bytes.subarray(16);
      if (isStream(bytes)) {
        embedded = true;
        if (depth < LIMITS.depth) message = parseStream(bytes, context, depth + 1);
        else warn("depth", `a message more than ${LIMITS.depth} levels deep is not read`);
      }
    }
    if (bytes.length === 0 && item.data) bytes = item.data;

    const display = text(get(props, 0x3001));
    let name = safeName(get(props, 0x3707)) || safeName(get(props, 0x3704))
      || safeName(item.title) || safeName(display);
    if (embedded) {
      name = `${safeName(display) || safeName(message?.attributes.subject) || name || "message"}.tnef`;
    }
    name = name || `attachment-${index + 1}`;
    const rendering = number(get(props, 0x370b)) ?? item.position;
    return {
      name,
      type: embedded ? "application/ms-tnef" : mimeType(get(props, 0x370e), name),
      cid: text(get(props, 0x3712)).trim().replace(/^<(.*)>$/s, "$1"),
      location: text(get(props, 0x3713)).trim(),
      modified: time(props, 0x3008),
      position: rendering === null || rendering === -1 || rendering === 0xffffffff ? null : rendering,
      method: number(get(props, 0x3705)),
      hidden: get(props, 0x7ffe) === true,
      truncated: item.truncated,
      bytes,
      embedded,
      message,
      props,
    };
  }

  function parseStream(bytes, context, depth) {
    const { warn } = context;
    const records = readRecords(bytes, warn);
    const messageProps = [];
    const recipients = [];
    const items = [];
    const found = new Map();
    let item = null;
    let oem = null;

    const startItem = () => {
      if (context.attachments >= LIMITS.attachments) {
        if (!context.manyFiles) warn("limit", `more than ${LIMITS.attachments} attachments`);
        context.manyFiles = true;
        return null;
      }
      context.attachments += 1;
      const next = {
        props: [], data: null, title: "", position: null, truncated: false, seen: new Set(),
      };
      items.push(next);
      return next;
    };

    for (const record of records) {
      const { level, id, data } = record;
      if (level === 1) {
        if (id === ATT.oemCodepage && data.length >= 4) {
          oem = cursor(data).u32() || null;
        } else if (id === ATT.mapiProps) {
          for (const p of readProperties(cursor(data), context, "message")) messageProps.push(p);
        } else if (id === ATT.recipTable) {
          const source = cursor(data);
          try {
            const rows = source.u32();
            if (rows > LIMITS.recipients) warn("limit", `${rows} recipients`);
            for (let i = 0; i < Math.min(rows, LIMITS.recipients) && source.left() >= 4; i += 1) {
              recipients.push(readProperties(source, context, "recipient"));
            }
          } catch (error) {
            warn("properties", `recipients: ${error.message}`);
          }
        } else {
          found.set(id, data);
        }
        continue;
      }
      // attAttachRendData opens an attachment.
      if (id === ATT.attachRendData) {
        item = startItem();
        if (item && data.length >= 6) {
          const c = cursor(data);
          c.u16();
          item.position = c.u32();
        }
        continue;
      }
      // Without attAttachRendData the next attachment shows by a second title,
      // second data or a second property list.
      if (item?.seen.has(id) && [ATT.attachData, ATT.attachTitle, ATT.attachment].includes(id)) {
        if (!context.noStart) warn("attachments", "an attachment does not say where it starts");
        context.noStart = true;
        item = startItem();
      }
      item = item ?? startItem();
      if (!item) continue;
      item.seen.add(id);
      if (record.truncated) item.truncated = true;
      if (id === ATT.attachData) item.data = data;
      else if (id === ATT.attachTitle) item.titleBytes = data;
      else if (id === ATT.attachment) {
        for (const p of readProperties(cursor(data), context, "attachment")) item.props.push(p);
      }
    }

    const codepage = oem ?? codepageOf(messageProps) ?? 1252;
    if (!reading.codepage.supported(codepage)) {
      warn("codepage", `code page ${codepage} is read as 1252`);
    }
    decodeProperties(messageProps, codepage);
    for (const row of recipients) decodeProperties(row, codepage);
    const string = (id) => (found.has(id) ? string8(found.get(id), codepage) : "");

    const attributes = {
      codepage,
      oemCodepage: oem,
      messageClass: text(get(messageProps, 0x001a)) || string(ATT.messageClass),
      subject: text(get(messageProps, 0x0037)) || string(ATT.subject),
      body: string(ATT.body),
      from: found.has(ATT.from) ? readFrom(found.get(ATT.from), codepage) : null,
      dateStart: found.has(ATT.dateStart) ? localDate(found.get(ATT.dateStart)) : null,
      dateEnd: found.has(ATT.dateEnd) ? localDate(found.get(ATT.dateEnd)) : null,
      props: messageProps,
      recipients,
      list: records.map((r) => ({
        level: r.level, id: r.id, type: r.type, length: r.length, checksum: r.checksum,
      })),
    };

    const attachments = items.map((next, index) => {
      if (next.titleBytes) next.title = string8(next.titleBytes, codepage);
      return finishAttachment(next, index, codepage, context, depth);
    });
    return { ok: true, attributes, attachments };
  }

  const nothing = () => ({
    codepage: 1252, oemCodepage: null, messageClass: "", subject: "", body: "", from: null,
    dateStart: null, dateEnd: null, props: [], recipients: [], list: [],
  });

  function parse(input) {
    const warnings = [];
    const warn = (code, detail) => {
      if (warnings.length < LIMITS.warnings) warnings.push({ code, detail });
    };
    const failed = () => ({ ok: false, attributes: nothing(), attachments: [], warnings });
    try {
      const bytes = toBytes(input);
      if (!bytes) {
        warn("input", "not a byte array");
        return failed();
      }
      if (bytes.length > LIMITS.bytes) {
        warn("limit", `the stream has ${bytes.length} bytes, more than ${LIMITS.bytes}`);
        return failed();
      }
      if (!isStream(bytes)) {
        warn("signature", "not a TNEF stream");
        return failed();
      }
      const context = {
        warn, attachments: 0, properties: 0, values: 0, full: false, manyFiles: false, noStart: false,
      };
      return { ...parseStream(bytes, context, 0), warnings };
    } catch (error) {
      warn("exception", String(error?.message ?? error));
      return failed();
    }
  }

  reading.tnef = { parse, get, named, time, text, number, binary, safeName, limits: LIMITS };
})((globalThis.CS = globalThis.CS || {}));
