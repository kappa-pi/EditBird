/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The small window behind "Open": the file is saved already, this click opens it.

import { msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";

const query = new URL(location.href).searchParams;
const id = Number(query.get("id"));
const name = query.get("name") ?? "";
const at = (key) => document.getElementById(key);

await useLanguage(validSettings((await browser.storage.local.get("settings")).settings).language);
document.title = name;
at("text").textContent = msg("readingOpenReady", name);
at("open").textContent = msg("readingOpenNow");
at("cancel").textContent = msg("readingCancel");
at("cancel").addEventListener("click", () => window.close());
// Escape is Cancel
document.addEventListener("keydown", (event) => { if (event.key === "Escape") window.close(); });
at("open").addEventListener("click", () => {
  // called straight from the click: the mail program asks for that
  browser.downloads.open(id).then(() => window.close(), (e) => {
    console.error(e);
    at("text").textContent = msg("readingOpenFailed");
  });
});
document.body.dataset.ready = "1";
