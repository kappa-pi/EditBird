/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A window that was opened for a message gives the keyboard back to it when it closes. The mail program
// does not: it names the panel, if that is open, or the compose window without the message in it.
// Whoever opens a window says so here; the background page calls giveBack for every window that is gone.

import { inTime } from "./in-time.js";

// In storage.session, as the background page sleeps.
const key = (windowId) => `opened:${windowId}`;

export const belongs = (windowId, tabId) => browser.storage.session.set({ [key(windowId)]: tabId });

export async function giveBack(windowId) {
  const tabId = (await browser.storage.session.get(key(windowId)))[key(windowId)];
  if (tabId === undefined) return;
  await browser.storage.session.remove(key(windowId));
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab) return; // the compose window went first
  await browser.windows.update(tab.windowId, { focused: true });
  await inTime(browser.tabs.sendMessage(tab.id, { cs: "focus" }).catch(() => null));
}
