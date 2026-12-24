/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Shows a block in the page. The HTML is the sanitised one of CS.blocks.toInsert(); it is read in
// a document of its own, which loads nothing, and only what may be shown is copied into the page.
// No remote address stays where the page would load it; all that the HTML would load are answered,
// so that the page can name them. Fields without a value are marked.

import { remoteAddresses } from "./model.js";

const OPEN = "\ue000";
const CLOSE = "\ue001";
const MARKS = /\ue000([^\ue000\ue001]*)\ue001/g;
// Attributes that load, move the keyboard or could be taken for a part of the page.
const DROPPED = ["class", "id", "name", "background", "poster", "srcset", "usemap", "tabindex", "accesskey",
  "autofocus", "contenteditable", "draggable", "target", "popover", "popovertarget", "for", "slot", "is", "part"];
const LOADING = "video, audio, source, track, picture > source, iframe, frame, object, embed, link, meta, base, script, style";

// The HTML of the block with every field filled that has a value, the others marked.
export function previewHtml(block, values, window) {
  const clean = (text) => String(text ?? "").replace(/[\ue000\ue001]/g, "");
  const own = { ...block, html: clean(block.html), text: clean(block.text) };
  const all = new Map(globalThis.CS.fields.list(own.html || own.text, { window }).map(({ name }) => [name, `${OPEN}${name}${CLOSE}`]));
  for (const [name, value] of Object.entries(values ?? {})) all.set(name, clean(value));
  return globalThis.CS.blocks.toInsert(own, Object.fromEntries(all), { window });
}

// A remote or missing picture: a box with its size and its address.
function box(img, label) {
  const span = img.ownerDocument.createElement("span");
  span.setAttribute("data-box", "");
  const size = [img.getAttribute("width"), img.getAttribute("height")];
  const px = size.map((v) => (/^\d{1,4}$/.test(v ?? "") ? `${v}px` : ""));
  if (px[0]) span.style.width = px[0];
  if (px[1]) span.style.minHeight = px[1];
  const sizes = size.every(Boolean) ? `${size[0]} \u00d7 ${size[1]}` : "";
  span.textContent = [label, sizes, img.getAttribute("src") ?? ""].filter(Boolean).join(" \u00b7 ");
  return span;
}

function markFields(root) {
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  const nodes = [];
  while (walker.nextNode()) if (walker.currentNode.data.includes(OPEN)) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = node.data.split(MARKS);
    node.replaceWith(...parts.map((part, i) => {
      if (i % 2 === 0) return part;
      const mark = root.ownerDocument.createElement("mark");
      mark.textContent = `{{${part}}}`;
      return mark;
    }));
  }
}

// Fills the container. { ok, errors, remote }: a content the engine refuses leaves it empty; remote
// are the addresses the content loads when it is read in a mail.
export function showPreview(container, block, values, { window, pictureLabel = "" }) {
  const made = previewHtml(block, values, window);
  if (!made.ok) {
    container.replaceChildren();
    return { ok: false, errors: made.errors, remote: [] };
  }
  const { body } = new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${made.html}`, "text/html");
  const remote = remoteAddresses(body);
  for (const element of body.querySelectorAll(LOADING)) element.remove();
  for (const element of body.querySelectorAll("*")) {
    for (const name of DROPPED) element.removeAttribute(name);
    for (const { name, value } of [...element.attributes]) {
      if (value.includes(OPEN)) element.setAttribute(name, value.replace(MARKS, "{{$1}}"));
      else if (/^on/i.test(name)) element.removeAttribute(name);
    }
    if (element.localName === "a") element.setAttribute("tabindex", "-1");
    if (element.localName !== "img") element.removeAttribute("src");
  }
  for (const img of body.querySelectorAll("img")) {
    if (!/^data:image\//i.test(img.getAttribute("src") ?? "")) img.replaceWith(box(img, pictureLabel));
  }
  markFields(body);
  const page = container.ownerDocument;
  container.replaceChildren(...[...body.childNodes].map((node) => page.importNode(node, true)));
  return { ok: true, errors: [], remote };
}
