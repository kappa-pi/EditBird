#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Takes the Windows user name out of a clipboard sample before it is stored as a test file.
// Usage: node tools/scrub-clip.mjs [--replace <from>=<to>]... <in> <out>
// Only the name of the user folder in a Windows path changes (either slash, doubled back slashes
// as in RTF, and URL-encoded). Every other byte stays, so the byte offsets in a CF_HTML header
// are no longer exact when the name had another length. --replace changes one more text everywhere,
// such as a word in the sample that should not be published; upper and lower case count.

import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const SEPARATOR = String.raw`(?:\\+|\/+|%5C|%2F)+`;
const NAME = String.raw`(?:(?!%5C|%2F)[^\\/"'<>\r\n])+?`;
const END = String.raw`(?=\\|\/|%5C|%2F|["'<>\r\n]|$)`;
const USER = new RegExp(
  `((?<![A-Za-z0-9])[A-Za-z](?::|%3A)${SEPARATOR}Users${SEPARATOR})${NAME}${END}`,
  "gi",
);

export function scrubText(text, replacements = []) {
  let out = text.replace(USER, "$1user");
  for (const [from, to] of replacements) out = out.replaceAll(from, () => to);
  return out;
}

// "from=to" as a pair, or null.
export function readReplacement(argument) {
  const at = argument.indexOf("=");
  return at > 0 ? [argument.slice(0, at), argument.slice(at + 1)] : null;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { replace: { type: "string", multiple: true } },
  });
  const pairs = (values.replace || []).map(readReplacement);
  if (positionals.length !== 2 || pairs.includes(null)) {
    console.error("usage: node tools/scrub-clip.mjs [--replace <from>=<to>]... <in> <out>");
    process.exitCode = 2;
    return;
  }
  const [from, to] = positionals;
  // latin1 maps every byte to one character, so nothing but the names can change. The texts of
  // --replace are given the same form.
  const bytes = (text) => Buffer.from(text, "utf8").toString("latin1");
  const replacements = pairs.map((pair) => pair.map(bytes));
  const before = await readFile(from, "latin1");
  let count = 0;
  for (const match of before.matchAll(USER)) count += match[0].endsWith(`${match[1]}user`) ? 0 : 1;
  const replaced = replacements.reduce((n, [text]) => n + before.split(text).length - 1, 0);
  await writeFile(to, scrubText(before, replacements), "latin1");
  console.log(`${to}: ${count} name(s) replaced${pairs.length ? `, ${replaced} text(s) replaced` : ""}`);
}

if (import.meta.main) await main();
