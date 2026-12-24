#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Writes test/expected/<clip>.<mode>.html from the clips in test/clips. The unit test compares
// these files with what the paste engine gives, so a change of output shows up as a diff.
// Usage: node tools/make-expected.mjs

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import "../src/vendor/purify.min.js";
import "../src/engine/css-text.js";
import "../src/engine/sanitize.js";
import "../src/engine/output-rules.js";
import "../src/engine/list.js";
import "../src/engine/paste/detect.js";
import "../src/engine/paste/office-css.js";
import "../src/engine/paste/word-lists.js";
import "../src/engine/paste/word.js";
import "../src/engine/paste/excel.js";
import "../src/engine/paste/pictures.js";
import "../src/engine/paste/clean.js";
import "../src/engine/paste/index.js";

export const CLIPS = ["word", "excel"];
export const MODES = ["keep", "merge", "text"];
export const TARGET = { fontFamily: "Calibri", sizePt: 11, color: "#000000" };

const root = fileURLToPath(new URL("..", import.meta.url));

export async function readClip(name) {
  const read = (extension) => readFile(join(root, "test", "clips", `${name}.${extension}`), "utf8");
  const [html, plain, rtf] = await Promise.all([read("cfhtml"), read("txt"), read("rtf")]);
  return { html, plain, rtf, files: [] };
}

export function runClip(clip, mode, window = new JSDOM("").window) {
  return globalThis.CS.paste.run(clip, { window, mode, target: TARGET });
}

async function main() {
  const folder = join(root, "test", "expected");
  await mkdir(folder, { recursive: true });
  for (const name of CLIPS) {
    const clip = await readClip(name);
    for (const mode of MODES) {
      const result = runClip(clip, mode);
      await writeFile(join(folder, `${name}.${mode}.html`), `${result.html}\n`);
      console.log(`${name}.${mode}.html  ${result.html.length} characters  `
        + `${result.cells} cells  warnings ${JSON.stringify(result.warnings)}  `
        + `pictures ${JSON.stringify(result.pictures)}`);
    }
  }
}

if (import.meta.main) await main();
