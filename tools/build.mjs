#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Packs src/, with the licence files of the repository, into two reproducible packages in dist/.
// The only difference between them is update_url in manifest.json.

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";

const root = fileURLToPath(new URL("..", import.meta.url));

// A local time: the zip format stores local fields, so the bytes are the same
// in every time zone.
const FIXED_TIME = new Date(2000, 0, 1, 0, 0, 0);
const SKIP = /^(\..*|Thumbs\.db|desktop\.ini)$/i;
// Stand beside src/ and go into each package: the terms of this add-on and of the code it ships.
const TERMS = ["LICENSE", "THIRD_PARTY.md"];

async function listFiles(dir, prefix = "") {
  const names = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    if (SKIP.test(entry.name)) continue;
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) names.push(...(await listFiles(dir, name)));
    else names.push(name);
  }
  return names;
}

function zip(files) {
  const entries = {};
  for (const name of Object.keys(files).sort()) entries[name] = files[name];
  return zipSync(entries, { level: 9, mtime: FIXED_TIME });
}

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function buildPackages({ srcDir, updateUrl, version }) {
  const files = {};
  for (const name of await listFiles(srcDir)) {
    files[name] = new Uint8Array(await readFile(join(srcDir, name)));
  }
  for (const name of TERMS) files[name] = new Uint8Array(await readFile(join(srcDir, "..", name)));
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  if (manifest.version !== version) {
    throw new Error(`manifest version ${manifest.version} and package version ${version} differ`);
  }
  if (manifest.browser_specific_settings.gecko.update_url) {
    throw new Error("src/manifest.json must not carry update_url");
  }
  const hosted = structuredClone(manifest);
  hosted.browser_specific_settings.gecko.update_url = updateUrl;
  const github = { ...files, "manifest.json": strToU8(`${JSON.stringify(hosted, null, 2)}\n`) };
  return [
    { name: `compose-studio-${version}-github.xpi`, bytes: zip(github) },
    { name: `compose-studio-${version}-atn.xpi`, bytes: zip(files) },
  ];
}

async function main() {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const packages = await buildPackages({
    srcDir: join(root, "src"),
    updateUrl: pkg.composeStudio.updateUrl,
    version: pkg.version,
  });
  const dist = join(root, "dist");
  await mkdir(dist, { recursive: true });
  for (const { name, bytes } of packages) {
    await writeFile(join(dist, name), bytes);
    console.log(`${sha256(bytes)}  dist/${name}  ${bytes.length} bytes`);
  }
}

if (import.meta.main) await main();
