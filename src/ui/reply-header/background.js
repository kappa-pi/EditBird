/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of the reply header: says whether a compose window that just opened gets
// one, and from which message.

import { openBefore } from "../opening/background.js";
import { hasDate, headersOf, validReplyHeader } from "../shared/reply-header.js";

// -> null, or {message, opts} for CS.replyHeader.build
async function headerFor(tabId) {
  if ((await openBefore).has(tabId)) return null;
  const options = validReplyHeader((await browser.storage.local.get("replyHeader")).replyHeader);
  const details = await browser.compose.getComposeDetails(tabId);
  const wanted = (details.type === "reply" && options.replies) || (details.type === "forward" && options.forwards);
  if (!wanted || details.isPlainText || !details.relatedMessageId) return null;
  const [header, full] = await Promise.all([
    browser.messages.get(details.relatedMessageId), browser.messages.getFull(details.relatedMessageId),
  ]);
  const { author, recipients, ccList, subject } = header;
  const headers = headersOf(full);
  return {
    // without a readable date of its own a message has only the time it was stored at
    message: { author, recipients, ccList, subject, headers, date: hasDate(headers) ? header.date?.getTime() : undefined },
    opts: { language: options.language, date: options.date },
  };
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab) return undefined;
  if (message?.cs === "reply-header") {
    return headerFor(sender.tab.id).catch((e) => {
      console.error(e);
      return null;
    });
  }
  return undefined;
});
