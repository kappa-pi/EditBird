/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The setting of the reply header, and the headers of the original it needs. Pure.

// storage.local "replyHeader": {replies, forwards: true | false,
// language: "auto" | "en" | "el" | "de" | "fr" | "it" | "es", date: "long" | "iso" | "locale"}
export const REPLY_HEADER_DEFAULTS = Object.freeze({ replies: true, forwards: true, language: "auto", date: "long" });

const LANGUAGES = ["auto", "en", "el", "de", "fr", "it", "es"];
const DATES = ["long", "iso", "locale"];

export const validReplyHeader = (value) => ({
  replies: typeof value?.replies === "boolean" ? value.replies : REPLY_HEADER_DEFAULTS.replies,
  forwards: typeof value?.forwards === "boolean" ? value.forwards : REPLY_HEADER_DEFAULTS.forwards,
  language: LANGUAGES.includes(value?.language) ? value.language : REPLY_HEADER_DEFAULTS.language,
  date: DATES.includes(value?.date) ? value.date : REPLY_HEADER_DEFAULTS.date,
});

const WANTED = ["subject", "date", "content-language", "accept-language"];
// full: what messages.getFull gives. Headers about the content (Content-Language) stand on its parts,
// not at the top: the first part of each level is asked too, down to a message inside the message.
export function headersOf(full) {
  const found = {};
  for (let part = full, top = true; part && (top || part.contentType !== "message/rfc822"); part = part.parts?.[0], top = false) {
    for (const name of WANTED) {
      if ((top || name === "content-language") && found[name] === undefined) found[name] = part.headers?.[name];
    }
  }
  return found;
}
export const hasDate = (headers) => !Number.isNaN(Date.parse([headers.date].flat()[0] ?? ""));
