/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The group of the panel that opens the window "Check for Outlook". Like that of the table window
// it asks the background itself and not the message: the keyboard has to stay with the new window.

export function checkGroup({ h, button, word, row, target }) {
  const open = async () => {
    const tab = await target();
    if (!tab) return;
    await browser.runtime.sendMessage({ cs: "checkWin.open", tab: tab.id });
    // the popup of the button closes; the pinned window stays
    if (!new URLSearchParams(location.search).has("window")) window.close();
  };
  // One row without a frame: with a heading the Text tab and a notice do not fit the panel.
  return h("div", { "data-group": "check" },
    row("groupCheck", button("check-window", "checkReportTitle", word("checkReportTitle"), open)));
}
