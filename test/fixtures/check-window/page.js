/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the tests of the window need: the texts, a compose tab that answers as docs/check-window.md
// says (with the real engines on a message in jsdom), and the page itself in jsdom.

import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

import "../../../src/engine/css-text.js";
import "../../../src/engine/output-rules.js";
import "../../../src/engine/island.js";
import "../../../src/engine/list.js";
import "../../../src/engine/table-model.js";
import "../../../src/engine/table.js";
import "../../../src/engine/picture.js";
import "../../../src/engine/check.js";
import "../../../src/engine/check-report.js";

const { CS } = globalThis;
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
export const en = JSON.parse(read("./messages.en.json"));
export const el = JSON.parse(read("./messages.el.json"));

export const lookup = (table) => (name, ...subs) => (table[name]?.message ?? "")
  .replace(/\$(\d)/g, (all, n) => String(subs[n - 1] ?? ""));

// A message with findings of every weight, quoted text and a signature.
export const MESSAGE = [
  "<p style=\"color: rgb(1, 2, 3)\">Καλημέρα κ. Παπαδόπουλε</p>",
  "<p><span style=\"font-size: 14px\">Πρόταση</span></p>",
  "<p><span style=\"font-size: 16px\">Δεύτερη</span></p>",
  "<p style=\"line-height: 18pt\">Exact</p>",
  "<p><a href=\"file:///tmp/offer.pdf\">offer</a></p>",
  "<p><img src=\"data:image/png;base64,iVBORw0KGgo=\"></p>",
  "<blockquote type=\"cite\"><p style=\"color: red\">quoted</p></blockquote>",
  "<div class=\"moz-signature\"><p style=\"color: red\">Signature</p></div>",
].join("");

// The compose tab. Items are sent as plain data; the fixes stay here.
export function composeTab(html = MESSAGE) {
  const { window } = new JSDOM(`<!doctype html><body>${html}</body>`);
  const { body } = window.document;
  let last = null, serial = 0;
  const snapshot = () => body.innerHTML;
  const report = () => {
    const built = CS.checkReport.build(body);
    serial += 1;
    last = { token: `t${serial}`, html: snapshot(), items: built.items, elements: built.items.map((i) => elementAt(i.path)) };
    return { ok: true, token: last.token, items: structuredClone(built.items), counts: built.counts };
  };
  const elementAt = (path) => path.reduce((node, index) => node?.childNodes[index], body);
  const stillOffered = (item, element) => elementAt(item.path) === element
    && CS.checkReport.build(body).items.some((other) => JSON.stringify(other.fix) === JSON.stringify(item.fix));
  const isWanted = (item) => (other) => other.fix && (item ? other.id === item.id : other.fix.needs === null);
  const measuredFor = (fix) => (fix.needs === "size" ? { width: 40, height: 30 } : undefined);

  const tab = {
    body,
    log: [],
    selected: null,
    // Set by a test: an answer, or a function of the message, instead of what the tab would say.
    override: null,
    answer(message) {
      tab.log.push(message);
      if (tab.override) {
        const given = typeof tab.override === "function" ? tab.override(message) : tab.override;
        if (given !== "pass") return given;
      }
      if (message.cs === "checkWin.read") return report();
      if (!last || message.token !== last.token) return { ok: false, error: "changed", possible: false };
      const item = message.index === undefined ? null : last.items[message.index];
      const changed = snapshot() !== last.html;
      if (message.cs === "checkWin.show") {
        const element = last.elements[message.index];
        if (!body.contains(element)) return { ok: false, error: "changed", possible: false };
        tab.selected = element;
        return { ok: true };
      }
      if (changed && !message.force) {
        if (message.cs === "checkWin.fix") return { ok: false, error: "changed", possible: stillOffered(item, last.elements[message.index]) };
        const now = CS.checkReport.build(body).items.filter(isWanted(item));
        const unseen = now.filter((other) => !last.items.some((o, i) => o.id === other.id && last.elements[i] === elementAt(other.path))).length;
        return { ok: false, error: "changed", possible: now.length > 0, unseen };
      }
      const copy = body.cloneNode(true);
      let fixed = 0, left = 0, refusal = null;
      if (message.cs === "checkWin.fix") {
        const done = CS.checkReport.applyFix(copy, item.fix, measuredFor(item.fix));
        if (done.ok) fixed = 1;
        else refusal = done.key;
      } else {
        const wanted = isWanted(item);
        const failed = new Set();
        for (let turn = 0; turn < 1000; turn += 1) {
          const next = CS.checkReport.build(copy).items.find((o) => wanted(o) && !failed.has(JSON.stringify(o.fix)));
          if (!next) break;
          const done = CS.checkReport.applyFix(copy, next.fix, measuredFor(next.fix));
          if (done.ok) fixed += 1;
          failed.add(JSON.stringify(next.fix));
          if (!done.ok) {
            left += 1;
            refusal = done.key;
          }
        }
      }
      if (fixed === 0) return { ok: false, error: "refused", key: refusal ?? "checkReportFixStale" };
      body.replaceChildren(...copy.childNodes);
      return { ...report(), steps: 1, fixed, left };
    },
  };
  return tab;
}

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

let loaded = 0;
// The real HTML file with its scripts, in jsdom, with a fake messenger.
export async function openPage(tab, { language = "en", search = "?tab=7", send } = {}) {
  const html = read("../../../src/ui/check/check.html");
  const dom = new JSDOM(html, { url: `https://extension.invalid/ui/check/check.html${search}` });
  const { window } = dom;
  const state = { window, document: window.document, closed: 0, listeners: [], sent: [], removed: [] };
  window.close = () => { state.closed += 1; };
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.location = window.location;
  globalThis.messenger = {
    i18n: { getMessage: (name, subs = []) => lookup(language === "el" ? el : en)(name, ...subs), getUILanguage: () => language },
    runtime: { getURL: (path) => path, onMessage: { addListener: (f) => state.listeners.push(f) } },
    storage: { local: { get: async () => ({}) }, session: { remove: async (name) => { state.removed.push(name); } } },
    tabs: {
      sendMessage: async (id, message) => {
        state.sent.push([id, message]);
        return send ? send(message) : tab.answer(message);
      },
    },
  };
  globalThis.browser = globalThis.messenger;
  loaded += 1;
  for (const script of window.document.querySelectorAll("script[src]")) {
    await import(`../../../src/ui/check/${script.getAttribute("src")}?page=${loaded}`);
  }
  await tick(20);
  return state;
}
