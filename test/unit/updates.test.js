/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// updates.json, the file that the package from GitHub asks for new versions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));
const RELEASES = "https://github.com/kappa-pi/EditBird/releases/download/";

test("updates.json lists the releases of this add-on and of no other", () => {
  const { addons } = read("updates.json");
  const { id, strict_min_version: minimum } = read("src/manifest.json").browser_specific_settings.gecko;
  assert.deepEqual(Object.keys(addons), [id]);
  const { updates } = addons[id];
  assert.ok(Array.isArray(updates));
  for (const entry of updates) {
    assert.ok(typeof entry.version === "string" && entry.version, "version");
    assert.ok(entry.update_link?.startsWith(RELEASES), `update_link of ${entry.version}`);
    assert.ok(entry.update_hash?.startsWith("sha256:"), `update_hash of ${entry.version}`);
    assert.equal(entry.applications?.gecko?.strict_min_version, minimum, `strict_min_version of ${entry.version}`);
  }
});
