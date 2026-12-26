/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The guides against the add-on: a label or a key that is renamed fails here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r/g, "");
const LANGUAGES = ["en", "el"];
const guides = Object.fromEntries(LANGUAGES.map((language) => [language, read(`docs/guide/${language}.md`)]));

// A heading is "## Title <!-- id -->": the titles are translated, the ids are not.
const headings = (text) => [...text.matchAll(/^(#+) .*$/gm)]
  .map((m) => `${m[1]} ${/<!-- ([a-z]+) -->$/.exec(m[0])?.[1] ?? ""}`);
const sections = (text) => text.split(/^(?=## )/m).slice(1).map((part) => [/<!-- ([a-z]+) -->/.exec(part)?.[1], part]);

test("the guides have the same headings in the same order", () => {
  const list = headings(guides.en);
  assert.deepEqual(headings(guides.el), list);
  assert.deepEqual(list.filter((h) => h.startsWith("## ") && h === "## "), []);
  assert.equal(new Set(list).size, list.length);
});

// ---- names ----
// What is bold in a guide is a text of the screen. A section names controls of the panel's tabs and of
// its own windows only: the keys of their messages start like this. A name that another window has does
// not count.
const MESSAGES = {
  start: /^(?:tab[A-Z]|groupWhole$|composeActionTitle$|extensionName$|pin$)/,
  paste: /^(?:tab[A-Z]|groupPaste$|groupClipboard$|paste|mode|optionsPaste)/,
  pictures: /^(?:tab[A-Z]|picture)/,
  tables: /^(?:tab[A-Z]|groupTable$|tableWin)/,
  styles: /^(?:tab[A-Z]|style|box|groupBox$)/,
  lists: /^(?:tab[A-Z]|list|legal|groupLegal$)/,
  painter: /^(?:tab[A-Z]|groupClipboard$|painter)/,
  quickparts: /^(?:tab[A-Z]|groupQuickParts$|blocks|libraryWin)/,
  mentions: /^mention/,
  replyheader: /^replyHeader/,
  winmail: /^reading/,
  source: /^(?:tab[A-Z]|source)/,
  check: /^(?:tab[A-Z]|check|send|optionsSendCheck$)/,
  settings: /^(?:options|settingsIo)/,
  different: /^(?:composeActionTitle$|paste|styleAgain$)/,
  limits: /^(?:tab[A-Z]|groupWhole$|recentColors$|tableWin|check|send|mention)/,
  nottested: /^$/,
  replaces: /^tab[A-Z]/,
};

const boldNames = (text) => [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1].replace(/\s+/g, " "));
// The texts whose keys match. A count in brackets at the end of a message, as in "Fix all ($1)", is not
// written in the guide.
const messageTexts = (language, keys) => new Set(Object.entries(JSON.parse(read(`src/_locales/${language}/messages.json`)))
  .filter(([key]) => keys.test(key))
  .flatMap(([, { message }]) => [message, message.replace(/ \(\$\w+\$?\)$/, "")]));

for (const language of LANGUAGES) {
  test(`guide ${language}: every bold name is a text of the window it is said to be in`, () => {
    const wrong = [];
    let count = 0;
    for (const [id, part] of sections(guides[language])) {
      assert.ok(MESSAGES[id], `no messages named for the section ${id}`);
      const texts = messageTexts(language, MESSAGES[id]), names = boldNames(part);
      count += names.length;
      wrong.push(...names.filter((name) => !texts.has(name)).map((name) => `${id}: ${name}`));
    }
    assert.ok(count > 150, `${count} bold names`);
    assert.deepEqual(wrong, []);
  });

  test(`guide ${language}: a way through the panel starts at a tab, and every tab is named`, () => {
    const tabs = messageTexts(language, /^tab[A-Z]/), text = guides[language];
    const first = [...text.matchAll(/(?<!>\s+)\*\*([^*]+)\*\*(?=\s+>)/g)].map((m) => m[1]);
    assert.ok(first.length > 8, `${first.length} ways`);
    assert.deepEqual(first.filter((name) => !tabs.has(name)), []);
    const named = boldNames(sections(text).find(([id]) => id === "start")[1]);
    assert.deepEqual([...tabs].filter((name) => !named.includes(name)), []);
  });
}

// ---- keys ----
const KEY = /(?<![\w+])(?:(?:Ctrl|Alt|Shift)\+)+(?:F\d{1,2}|Tab|Enter|[A-Z0-9](?![a-z]))|(?<![\w+])(?:F\d{1,2}|Escape|Enter|Tab|Backspace|Space)\b/g;
// Greek has a name of its own for the space bar.
const keys = (text) => [...new Set(text.replace(/πλήκτρο\s+διαστήματος/g, "Space").match(KEY))].sort();

// Keys that are no shortcut of the manifest and are not in src/compose/main.js: for each section that
// names one, the file that handles it there and what stands in it. null: a key of the mail program itself.
const LIST = "src/compose/list-keys.js", MENTION = "src/compose/mention.js", SOURCE = "src/ui/source/source.js";
const TABLE = "src/ui/table/page.js";
const ELSEWHERE = {
  "Ctrl+B": null,
  "Ctrl+I": null,
  "Ctrl+U": null,
  "Ctrl+V": null,
  "Ctrl+Z": null,
  "Ctrl+Y": { tables: [TABLE, 'key === "y"'] },
  "Ctrl+F": { source: [SOURCE, 'letter("f")'] },
  "Ctrl+G": { source: [SOURCE, 'letter("g")'] },
  "Ctrl+H": { source: [SOURCE, 'letter("h")'] },
  "Shift+F10": { styles: ["src/ui/panel/styles-tab.js", '"F10"'] },
  "Shift+Tab": { lists: [LIST, 'key === "Tab"'] },
  Tab: { lists: [LIST, 'key === "Tab"'], mentions: [MENTION, "Tab: takeSelected"], source: ["src/ui/source/editor.js", 'event.key === "Tab"'] },
  Enter: {
    styles: ["src/compose/style-keys.js", 'key === "Enter" && !held'],
    lists: [LIST, 'key === "Enter"'],
    mentions: [MENTION, "Enter: takeSelected"],
    different: [LIST, 'key === "Enter"'],
  },
  Backspace: { lists: [LIST, 'key === "Backspace"'], mentions: [MENTION, 'event.key === "Backspace"'] },
  Escape: {
    pictures: ["src/ui/picture/picture.js", 'key === "escape"'],
    painter: ["src/compose/painter.js", 'event.key === "Escape"'],
    mentions: [MENTION, "Escape: () =>"],
    source: ["src/ui/source/editor.js", 'event.key !== "Escape"'],
  },
  Space: { pictures: ["src/ui/picture/picture.js", 'event.key === " "'] },
  F2: { quickparts: ["src/ui/library/library.js", "F2:"] },
  F3: { quickparts: ["src/compose/library-window.js", 'event.key !== "F3"'], source: [SOURCE, 'event.key === "F3"'] },
};

const commands = Object.values(JSON.parse(read("src/manifest.json")).commands)
  .flatMap((command) => Object.values(command.suggested_key ?? {}));
const main = read("src/compose/main.js");

test("every key the guides name is handled where they name it", () => {
  const seen = new Set(), wrong = [];
  for (const language of LANGUAGES) {
    for (const [id, part] of sections(guides[language])) {
      for (const key of keys(part)) {
        if (!(key in ELSEWHERE)) {
          if (!commands.includes(key) && !main.includes(key)) wrong.push(`${language} ${id}: ${key} is not defined`);
          continue;
        }
        seen.add(ELSEWHERE[key] ? `${key} ${id}` : key);
        if (!ELSEWHERE[key]) continue;
        const [file, text] = ELSEWHERE[key][id] ?? [];
        if (!file) wrong.push(`${language} ${id}: no file is named for ${key}`);
        else if (!read(file).includes(text)) wrong.push(`${language} ${id}: ${key} is not handled in ${file}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  const listed = Object.entries(ELSEWHERE).flatMap(([key, where]) => (where ? Object.keys(where).map((id) => `${key} ${id}`) : [key]));
  assert.deepEqual(listed.filter((entry) => !seen.has(entry)), [], "a key no guide names there");
});

test("the list of keys and the guides name the same keys", () => {
  assert.deepEqual(keys(read("docs/keys.md")), keys(guides.en));
});

test("the guides name the same keys in the same sections", () => {
  const named = (language) => sections(guides[language]).map(([id, part]) => [id, keys(part)]);
  assert.deepEqual(named("el"), named("en"));
});
