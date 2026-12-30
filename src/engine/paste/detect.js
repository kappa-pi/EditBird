/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.detect and CS.paste.split: which program a clip comes from, and its parts. They work on
// text only. CS.paste.hasLocalAddress: whether a clip names a place on this computer or its network.
// Needs engine/css-text.js loaded first.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  // Blocks Office writes for its own eyes. The revealed forms (<![if x]> and
  // <!--[if x]><!-->) are not matched: a browser shows what stands in them.
  const CONDITIONAL = /<!--\[if[^\]]*\]>(?!<!-->)[\s\S]*?<!\[endif\]-->/gi;
  const START = /<!--\s*StartFragment\s*-->/i;
  const END = /<!--\s*EndFragment\s*-->/gi;
  const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi;
  const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  // The first tag that is not a comment, a <meta> or a <link>.
  const TABLE_CONTENT = /^(?:\s|<!--[\s\S]*?-->|<(?:meta|link)\b[^>]*>)*<(col|colgroup|caption|tbody|thead|tfoot|tr|td|th)\b/i;
  const HAS_BLOCKS = /<(?:p|h[1-6]|li|ul|ol|table|tr|td|div|blockquote|pre)\b/i;

  const VOID = new Set([
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr",
  ]);
  const INLINE = new Set([
    "span", "a", "b", "i", "u", "s", "em", "strong", "font", "sub", "sup", "small", "big",
    "strike", "code", "mark", "del", "ins",
  ]);
  const TEXT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "td", "th", "div", "pre"]);
  const PARAGRAPHS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol"]);

  // The header of a CF_HTML file ("Version:...", byte offsets, SourceURL) stands before the
  // first tag. The fragment is found by its marks, so the offsets are not needed.
  function withoutHeader(html) {
    const text = String(html ?? "");
    if (!/^\uFEFF?\s*Version:\d/.test(text)) return text;
    const first = text.indexOf("<");
    return first < 0 ? "" : text.slice(first);
  }

  function metaContent(html, name) {
    const meta = new RegExp(`<meta\\b[^>]*\\bname\\s*=\\s*["']?${name}\\b[^>]*>`, "i").exec(html);
    if (!meta) return "";
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(meta[0]);
    return content ? content[1] ?? content[2] ?? content[3] : "";
  }

  function programOf(name) {
    if (/\bword\b/i.test(name)) return "word";
    if (/\bexcel\b/i.test(name)) return "excel";
    if (/\bpowerpoint\b/i.test(name)) return "powerpoint";
    return null;
  }

  // Whether a tag has a class of Word. The same words in the text or in a title say nothing.
  const TAG_START = /<[a-z][\w:-]*((?:"[^"]*"|'[^']*'|[^'"<>])*)/gi;
  const ATTRIBUTE = /(?<![\w:-])([\w:-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/g;
  const hasWordClass = (text) => /\bclass\s*=\s*["']?Mso/i.test(text)
    && [...text.matchAll(TAG_START)].some(([, attributes]) => [...attributes.matchAll(ATTRIBUTE)]
      .some(([, name, value]) => /^class$/i.test(name) && /^["']?Mso/.test(value)));

  // Word's own padding of a cell, none above and 5.4pt at the sides, in any way of writing it.
  function hasWordPadding(decls) {
    const sides = {};
    for (const { name, value } of decls) {
      const [, side] = /^padding(?:-(top|right|bottom|left))?$/.exec(name) ?? [null];
      if (side) sides[side] = value;
      else if (name === "padding") {
        const [top, right = top, bottom = top, left = right] = CS.cssText.splitValue(value);
        Object.assign(sides, { top, right, bottom, left });
      }
    }
    const is = (side, pt) => Math.abs((CS.cssText.toPt(sides[side] ?? "") ?? NaN) - pt) < 0.05;
    return is("top", 0) && is("bottom", 0) && is("left", 5.4) && is("right", 5.4);
  }

  // A cell as Word writes it, told by its padding and one more sign: a line in the colour of the window's
  // text, or the width said twice, in px as the attribute and in pt, cm or in as the style. Tells a table
  // of a mail whose classes a web mail renamed or dropped, the second sign also one without lines or with
  // the colour or the padding written another way. style and width: what the two attributes say.
  function isWordCell(style, width) {
    if (/\bborder[\w-]*\s*:[^;"']*\bwindowtext\b/i.test(style)
      && /\bpadding\s*:\s*0(?:cm|in|pt)\s+5\.4pt\s+0(?:cm|in|pt)\s+5\.4pt\s*(?:[;"']|$)/i.test(style)) return true;
    if (!/^\d+$/.test(width ?? "") || !WORD_SIDE.test(style)) return false;
    const decls = CS.cssText.parseDecls(style);
    const said = decls.findLast(({ name }) => name === "width")?.value ?? "";
    return /(?:pt|cm|in)$/i.test(said) && Math.abs((CS.cssText.toPt(said) ?? NaN) * 4 / 3 - Number(width)) <= 1 && hasWordPadding(decls);
  }
  const WORD_SIDE = /(?<![\d.])(?:5\.4pt|7\.2px)/i;
  const WORD_TABLE = /(?:^|\s)(?:x_)*Mso/; // a web mail puts x_ before each class
  const attributesOf = (tag) => new Map([...tag.replace(/^<[\w:-]+/, "").matchAll(ATTRIBUTE)]
    .map(([, name, value]) => [name.toLowerCase(), value.replace(/^(["'])([\s\S]*)\1$/, "$2")]));
  const hasWordTable = (text) => (/x_Mso/.test(text) && (text.match(/<table\b[^<>]*>/gi) || []).some((tag) => WORD_TABLE.test(attributesOf(tag).get("class") ?? "")))
    || ((/\bwindowtext\b/i.test(text) || WORD_SIDE.test(text)) && (text.match(/<t[dh]\b[^<>]*>/gi) || []).some((tag) => {
      const attributes = attributesOf(tag);
      return isWordCell(attributes.get("style") ?? "", attributes.get("width"));
    }));

  function withoutComments(text) {
    let rest = "", at = 0;
    for (;;) {
      const from = text.indexOf("<!--", at), to = from < 0 ? -1 : text.indexOf("-->", from + 2);
      if (to < 0) return rest + text.slice(at);
      rest += text.slice(at, from);
      at = to + 3;
    }
  }

  // named: the clip says itself which program wrote it. Text copied out of a displayed message does not.
  function detect(html) {
    const text = withoutHeader(html);
    const shown = withoutComments(text);
    const hasStyle = /<style[\s>/]/i.test(text.replace(CONDITIONAL, ""));
    const program = programOf(metaContent(text, "ProgId").replace(/\./g, " "))
      || programOf(metaContent(text, "Generator"));
    const source = program
      || (/\bclass\s*=\s*["']?xl\d/i.test(text) ? "excel" : null)
      || (hasWordClass(shown) ? "word" : null)
      || (/urn:schemas-microsoft-com:office:excel/i.test(text) ? "excel" : null)
      || (/urn:schemas-microsoft-com:office:word/i.test(text) ? "word" : null)
      || (hasWordTable(shown) ? "word" : null)
      || (/urn:schemas-microsoft-com|[;"'{\s]mso-[a-z-]+\s*:/i.test(text) ? "office" : "other");
    return { source, hasStyle, named: program !== null };
  }

  // The elements that are still open where the fragment starts.
  function openElements(before) {
    const text = before.replace(/<!--[\s\S]*?-->|<![^>]*>/g, "");
    const stack = [];
    for (const [, closing, raw, attributes] of text.matchAll(TAG)) {
      const name = raw.toLowerCase();
      if (closing) {
        const at = stack.map((e) => e.name).lastIndexOf(name);
        if (at >= 0) stack.length = at;
      } else if (!VOID.has(name) && !attributes.endsWith("/")) {
        stack.push({ name, attributes });
      }
    }
    return stack;
  }

  // Puts back the tags around the fragment without which it cannot be read: the table around
  // rows (Excel marks the rows only), and the paragraph and character elements around a
  // selection inside one paragraph. Wrappers that only carry formatting get the attribute marker.
  function wrap(fragment, stack, marker) {
    const open = (e, marked) => `<${e.name}${marked ? ` ${marker}="1"` : ""}${e.attributes}>`;
    const close = (list) => list.map((e) => `</${e.name}>`).reverse().join("");
    let chain;
    let marked = () => false;
    if (TABLE_CONTENT.test(fragment)) {
      const first = TABLE_CONTENT.exec(fragment)[1].toLowerCase();
      const at = stack.map((e) => e.name).lastIndexOf("table");
      chain = at < 0 ? [{ name: "table", attributes: "" }] : stack.slice(at);
      if ((first === "td" || first === "th") && !chain.some((e) => e.name === "tr")) {
        chain.push({ name: "tr", attributes: "" });
      }
    } else if (!HAS_BLOCKS.test(fragment)) {
      let from = stack.length;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (INLINE.has(stack[i].name)) from = i;
        else {
          if (TEXT_BLOCKS.has(stack[i].name)) from = i;
          break;
        }
      }
      chain = stack.slice(from);
      marked = (e) => TEXT_BLOCKS.has(e.name);
    } else {
      chain = stack.filter((e) => PARAGRAPHS.has(e.name));
    }
    return chain.map((e) => open(e, marked(e))).join("") + fragment + close(chain);
  }

  function split(html) {
    const text = withoutHeader(html).replace(CONDITIONAL, "");
    const styles = [...text.matchAll(STYLE_BLOCK)].map((m) => m[1]);
    const styleText = styles.join("\n");
    const lists = {};
    for (const rule of CS.cssText.parseRules(styleText)) {
      if (rule.atList) lists[rule.atList.trim()] = rule.decls;
    }

    const body = /<body\b(?:"[^"]*"|'[^']*'|[^'">])*>/i.exec(text);
    const start = START.exec(text);
    let fragment;
    let stack = [];
    if (start) {
      const from = start.index + start[0].length;
      const ends = [...text.matchAll(END)].filter((m) => m.index >= from);
      let to = ends.length ? ends[ends.length - 1].index : text.slice(from).search(/<\/body\s*>/i);
      if (!ends.length && to >= 0) to += from;
      fragment = text.slice(from, to < 0 ? text.length : to);
      stack = openElements(text.slice(body && body.index < start.index ? body.index + body[0].length : 0, start.index));
    } else {
      fragment = body
        ? text.slice(body.index + body[0].length)
        : text.replace(/<head\b[\s\S]*?<\/head\s*>/i, "");
      fragment = fragment.replace(/<\/body\s*>[\s\S]*$/i, "").replace(/<!--\s*EndFragment[\s\S]*$/i, "");
    }
    fragment = fragment.replace(STYLE_BLOCK, "");
    // A name the clip does not use itself, or its own elements would be taken for wrappers.
    let marker = "data-cs-wrap";
    while (text.toLowerCase().includes(marker)) marker += "-x";
    return { styleText, fragment, lists, wrapped: wrap(fragment, stack, marker), marker };
  }

  // The table cells of a clip, counted on the text: fast enough to ask before a very large paste.
  // Hidden cells count too, so the result of run() can have fewer.
  function countCells(html) {
    return (String(html ?? "").match(/<t[dh](?=[\s>/])/gi) || []).length;
  }

  // The elements and the table cells of a clip, counted on the text in one pass. What stands in a
  // comment, such as the blocks Office writes for its own eyes, is not counted. The time the
  // cleaning takes follows these two numbers, not the characters.
  const COUNTED = /<!--[\s\S]*?(?:-->|$)|<(?:(t[dh])(?=[\s>/])|(?=[a-z]))/gi;
  function countElements(html) {
    let elements = 0;
    let cells = 0;
    for (const [found, cell] of String(html ?? "").matchAll(COUNTED)) {
      if (found[1] === "!") continue;
      elements += 1;
      if (cell) cells += 1;
    }
    return { elements, cells };
  }

  // A file: address, a drive or a network path: as a whole value, or inside one (a style, a srcset, a
  // title). The address of a stored message (mailbox:///...) is none.
  const LOCAL_START = /^(?:file:|[a-z][:|][\\/]|\\\\)/i;
  const LOCAL_INSIDE = /(?:^|[\s"'(,;=<>])(?:file:|[a-z][:|][\\/]|\\\\[^\\\s"')]+\\)/i;
  // Spaces and control characters in front of an address and line breaks in it count for nothing.
  // eslint-disable-next-line no-control-regex
  const compact = (value) => value.replace(/^[\u0000-\u0020]+|[\t\r\n]+/g, "");
  const unescapeCss = (value) => value.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\r\n]))/gi,
    (all, code, char) => (code ? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10FFFF)) : char));
  const isLocal = (value) => LOCAL_START.test(compact(value)) || LOCAL_INSIDE.test(value)
    || (value.includes("\\") && LOCAL_INSIDE.test(unescapeCss(value)));

  // Looks at every attribute and comment of a parsed copy, so that no way of writing the HTML hides one.
  // The visible text is the writer's matter.
  function hasLocalAddress(html, window) {
    const doc = new window.DOMParser().parseFromString(withoutHeader(html), "text/html");
    const holds = (root) => {
      const walker = doc.createTreeWalker(root, 1 | 128);
      for (let node = walker.currentNode; node; node = walker.nextNode()) {
        if (node.nodeType === 8 && isLocal(node.data)) return true;
        if (node.nodeType !== 1) continue;
        for (const { value } of node.attributes) if (isLocal(value)) return true;
        if (node.localName === "template" && holds(node.content)) return true;
      }
      return false;
    };
    return holds(doc);
  }

  CS.paste.detect = detect;
  CS.paste.isWordCell = isWordCell;
  CS.paste.isWordTableClass = (names) => WORD_TABLE.test(names);
  CS.paste.hasLocalAddress = hasLocalAddress;
  CS.paste.split = split;
  CS.paste.countCells = countCells;
  CS.paste.countElements = countElements;
})((globalThis.CS = globalThis.CS || {}));
