/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The table as the window shows it: a cleaned copy that loads nothing. Pictures that are not
// written into the message become a box with their size and address; links go nowhere. The
// window's own copy, and so what Apply sends, is not touched. Needs engine/sanitize.js and
// engine/table-model.js.

import { hiddenCells } from "./state.js";

const RASTER = /^\s*data:image\/(png|jpeg|jpg|gif|bmp|webp)[;,]/i;
const PARTS = "caption, colgroup, col, thead, tbody, tfoot, tr, td, th";
// Elements that could load or act, should one pass the sanitiser.
const GONE = "script, style, link, meta, base, iframe, frame, object, embed, source, track, video, "
  + "audio, svg, math, form, input, button, select, textarea, map, area";
// Elements that move or fold what is in them: only that stays.
const FOLDING = "details, summary, marquee, dialog";
// Lengths that follow the window: a cell could cover the page.
const OF_THE_WINDOW = /\d\s*(?:[sld]?v(?:w|h|min|max|i|b)|cq(?:w|h|min|max|i|b))\b/i;
// The element of the page that says what is hidden.
export const HIDDEN_NOTE = "hidden-note";
// Attributes that load, navigate, or could meet the page's own names and style rules.
const DROPPED = new Set(["srcset", "background", "poster", "cite", "action", "formaction",
  "longdesc", "usemap", "ping", "xlink:href", "id", "name", "class", "tabindex", "contenteditable",
  "autofocus", "accesskey", "role", "draggable", "popover", "popovertarget", "for", "is"]);
const MOST_ADDRESS = 300;

// A line break at the start of a <pre> is dropped each time its HTML is read again: the empty lines
// there would not be seen. As <br> they stay.
function keepFirstLines(table) {
  for (const pre of table.querySelectorAll("pre")) {
    const first = pre.firstChild;
    const lead = first?.nodeType === 3 ? /^[\r\n]+/.exec(first.data)?.[0] : null;
    if (!lead) continue;
    first.data = first.data.slice(lead.length);
    const lines = lead.replace(/\r\n/g, "\n").length;
    pre.prepend(...Array.from({ length: lines }, () => pre.ownerDocument.createElement("br")));
  }
}

export function displayTable(window, table) {
  const hidden = hiddenCells(globalThis.CS.tableModel.read(table));
  const copy = table.cloneNode(true);
  for (const img of copy.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (RASTER.test(src)) continue;
    img.setAttribute("title", src.slice(0, MOST_ADDRESS));
    img.removeAttribute("src");
    img.removeAttribute("srcset");
  }
  // A hidden row or cell stays in the grid: the heads and the selection count it.
  for (const el of [copy, ...copy.querySelectorAll(PARTS)]) {
    el.removeAttribute("hidden");
    const style = el.getAttribute("style");
    if (style && /display|visibility/i.test(style)) {
      el.setAttribute("style",
        globalThis.CS.cssText.setProps(style, { display: null, visibility: null }));
    }
  }
  keepFirstLines(copy);
  const { html } = globalThis.CS.sanitize.clean(copy.outerHTML, { window });
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  const out = doc.body.querySelector("table");
  if (!out) return null;
  for (const el of out.querySelectorAll(GONE)) el.remove();
  for (const el of out.querySelectorAll(FOLDING)) el.replaceWith(...el.childNodes);
  for (const el of [out, ...out.querySelectorAll("*")]) {
    const picture = el.localName === "img" && RASTER.test(el.getAttribute("src") ?? "");
    if (el.hasAttribute("href")) {
      el.setAttribute("title", el.getAttribute("href").slice(0, MOST_ADDRESS));
      el.removeAttribute("href");
    }
    for (const { name } of Array.from(el.attributes)) {
      if (DROPPED.has(name) || /^(on|data-|aria-)/.test(name) || (name === "src" && !picture)) {
        el.removeAttribute(name);
      }
    }
    const style = el.getAttribute("style") ?? "";
    if (/url\(|image-set|@import/i.test(style)) el.removeAttribute("style");
    else if (OF_THE_WINDOW.test(style)) {
      const { parseDecls, serializeDecls } = globalThis.CS.cssText;
      el.setAttribute("style", serializeDecls(parseDecls(style).filter((d) => !OF_THE_WINDOW.test(d.value))));
    }
  }
  for (const img of out.querySelectorAll("img:not([src])")) {
    const box = doc.createElement("span");
    box.setAttribute("class", "tw-picture");
    const width = parseInt(img.getAttribute("width"), 10);
    const height = parseInt(img.getAttribute("height"), 10);
    const size = width > 0 && height > 0 ? `${width} \u00d7 ${height}` : "";
    box.textContent = `\u25a3 ${[size, img.getAttribute("title")].filter(Boolean).join(" ")}`;
    if (size) box.setAttribute("style", `width: ${width}px; min-height: ${height}px`);
    img.replaceWith(box);
  }
  // What the message does not show is seen here, marked.
  globalThis.CS.tableModel.read(out).cells.forEach((c, i) => {
    if (!c.el || !hidden[i]) return;
    c.el.setAttribute("class", "tw-hidden");
    c.el.setAttribute("aria-describedby", HIDDEN_NOTE);
  });
  return window.document.importNode(out, true);
}
