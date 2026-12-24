/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* The decompression and the reading of encapsulated HTML are adapted from the
 * parser modules of "TNEF (winmail.dat) Viewer for Thunderbird" 0.5.1,
 * https://addons.thunderbird.net/addon/tnef-winmail-dat-viewer/ , under the MIT
 * licence:
 *
 * Copyright (c) 2026 djjo5923
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// CS.reading.rtf: PR_RTF_COMPRESSED after [MS-OXRTFCP], and the way back from
// RTF to the HTML or plain text inside it after [MS-OXRTFEX].
// Needs reading/codepage.js loaded first.
(function (CS) {
  "use strict";
  const reading = (CS.reading = CS.reading || {});

  const LIMITS = Object.freeze({
    rtf: 16 * 1024 * 1024, // bytes after decompression
    output: 8 * 1024 * 1024, // characters of HTML or text
    depth: 1000, // open groups
    fonts: 1024,
  });

  const LZFU = 0x75465a4c;
  const MELA = 0x414c454d;

  // What the dictionary holds before the first byte is decompressed.
  const PRELOAD = "{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss "
    + "\\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier"
    + "{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

  const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });

  // CRC-32 with a start value of zero and no final inversion.
  function crc(bytes) {
    let value = 0;
    for (let i = 0; i < bytes.length; i += 1) {
      value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
    }
    return value >>> 0;
  }

  const startsAsRtf = (b) => b.length >= 5 && b[0] === 0x7b && b[1] === 0x5c && b[2] === 0x72
    && b[3] === 0x74 && b[4] === 0x66;

  function lzfu(data, size) {
    const dictionary = new Uint8Array(4096);
    for (let i = 0; i < PRELOAD.length; i += 1) dictionary[i] = PRELOAD.charCodeAt(i);
    let write = PRELOAD.length;
    // Two bytes give at most 17: the size in the header is not trusted.
    const out = new Uint8Array(Math.min(size, data.length * 9));
    let length = 0;
    let at = 0;
    let ended = false;
    const put = (byte) => {
      out[length] = byte;
      length += 1;
      dictionary[write] = byte;
      write = (write + 1) % 4096;
    };
    while (at < data.length && !ended && length < out.length) {
      const flags = data[at];
      at += 1;
      for (let bit = 0; bit < 8 && at < data.length && length < out.length; bit += 1) {
        if ((flags & (1 << bit)) === 0) {
          put(data[at]);
          at += 1;
          continue;
        }
        if (at + 1 >= data.length) {
          at = data.length;
          break;
        }
        const pair = (data[at] << 8) | data[at + 1];
        at += 2;
        const offset = pair >>> 4;
        // A reference to the writing position marks the end.
        if (offset === write) {
          ended = true;
          break;
        }
        const run = (pair & 0x0f) + 2;
        for (let i = 0; i < run && length < out.length; i += 1) put(dictionary[(offset + i) % 4096]);
      }
    }
    return { bytes: out.subarray(0, length), complete: length === size };
  }

  // Returns {bytes, crcOk, complete}, or null when this is no compressed RTF.
  // limit: the bytes it may give, at most LIMITS.rtf.
  function decompress(input, limit = LIMITS.rtf) {
    const most = Math.min(limit, LIMITS.rtf);
    if (startsAsRtf(input)) {
      return { bytes: input.subarray(0, most), crcOk: true, complete: input.length <= most };
    }
    if (input.length < 16) return null;
    const view = new DataView(input.buffer, input.byteOffset, 16);
    const compressedSize = view.getUint32(0, true);
    const size = view.getUint32(4, true);
    const kind = view.getUint32(8, true);
    const end = compressedSize >= 12 ? Math.min(input.length, compressedSize + 4) : input.length;
    const data = input.subarray(16, end);
    if (kind === MELA) {
      const bytes = data.subarray(0, Math.min(size, most));
      return { bytes, crcOk: true, complete: bytes.length === size };
    }
    if (kind !== LZFU) return null;
    const result = lzfu(data, Math.min(size, most));
    return {
      bytes: result.bytes,
      crcOk: crc(data) === view.getUint32(12, true),
      complete: result.complete && size <= most,
    };
  }

  // \fcharsetN to a Windows code page.
  const CHARSETS = new Map([
    [0, 1252], [77, 10000], [128, 932], [129, 949], [134, 936], [136, 950], [161, 1253],
    [162, 1254], [163, 1258], [177, 1255], [178, 1256], [186, 1257], [204, 1251], [222, 874],
    [238, 1250],
  ]);

  // Bullets that Outlook writes in symbol fonts.
  const WINGDINGS = new Map([
    [0x6c, "\u25cf"], [0x6e, "\u25a0"], [0x71, "\u2751"], [0x76, "\u2756"], [0xa7, "\u25aa"],
    [0xd8, "\u27a2"], [0xfc, "\u2713"],
  ]);
  const SYMBOL = new Map([[0xb7, "\u2022"]]);

  // Destinations without \* that never hold text of the message.
  const SKIPPED = new Set([
    "colortbl", "comment", "datastore", "fldinst", "footer", "footerf", "footerl", "footerr", "header",
    "headerf", "headerl", "headerr", "info", "latentstyles", "listoverridetable", "listtable",
    "nonshppict", "objclass", "objdata", "objname", "pict", "revtbl", "rsidtbl", "stylesheet", "themedata",
  ]);

  const WORDS = new Map([
    ["lquote", "\u2018"], ["rquote", "\u2019"], ["ldblquote", "\u201c"], ["rdblquote", "\u201d"],
    ["bullet", "\u2022"], ["endash", "\u2013"], ["emdash", "\u2014"], ["emspace", "\u2003"],
    ["enspace", "\u2002"], ["qmspace", "\u2005"],
  ]);

  const isLetter = (b) => (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a);
  const isDigit = (b) => b >= 0x30 && b <= 0x39;
  const escapeHtml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  function hexValue(b) {
    if (isDigit(b)) return b - 0x30;
    const lower = b | 0x20;
    return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1;
  }

  // One pass over the groups. Returns {kind: "html" | "text", content, cut,
  // hidden: characters left out as hidden text, unknown: code pages}.
  // options.all: every run as plain text, the hidden ones too.
  function extract(bytes, { all = false } = {}) {
    let html = false; // \fromhtml stands before the first text
    const fonts = new Map();
    const stack = [];
    const out = [];
    let parts = [];
    let outLength = 0;
    let pending = new Uint8Array(256); // bytes of a code page with longer characters
    let pendingLength = 0;
    let hidden = 0;
    const unknown = new Set();
    let pendingCodepage = 1252;
    let pendingRaw = false;
    let ansi = 1252;
    let defaultFont = null;
    let entry = null; // the font of the font table being read
    let star = false;
    let skipChars = 0; // what is left of the replacement after \u
    let tooDeep = 0;
    let state = { skip: false, tag: false, hidden: false, unseen: false, fontTable: false, uc: 1, font: null };

    const silent = () => state.skip || state.fontTable || (state.hidden && !state.tag);
    const font = () => fonts.get(state.font ?? defaultFont);

    // Many small pieces are joined on the way, to keep the memory small.
    const add = (piece) => {
      outLength += piece.length;
      if (parts.push(piece) < 8192) return;
      out.push(parts.join(""));
      parts = [];
    };

    const flush = () => {
      if (pendingLength === 0) return;
      const decoded = reading.codepage.decode(pending.subarray(0, pendingLength), pendingCodepage);
      add(html && !pendingRaw ? escapeHtml(decoded) : decoded);
      pendingLength = 0;
    };

    // Text with \v is not shown by the program that wrote it. In HTML the
    // markup says what is hidden.
    const unseen = (length) => {
      if (html || !state.unseen) return false;
      hidden += length;
      return true;
    };

    // Markup (raw) goes in as it is, text is escaped in HTML.
    const text = (value, raw = state.tag) => {
      if (silent() || unseen(value.length)) return;
      flush();
      add(html && !raw ? escapeHtml(value) : value);
    };

    let tableCodepage = null;
    let table = null;
    const tableOf = (codepage) => {
      if (!reading.codepage.supported(codepage) && unknown.size < 5) unknown.add(codepage);
      tableCodepage = codepage;
      table = reading.codepage.characters(codepage);
      return table;
    };

    const byte = (b) => {
      if (skipChars > 0) {
        skipChars -= 1;
        return;
      }
      if (state.skip) return;
      if (state.fontTable) {
        if (!entry) return;
        if (b === 0x3b) entry = null;
        else if (entry.name.length < 64) entry.name += String.fromCharCode(b);
        return;
      }
      if (silent() || unseen(1)) return;
      const current = state.tag ? undefined : font();
      // In HTML the symbol font is named in the markup, so the bytes stay.
      if (current?.symbol && !html && b >= 0x20) {
        const signs = /^wingdings/i.test(current.name) ? WINGDINGS : SYMBOL;
        text(signs.get(b) ?? String.fromCharCode(b));
        return;
      }
      const codepage = current?.codepage ?? ansi;
      const known = codepage === tableCodepage ? table : tableOf(codepage);
      if (known) {
        if (pendingLength > 0) flush();
        const value = known[b];
        add(html && !state.tag ? escapeHtml(value) : value);
        return;
      }
      if (codepage !== pendingCodepage || state.tag !== pendingRaw) flush();
      pendingCodepage = codepage;
      pendingRaw = state.tag;
      if (pendingLength === pending.length) {
        const larger = new Uint8Array(2 * pending.length);
        larger.set(pending);
        pending = larger;
      }
      pending[pendingLength] = b;
      pendingLength += 1;
    };

    const newline = () => text(html ? "\r\n" : "\n", true);

    const word = (name, parameter) => {
      if (star) {
        star = false;
        if (html && name === "htmltag") {
          state.tag = true;
          state.hidden = false;
        } else {
          state.skip = true;
        }
        return;
      }
      if (skipChars > 0) {
        skipChars -= 1;
        return;
      }
      switch (name) {
        case "ansicpg":
          if (parameter > 0) ansi = parameter;
          break;
        case "mac": ansi = 10000; break;
        case "pc": ansi = 437; break;
        case "pca": ansi = 850; break;
        case "deff": defaultFont = parameter; break;
        case "fonttbl": state.fontTable = true; break;
        case "f":
          if (state.fontTable) {
            entry = { name: "", codepage: null, symbol: false };
            if (fonts.size < LIMITS.fonts) fonts.set(parameter, entry);
          } else {
            state.font = parameter;
          }
          break;
        case "fcharset":
          if (state.fontTable && entry) {
            entry.symbol = parameter === 2;
            entry.codepage = CHARSETS.get(parameter) ?? null;
          }
          break;
        case "cpg":
          if (state.fontTable && entry && parameter > 0) entry.codepage = parameter;
          break;
        case "htmlrtf": state.hidden = !all && parameter !== 0; break;
        case "fromhtml":
          if (!all && parameter !== 0 && !state.skip && !state.fontTable && outLength + pendingLength === 0) {
            html = true;
          }
          break;
        case "v": state.unseen = !all && parameter !== 0; break;
        case "plain": state.unseen = false; break;
        case "uc": state.uc = Math.min(Math.max(parameter ?? 1, 0), 32); break;
        case "u":
          if (parameter !== null && parameter >= -32768 && parameter <= 0x10ffff) {
            text(String.fromCodePoint(parameter < 0 ? parameter + 65536 : parameter));
            skipChars = state.uc;
          }
          break;
        case "par":
        case "line":
        case "sect":
        case "page": newline(); break;
        case "row":
        case "nestrow":
          if (!html) newline();
          break;
        case "cell":
        case "nestcell":
          if (!html) text("\t");
          break;
        case "tab": text("\t", true); break;
        default:
          if (WORDS.has(name)) text(WORDS.get(name));
          else if (SKIPPED.has(name)) state.skip = true;
      }
    };

    let at = 0;
    let cut = false;
    const length = bytes.length;
    while (at < length) {
      if (outLength + pendingLength > LIMITS.output) {
        cut = true;
        break;
      }
      const b = bytes[at];
      if (b === 0x7b) {
        star = false;
        skipChars = 0;
        if (stack.length >= LIMITS.depth) {
          tooDeep += 1;
          cut = true;
        } else {
          stack.push({ ...state });
        }
        at += 1;
      } else if (b === 0x7d) {
        star = false;
        skipChars = 0;
        if (tooDeep > 0) tooDeep -= 1;
        else if (stack.length > 0) state = stack.pop();
        if (!state.fontTable) entry = null;
        at += 1;
      } else if (b === 0x0d || b === 0x0a) {
        at += 1;
      } else if (b !== 0x5c) {
        byte(b);
        at += 1;
      } else if (isLetter(bytes[at + 1])) {
        let end = at + 1;
        while (end < length && end - at <= 32 && isLetter(bytes[end])) end += 1;
        const name = String.fromCharCode(...bytes.subarray(at + 1, end));
        let sign = 1;
        if (bytes[end] === 0x2d) {
          sign = -1;
          end += 1;
        }
        let parameter = null;
        while (end < length && isDigit(bytes[end])) {
          parameter = Math.min((parameter ?? 0) * 10 + bytes[end] - 0x30, 0x7fffffff);
          end += 1;
        }
        if (parameter !== null) parameter *= sign;
        if (bytes[end] === 0x20) end += 1;
        at = end;
        if (name === "bin") at += Math.max(0, parameter ?? 0);
        else word(name, parameter);
      } else {
        const symbol = bytes[at + 1];
        at += 2;
        if (symbol === 0x2a) {
          star = true;
          continue;
        }
        if (star) {
          star = false;
          state.skip = true;
        }
        if (symbol === 0x27) {
          const high = hexValue(bytes[at]);
          const low = hexValue(bytes[at + 1]);
          if (high >= 0 && low >= 0) {
            at += 2;
            byte(high * 16 + low);
          }
        } else if (skipChars > 0) {
          skipChars -= 1;
        } else if (symbol === 0x5c || symbol === 0x7b || symbol === 0x7d) {
          text(String.fromCharCode(symbol));
        } else if (symbol === 0x7e) {
          if (html && !state.tag) text("&nbsp;", true);
          else text("\u00a0");
        } else if (symbol === 0x5f) {
          text("\u2011");
        } else if (symbol === 0x0d || symbol === 0x0a) {
          newline();
        }
      }
    }
    flush();
    out.push(parts.join(""));
    // Half of a character that \u wrote in two parts becomes U+FFFD.
    let content = out.join("").replaceAll("\0", "").toWellFormed();
    if (!html) content = content.trimEnd();
    return { kind: html ? "html" : "text", content, cut, hidden, unknown: [...unknown] };
  }

  reading.rtf = { crc, decompress, extract, limits: LIMITS, preloadLength: PRELOAD.length };
})((globalThis.CS = globalThis.CS || {}));
