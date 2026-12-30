/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.cssText: CSS handled as text. No DOM. Unknown and mso-* properties survive.
(function (CS) {
  "use strict";

  // White space with a line break in it becomes one space. Whole runs are looked at, so a long one
  // is read once.
  const joinLines = (text) => text.replace(/\s+/g, (run) => (/[\r\n\f]/.test(run) ? " " : run));
  const PROPERTY_NAME = /^(--[^\s:;"']+|-?[A-Za-z_][A-Za-z0-9_-]*)$/;

  // Walks CSS text and knows about quotes, parentheses, escapes, comments and
  // unquoted url(). Returns the text without comments, the positions of the
  // top level separators, whether anything unusual was seen, and how many
  // comments were left out.
  function walk(text, separators, dropMarkers, marker = "") {
    let out = "";
    const cuts = [];
    let quote = "";
    let depth = 0;
    let odd = false;
    let comments = 0;
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (c === "\\") {
        odd = true;
        out += text.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (quote) {
        if (c === quote) quote = "";
        else if (c === "\n" || c === "\r" || c === "\f") odd = true;
        out += c;
        i += 1;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        odd = true;
        comments += 1;
        out += " ";
        i = end < 0 ? n : end + 2;
        continue;
      }
      if (dropMarkers && (text.startsWith("<!--", i) || text.startsWith("-->", i))) {
        out += ` ${marker} `;
        i += c === "<" ? 4 : 3;
        continue;
      }
      if ((c === "u" || c === "U") && /^url\(\s*[^\s"')]/i.test(text.slice(i, i + 64))
          && !/[A-Za-z0-9_-]/.test(text[i - 1] || "")) {
        let j = i + 4;
        while (j < n && text[j] !== ")") j += text[j] === "\\" ? 2 : 1;
        if (j >= n) odd = true;
        out += text.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === "(") depth += 1;
      else if (c === ")") {
        if (depth === 0) odd = true;
        else depth -= 1;
      } else if (c === "{" || c === "}") {
        if (!dropMarkers) odd = true;
      } else if (depth === 0 && separators.includes(c)) {
        cuts.push(out.length);
      }
      out += c;
      i += 1;
    }
    if (quote || depth > 0) odd = true;
    return { out, cuts, odd, comments };
  }

  function slices(out, cuts) {
    const parts = [];
    let from = 0;
    for (const cut of cuts) {
      parts.push(out.slice(from, cut));
      from = cut + 1;
    }
    parts.push(out.slice(from));
    return parts;
  }

  // Like parseDecls, but also says whether the text was "clean" (no comment,
  // escape, unbalanced quote or unreadable part) and how many comments and
  // unreadable parts were dropped.
  function scan(text) {
    const walked = walk(String(text ?? ""), ";", false);
    let clean = !walked.odd;
    let dropped = walked.comments;
    const decls = [];
    for (const chunk of slices(walked.out, walked.cuts)) {
      if (chunk.trim() === "") continue;
      const colon = chunk.indexOf(":");
      let name = colon < 0 ? "" : chunk.slice(0, colon).trim();
      let value = colon < 0 ? "" : joinLines(chunk.slice(colon + 1)).trim();
      let important = false;
      const bang = /!\s*important$/i.exec(value);
      if (bang) {
        important = true;
        value = value.slice(0, bang.index).trim();
      }
      if (!PROPERTY_NAME.test(name) || value === "") {
        clean = false;
        dropped += 1;
        continue;
      }
      if (!name.startsWith("--")) name = name.toLowerCase();
      decls.push({ name, value, important });
    }
    return { decls, clean, dropped };
  }

  // Comments, declarations without a value ("color: ;") and parts without a
  // readable name are dropped, as in a browser: a round trip does not keep them.
  function parseDecls(text) {
    return scan(text).decls;
  }

  function serializeDecls(decls) {
    return decls
      .map((d) => `${d.name}: ${d.value}${d.important ? " !important" : ""}`)
      .join("; ");
  }

  function getProp(text, name) {
    const wanted = String(name).toLowerCase();
    let found = null;
    for (const d of parseDecls(text)) if (d.name === wanted) found = d.value;
    return found;
  }

  // null (or "") removes every declaration of that name. An existing name is
  // replaced where its effective (last) declaration stands; earlier duplicates
  // go away. A new name is appended. A name that is not a property name is
  // ignored, as in CSSStyleDeclaration.setProperty. A value with a string or bracket that is not
  // closed would take in what comes behind it: it goes when something does.
  const isOpen = (d) => /["'(\\]/.test(d.value) && parseDecls(`${d.name}: ${d.value}; x: y`).length < 2;
  function setProps(text, changes) {
    let decls = parseDecls(text);
    for (const [rawName, rawValue] of Object.entries(changes)) {
      if (!PROPERTY_NAME.test(rawName)) continue;
      const name = rawName.toLowerCase();
      let last = -1;
      decls.forEach((d, i) => {
        if (d.name === name) last = i;
      });
      let next = null;
      if (rawValue !== null && rawValue !== undefined && String(rawValue).trim() !== "") {
        next = parseDecls(`${name}: ${rawValue}`)[0] || null;
      }
      const result = [];
      decls.forEach((d, i) => {
        if (d.name !== name) result.push(d);
        else if (i === last && next) result.push(next);
      });
      if (last < 0 && next) result.push(next);
      decls = result;
    }
    return serializeDecls(decls.filter((d, i) => i === decls.length - 1 || !isOpen(d)));
  }

  // Splits one value at top level: on white space, or on the given character.
  function splitValue(value, separator) {
    const walked = walk(String(value), separator || " \t\n\r\f", false);
    return slices(walked.out, walked.cuts)
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }

  function readBlock(text, open) {
    let depth = 0;
    let quote = "";
    for (let i = open; i < text.length; i += 1) {
      const c = text[i];
      if (c === "\\") {
        i += 1;
      } else if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === "{") {
        depth += 1;
      } else if (c === "}") {
        depth -= 1;
        if (depth === 0) return { body: text.slice(open + 1, i), next: i + 1 };
      }
    }
    return { body: text.slice(open + 1), next: text.length };
  }

  function findPreludeEnd(text, from) {
    let quote = "";
    for (let i = from; i < text.length; i += 1) {
      const c = text[i];
      if (c === "\\") {
        i += 1;
      } else if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === "{" || c === ";" || c === "}") {
        return i;
      }
    }
    return text.length;
  }

  // The blocks of a style sheet: [{ prelude, body }]. marker stands for each "<!--" and "-->".
  function blocksOf(cssText, marker) {
    const text = walk(String(cssText ?? ""), "", true, marker).out;
    const blocks = [];
    let i = 0;
    while (i < text.length) {
      const end = findPreludeEnd(text, i);
      const prelude = text.slice(i, end).replace(/\s+/g, " ").trim();
      if (text[end] !== "{") {
        i = end + 1;
        continue;
      }
      const block = readBlock(text, end);
      i = block.next;
      blocks.push({ prelude, body: block.body });
    }
    return blocks;
  }

  // isOpen(prelude): a block of rules ("@media ...") whose rules are read too, in their place.
  function parseRules(cssText, isOpen = () => false) {
    const rules = [];
    for (const { prelude, body } of blocksOf(cssText)) {
      if (prelude.startsWith("@")) {
        const list = /^@list (.+)$/i.exec(prelude);
        if (list) rules.push({ atList: list[1], decls: parseDecls(body) });
        else if (isOpen(prelude)) rules.push(...parseRules(body, isOpen));
      } else if (prelude) {
        rules.push({ selectors: splitValue(prelude, ","), decls: parseDecls(body) });
      }
    }
    return rules;
  }

  // The rules in the blocks "@scope { ... }", as the mail program writes the style sheet of a message
  // that it quotes. null when a block names a scope of its own: that one is not read. "<!--" and "-->" are
  // nothing in a sheet, but in a block they belong to the next rule, and the mail program leaves that one out.
  // The rules for every screen count; one with a condition ("and (max-width: ...)") depends on the reader.
  const onScreen = (prelude) => /^@media\b/i.test(prelude)
    && splitValue(prelude.slice("@media".length), ",").some((query) => /^(only\s+)?(screen|all)$/i.test(query.trim()));
  function scopedRules(cssText) {
    const MARKER = "\u0001";
    const scopes = blocksOf(cssText, MARKER).map(({ prelude, body }) => ({ prelude: prelude.replaceAll(MARKER, "").trim(), body }))
      .filter(({ prelude }) => /^@scope\b/i.test(prelude));
    return scopes.some(({ prelude }) => prelude.length > "@scope".length) ? null
      : scopes.flatMap(({ body }) => parseRules(body, onScreen)).filter(({ selectors }) => !selectors?.some((s) => s.includes(MARKER)));
  }

  // tag, .class, tag.class, tag.a.b. Anything else is null.
  function matchSimple(selector) {
    const m = /^([A-Za-z][A-Za-z0-9-]*)?((?:\.-?[_A-Za-z][_A-Za-z0-9-]*)*)$/
      .exec(String(selector).trim());
    if (!m || (!m[1] && !m[2])) return null;
    return {
      tag: m[1] ? m[1].toLowerCase() : null,
      classes: m[2] ? m[2].slice(1).split(".") : [],
    };
  }

  // A number to sort rules by; only for selectors matchSimple understands.
  function specificity(selector) {
    const simple = matchSimple(selector);
    if (!simple) return null;
    return simple.classes.length * 100 + (simple.tag ? 1 : 0);
  }

  const PT_PER_UNIT = { px: 0.75, pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12 };

  function toPt(value) {
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([A-Za-z%]*)$/.exec(String(value ?? "").trim());
    if (!m) return null;
    const number = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === "") return number === 0 ? 0 : null;
    return Object.hasOwn(PT_PER_UNIT, unit) ? number * PT_PER_UNIT[unit] : null;
  }

  // Word shows a line height without a unit as single lines and reads this property for it, which others
  // do not know. The value that goes with a line height: "1.5" gives "150%"; null for one with a unit.
  const wordLine = (value) => (/^\d*\.?\d+$/.test(value ?? "") ? `${Math.round(Number(value) * 100)}%` : null);
  // The same for a whole style: with the rule "exactly" nothing belongs beside the line height.
  const wordLineOf = (text) => (/^exactly$/i.test(getProp(text, "mso-line-height-rule") ?? "") ? null : wordLine(lineHeightOf(text)));

  const FONT_SIZE = /^((\d*\.?\d+)(px|pt|em|rem|%|in|cm|mm|pc)|xx?x?-(small|large)|small|medium|large|smaller|larger)(\/.*)?$/i;
  // The longhands of a font shorthand, by name. A system font ("font: menu") says nothing here.
  function fontParts(value) {
    const words = splitValue(value ?? "");
    const at = words.findIndex((word) => FONT_SIZE.test(word));
    if (at < 0) return {};
    const before = words.slice(0, at), after = words.slice(at + 1);
    let [size, line] = words[at].split("/");
    if (line === "") line = after.shift();
    else if (line === undefined && after[0]?.startsWith("/")) {
      const slash = after.shift();
      line = slash.length > 1 ? slash.slice(1) : after.shift();
    }
    return {
      "font-style": before.find((w) => /^(italic|oblique)$/i.test(w)) || "normal",
      "font-weight": before.find((w) => /^(bold|bolder|lighter|\d{3}|1000)$/i.test(w)) || "normal",
      "font-size": size,
      "line-height": line || "normal",
      "font-family": after.join(" "),
    };
  }

  // The line height a style declares, also in a font shorthand; null for none.
  function lineHeightOf(text) {
    let found = null;
    for (const { name, value } of parseDecls(text)) {
      if (name === "line-height") found = value;
      else if (name === "font") found = fontParts(value)["line-height"] ?? "normal";
    }
    return found;
  }

  // Whether a style takes away the border that the attribute border="1" of a picture draws.
  function dropsBorder(text) {
    let isNone = false, isZero = false;
    for (const { name, value } of parseDecls(text)) {
      if (!/^border(-style|-width)?$/.test(name)) continue;
      const tokens = splitValue(value);
      if (name !== "border-width") isNone = !tokens.some((t) => /^(solid|dashed|dotted|double|groove|ridge|inset|outset)$/i.test(t));
      if (name !== "border-style") isZero = tokens.some((t) => toPt(t) === 0);
    }
    return isNone || isZero;
  }

  function fmtPt(number) {
    if (!Number.isFinite(number)) return null;
    return `${Number(number.toFixed(2))}pt`;
  }

  const NAMED = (
    "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc "
    + "bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a "
    + "burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 "
    + "cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b "
    + "darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 "
    + "darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 "
    + "darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f "
    + "darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 "
    + "darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 "
    + "dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff "
    + "gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 "
    + "greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c "
    + "indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 "
    + "lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff "
    + "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 "
    + "lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa "
    + "lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 "
    + "lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 "
    + "mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db "
    + "mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a "
    + "mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa "
    + "mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 "
    + "olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 "
    + "palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 "
    + "papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd "
    + "powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f "
    + "royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 "
    + "seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd "
    + "slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 "
    + "tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee "
    + "wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32 "
    + "windowtext 000000"
  ).split(" ");

  const NAMED_COLORS = new Map();
  for (let i = 0; i < NAMED.length; i += 2) NAMED_COLORS.set(NAMED[i], `#${NAMED[i + 1]}`);

  function channel(token) {
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(%?)$/.exec(token);
    if (!m) return null;
    const number = m[2] ? (Number(m[1]) * 255) / 100 : Number(m[1]);
    return Math.min(255, Math.max(0, Math.round(number)));
  }

  function normalizeColor(value) {
    const text = String(value ?? "").trim().toLowerCase();
    if (NAMED_COLORS.has(text)) return NAMED_COLORS.get(text);
    let m = /^#([0-9a-f]{3})$/.exec(text);
    if (m) return `#${[...m[1]].map((c) => c + c).join("")}`;
    if (/^#[0-9a-f]{6}$/.test(text)) return text;
    m = /^rgba?\(([^()]*)\)$/.exec(text);
    if (!m) return null;
    const parts = m[1].split(/[\s,/]+/).filter((p) => p !== "");
    if (parts.length !== 3 && parts.length !== 4) return null;
    if (parts.length === 4) {
      const alpha = /^(\d+(?:\.\d+)?|\.\d+)(%?)$/.exec(parts[3]);
      if (!alpha || Number(alpha[1]) < (alpha[2] ? 100 : 1)) return null;
    }
    const rgb = parts.slice(0, 3).map(channel);
    if (rgb.includes(null)) return null;
    return `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }

  // The colour as it looks on a white page: one that lets it through becomes the solid one that is
  // seen. null for what cannot be read.
  function colorOnWhite(value) {
    const solid = normalizeColor(value);
    if (solid) return solid;
    const text = String(value ?? "").trim().toLowerCase();
    const hex = /^#(?:([0-9a-f]{3})([0-9a-f])|([0-9a-f]{6})([0-9a-f]{2}))$/.exec(text);
    const parts = /^rgba?\(([^()]*)\)$/.exec(text)?.[1].split(/[\s,/]+/).filter((p) => p !== "") ?? [];
    let color = null, alpha = null;
    if (hex) {
      color = normalizeColor(`#${hex[1] ?? hex[3]}`);
      alpha = parseInt(hex[2] ? hex[2] + hex[2] : hex[4], 16) / 255;
    } else if (parts.length === 4) {
      const m = /^(\d+(?:\.\d+)?|\.\d+)(%?)$/.exec(parts[3]);
      color = normalizeColor(`rgb(${parts.slice(0, 3).join(" ")})`);
      alpha = m && Number(m[1]) / (m[2] ? 100 : 1);
    }
    if (color === null || alpha === null) return null;
    const seen = [1, 3, 5].map((i) => Math.round(255 + (parseInt(color.slice(i, i + 2), 16) - 255) * alpha));
    return `#${seen.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }

  CS.cssText = {
    scan,
    parseDecls,
    serializeDecls,
    getProp,
    setProps,
    splitValue,
    parseRules,
    scopedRules,
    matchSimple,
    specificity,
    toPt,
    fmtPt,
    wordLine,
    wordLineOf,
    fontParts,
    lineHeightOf,
    dropsBorder,
    normalizeColor,
    colorOnWhite,
    colorNames: () => [...NAMED_COLORS.keys()],
  };
})((globalThis.CS = globalThis.CS || {}));
