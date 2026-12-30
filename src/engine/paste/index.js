/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.run: what a paste or drop offers, as HTML ready to be inserted. Synchronous and
// pure; it never throws. Needs, in this order: vendor/purify.min.js, engine/css-text.js,
// sanitize.js, output-rules.js, paste/detect.js, office-css.js, word.js, excel.js,
// pictures.js, clean.js. docs/paste.md describes the steps.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const MODES = new Set(["keep", "merge", "text"]);
  const PICTURE_WARNINGS = { file: "picture-replaced", rtf: "picture-replaced", placeholder: "picture-missing" };
  // Table parts without their table, as Excel marks the fragment and as a cut-off clip leaves them.
  const ROWS = /^(?:\s|<!--[\s\S]*?-->|<(?:meta|link)\b[^>]*>)*<(tr|td|th|col|tbody)\b/i;
  // Elements in each other. No program writes more, and the time grows with the depth.
  const MAX_DEPTH = 200;
  // Above this not even the parser gets the clip. Higher, because tags are only counted there.
  const MAX_OPEN_TAGS = 1000;
  // Tags without an end tag, or with one that may be left out.
  const NOT_COUNTED = new Set(("area base br col embed hr img input link meta param source track wbr "
    + "p li dt dd td th tr tbody thead tfoot colgroup option optgroup").split(" "));
  // The programs that write mso-hide on what they do not show. Outlook writes its clips as Word.
  const OFFICE_PROGRAMS = new Set(["word", "excel", "powerpoint"]);
  const BASE_RULE = { word: ["p", ["MsoNormal"]], office: ["p", ["MsoNormal"]], excel: ["td", []] };

  // The same limit as the rule html-size of engine/output-rules.js, counted the same way.
  const HTML_LIMIT = 90 * 1024;

  function isLarge(html) {
    const text = html.replace(/data:[^"')\s>]+/gi, "");
    if (text.length > HTML_LIMIT) return true;
    if (text.length * 3 <= HTML_LIMIT) return false;
    let bytes = 0;
    for (const c of text) {
      const code = c.codePointAt(0);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return bytes > HTML_LIMIT;
  }

  // Parses the fragment in an inert document: nothing in it loads or runs.
  function parse(window, html) {
    // Rows without their table (a clip cut off before it) would lose their tags.
    const source = ROWS.test(html) ? `<table>${html}</table>` : html;
    return new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${source}`, "text/html").body;
  }

  // Office ends its plain text with a line end that is not part of the text.
  const textMode = (plain) => CS.paste.clean.textHtml(String(plain ?? "").replace(/(?:\r\n?|\n)$/, ""));

  // Neither text nor a picture nor a line.
  const isBlank = (html) => !/<(?:img|hr)\b/i.test(html)
    && html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") === "";

  // Whether more than MAX_OPEN_TAGS elements stand open at one place of the text.
  function isTooDeepToParse(html) {
    const open = [];
    // Nothing behind the last ">" is a tag, and a comment left open takes the rest. Without
    // both, the search would go to the end again from every such place.
    const tags = html.slice(0, html.lastIndexOf(">") + 1);
    for (const m of tags.matchAll(/<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][^\s>/]*)[^>]*>/gi)) {
      if (!m[2] || m[0].endsWith("/>")) continue;
      const tag = m[2].toLowerCase();
      if (NOT_COUNTED.has(tag)) continue;
      if (!m[1]) {
        if (open.push(tag) > MAX_OPEN_TAGS) return true;
      } else {
        const at = open.lastIndexOf(tag);
        if (at >= 0) open.length = at;
      }
    }
    return false;
  }

  // The text of a clip that must not be parsed as it is: the parser sees no tag of it.
  function flatText(window, html) {
    const text = html
      .replace(/<!--[\s\S]*?-->|<(style|script|title|xml)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/\s*[\r\n]\s*/g, " ")
      .replace(/(?:<\/?(?:div|p|h[1-6]|li|ul|ol|tr|table|blockquote|pre)\b[^>]*>\s*)+|<br\b[^>]*>/gi, "\n")
      .replace(/<\/t[dh]\b[^>]*>(?=\s*<t[dh]\b)/gi, "\t")
      .replace(/<[/!?a-z][^>]*>/gi, "")
      .replace(/</g, "&lt;");
    return parse(window, `<pre>\n${text}</pre>`).textContent.replace(/^\n+|\n+$/g, "");
  }

  // The elements put around a selection inside a paragraph only hand on their text style.
  function unwrapMarked(body, styles, marker) {
    for (const element of [...body.querySelectorAll(`[${marker}]`)]) {
      const map = styles.of(element);
      const span = element.ownerDocument.createElement("span");
      const text = new Map([...map].filter(([name]) => /^(font-|color$|text-decoration|line-height|mso-line-height-alt$)/.test(name)));
      styles.set(span, text);
      styles.set(element, new Map());
      span.append(...element.childNodes);
      element.replaceWith(span);
    }
  }

  const CELL_TEXT = /^(font-(family|size|weight|style|variant)|color|text-decoration(-line)?)$/;

  // Text that is hard to read on white.
  function isLight(color) {
    const m = /^#(..)(..)(..)$/.exec(color ?? "");
    return m !== null && 0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16) > 186;
  }

  // One single Excel cell is a piece of text for the line at the caret, not a table.
  function unwrapSingleCell(body, styles) {
    const [cell, second] = body.querySelectorAll("td, th");
    if (!cell || second || cell.querySelector("img, p, div, ul, ol, hr")
        || body.textContent.trim() !== cell.textContent.trim()) return;
    const map = styles.of(cell);
    const kept = new Map([...map].filter(([name, value]) => CELL_TEXT.test(name) && !/^(normal|none|400)$/.test(value)));
    // The fill stays behind with the cell; light text without it would not be seen.
    if (map.has("background-color") && isLight(kept.get("color"))) kept.delete("color");
    const span = cell.ownerDocument.createElement("span");
    span.append(...cell.childNodes);
    styles.set(span, kept);
    cell.closest("table").replaceWith(span);
  }

  // Anchors that lost their address in the sanitiser. Rare, so the second reading costs nothing
  // in the usual case. The sanitiser still has the last word.
  function dropEmptyAnchors(html, options) {
    if (!/<a(?![^>]*\s(?:href|name)=)[\s>]/i.test(html)) return html;
    const body = parse(options.window, html);
    for (const anchor of body.querySelectorAll("a:not([href]):not([name])")) {
      anchor.replaceWith(...anchor.childNodes);
    }
    return CS.sanitize.clean(body.innerHTML, options).html;
  }

  function convert(clip, options, mode, warn) {
    const { window, target, place, keepUrls, pictureSizes } = options;
    const html = String(clip.html ?? "");
    const { source, named } = CS.paste.detect(html);
    const parts = CS.paste.split(html);
    if (isTooDeepToParse(parts.wrapped)) {
      if (mode !== "text") warn("too-deep", 1);
      const plain = String(clip.plain ?? "") || flatText(window, parts.wrapped);
      return { html: textMode(plain), source, pictures: [], cells: CS.paste.countCells(parts.wrapped) };
    }
    const body = parse(window, parts.wrapped);
    const count = () => body.querySelectorAll("td, th").length;

    const deep = mode !== "text" && CS.paste.clean.isDeep(body, MAX_DEPTH);
    if (deep) warn("too-deep", 1);
    if (mode === "text" || deep) {
      const plain = String(clip.plain ?? "") || CS.paste.clean.textOf(body).replace(/\n+$/, "");
      return { html: textMode(plain), source, pictures: [], cells: count() };
    }

    const styles = CS.paste.officeCss.createStyles();
    const rules = CS.paste.officeCss.inline(body, parts.styleText, styles, target?.roomPx);
    unwrapMarked(body, styles, parts.marker);

    const fromWord = source === "word" || (source === "office" && CS.paste.isFromWord(body, styles));
    // A mail holds tables of other origin beside those of Word; a clip that Word names as its own does not.
    // Asked once for each table: the steps below change the widths that tell.
    const asked = new Map();
    const ownTable = (table) => {
      if (named || source === "excel") return true;
      if (!asked.has(table)) asked.set(table, CS.paste.isWordTable(table, styles));
      return asked.get(table);
    };
    if (source === "excel") CS.paste.excel(body, styles);
    else if (fromWord) {
      CS.paste.word(body, styles, { lists: parts.lists, typed: options.lists === "typed", warn, ownTable });
    } else if (/mso-border[a-z-]*-alt/i.test(html)) CS.paste.trueBorders(body, styles);
    const hidden = CS.paste.clean.removeHidden(body, styles, { office: OFFICE_PROGRAMS.has(source) });
    if (hidden) warn("hidden-removed", hidden);
    const gone = CS.paste.clean.known(body, styles);
    if (source === "excel") unwrapSingleCell(body, styles);

    const pictures = CS.paste.pictures.resolve(body, { files: clip.files, rtf: clip.rtf, known: keepUrls });
    for (const { status } of pictures) {
      if (PICTURE_WARNINGS[status]) warn(PICTURE_WARNINGS[status], 1);
    }

    CS.paste.clean.boxes(body, styles);
    const base = Object.hasOwn(BASE_RULE, source) ? rules.match(...BASE_RULE[source], false) : new Map();
    if (mode === "merge") {
      const size = CS.paste.clean.commonSize(body, styles);
      CS.paste.clean.merge(body, styles, target);
      if (size && (fromWord || source === "excel")) {
        CS.paste.clean.widen(body, styles, Number(target?.sizePt ?? target?.shownPt) / size, ownTable, target?.roomPx);
      }
    } else {
      const font = new Map([...base].filter(([name]) => name === "font-family" || name === "font-size"));
      CS.paste.clean.fill(body, styles, font, source === "excel" ? ["th"] : []);
      CS.paste.clean.automaticColor(body, styles, fromWord || source === "excel", place);
    }

    const lost = CS.paste.clean.clean(body, styles, { pictureSizes });
    if (source === "excel") CS.paste.clean.lighten(body, styles);
    if (lost.borders) warn("border-removed", lost.borders);
    if (lost.missing) warn("picture-missing", lost.missing);
    if (lost.unsized) warn("picture-unsized", lost.unsized);
    const cells = count();
    styles.write();
    CS.list?.normalize(body);

    const result = CS.sanitize.clean(body.innerHTML.trim(), { window, keepUrls, messagePictures: true });
    const removed = result.removed
      .filter((r) => r.kind !== "comment" && r.kind !== "style")
      .reduce((n, r) => n + r.count, gone);
    if (removed) warn("content-removed", removed);
    return { html: dropEmptyAnchors(result.html, { window, keepUrls, messagePictures: true }), source, pictures, cells };
  }

  // Local paths, cut down to the file name. The folders before it name the user of the computer.
  const PATHS = [
    /(?:(?<![a-z0-9])[a-z]:|\\)\\+(?:[^\\/\r\n:*?"<>|]+\\(?!\\))*/gi,
    /(?:file:\/+(?:[a-z](?::|\||%3a)\/+)?|(?<![a-z0-9])[a-z]:\/+)(?:[^/\r\n:*?"<>|]+\/+)*/gi,
  ];
  const withoutPaths = (text) => PATHS.reduce((out, pattern) => out.replace(pattern, ""), text);

  // In a fallback no step has looked at the texts, so all of them are searched for paths.
  function shortenPaths(body) {
    const walker = body.ownerDocument.createTreeWalker(body, 5);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) {
        const text = withoutPaths(node.data);
        if (text !== node.data) node.data = text;
        continue;
      }
      for (const { name, value } of [...node.attributes]) {
        if (name === "href" || name === "src" || name === "style") continue;
        const text = withoutPaths(value);
        if (text !== value) node.setAttribute(name, text);
      }
    }
  }

  // Pictures that nothing in this message stands behind.
  function blankPictures(body, options) {
    for (const img of body.querySelectorAll("img")) {
      const src = (img.getAttribute("src") || "").trim();
      if (!src || CS.paste.pictures.isForeign(src, options.keepUrls)) CS.paste.pictures.blank(img);
    }
  }

  // The sanitised fragment in the form of the output rules, when that step still works.
  function conform(html, options) {
    const body = parse(options.window, html);
    shortenPaths(body);
    const styles = CS.paste.officeCss.createStyles();
    CS.paste.clean.known(body, styles);
    blankPictures(body, options);
    CS.paste.clean.boxes(body, styles);
    CS.paste.clean.clean(body, styles, { pictureSizes: options.pictureSizes });
    styles.write();
    return dropEmptyAnchors(CS.sanitize.clean(body.innerHTML.trim(), options).html, options);
  }

  // The sanitised fragment without what must not be in a message in any case: classes, local
  // paths, pictures without an address, elements off the closed list. It may still break other
  // output rules.
  const NO_STYLES = { of: () => new Map(), set() {} };
  function bare(html, options) {
    const body = parse(options.window, html);
    shortenPaths(body);
    for (const element of body.querySelectorAll("[class], [id]")) {
      element.removeAttribute("class");
      element.removeAttribute("id");
    }
    CS.paste.clean.known(body, NO_STYLES);
    blankPictures(body, options);
    return dropEmptyAnchors(CS.sanitize.clean(body.innerHTML.trim(), options).html, options);
  }

  // The last resort: the fragment through the sanitiser, else the plain text, else the text of
  // the fragment. Each way is tried only when the one before fails or gives nothing. asText: the
  // result is text without its formatting.
  function fallback(clip, options) {
    const html = String(clip.html ?? "");
    const cleaned = () => {
      const { fragment, wrapped } = CS.paste.split(html);
      // Rows need the table tags around them, or the parser drops them.
      return CS.sanitize.clean(ROWS.test(fragment) ? wrapped : fragment, options).html;
    };
    const ways = [
      () => conform(cleaned(), options),
      () => bare(cleaned(), options),
      () => CS.paste.clean.textHtml(withoutPaths(String(clip.plain ?? ""))),
      () => CS.paste.clean.textHtml(withoutPaths(
        CS.paste.clean.textOf(parse(options.window, CS.paste.split(html).wrapped)).replace(/\n+$/, ""))),
    ];
    for (const [i, way] of ways.entries()) {
      try {
        const result = way();
        if (!isBlank(result)) return { html: result, asText: i > 1 };
      } catch {
        // The next way.
      }
    }
    return { html: "", asText: false };
  }

  // A clip that ends inside a tag: what stood behind it did not arrive.
  const isCut = (html) => /^<\/?[a-z][^>]*$/i.test(html.slice(html.lastIndexOf("<")));

  const listOf = (value) => (Array.isArray(value) ? value : value instanceof Set ? [...value] : []);

  function run(clip, options) {
    // Wrong types must not cost the text.
    const given = { ...clip, files: listOf(clip?.files) };
    const settings = { ...options, keepUrls: listOf(options?.keepUrls), messagePictures: true };
    const mode = MODES.has(settings.mode) ? settings.mode : "keep";
    const plainHtml = mode === "text" ? textMode : CS.paste.clean.textHtml;
    const counts = new Map();
    const warn = (id, n) => counts.set(id, (counts.get(id) || 0) + n);
    let result;
    try {
      if (String(given.html ?? "").trim() === "") {
        result = { html: plainHtml(given.plain), source: "other", pictures: [], cells: 0 };
      } else {
        result = convert(given, settings, mode, warn);
        if (isBlank(result.html) && String(given.plain ?? "").trim() !== "") {
          // A clip cut off before its text: the plain text is better than nothing.
          warn("fallback", 1);
          result = { ...result, html: plainHtml(withoutPaths(String(given.plain))), pictures: [], cells: 0 };
        } else if (mode !== "text" && isCut(String(given.html))) {
          warn("clip-cut", 1);
        }
      }
    } catch {
      warn("fallback", 1);
      let source = "other";
      try {
        source = CS.paste.detect(given.html).source;
      } catch {
        // Unknown source.
      }
      const saved = fallback(given, settings).html;
      result = { html: saved, source, pictures: [], cells: CS.paste.countCells(saved) };
    }
    if (result.html === "") warn("empty", 1);
    if (isLarge(result.html)) warn("html-size", 1);
    return {
      html: result.html,
      source: result.source,
      mode,
      warnings: [...counts].map(([id, count]) => ({ id, count })),
      pictures: result.pictures,
      cells: result.cells,
    };
  }

  // For a caller that cannot use run(): {html, asText}.
  CS.paste.fallback = (clip, options) => fallback({ ...clip }, { ...options, keepUrls: listOf(options?.keepUrls), messagePictures: true });
  CS.paste.run = run;
})((globalThis.CS = globalThis.CS || {}));
