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
    "line-height-word", "quote-style", "table-side", "cell-own-font", "picture-border", "list-marker",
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

  // A table that its margins alone put in the centre or on the right.
  function isOffSide(element, props) {
    const [t, r = t, , l = r] = CS.cssText.splitValue(props.get("margin") || "0");
    const auto = (side, short) => /^auto$/i.test(props.get(`margin-${side}`) ?? short);
    const align = (element.getAttribute("align") || "").toLowerCase();
    if (/^(left|right)$/.test(align) || /^(left|right)$/i.test(props.get("float") || "") || !auto("left", l)) return false;
    return auto("right", r) ? align !== "center" && !element.closest('center, div[align="center" i]')
      : !element.parentElement?.closest('div[align="right" i]');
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
      if (isOffSide(element, props)) {
        add("table-side", "warn", "only margins place the table: Word shows it on the left");
      }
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
  // message) gets each finding. Nothing is changed.
  function walk(root, classes, skipFenced, report) {
    for (const element of [root, ...root.querySelectorAll("*")]) {
      // The mail program confines the style sheet of a message it quotes to the quote. This is said
      // also where quotes are left out: the writer sends the quote, and it was shown to him as it was.
      if (element.localName === "style" && /@scope\b/i.test(element.textContent) && element.closest(FENCED)) {
        report(element, "quote-style", "warn", "Word does not read @scope: the quote loses its style sheet");
      }
      if (skipFenced && element.closest(FENCED)) continue;
      checkElement(element, classes, (rule, severity, message) => {
        report(element, rule, severity, message);
      });
    }
  }

  // The rules of the elements alone (no html-size), on a tree as it is in a window.
  function lintTree(root, options) {
    const { skipFenced = true } = options || {};
    const findings = [];
    walk(root, styledClasses(root.ownerDocument), skipFenced,
      (element, rule, severity, message) => findings.push({ element, rule, severity, message }));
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
    walk(doc.documentElement, styledClasses(doc), skipFenced,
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
    fontStack, lintHtml, lintTree, messageBytes, utf8Length, isSafeFont, isKindOnly,
    rules: () => [...RULES],
    // The selector of what the writer did not write.
    fenced: FENCED,
  };
})((globalThis.CS = globalThis.CS || {}));
