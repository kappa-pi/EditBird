/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The permissions table of the README against the manifest and the source.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replace(/\r/g, "");
const manifest = JSON.parse(read("src/manifest.json"));

// permission -> the files of its row
const rows = new Map([...read("README.md").matchAll(/^\| `([\w.]+)`[^|]*\|[^|]*\|([^|]*)\|$/gm)]
  .map(([, permission, files]) => [permission, [...files.matchAll(/`([^`]+)`/g)].map((m) => m[1])]));

const sources = readdirSync(new URL("src/", root), { recursive: true })
  .map((path) => `src/${path.replaceAll("\\", "/")}`)
  .filter((path) => path.endsWith(".js") && !path.startsWith("src/vendor/")).sort();
const calls = (path, api) => new RegExp(`\\b(?:browser|messenger)\\.${api}\\.`).test(read(path));

test("every permission has a row in the README, and no other", () => {
  assert.deepEqual([...rows.keys()].sort(), [...manifest.permissions, ...(manifest.optional_permissions ?? [])].sort());
});

test("the README names every file that uses compose, menus, scripting and addressBooks", () => {
  for (const api of ["compose", "menus", "scripting", "addressBooks"]) {
    assert.deepEqual([...rows.get(api)].sort(), sources.filter((path) => calls(path, api)), api);
  }
});

test("the files the README names for storage call it", () => {
  assert.ok(rows.get("storage").length > 0);
  assert.deepEqual(rows.get("storage").filter((path) => !calls(path, "storage")), []);
});

test("no permission to read the clipboard is asked for", () => {
  assert.doesNotMatch(read("src/manifest.json"), /clipboardRead/);
  assert.deepEqual(sources.filter((path) => /\bpermissions\.request\b|\bclipboard\.read/.test(read(path))), []);
});
