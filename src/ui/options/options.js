/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The options page: its choices, stored as storage.local "settings".

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";

const NAMES = ["language", "open", "pasteWord", "pasteExcel", "pasteOther", "sendCheck"];
const choice = (name) => document.getElementById(name);

async function show() {
  const settings = validSettings((await browser.storage.local.get("settings")).settings);
  await useLanguage(settings.language);
  localize();
  for (const name of NAMES) choice(name).value = settings[name];
  // For what is made by another script of the page.
  document.dispatchEvent(new Event("cs:language"));
}

for (const name of NAMES) {
  choice(name).addEventListener("change", async () => {
    const settings = validSettings(Object.fromEntries(NAMES.map((n) => [n, choice(n).value])));
    await browser.storage.local.set({ settings });
    await show();
    document.getElementById("saved").textContent = msg("optionsSaved");
  });
}

show();
