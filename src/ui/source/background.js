/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of the HTML source window: opens it, one window for each compose window,
// gives the keyboard back to the message when it closes, and holds a message back while the window
// has edits that are not in it.

import { validBounds } from "./model.js";
import { inTime } from "../shared/in-time.js";

// compose tab id -> the window made here for it. In storage.session, as the event page sleeps.
const KEY = "sourceWindows";
const made = async () => (await browser.storage.session.get(KEY))[KEY] ?? {};
const keep = (map) => browser.storage.session.set({ [KEY]: map });

// The window of a compose tab: {windowId, dirty}, or null when there is none to answer.
const ask = (tabId) => browser.runtime.sendMessage({ cs: "source?", tabId }).catch(() => null);

let queue = Promise.resolve();
const inTurn = (work) => {
  queue = queue.then(work).catch((e) => console.error(e));
  return queue;
};

async function show(tabId) {
  const map = await made();
  let id = (await ask(tabId))?.windowId;
  // one that was just made may not answer yet
  if (id === undefined && map[tabId] !== undefined && await browser.windows.get(map[tabId]).catch(() => null)) id = map[tabId];
  if (id !== undefined) {
    await browser.windows.update(id, { focused: true });
    return;
  }
  const { sourceBounds } = await browser.storage.local.get("sourceBounds");
  const opened = await browser.windows.create({ type: "popup", url: `ui/source/source.html?tab=${tabId}`, ...validBounds(sourceBounds) });
  await keep({ ...await made(), [tabId]: opened.id });
}

async function closed(windowId) {
  const map = await made();
  const found = Object.keys(map).find((tabId) => map[tabId] === windowId);
  if (found === undefined) return;
  delete map[found];
  await keep(map);
  const tab = await browser.tabs.get(Number(found)).catch(() => null);
  if (!tab) return; // the compose window went first
  await browser.windows.update(tab.windowId, { focused: true });
  await inTime(browser.tabs.sendMessage(tab.id, { cs: "focus" }).catch(() => {}));
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.cs !== "source.open" || !sender.tab) return undefined;
  return inTurn(() => show(sender.tab.id)).then(() => true);
});
browser.windows.onRemoved.addListener((id) => inTurn(() => closed(id)));

// Send Now, Send Later and sending in the background come here; saving a draft does not.
browser.compose.onBeforeSend.addListener(async (tab) => {
  const there = await ask(tab.id);
  if (!there?.dirty) return {};
  await browser.windows.update(there.windowId, { focused: true }).catch((e) => console.error(e));
  await browser.runtime.sendMessage({ cs: "source.held", tabId: tab.id }).catch(() => {});
  return { cancel: true };
});
