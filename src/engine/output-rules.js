/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.out: rules for HTML that other mail programs show correctly.
// The rule ids and their reasons are listed in docs/output-rules.md.
// Needs engine/css-text.js loaded first.
(function (CS) {
  "use strict";

  const FONTS = [
    ["Aptos", "Calibri", "Arial", "Helvetica", "sans-serif"],
    ["Aptos Display", "Aptos", "Calibri", "Arial", "sans-serif"],
    ["Calibri", "Carlito", "Arial", "sans-serif"],
    ["Cambria", "Caladea", "Georgia", "serif"],
    ["Arial", "Helvetica", "sans-serif"],
    ["Helvetica", "Arial", "sans-serif"],
    ["Verdana", "Geneva", "sans-serif"],
    ["Tahoma", "Verdana", "sans-serif"],
    ["Trebuchet MS", "Tahoma", "sans-serif"],
    ["Georgia", "Times New Roman", "serif"],
    ["Times New Roman", "Times", "serif"],
    ["Garamond", "Georgia", "serif"],
    ["Courier New", "Courier", "monospace"],
    ["Consolas", "Courier New", "monospace"],
    ["Segoe UI", "Tahoma", "Arial", "sans-serif"],
  ];
  const BY_NAME = new Map(FONTS.map((chain) => [chain[0].toLowerCase(), chain]));
  // Families of the Office themes: Office has them, and what is pasted from it names them.
  // Not in FONTS: a stack that came with a clip is not changed.
  const OFFICE = new Set(["aptos narrow", "calibri light"]);
  const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"]);

  // Single quotes: the stack goes into a style="..." attribute.
  const quoteName = (name) =>
    GENERIC.has(name) || /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) ? name : `'${name}'`;

  function fontStack(name) {
    const plain = String(name ?? "").split(",")[0].replace(/["'\\;:{}<>()]/g, "")
      .replace(/\s+/g, " ").trim();
    if (plain === "") return "sans-serif";
    const chain = BY_NAME.get(plain.toLowerCase())
      || (GENERIC.has(plain.toLowerCase()) ? [plain.toLowerCase()] : [plain, "sans-serif"]);
    return chain.map(quoteName).join(", ");
  }

  const RULES = [
    "inline-only", "class-format", "pt-sizes", "pt-spacing", "pt-borders", "px-sizes",
    "margin-blocks", "margin-negative", "margin-both", "box-on-cell", "boxes-as-tables",
    "table-attrs", "cell-width", "cell-font", "cell-bgcolor", "img-size", "img-wrap",
    "list-start", "line-height-exact", "word-ignored", "border-max", "font-stack", "color-hex",
    "html-size", "address-local", "address-mail", "data-cs", "mso-only", "ui-markup",
    "line-height-word", "line-height-percent", "quote-style", "table-side", "table-held", "row-empty", "cell-own-font", "picture-border", "list-marker",
  ];

  const HTML_LIMIT = 90 * 1024;
  const MAX_BORDER_PT = 6;
  const MAX_BORDER_PX = 8;

  const MARGIN_BLOCKS = new Set([
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "table", "div", "pre", "address",
    "blockquote",
  ]);
  const INLINE_TAGS = new Set([
    "span", "a", "b", "i", "u", "s", "em", "strong", "font", "sub", "sup", "br", "img", "code",
    "small", "big", "strike", "del", "ins", "mark", "abbr", "cite", "q", "label",
  ]);
  const BOXES = new Set(["td", "th", "table"]);
  const PX_SIZED = new Set(["table", "td", "th", "tr", "col", "colgroup", "img"]);
  const UI_TAGS = new Set([
    "script", "form", "input", "button", "select", "textarea", "iframe", "object", "embed",
  ]);
  const ADDRESS_ATTRIBUTES = ["href", "src", "srcset", "background", "poster", "cite", "action"];
  // Parts of the message that the writer did not write: quote, forwarded message, signature.
  const FENCED = "blockquote[type=cite], .moz-cite-prefix, .moz-forward-container, .moz-signature";
  // Our own attributes that may stay in a message; they have no look.
  const MARKERS = new Set(["data-cs-style", "data-cs-num", "data-cs-table-style"]);
  const KEYWORD = /^(auto|inherit|initial|unset)$/i;
  // The kinds of list mark that Word shows as they are.
  const WORD_MARKS = /^(disc|circle|square|decimal|(lower|upper)-(alpha|latin|roman)|none|inherit|initial|unset)$/i;
  const INLINE = /^(a|b|big|code|em|font|i|kbd|s|samp|small|span|strong|sub|sup|tt|u)$/;
  const BORDER_STYLES = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i;
  const ZERO = /^[+-]?(0+(\.0*)?|\.0+)([a-z]+|%)?$/i;
  const PT = /^[+-]?(\d+(\.\d+)?|\.\d+)pt$/i;

  const isPt = (token) => PT.test(token) || ZERO.test(token) || KEYWORD.test(token);
  const isLength = (token) => /^[+-]?(\d|\.\d)/.test(token) || /^(thin|medium|thick)$/i.test(token);
  const isColorOk = (token) => /^(#[0-9a-f]{6}|transparent|inherit)$/i.test(token);
  const compact = (value) => value.replace(/\s+/g, "").toLowerCase();

  // srcset lists several addresses, each with an optional size after it.
  const addressesOf = (name, value) =>
    (name === "srcset" ? value.split(",").map((entry) => entry.trim().split(/\s+/)[0]) : [value])
      .map(compact);

  function utf8Length(text) {
    let bytes = 0;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return bytes;
  }

  function pathOf(element) {
    const parts = [];
    for (let node = element; node && node.localName !== "html"; node = node.parentElement) {
      const name = node.localName;
      if (name === "body" || name === "head") {
        parts.unshift(name);
        break;
      }
      let index = 1;
      for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.localName === name) index += 1;
      }
      parts.unshift(`${name}[${index}]`);
    }
    return parts.join(">") || "html";
  }

  function styledClasses(doc) {
    const names = new Set();
    for (const style of doc.querySelectorAll("style")) {
      for (const rule of CS.cssText.parseRules(style.textContent)) {
        for (const selector of rule.selectors || []) {
          for (const m of selector.matchAll(/\.(-?[_A-Za-z][_A-Za-z0-9-]*)/g)) names.add(m[1]);
        }
      }
    }
    return names;
  }

  function checkFontFamily(value, add) {
    if (/^(inherit|initial|unset)$/i.test(value.trim())) return;
    const families = CS.cssText.splitValue(value, ",");
    if (families.length === 0) return;
    if (!GENERIC.has(families[families.length - 1].toLowerCase())) {
      add("font-stack", "error", `font stack "${value}" does not end in a generic family`);
    }
    for (const family of families) {
      if (/\s/.test(family) && !/^(".*"|'.*')$/.test(family)) {
        add("font-stack", "error", `font name ${family} has spaces and is not quoted`);
      }
    }
  }

  function checkColor(token, what, add) {
    if (!isColorOk(token)) add("color-hex", "error", `${what}: colour ${token} is not #rrggbb`);
  }

  // One declaration of a style attribute.
  function checkDecl(tag, element, d, add) {
    const name = d.name;
    const value = d.value;
    const tokens = CS.cssText.splitValue(value);

    if (name.startsWith("mso-") && !/^mso-line-height-(rule|alt)$/.test(name)) {
      add("mso-only", "error", `Office property ${name} is left in the message`);
      return;
    }
    if (/url\(\s*["']?\s*(file|blob):/i.test(value)) {
      add("address-local", "error", `${name} points to a local address`);
    }

    if (name === "font-size" && !/^(inherit|initial|unset)$/i.test(value) && !PT.test(value)) {
      add("pt-sizes", "error", `font-size ${value} is not in pt`);
    }
    if (name === "font") {
      const { "font-size": size, "font-family": families } = CS.cssText.fontParts(value);
      if (families) {
        if (!PT.test(size)) add("pt-sizes", "error", `font size ${size} is not in pt`);
        checkFontFamily(families, add);
      }
    }
    if (name === "font-family") checkFontFamily(value, add);

    const margin = /^margin(-top|-right|-bottom|-left)?$/.test(name);
    const padding = /^padding(-top|-right|-bottom|-left)?$/.test(name);
    if (margin || padding || name === "text-indent") {
      for (const token of tokens) {
        if (!isPt(token)) add("pt-spacing", "error", `${name} ${token} is not in pt`);
        if (margin && /^-/.test(token) && !ZERO.test(token)) {
          add("margin-negative", "error", `${name} ${token} is negative`);
        }
      }
    }
    if (name === "line-height" && !/^(normal|inherit|initial|unset|\d*\.?\d+%?)$/i.test(value)
        && !isPt(value)) {
      add("pt-spacing", "error", `line-height ${value} is neither a multiple nor in pt`);
    }

    const border = /^border(-top|-right|-bottom|-left)?(-width|-style|-color)?$/.exec(name);
    if (border) {
      const [, side, part] = border;
      for (const token of tokens) {
        if (BORDER_STYLES.test(token) || KEYWORD.test(token) || part === "-style") continue;
        if (part === "-width" || (!part && isLength(token))) {
          const pt = CS.cssText.toPt(token);
          if (!PT.test(token) && !ZERO.test(token) && !/^(thin|medium|thick)$/i.test(token)) {
            add("pt-borders", "error", `${name} width ${token} is not in pt`);
          }
          if (pt !== null && pt > MAX_BORDER_PT) {
            add("border-max", "error", `${name} width ${token} is above ${MAX_BORDER_PT}pt`);
          }
        } else {
          checkColor(token, name, add);
        }
      }
      const visible = !/^(none|hidden|0[a-z]*)(\s|$)/i.test(value);
      if (side && !BOXES.has(tag) && tag !== "hr") {
        add("box-on-cell", "error", `${name} on <${tag}>: one-side borders only on table cells`);
      } else if (!side && visible && !BOXES.has(tag) && tag !== "img" && tag !== "hr") {
        add("boxes-as-tables", "error", `${name} on <${tag}>: a box must be a one-cell table`);
      }
    }
    if (name === "color" || name === "background-color" || name === "text-decoration-color") {
      checkColor(value, name, add);
    }
    if (name === "background") {
      for (const token of tokens) {
        if (/^(#|rgb|hsl)/i.test(token) || CS.cssText.normalizeColor(token)) {
          checkColor(token, name, add);
        }
      }
      if (/url\(|gradient\(/i.test(value)) {
        add("word-ignored", "warn", "background picture is ignored by some mail programs");
      }
    }

    if (padding && !BOXES.has(tag) && !tokens.every((token) => ZERO.test(token))) {
      add("box-on-cell", "error", `${name} on <${tag}>: padding only on table cells`);
    }
    if (name === "width" || name === "height") {
      if (!BOXES.has(tag) && !["img", "col", "colgroup"].includes(tag)) {
        add("box-on-cell", "error", `${name} on <${tag}>: sizes only on tables, cells and pictures`);
      }
      if (PX_SIZED.has(tag) && !/^([\d.]+(px|%))$/i.test(value) && !ZERO.test(value)
          && !KEYWORD.test(value)) {
        add("px-sizes", "error", `${name} ${value} on <${tag}> is not in px`);
      }
    }

    if (name === "box-shadow" || /^border(-\w+)*-radius$/.test(name) || name === "max-width"
        || /^(flex|grid|counter)(-|$)/.test(name)
        || (name === "background-image" && !/^none$/i.test(value))
        || (name === "display" && /^(inline-)?(flex|grid)$/i.test(value))
        || (name === "content" && /counters?\(/i.test(value))) {
      add("word-ignored", "warn", `${name}: ${value} is ignored by some mail programs`);
    }
  }

  function checkMargins(tag, element, props, add) {
    const names = [...props.keys()].filter((n) => /^margin(-top|-right|-bottom|-left)?$/.test(n));
    if (names.length === 0) return;
    // A floated picture keeps its distance from the text with a margin.
    const floated = tag === "img" && /^(left|right)$/i.test(props.get("float") || "");
    if (floated) return;
    if (!MARGIN_BLOCKS.has(tag)) {
      add("margin-blocks", INLINE_TAGS.has(tag) ? "error" : "warn",
        `margin on <${tag}>: only text blocks, lists, list items and tables keep it`);
    }
    if (!props.has("margin") && !(props.has("margin-top") && props.has("margin-bottom"))) {
      add("margin-both", "error", "margin needs both a top and a bottom value");
    }
  }

  const isKindOnly = (list) => GENERIC.has(String(list ?? "").trim().toLowerCase());

  // Whether an element round this one names a font family ("family") or a size ("size").
  function saysFont(element, what) {
    for (let n = element.parentElement; n; n = n.parentElement) {
      const style = n.getAttribute("style") || "";
      if (CS.cssText.getProp(style, "font") !== null || CS.cssText.getProp(style, `font-${what}`) !== null) return true;
      if (n.localName === "font" && n.hasAttribute(what === "size" ? "size" : "face")) return true;
    }
    return false;
  }

  // The side on which the blocks round an element put what stands in them, as Word reads it: "left",
  // "right", "center", or "" for none. What is said nearest counts; a cell takes nothing over from outside
  // its table. A header cell that says nothing itself is centred, whatever its row or table says.
  function sideAround(element) {
    for (let n = element.parentElement; n && n.localName !== "body"; n = n.parentElement) {
      const css = (CS.cssText.getProp(n.getAttribute("style") || "", "text-align") ?? "").toLowerCase();
      if (/^(left|right|center)$/.test(css)) return css;
      const align = n.localName === "center" ? "center" : (n.getAttribute("align") ?? "").toLowerCase();
      if (n.localName === "table") break;
      if (/^(left|right|center)$/.test(align)) return align;
      if (n.localName === "th" && css === "" && align === "") return "center";
    }
    return "";
  }

  // What margins alone say of the place of a table and Word does not show: "side" for the centre or the
  // right, "held" for the left in a block that puts it elsewhere; null when Word shows it.
  function placeLost(element, props) {
    const [t, r = t, , l = r] = CS.cssText.splitValue(props.get("margin") || "0");
    const auto = (side, short) => /^auto$/i.test(props.get(`margin-${side}`) ?? short);
    const align = (element.getAttribute("align") || "").toLowerCase();
    if (/^(left|right)$/.test(align) || /^(left|right)$/i.test(props.get("float") || "") || align === "center") return null;
    const side = sideAround(element);
    if (auto("left", l)) return side === (auto("right", r) ? "center" : "right") ? null : "side";
    return auto("right", r) && /^(right|center)$/.test(side) ? "held" : null;
  }

  // Whether a style draws a line round the element or on one side of it.
  const drawsBorder = (decls) => decls.some(({ name, value }) => {
    if (!/^border(-top|-right|-bottom|-left)?(-style)?$/.test(name)) return false;
    const tokens = CS.cssText.splitValue(value);
    return tokens.some((t) => BORDER_STYLES.test(t) && !/^(none|hidden)$/i.test(t)) && !tokens.some((t) => ZERO.test(t));
  });

  const CLEAR = /^(transparent|rgba\((?:[^(),]+,){3}\s*0*\.?0+%?\s*\))$/i;
  // Whether a border of a picture is seen on one side at least: a transparent one is not. isOn: its
  // attribute draws one on every side.
  function showsBorder(decls, isOn) {
    const drawn = [isOn, isOn, isOn, isOn], clear = [false, false, false, false];
    for (const decl of decls) {
      const m = /^border(?:-(top|right|bottom|left))?(?:-(style|color))?$/.exec(decl.name);
      if (!m) continue;
      const tokens = CS.cssText.splitValue(decl.value), [t, r = t, b = t, l = r] = tokens;
      ["top", "right", "bottom", "left"].forEach((side, i) => {
        if (m[1] && m[1] !== side) return;
        if (drawsBorder([decl])) drawn[i] = true;
        if (m[2] === "color") clear[i] = CLEAR.test(m[1] ? t : [t, r, b, l][i]);
        else if (!m[2]) clear[i] = tokens.some((token) => CLEAR.test(token));
      });
    }
    return drawn.some((is, i) => is && !clear[i]);
  }

  // The mark that a list or an item of one names, also in the short form; "" for none of its own.
  function markOf(decls) {
    let mark = "";
    for (const { name, value } of decls) {
      if (name === "list-style-type") mark = value;
      else if (name === "list-style") mark = CS.cssText.splitValue(value).find((t) => !/^(inside|outside|none|url\(.*)$/i.test(t)) ?? "";
    }
    return mark;
  }

  // What Word does with the line height of a block, as a text; null when it shows it. A whole number it
  // reads as it is.
  function lineFault(style, alt) {
    const line = CS.cssText.lineHeightOf(style), wants = CS.cssText.wordLineOf(style);
    if (alt === undefined) return wants && Number(line) % 1 !== 0 ? `line-height ${line} without a unit: Word shows single lines` : null;
    return alt === (wants ?? line) ? null : `mso-line-height-alt ${alt} beside line-height ${line ?? "normal"}: Word shows another line spacing`;
  }

  // ---- larger letters than the line was measured for ----
  const NAMED_PT = {
    "xx-small": 6.75, "x-small": 7.5, small: 9.75, medium: 12, large: 13.5, "x-large": 18, "xx-large": 24, "xxx-large": 36,
  };
  const FONT_PT = [7.5, 9.75, 12, 13.5, 18, 24, 36]; // <font size="1"> to "7"
  const TAG_TIMES = { h1: 2, h2: 1.5, h3: 1.17, h5: 0.83, h6: 0.67, big: 1.2, small: 1 / 1.2, sub: 1 / 1.2, sup: 1 / 1.2 };
  const styleOf = (element) => element.getAttribute("style") || "";

  // The size in pt that an element gives its text, inside text of `outer` pt.
  function sizeIn(element, outer) {
    let size = outer * (TAG_TIMES[element.localName] ?? 1);
    const [, sign, number] = (element.localName === "font" && /^\s*([+-]?)(\d+)/.exec(element.getAttribute("size") ?? "")) || [];
    if (number) size = FONT_PT[Math.min(7, Math.max(1, sign ? 3 + Number(sign + number) : Number(number))) - 1];
    for (const { name, value } of CS.cssText.parseDecls(styleOf(element))) {
      const css = (name === "font-size" ? value : (name === "font" && CS.cssText.fontParts(value)["font-size"]) || "").toLowerCase();
      const times = /^(\d*\.?\d+)(em|rem|%)$/.exec(css);
      if (css === "inherit") size = outer;
      else if (times) size = (times[2] === "rem" ? 12 : outer) * (Number(times[1]) / (times[2] === "%" ? 100 : 1));
      else if (css === "larger" || css === "smaller") size = outer * (css === "larger" ? 1.2 : 1 / 1.2);
      else size = NAMED_PT[css] ?? (CS.cssText.toPt(css) || size);
    }
    return size;
  }
  // Text that names no size is taken for that of a new message, 12 pt.
  const sizeAt = (element) => sizeIn(element, element.parentElement ? sizeAt(element.parentElement) : 12);

  // Whether letters above `limit` pt stand in the element on lines whose height comes from outside it.
  function holdsLarger(element, size, limit) {
    if (size > limit && [...element.childNodes].some((n) => n.nodeType === 3 && n.data.trim() !== "")) return true;
    return [...element.children].some((child) => CS.cssText.lineHeightOf(styleOf(child)) === null
      && holdsLarger(child, sizeIn(child, size), limit));
  }

  // A line height in per cent is worked out once, from the letters of the block that says it.
  function isLineTooLow(element) {
    if (!/^\d*\.?\d+%$/.test(CS.cssText.lineHeightOf(styleOf(element)) ?? "")) return false;
    const size = sizeAt(element);
    return holdsLarger(element, size, size + 0.01);
  }

  // ---- rows without text ----
  // The line height of a font by its size, as Word shows it; 1.15 for the others.
  const LINE_TIMES = { calibri: 1.22, aptos: 1.22, verdana: 1.21, tahoma: 1.2, "segoe ui": 1.33 };
  // The height in pt of the line that text in an element would have in Word.
  function lineOf(inner) {
    const size = sizeAt(inner);
    let font = null, line = null;
    for (let n = inner; n; n = n.parentElement) {
      const style = styleOf(n);
      font ??= CS.cssText.getProp(style, "font-family") ?? CS.cssText.fontParts(CS.cssText.getProp(style, "font"))["font-family"]
        ?? (n.localName === "font" ? n.getAttribute("face") : null);
      line ??= CS.cssText.lineHeightOf(style);
    }
    const name = String(font ?? "").split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    const single = size * (LINE_TIMES[name] ?? 1.15), [, times, unit] = /^(\d*\.?\d+)(%?)$/.exec(line ?? "") ?? [];
    return times ? single * (Number(times) / (unit ? 100 : 1)) : CS.cssText.toPt(line) || single;
  }

  // The height in pt that an empty cell shows between its paddings: its lines, and the margins its blocks
  // name, of which the larger one counts where two meet.
  function lineIn(cell) {
    const marginOf = (el, side) => {
      const { margin, [`margin-${side}`]: own } = Object.fromEntries(CS.cssText.parseDecls(styleOf(el)).map((d) => [d.name, d.value]));
      const [top, , bottom = top] = CS.cssText.splitValue(margin ?? "");
      const value = own ?? (side === "top" ? top : bottom), em = /^(\d*\.?\d+)em$/i.exec(value ?? "");
      return Math.max(0, (em ? Number(em[1]) * sizeAt(el) : CS.cssText.toPt(value)) || 0);
    };
    let height = 0, space = 0, lines = 0;
    const walk = (el) => {
      for (const child of el.children) {
        if (child.localName === "br") {
          height += space + lineOf(el);
          space = 0;
          lines += 1;
          continue;
        }
        const isBlock = !INLINE_TAGS.has(child.localName);
        if (isBlock) space = Math.max(space, marginOf(child, "top"));
        walk(child);
        if (isBlock) space = Math.max(space, marginOf(child, "bottom"));
      }
    };
    walk(cell);
    return lines ? height + space : lineOf(cell);
  }

  // The rows of a table that show a line while writing but hold no text at all: Word shows only the
  // padding of their cells. Not a row that says its height, nor one that no cell of its own can hold up.
  function emptyRows(table) {
    const isHigh = (el) => parseFloat(CS.cssText.getProp(styleOf(el), "height") ?? el.getAttribute("height")) > 0;
    const isHidden = (el) => /^none$/i.test(CS.cssText.getProp(styleOf(el), "display") ?? "");
    return [...table.rows].filter((row) => {
      const cells = [...row.cells];
      return cells.some((cell) => cell.querySelector("br")) && cells.some((cell) => cell.rowSpan === 1) && !isHidden(row)
        && ![row, ...cells].some(isHigh)
        && cells.every((cell) => !/[^ \t\r\n\f]/.test(cell.textContent) && !cell.querySelector("img, table, hr, input, video, object, svg"));
    });
  }

  // ---- the style sheet of a quoted message ----
  // What Word reads of a style. On inline elements it knows only what is said of letters.
  const OF_LETTERS = /^(font-(family|size|style|weight|variant)|visibility|color|background-color|text-(decoration|transform)|letter-spacing|vertical-align)$/;
  const OF_BLOCKS = /^(text-(align|indent)|direction|line-height|mso-line-height-rule|((margin|padding)(-(top|right|bottom|left))?)|border(-(top|right|bottom|left))?(-(width|style|color))?|list-style(-type)?|page-break-(before|after|inside))$/;
  const OF_TABLES = /^(border-(collapse|spacing)|width|height|white-space)$/;
  // Word draws none, but other mail programs that drop the sheet do.
  const OF_PICTURES = /^border(-(top|right|bottom|left))?(-(width|style|color))?$/;
  const UNSEEN = new Set(["style", "script", "meta", "title", "link", "base", "head", "template", "br"]);
  // A state that comes and goes, or a part that is no element.
  const FLEETING = /::|:(hover|active|focus|visited|target|before|after|first-l)/i;

  // Colours of the system: Word knows them, and shows "windowtext" as its automatic colour, which can be
  // read on a dark page too.
  const SYSTEM_COLOR = /^(windowtext|window|windowframe|buttontext|buttonface|canvas|canvastext|linktext|graytext|highlight|highlighttext|infotext|infobackground|menu|menutext)$/i;

  // The declarations that Word reads for one of a style sheet, in the form this add-on writes.
  function forWord(element, { name, value }) {
    // a picture has no border of its own that a sheet could go back to
    if (element.localName === "img" && OF_PICTURES.test(name) && /^(initial|unset|revert|revert-layer)$/i.test(value)) {
      return [{ name, value: name.endsWith("-width") ? "medium" : name.endsWith("-color") ? "currentcolor" : "none" }];
    }
    if (/\b(var|calc|env|min|max|clamp)\(/i.test(value) || /^(initial|unset|revert|revert-layer)$/i.test(value)) return [];
    if (name === "font") {
      return Object.entries(CS.cssText.fontParts(value)).filter(([, part]) => part !== "")
        .flatMap(([part, said]) => forWord(element, { name: part, value: said }));
    }
    // no address goes from the sheet into the text; the colour beside one does
    if (/\burl\(/i.test(value) && !name.startsWith("background")) return [];
    if (name === "display") return /^none$/i.test(value) ? [{ name, value: "none" }] : [];
    // Word does not know visibility: it hides text by a property of its own
    if (name === "visibility") return [{ name, value }, { name: "mso-hide", value: /^visible$/i.test(value) ? "none" : "all" }];
    const isInline = INLINE_TAGS.has(element.localName);
    const isRead = OF_LETTERS.test(name) || name === "background" || (!isInline && OF_BLOCKS.test(name))
      || (OF_TABLES.test(name) && PX_SIZED.has(element.localName) && element.localName !== "img")
      || (OF_PICTURES.test(name) && element.localName === "img");
    if (!isRead) return [];
    const { colorOnWhite, fmtPt, splitValue, toPt } = CS.cssText;
    if (name === "background" || name === "background-color") {
      const seen = splitValue(value).map((t) => (SYSTEM_COLOR.test(t) ? t : colorOnWhite(t))).find((color) => color !== null);
      return seen ? [{ name: "background-color", value: seen }] : [];
    }
    if (name === "color") {
      const seen = SYSTEM_COLOR.test(value) ? value : colorOnWhite(value);
      return seen ? [{ name, value: seen }] : [];
    }
    if (name === "font-family") return [{ name, value: value.includes("'") ? value : value.replace(/"/g, "'") }];
    const isPx = (token) => /^[+-]?[\d.]+(px|cm|mm|in|pc)$/i.test(token) && toPt(token) !== null;
    if (name === "width" || name === "height" || name.startsWith("list-")) return [{ name, value }];
    return [{ name, value: splitValue(value).map((t) => (isPx(t) ? fmtPt(toPt(t)) : /^(#|rgb)/i.test(t) ? colorOnWhite(t) ?? t : t)).join(" ") }];
  }

  const SHORT = {
    background: ["background-color"], font: ["font-style", "font-weight", "font-size", "line-height", "font-family"],
  };

  // How much a selector weighs: identifiers, then classes, attributes and states, then names.
  function weightOf(selector) {
    const bare = selector.replace(/\[[^\]]*\]/g, ".a");
    const count = (re) => (bare.match(re) ?? []).length;
    return [count(/#[\w-]+/g), count(/\.-?[_a-z][\w-]*|:(?!not\b|is\b|where\b)[a-z-]+/gi), count(/(^|[\s>+~(,])[a-z][\w-]*/gi)];
  }

  // The outermost part in FENCED that holds an element, or null.
  function outerFence(element) {
    let found = null;
    for (let n = element.closest(FENCED); n; n = n.parentElement?.closest(FENCED)) found = n;
    return found;
  }

  // The elements that a rule in the block "@scope { }" of a style sheet formats, root being the element the
  // sheet stands in: a selector starts below it, unless it names that element itself, by ":scope" or by
  // "&", which is the same with no weight (measured in Betterbird 153). One that names what stands round
  // that element ("body :scope p") is not read: the fix works on a copy of the quote alone.
  function inScope(root, selector) {
    let isNamed = false;
    const full = selector.trim().replace(/\\.|"[^"]*"|'[^']*'|\[[^\]]*\]|&|:scope\b/gi, (part) => {
      const isRoot = part === "&" || /^:scope$/i.test(part);
      isNamed ||= isRoot;
      return isRoot ? ":scope" : part;
    });
    if (!isNamed || /^[>+~]/.test(full)) return [...root.querySelectorAll(`:scope ${full}`)];
    if (full.split(":scope").slice(0, -1).some((before) => /[\s>+~]/.test(before.split(/[(,]/).pop().trimStart()))) return [];
    return [...(root.matches(full) ? [root] : []), ...root.querySelectorAll(full)];
  }

  // What the style sheets of quoted messages in `part` say of its elements and their own style does not:
  // a Map from the element to the style that says both. null when a sheet cannot be read. A sheet holds
  // for the element it stands in; what an element says itself goes before it, except before what is
  // marked "important". A list item of Word names its mark in such a sheet (mso-list). Without the sheet
  // Word shows a number for each; without the name, the mark that the mail program shows.
  function quoteStyles(part) {
    const found = new Map(), marked = new Set();
    let order = 0;
    for (const sheet of part.querySelectorAll("style")) {
      if (!/@scope\b/i.test(sheet.textContent)) continue;
      const rules = CS.cssText.scopedRules(sheet.textContent), root = sheet.parentElement;
      if (!rules) return null;
      if (!/^\s*(all|screen)?\s*$/i.test(sheet.getAttribute("media") ?? "")) continue;
      for (const item of root.querySelectorAll("li")) if (/^l\d+\b/i.test(CS.cssText.getProp(styleOf(item), "mso-list") ?? "")) marked.add(item);
      let depth = 0;
      for (let n = root; n !== part; n = n.parentElement) depth += 1;
      for (const rule of rules) {
        order += 1;
        for (const selector of rule.selectors ?? []) {
          if (FLEETING.test(selector)) continue;
          let elements;
          try {
            elements = inScope(root, selector);
          } catch {
            continue; // no selector: the mail program leaves it out too
          }
          const rank = [...weightOf(selector), depth, order];
          for (const element of elements) {
            if (UNSEEN.has(element.localName)) continue;
            if (!found.has(element)) found.set(element, []);
            for (const decl of rule.decls) found.get(element).push({ ...decl, rank: [Number(decl.important), ...rank] });
          }
        }
      }
    }
    const styles = new Map();
    for (const element of new Set([...found.keys(), ...marked])) {
      const style = withSheet(element, found.get(element) ?? []) ?? (marked.has(element) ? styleOf(element) : null);
      if (style !== null) styles.set(element, marked.has(element) ? CS.cssText.setProps(style, { "mso-list": null }) : style);
    }
    return styles;
  }

  // The border that a picture shows on each side by its attribute and these declarations, "" for none.
  function bordersOf(img, decls) {
    const wide = parseInt(img.getAttribute("border"), 10) || 0, isOn = wide > 0;
    const sides = ["top", "right", "bottom", "left"].map((side) => ({ side, width: isOn ? `${wide}px` : "medium", style: isOn ? "solid" : "none", color: "" }));
    for (const { name, value } of [...decls.filter((d) => !d.important), ...decls.filter((d) => d.important)]) {
      const [is, side, part] = /^border(?:-(top|right|bottom|left))?(?:-(width|style|color))?$/.exec(name) ?? [];
      if (!is) continue;
      const tokens = CS.cssText.splitValue(value.toLowerCase()), [t, r = t, b = t, l = r] = tokens;
      const isStyle = (token) => BORDER_STYLES.test(token) || token === "inherit";
      const isWidth = (token) => /^(thin|medium|thick|[+-]?\.?\d.*)$/.test(token);
      // the short form says all three anew
      const all = part ? null : { style: tokens.find(isStyle) ?? "none", width: tokens.find(isWidth) ?? "medium", color: tokens.find((x) => !isStyle(x) && !isWidth(x)) ?? "" };
      sides.forEach((s, i) => {
        if (!side || side === s.side) Object.assign(s, all ?? { [part]: side ? t : [t, r, b, l][i] });
      });
    }
    return sides.map(({ width, style, color }) => (/^(none|hidden)$/.test(style) || ZERO.test(width) ? "" : `${width} ${style} ${color}`));
  }

  // The style of an element with the declarations of style sheets worked in; null when it says them.
  function withSheet(element, given) {
    let own = CS.cssText.parseDecls(styleOf(element));
    const says = (name, isImportant) => own.some((d) => d.name === name && (!isImportant || d.important));
    given.sort((a, b) => {
      const at = a.rank.findIndex((n, i) => n !== b.rank[i]);
      return at < 0 ? 0 : a.rank[at] - b.rank[at];
    });
    // the last of a name counts, and stands where it was said: "margin: 0; margin-bottom: 6pt"
    const last = new Map();
    for (const decl of given) {
      // one that Word cannot be told takes the weaker one away all the same
      for (const name of SHORT[decl.name] ?? [decl.name]) last.delete(name);
      for (const { name, value } of forWord(element, decl)) {
        last.delete(name);
        last.set(name, { name, value, important: decl.important });
      }
    }
    let sheet = [...last.values()].filter((d) => !says(d.name === "mso-hide" ? "visibility" : d.name, d.important));
    if (element.localName === "img" && sheet.some(({ name }) => OF_PICTURES.test(name))) {
      // what counts is the border seen in the end: "border: 0" of a sheet for every picture says nothing new,
      // but it takes away what stands before it
      const isOther = ({ name }) => !OF_PICTURES.test(name);
      const was = bordersOf(element, own), said = (d) => ({ ...d, important: false });
      const seen = bordersOf(element, [...sheet.filter((d) => !d.important), ...own, ...sheet.filter((d) => d.important).map(said)]);
      if (seen.every((border, i) => border === was[i])) sheet = sheet.filter(isOther);
      else if (!seen.some(Boolean)) {
        own = own.filter(isOther);
        sheet = [...sheet.filter(isOther), { name: "border", value: "0", important: true }];
      }
    }
    const ahead = sheet.filter((d) => !d.important), behind = sheet.filter((d) => d.important);
    if (!ahead.length && behind.every((d) => own.some((o) => o.name === d.name && o.value === d.value))) return null;
    const kept = own.filter((o) => !behind.some((d) => d.name === o.name));
    const text = CS.cssText.serializeDecls([...ahead, ...kept, ...behind].map((d) => (own.includes(d) ? d : { ...d, important: false })));
    // the line height in the form Word reads
    const isLine = sheet.some((d) => d.name === "line-height") && !says("mso-line-height-alt");
    return isLine ? CS.cssText.setProps(text, { "mso-line-height-alt": CS.cssText.wordLineOf(text) }) : text;
  }

  // The outermost quotes and forwarded messages in `root`, or root itself when it is one. The signature is
  // the writer's own, set in the account.
  const quotesIn = (root) => (root.matches?.(FENCED) ? [root] : [...root.querySelectorAll(FENCED)]
    .filter((part) => !part.parentElement?.closest(FENCED) && !part.matches(".moz-signature")));

  // Writes what the style sheets of the quotes in `root` give into the style of their elements; the sheets
  // stay. Answers how many elements it changed.
  function writeQuoteStyles(root) {
    let count = 0;
    for (const part of quotesIn(root)) {
      for (const [element, style] of quoteStyles(part) ?? []) {
        if (style) element.setAttribute("style", style);
        else element.removeAttribute("style");
        count += 1;
      }
    }
    return count;
  }

  function checkElement(element, classes, add) {
    const tag = element.localName;
    const attr = (name) => element.getAttribute(name);

    if (tag === "style" || (tag === "link" && /stylesheet/i.test(attr("rel") || ""))) {
      add("inline-only", "error", "style sheets are dropped by some mail programs");
    }
    if (UI_TAGS.has(tag)) add("ui-markup", "error", `<${tag}> does not belong in a message`);

    for (const { name, value } of element.attributes) {
      if (/^on/i.test(name) || name === "contenteditable") {
        add("ui-markup", "error", `attribute ${name} does not belong in a message`);
      }
      if (name.startsWith("data-cs-") && !MARKERS.has(name)) {
        add("data-cs", "error", `working attribute ${name} is left in the message`);
      }
      if (ADDRESS_ATTRIBUTES.includes(name)) {
        const addresses = addressesOf(name, value);
        if (addresses.some((address) => /^(file|blob):/.test(address))) {
          add("address-local", "error", `${name} points to a local address`);
        }
        // a picture copied from a received message: its address is in the writer's own mail folders
        if (tag === "img" && addresses.some((address) => /^(mailbox|imap):/.test(address))) {
          add("address-mail", "error", `${name} points into the mail folders of this computer`);
        }
        if (addresses.some((address) => /^(javascript|moz-extension):/.test(address))) {
          add("ui-markup", "error", `${name} points to a script or an add-on page`);
        }
      }
    }

    for (const name of (attr("class") || "").split(/\s+/).filter(Boolean)) {
      if (name.startsWith("moz-")) continue;
      const carries = /^(Mso|xl\d)/.test(name) || classes.has(name);
      add("class-format", carries ? "error" : "warn",
        carries ? `class ${name} carries formatting` : `class ${name} will not format anything`);
    }

    const decls = CS.cssText.parseDecls(attr("style") || "");
    const props = new Map(decls.map((d) => [d.name, d.value]));
    for (const d of decls) checkDecl(tag, element, d, add);
    checkMargins(tag, element, props, add);

    const lineHeight = props.get("line-height");
    if (lineHeight && PT.test(lineHeight)
        && !/^exactly$/i.test(props.get("mso-line-height-rule") || "")) {
      add("line-height-exact", "error", "exact line spacing needs mso-line-height-rule: exactly");
    }

    const fault = INLINE.test(tag) ? null : lineFault(attr("style") || "", props.get("mso-line-height-alt"));
    if (fault) add("line-height-word", "warn", fault);
    if (!INLINE.test(tag) && isLineTooLow(element)) {
      add("line-height-percent", "warn", "line height in per cent: larger letters in the block run into the line above");
    }

    if (tag === "font") {
      if (element.hasAttribute("size")) add("pt-sizes", "error", "<font size> is not in pt");
      if (element.hasAttribute("face")) checkFontFamily(attr("face"), add);
      if (element.hasAttribute("color")) checkColor(attr("color"), "color", add);
    }
    for (const name of ["bgcolor", "bordercolor"]) {
      if (element.hasAttribute(name)) checkColor(attr(name), name, add);
    }
    if (tag === "body") {
      for (const name of ["text", "link", "vlink", "alink"]) {
        if (element.hasAttribute(name)) checkColor(attr(name), name, add);
      }
    }
    if ((tag === "img" || tag === "table") && Number(attr("border")) > MAX_BORDER_PX) {
      add("border-max", "error", `border="${attr("border")}" is above ${MAX_BORDER_PX}px`);
    }

    if (tag === "table") {
      if (attr("cellspacing") !== "0") add("table-attrs", "error", 'table without cellspacing="0"');
      if (!element.hasAttribute("cellpadding")) {
        add("table-attrs", "error", "table without cellpadding");
      }
      if (!/^collapse$/i.test(props.get("border-collapse") || "")) {
        add("table-attrs", "error", "table without border-collapse: collapse");
      }
      const lost = placeLost(element, props);
      if (lost === "side") add("table-side", "warn", "only margins place the table: Word shows it on the left");
      if (lost === "held") add("table-held", "warn", "only margins put the table on the left: Word leaves it where the block round it puts it");
      if (emptyRows(element).length) add("row-empty", "warn", "a row without text: Word shows only the padding of its cells");
    }
    if (tag === "td" || tag === "th") {
      if (!element.hasAttribute("width") || !props.has("width")) {
        add("cell-width", "error", "cell needs its width as attribute and as CSS");
      }
      const lacks = (what) => !props.has("font") && !props.has(`font-${what}`) && saysFont(element, what);
      if (element.textContent.trim() !== "" && (lacks("family") || lacks("size"))) {
        add("cell-font", "warn", "cell does not repeat the font and size named outside the table");
      }
      const family = props.get("font-family") ?? CS.cssText.fontParts(props.get("font"))["font-family"];
      if (isKindOnly(family) && !saysFont(element, "family")) {
        add("cell-own-font", "warn", `font-family ${family} on a cell, and none for the message`);
      }
    }
    if (["table", "tr", "td", "th"].includes(tag)) {
      const css = props.get("background-color") || props.get("background");
      const html = attr("bgcolor");
      const same = CS.cssText.normalizeColor(css) === CS.cssText.normalizeColor(html);
      const painted = css && !/^(transparent|inherit|none)$/i.test(css);
      if ((html && !css) || (painted && !html) || (html && css && !same)) {
        add("cell-bgcolor", "error", "bgcolor and background-color must both be set and agree");
      }
    }
    if (tag === "img") {
      if (showsBorder(decls, /^\s*\+?0*[1-9]/.test(attr("border") ?? "") && !CS.cssText.dropsBorder(attr("style") || ""))) {
        add("picture-border", "warn", "Word does not show a border round a picture");
      }
      if (!/^\d+$/.test(attr("width") || "") || !/^\d+$/.test(attr("height") || "")) {
        add("img-size", "error", "picture without width and height attributes");
      }
      if (/^(left|right)$/i.test(props.get("float") || "") && !element.hasAttribute("align")) {
        add("img-wrap", "error", "float without align: some mail programs will not wrap");
      }
      if (/^(left|right)$/i.test(attr("align") || "")
          && !element.hasAttribute("hspace") && !element.hasAttribute("vspace")) {
        add("img-wrap", "error", "align without hspace or vspace: the text touches the picture");
      }
    }
    const mark = tag === "ul" || tag === "ol" || tag === "li" ? markOf(decls) : "";
    if (mark && !WORD_MARKS.test(mark)) {
      add("list-marker", "warn", `list mark ${mark}: Word shows dots or numbers`);
    }
    // start="1" is where every list starts.
    if (tag === "ol" && element.hasAttribute("start") && attr("start") !== "1") {
      const first = [...element.children].find((child) => child.localName === "li");
      if (first && first.getAttribute("value") !== attr("start")) {
        add("list-start", "error", "restarted list needs value on its first item");
      }
    }
  }

  // Runs the rules over `root` and every element below it; report(element, rule, severity,
  // message, more) gets each finding. Nothing is changed. quotes: false says nothing of the style sheets of
  // quotes, which are the slow part. more.isWritable: writeQuoteStyles() would write something there.
  function walk(root, classes, { skipFenced = true, quotes = true }, report) {
    const losing = new Map(); // outermost quote -> how many elements lose something of its style sheets; null: not known
    const lossOf = (part) => {
      if (!losing.has(part)) losing.set(part, quoteStyles(part)?.size ?? null);
      return losing.get(part);
    };
    for (const element of [root, ...root.querySelectorAll("*")]) {
      // The mail program confines the style sheet of a message it quotes to the quote. This is said
      // also where quotes are left out: the writer sends the quote, and it was shown to him as it was.
      if (quotes && element.localName === "style" && /@scope\b/i.test(element.textContent) && element.closest(FENCED)) {
        // The signature is no quote: its style sheet is named there as any other ("inline-only").
        const part = outerFence(element), loss = part.matches(".moz-signature") ? 0 : lossOf(part);
        if (loss !== 0) report(element, "quote-style", "warn", "Word does not read @scope: the quote loses its style sheet", { isWritable: loss > 0 });
      }
      if (skipFenced && element.closest(FENCED)) continue;
      checkElement(element, classes, (rule, severity, message) => {
        report(element, rule, severity, message);
      });
    }
  }

  // The rules of the elements alone (no html-size), on a tree as it is in a window. options: as for walk().
  function lintTree(root, options) {
    const findings = [];
    walk(root, styledClasses(root.ownerDocument), options || {},
      (element, rule, severity, message, more) => findings.push({ element, rule, severity, message, ...more }));
    return findings;
  }

  // skipFenced (default true) leaves out the parts in FENCED with everything inside
  // them. Their style sheets still count for class-format, their length for html-size.
  function lintHtml(html, options) {
    const { window, skipFenced = true } = options || {};
    if (!window) throw new TypeError("lintHtml() needs a window");
    const text = String(html ?? "");
    const doc = new window.DOMParser().parseFromString(text, "text/html");
    const findings = [];
    const paths = new Map();
    walk(doc.documentElement, styledClasses(doc), { skipFenced },
      (element, rule, severity, message) => {
        if (!paths.has(element)) paths.set(element, pathOf(element));
        findings.push({ rule, severity, where: paths.get(element), message });
      });

    if (messageBytes(text) > HTML_LIMIT) {
      findings.push({
        rule: "html-size",
        severity: "warn",
        where: "message",
        message: "HTML is above 90 kB; some mail programs cut long messages",
      });
    }
    return findings;
  }

  // The size of the HTML without the pictures written into it.
  const messageBytes = (html) => utf8Length(html.replace(/data:[^"')\s>]+/gi, ""));

  // Whether the first family of a list is one this add-on has a safe stack for, or one that
  // Office itself uses.
  function isSafeFont(list) {
    const first = String(list ?? "").split(",")[0].trim().replace(/^["']|["']$/g, "")
      .toLowerCase();
    return GENERIC.has(first) || BY_NAME.has(first) || OFFICE.has(first);
  }

  CS.out = {
    fontStack, sideAround, emptyRows, lineIn, quotesIn, quoteStyles, writeQuoteStyles, lintHtml, lintTree, messageBytes, utf8Length, isSafeFont, isKindOnly,
    rules: () => [...RULES],
    // The selector of what the writer did not write.
    fenced: FENCED,
  };
})((globalThis.CS = globalThis.CS || {}));
