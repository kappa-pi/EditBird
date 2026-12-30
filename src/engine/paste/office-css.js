/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.officeCss: writes the rules of an Office style block into the elements.
// element < class < element.class; what the element says itself wins. mso-* declarations are
// kept, later steps read them. Needs engine/css-text.js and engine/output-rules.js loaded first.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const SIDES = ["top", "right", "bottom", "left"];
  const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"]);
  const KEYWORD = /^(auto|inherit|initial|unset)$/i;
  const BORDER_NAME = /^border(-top|-right|-bottom|-left)?(-width|-style|-color)?$/;
  const BORDER_STYLE = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i;
  const LENGTH = /^[+-]?(\d|\.\d)/;
  const PT_VALUE = /^[+-]?(\d+(\.\d+)?|\.\d+)pt$/i;
  const MAX_BORDER_PT = 6;
  const FONT_KEYWORDS = {
    "xx-small": "7.5pt", "x-small": "7.5pt", small: "10pt", medium: "12pt",
    large: "13.5pt", "x-large": "18pt", "xx-large": "24pt",
  };

  // A length in pt: pt stays as written, other absolute units are converted, the rest is null.
  function pt(token) {
    if (PT_VALUE.test(token)) return token.toLowerCase();
    const number = CS.cssText.toPt(token);
    return number === null ? null : CS.cssText.fmtPt(number);
  }

  // What browsers and Windows show for the colour words that depend on the system.
  const SYSTEM_COLORS = new Map(Object.entries({
    window: "#ffffff", canvas: "#ffffff", canvastext: "#000000", field: "#ffffff",
    fieldtext: "#000000", buttonface: "#f0f0f0", buttontext: "#000000", threedface: "#f0f0f0",
    menu: "#f0f0f0", menutext: "#000000", infobackground: "#ffffe1", infotext: "#000000",
    highlight: "#0078d7", highlighttext: "#ffffff", graytext: "#6d6d6d", linktext: "#0000ee",
    visitedtext: "#551a8b", activetext: "#ff0000", mark: "#ffff00", marktext: "#000000",
  }));

  // "50%" or a number, within 0 and full.
  function portion(text, full) {
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(%?)$/.exec(text);
    if (!m) return null;
    return Math.min(full, Math.max(0, m[2] ? (Number(m[1]) * full) / 100 : Number(m[1])));
  }

  function hslToRgb([hue, saturation, lightness]) {
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|grad|rad|turn)?$/.exec(hue);
    const s = portion(saturation, 1);
    const l = portion(lightness, 1);
    if (!m || s === null || l === null) return [null];
    const degrees = Number(m[1]) * { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 }[m[2] || "deg"];
    const a = s * Math.min(l, 1 - l);
    return [0, 8, 4].map((n) => {
      const k = (((n + degrees / 30) % 12) + 12) % 12;
      return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    });
  }

  // Any colour as #rrggbb, or transparent, inherit or null. A colour that lets the ground
  // through is mixed with white, the usual ground of a message.
  function color(token) {
    const text = String(token).trim().toLowerCase();
    if (/^(transparent|inherit)$/.test(text)) return text;
    const known = CS.cssText.normalizeColor(text) ?? SYSTEM_COLORS.get(text);
    if (known) return known;
    const m = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(text);
    const parts = m ? m[2].split(/[\s,/]+/).filter(Boolean) : [];
    if (parts.length !== 3 && parts.length !== 4) return null;
    const alpha = parts.length === 4 ? portion(parts[3], 1) : 1;
    const rgb = m[1] === "rgb" ? parts.slice(0, 3).map((part) => portion(part, 255)) : hslToRgb(parts);
    if (alpha === null || rgb.includes(null)) return null;
    if (alpha === 0) return "transparent";
    return `#${rgb.map((n) => Math.round(255 - alpha * (255 - n)).toString(16).padStart(2, "0")).join("")}`;
  }

  // "a b c d" as CSS shorthands mean it: top, right, bottom, left.
  function fourSides(value) {
    const t = CS.cssText.splitValue(value);
    if (t.length === 0 || t.length > 4) return null;
    return [t[0], t[1] ?? t[0], t[2] ?? t[0], t[3] ?? t[1] ?? t[0]];
  }

  // A margin counted from the size of the text or the width of the place. inline() asks for it (relative)
  // and gives it in pt for a list item; everywhere else it is left out.
  const RELATIVE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(em|rem|%)$/i;
  const isRelative = ([name, value]) => name.startsWith("margin-") && RELATIVE.test(value);
  // A text size counted from the one around it is not written. While the styles are put on the elements it
  // is kept under this name, for the margins in em that count from it.
  const SCALE = "--size";

  function spacing(name, value, out, relative) {
    if (KEYWORD.test(value) || (relative && isRelative([name, value]))) {
      out.push([name, value.toLowerCase()]);
      return;
    }
    const length = pt(value);
    if (length !== null) out.push([name, length]);
  }

  // Family names in single quotes where needed, ending in a generic family.
  function fontFamily(value) {
    if (/^(inherit|initial|unset)$/i.test(value.trim())) return value.trim().toLowerCase();
    const names = CS.cssText.splitValue(value, ",")
      .map((n) => n.replace(/["'\\;:{}<>()]/g, "").replace(/\s+/g, " ").trim())
      .filter((n) => n !== "" && !n.startsWith("+"));
    if (names.length === 0) return null;
    // A font the output rules know gets their replacements, when the clip names none itself.
    if (names.length === 1 || (names.length === 2 && GENERIC.has(names[1].toLowerCase()))) {
      const known = CS.out.fontStack(names[0]);
      if (known.split(", ").length > 2) return known;
    }
    const last = names[names.length - 1];
    if (!GENERIC.has(last.toLowerCase())) {
      const stack = CS.out.fontStack(last).split(", ");
      const generic = stack[stack.length - 1];
      names.push(GENERIC.has(generic) ? generic : "sans-serif");
    }
    return names
      .map((n) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(n) ? n : `'${n}'`))
      .join(", ");
  }

  function fontSize(value) {
    const lower = value.toLowerCase();
    if (lower === "inherit") return lower;
    if (Object.hasOwn(FONT_KEYWORDS, lower)) return FONT_KEYWORDS[lower];
    const length = pt(lower);
    return length !== null && !length.startsWith("-") ? length : null;
  }

  function textSize(value, out, relative) {
    const size = fontSize(value);
    if (size !== null) out.push(["font-size", size]);
    else if (relative && RELATIVE.test(value) && !/^[+-]/.test(value)) out.push([SCALE, value.toLowerCase()]);
  }

  function lineHeight(value) {
    if (/^(normal|inherit|\d*\.?\d+%?)$/i.test(value)) return value.toLowerCase();
    return pt(value);
  }

  // font: [style variant weight] size[/line-height] family
  function fontShorthand(value, out, relative) {
    const m = /(?:^|\s)([\d.]+(?:px|pt|em|rem|%|in|cm|mm|pc)|x*-?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*(\S+))?\s+(.+)$/i
      .exec(value);
    if (!m) return;
    let style = "normal";
    let weight = "normal";
    let variant = "normal";
    for (const word of value.slice(0, m.index).trim().split(/\s+/)) {
      if (/^(italic|oblique)$/i.test(word)) style = word.toLowerCase();
      else if (/^(bold|bolder|lighter|[1-9]00)$/i.test(word)) weight = word.toLowerCase();
      else if (/^small-caps$/i.test(word)) variant = "small-caps";
    }
    out.push(["font-style", style], ["font-variant", variant], ["font-weight", weight]);
    textSize(m[1], out, relative);
    const height = m[2] ? lineHeight(m[2]) : null;
    if (height !== null) out.push(["line-height", height]);
    const family = fontFamily(m[3]);
    if (family !== null) out.push(["font-family", family]);
  }

  // Mail programs get the colour only: background pictures are not carried.
  function backgroundShorthand(value, out) {
    const tokens = CS.cssText.splitValue(value);
    const found = tokens.map((t) => color(t)).find((c) => c !== null && c !== "inherit");
    if (found) out.push(["background-color", found]);
    else if (tokens.some((t) => /^none$/i.test(t))) {
      out.push(["background-color", "transparent"]);
    }
  }

  function border(name, value, part, out) {
    const tokens = [];
    for (const token of CS.cssText.splitValue(value)) {
      if (part === "-style" || BORDER_STYLE.test(token) || KEYWORD.test(token)) {
        tokens.push(token.toLowerCase());
      } else if (/^(thin|medium|thick)$/i.test(token)) {
        tokens.push(token.toLowerCase());
      } else if (LENGTH.test(token) && part !== "-color") {
        const length = pt(token);
        if (length === null) continue;
        const number = CS.cssText.toPt(length);
        tokens.push(number > MAX_BORDER_PT ? `${MAX_BORDER_PT}pt` : length);
      } else {
        const known = color(token);
        if (known) tokens.push(known);
      }
    }
    if (tokens.length) out.push([name, tokens.join(" ")]);
  }

  // One declaration as a list of [name, value] in the forms the output rules want.
  // A value that cannot be used gives an empty list.
  function expand(name, value, relative = false) {
    const out = [];
    if (name.startsWith("mso-")) {
      out.push([name, value]);
    } else if (name === "margin" || name === "padding") {
      const four = fourSides(value);
      if (four) SIDES.forEach((side, i) => spacing(`${name}-${side}`, four[i], out, relative));
    } else if (/^(margin|padding)-(top|right|bottom|left)$/.test(name) || name === "text-indent") {
      spacing(name, value, out, relative);
    } else if (name === "font") {
      fontShorthand(value, out, relative);
    } else if (name === "background") {
      backgroundShorthand(value, out);
    } else if (name === "color" || name === "background-color" || name === "text-decoration-color") {
      const known = color(value);
      if (known) out.push([name, known]);
    } else if (name === "font-size") {
      textSize(value, out, relative);
    } else if (name === "font-family") {
      const family = fontFamily(value);
      if (family !== null) out.push([name, family]);
    } else if (name === "line-height") {
      const height = lineHeight(value);
      if (height !== null) out.push([name, height]);
    } else if (BORDER_NAME.test(name)) {
      border(name, value, BORDER_NAME.exec(name)[2], out);
    } else if (name === "list-style") {
      const words = CS.cssText.splitValue(value).filter((word) => !/^(inside|outside|url\(.*)$/i.test(word));
      const type = words.find((word) => !/^none$/i.test(word)) ?? words[0];
      if (type) out.push(["list-style-type", type]);
    } else if (name === "text-align" && /^general$/i.test(value)) {
      // Excel's own word, no browser knows it.
    } else {
      out.push([name, value]);
    }
    return out;
  }

  // Later entries win and take the later place, as in one style attribute.
  function apply(map, pairs) {
    for (const [name, value] of pairs) {
      map.delete(name);
      map.set(name, value);
    }
  }

  // [name, value, important] for every longhand, the important ones last: they win.
  function expandAll(decls, relative) {
    const pairs = decls.flatMap((d) => expand(d.name, d.value, relative).map((pair) => [...pair, d.important]));
    return pairs.some((pair) => pair[2])
      ? [...pairs.filter((pair) => !pair[2]), ...pairs.filter((pair) => pair[2])] : pairs;
  }

  // The border each side ends up with, as "width style color" or "none". null when the map says
  // nothing about borders, or leaves it to the element around.
  function borderSides(map) {
    const sides = Object.fromEntries(SIDES.map((side) => [side, {}]));
    let any = false;
    for (const [name, value] of map) {
      const m = BORDER_NAME.exec(name);
      if (!m) continue;
      if (/inherit/i.test(value)) return null;
      any = true;
      const only = m[1]?.slice(1);
      const part = m[2]?.slice(1);
      const four = part ? fourSides(value) : null;
      const whole = {};
      if (!part) {
        for (const token of CS.cssText.splitValue(value)) {
          if (BORDER_STYLE.test(token)) whole.style = token;
          else if (LENGTH.test(token) || /^(thin|medium|thick)$/.test(token)) whole.width = token;
          else if (!KEYWORD.test(token)) whole.color = token;
        }
      }
      SIDES.forEach((side, i) => {
        if (only && side !== only) return;
        if (!part) sides[side] = { ...whole };
        else if (four && !KEYWORD.test(four[i])) sides[side][part] = four[i];
        else delete sides[side][part];
      });
    }
    if (!any) return null;
    for (const side of SIDES) {
      const { width, style, color: paint } = sides[side];
      const nothing = !style || style === "none" || (style !== "hidden" && CS.cssText.toPt(width) === 0);
      sides[side] = nothing ? "none" : [width, style, paint].filter(Boolean).join(" ");
    }
    return sides;
  }

  // The same borders in the fewest characters. bare: a side that is not named has no border.
  function writeBorders(map, sides, bare) {
    for (const name of [...map.keys()]) if (BORDER_NAME.test(name)) map.delete(name);
    const forms = [...new Set(SIDES.map((side) => sides[side]))].map((base) => [
      ["border", base], ...SIDES.filter((s) => sides[s] !== base).map((s) => [`border-${s}`, sides[s]]),
    ]);
    if (bare) forms.unshift(SIDES.filter((s) => sides[s] !== "none").map((s) => [`border-${s}`, sides[s]]));
    const length = (form) => form.reduce((n, [name, value]) => n + name.length + value.length + 4, 0);
    apply(map, forms.reduce((best, form) => (length(form) < length(best) ? form : best)));
  }

  // Four equal-rank sides are written as one shorthand again, to keep the message small.
  function serialize(map) {
    const done = new Set();
    const parts = [];
    for (const [name, value] of map) {
      const box = /^(margin|padding)-/.exec(name)?.[1];
      if (box && SIDES.every((side) => map.has(`${box}-${side}`))) {
        if (done.has(box)) continue;
        done.add(box);
        const [t, r, b, l] = SIDES.map((side) => map.get(`${box}-${side}`));
        const all = l !== r ? [t, r, b, l] : b !== t ? [t, r, b] : r !== t ? [t, r] : [t];
        parts.push(`${box}: ${all.join(" ")}`);
      } else {
        parts.push(`${name}: ${value}`);
      }
    }
    return parts.join("; ");
  }

  // The styles of a parsed clip, held as maps until write() puts them back.
  function createStyles() {
    const maps = new Map();
    const cache = new Map();
    const read = (text) => {
      let entries = cache.get(text);
      if (!entries) {
        entries = expandAll(CS.cssText.parseDecls(text), true);
        cache.set(text, entries);
      }
      return entries;
    };
    return {
      read,
      of(element) {
        let map = maps.get(element);
        if (!map) {
          map = new Map();
          apply(map, read(element.getAttribute("style") || "").filter((pair) => !isRelative(pair) && pair[0] !== SCALE));
          maps.set(element, map);
        }
        return map;
      },
      set(element, map) {
        maps.set(element, map);
      },
      write() {
        for (const [element, map] of maps) {
          if (map.size) element.setAttribute("style", serialize(map));
          else element.removeAttribute("style");
        }
      },
    };
  }

  // Rules in the order they apply: by specificity, then as written.
  function compile(styleText, relative = false) {
    const byTag = new Map();
    const byClass = new Map();
    let order = 0;
    for (const rule of CS.cssText.parseRules(styleText)) {
      if (!rule.selectors) continue;
      const pairs = expandAll(rule.decls, relative);
      for (const selector of rule.selectors) {
        const linked = /^(a(?:\.[\w-]+)*):link$/i.exec(selector);
        const simple = CS.cssText.matchSimple(linked ? linked[1] : selector);
        if (!simple) continue;
        const entry = {
          tag: simple.tag,
          classes: simple.classes,
          link: Boolean(linked),
          rank: simple.classes.length * 100 + (simple.tag ? 1 : 0),
          order: order++,
          pairs,
        };
        const map = simple.classes.length ? byClass : byTag;
        const key = simple.classes.length ? simple.classes[0] : simple.tag;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry);
      }
    }
    // The declarations the rules give one element with this tag and these classes, and over
    // them the ones it has itself. An important one wins over every other one.
    function match(tag, classes, hasHref, own = []) {
      const names = new Set(classes);
      const hits = [...(byTag.get(tag) || [])];
      for (const name of names) hits.push(...(byClass.get(name) || []));
      const map = new Map();
      const layers = hits
        .filter((r) => (!r.tag || r.tag === tag) && (!r.link || hasHref)
          && r.classes.every((c) => names.has(c)))
        .sort((a, b) => a.rank - b.rank || a.order - b.order)
        .map((r) => r.pairs);
      layers.push(own);
      if (relative && tag !== "li") layers.forEach((pairs, i) => { layers[i] = pairs.some(isRelative) ? pairs.filter((pair) => !isRelative(pair)) : pairs; });
      for (const pairs of layers) apply(map, pairs);
      for (const pairs of layers) apply(map, pairs.filter((pair) => pair[2]));
      return map;
    }
    return { match };
  }

  const ROOT_PT = 12; // the text size of a browser
  const LIST_PT = 30; // the indent that it gives each list

  // The margins of a list item that are counted from something, in pt: em from the size of its text, rem from
  // that of a page, % from the width that the lists around it leave of the place. Without a known width, as
  // also in a table or a quote, a margin in % is left out.
  function absoluteMargins(item, root, styles, roomPx, sizePt) {
    const map = styles.of(item);
    for (const [name, value] of [...map]) {
      if (!isRelative([name, value])) continue;
      const [, number, unit] = RELATIVE.exec(value);
      let whole = unit === "em" ? sizePt : ROOT_PT;
      if (unit === "%") {
        let lists = 0;
        for (let node = item; node && node !== root; node = node.parentElement) lists += Number(node.matches("ul, ol"));
        whole = roomPx > 0 && !item.closest("table, blockquote") ? Math.max(0, roomPx * 0.75 - lists * LIST_PT) / 100 : null;
      }
      if (whole === null) map.delete(name);
      else map.set(name, CS.cssText.fmtPt(Number(number) * whole));
    }
  }

  // The text size that a map says last, in pt; outer is that of the element around. Takes SCALE out.
  function sizeIn(map) {
    let last = null;
    for (const [name, value] of map) if (name === SCALE || (name === "font-size" && CS.cssText.toPt(value) !== null)) last = [name, value];
    map.delete(SCALE);
    if (!last) return (outer) => outer;
    if (last[0] !== SCALE) return () => CS.cssText.toPt(last[1]);
    const [, number, unit] = RELATIVE.exec(last[1]);
    return (outer) => (unit === "rem" ? ROOT_PT : unit === "%" ? outer / 100 : outer) * Number(number);
  }

  // Cascades styleText over every element under root into the styles object. roomPx: the width of the
  // place that the clip goes to, when it is known.
  function inline(root, styleText, styles, roomPx) {
    const rules = compile(styleText, true);
    const cache = new Map();
    const sizes = new Map();
    for (const element of root.querySelectorAll("*")) {
      const tag = element.localName;
      const classes = (element.getAttribute("class") || "").trim();
      const own = element.getAttribute("style") || "";
      const hasHref = element.hasAttribute("href");
      const key = `${tag}\n${classes}\n${hasHref}\n${own}`;
      let base = cache.get(key);
      if (!base) {
        const map = rules.match(tag, classes ? classes.split(/\s+/) : [], hasHref, styles.read(own));
        base = { sizeFrom: sizeIn(map), map };
        cache.set(key, base);
      }
      const size = base.sizeFrom(sizes.get(element.parentElement) ?? ROOT_PT);
      sizes.set(element, size);
      styles.set(element, new Map(base.map));
      if (tag === "li") absoluteMargins(element, root, styles, roomPx, size);
    }
    return rules;
  }

  CS.paste.officeCss = {
    inline, compile, createStyles, expand, serialize, fontFamily, color, pt, borderSides, writeBorders,
  };
})((globalThis.CS = globalThis.CS || {}));
