/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.ground: text on a fill in a dark editor. The dark editor of the mail program gives text without a
// colour of its own a light one. On a pale fill (a box, a highlight, a shaded cell) nobody can read
// that, and the reader's program shows it in black. This shows it in black here too.
//
// The message is not changed. A style sheet of the add-on does it (origin "user", put in by the
// background page, {cs: "ground", css, old}); it is not in the document, so it is neither stored nor sent.
// A window has one such sheet: a new one takes the place of the old one.
// Every colour the message states, on the fill or outside it, wins: a user sheet gives way to it on the
// same element, and a colour that is inherited is changed only when it is exactly the editor's own.
// Fills are found in style and bgcolor attributes. Those of a style sheet in the message are not.
(function (CS) {
  "use strict";
  const LIGHT = [249, 249, 250]; // the text of the mail program's dark editor
  // Shown instead. Not quite black, so that it is told from a black the message states.
  const INK = [1, 1, 1];
  const MOST = 4000; // characters of an attribute; longer ones hold pictures

  // [red, green, blue, alpha] of a computed colour, 0 to 255 and 0 to 1; null for another notation.
  function channels(text) {
    const m = /^(rgba?|color)\((srgb )?([^()]*)\)$/.exec(String(text ?? ""));
    if (!m || (m[1] === "color") !== !!m[2]) return null;
    const parts = m[3].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) return null;
    return [...parts.slice(0, 3).map((v) => Math.round(m[2] ? v * 255 : v)), parts[3] ?? 1];
  }
  const same = (a, b) => [0, 1, 2].every((i) => a[i] === b[i]);

  const linear = (v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  // "pale" when black reads better on the fill than the editor's text does, else "dark"; null for no fill.
  function kindOf(fill, page, text = LIGHT) {
    if (!fill || !fill[3]) return null;
    const seen = [0, 1, 2].map((i) => fill[i] * fill[3] + page[i] * (1 - fill[3]));
    return contrast(INK, seen) >= contrast(text, seen) ? "pale" : "dark";
  }

  // The inherited colour, or `to` when that is exactly `from`.
  function swapped(from, to) {
    const off = ["r", "g", "b"].map((c, i) => `max(${c} - ${from[i]}, ${from[i]} - ${c})`).join(" + ");
    return `rgb(from currentcolor ${["r", "g", "b"].map((c, i) => `calc(${to[i]} + (${c} - ${to[i]}) * min(1, ${off}))`).join(" ")})`;
  }
  const quoted = (value) => `"${value.replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
  // The elements that have these two attributes; ":where" so that the order of the rules does not count.
  const selector = (style, bgcolor) => `:where(${[["style", style], ["bgcolor", bgcolor]]
    .map(([name, value]) => (value === null ? `:not([${name}])` : `[${name}=${quoted(value)}]`)).join("")})`;

  // The style sheet for fills [{kind, style, bgcolor, inherits, body}]. Links have a colour for light and
  // one for dark. inherits: the element says "color: inherit" or the like, which would win. body: the fill
  // is that of the page, whose colour is the editor's own and nobody else's.
  // Mail has no doctype, and there a table takes the text colour of the body, not of what it stands in,
  // and no user sheet changes that. So the parts of a table look at what they get from it once more.
  function sheet(fills, text = LIGHT) {
    const rule = (kind, inherits, from, to, scheme) => {
      const list = fills.filter((f) => !f.body && f.kind === kind && !!f.inherits === inherits).map((f) => selector(f.style, f.bgcolor));
      return list.length ? `${list.join(",\n")} { color: ${swapped(from, to)}${inherits ? " !important" : ""}; --editbird-ground: ${scheme}; --editbird-part: ${kind === "pale" ? swapped(from, to) : "currentcolor"}; }\n` : "";
    };
    const rules = [false, true].map((inherits) => rule("pale", inherits, text, INK, "light") + rule("dark", inherits, INK, text, "light dark")).join("");
    const parts = rules ? ":is(caption, colgroup, thead, tbody, tfoot) { color: var(--editbird-part, inherit); }\n" : "";
    const body = fills.filter((f) => f.body && f.kind === "pale")
      .map((f) => `body:not([text])${selector(f.style, f.bgcolor)} { color: rgb(${INK.join(", ")}) !important; --editbird-ground: light; }\n`).join("");
    return `@media (prefers-color-scheme: dark) {\na { color-scheme: var(--editbird-ground, light dark) !important; }\n${body}${rules}${parts}}`;
  }

  let text = LIGHT; // the editor's own, as it is in this window
  // A computed text colour as it is without this sheet: "rgb(r, g, b)", the page's own for INK. On a pale
  // page INK is the page's own, and what is shown in the editor's light colour has none of its own.
  function plain(color, page) {
    const c = channels(color), own = channels(page);
    if (!c || c[3] !== 1) return color;
    return same(c, INK) || (own && same(own, INK) && same(c, text)) ? page : `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  CS.ground = { channels, kindOf, sheet, plain };
  if (typeof document === "undefined" || typeof browser === "undefined" || CS.groundWatching) return;
  CS.groundWatching = true;

  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const INHERITS = /^(inherit|currentcolor|unset)$/i;
  let known = new Map(); // the pairs of attributes the message has: the fill of each, null for none
  let put = null; // the sheet that is in the window
  let asked = false, again = false, due = false;

  // The elements that may have a fill; the body only when it states no colour for its text.
  function filled() {
    const body = document.body, own = body.style.color;
    const states = body.hasAttribute("text") || (own && !INHERITS.test(own));
    return [...(states ? [] : [body]), ...body.querySelectorAll('[style*="background" i], [bgcolor]')];
  }

  function look() {
    due = false;
    if (!dark.matches || !document.body) return;
    if (asked) {
      again = true;
      return;
    }
    const own = getComputedStyle(document.body), now = channels(own.color), page = channels(own.backgroundColor);
    const stated = !!(document.body.style.color || document.body.getAttribute("text"));
    // the dark message mode can be switched off and on while the window is open
    if (!stated && now && page?.[3] === 1 && luminance(now) > luminance(page) && !same(now, text)) {
      text = now;
      known.clear();
    }
    const found = new Map();
    let fresh = false;
    for (const el of filled()) {
      const body = el === document.body, style = el.getAttribute("style"), bgcolor = el.getAttribute("bgcolor");
      const key = JSON.stringify(body ? [style, bgcolor, "body"] : [style, bgcolor]);
      if (found.has(key) || key.length > MOST) continue;
      let fill = known.get(key);
      if (fill === undefined) {
        const kind = kindOf(channels(getComputedStyle(el).backgroundColor), page?.[3] === 1 && !body ? page : [42, 42, 46], text);
        fill = kind && { kind, style, bgcolor, body, inherits: INHERITS.test(el.style.color) };
        fresh ||= !!fill;
      }
      found.set(key, fill);
    }
    // what is no longer in the message leaves the sheet with the next one
    known = found;
    if (!fresh) return;
    const css = sheet([...known.values()].filter(Boolean), text), old = put;
    if (css === old) return;
    asked = true;
    browser.runtime.sendMessage({ cs: "ground", css, old }).then(() => { put = css; }, (e) => {
      // tried again at the next change
      known.clear();
      console.error(e);
    }).finally(() => {
      asked = false;
      if (again) soon();
      again = false;
    });
  }
  // Once for a frame, however many changes there are in it.
  function soon() {
    if (due) return;
    due = true;
    requestAnimationFrame(look);
  }

  new MutationObserver((records) => {
    if (records.some((r) => r.type === "attributes" || [...r.addedNodes].some((n) => n.nodeType === 1))) soon();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "bgcolor", "text"] });
  dark.addEventListener("change", look);
  look();
})((globalThis.CS = globalThis.CS || {}));
