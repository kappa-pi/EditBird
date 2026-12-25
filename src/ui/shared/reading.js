/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The pure parts of showing winmail.dat: the setting, which parts are TNEF, the names files are
// saved under, their kind, the .eml text of a message inside a message, and the texts.

// storage.local "reading": {enabled: true | false, show: "now" | "ask"}
export const READING_DEFAULTS = Object.freeze({ enabled: true, show: "now" });

export const validReading = (value) => ({
  enabled: typeof value?.enabled === "boolean" ? value.enabled : READING_DEFAULTS.enabled,
  show: ["now", "ask"].includes(value?.show) ? value.show : READING_DEFAULTS.show,
});

const TNEF_TYPES = new Set(["application/ms-tnef", "application/vnd.ms-tnef"]);
export const isTnef = (part) => TNEF_TYPES.has(String(part?.contentType ?? "").toLowerCase())
  || String(part?.name ?? "").toLowerCase() === "winmail.dat";

// Control characters and the marks that turn the reading direction.
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const DEVICES = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;
const NAME_LIMIT = 180;

// A name a file can be shown and saved under: no path, no control character, nothing Windows
// refuses or silently changes. All extensions stay.
export function safeName(name, fallback = "file") {
  let out = String(name ?? "").toWellFormed().replace(UNSEEN, "");
  out = out.slice(Math.max(out.lastIndexOf("/"), out.lastIndexOf("\\")) + 1);
  // dots and spaces at the end are dropped by Windows, so they must not hide an extension
  out = out.replace(/[<>:"|?*]/g, "_").replace(/\s+/g, " ").replace(/[. ]+$/, "").replace(/^[. ]+/, "");
  if (out === "") return fallback;
  if (DEVICES.test(out)) out = `_${out}`;
  if (out.length > NAME_LIMIT) {
    const dot = out.lastIndexOf(".");
    const end = dot > 0 && out.length - dot <= 40 ? out.slice(dot) : "";
    out = `${out.slice(0, NAME_LIMIT - end.length).toWellFormed()}${end}`;
  }
  return out;
}

const KINDS = [
  ["readingKindPicture", "png jpg jpeg gif bmp tif tiff webp heic wmf emf"],
  ["readingKindPdf", "pdf"],
  ["readingKindDocument", "doc docx odt rtf"],
  ["readingKindSheet", "xls xlsx xlsb ods csv"],
  ["readingKindSlides", "ppt pptx odp"],
  ["readingKindDrawing", "dwg dxf dwf rvt ifc skp"],
  ["readingKindArchive", "zip 7z rar gz tar"],
  ["readingKindText", "txt log md"],
  ["readingKindMessage", "eml msg"],
  ["readingKindCalendar", "ics vcs"],
  ["readingKindContact", "vcf"],
];

// The text key of the kind of a file.
export function kindOf(name, risky) {
  if (risky) return "readingKindRuns";
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? "";
  return KINDS.find(([, list]) => list.split(" ").includes(extension))?.[0] ?? "readingKindFile";
}

// Whether the add-on opens a file itself: never one that can run programs, nor one of a kind it does
// not know. Such a file is saved.
export const opens = (name, risky) => !risky && kindOf(name, risky) !== "readingKindFile";

// result: {view, files} of a winmail.dat; quoted: whether its body stands in the quote. use: the files
// a forward can carry in its place; whole: whether they and the quote are all that was in it. A file
// that can run programs is not put in without a question, so the winmail.dat stays for it.
export function replaces({ view, files }, quoted) {
  const use = files.filter((file) => !file.risky && !file.truncated);
  const body = Boolean(view.html || view.text);
  return { use, whole: Boolean(view.whole) && use.length === files.length && (Boolean(quoted) || !body) };
}

// ---- a message as .eml ----

// The decoder names a message inside a message "<title>.tnef".
export const messageName = (name) => `${safeName(String(name ?? "").replace(/\.tnef$/i, ""), "message")}.eml`;

export function toBase64(bytes) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 32766) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 32766));
  }
  return btoa(binary);
}
const wrapped = (bytes) => toBase64(bytes).replace(/.{76}/g, "$&\r\n");
const utf8 = (text) => new TextEncoder().encode(text);

// A header value: as it is, or as encoded words.
function encodedWords(value) {
  const text = String(value).toWellFormed().replace(UNSEEN, " ");
  if (/^[\x20-\x7e]*$/.test(text) && !text.includes("=?") && text.length < 900) return text;
  const words = [];
  let piece = "";
  for (const character of text) {
    if (utf8(piece + character).length > 45) {
      words.push(piece);
      piece = "";
    }
    piece += character;
  }
  words.push(piece);
  return words.map((word) => `=?UTF-8?B?${toBase64(utf8(word))}?=`).join("\r\n ");
}

const extended = (name) => encodeURIComponent(name.toWellFormed())
  .replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;

function leaf(type, bytes, headers = []) {
  return [`Content-Type: ${type}`, "Content-Transfer-Encoding: base64", ...headers, "", wrapped(bytes)].join("\r\n");
}

function filePart(name, type, bytes, cid) {
  const safe = safeName(name);
  const headers = [`Content-Disposition: ${cid ? "inline" : "attachment"}; filename*=UTF-8''${extended(safe)}`];
  if (cid) headers.push(`Content-ID: <${cid.replace(/[<>\s]/g, "")}>`);
  return leaf(TYPE.test(type) ? type : "application/octet-stream", bytes, headers);
}

