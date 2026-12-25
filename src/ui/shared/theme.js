/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Which colours a page takes (theme.css). The themes of the mail program itself (system, light, dark)
// give no colours, and the page follows light or dark. A theme with colours of its own is met with the
// colours of the system, as the page cannot take over a theme it knows nothing about.

// A classic script, so that it can stand in any page; nothing of it becomes global.
(() => {
  const themes = globalThis.browser?.theme;

  function mark(theme) {
    if (Object.values(theme?.colors ?? {}).some(Boolean)) document.documentElement.dataset.theme = "system";
    else delete document.documentElement.dataset.theme;
  }

  if (themes) {
    themes.getCurrent().then(mark).catch((e) => console.error(e));
    themes.onUpdated.addListener(({ theme }) => mark(theme));
  }
})();
