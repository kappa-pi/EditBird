/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of what the add-on changes by itself in a reply or forward that has just
// opened (compose/opening.js): which windows it leaves alone, and the mark "modified" afterwards.

import { sameWindow } from "../shared/opening.js";

const OPEN_BEFORE = "replyHeaderOpenBefore";

// The windows that were open when the add-on started (installed, updated, switched on) are never
// changed: what stands in them may be hours old.
export const openBefore = (async () => {
  let ids = (await browser.storage.session.get(OPEN_BEFORE))[OPEN_BEFORE];
  if (!ids) {
    ids = (await browser.tabs.query({})).filter((tab) => tab.type === "messageCompose").map((tab) => tab.id);
    await browser.storage.session.set({ [OPEN_BEFORE]: ids });
  }
  return new Set(ids);
})();

// tab id -> {details, attachments} of a window that was not modified before the add-on's change
const before = new Map();
async function stateOf(tabId) {
  const [details, attachments] = await Promise.all([
    browser.compose.getComposeDetails(tabId), browser.compose.listAttachments(tabId),
  ]);
  return { details, attachments: attachments.map((a) => a.id) };
}

// Attachments the add-on itself put in and took out are no change of the writer's.
export function swapped(tabId, added, removed) {
  const state = before.get(tabId);
  if (state) state.attachments = [...state.attachments.filter((id) => !removed.includes(id)), ...added];
}

const setModified = (tabId, isModified) => browser.compose.setComposeDetails(tabId, { isModified });
const DO = {
  // -> whether nothing was changed in the window yet
  async "opening-begin"(tabId) {
    before.delete(tabId);
    const state = await stateOf(tabId);
    if (state.details.isModified) return false;
    before.set(tabId, state);
    return true;
  },
  // Takes the mark off when nothing but the message text differs, the text being the script's to
  // compare; puts it back when something changed while that was done. -> whether it is off
  async "opening-clear"(tabId) {
    const state = before.get(tabId);
    before.delete(tabId);
    if (!state || !sameWindow(state, await stateOf(tabId))) return false;
    await setModified(tabId, false);
    if (sameWindow(state, await stateOf(tabId).catch(() => null))) return true;
    await setModified(tabId, true);
    return false;
  },
  "opening-modified": (tabId) => setModified(tabId, true),
};

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab || !Object.hasOwn(DO, message?.cs ?? "")) return undefined;
  return DO[message.cs](sender.tab.id).catch((e) => {
    console.error(e);
    return false;
  });
});
