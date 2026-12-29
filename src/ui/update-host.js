/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// An update of the add-on closes its windows, and what is not applied in them is lost. So an update that
// was found waits until no page of the add-on is open. With a listener for it the mail program leaves the
// moment to the add-on; without one it updates at once.

async function look() {
  if (!(await browser.storage.session.get("update")).update) return;
  if ((await browser.runtime.getContexts({ contextTypes: ["TAB", "POPUP"] })).length) return;
  await browser.storage.session.remove("update");
  browser.runtime.reload(); // puts the waiting version in
}
// One look after the other: a window that closes is reported twice, as a window and as its tab, and the
// second look must find that the first one asked for the update.
let last = Promise.resolve();
const updateWhenFree = () => (last = last.then(look, look));
// The page of a window or a tab that goes is still there for a moment.
const soon = () => { setTimeout(updateWhenFree, 500); };

browser.runtime.onUpdateAvailable.addListener(async () => {
  await browser.storage.session.set({ update: true });
  await updateWhenFree();
});
browser.windows.onRemoved.addListener(soon);
browser.tabs.onRemoved.addListener(soon); // the options may be open in a tab
