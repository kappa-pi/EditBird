/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Whether a message comes from the tool window that belongs to this compose window: the page of
// that window, opened with ?tab=<this compose tab>. The listener of a tool window asks before it
// reads or changes anything; another page of the add-on is answered as if the thing were gone.
(function (CS) {
  "use strict";
  let tab = null; // the id of this compose tab, asked once

  CS.fromOwnWindow = async (sender, page) => {
    let url;
    try {
      url = new URL(sender.url);
    } catch {
      return false;
    }
    if (url.protocol !== "moz-extension:" || url.pathname !== `/${page}`) return false;
    tab ??= browser.runtime.sendMessage({ cs: "own-tab" }).catch(() => null);
    const id = await tab;
    if (!Number.isInteger(id)) {
      tab = null;
      return false;
    }
    return url.searchParams.get("tab") === String(id);
  };
})((globalThis.CS = globalThis.CS || {}));
