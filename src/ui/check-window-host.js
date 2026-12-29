/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The background side of the window "Check for Outlook" (docs/check-window.md): one window for
// each compose window. A second request brings it to the front and has it check again; it is
// closed with its compose window.

import { belongs } from "./shared/give-back.js";

const SIZE = { width: 520, height: 640 };
const key = (tabId) => `checkWin:${tabId}`;

// The window that serves this compose tab, or null.
async function windowOf(tabId) {
  const id = (await browser.storage.session.get(key(tabId)))[key(tabId)];
  if (id === undefined) return null;
  return browser.windows.get(id).catch(() => null);
}

let opening = Promise.resolve();
// Answers the number of the window, or null for a tab that is no compose tab.
export function openCheckWindow(tabId) {
  opening = opening.then(async () => {
    let tab = null;
    try {
      tab = await browser.tabs.get(tabId);
    } catch { /* there is no such tab */ }
    if (tab?.type !== "messageCompose") return null;
    const there = await windowOf(tabId);
    if (there) {
      await browser.windows.update(there.id, { focused: true });
      // The page may not be listening yet: that is not an error.
      await browser.runtime.sendMessage({ cs: "checkWin.again", tab: tabId }).catch(() => null);
      return there.id;
    }
    const created = await browser.windows.create({
      type: "popup",
      url: browser.runtime.getURL(`ui/check/check.html?tab=${tabId}`),
      ...SIZE,
    });
    await browser.storage.session.set({ [key(tabId)]: created.id });
    await belongs(created.id, tabId);
    return created.id;
  }).catch((e) => console.error(e));
  return opening;
}

browser.runtime.onMessage.addListener((message, sender) => {
  // {cs: "checkWin.open", tab?}: from a compose script (its own tab) or from the panel
  if (message?.cs === "checkWin.open") {
    const tab = Number.isInteger(message.tab) ? message.tab : sender.tab?.id;
    return Number.isInteger(tab) ? openCheckWindow(tab) : undefined;
  }
  // {cs: "checkWin.focus"} from a compose script: "Show" gives its window the keyboard
  if (message?.cs === "checkWin.focus" && sender.tab) {
    return browser.windows.update(sender.tab.windowId, { focused: true }).then(() => true);
  }
  return undefined;
});

// The compose window was closed, or the message sent.
browser.tabs.onRemoved.addListener(async (tabId) => {
  const there = await windowOf(tabId);
  await browser.storage.session.remove(key(tabId));
  if (there) await browser.windows.remove(there.id).catch(() => null);
});
