/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import test from "node:test";
import { sameWindow } from "../../src/ui/shared/opening.js";
import { hasDate, headersOf, REPLY_HEADER_DEFAULTS, validReplyHeader } from "../../src/ui/shared/reply-header.js";

test("the setting of the reply header: broken values fall back one by one", () => {
  for (const value of [undefined, null, 5, "x", {}]) assert.deepEqual(validReplyHeader(value), REPLY_HEADER_DEFAULTS);
  assert.deepEqual(validReplyHeader({ replies: false, forwards: "no", language: "el", date: "tomorrow", other: 1 }),
    { replies: false, forwards: true, language: "el", date: "long" });
});

// What messages.getFull gives: the headers about the content stand on the parts.
const full = (top, ...parts) => ({ contentType: "message/rfc822", partName: "", headers: top, parts });
const part = (contentType, headers, ...parts) => ({ contentType, headers: { "content-type": [contentType], ...headers }, parts });

test("the headers of the original: Content-Language is found on the parts", () => {
  const top = { subject: ["s"], date: ["Thu, 15 Oct 2026 14:17:00 +0300"] };
  const german = { "content-language": ["de-DE"] };
  assert.deepEqual(headersOf(full(top, part("text/plain", german)))["content-language"], ["de-DE"]);
  assert.deepEqual(headersOf(full(top, part("multipart/alternative", {}, part("text/plain", german))))["content-language"], ["de-DE"]);
  assert.deepEqual(headersOf(full(top, part("multipart/mixed", german, part("text/plain", { "content-language": ["en"] }))))["content-language"], ["de-DE"]);
  assert.deepEqual(headersOf(full({ ...top, ...german }, part("text/plain", {})))["content-language"], ["de-DE"]);
  // the language of a message inside the message is not this one's
  const inner = full(german, part("text/plain", german));
  assert.equal(headersOf(full(top, part("multipart/mixed", {}, inner)))["content-language"], undefined);
  assert.deepEqual(headersOf(full(top, part("text/plain", {}))).subject, ["s"]);
  for (const value of [undefined, null, {}, { parts: null }]) assert.equal(headersOf(value).subject, undefined);
});

test("whether the original has a date of its own", () => {
  assert.equal(hasDate({ date: ["Thu, 15 Oct 2026 14:17:00 +0300 (EEST)"] }), true);
  for (const date of [undefined, [], [""], ["yesterday"]]) assert.equal(hasDate({ date }), false);
});

test("a window stands as it did: all but its text is compared", () => {
  const state = (more = {}, attachments = [1, 2]) => ({ details: { subject: "s", to: ["a@example.com"], body: "x", isModified: false, ...more }, attachments });
  assert.equal(sameWindow(state(), state({ body: "y", plainTextBody: "y", isModified: true }, [2, 1])), true);
  assert.equal(sameWindow(state(), state({ subject: "t" })), false);
  assert.equal(sameWindow(state(), state({ to: [] })), false);
  assert.equal(sameWindow(state(), state({}, [1])), false);
  assert.equal(sameWindow(state(), null), false);
});
