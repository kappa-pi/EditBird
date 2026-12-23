#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compares every file in src/vendor/ with the SHA-256 listed in VENDOR.md.

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Rows of the table: | `file` | ... | `sha-256` |
export function readTable(markdown) {
  const rows = new Map();
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|\s*`([^`]+)`\s*\|.*\|\s*`([0-9a-f]{64})`\s*\|\s*$/.exec(line);
    if (m) rows.set(m[1], m[2]);
  }
  return rows;
}

export async function checkVendor(rootDir = root) {
  const listed = readTable(await readFile(join(rootDir, "VENDOR.md"), "utf8"));
  const vendor = join(rootDir, "src", "vendor");
  const problems = [];
  const present = new Set();
  for (const entry of await readdir(vendor, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = path.slice(vendor.length + 1).replaceAll("\\", "/");
    present.add(name);
    const hash = createHash("sha256").update(await readFile(path)).digest("hex");
    if (!listed.has(name)) problems.push(`${name}: not listed in VENDOR.md`);
    else if (listed.get(name) !== hash) problems.push(`${name}: hash differs from VENDOR.md`);
  }
  for (const name of listed.keys()) {
    if (!present.has(name)) problems.push(`${name}: listed in VENDOR.md but missing`);
  }
  return { checked: present.size, problems };
}

if (import.meta.main) {
  const { checked, problems } = await checkVendor();
  for (const problem of problems) console.error(problem);
  console.log(`vendor: ${checked} file(s), ${problems.length} problem(s)`);
  process.exitCode = problems.length > 0 || checked === 0 ? 1 : 0;
}
