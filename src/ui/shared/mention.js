/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The setting of mentions, and the contacts of an address book card. Pure.

// storage.local "mention": {enabled, field: "to" | "cc" | "none"}: whether "@" lists names, and
// where a mentioned person is added
export const MENTION_DEFAULTS = Object.freeze({ enabled: true, field: "to" });
const FIELDS = ["to", "cc", "none"];

export const validMention = (value) => ({
  enabled: typeof value?.enabled === "boolean" ? value.enabled : MENTION_DEFAULTS.enabled,
  field: FIELDS.includes(value?.field) ? value.field : MENTION_DEFAULTS.field,
});

// Where the value of a card line starts: the first ":" that is in no quoted parameter; a quotation
// mark without a second one quotes nothing.
function colonOf(line) {
  let quoted = false;
  for (let at = 0; at < line.length; at += 1) {
    if (line[at] === "\"") quoted = !quoted;
    else if (line[at] === ":" && !quoted) return at;
  }
  return line.indexOf(":");
}

const unescape = (value) => value.replace(/\\([\\;,nN])/g, (all, c) => (c === "n" || c === "N" ? " " : c));
// The parts of a structured value: split at ";" that no "\" stands before.
const parts = (value) => (value.match(/(?:\\.|[^\\;])*(?:;|$)/g) || []).map((part) => unescape(part.replace(/;$/, "")).trim());

// The entries of one card for CS.mention.rank: {name, firstName, lastName, email}, one for each
// address, the preferred one first.
export function contactsOfVCard(vCard) {
  if (typeof vCard !== "string") return [];
  let name = "", firstName = "", lastName = "";
  const addresses = [];
  for (const line of vCard.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const colon = colonOf(line);
    if (colon < 0) continue;
    const [key, ...params] = line.slice(0, colon).split(";");
    const property = key.slice(key.lastIndexOf(".") + 1).toUpperCase();
    const value = line.slice(colon + 1);
    if (property === "FN") name ||= unescape(value).trim();
    else if (property === "N") [lastName = "", firstName = ""] = parts(value);
    else if (property === "EMAIL") {
      const email = unescape(value).trim();
      const preferred = params.some((param) => /^(PREF=1|(TYPE=)?PREF)$/i.test(param));
      if (email) addresses[preferred ? "unshift" : "push"](email);
    }
  }
  return addresses.map((email) => ({ name, firstName, lastName, email }));
}

// "Name <address>" as the recipient fields take it. They read such a text without regard to quotation
// marks: a comma or semicolon behind an "@" or ">" starts the next recipient, and words of the form
// =?...?= are decoded before that. So the signs that could make a second recipient of a name are
// replaced; no quotation mark is needed or helps.
export function recipientEntry(name, email) {
  let clean = String(name ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/"/g, "'")
    .replace(/[<>\\]/g, " ").replace(/;/g, ",").replace(/=\?|\?=/g, "=");
  if (clean.includes("@")) clean = clean.replace(/,/g, " ");
  clean = clean.replace(/\s+/g, " ").trim();
  return !clean || clean === email ? email : `${clean} <${email}>`;
}

// before, after: the entries of a recipient field. The entry for `wanted` that came in, when it is
// the only thing that changed; else null.
export function addedEntry(before, after, wanted) {
  const left = after.map((entry) => JSON.stringify(entry));
  for (const entry of before) {
    const at = left.indexOf(JSON.stringify(entry));
    if (at < 0) return null;
    left.splice(at, 1);
  }
  const entry = left.length === 1 ? JSON.parse(left[0]) : null;
  return typeof entry === "string" && addressOfEntry(entry) === wanted ? entry : null;
}

// The address of a recipient field's text, lower case.
export function addressOfEntry(entry) {
  const line = String(entry ?? "").trim();
  const found = /<([^<>]*)>$/.exec(line);
  return (found ? found[1] : line).trim().toLowerCase();
}
