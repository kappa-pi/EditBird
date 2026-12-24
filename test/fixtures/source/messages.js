/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The engine under jsdom, and a fixed-seed maker of message bodies for the source view tests.
// All content is invented.

import { JSDOM } from "jsdom";
import "../../../src/vendor/purify.min.js";
import "../../../src/engine/css-text.js";
import "../../../src/engine/sanitize.js";
import "../../../src/engine/output-rules.js";
import "../../../src/engine/island.js";
import "../../../src/engine/source.js";

export const { CS } = globalThis;
export const { window } = new JSDOM("");
export const doc = window.document;
export const BLOCK = /^(address|blockquote|body|caption|center|col|colgroup|dd|div|dl|dt|h[1-6]|hr|li|ol|p|pre|table|tbody|td|tfoot|th|thead|tr|ul)$/;

// The body of a message with this content.
export function body(html) {
  return new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;
}

export function generator(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { int, pick, chance: (p) => next() < p };
}

const WORDS = ["Καλημέρα", "σχέδιο", "beam", "level", "τομή", "a<b", "R&D", "&amp;", "50%", "x > y", "\"q\"",
  "end.", "\u00a0", "…", "fold", "[1]", "漢字"];
const GAPS = [" ", " ", " ", "  ", "\n", "\r\n", " \n  ", "\t", ""];
const WHITE = ["\n", " ", "\n  ", "\n\n", "\t"];
const PNG = `data:image/png;base64,${"iVBORw0KGgo".repeat(40)}`;

function make(rng, serial) {
  const el = (name, attrs = {}, ...children) => {
    const node = doc.createElement(name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.append(...children);
    return node;
  };
  const words = () => {
    let s = rng.chance(0.2) ? rng.pick(GAPS) : "";
    for (let i = rng.int(1, 5); i > 0; i -= 1) s += rng.pick(WORDS) + rng.pick(GAPS);
    return doc.createTextNode(s);
  };
  // a word that stands in the message once
  const mark = () => doc.createTextNode(`w${(serial.n += 1)}.`);

  const inline = (depth = 0) => {
    switch (rng.int(0, depth > 2 ? 3 : 12)) {
      case 0: case 1: case 2: return words();
      case 3: return mark();
      case 4: return el(rng.pick(["b", "i", "u", "em", "strong", "sup"]), {}, inline(depth + 1), inline(depth + 1));
      case 5: return el("span", { style: rng.pick(["color: #1f3864", "font-size:11.0pt;\nfont-family:'Times New Roman'", "mso-fareast-language:EN-US"]) }, inline(depth + 1));
      case 6: return el("br");
      case 7: return el("a", { href: "https://example.com/a?b=1&c=2" }, words());
      case 8: return el("o:p", {}, rng.chance(0.5) ? "\u00a0" : "");
      case 9: return doc.createComment(rng.pick(["[if gte mso 9]><xml></xml><![endif]", " note ", "x"]));
      case 10: return el("img", { src: rng.chance(0.5) ? PNG : "cid:part1@example.com", width: "1", height: "1" });
      case 11: return doc.createTextNode(rng.pick(WHITE));
      default: return el("span", { class: "Apple-converted-space", title: rng.chance(0.1) ? "t".repeat(1100) : "a\nb" }, words());
    }
  };
  const inlines = () => Array.from({ length: rng.int(1, 5) }, () => inline());
  // white space between blocks, as editors and other programs leave it
  const spaced = (nodes) => nodes.flatMap((n) => (rng.chance(0.3) ? [doc.createTextNode(rng.pick(WHITE)), n] : [n]));

  const block = (depth = 0) => {
    switch (rng.int(0, depth > 2 ? 2 : 9)) {
      case 0: return el("p", rng.chance(0.4) ? { class: "MsoNormal", style: "margin-top: 0pt" } : {}, ...inlines(), mark());
      case 1: return el(rng.pick(["p", "h2", "div"]), {}, ...inlines(), mark());
      case 2: return el("p", {}, mark(), el("br"));
      case 3: return el("div", {}, ...spaced([mark(), block(depth + 1), ...inlines(), block(depth + 1)]));
      case 4: {
        const item = () => el("li", {}, mark(), ...(rng.chance(0.3) ? spaced([block(depth + 2)]) : inlines()));
        return el(rng.pick(["ul", "ol"]), {}, ...spaced([item(), item()]));
      }
      case 5: {
        const cell = () => el(rng.pick(["td", "th"]), { width: "100", valign: "top" },
          ...(rng.chance(0.4) ? spaced([block(depth + 1), block(depth + 1)]) : [mark(), ...inlines()]));
        const row = () => el("tr", {}, ...spaced([cell(), cell()]));
        return el("table", { border: "1", cellspacing: "0" }, ...spaced([el("tbody", {}, ...spaced([row(), row()]))]));
      }
      case 6: return el("pre", {}, `${rng.pick(["", "\n", "\n\n", "  "])}`, mark(), "\n\t a  b \n", el("b", {}, " x\n"), rng.pick(["", "\n"]));
      case 7: return el("blockquote", {}, ...spaced([block(depth + 1), block(depth + 1)]));
      case 8: return el("div", { style: "white-space: pre-wrap" }, "  ", mark(), "\n  y  ");
      default: return el("center", {}, el("hr"), mark(), rng.chance(0.5) ? el("hr") : el("br"), ...inlines());
    }
  };
  return { el, block, inlines, mark, spaced };
}

// A message body: blocks and loose lines. With fences: a quote with its prefix and a signature.
export function message(rng, options = {}) {
  const serial = { n: 0 };
  const { el, block, inlines, mark, spaced } = make(rng, serial);
  const own = () => {
    const out = [];
    for (let i = rng.int(1, 5); i > 0; i -= 1) {
      if (rng.chance(0.2)) out.push(mark(), ...inlines(), el("br"));
      else out.push(block());
    }
    if (rng.chance(0.2)) out.push(doc.createComment("end"));
    return out;
  };
  const root = body("");
  root.append(...spaced(own()));
  if (options.fences) {
    const quote = el("blockquote", { type: "cite", cite: "mid:1@example.com" });
    const style = el("style", { type: "text/css" });
    style.textContent = `@scope {\n  p.MsoNormal { margin: 0cm; }\n}${"/* long */".repeat(rng.pick([0, 200]))}`;
    quote.append(style, "\n", el("p", { class: "MsoNormal" }, "quoted ", mark()),
      el("img", { src: PNG, "moz-do-not-send": "true" }));
    root.append(...spaced([el("div", { class: "moz-cite-prefix" }, "Someone wrote:", el("br")), quote]));
    root.append(...spaced([el("p", {}, "below ", mark()), ...own()]));
    root.append(...spaced([el("div", { class: "moz-signature" }, "-- ", el("br"), "A. Writer")]));
  }
  root.normalize();
  return root;
}
