/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.replyHeader: the header block above the original in a reply or forward (rule line, From,
// Sent, To, Cc, Subject), and where Thunderbird's own line or table is. See docs/reply-header.md.
// Needs engine/output-rules.js (and css-text.js) loaded first; replace() also engine/sanitize.js
// (and vendor/purify.min.js).
(function (CS) {
  "use strict";

  // One entry per language: a label or a form is corrected here and nowhere else.
  const LANGUAGES = {
    en: { locale: "en-US", from: "From:", sent: "Sent:", to: "To:", cc: "Cc:", subject: "Subject:" },
    el: { locale: "el-GR", from: "Από:", sent: "Αποστολή:", to: "Προς:", cc: "Κοιν.:", subject: "Θέμα:" },
    de: { locale: "de-DE", hour: "2-digit", from: "Von:", sent: "Gesendet:", to: "An:", cc: "Cc:", subject: "Betreff:" },
    fr: { locale: "fr-FR", hour: "2-digit", from: "De :", sent: "Envoyé :", to: "À :", cc: "Cc :", subject: "Objet :" },
    it: { locale: "it-IT", hour: "2-digit", from: "Da:", sent: "Inviato:", to: "A:", cc: "Cc:", subject: "Oggetto:" },
    es: { locale: "es-ES", from: "De:", sent: "Enviado:", to: "Para:", cc: "CC:", subject: "Asunto:" },
  };
  // What mail programs write before the subject of an answer or a forward, in capitals. "RE" and
  // "FW" tell nothing about the language.
  // Greek ones need no entry: Greek letters in the subject decide by themselves.
  const PREFIXES = { AW: "de", WG: "de", TR: "fr", RV: "es" };
  // One letter can also be a word or a list mark, so the language headers are asked first.
  const WEAK_PREFIXES = { R: "it", I: "it" };
  const RULE_TEXT = "________________________________";
  // Far above what a real message has. Beyond them the line is cut and a warning says so.
  const SUBJECT_MAX = 10000; // characters
  const LINE_MAX = 100000; // characters of one line of people
  const PEOPLE_MAX = 5000; // entries of one line of people
  const DATE_MAX = 200; // characters of a date given as text
  const NAME_MAX = 100; // characters of a locale or time zone name; Intl takes long to read more

  // Text out of any value. An object has none.
  const text = (value) => (typeof value === "string" ? value
    : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
  // The controls that turn the writing direction of what follows, so that a line reads reversed.
  const TURNING = /[\u202a-\u202e\u2066-\u2069]/g;
  // One line of plain text out of any value: no control characters, no line breaks.
  const plain = (value) => text(value).replace(TURNING, "").replace(/[\p{Cc}\s]+/gu, " ").trim();
  const escapeHtml = (value) => value.replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);

  // The values of a header of messages.getFull(): lower-case names, each a list.
  function header(message, name) {
    const value = message?.headers?.[name];
    return text([value].flat(2)[0]);
  }

  // The header as sent, when it is there: it keeps the "Re:" the message list may leave out.
  function subjectOf(message, warn = () => {}) {
    for (const value of [header(message, "subject"), text(message?.subject)]) {
      if (value.length > SUBJECT_MAX) {
        warn("subject-cut");
        return `${plain(value.slice(0, SUBJECT_MAX).replace(/[\ud800-\udbff]$/, ""))}…`;
      }
      if (plain(value)) return plain(value);
    }
    return "";
  }

  // {name, address} of "Name <address>", "\"Last, First\" <address>" or a bare address.
  function address(entry) {
    const line = plain(entry);
    const m = /^(.*?)\s*<([^<>]*)>$/.exec(line);
    if (!m) {
      // an "@" with something on both sides; one pattern for that takes long on a line of many "@"
      const at = line.indexOf("@", 1);
      const bare = at > 0 && at < line.length - 1 && !/[\s<>]/.test(line);
      return bare ? { name: "", address: line } : { name: line, address: "" };
    }
    let name = m[1].trim();
    if (/^".*"$/.test(name)) name = name.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
    return { name, address: m[2].trim() };
  }

  function person(entry, withAddress) {
    const { name, address: mail } = address(entry);
    if (!name || name.toLowerCase() === mail.toLowerCase()) return mail || name;
    return withAddress && mail ? `${name} <${mail}>` : name;
  }

  // The people of one line. An entry is written whole or not at all: "… (+12)" at the end says how
  // many are not shown.
  function people(list, withAddress, warn) {
    const entries = [list].flat(3);
    const shown = [];
    let room = LINE_MAX;
    for (let i = 0; i < entries.length; i++) {
      const entry = text(entries[i]);
      if (i === PEOPLE_MAX || entry.length > room) {
        warn("people-cut");
        shown.push(`… (+${entries.length - i})`);
        break;
      }
      const one = person(entry, withAddress);
      if (!one) continue;
      shown.push(one);
      room -= entry.length;
    }
    return shown.join("; ");
  }

  // The language of the original, from its headers alone; "en" when nothing tells.
  function languageOf(message) {
    const subject = subjectOf(message);
    if (/\p{Script=Greek}{2}/u.test(subject)) return "el";
    const [, word = "", space = ""] = /^(\p{L}{1,4})(\s?)(?:\[\d+\])?:/u.exec(subject) || [];
    if (Object.hasOwn(PREFIXES, word)) return PREFIXES[word];
    if (word.toLowerCase() === "re" && space) return "fr"; // French writes a space before the colon
    for (const name of ["content-language", "accept-language"]) {
      const first = header(message, name).slice(0, 100).split(/[,;]/)[0].trim().split("-")[0].toLowerCase();
      if (Object.hasOwn(LANGUAGES, first)) return first;
    }
    return Object.hasOwn(WEAK_PREFIXES, word) ? WEAK_PREFIXES[word] : "en";
  }

  // A Date out of a Date, a number or a text; null when it is none of them or not readable.
  function dateOf(value) {
    const isDate = Object.prototype.toString.call(value) === "[object Date]";
    const isText = typeof value === "string" && value.trim() !== "" && value.length <= DATE_MAX;
    if (!isDate && !isText && typeof value !== "number") return null;
    try {
      const when = new Date(value);
      return Number.isNaN(when.getTime()) ? null : when;
    } catch {
      return null; // an object that only says it is a Date
    }
  }

  const isName = (value) => typeof value === "string" && value.length <= NAME_MAX;

  // Whether Intl takes this locale and time zone.
  function known(locale, timeZone) {
    try {
      return Boolean(new Intl.DateTimeFormat(locale, { timeZone }));
    } catch {
      return false;
    }
  }

  const partsOf = (date, locale, options) => Object.fromEntries(
    new Intl.DateTimeFormat(locale, options).formatToParts(date).map((part) => [part.type, part.value]));

  function isoDate(date, timeZone) {
    const parts = partsOf(date, "en-GB", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      hourCycle: "h23", timeZone,
    });
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }

  // "Πέμπτη, 15 Οκτωβρίου 2026 2:17 μμ": put together here, because Intl leaves out the comma and
  // writes "μ.μ.", and differs from one version to the next.
  function greekDate(date, timeZone) {
    const { weekday } = partsOf(date, "el-GR", { weekday: "long", timeZone });
    const { day, month, year } = partsOf(date, "el-GR",
      { year: "numeric", month: "long", day: "numeric", timeZone });
    const { hour, minute } = partsOf(date, "en-GB",
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
    return `${weekday}, ${day} ${month} ${year} ${hour % 12 || 12}:${minute} ${hour < 12 ? "πμ" : "μμ"}`;
  }

  // Date and time formatted apart and joined by a space: Outlook writes no "at" between them.
  function longDate(date, locale, timeZone, hour = "numeric") {
    if (new Intl.DateTimeFormat(locale).resolvedOptions().locale.split("-")[0] === "el") {
      return greekDate(date, timeZone);
    }
    const day = new Intl.DateTimeFormat(locale,
      { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone }).format(date);
    const time = new Intl.DateTimeFormat(locale,
      { hour, minute: "2-digit", timeZone }).format(date);
    return `${day} ${time}`.replace(/[\u00a0\u202f]/g, " ");
  }

  function sentDate(message, language, opts, warn) {
    const when = dateOf(message?.date) || dateOf(header(message, "date"));
    if (!when) return "";
    let { timeZone, locale } = opts;
    if (timeZone !== undefined && !(isName(timeZone) && known("en", timeZone))) {
      warn("time-zone");
      timeZone = undefined; // local time
    }
    if (opts.date === "iso") return isoDate(when, timeZone);
    const own = LANGUAGES[language];
    if (opts.date === "locale") {
      // without opts.locale it is the locale the program runs in
      if (locale === undefined || (isName(locale) && known(locale))) {
        return longDate(when, locale, timeZone);
      }
      warn("locale");
    }
    return longDate(when, own.locale, timeZone, own.hour);
  }

  // The first family name of opts.font. A name with other signs than font names have is not used.
  function fontOf(value, warn) {
    const name = plain(text(value).slice(0, 200)).split(",")[0].replace(/["']/g, "").trim();
    if (/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&+-]*$/u.test(name)) return name;
    if (value !== undefined && value !== "") warn("font");
    return "Calibri";
  }

  // message: {author, recipients, ccList, date, subject, headers} as the MailExtension API gives it.
  // opts: language ("auto" or en, el, de, fr, it, es), date ("long", "iso", "locale"), locale,
  //       timeZone, addresses (false: names only), font, size (pt).
  // -> {html, text, warnings}: warnings names what could not be used or shown as given, each once:
  //    "time-zone", "locale", "font", "subject-cut", "people-cut". It never throws on plain data.
  function build(message, options) {
    const opts = options ?? {};
    const warnings = new Set();
    const warn = (id) => warnings.add(id);
    const language = typeof opts.language === "string" && Object.hasOwn(LANGUAGES, opts.language)
      ? opts.language : languageOf(message);
    const labels = LANGUAGES[language];
    const withAddress = opts.addresses !== false;
    const cc = people(message?.ccList, withAddress, warn);
    const sent = sentDate(message, language, opts, warn);
    const lines = [
      [labels.from, people(message?.author, withAddress, warn)],
      ...(sent ? [[labels.sent, sent]] : []),
      [labels.to, people(message?.recipients, withAddress, warn)],
      ...(cc ? [[labels.cc, cc]] : []),
      [labels.subject, subjectOf(message, warn)],
    ];
    const size = Number(text(opts.size));
    const points = size >= 4 && size <= 72 ? Math.round(size * 10) / 10 : 11;
    const font = escapeHtml(CS.out.fontStack(fontOf(opts.font, warn)))
      .replace(/&#39;/g, "'"); // the quotes of a font name, inside a "..." attribute
    const cell = "width: 100%; border-top: 1pt solid #e1e1e1; padding: 3pt 0pt 0pt 0pt; "
      + `font-family: ${font}; font-size: ${points}pt`;
    const rows = lines.map(([label, value]) => `<b>${escapeHtml(label)}</b> ${escapeHtml(value)}`);
    // A one-cell table: a border on a <div> is unreliable in classic Outlook.
    const html = "<table cellspacing=\"0\" cellpadding=\"0\" border=\"0\" width=\"100%\" "
      + "style=\"width: 100%; border-collapse: collapse\"><tbody><tr>"
      + `<td width="100%" style="${cell}">${rows.join("<br>")}</td></tr></tbody></table>`;
    const block = [RULE_TEXT, ...lines.map(([label, value]) => `${label} ${value}`.trimEnd())].join("\n");
    return { html, text: block, warnings: [...warnings] };
  }

  const FORWARD = "moz-forward-container";
  const HEADERS = "moz-email-headers-table";
  // A reply line or forward container that no quote and no forwarded message holds. One selector,
  // no walk: in a mail with a form, a field named like a DOM property hides that property.
  const OWN = `:is(div.moz-cite-prefix, div.${FORWARD}):not(blockquote[type=cite] *, .${FORWARD} *)`;
  const HTML_MAX = 2000000; // characters; above the longest block of build()
  const MARKUP_MAX = 20000; // characters of tags; a block of build() has about 600 in 20 tags
  const TAGS_MAX = 1000;
  const TAG = /<(?:[^<>"']|"[^"<]*"|'[^'<]*')*>/g;

  // An element, a document or a fragment.
  const isRoot = (root) => [1, 9, 11].includes(root?.nodeType)
    && typeof root.querySelectorAll === "function";

  // The first one in document order, root among them.
  const firstOwn = (root) => (root.nodeType === 1 && root.matches(OWN) ? root : root.querySelector(OWN));

  // Thunderbird writes its reply line as text and <br> only.
  const isNativeLine = (element) => element.textContent.trim() !== ""
    && [...element.children].every((child) => child.localName === "br");

  // The line of dashes before the header table of a forward, or null.
  function delimiterOf(table) {
    let node = table.previousSibling;
    while (node && node.nodeType === 3 && node.data.trim() === "") node = node.previousSibling;
    return node && node.nodeType === 3 && /^\s*--.*--\s*$/s.test(node.data) ? node : null;
  }

  // -> {kind: "forward" | "reply", prefix, first, last} or null. prefix is the reply line or the
  // header table; first..last is the run of sibling nodes that the new block stands for.
  // The first own line or container decides. When it is not as Thunderbird writes it, there is
  // nothing to replace: a later one belongs to an older text or to the message itself.
  function find(root) {
    const own = isRoot(root) ? firstOwn(root) : null;
    if (!own) return null;
    if (own.classList.contains(FORWARD)) {
      const table = [...own.children].find((child) => child.localName === "table");
      return table?.classList.contains(HEADERS)
        ? { kind: "forward", prefix: table, first: delimiterOf(table) || table, last: table } : null;
    }
    return isNativeLine(own) ? { kind: "reply", prefix: own, first: own, last: own } : null;
  }

  // Tags and attributes cost the time, plain text does not. A long rest with one of these signs in
  // it may be an open tag; build() writes them as entities.
  function isTooLong(html) {
    if (html.length > HTML_MAX) return true;
    let tags = 0;
    const rest = html.replace(TAG, () => {
      tags += 1;
      return "";
    });
    return tags > TAGS_MAX || html.length - rest.length > MARKUP_MAX
      || (rest.length > MARKUP_MAX && /[<>"']/.test(rest));
  }

  // The nodes of `html` for this document: null when the sanitiser would take something out or
  // leaves no text, undefined when it cannot run (not loaded, no window, nested too deep).
  function safeNodes(html, doc, window) {
    try {
      const cleaned = CS.sanitize.clean(html, { window });
      if (cleaned.removed.length) return null;
      // parsed in a document without a window: nothing in it loads or runs
      const { body } = new window.DOMParser()
        .parseFromString(`<!DOCTYPE html><body>${cleaned.html}`, "text/html");
      if (body.textContent.trim() === "") return null;
      return [...body.childNodes].map((node) => doc.importNode(node, true));
    } catch {
      return undefined;
    }
  }

  // Puts `html` (from build(), or a string the sanitiser leaves as it is) where Thunderbird's header
  // is, in a copy that is not in a document. opts.window: for a copy whose document has none.
  // -> {ok, root, reason}. ok false leaves the copy untouched; reason is "root" (no tree),
  // "connected" (it is in a document), "no-header" (nothing to replace), "html" (no string, too
  // long, without text, or not safe) or "sanitiser" (it cannot run).
  // A reply keeps its <div class="moz-cite-prefix">: Thunderbird looks for it.
  function replace(root, html, opts) {
    const fail = (reason) => ({ ok: false, root: null, reason });
    if (!isRoot(root)) return fail("root");
    if (root.isConnected) return fail("connected");
    if (typeof html !== "string" || isTooLong(html)) return fail("html");
    const found = find(root);
    if (!found) return fail("no-header");
    const doc = root.ownerDocument;
    const nodes = safeNodes(html, doc, opts?.window || doc.defaultView);
    if (!nodes) return fail(nodes === null ? "html" : "sanitiser");
    if (found.kind === "reply") {
      found.prefix.replaceChildren(...nodes, doc.createElement("br"));
    } else {
      found.first.before(...nodes);
      for (let node = found.first; node;) {
        const next = node === found.last ? null : node.nextSibling;
        node.remove();
        node = next;
      }
    }
    return { ok: true, root, reason: null };
  }

  CS.replyHeader = {
    build, find, replace, languageOf, address,
    languages: () => Object.keys(LANGUAGES),
  };
})((globalThis.CS = globalThis.CS || {}));
