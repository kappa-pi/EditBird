/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Opens a window of the add-on for a request that may come twice. The background page can be put to rest while
// its window opens (a machine that is slow or was asleep): the compose script hears that nobody listens and asks
// again (CS.commands.send), and the page that wakes knows nothing of the window that is there or on its way.
// So a window with the same address is taken; and as the address shows only when the page loads, the opening is
// written down before, and whoever finds that waits for the window.

const WAIT_MS = 5000, STEP_MS = 50;
const key = (url) => `opening:${url}`;

async function windowWith(url) {
  const all = await browser.windows.getAll({ populate: true, windowTypes: ["popup"] });
  return all.find((w) => w.tabs?.some((tab) => tab.url === url)) ?? null;
}

// path: the page and its query, from the root of the add-on. Answers the window.
export async function openOnce(path, options, wait = WAIT_MS) {
  const url = browser.runtime.getURL(path);
  const coming = key(url) in await browser.storage.session.get(key(url));
  const end = Date.now() + (coming ? wait : 0);
  let found = await windowWith(url);
  while (!found && Date.now() < end) {
    await new Promise((resolve) => { setTimeout(resolve, STEP_MS); });
    found = await windowWith(url);
  }
  if (found) {
    await browser.storage.session.remove(key(url));
    return found;
  }
  await browser.storage.session.set({ [key(url)]: true });
  try {
    return await browser.windows.create({ type: "popup", url, ...options });
  } finally {
    await browser.storage.session.remove(key(url));
  }
}
