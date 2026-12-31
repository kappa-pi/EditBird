/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Opens a window of the add-on for a request that may come twice. The background page can be put to rest while
// its window opens (a machine that is slow or was asleep): the compose script hears that nobody listens and asks
// again (CS.commands.send), and the page that wakes knows nothing of the window that is there or on its way.
// So a window with the same address is taken; and as the address shows only when the page loads, the opening is
// written down before, with its time, and whoever finds that waits for the window. The page that was put to rest
// cannot take its note back: one that is older than the wait counts for nothing.

const WAIT_MS = 5000, STEP_MS = 50;
const key = (url) => `opening:${url}`;

async function windowWith(url) {
  const all = await browser.windows.getAll({ populate: true, windowTypes: ["popup"] });
  return all.find((w) => w.tabs?.some((tab) => tab.url === url)) ?? null;
}

// path: the page and its query, from the root of the add-on. Answers the window.
export async function openOnce(path, options, wait = WAIT_MS) {
  const url = browser.runtime.getURL(path);
  const begun = (await browser.storage.session.get(key(url)))[key(url)] ?? 0;
  const end = Math.min(begun, Date.now()) + wait; // a clock that was set back makes the wait no longer
  let found = await windowWith(url);
  while (!found && Date.now() < end) {
    await new Promise((resolve) => { setTimeout(resolve, STEP_MS); });
    found = await windowWith(url);
  }
  if (found) {
    await browser.storage.session.remove(key(url));
    await browser.windows.update(found.id, { focused: true }); // the one who asks may be in the message by now
    return found;
  }
  await browser.storage.session.set({ [key(url)]: Date.now() });
  try {
    return await browser.windows.create({ type: "popup", url, ...options });
  } finally {
    await browser.storage.session.remove(key(url));
  }
}
