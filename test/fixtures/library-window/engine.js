/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Loads the classic scripts of the Quick Parts page, in the order in which the page names them.

import { readFileSync } from "node:fs";

export const PAGE = new URL("../../../src/ui/library/library.html", import.meta.url);
export const html = readFileSync(PAGE, "utf8");
export const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
for (const src of scripts) await import(new URL(src, PAGE).href);
