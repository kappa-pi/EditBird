/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Where the tabs and groups of the panel stand, after the Home, Insert and Review tabs of an office
// ribbon (docs/ui.md). The pages are built group by group in panel.js; this puts the groups in place.
// A control that is moved keeps its id and what it does.

// Home first (Format text, Styles, Lists), then Insert, then the tab of the picture at the caret.
const ORDER = ["text", "styles", "lists", "insert", "picture"];
export const orderTabs = (tabs) => tabs.sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b));

export function arrange({ h, row }) {
  const $ = (id) => document.getElementById(id);
  const text = $("page-text");
  const group = (name, legend, ...children) => h("fieldset", { "data-group": name },
    h("legend", { "data-i18n": legend }), ...children);

  // Clipboard, first on Format text: the painter beside the two rows of paste.
  const paste = $("paste-next-keep").closest("fieldset");
  const painter = $("painter");
  painter.tabIndex = 0; // it leaves its row of buttons, and with it that row's one tab stop
  text.prepend(group("clipboard", "groupClipboard",
    h("div", { class: "clip" }, painter, ...paste.querySelectorAll(":scope > .row"))));
  paste.remove();

  // Review, last on Format text: what looks over the message as a whole.
  const check = $("check-window"), source = $("source-window");
  const old = [check.closest("[data-group=check]"), source.closest("fieldset")];
  // One row under a line, without a heading: with one the tab and a notice do not fit the popup.
  text.append(h("div", { "data-group": "review" }, row("groupReview", check, source)));
  for (const element of old) element.remove();

  // The formatting of the whole message goes with the styles.
  $("page-styles").append($("all-apply").closest("fieldset"));

  // Table first on Insert.
  $("page-insert").prepend($("table-window").closest("fieldset"));

  // The row of tabs has a name for a screen reader.
  document.querySelector("[role=tablist]").dataset.i18nLabel = "panelTabs";

  if (document.body.dataset.pinned !== undefined) closeOnEscape();
}

// The pinned window closes with Escape, like every window of the add-on; the popup does so by itself.
// Not while Escape has something nearer to do: puts back what was typed or browsed in a field or a
// list, closes a menu, or ends the format painter. Asked before those act (capture), as they forget.
function closeOnEscape() {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    const at = event.target;
    const putsBack = at.dataset.typed || (at.matches("select") && at.dataset.state !== undefined && at.value !== at.dataset.state);
    const nearer = putsBack || at.closest("[role=menu], [role=dialog], [role=alertdialog]")
      || document.getElementById("painter").getAttribute("aria-pressed") === "true";
    if (!nearer) window.close();
  }, true);
}
