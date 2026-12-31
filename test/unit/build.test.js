/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { JSDOM } from "jsdom";
import { buildPackages, sha256 } from "../../tools/build.mjs";

const srcDir = fileURLToPath(new URL("../../src", import.meta.url));
const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const build = () =>
  buildPackages({ srcDir, updateUrl: pkg.editbird.updateUrl, version: pkg.version });
const text = (bytes) => new TextDecoder().decode(bytes);

test("two builds give the same bytes", async () => {
  const first = (await build()).map((p) => sha256(p.bytes));
  // The zip format stores time in steps of two seconds.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const second = (await build()).map((p) => sha256(p.bytes));
  assert.deepEqual(second, first);
});

test("there is one package for GitHub and one for the add-on site", async () => {
  assert.deepEqual((await build()).map((p) => p.name), [
    `editbird-${pkg.version}-github.xpi`,
    `editbird-${pkg.version}-atn.xpi`,
  ]);
});

test("the two packages differ only in manifest.json, by update_url", async () => {
  const [github, atn] = (await build()).map((p) => unzipSync(p.bytes));
  assert.deepEqual(Object.keys(github), Object.keys(atn));
  const different = Object.keys(github).filter((n) => sha256(github[n]) !== sha256(atn[n]));
  assert.deepEqual(different, ["manifest.json"]);
  const hosted = JSON.parse(text(github["manifest.json"]));
  assert.equal(hosted.browser_specific_settings.gecko.update_url, pkg.editbird.updateUrl);
  delete hosted.browser_specific_settings.gecko.update_url;
  assert.deepEqual(hosted, JSON.parse(text(atn["manifest.json"])));
});

test("the licence and the list of third-party code are in both packages", async () => {
  for (const { name, bytes } of await build()) {
    const files = unzipSync(bytes);
    for (const file of ["LICENSE", "THIRD_PARTY.md"]) {
      assert.deepEqual(files[file], new Uint8Array(await readFile(`${srcDir}/../${file}`)), `${name}: ${file}`);
    }
  }
});

test("the English texts are British", async () => {
  const en = JSON.parse(await readFile(`${srcDir}/_locales/en/messages.json`, "utf8"));
  // a name in quotation marks is written as the mail program writes it
  for (const [key, { message }] of Object.entries(en)) {
    assert.doesNotMatch(message.replace(/“[^”]*”/g, ""), /\b(center|color|gray)/i, key);
  }
});

test("every file the manifest names is in the package", async () => {
  const [, atn] = (await build()).map((p) => unzipSync(p.bytes));
  const manifest = JSON.parse(text(atn["manifest.json"]));
  const named = [
    ...Object.values(manifest.icons),
    manifest.compose_action.default_icon,
    manifest.compose_action.default_popup,
    ...manifest.compose_scripts.flatMap((entry) => entry.js),
    ...manifest.background.scripts,
    manifest.options_ui.page,
    `_locales/${manifest.default_locale}/messages.json`,
  ];
  for (const name of named) assert.ok(name in atn, name);
});

test("pages name only files that are in the package", async () => {
  const [, atn] = (await build()).map((p) => unzipSync(p.bytes));
  for (const page of Object.keys(atn).filter((n) => n.endsWith(".html"))) {
    for (const m of text(atn[page]).matchAll(/<script[^>]* src="([^"]+)"/g)) {
      const target = new URL(m[1], `file:///root/${page}`).pathname.slice("/root/".length);
      assert.ok(target in atn, `${page} -> ${target}`);
    }
  }
});

test("both languages have the same message keys and cover the manifest", async () => {
  const load = async (name) => JSON.parse(await readFile(`${srcDir}/${name}`, "utf8"));
  const en = await load("_locales/en/messages.json");
  const el = await load("_locales/el/messages.json");
  assert.deepEqual(Object.keys(el), Object.keys(en));
  const manifest = await readFile(`${srcDir}/manifest.json`, "utf8");
  for (const m of manifest.matchAll(/__MSG_(\w+)__/g)) assert.ok(m[1] in en, m[1]);
});

test("the compose scripts run as classic scripts in the manifest order", async () => {
  const manifest = JSON.parse(await readFile(`${srcDir}/manifest.json`, "utf8"));
  const { window } = new JSDOM("", { runScripts: "outside-only" });
  for (const name of manifest.compose_scripts[0].js) {
    window.eval(await readFile(`${srcDir}/${name}`, "utf8"));
  }
  assert.equal(window.eval("CS.sanitize.clean('<p onclick=\"a()\">x</p>', { window }).html"),
    "<p>x</p>");
  assert.equal(window.eval("CS.out.lintHtml('<p>x</p>', { window }).length"), 0);
  // Every step of a paste has what it needs in this order.
  window.clip = { html: await readFile(new URL("../clips/word.cfhtml", import.meta.url), "utf8") };
  const pasted = window.eval("CS.paste.run(clip, { window, mode: 'keep' })");
  assert.match(pasted.html, /<ul type="disc"/);
  assert.deepEqual(pasted.warnings.filter((w) => /fallback|lists-typed/.test(w.id)).length, 0);
});

// The mail program puts the files in one after the other. main.js lets commands run, so it comes last: a
// command of a later file would be unknown for a moment in a window that opens.
test("the compose script that lets commands run is the last one", async () => {
  const { js } = JSON.parse(await readFile(`${srcDir}/manifest.json`, "utf8")).compose_scripts[0];
  assert.equal(js.at(-1), "compose/main.js");
});

test("the package holds the source files byte for byte", async () => {
  const [, atn] = (await build()).map((p) => unzipSync(p.bytes));
  for (const name of Object.keys(atn).filter((n) => n !== "LICENSE" && n !== "THIRD_PARTY.md")) {
    assert.equal(sha256(atn[name]), sha256(await readFile(`${srcDir}/${name}`)), name);
  }
});
