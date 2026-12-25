/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The choices of mentions on the options page, stored as storage.local "mention".

import { validMention } from "../shared/mention.js";

const enabled = document.getElementById("mentionEnabled"), field = document.getElementById("mentionField");

const mention = validMention((await browser.storage.local.get("mention")).mention);
enabled.checked = mention.enabled;
field.value = mention.field;
for (const input of [enabled, field]) {
  input.addEventListener("change", () => browser.storage.local.set({
    mention: validMention({ enabled: enabled.checked, field: field.value }),
  }));
}
