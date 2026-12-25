/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The choices of the reply header on the options page, stored as storage.local "replyHeader".

import { validReplyHeader } from "../shared/reply-header.js";

const replies = document.getElementById("replyHeaderReplies");
const forwards = document.getElementById("replyHeaderForwards");
const language = document.getElementById("replyHeaderLanguage");
const date = document.getElementById("replyHeaderDate");

const stored = validReplyHeader((await browser.storage.local.get("replyHeader")).replyHeader);
replies.checked = stored.replies;
forwards.checked = stored.forwards;
language.value = stored.language;
date.value = stored.date;

for (const control of [replies, forwards, language, date]) {
  control.addEventListener("change", () => browser.storage.local.set({
    replyHeader: validReplyHeader({
      replies: replies.checked, forwards: forwards.checked, language: language.value, date: date.value,
    }),
  }));
}
