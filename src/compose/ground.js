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
// A stated colour that is too dark for the dark page keeps its colour and gets a pale edge round the
// letters, where no fill lies under it.
// Fills are found in style and bgcolor attributes and in the style sheets of the message. A gradient counts
// with all its colours; what a picture shows is not known.
(function (CS) {
  "use strict";
  const LIGHT = [249, 249, 250]; // the text of the mail program's dark editor
  // Shown instead. Not quite black, so that it is told from a black the message states.
  const INK = [1, 1, 1];
  const MOST = 4000; // characters of an attribute; longer ones hold pictures
  const DIM = 3; // text of less contrast than this on the dark page gets the edge
  const EDGE = ["1px", "1px", "2px", "2px"].map((blur) => `0 0 ${blur} rgb(${LIGHT.join(", ")})`).join(", ");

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
  const over = (fill, page) => [0, 1, 2].map((i) => fill[i] * fill[3] + page[i] * (1 - fill[3]));
  // "pale" when black reads better on the fill than the editor's text does, else "dark"; null for no fill.
  // fill: a colour, or the colours of a gradient; there the worst place of each decides.
  function kindOf(fill, page, text = LIGHT) {
    const seen = (Array.isArray(fill?.[0]) ? fill : [fill]).filter((f) => f?.[3]).map((f) => over(f, page));
    if (!seen.length) return null;
    const least = (c) => Math.min(...seen.map((s) => contrast(c, s)));
    return least(INK) >= least(text) ? "pale" : "dark";
  }
  // The colours an element is filled with, from its computed style: those of its gradients on its
  // background colour, else that colour alone; [] for none.
  function layers(color, image) {
    const base = channels(color), stops = /gradient\(/.test(image ?? "") ? image.match(/(?:rgba?|color)\([^()]*\)/g) ?? [] : [];
    const list = stops.map(channels).filter(Boolean);
    if (!list.length) return base?.[3] ? [base] : [];
    return base?.[3] ? list.map((c) => [...over(c, base), c[3] + base[3] * (1 - c[3])]) : list;
  }
  // Whether text of this colour is hard to read on the page and would not be on a white one.
  const dim = (color, page) => !!color && color[3] === 1 && contrast(color, page) < DIM && contrast(color, [255, 255, 255]) > contrast(color, page);

  // The inherited colour, or `to` when that is exactly `from`.
  function swapped(from, to) {
    const off = ["r", "g", "b"].map((c, i) => `max(${c} - ${from[i]}, ${from[i]} - ${c})`).join(" + ");
    return `rgb(from currentcolor ${["r", "g", "b"].map((c, i) => `calc(${to[i]} + (${c} - ${to[i]}) * min(1, ${off}))`).join(" ")})`;
  }
  const quoted = (value) => `"${value.replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
  // The elements that have these attributes; ":where" so that only the order of the rules counts.
  const having = (attributes) => `:where(${Object.entries(attributes)
    .map(([name, value]) => (value === null ? `:not([${name}])` : `[${name}=${quoted(value)}]`)).join("")})`;
  const own = (f) => `${having({ style: f.style, bgcolor: f.bgcolor, ...f.more })}${f.rule ?? ""}`;
  // under: the fills a half-clear one lies on, the outermost first
  const selector = (f) => [...(f.under ?? []).map(own), own(f)].join(" ");

  // The style sheet for fills [{kind, style, bgcolor, more, rule, under, inherits, body, stated}] and stated
  // text colours, kind "dim" or "clear". Links have a colour for light and one for dark. more: further
  // attributes, rule: the selector of a style sheet of the message. inherits: the element says "color:
  // inherit" or the like, which would win. body: the fill is that of the page, whose colour is the editor's
  // own and nobody else's; stated: the page has its own text colour, and only its links are served.
  // A half-clear fill can be pale on one fill and dark on another: those on more fills come later and win.
  // Mail has no doctype, and there a table takes the text colour of the body, not of what it stands in,
  // and no user sheet changes that. So the parts of a table look at what they get from it once more.
  function sheet(fills, text = LIGHT) {
    const named = (kind, more = () => true) => fills.filter((f) => !f.body && f.kind === kind && more(f)).map(selector).join(",\n");
    const dims = named("dim"), clears = dims && named("clear"), bare = dims ? " text-shadow: none; --editbird-edge: none;" : "";
    // a table does not take the colour of what it stands in, so it does not take the edge either
    const edges = dims ? `:where(table)${clears ? `,\n${clears}` : ""} { text-shadow: none; }\n${dims} { text-shadow: var(--editbird-edge, ${EDGE}); }\n` : "";
    const rule = (depth, kind, inherits, from, to, scheme) => {
      const list = named(kind, (f) => !!f.inherits === inherits && (f.under?.length ?? 0) === depth);
      return list ? `${list} { color: ${swapped(from, to)}${inherits ? " !important" : ""}; --editbird-ground: ${scheme}; --editbird-part: ${kind === "pale" ? swapped(from, to) : "currentcolor"};${bare} }\n` : "";
    };
    const depths = [...new Set(fills.map((f) => f.under?.length ?? 0))].sort((a, b) => a - b);
    const rules = depths.flatMap((depth) => [false, true].map((inherits) => rule(depth, "pale", inherits, text, INK, "light") + rule(depth, "dark", inherits, INK, text, "light dark"))).join("");
    const parts = rules ? ":is(caption, colgroup, thead, tbody, tfoot) { color: var(--editbird-part, inherit); }\n" : "";
    const body = fills.filter((f) => f.body && f.kind === "pale")
      .map((f) => (f.stated ? `body${own(f)} { --editbird-ground: light; }\n`
        : `body:not([text])${own(f)} { color: rgb(${INK.join(", ")}) !important; --editbird-ground: light; }\n`)).join("");
    return `@media (prefers-color-scheme: dark) {\na { color-scheme: var(--editbird-ground, light dark) !important; }\n${edges}${body}${rules}${parts}}`;
  }

  let text = LIGHT; // the editor's own, as it is in this window
  // A computed text colour as it is without this sheet: "rgb(r, g, b)", the page's own for INK. On a pale
  // page INK is the page's own, and what is shown in the editor's light colour has none of its own.
  function plain(color, page) {
    const c = channels(color), own = channels(page);
    if (!c || c[3] !== 1) return color;
    return same(c, INK) || (own && same(own, INK) && same(c, text)) ? page : `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  CS.ground = { channels, kindOf, layers, dim, sheet, plain };
  if (typeof document === "undefined" || typeof browser === "undefined" || CS.groundWatching) return;
  CS.groundWatching = true;

  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const INHERITS = /^(inherit|currentcolor|unset)$/i;
  const QUOTES = ':where(blockquote[type="cite"], .moz-forward-container)'; // the program keeps their style sheets to them
  const STATE = /::|:(hover|active|focus|visited|link|any-link|target|before|after|scope)|&/i;
  let known = new Map(); // what the message has: the fill or the colour of each, null for none
  let seenOn = [42, 42, 46]; // the page `known` was learned on
  let put = null; // the sheet that is in the window
  let asked = false, again = false, due = false;
  // What changed since the last look: the elements that are new or have another attribute. A change looks at
  // these alone. all: the whole message is to be looked at; more elements than MANY are not looked at one by one.
  const MANY = 60;
  let all = true, ruledBy = ""; // ruledBy: the fills of the style sheets when all was looked at
  const touched = new Set(), removed = new Set();
  // A rule that looks at the elements beside one, or at other attributes, can reach what did not change here.
  const BESIDE = /[+~[]|:(?!where\(|is\(|not\()/;
  const QUIET = ["class", "id", "type"]; // they count for such rules only, with the next change

  // {where, scoped, fill} of each rule in the style sheets of the message that fills. Mostly there is none.
  function rulesNow() {
    const out = [];
    const read = (rules, scoped) => {
      for (const rule of rules) {
        if (rule.media && !window.matchMedia(rule.media.mediaText).matches) continue;
        if (rule.cssRules?.length && !rule.selectorText) read(rule.cssRules, scoped || /^@scope\b/.test(rule.cssText));
        const name = rule.selectorText;
        if (!name || STATE.test(name) || !(rule.style.backgroundColor || rule.style.backgroundImage || rule.style.background)) continue;
        out.push({ where: `:where(${name})`, scoped, fill: `${rule.style.background}|${rule.style.backgroundColor}|${rule.style.backgroundImage}` });
      }
    };
    for (const one of document.styleSheets) {
      try {
        read(one.cssRules, false);
      } catch (e) {
        console.error(e); // a sheet that cannot be read serves nothing
      }
    }
    return out;
  }
  const states = (value) => !!value && !INHERITS.test(value);

  // The elements that changed, with what is in them and around them, the outer ones first; null for the
  // whole message.
  function changed(rules) {
    // under a style sheet the same attributes can stand for another fill: nothing is kept of what is gone
    if (rules.length && [...removed].some((el) => !el.isConnected)) return null;
    if (all || [...touched].some((el) => el.contains(document.body)) || rules.some(({ where }) => BESIDE.test(where.slice(7, -1)))) return null;
    const out = new Set();
    for (const el of touched) {
      if (!document.body.contains(el)) continue;
      const inside = el.getElementsByTagName("*");
      if (out.size + inside.length > MANY) return null;
      const around = [];
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) around.unshift(e);
      for (const e of [...around, el, ...inside]) out.add(e);
    }
    return [...out];
  }
  // Those of the elements that a selector finds; of the whole message for null.
  const those = (elements, selector) => (elements ? elements.filter((el) => el.matches(selector)) : [...document.body.querySelectorAll(selector)]);

  function look() {
    due = false;
    if (!dark.matches || !document.body) {
      all = true;
      touched.clear();
      removed.clear();
      return;
    }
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
      all = true;
    }
    const ground = page?.[3] === 1 ? page : [42, 42, 46];
    // what was learned holds for the page it was seen on
    if (!same(ground, seenOn)) {
      known.clear();
      all = true;
    }
    seenOn = ground;
    const rules = rulesNow(), fills = JSON.stringify(rules);
    if (fills !== ruledBy) all = true;
    const some = changed(rules);
    touched.clear();
    removed.clear();
    if (some) {
      const seen = learned(some, rules, ground);
      if (!seen.fresh) {
        for (const [key, entry] of seen.found) known.set(key, entry);
        return;
      }
    }
    // a new fill or colour: the sheet is made of all that the message has now
    const { found, fresh } = learned(null, rules, ground);
    all = false;
    ruledBy = fills;
    // what is no longer in the message leaves the sheet with the next one
    known = found;
    if (!fresh) return;
    const css = sheet([...known.values()].filter(Boolean), text), old = put;
    // no sheet at all for a message that needs none
    if (css === (old ?? sheet([], text))) return;
    asked = true;
    browser.runtime.sendMessage({ cs: "ground", css, old }).then(() => { put = css; }, (e) => {
      // tried again at the next change
      known.clear();
      all = true;
      console.error(e);
    }).finally(() => {
      asked = false;
      if (again) soon();
      again = false;
    });
  }
  // The fills and the colours of these elements, or of the whole message; fresh: one of them is not known yet.
  function learned(elements, rules, ground) {
    const stands = new Map(), found = new Map();
    let fresh = false;
    const learn = (key, make) => {
      if (found.has(key) || key.length > MOST) return found.get(key);
      let entry = known.get(key);
      if (entry === undefined) {
        entry = make();
        fresh ||= !!entry;
      }
      found.set(key, entry);
      return entry;
    };
    const filled = [[document.body, null], ...those(elements, '[style*="background" i], [bgcolor]').map((el) => [el, null])];
    for (const { where, scoped } of rules) {
      try {
        for (const el of those(elements, scoped ? `${QUOTES} ${where}` : where)) filled.push([el, scoped ? `:where(${QUOTES} *)${where}` : where]);
      } catch (e) {
        console.error(e); // a selector that is not known here serves nothing
      }
    }
    for (const [el, rule] of filled) {
      const body = el === document.body, style = el.getAttribute("style"), bgcolor = el.getAttribute("bgcolor");
      const name = { style, bgcolor };
      if (rule) Object.assign(name, { rule, more: { "class": el.getAttribute("class"), id: el.getAttribute("id") } });
      if (body) Object.assign(name, { body, stated: el.hasAttribute("text") || states(el.style.color) });
      // the colours, whatever lies under them
      const fill = learn(JSON.stringify(name), () => {
        const seen = getComputedStyle(el), list = layers(seen.backgroundColor, seen.backgroundImage);
        if (!list.length) return null;
        return { ...name, list, clear: list.some((c) => c[3] < 1), inherits: INHERITS.test(el.style.color), kind: kindOf(list, body ? [42, 42, 46] : ground, text) };
      });
      if (!fill) continue;
      if (!body && !stands.has(el)) stands.set(el, fill);
      if (!fill.clear || body) continue;
      const under = [];
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (stands.has(e)) under.unshift(stands.get(e));
      if (!under.length) continue;
      const below = under.map(({ style, bgcolor, rule, more }) => ({ style, bgcolor, rule, more }));
      learn(JSON.stringify([name, below]), () => {
        const on = under.reduce((at, f) => over([0, 1, 2, 3].map((i) => f.list.reduce((sum, c) => sum + c[i], 0) / f.list.length), at), ground);
        return { ...fill, under: below, kind: kindOf(fill.list, on, text) };
      });
    }
    for (const el of those(elements, '[style*="color" i], font[color]')) {
      const style = el.getAttribute("style"), color = el.getAttribute("color");
      learn(JSON.stringify(["text", style, color, el.getAttribute("bgcolor")]), () => {
        if (!states(el.style.color) && !(el.localName === "font" && color)) return null;
        return { style, bgcolor: el.getAttribute("bgcolor"), more: { color }, kind: dim(channels(getComputedStyle(el).color), ground) ? "dim" : "clear" };
      });
    }
    return { found, fresh };
  }
  // Once for a frame, however many changes there are in it.
  function soon() {
    if (due) return;
    due = true;
    requestAnimationFrame(look);
  }

  new MutationObserver((records) => {
    let isDue = false;
    for (const { type, target, attributeName, addedNodes, removedNodes } of records) {
      const elements = type === "attributes" ? [target] : [...addedNodes].filter((n) => n.nodeType === 1);
      isDue ||= elements.length > 0 && !QUIET.includes(attributeName);
      if (all) continue;
      for (const el of elements) touched.add(el);
      for (const n of removedNodes) if (n.nodeType === 1 && n.nodeName !== "BR") removed.add(n);
      if (touched.size > MANY || removed.size > MANY || (type === "attributes" && ruledBy !== "[]")) all = true;
    }
    if (isDue) soon();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "bgcolor", "text", ...QUIET] });
  dark.addEventListener("change", look);
  look();
})((globalThis.CS = globalThis.CS || {}));
