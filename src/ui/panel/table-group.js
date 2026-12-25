/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The group of the panel that opens the table window. It asks the background itself and not the
// message: the keyboard has to stay with the new window.

export function tableGroup({ h, button, word, row, target }) {
  const open = (fresh) => async () => {
    const tab = await target();
    if (!tab) return;
    await browser.runtime.sendMessage({ cs: "tableWin.open", tab: tab.id, fresh });
    // the popup of the button closes; the pinned window stays
    if (!new URLSearchParams(location.search).has("window")) window.close();
  };
  return h("fieldset", { "data-group": "table" }, h("legend", { "data-i18n": "groupTable" }),
    row("groupTable",
      button("table-window", "tableWinOpen", word("tableWinOpen"), open(false)),
      button("table-new", "tableWinOpenNew", word("tableWinOpenNew"), open(true))));
}
