/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Whether a message comes from the tool window that belongs to this compose window: the page of
// that window, opened with ?tab=<this compose tab>, or with ?window=<this compose window>. The
// listener of a tool window asks before it reads or changes anything; another page of the add-on is
// answered as if the thing were gone.
(function (CS) {
  "use strict";
  const ids = {}; // the id of this compose tab and of its window, each asked once

  // by: the parameter of the page's address, "tab" or "window".
  CS.fromOwnWindow = async (sender, page, by = "tab") => {
    let url;
    try {
      url = new URL(sender.url);
    } catch {
      return false;
    }
    if (url.protocol !== "moz-extension:" || url.pathname !== `/${page}`) return false;
    ids[by] ??= browser.runtime.sendMessage({ cs: `own-${by}` }).catch(() => null);
    const id = await ids[by];
    if (!Number.isInteger(id)) {
      ids[by] = null;
      return false;
    }
    return url.searchParams.get(by) === String(id);
  };

  // Whether a message comes from the background page. The panel and the windows have pages of their own.
  CS.fromBackground = (sender) => !sender?.tab
    && sender?.url === browser.runtime.getURL("_generated_background_page.html");
})((globalThis.CS = globalThis.CS || {}));
