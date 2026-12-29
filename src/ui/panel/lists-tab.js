/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The "Lists" page of the panel: bullets and numbering with their kinds, the level, the number a
// list starts with, multi-level schemes and legal numbering. The compose window answers {cs: "lists"}
// with what is at the selection.
//   listsTab({h, button, word, run, row, number, list, labelled, refuse})  the elements of the page
//   showLists(tab, send, set, choose)                                        brings it up to date

const BULLETS = [["disc", "listDisc"], ["circle", "listCircle"], ["square", "listSquare"], ["dash", "listDash"]];
// The kinds of numbers are written as they look, in every language.
const NUMBERS = [["decimal", "1. 2. 3."], ["lower-alpha", "a. b. c."], ["upper-alpha", "A. B. C."],
  ["lower-roman", "i. ii. iii."], ["upper-roman", "I. II. III."], ["lower-greek", "\u03b1. \u03b2. \u03b3."]];
const LEGAL = [["1.1.1.", "1.  1.1.  1.1.1."], ["1.1.1", "1  1.1  1.1.1"], ["article", "legalArticle"]];

const $ = (id) => document.getElementById(id);
const whole = (text) => (/^\s*\d{1,6}\s*$/.test(text) ? Number(text) : null);

export function listsTab({ h, button, word, run, row, number, list, labelled, refuse }) {
  const say = (id, name, onclick, more) => button(id, name, word(name), onclick, more);
  const options = [["", ""], ...BULLETS.map(([value, name]) => [value, null, name]), ...NUMBERS];
  const start = number("list-start", "listStart", (value, how) => {
    const n = whole(String(value));
    if (n === null) refuse();
    else run("list.start", { start: n }, how);
  });
  // "Level" and the number, there while the caret has one
  const level = (id) => h("span", { class: "pair caption", hidden: "" }, h("span", { "data-i18n": "listLevel" }), h("span", { id }));
  const scheme = list("legal-scheme", "legalScheme",
    LEGAL.map(([value, text]) => (value === "article" ? [value, null, text] : [value, text])));
  return [
    row("groupLists",
      say("list-bullets", "listBullets", () => run("list.bullets"), { "aria-pressed": "false" }),
      say("list-numbers", "listNumbers", () => run("list.numbers"), { "aria-pressed": "false" })),
    h("div", { class: "row" }, labelled("listType", list("list-type", "listType", options,
      (select) => { if (select.value) run("list.type", { style: select.value }); }))),
    row("listLevel",
      say("list-outdent", "listOutdent", () => run("list.outdent")),
      say("list-indent", "listIndent", () => run("list.indent")),
      level("list-level")),
    h("div", { class: "row" }, labelled("listStart", start)),
    row("listStart",
      say("list-restart", "listRestart", () => run("list.restart")),
      say("list-continue", "listContinue", () => run("list.continue"))),
    h("fieldset", {}, h("legend", { "data-i18n": "listScheme" }),
      row("listScheme",
        say("scheme-numbers", "listSchemeNumbers", () => run("list.scheme", { scheme: "numbers" })),
        say("scheme-bullets", "listSchemeBullets", () => run("list.scheme", { scheme: "bullets" })))),
    h("fieldset", {}, h("legend", { "data-i18n": "groupLegal" }),
      h("div", { class: "row" }, labelled("legalScheme", scheme),
        say("legal-apply", "legalApply", () => run("legal.apply", { scheme: $("legal-scheme").value }))),
      row("listLevel",
        say("legal-out", "listOutdent", () => run("legal.level", { by: -1 })),
        say("legal-in", "listIndent", () => run("legal.level", { by: 1 })),
        level("legal-level")),
      row("groupLegal",
        say("legal-renumber", "legalRenumber", () => run("legal.renumber")),
        say("legal-remove", "legalRemove", () => run("legal.remove")))),
  ];
}

export async function showLists(tab, send, set, choose) {
  const element = $("list-bullets");
  if (!element || element.closest("[role=tabpanel]").hidden) return;
  const state = tab ? await send(tab, { cs: "lists" }).catch(() => null) : null;
  if (!state) return;
  element.setAttribute("aria-pressed", String(state.kind === "bullet"));
  $("list-numbers").setAttribute("aria-pressed", String(state.kind === "number"));
  choose("list-type", state.style ?? "");
  set("list-start", state.start === null ? "" : String(state.start));
  const level = (id, text) => {
    $(id).textContent = text;
    $(id).parentNode.hidden = !text;
  };
  level("list-level", state.level === null ? "" : String(state.level));
  level("legal-level", state.legal ? `${state.legal.number}  (${state.legal.level})` : "");
}
