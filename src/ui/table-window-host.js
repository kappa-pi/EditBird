/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { inTime } from "./shared/in-time.js";

// The background side of the table window: one window for each compose window, the news that a
// compose window or a table is gone, and the menu entry that shows on a table only.

const SIZE = { width: 900, height: 640 };
const key = (tabId) => `tableWin:${tabId}`;

// The window that serves this compose tab, or null.
async function windowOf(tabId) {
  const id = (await browser.storage.session.get(key(tabId)))[key(tabId)];
  if (id === undefined) return null;
  return browser.windows.get(id).catch(() => null);
}

// No window of this kind may be listening: that is not an error.
const pass = (message) => browser.runtime.sendMessage(message).catch(() => null);

let opening = Promise.resolve();
// fresh: a new table is asked for. A window that is open already is told so.
export function openTableWindow(tabId, fresh = false) {
  opening = opening.then(async () => {
    const there = await windowOf(tabId);
    if (there) {
      await browser.windows.update(there.id, { focused: true });
      // without fresh, "Table properties" was chosen: the window takes the table at the caret
      await pass({ cs: fresh ? "tableWin.fresh" : "tableWin.show", tab: tabId });
      return there.id;
    }
    const created = await browser.windows.create({
      type: "popup",
      url: browser.runtime.getURL(`ui/table/table.html?tab=${tabId}${fresh ? "&new=1" : ""}`),
      ...SIZE,
    });
    await browser.storage.session.set({ [key(tabId)]: created.id });
    return created.id;
  }).catch((e) => console.error(e));
  return opening;
}

const gone = (tab, what) => pass({ cs: "tableWin.gone", tab, what });

browser.runtime.onMessage.addListener((message, sender) => {
  // {cs: "tableWin.open", tab?, fresh}: from a compose script (its own tab) or from the panel
  if (message?.cs === "tableWin.open") {
    const tab = Number.isInteger(message.tab) ? message.tab : sender.tab?.id;
    return Number.isInteger(tab) ? openTableWindow(tab, message.fresh === true) : undefined;
  }
  // {cs: "tableWin.lost"} from a compose script: the table of its window left the message
  if (message?.cs === "tableWin.lost" && sender.tab) return gone(sender.tab.id, "table");
  // {cs: "tableWin.back", token}: it is there again, or an undo or redo changed it
  if (message?.cs === "tableWin.back" && sender.tab) return pass({ cs: "tableWin.found", tab: sender.tab.id, token: message.token });
  return undefined;
});

// The compose window was closed, or the message sent.
browser.tabs.onRemoved.addListener(async (tabId) => {
  const there = await windowOf(tabId);
  await browser.storage.session.remove(key(tabId));
  if (there) await gone(tabId, "window");
});

// Called with the other entries of the context menu: "table properties" shows on a table only.
export async function fitTables(tab, plain) {
  const state = plain ? null : await inTime(browser.tabs.sendMessage(tab.id, { cs: "tableWin.at" }).catch(() => null));
  await browser.menus.update("table-window", { visible: state?.inTable === true });
  await browser.menus.refresh();
}
