/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The stored results of the Word and Excel clips, and what has to hold for each of them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { CLIPS, MODES, TARGET, readClip, runClip } from "../../tools/make-expected.mjs";

const { CS } = globalThis;
const { window } = new JSDOM("");

const expected = async (name) => (await readFile(new URL(`../expected/${name}.html`, import.meta.url), "utf8"))
  .replace(/\n$/, "");
const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;

// A declaration of the style attribute, with margin also read from the shorthand.
function style(element, name) {
  const declarations = new Map();
  for (const part of (element.getAttribute("style") || "").split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const property = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    for (const [longhand, v] of CS.paste.officeCss.expand(property, value)) declarations.set(longhand, v);
  }
  const side = /^border-(top|right|bottom|left)$/.exec(name)?.[1];
  if (side) return CS.paste.officeCss.borderSides(declarations)?.[side] ?? "none";
  return declarations.get(name);
}

const withText = (body, selector, text) => [...body.querySelectorAll(selector)]
  .find((element) => element.textContent.trim() === text);

for (const clipName of CLIPS) {
  for (const mode of MODES) {
    const name = `${clipName}.${mode}`;

    test(`${name}: the engine gives the stored file`, async () => {
      const result = runClip(await readClip(clipName), mode);
      assert.equal(result.html, await expected(name));
      assert.equal(result.source, clipName);
      assert.equal(result.mode, mode);
      assert.deepEqual(result.warnings, []);
    });

    test(`${name}: clean for the sanitiser and the output rules, no Office leftovers`, async () => {
      const html = await expected(name);
      const again = CS.sanitize.clean(html, { window });
      assert.equal(again.html, html);
      assert.deepEqual(again.removed, []);
      assert.deepEqual(CS.out.lintHtml(html, { window }), []);
      assert.doesNotMatch(html, /\sclass=|<style|mso-(?!line-height-rule)|file:|<o:|<v:|<!--/i);
    });
  }
}

test("Word keep: heading and paragraph carry the values of the style block", async () => {
  const body = bodyOf(await expected("word.keep"));
  const heading = body.querySelector("h1");
  assert.equal(heading.textContent, "Heading One Test");
  assert.match(style(heading, "font-family"), /^'Aptos Display'/);
  assert.equal(style(heading, "font-size"), "20.0pt");
  assert.equal(style(heading, "color"), "#0f4761");
  assert.equal(style(heading, "margin-top"), "18.0pt");
  const between = withText(body, "p", "Between lists.");
  assert.equal(style(between, "font-size"), "12.0pt");
  assert.equal(style(between, "margin-bottom"), "8.0pt");
  assert.equal(style(between, "line-height"), "115%");
});

test("Excel keep: title and item cells carry the values of the style block", async () => {
  const body = bodyOf(await expected("excel.keep"));
  const title = withText(body, "td", "TitleMerged");
  assert.equal(title.getAttribute("colspan"), "5");
  assert.equal(style(title, "background-color"), "#1f3f7f");
  assert.equal(title.getAttribute("bgcolor"), "#1f3f7f");
  assert.equal(style(title, "font-size"), "16.0pt");
  assert.equal(style(title, "font-weight"), "700");
  assert.equal(style(title, "color"), "#ffffff");
  assert.equal(style(title, "border-top"), "1.5pt solid #000000");
  assert.equal(style(title, "border-bottom"), ".5pt solid #000000");
  const item = withText(body, "td", "Item");
  assert.equal(style(item, "background-color"), "#ffe5cc");
  assert.equal(item.getAttribute("bgcolor"), "#ffe5cc");
});

test("merge puts the target font on every text and keeps fills, their text colours, bold and italic", async () => {
  for (const clipName of CLIPS) {
    const kept = bodyOf(await expected(`${clipName}.keep`));
    const merged = bodyOf(await expected(`${clipName}.merge`));
    const textsOf = (body) => {
      const walker = body.ownerDocument.createTreeWalker(body, 4);
      const texts = [];
      while (walker.nextNode()) if (walker.currentNode.data.trim()) texts.push(walker.currentNode);
      return texts;
    };
    const inherited = (text, root, name) => {
      for (let node = text.parentElement; node !== root; node = node.parentElement) {
        if (style(node, name)) return style(node, name);
      }
      return undefined;
    };
    const before = textsOf(kept);
    const texts = textsOf(merged);
    assert.deepEqual(texts.map((t) => t.data), before.map((t) => t.data));
    texts.forEach((text, i) => {
      assert.match(inherited(text, merged, "font-family"), /^Calibri,/);
      assert.equal(inherited(text, merged, "font-size"), `${TARGET.sizePt}pt`);
      const color = inherited(text, merged, "background-color") ? inherited(before[i], kept, "color") : TARGET.color;
      assert.equal(inherited(text, merged, "color"), color, text.data);
    });
    assert.ok(texts.length > 10);
    const fills = (body) => [...body.querySelectorAll("*")].map((e) => style(e, "background-color")).filter(Boolean);
    assert.deepEqual(fills(merged), fills(kept));
    for (const tag of ["b", "i", "u", "td"]) {
      assert.equal(merged.querySelectorAll(tag).length, kept.querySelectorAll(tag).length);
    }
  }
});

test("text is the plain text of the clip, without formatting", async () => {
  for (const clipName of CLIPS) {
    const clip = await readClip(clipName);
    const body = bodyOf(await expected(`${clipName}.text`));
    for (const br of body.querySelectorAll("br")) br.replaceWith("\n");
    // The line end after the last line is not part of the text.
    assert.equal(body.textContent, clip.plain.replace(/\r\n?/g, "\n").replace(/\n$/, ""));
    assert.ok([...body.querySelectorAll("*")].every((e) => e.localName === "span"));
  }
});
