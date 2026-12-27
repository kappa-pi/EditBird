#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Fails on local paths and on real-looking mail addresses anywhere in the repository.
// Usage: node tools/scrub-check.mjs [--word <text>]...
// --word looks for one more text, such as a user name. It is given on the command line
// because a list of such names in this file would publish them.
// Clipboard samples in test/clips/ need the paths Office writes. There the user folder "user",
// which tools/scrub-clip.mjs puts in, is allowed; every other path is still a problem.

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set([".git", "node_modules", "dist"]);

const PATHS = [
  ["path with a drive letter", /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/|%5C|%2F)+[A-Za-z0-9_.~-]/i],
  ["file: address with a drive letter", /file:\/{3,}[A-Za-z](?::|\||%3A)/i],
];
const SAMPLES = /^test\/clips\//;
const SAMPLE_FOLDER = /(?<![A-Za-z0-9])[A-Za-z](?::|%3A)(?:\\|\/|%5C|%2F)+Users(?:\\|\/|%5C|%2F)+user(?=\\|\/|%5C|%2F)/gi;
const MAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;
const EXAMPLE_DOMAIN = /(^|\.)example\.[a-z]+$/i;
// The id of this add-on has the form of an address. This id alone, no other address at its domain.
const ADDON_ID = "editbird@kappa-pi.github.io";

export function findProblems(text, words = []) {
  const problems = [];
  const wanted = words.map((word) => word.toLowerCase());
  text.split("\n").forEach((line, index) => {
    for (const [what, pattern] of PATHS) {
      if (pattern.test(line)) problems.push({ line: index + 1, what });
    }
    if (wanted.some((word) => line.toLowerCase().includes(word))) {
      problems.push({ line: index + 1, what: "text given with --word" });
    }
    for (const m of line.matchAll(MAIL)) {
      if (!EXAMPLE_DOMAIN.test(m[1]) && m[0] !== ADDON_ID) problems.push({ line: index + 1, what: "mail address" });
    }
  });
  return problems;
}

// The text without the one user folder a stored sample may name.
export function withoutSampleFolder(text) {
  return text.replace(SAMPLE_FOLDER, "sample-folder");
}

async function listFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

export async function scrubCheck(rootDir = root, words = []) {
  const found = [];
  const files = await listFiles(rootDir);
  for (const path of files) {
    const file = relative(rootDir, path).replaceAll("\\", "/");
    const text = await readFile(path, "utf8");
    for (const problem of findProblems(SAMPLES.test(file) ? withoutSampleFolder(text) : text, words)) {
      found.push({ file, ...problem });
    }
  }
  return { checked: files.length, found };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { word: { type: "string", multiple: true } } });
  const { checked, found } = await scrubCheck(root, values.word);
  // The text itself is not printed: a log must not repeat what should not be there.
  for (const p of found) console.error(`${p.file}:${p.line}: ${p.what}`);
  console.log(`scrub: ${checked} file(s), ${found.length} problem(s)`);
  process.exitCode = found.length > 0 ? 1 : 0;
}
