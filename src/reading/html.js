/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.reading.html: what the Reading part does with an HTML body around the
// sanitiser. check() looks at the text before anything parses it, prepare()
// writes the rules of the style sheets into the elements, toText() gives the
// words without a window.
// Needs engine/css-text.js, engine/sanitize.js, engine/output-rules.js,
// engine/paste/office-css.js and reading/codepage.js loaded first.
(function (CS) {
  "use strict";
  const reading = (CS.reading = CS.reading || {});

  const LIMITS = Object.freeze({
    html: 2.5 * 1024 * 1024, // characters given to the parser
    elements: 25000, // with those the parser adds by itself, and comments
    depth: 512, // Gecko flattens a tree at this depth; other parsers get very slow
    attributes: 200, // on one element; all together five for each allowed element
    formats: 100, // open b, i, font ...: the parser opens them again in every block
    text: 8 * 1024 * 1024, // characters toText() returns
    styleText: 256 * 1024, // characters of all style sheets together
    ruleWork: 1000000, // declarations looked at while the rules are written in
    styles: 10000, // different style attributes that rules are written into
    word: 255, // characters without a break in a style value
  });

  const words = (text) => text.split(" ");

  // ---- entities: the 252 names of HTML 4 ----

  const ENTITIES = new Map();
  words("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg "
    + "plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 "
    + "iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml "
    + "Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave "
    + "Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil "
    + "egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde "
    + "ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
  ).forEach((name, i) => ENTITIES.set(name, String.fromCharCode(0xa0 + i)));
  const OTHERS = words(
    "quot 22 amp 26 lt 3c gt 3e OElig 152 oelig 153 Scaron 160 scaron 161 Yuml 178 fnof 192 "
    + "circ 2c6 tilde 2dc Alpha 391 Beta 392 Gamma 393 Delta 394 Epsilon 395 Zeta 396 Eta 397 "
    + "Theta 398 Iota 399 Kappa 39a Lambda 39b Mu 39c Nu 39d Xi 39e Omicron 39f Pi 3a0 Rho 3a1 "
    + "Sigma 3a3 Tau 3a4 Upsilon 3a5 Phi 3a6 Chi 3a7 Psi 3a8 Omega 3a9 alpha 3b1 beta 3b2 "
    + "gamma 3b3 delta 3b4 epsilon 3b5 zeta 3b6 eta 3b7 theta 3b8 iota 3b9 kappa 3ba lambda 3bb "
    + "mu 3bc nu 3bd xi 3be omicron 3bf pi 3c0 rho 3c1 sigmaf 3c2 sigma 3c3 tau 3c4 upsilon 3c5 "
    + "phi 3c6 chi 3c7 psi 3c8 omega 3c9 thetasym 3d1 upsih 3d2 piv 3d6 ensp 2002 emsp 2003 "
    + "thinsp 2009 zwnj 200c zwj 200d lrm 200e rlm 200f ndash 2013 mdash 2014 lsquo 2018 "
    + "rsquo 2019 sbquo 201a ldquo 201c rdquo 201d bdquo 201e dagger 2020 Dagger 2021 bull 2022 "
    + "hellip 2026 permil 2030 prime 2032 Prime 2033 lsaquo 2039 rsaquo 203a oline 203e "
    + "frasl 2044 euro 20ac image 2111 weierp 2118 real 211c trade 2122 alefsym 2135 larr 2190 "
    + "uarr 2191 rarr 2192 darr 2193 harr 2194 crarr 21b5 lArr 21d0 uArr 21d1 rArr 21d2 "
    + "dArr 21d3 hArr 21d4 forall 2200 part 2202 exist 2203 empty 2205 nabla 2207 isin 2208 "
    + "notin 2209 ni 220b prod 220f sum 2211 minus 2212 lowast 2217 radic 221a prop 221d "
    + "infin 221e ang 2220 and 2227 or 2228 cap 2229 cup 222a int 222b there4 2234 sim 223c "
    + "cong 2245 asymp 2248 ne 2260 equiv 2261 le 2264 ge 2265 sub 2282 sup 2283 nsub 2284 "
    + "sube 2286 supe 2287 oplus 2295 otimes 2297 perp 22a5 sdot 22c5 lceil 2308 rceil 2309 "
    + "lfloor 230a rfloor 230b lang 2329 rang 232a loz 25ca spades 2660 clubs 2663 hearts 2665 "
    + "diams 2666"
  );
  for (let i = 0; i < OTHERS.length; i += 2) {
    ENTITIES.set(OTHERS[i], String.fromCharCode(parseInt(OTHERS[i + 1], 16)));
  }

  function numbered(code) {
    // 0x80 to 0x9f mean the characters of Windows-1252.
    if (code >= 0x80 && code <= 0x9f) return reading.codepage.decode(Uint8Array.of(code), 1252);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
    return String.fromCodePoint(code);
  }

  // A name that is not known stays as it is written.
  const decodeEntities = (text) => (text.includes("&")
    ? text.replace(/&(?:#([0-9]{1,8});?|#[xX]([0-9a-fA-F]{1,8});?|([A-Za-z][A-Za-z0-9]{1,9});)/g,
      (all, decimal, hex, name) => {
        if (decimal) return numbered(parseInt(decimal, 10));
        if (hex) return numbered(parseInt(hex, 16));
        return ENTITIES.get(name) ?? all;
      })
    : text);

  // ---- one pass over the tags, as the HTML parser reads them ----

  const isLetter = (code) => (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
  const GAP = /[\t\n\f\r /]*/y;
  const SPACE = /[\t\n\f\r ]*/y;
  const NAME = /[^\t\n\f\r />]*/y;
  const ATTRIBUTE = /=?[^\t\n\f\r />=]*/y;
  const NO_ATTRIBUTES = Object.freeze([]);
  const BARE_VALUE = /[^\t\n\f\r >]*/y;

  // The end of what the pattern matches at this place.
  function past(pattern, html, at) {
    pattern.lastIndex = at;
    pattern.test(html);
    return pattern.lastIndex;
  }

  // Calls on.text(from, to), on.open(name, tag), on.close(name), on.comment(from)
  // and on.raw(name, from, to) in the order of the text; a true answer ends it.
  // tag: {from, to, count, attributes: [name from, name to, value from, value to, ...]}.
  // raw: the elements whose content is text; on.raw is asked for that text.
  // A comment, a tag or a raw element without its end is read as text: the parser
  // would drop everything behind it. Every search that found nothing is not
  // repeated, so the time follows the length.
  function walk(html, raw, on) {
    const gone = new Set();
    const find = (what, from) => {
      if (gone.has(what)) return -1;
      const found = html.indexOf(what, from);
      if (found < 0) gone.add(what);
      return found;
    };
    const search = (key, pattern, from) => {
      if (gone.has(key)) return null;
      pattern.lastIndex = from;
      const found = pattern.exec(html);
      if (!found) gone.add(key);
      return found;
    };
    const ends = new Map();
    // Where a script ends: in a comment in it, <script> ... </script> is content.
    const scriptEnd = (start) => {
      if (gone.has("script")) return -1;
      const marks = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi;
      marks.lastIndex = start;
      let level = 0;
      for (let mark = marks.exec(html); mark; mark = marks.exec(html)) {
        if (mark[0] === "<!--") {
          level = Math.max(level, 1);
          marks.lastIndex -= 2; // <!--> opens and closes
        } else if (mark[0] === "-->") {
          level = 0;
        } else if (mark[1] === "") {
          if (level === 1) level = 2;
        } else if (level < 2) {
          return mark.index;
        } else {
          level = 1;
        }
      }
      gone.add("script");
      return -1;
    };
    let quotes = true;
    let from = 0;
    let at = 0;

    // The end of the tag whose name ends at `start`, or -1.
    const readTag = (start, tag) => {
      let place = start;
      while (quotes) {
        place = past(GAP, html, place);
        if (place >= html.length) return -1;
        if (html[place] === ">") return place + 1;
        const nameFrom = place;
        place = past(ATTRIBUTE, html, place);
        const nameTo = place;
        let valueFrom = place;
        let valueTo = place;
        const equals = past(SPACE, html, place);
        if (html[equals] === "=") {
          place = past(SPACE, html, equals + 1);
          const quote = html[place];
          if (quote === "\"" || quote === "'") {
            valueFrom = place + 1;
            valueTo = html.indexOf(quote, valueFrom);
            if (valueTo < 0) return -1;
            place = valueTo + 1;
          } else {
            valueFrom = place;
            place = past(BARE_VALUE, html, place);
            valueTo = place;
          }
        }
        tag.count += 1;
        if (tag.count <= LIMITS.attributes) tag.attributes.push(nameFrom, nameTo, valueFrom, valueTo);
      }
      const end = find(">", start);
      return end < 0 ? -1 : end + 1;
    };

    while (at < html.length) {
      const open = html.indexOf("<", at);
      if (open < 0) break;
      const next = html.charCodeAt(open + 1);
      const closing = next === 0x2f;
      if (isLetter(closing ? html.charCodeAt(open + 2) : next)) {
        const nameFrom = open + (closing ? 2 : 1);
        const nameTo = past(NAME, html, nameFrom);
        const tag = { from: open, to: nameTo + 1, count: 0, attributes: NO_ATTRIBUTES };
        if (html[nameTo] !== ">") {
          tag.attributes = [];
          tag.to = readTag(nameTo, tag);
        }
        if (tag.to < 0) {
          // A quote that never closes: from here on a tag ends at the next ">".
          if (!quotes) break;
          quotes = false;
          at = open;
          continue;
        }
        if (open > from && on.text?.(from, open)) return;
        from = tag.to;
        at = tag.to;
        const name = html.slice(nameFrom, Math.min(nameTo, nameFrom + 64)).toLowerCase();
        if (closing) {
          if (on.close?.(name)) return;
          continue;
        }
        if (on.open?.(name, tag)) return;
        if (!raw.has(name)) continue;
        if (!ends.has(name)) ends.set(name, new RegExp(`</${name}[\\t\\n\\f\\r />]`, "gi"));
        const end = name === "script" ? scriptEnd(at) : search(name, ends.get(name), at)?.index ?? -1;
        if (end < 0) continue;
        if (on.raw?.(name, at, end)) return;
        from = end;
        at = end;
        continue;
      }
      if (next !== 0x21 && next !== 0x3f && !closing) {
        at = open + 1;
        continue;
      }
      let end;
      let skipped = 2;
      if (html.startsWith("<!--", open)) {
        skipped = 4;
        if (html[open + 4] === ">") end = open + 5;
        else if (html.startsWith("->", open + 4)) end = open + 6;
        else {
          const found = search("comment", /--!?>/g, open + 4);
          end = found ? found.index + found[0].length : -1;
        }
      } else {
        end = find(">", open + 2) + 1 || -1;
      }
      if (open > from && on.text?.(from, open)) return;
      if (end >= 0 && on.comment?.(open)) return;
      from = end < 0 ? open + skipped : end;
      at = from;
    }
    if (html.length > from) on.text?.(from, html.length);
  }

  // The value of an attribute of a tag, or null.
  function attributeOf(html, tag, wanted) {
    const a = tag.attributes;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 1] - a[i] === wanted.length && html.slice(a[i], a[i + 1]).toLowerCase() === wanted) {
        return decodeEntities(html.slice(a[i + 2], a[i + 3]));
      }
    }
    return null;
  }

  // ---- what the parser would build ----

  const VOID = new Set(words("area base basefont bgsound br col embed frame hr image img input keygen link "
    + "meta param source track wbr"));
  const NO_ELEMENT = new Set(words("html head body"));
  const RAW = new Set(words("script style title textarea xmp iframe noembed noframes"));
  const FORMATTING = new Set(words("a b big code em font i nobr s small strike strong tt u"));
  // These end a drawing; every other tag in it is an element of the drawing.
  const LEAVES = new Set(words("br embed hr img meta"));
  const CELLS = new Set(words("td th caption"));
  const MARKERS = new Set(words("applet caption marquee object td template th"));
  const SCOPE = new Set([...MARKERS, "table"]);
  const HEADINGS = new Set(words("h1 h2 h3 h4 h5 h6"));
  // These end an open paragraph. A table does so only in standards mode.
  const BLOCKS = new Set([...HEADINGS, ...words("address article aside blockquote center dd details dialog "
    + "dir div dl dt fieldset figcaption figure footer form header hgroup hr li listing main menu nav ol "
    + "p plaintext pre search section summary ul xmp")]);
  const SPECIAL = new Set([...BLOCKS, ...SCOPE, ...VOID, ...RAW, ...words("button colgroup frameset noscript select "
    + "tbody tfoot thead tr")]);
  const NOT_FORMATTED = new Set([...BLOCKS, ...words("col colgroup table tbody tfoot thead title tr style "
    + "script template param source track link meta base caption td th")]);
  const TABLE_PARENTS = new Map(Object.entries({
    td: ["tr", "tbody", "thead", "tfoot", "table"], th: ["tr", "tbody", "thead", "tfoot", "table"],
    tr: ["tbody", "thead", "tfoot", "table"], tbody: ["table"], thead: ["table"], tfoot: ["table"],
    caption: ["table"], colgroup: ["table"], col: ["colgroup", "table"],
  }));
  // What the parser adds when one of these stands in another place than its own.
  const IMPLIED = new Map(Object.entries({
    td: { table: ["tbody", "tr"], tbody: ["tr"], thead: ["tr"], tfoot: ["tr"] },
    th: { table: ["tbody", "tr"], tbody: ["tr"], thead: ["tr"], tfoot: ["tr"] },
    tr: { table: ["tbody"] },
    col: { table: ["colgroup"] },
  }));
  const NONE = new Set();
  const TABLE_SCOPE = new Set(["table", "template"]);
  const LIST_SCOPE = new Set([...SCOPE, "ol", "ul"]);
  const BUTTON_SCOPE = new Set([...SCOPE, "button"]);

  // Follows the open elements and the formatting elements that the parser opens
  // again in every new block, without building anything. Returns "" when the text
  // may be parsed, else the reason why not.
  function check(html, elementLimit = LIMITS.elements, sizeLimit = LIMITS.html) {
    if (html.length > sizeLimit) return `has ${html.length} characters`;
    const stack = []; // {name, entry}
    const formats = []; // {name, key, open}, or null for a marker
    let elements = 0;
    let tags = 0;
    let attributes = 0;
    let foreign = false;
    let reason = "";

    const push = (name, entry = null) => {
      stack.push({ name, entry });
      elements += 1;
    };
    // The formats inside a cell or an object end with it; what a new table closes
    // leaves its formats behind.
    const popTo = (index) => {
      let ends = MARKERS.has(stack[index]?.name);
      while (stack.length > index) {
        const { name, entry } = stack.pop();
        if (entry) entry.open = false;
        if (CELLS.has(name)) ends = true;
      }
      if (ends) formats.length = Math.max(0, formats.lastIndexOf(null));
    };
    // The place of the nearest of these elements, or -1 when a barrier is nearer.
    const nearest = (names, barriers) => {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (names.includes(stack[i].name)) return i;
        if (barriers.has(stack[i].name)) return -1;
      }
      return -1;
    };
    const closeIn = (names, barriers) => {
      const index = nearest(names, barriers);
      if (index >= 0) popTo(index);
      return index >= 0;
    };
    const reopen = () => {
      let first = formats.length;
      while (first > 0 && formats[first - 1] && !formats[first - 1].open) first -= 1;
      for (; first < formats.length && elements <= elementLimit; first += 1) {
        formats[first].open = true;
        push(formats[first].name, formats[first]);
      }
    };
    // </b> with a block between: the parser moves the formatting into the block,
    // at most eight blocks deep; behind that the element stays in the list.
    const endFormatting = (name) => {
      let at = formats.length - 1;
      while (at >= 0 && formats[at] && formats[at].name !== name) at -= 1;
      const entry = at >= 0 ? formats[at] : null;
      if (!entry) return false;
      if (entry.open) {
        const place = stack.findLastIndex((item) => item.entry === entry);
        let blocks = 0;
        for (let i = place + 1; i < stack.length; i += 1) {
          if (stack[i].name === "table") return true;
          if (SPECIAL.has(stack[i].name)) blocks += 1;
        }
        elements += blocks;
        if (blocks >= 8) return true;
        if (blocks === 0) popTo(place);
        else stack.splice(place, 1);
      }
      formats.splice(at, 1);
      return true;
    };
    const verdict = () => {
      if (elements > elementLimit) reason = `makes more than ${elementLimit} elements`;
      else if (stack.length > LIMITS.depth) reason = `is nested more than ${LIMITS.depth} levels deep`;
      else if (formats.length > LIMITS.formats) reason = `leaves more than ${LIMITS.formats} formats open`;
      else if (attributes > 5 * elementLimit) reason = `has more than ${5 * elementLimit} attributes`;
      else if (tags > 4 * elementLimit) reason = `has more than ${4 * elementLimit} tags`;
      return reason !== "";
    };

    walk(html, {
      has: (name) => !foreign && RAW.has(name),
    }, {
      text(from, to) {
        // White space between the parts of a table opens nothing.
        if (formats.length > 0 && past(SPACE, html, from) < to) reopen();
        return verdict();
      },
      comment(at) {
        elements += 1;
        if (foreign && html.startsWith("<![CDATA[", at)) reason = "has CDATA in a drawing";
        return reason !== "" || verdict();
      },
      open(name, tag) {
        tags += 1;
        attributes += tag.count;
        if (tag.count > LIMITS.attributes) {
          reason = `has an element with ${tag.count} attributes`;
          return true;
        }
        if (name === "svg" || name === "math") foreign = true;
        if (foreign && !LEAVES.has(name)) {
          // In a drawing nothing is closed by itself. It is not followed where the
          // drawing ends: everything behind it is counted in the same way.
          reopen();
          const entry = FORMATTING.has(name) ? { name, key: "", open: true } : null;
          if (entry) formats.push(entry);
          push(name, entry);
          return verdict();
        }
        if (NO_ELEMENT.has(name)) return verdict();
        const parents = TABLE_PARENTS.get(name);
        if (parents) {
          // Outside a table these tags are not read.
          if (nearest(["table"], NONE) < 0) return verdict();
          const parent = nearest(parents, TABLE_SCOPE);
          if (parent >= 0) popTo(parent + 1);
          for (const added of IMPLIED.get(name)?.[stack.at(-1)?.name] ?? []) push(added);
        } else if (name === "table") {
          const around = nearest(["table"], new Set(["td", "th", "caption", "template"]));
          if (around >= 0) popTo(around);
        }
        if (name === "li" || name === "dd" || name === "dt") {
          const same = name === "li" ? ["li"] : ["dd", "dt"];
          for (let i = stack.length - 1; i >= 0; i -= 1) {
            const open = stack[i].name;
            if (same.includes(open)) {
              popTo(i);
              break;
            }
            if (SPECIAL.has(open) && !["address", "div", "p"].includes(open)) break;
          }
        }
        if (BLOCKS.has(name)) closeIn(["p"], BUTTON_SCOPE);
        const top = stack.at(-1)?.name;
        if ((HEADINGS.has(name) && HEADINGS.has(top)) || (name === "option" && top === "option")) {
          popTo(stack.length - 1);
        }
        if (name === "button") closeIn(["button"], SCOPE);
        if (name === "nobr") reopen();
        if (name === "a" || name === "nobr") endFormatting(name);
        if (!NOT_FORMATTED.has(name)) reopen();
        if (VOID.has(name)) {
          elements += 1;
          return verdict();
        }
        if (!FORMATTING.has(name)) {
          push(name);
          if (MARKERS.has(name)) formats.push(null);
          return verdict();
        }
        // The parser keeps three equal ones at most.
        const entry = { name, key: html.slice(tag.from, tag.to), open: true };
        let equal = 0;
        for (let i = formats.length - 1; i >= 0 && formats[i]; i -= 1) {
          if (formats[i].key !== entry.key) continue;
          equal += 1;
          if (equal < 3) continue;
          formats.splice(i, 1);
          break;
        }
        formats.push(entry);
        push(name, entry);
        return verdict();
      },
      close(name) {
        tags += 1;
        if (NO_ELEMENT.has(name)) return verdict();
        if (foreign) {
          if (stack.at(-1)?.name === name) popTo(stack.length - 1);
          else if (name === "p" || name === "br") elements += 1;
          return verdict();
        }
        if (name === "p" || name === "br") {
          if (name === "br" || !closeIn(["p"], BUTTON_SCOPE)) elements += 1;
        } else if (HEADINGS.has(name)) {
          closeIn([...HEADINGS], SCOPE);
        } else if (name === "li") {
          closeIn(["li"], LIST_SCOPE);
        } else if (name === "table" || TABLE_PARENTS.has(name)) {
          const index = nearest([name], TABLE_SCOPE);
          if (index >= 0) popTo(index);
        } else if (BLOCKS.has(name) || MARKERS.has(name) || name === "button") {
          closeIn([name], SCOPE);
        } else if (!FORMATTING.has(name) || !endFormatting(name)) {
          for (let i = stack.length - 1; i >= 0; i -= 1) {
            if (stack[i].name === name) {
              popTo(i);
              break;
            }
            if (SPECIAL.has(stack[i].name)) break;
          }
        }
        return verdict();
      },
    });
    return reason;
  }

  // ---- the words of a body ----

  const HIDDEN_RAW = new Set(["script", "style", "title"]);
  const TEXT_RAW = new Set([...HIDDEN_RAW, "textarea", "xmp"]);
  const LINES = new Set([...BLOCKS, ...words("caption option table tbody tfoot thead tr")]);

  // Tags out, entities decoded, a line for every block, a tab between cells.
  // Returns {text, cut}. Needs no window and takes any text.
  function toText(html, limit = LIMITS.text) {
    const out = [];
    let size = 0;
    let cut = false;
    let gap = ""; // what comes before the next word
    let cells = 0;
    let cellAt = -1; // the size when the last cell began
    let kept = 0; // open elements that keep their line ends
    let foreign = false; // in a drawing, title and style are ordinary elements
    const add = (piece) => {
      out.push(piece);
      size += piece.length;
    };
    const say = (value) => {
      if (value === "") return;
      if (gap !== "" && size > 0) add(gap);
      gap = "";
      if (size + value.length > limit) {
        add(value.slice(0, Math.max(0, limit - size)));
        cut = true;
      } else {
        add(value);
      }
    };
    const plain = (from, to) => {
      if (kept > 0) {
        say(decodeEntities(html.slice(from, to)));
        return cut;
      }
      const raw = html.slice(from, to);
      const text = /[\t\n\f\r ]/.test(raw) ? raw.replace(/[\t\n\f\r ]+/g, " ") : raw;
      const first = text.startsWith(" ") ? 1 : 0;
      const last = text.length > first && text.endsWith(" ") ? text.length - 1 : text.length;
      if (first && gap === "") gap = " ";
      say(decodeEntities(text.slice(first, last)));
      if (last < text.length && gap === "") gap = " ";
      return cut;
    };
    // The first paragraph of a cell begins no line.
    const line = (name) => {
      if (size !== cellAt || name === "table" || TABLE_PARENTS.has(name)) gap = "\n";
    };
    walk(html, { has: (name) => !foreign && TEXT_RAW.has(name) }, {
      text: plain,
      raw(name, from, to) {
        if (HIDDEN_RAW.has(name)) return false;
        gap = "\n";
        say(decodeEntities(html.slice(from, to)));
        gap = "\n";
        return cut;
      },
      open(name) {
        if (name === "br") {
          if (gap === "\n") add("\n");
          gap = "\n";
        } else if (name === "td" || name === "th") {
          if (cells > 0) {
            // The words of a cell stay in the line of the row.
            add("\t");
            gap = "";
          }
          cells += 1;
          cellAt = size;
        } else if (LINES.has(name)) {
          line(name);
        }
        if (name === "tr") cells = 0;
        if (name === "svg" || name === "math") foreign = true;
        if (name === "pre" || name === "listing") kept += 1;
        return false;
      },
      close(name) {
        if (LINES.has(name)) line(name);
        if (name === "table") cells = 1;
        if ((name === "pre" || name === "listing") && kept > 0) kept -= 1;
        return false;
      },
    });
    return { text: out.join("").replaceAll("\0", "").replaceAll("\u00a0", " ").trim(), cut };
  }

  // ---- addresses of pictures ----

  // Characters a browser ignores inside an address.
  // eslint-disable-next-line no-control-regex
  const IGNORED = /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g;
  const isRemote = (address) => /^(?:https?:|ftp:|[\\/]{2})/i.test(address.replace(IGNORED, ""));

  // An address as a key: without case, percent-encoding and "cid:".
  function addressKey(address) {
    const text = address.trim().replace(/^cid:/i, "");
    try {
      return decodeURIComponent(text).toLowerCase();
    } catch {
      return text.toLowerCase();
    }
  }

  // The addresses of all pictures of a sanitised body, each once.
  function pictures(html) {
    const found = new Set();
    walk(html, NONE, {
      open(name, tag) {
        if (tag.count === 0) return false;
        for (const attribute of ["src", "background"]) {
          const value = attributeOf(html, tag, attribute);
          if (value) found.add(value);
        }
        return false;
      },
    });
    return [...found];
  }

  // ---- before the sanitiser ----

  const tame = (css) => css.replace(/\s+/g, " ");
  // The sanitiser and CS.cssText look at such a value again from every character.
  const fits = (value) => value.length <= LIMITS.word
    || value.split(/[\s(),/*+]+/).every((part) => part.length <= LIMITS.word);

  // The rules of the style sheets and how much work each tag and class makes;
  // null when there are none or the parts are not loaded.
  function readRules(styleText) {
    if (!styleText.trim()) return null;
    const { parseRules, matchSimple } = CS.cssText;
    const weights = new Map();
    for (const rule of parseRules(styleText)) {
      for (const selector of rule.selectors ?? []) {
        const simple = matchSimple(selector.replace(/^(a[^:]*):link$/i, "$1"));
        if (!simple) continue;
        const key = simple.classes.length ? `.${simple.classes[0]}` : simple.tag;
        weights.set(key, (weights.get(key) ?? 0) + rule.decls.length + 1);
      }
    }
    return weights.size > 0 ? { weights, match: CS.paste.officeCss.compile(styleText).match } : null;
  }

  // The sanitiser returns what is in body, so the styles of body itself go onto a
  // div around it. True when the document was changed.
  function wrapBody(document, allowed) {
    const { body } = document;
    if (body?.localName !== "body") return false;
    const kept = CS.cssText.parseDecls(body.getAttribute("style") ?? "")
      .filter((d) => allowed.has(d.name) && fits(d.value));
    const holds = (node) => (node.nodeType === 3 ? node.nodeValue.trim() !== ""
      : node.nodeType === 1 && node.localName !== "style" && node.localName !== "script");
    if (kept.length === 0 || ![...body.childNodes].some(holds)) return false;
    const around = document.createElement("div");
    around.setAttribute("style", kept.map((d) => `${d.name}: ${d.value}`).join("; "));
    while (body.firstChild) around.appendChild(body.firstChild);
    body.appendChild(around);
    return true;
  }

  // Parses the body in an inert document and gives it back with the rules of its
  // style sheets in the elements, the colour of a background as background-color,
  // and without the addresses of remote pictures. addresses: Map of keys to the
  // cid: address of a file, for pictures named another way.
  // Returns {html, elements, reason, removed, notes}; with a reason there is no html.
  function prepare(html, window, addresses = new Map(), elementLimit = LIMITS.elements) {
    const document = new window.DOMParser().parseFromString(html, "text/html");
    const all = [...document.querySelectorAll("*")];
    const result = { html: "", elements: all.length, reason: "", removed: new Map(), notes: [] };
    if (all.length > elementLimit) {
      result.reason = `makes more than ${elementLimit} elements`;
      return result;
    }
    const depths = new Map();
    for (const element of all) {
      const depth = (depths.get(element.parentNode) ?? 0) + 1;
      depths.set(element, depth);
      if (depth > LIMITS.depth) {
        result.reason = `is nested more than ${LIMITS.depth} levels deep`;
        return result;
      }
    }

    const styleText = tame(all.filter((e) => e.localName === "style").map((e) => e.textContent).join("\n"));
    let rules = null;
    if (styleText.length > LIMITS.styleText) result.notes.push("the style sheets are too long and not used");
    else rules = readRules(styleText);
    const allowed = new Set([...CS.sanitize.styleProperties(), "display", "visibility"]);
    const cache = new Map();
    let work = 0;

    // The style attribute this element gets, or null when it stays.
    const styleFor = (tag, classes, linked, own) => {
      const names = classes ? classes.split(/\s+/) : [];
      let weight = 0;
      if (rules) {
        weight = rules.weights.get(tag) ?? 0;
        for (const name of names) weight += rules.weights.get(`.${name}`) ?? 0;
        work += weight;
        if (work > LIMITS.ruleWork) {
          rules = null;
          weight = 0;
          result.notes.push("the style sheets have too many rules and are used in part");
        }
      }
      const text = tame(own);
      const decls = CS.cssText.parseDecls(text);
      const usable = decls.filter((d) => fits(d.value));
      const pairs = [];
      let changed = usable.length < decls.length || text.length < own.length - 32;
      for (const d of usable) {
        const color = d.name === "background" ? CS.paste.officeCss.expand(d.name, d.value) : [];
        if (color.length > 0) changed = true;
        for (const [name, value] of color.length > 0 ? color : [[d.name, d.value]]) {
          pairs.push([name, value, d.important]);
        }
      }
      if (weight === 0 && !changed) return null;
      if (rules && cache.size >= LIMITS.styles) {
        rules = null;
        weight = 0;
        result.notes.push("the body has too many different styles; the style sheets are used in part");
      }
      const written = new Set(pairs.map(([name]) => name));
      const map = weight > 0 ? rules.match(tag, names, linked, pairs)
        : new Map([...pairs.filter((p) => !p[2]), ...pairs.filter((p) => p[2])]);
      return [...map].filter(([name, value]) => written.has(name) || (allowed.has(name) && fits(value)))
        .map(([name, value]) => `${name}: ${value}`).join("; ");
    };

    const remote = (address) => {
      const key = address.trim().slice(0, 500);
      if (result.removed.size < 100 || result.removed.has(key)) {
        result.removed.set(key, (result.removed.get(key) ?? 0) + 1);
      }
    };

    let changed = false;
    for (const element of all) {
      for (const name of ["src", "background", "poster", "srcset"]) {
        const value = element.getAttribute(name);
        if (value === null) continue;
        const file = name === "srcset" ? undefined : addresses.get(addressKey(value));
        if (file !== undefined && !/^\s*cid:/i.test(value)) {
          element.setAttribute(name, file);
          changed = true;
        } else if (name === "srcset" || isRemote(value)) {
          remote(value);
          element.removeAttribute(name);
          changed = true;
        }
      }
      const own = element.getAttribute("style") ?? "";
      const classes = (element.getAttribute("class") ?? "").trim();
      if (own === "" && !rules) continue;
      const linked = element.hasAttribute("href");
      const key = `${element.localName}\n${classes}\n${linked}\n${own}`;
      if (!cache.has(key)) cache.set(key, styleFor(element.localName, classes, linked, own));
      const style = cache.get(key);
      if (style === null) continue;
      changed = true;
      if (style === "") element.removeAttribute("style");
      else element.setAttribute("style", style);
    }
    if (wrapBody(document, allowed)) changed = true;
    result.html = changed ? document.documentElement.outerHTML : html;
    return result;
  }

  reading.html = {
    check, prepare, toText, pictures, addressKey, isRemote, limits: LIMITS,
  };
})((globalThis.CS = globalThis.CS || {}));
