/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The background's side of the picture window (docs/picture-window.md): one window for each compose
// window, opened when the compose script asks, closed with the compose window (also when the message
// is sent: the compose window closes then).
import { belongs } from "../shared/give-back.js";

(function () {
  "use strict";
  const PAGE = "ui/picture/picture.html";
  const pageUrl = (tab) => messenger.runtime.getURL(`${PAGE}?tab=${tab}`);
  const made = new Map(); // compose tab id -> promise of the window id, lost when this page sleeps

  // The window of a compose tab, or null.
  async function windowOf(tab) {
    const wanted = pageUrl(tab);
    const known = made.has(tab) ? await made.get(tab) : null;
    const all = await messenger.windows.getAll({ populate: true, windowTypes: ["popup"] });
    return all.find((w) => w.id === known || w.tabs?.some((t) => t.url === wanted))?.id ?? null;
  }

  async function open(tab) {
    // The page answers when it is there; it comes to the front by itself.
    const answer = await messenger.runtime.sendMessage({ cs: "picture-open", tab }).catch(() => null);
    if (answer?.ok) return;
    const there = await windowOf(tab);
    if (there !== null) {
      await messenger.windows.update(there, { focused: true });
      return;
    }
    const created = messenger.windows.create({ type: "popup", url: pageUrl(tab), width: 900, height: 700 });
    made.set(tab, created.then((w) => w.id));
    await belongs((await created).id, tab);
  }

  let queue = Promise.resolve(); // two requests at once make one window
  messenger.runtime.onMessage.addListener((message, sender) => {
    if (message?.cs !== "picture-window" || !sender.tab) return undefined;
    queue = queue.then(() => open(sender.tab.id)).catch((error) => console.error(error));
    return queue.then(() => ({ ok: true }));
  });

  messenger.tabs.onRemoved.addListener(async (tab) => {
    try {
      const there = await windowOf(tab);
      made.delete(tab);
      if (there !== null) await messenger.windows.remove(there);
    } catch (error) {
      console.error(error);
    }
  });
})();
