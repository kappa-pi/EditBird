/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A window of the add-on that is larger than the screen, as with a large display scale, is made as large
// as the screen and moved into it. The mail program puts such a window in the middle of the screen, and
// its title bar and its last row of buttons are then out of sight. A window that fits stays where it is.

// A classic script, so that it can stand in any page; nothing of it becomes global.
(() => {
  const within = (at, from, room) => Math.max(from, Math.min(at, from + room));

  async function fit() {
    const { availLeft, availTop, availWidth, availHeight } = window.screen;
    if (!(availWidth > 0 && availHeight > 0)) return;
    const width = Math.min(window.outerWidth, availWidth), height = Math.min(window.outerHeight, availHeight);
    if (width === window.outerWidth && height === window.outerHeight) return;
    const own = await browser.windows.getCurrent();
    // the popup of the button and a page in a tab stand in a window that is not ours
    if (own.type !== "popup" || own.state !== "normal") return;
    await browser.windows.update(own.id, {
      left: within(window.screenX, availLeft, availWidth - width),
      top: within(window.screenY, availTop, availHeight - height),
      width,
      height,
    });
  }

  globalThis.window?.addEventListener("load", () => fit().catch((e) => console.error(e)), { once: true });
})();
