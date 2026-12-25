/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.reading.restore: what a winmail.dat holds, ready to show.
// Needs vendor/purify.min.js, engine/css-text.js, engine/sanitize.js,
// engine/output-rules.js, engine/paste/office-css.js and the other files of
// reading/ loaded first. Load order: codepage, html, tnef, rtf, pim, restore.
(function (CS) {
  "use strict";
  const reading = (CS.reading = CS.reading || {});

  const empty = () => ({
    ok: false, subject: "", messageClass: "", html: "", text: "", bodySource: "", files: [],
    pictures: [], meeting: null, contact: null, removed: [], warnings: [],
  });

  // U+0000 is no character of a text: it ends one, or fills the space behind it.
  const withoutNuls = (text) => text.replaceAll("\0", "");

  // The code page of a binary HTML body: PR_INTERNET_CPID decides, then what
  // the document says about itself, then the code page of the stream. The two
  // numbers for ASCII and Latin-1 are often wrong: the document goes before them.
  function htmlCodepage(bytes, message) {
    const { codepage, tnef } = reading;
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 65001;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 1200;
    const number = tnef.number(tnef.get(message.props, 0x3fde));
    const declared = number !== null && codepage.supported(number) ? number : null;
    if (declared !== null && declared !== 20127 && declared !== 28591) return declared;
    const head = String.fromCharCode(...bytes.subarray(0, 4096));
    const named = /<meta[^>]{0,200}?charset\s*=\s*["']?\s*([A-Za-z0-9_-]{2,40})/i.exec(head);
    const found = named ? codepage.fromName(named[1]) : null;
    // A meta element that can be read byte by byte is not in UTF-16.
    if (found === 1200 || found === 1201) return 65001;
    return found ?? (isUtf8(bytes) ? 65001 : declared ?? message.codepage);
  }

  // Whether the bytes hold signs beyond ASCII and all of them are well formed UTF-8: text of another
  // code page is not, but for a letter or two.
  function isUtf8(bytes) {
    if (!bytes.some((byte) => byte > 0x7f)) return false;
    try {
      new globalThis.TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return true;
    } catch {
      return false;
    }
  }

  function htmlBody(message) {
    const found = reading.tnef.get(message.props, 0x1013);
    if (typeof found === "string") return found;
    const bytes = reading.tnef.binary(found);
    if (!bytes || bytes.length === 0) return "";
    return withoutNuls(reading.codepage.decode(bytes, htmlCodepage(bytes, message)));
  }

  function plainBody(message) {
    const found = reading.tnef.get(message.props, 0x1000);
    const bytes = reading.tnef.binary(found);
    if (bytes) return withoutNuls(reading.codepage.decode(bytes, message.codepage));
    return reading.tnef.text(found) || message.body;
  }

  function rtfBody(message, warn, budget) {
    const packed = reading.tnef.binary(reading.tnef.get(message.props, 0x1009));
    if (!packed || packed.length === 0) return null;
    if (budget.rtf <= 0) {
      warn("limit", "the RTF body is not read: the bodies of this file are too large together");
      return null;
    }
    const unpacked = reading.rtf.decompress(packed, budget.rtf);
    if (!unpacked) {
      warn("rtf", "the compressed RTF body has an unknown form");
      return null;
    }
    budget.rtf -= unpacked.bytes.length;
    if (!unpacked.crcOk) warn("rtf-crc", "the checksum of the compressed RTF body is wrong");
    if (!unpacked.complete) warn("rtf", "the RTF body is incomplete");
    const result = reading.rtf.extract(unpacked.bytes);
    if (result.cut) warn("limit", "the RTF body is too long or too deeply nested");
    for (const number of result.unknown) warn("codepage", `code page ${number} in the RTF body is read as 1252`);
    // For a body that shows nothing: the runs that were left out.
    const nothing = result.content.trim() === "" && (result.kind === "html" || result.hidden > 0);
    const again = nothing ? reading.rtf.extract(unpacked.bytes, { all: true }) : null;
    if (again?.cut && !result.cut) warn("limit", "the RTF body is too long or too deeply nested");
    return { ...result, rest: again?.content.trim() ?? "" };
  }

  // ---- files ----

  // Files that can run code, or that open in a program that runs what is in them.
  const RISKY_EXTENSIONS = new Set(("accda accdb accde accdr accdt ade adp air app appcontent-ms appinstaller "
    + "application appref-ms appx appxbundle asp bas bat bgi cab cer chm class cmd cnt com command cpl crt csh "
    + "der desktop diagcab diagcfg diagpkg dll docm dotm dqy exe fxp gadget grp hlp hpj hta htc htm html img inf "
    + "ins iqy iso isp its jar jnlp js jse ksh library-ms lnk mad maf mag mam maq mar mas mat mau mav maw mcf "
    + "mda mdb mde mdt mdw mdz mht mhtml mjs msc msh msh1 msh2 mshxml msi msix msixbundle msp mst msu ocx odc "
    + "one onepkg onetoc onetoc2 ops oqy osd pcd pif pl plg potm ppa ppam ppkg ppsm pptm prf prg ps1 ps1xml ps2 "
    + "ps2xml psc1 psc2 psd1 psdm1 psm1 pst py pyc pyo pyw pyz pyzw rb rdp reg rqy scf scr sct search-ms "
    + "searchconnector-ms settingcontent-ms sh shb shs shtml slk svg svgz sys theme themepack udl url vb vbe "
    + "vbp vbs vhd vhdx vsmacros vsto vsw webpnp website wim wll ws wsb wsc wsf wsh xbap xhtml xht xla xlam "
    + "xll xlm xlsm xltm xml xnk xsl xslt").split(" "));
  const RISKY_TYPE = /html|xml(?!formats)|svg|script|x-ms-?dos|msdownload|x-msi|hta$|x-sh$|java|executable|shortcut/;

  const isRisky = (file) => RISKY_EXTENSIONS.has(/\.([^.]+)$/.exec(file.name)?.[1].toLowerCase())
    || RISKY_TYPE.test(file.type) || (file.bytes[0] === 0x4d && file.bytes[1] === 0x5a);

  // What the first bytes say a picture is; the sender's label can be anything.
  const PICTURES = [
    ["image/png", [0x89, 0x50, 0x4e, 0x47]], ["image/jpeg", [0xff, 0xd8, 0xff]],
    ["image/gif", [0x47, 0x49, 0x46, 0x38]], ["image/bmp", [0x42, 0x4d]],
    ["image/tiff", [0x49, 0x49, 0x2a, 0x00]], ["image/tiff", [0x4d, 0x4d, 0x00, 0x2a]],
    ["image/wmf", [0xd7, 0xcd, 0xc6, 0x9a]], ["image/x-icon", [0x00, 0x00, 0x01, 0x00]],
  ];

  function pictureType(bytes) {
    const has = (marks, from = 0) => marks.every((mark, i) => bytes[from + i] === mark);
    if (has([0x52, 0x49, 0x46, 0x46]) && has([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
    if (has([0x01, 0x00, 0x00, 0x00]) && has([0x20, 0x45, 0x4d, 0x46], 40)) return "image/emf";
    return PICTURES.find(([, marks]) => has(marks))?.[0] ?? "application/octet-stream";
  }

  // As text in UTC, or "" when there is none or it is out of range.
  function dateText(ms) {
    const date = new Date(ms ?? Number.NaN);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }

  // cid: addresses for pictures the HTML names by their Content-Location.
  function locationsOf(attachments) {
    const found = new Map();
    for (const a of attachments) {
      const key = reading.html.addressKey(a.location);
      if (key !== "" && !found.has(key)) found.set(key, `cid:${encodeURIComponent(a.cid || a.name)}`);
    }
    return found;
  }

  // The files, and which address in the HTML means which of them.
  function filesOf(attachments, addresses) {
    const { addressKey } = reading.html;
    const byId = new Map();
    const byName = new Map();
    attachments.forEach((a, index) => {
      const id = addressKey(a.cid);
      if (id !== "" && !byId.has(id)) byId.set(id, index);
      // A picture without a content id may be named by its file name.
      const name = a.name.toLowerCase();
      if (id === "" && a.type.startsWith("image/") && !byName.has(name)) byName.set(name, index);
    });
    const pictures = [];
    for (const address of addresses) {
      if (!/^\s*cid:/i.test(address)) continue;
      const key = addressKey(address);
      const file = byId.get(key) ?? byName.get(key);
      if (file !== undefined) pictures.push({ address, file });
    }
    const shown = new Set(pictures.map((p) => p.file));

    const used = new Set();
    const files = attachments.map((a, index) => {
      let name = a.name;
      for (let n = 2; used.has(name.toLowerCase()); n += 1) {
        const dot = a.name.lastIndexOf(".");
        name = dot > 0 ? `${a.name.slice(0, dot)} (${n})${a.name.slice(dot)}` : `${a.name} (${n})`;
      }
      used.add(name.toLowerCase());
      const inline = shown.has(index);
      return {
        name,
        type: inline ? pictureType(a.bytes) : a.type,
        // A copy, so that keeping a file does not keep the whole stream. A message
        // is a view: its own files are copied, and twice would be too much.
        bytes: a.embedded ? a.bytes : a.bytes.slice(),
        cid: a.cid || (inline ? a.name : ""),
        inline,
        embedded: a.embedded,
        risky: !a.embedded && isRisky(a),
        hidden: a.hidden,
        truncated: a.truncated,
        position: a.position,
        modified: dateText(a.modified),
        message: null,
      };
    });
    return { files, pictures };
  }

  // ---- one message ----

  // parsed: {attributes, attachments}. budget: what the bodies of the whole
  // stream may still use; this message takes its part out of it.
  function restoreMessage(parsed, window, budget, warnings) {
    const result = { ...empty(), ok: true, warnings };
    const warn = (code, detail) => {
      if (warnings.length < reading.tnef.limits.warnings) warnings.push({ code, detail });
    };
    const attempt = (what, work, otherwise) => {
      try {
        return work();
      } catch (error) {
        warn("exception", `${what}: ${error?.message ?? error}`);
        return otherwise;
      }
    };
    const { attributes: message, attachments } = parsed;
    const { html: tools } = reading;
    result.subject = message.subject;
    result.messageClass = reading.pim.classOf(message.messageClass);

    let plain = attempt("plain body", () => plainBody(message), "");
    const blank = plain;
    if (plain.trim() === "") plain = "";
    const rtf = attempt("RTF body", () => rtfBody(message, warn, budget), null);
    const rtfText = rtf?.kind === "text" ? rtf.content : "";
    let source = attempt("HTML body", () => htmlBody(message), "");
    let kind = "html";
    if (!source && rtf?.kind === "html") {
      source = rtf.content;
      kind = "rtf-html";
    }

    // Every limit is checked on the text, before a parser sees it.
    const sanitised = () => {
      const refuse = (reason) => {
        warn("limit", `the HTML body ${reason} and is shown as text`);
        // the display offers it as a file
        result.oversize = source;
        return null;
      };
      const reason = tools.check(source, budget.elements, budget.html);
      if (reason) return refuse(reason);
      budget.html -= source.length;
      const ready = tools.prepare(source, window, locationsOf(attachments), budget.elements);
      if (ready.reason) return refuse(ready.reason);
      budget.elements -= ready.elements;
      for (const note of ready.notes) warn("styles", note);
      const clean = CS.sanitize.clean(ready.html, { window });
      const addresses = tools.pictures(clean.html);
      if (addresses.some(tools.isRemote)) return refuse("names remote pictures in an unusual way");
      result.removed = [
        ...[...ready.removed].map(([name, count]) => ({ kind: "remote-picture", name, count })),
        ...clean.removed.slice(0, 200).map((r) => ({ ...r, name: r.name.slice(0, 100) })),
      ];
      return { html: clean.html, addresses };
    };
    let shown = null;
    if (source && !window) warn("no-window", "the HTML body cannot be sanitised here and is shown as text");
    else if (source) shown = attempt("sanitiser", sanitised, null);

    // The words of the HTML: of the sanitised one, else of the one that came.
    const wordsOf = (html) => {
      const taken = attempt("text of the HTML body", () => tools.toText(html), { text: "", cut: false });
      if (taken.cut) warn("limit", "the text of the HTML body is cut");
      return taken.text;
    };
    let words = shown ? wordsOf(shown.html) : "";
    if (source && words === "" && !(shown && /<(?:img|hr|table)\b/i.test(shown.html))) {
      words = wordsOf(source);
      if (shown && words) {
        warn("hidden", "nothing of the HTML body can be shown: its text was hidden or not allowed");
        shown = null;
      }
      if (!shown?.html.trim() && !words) warn("empty", "the HTML body holds no words; its source is the text");
    }

    result.html = shown?.html ?? "";
    result.text = plain || rtfText || words;
    if (result.html) result.bodySource = kind;
    else if (result.text) result.bodySource = plain ? "text" : rtfText ? "rtf-text" : "html-text";
    if (rtf?.hidden) result.removed.push({ kind: "hidden", name: "rtf", count: rtf.hidden });

    const { files, pictures } = attempt("files", () => filesOf(attachments, shown?.addresses ?? []),
      { files: [], pictures: [] });
    result.files = files;
    result.pictures = pictures;
    result.meeting = attempt("meeting", () => reading.pim.meeting(message, result.text), null);
    result.contact = attempt("contact", () => reading.pim.contact(message, result.text), null);
    // With a body, html and text are never both empty: what is left is given as it
    // came. A meeting and a contact do not take their words from it.
    if (!result.html.trim() && !result.text) {
      if (source) {
        if (source.length > tools.limits.text) warn("limit", "the text of the HTML body is cut");
        result.html = "";
        result.text = source.slice(0, tools.limits.text).toWellFormed();
        result.bodySource = "html-text";
      } else if (rtf?.rest) {
        warn("hidden", "the RTF body holds hidden text only");
        result.text = rtf.rest;
        result.bodySource = "rtf-text";
      } else if (blank) {
        result.text = blank;
        result.bodySource = "text";
      }
    }
    // A contact, an appointment or a message sent inside this one. The container
    // limits the depth, the budget limits the work.
    files.forEach((file, index) => {
      const inner = attachments[index].message;
      if (inner) file.message = attempt("message", () => restoreMessage(inner, window, budget, []), null);
    });
    return result;
  }

  // input: the bytes of winmail.dat. options.window is the window the sanitiser
  // works in; without one the body is returned as text.
  function restore(input, options) {
    const parsed = reading.tnef.parse(input);
    if (!parsed.ok) return { ...empty(), warnings: parsed.warnings };
    const { limits } = reading.html;
    const budget = { html: limits.html, elements: limits.elements, rtf: reading.rtf.limits.rtf };
    return restoreMessage(parsed, options?.window ?? globalThis.window, budget, [...parsed.warnings]);
  }

  reading.restore = restore;
  reading.isRisky = isRisky;
})((globalThis.CS = globalThis.CS || {}));
