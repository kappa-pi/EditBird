/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The two choices of winmail.dat on the options page, stored as storage.local "reading".

import { validReading } from "../shared/reading.js";

const enabled = document.getElementById("readingEnabled");
const show = document.getElementById("readingMode");

const stored = validReading((await browser.storage.local.get("reading")).reading);
enabled.checked = stored.enabled;
show.value = stored.show;

for (const control of [enabled, show]) {
  control.addEventListener("change", () => browser.storage.local.set({
    reading: validReading({ enabled: enabled.checked, show: show.value }),
  }));
}
