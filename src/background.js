/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Event page. It will only route menus and shortcuts to the compose window.
"use strict";

// {cs: "hello"} from a compose script: does its window write plain text?
browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.cs !== "hello" || !sender.tab) return undefined;
  return browser.compose.getComposeDetails(sender.tab.id).then((details) => ({ plainText: !!details.isPlainText }));
});
