/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The texts of the add-on in the language of the mail program, or in the one chosen in the options.

let chosen = null; // {code, table} of a chosen language

export async function useLanguage(code) {
  if (code !== "en" && code !== "el") {
    chosen = null;
    return;
  }
  const answer = await fetch(messenger.runtime.getURL(`_locales/${code}/messages.json`));
  chosen = { code, table: await answer.json() };
}

export function msg(name, ...subs) {
  const own = chosen?.table[name]?.message;
  if (own !== undefined) return own.replace(/\$(\d)/g, (all, n) => String(subs[n - 1] ?? ""));
  return messenger.i18n.getMessage(name, subs.map(String));
}

// data-i18n: the text of an element; data-i18n-title: its tooltip and accessible name;
// data-i18n-label: its accessible name only.
export function localize(root = document) {
  document.documentElement.lang = chosen?.code ?? messenger.i18n.getUILanguage();
  for (const element of root.querySelectorAll("[data-i18n]")) element.textContent = msg(element.dataset.i18n);
  for (const element of root.querySelectorAll("[data-i18n-title]")) {
    element.title = msg(element.dataset.i18nTitle);
    element.setAttribute("aria-label", element.title);
  }
  for (const element of root.querySelectorAll("[data-i18n-label]")) element.setAttribute("aria-label", msg(element.dataset.i18nLabel));
}
