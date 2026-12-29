/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.check: "Check for Outlook", what a recipient of the message would lose and where.
// It reads the tree and changes nothing. The finding ids are listed in docs/check.md.
// Needs engine/css-text.js and engine/output-rules.js loaded first.
(function (CS) {
  "use strict";

  // Gmail shows only the first part of a longer message; CS.out warns before that, at 90 kB.
  const GMAIL_CLIP = 102 * 1024;
  const EARLY = 90 * 1024;
  const WIDE_PX = 600;
  const BIG_PICTURE = 1024 * 1024;

  // Lint rules that cost the recipient nothing: our own and Office's leftovers.
  const HARMLESS = new Set(["data-cs", "mso-only"]);
  // Said once for a table, not for every cell of it.
  const ONCE_A_TABLE = new Set(["cell-width", "cell-font", "cell-bgcolor", "table-attrs", "cell-own-font"]);
  const SEVERITIES = { error: "error", warn: "warn" };
  // list-style-type and the type attribute that says the same. A mark that is not here is list-marker.
  const LIST_TYPES = {
    disc: "disc", circle: "circle", square: "square", decimal: "1", "lower-alpha": "a",
    "upper-alpha": "A", "lower-roman": "i", "upper-roman": "I",
  };

  // A function that answers the path of an element from root. It counts the children of a parent
  // once, so that thousands of findings side by side cost no more than the tree is large. Good as
  // long as the tree is not changed.
  function pathsFrom(root) {
    const places = new Map();
    const placeOf = (node) => {
      if (!places.has(node)) {
        let i = 0;
        for (let n = node.parentNode.firstChild; n; n = n.nextSibling) {
          places.set(n, i);
          i += 1;
        }
      }
      return places.get(node);
    };
    return (element) => {
      const path = [];
      for (let n = element; n && n !== root; n = n.parentNode) path.push(placeOf(n));
      return path.reverse();
    };
  }

  const styleOf = (el) => {
    const decls = CS.cssText.parseDecls(el.getAttribute("style") || "");
    return new Map(decls.map((d) => [d.name, d.value]));
  };

  // The width in px that an attribute or CSS gives; null without one or in %.
  function pxWidth(value) {
    if (/^\s*\d+(\.\d+)?\s*$/.test(value ?? "")) return Number(value);
    if (!/^\s*[\d.]+(px|pt|in|cm|mm|pc)\s*$/i.test(value ?? "")) return null;
    const pt = CS.cssText.toPt(value.trim());
    return pt === null ? null : Math.round(pt / 0.75);
  }

  // The bytes a data: address carries; null for any other address.
  function dataBytes(address) {
    const m = /^\s*data:([^,]*),(.*)$/is.exec(address ?? "");
    if (!m) return null;
    const body = m[2].replace(/\s+/g, "");
    if (!/;\s*base64\s*$/i.test(m[1])) return body.replace(/%[0-9a-f]{2}/gi, "x").length;
    return Math.max(0, Math.floor((body.length * 3) / 4) - (body.match(/=+$/)?.[0].length ?? 0));
  }

  // The first family each of font-family, font and <font face> names.
  function familiesOf(element, style) {
    const out = [];
    const family = style.get("font-family");
    if (family) out.push(family);
    const short = /(?:^|\s)[\d.]+(?:px|pt|em|rem|%)(?:\s*\/\s*\S+)?\s+(.+)$/i
      .exec(style.get("font") || "");
    if (short) out.push(short[1]);
    if (element.localName === "font" && element.hasAttribute("face")) {
      out.push(element.getAttribute("face"));
    }
    return out.map((list) => list.split(",")[0].trim().replace(/^["']|["']$/g, ""))
      .filter((name) => name !== "" && !/^(inherit|initial|unset)$/i.test(name));
  }

  const hasWidth = (element) => Boolean(element.getAttribute("width")
    || styleOf(element).get("width"));

  // A table holds its width by itself or by a width on every one of its cells.
  function holdsWidth(table) {
    if (hasWidth(table)) return true;
    const cells = Array.from(table.rows).flatMap((row) => Array.from(row.cells));
    return cells.length > 0 && cells.every(hasWidth);
  }

  // Findings of one element that the lint has no rule for. isOdd: it is a list that the lint named.
  function own(element, fonts, isOdd, add) {
    const tag = element.localName;
    const style = styleOf(element);
    for (const name of familiesOf(element, style)) {
      const key = name.toLowerCase();
      if (!CS.out.isSafeFont(name) && !fonts.has(key)) {
        fonts.add(key);
        add("font-unsafe", "warn", name);
      }
    }
    if (tag === "img") {
      const bytes = dataBytes(element.getAttribute("src"));
      if (bytes !== null) add("picture-data", bytes < BIG_PICTURE ? "info" : "warn", bytes);
      const width = Math.max(pxWidth(element.getAttribute("width")) ?? 0,
        pxWidth(style.get("width")) ?? 0);
      if (width > WIDE_PX) add("picture-wide", "warn", width);
    }
    if (tag === "table" && !holdsWidth(element)) add("table-width", "warn");
    if (tag === "ul" || tag === "ol") {
      const css = (style.get("list-style-type") || "").toLowerCase();
      if (!isOdd && (!css || LIST_TYPES[css] !== element.getAttribute("type"))) add("list-type", "warn");
    }
  }

  // root: the element whose content will be sent, normally the body of the message.
  // opts: { skipFenced } (default true) leaves out quotes, forwarded messages and signatures;
  // their size still counts. Returns [{ id, severity, path, text }], some with a value.
  // quotes: false leaves out "quote-style". A finding "quote-style" with isWritable true is one that
  // CS.out.writeQuoteStyles() has something to write for.
  function run(root, opts) {
    const { skipFenced = true, quotes = true } = opts || {};
    const findings = [];
    const pathOf = pathsFrom(root);
    const push = (element, id, severity, value, more) => {
      findings.push({
        id,
        severity,
        path: pathOf(element),
        text: `check_${id.replace(/-/g, "_")}`,
        ...(value === undefined ? {} : { value }),
        ...more,
      });
    };

    const whole = root.localName === "body" || root.localName === "html"
      ? root.innerHTML : root.outerHTML;
    const bytes = CS.out.messageBytes(whole);
    if (bytes > GMAIL_CLIP) push(root, "gmail-clip", "error", bytes);
    else if (bytes > EARLY) push(root, "html-size", "warn", bytes);

    const byElement = new Map();
    for (const f of CS.out.lintTree(root, { skipFenced, quotes })) {
      // A class nobody styles formats nothing, so nothing is lost with it.
      if (HARMLESS.has(f.rule) || (f.rule === "class-format" && f.severity !== "error")) continue;
      if (!byElement.has(f.element)) byElement.set(f.element, []);
      byElement.get(f.element).push(f);
    }

    // What is said of quotes is said once: at the first one whose style sheet can be written into it.
    const sheets = [...byElement.values()].flat().filter((f) => f.rule === "quote-style");
    const named = sheets.find((f) => f.isWritable) ?? sheets[0];

    const said = new Map();
    const fonts = new Set();
    const elements = [root, ...root.querySelectorAll("*")];
    for (const element of elements) {
      // Left out as the lint leaves it out, except for that one.
      if (skipFenced && element.closest(CS.out.fenced)) {
        if (element === named?.element) {
          push(element.closest(CS.out.fenced), "quote-style", "warn", undefined, { isWritable: named.isWritable });
        }
        continue;
      }
      const ids = new Set();
      for (const f of byElement.get(element) ?? []) {
        if (ids.has(f.rule)) continue;
        ids.add(f.rule);
        if (ONCE_A_TABLE.has(f.rule)) {
          const table = element.closest("table");
          if (!said.has(f.rule)) said.set(f.rule, new Set());
          if (said.get(f.rule).has(table)) continue;
          said.get(f.rule).add(table);
        }
        push(element, f.rule, SEVERITIES[f.severity]);
      }
      own(element, fonts, ids.has("list-marker"), (id, severity, value) => push(element, id, severity, value));
    }
    return findings;
  }

  CS.check = { run, pathsFrom };
})((globalThis.CS = globalThis.CS || {}));