// result: what CS.reading.restore gives. The text of a message/rfc822 file. It has no sender and no
// date: the decoder does not give them.
export function emlOf(result, depth = 0) {
  let number = 0;
  const multipart = (kind, parts) => {
    const boundary = `=_cs-${depth}-${number++}`;
    return `Content-Type: multipart/${kind}; boundary="${boundary}"\r\n\r\n`
      + parts.map((part) => `--${boundary}\r\n${part}\r\n`).join("") + `--${boundary}--\r\n`;
  };
  const inline = result.html ? result.files.filter((f) => f.inline) : [];
  const bodies = [];
  if (result.text || !result.html) bodies.push(leaf("text/plain; charset=UTF-8", utf8(result.text)));
  if (result.html) {
    const html = leaf("text/html; charset=UTF-8", utf8(result.html));
    bodies.push(inline.length ? multipart("related", [html, ...inline.map((f) => filePart(f.name, f.type, f.bytes, f.cid))]) : html);
  }
  const parts = [bodies.length > 1 ? multipart("alternative", bodies) : bodies[0]];
  for (const file of result.files) {
    if (inline.includes(file)) continue;
    if (file.embedded && file.message) {
      const name = messageName(file.name);
      parts.push(`Content-Type: message/rfc822\r\nContent-Disposition: attachment; filename*=UTF-8''${extended(name)}\r\n\r\n`
        + emlOf(file.message, depth + 1));
    } else {
      parts.push(filePart(file.name, file.type, file.bytes));
    }
  }
  if (result.meeting?.ics) parts.push(filePart("meeting.ics", "text/calendar", utf8(result.meeting.ics)));
  if (result.contact?.vcf) parts.push(filePart("contact.vcf", "text/vcard", utf8(result.contact.vcf)));
  const head = `Subject: ${encodedWords(result.subject)}\r\nMIME-Version: 1.0\r\n`;
  return head + (parts.length > 1 ? multipart("mixed", parts) : `${parts[0]}\r\n`);
}

// ---- texts ----
// Every text of the message view, of the small window for "Open" and of the options.
export const READING_TEXTS = Object.freeze([
  "readingRestoring", "readingAsk", "readingShow", "readingTitle", "readingViewRestored", "readingViewOriginal",
  "readingFiles", "readingSave", "readingOpen", "readingSaveAll", "readingSaved", "readingSavedAll",
  "readingSavedSome", "readingFrame", "readingSaveFailed", "readingRisky", "readingRiskyAll", "readingConfirm", "readingOthers", "readingCancel",
  "readingTooBig", "readingBroken", "readingNothing", "readingFailed", "readingDamaged", "readingLargeBody",
  "readingRemote", "readingBytes", "readingKilobytes", "readingMegabytes", "readingIncomplete",
  "readingKindPicture", "readingKindPdf", "readingKindDocument", "readingKindSheet", "readingKindSlides",
  "readingKindDrawing", "readingKindArchive", "readingKindText", "readingKindMessage", "readingKindCalendar",
  "readingKindContact", "readingKindRuns", "readingKindFile",
  "readingMeeting", "readingMeetingCancel", "readingMeetingAnswer", "readingWhen", "readingWhere",
  "readingOrganizer", "readingAttendees", "readingRepeats", "readingAllDay", "readingMore", "readingContact",
  "readingCompany", "readingMail", "readingPhone",
  "readingOpenReady", "readingOpenNow", "readingOpenFailed",
]);

const MOST_PEOPLE = 20;
const person = (p) => [p.name, p.email && p.email !== p.name ? `<${p.email}>` : ""].filter(Boolean).join(" ");

// A time of the decoder for a reader. allDay: the midnight nearest to it, `back` days earlier.
function when(value, language, allDay, back = 0) {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return "";
  if (!allDay) return new Intl.DateTimeFormat(language, { dateStyle: "full", timeStyle: "short" }).format(ms);
  const day = (Math.round(ms / 86400000) - back) * 86400000;
  return new Intl.DateTimeFormat(language, { dateStyle: "full", timeZone: "UTC" }).format(day);
}

// The card of a meeting or of a contact: {title, subject, rows: [[label, value]]}; word(key, ...)
// gives a text.
export function cardOf(result, word, language) {
  const { meeting, contact } = result;
  const rows = [];
  const row = (label, value) => {
    if (value) rows.push([word(label), value]);
  };
  if (meeting) {
    const start = when(meeting.start, language, meeting.allDay);
    let end = when(meeting.end, language, meeting.allDay, meeting.allDay ? 1 : 0);
    if (meeting.allDay && Date.parse(meeting.end) <= Date.parse(meeting.start) + 86400000) end = "";
    row("readingWhen", [start, end].filter(Boolean).join(" – ") + (meeting.allDay ? ` (${word("readingAllDay")})` : ""));
    row("readingWhere", meeting.location);
    row("readingRepeats", meeting.recurrence);
    row("readingOrganizer", person(meeting.organizer));
    const people = meeting.attendees.slice(0, MOST_PEOPLE).map(person).filter(Boolean);
    if (meeting.attendees.length > MOST_PEOPLE) people.push(word("readingMore", meeting.attendees.length - MOST_PEOPLE));
    row("readingAttendees", people.join("; "));
    const title = meeting.type === "cancel" ? "readingMeetingCancel"
      : meeting.method === "REPLY" ? "readingMeetingAnswer" : "readingMeeting";
    return { title: word(title), subject: meeting.subject, rows };
  }
  if (contact) {
    row("readingCompany", [contact.title, contact.company].filter(Boolean).join(", "));
    row("readingMail", contact.emails.join("; "));
    row("readingPhone", contact.phones.map((p) => p.number).join("; "));
    return { title: word("readingContact"), subject: contact.name, rows };
  }
  return null;
}
