/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The last steps of a paste: the modes, the clean-up of Office leftovers, and the form
// docs/output-rules.md asks for. Works on an inert document and on the style maps of
// CS.paste.officeCss. Needs css-text.js, sanitize.js, output-rules.js, paste/office-css.js.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const SIDES = ["top", "right", "bottom", "left"];
  const TEXT_BLOCKS = new Set([
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "td", "th", "div", "blockquote", "caption",
    "dt", "dd", "pre",
  ]);
  const BLOCKS = new Set([
    ...TEXT_BLOCKS, "body", "table", "thead", "tbody", "tfoot", "tr", "col", "colgroup", "ul",
    "ol", "dl", "hr", "center", "figure",
  ]);
  const MARGIN_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "table"]);
  const INLINE = new Set([
    "span", "a", "b", "i", "u", "s", "em", "strong", "font", "sub", "sup", "br", "img", "code",
    "small", "big", "strike", "del", "ins", "mark", "abbr", "cite", "q", "label",
  ]);
  const BOXES = new Set(["td", "th", "table"]);
  // What takes the base font of the clip. Headings and <pre> have a size of their own.
  const FILLED = new Set(["p", "li", "td", "div"]);
  const PARAGRAPHS = "p, h1, h2, h3, h4, h5, h6";
  const SYMBOL_FONT = /symbol|wingdings|webdings/i;
  const PX_SIZED = new Set(["table", "td", "th", "col", "colgroup", "img"]);
  const DROPPED = "style, meta, link, title, script, xml, base";
  const ADDRESSES = ["href", "src", "srcset", "background", "poster", "cite", "action", "longdesc"];
  const LOCAL = /^\s*(?:file:|blob:|javascript:|vbscript:|moz-extension:|[a-z]:[\\/]|\\\\)/i;
  const LOCAL_TEXT = /(?:file:|[a-z]:\\|\\\\)/i;
  const FONT_SIZES = ["7.5pt", "10pt", "12pt", "13.5pt", "18pt", "24pt", "36pt"];
  const PX_PER_PT = 4 / 3;

  const elements = (body) => [...body.querySelectorAll("*")];

  function unwrap(element) {
    element.replaceWith(...element.childNodes);
  }

  // ---- the closed list of elements ----
  // What a pasted part may hold: the elements that the output rules and the engines know. Others may
  // leave the editor unable to undo when they stand loose between blocks (docs/paste.md).
  const KNOWN = new Set(("a abbr address b big blockquote br caption center cite code col colgroup del div em font "
    + "h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p pre q s samp small span strike strong sub sup table tbody td "
    + "tfoot th thead tr tt u ul var").split(" "));
  // Controls, players, drawings and other documents go with what is in them.
  const GONE = "audio, canvas, dialog, embed, frame, frameset, iframe, input, math, meter, noembed, "
    + "noframes, noscript, object, option, progress, select, svg, template, textarea, video";
  // Elements that never show anything by themselves.
  const SILENT = "area, bgsound, keygen, param, source, track";
  const RENAMED = new Map([["dir", "ul"], ["menu", "ul"], ["listing", "pre"], ["plaintext", "pre"], ["xmp", "pre"]]);
  // Parts of a page: their loose text becomes paragraphs. The second set is one paragraph each.
  const PARTS = new Set(("article aside details dl fieldset figure footer form header hgroup main nav search section").split(" "));
  const LINES = new Set(["dt", "dd", "figcaption", "legend", "summary"]);
  const BLOCK_ELEMENTS = `${PARAGRAPHS}, div, table, ul, ol, li, pre, blockquote, hr, center, address`;
  const KEPT_ATTRIBUTES = ["lang", "dir", "align"];

  const isSpace = (text) => !/[^ \t\r\n]/.test(text);
  const isBlock = (node) => node.nodeType === 1
    && (node.matches(BLOCK_ELEMENTS) || node.querySelector(BLOCK_ELEMENTS) !== null);

  // Another element in the place of this one, with its content and its look.
  function rename(element, name, styles) {
    const made = element.ownerDocument.createElement(name);
    for (const attribute of KEPT_ATTRIBUTES) {
      if (element.hasAttribute(attribute)) made.setAttribute(attribute, element.getAttribute(attribute));
    }
    styles.set(made, styles.of(element));
    styles.set(element, new Map());
    while (element.firstChild) made.appendChild(element.firstChild);
    element.replaceWith(made);
    return made;
  }

  // The space around a part of a page is not that of a paragraph: none, unless the clip says it.
  function space(map, indented) {
    if (indented && !map.has("margin-left")) map.set("margin-left", "30pt");
    for (const name of ["margin-top", "margin-bottom"]) if (!map.has(name)) map.set(name, "0pt");
    return map;
  }

  function toParagraphs(element, styles) {
    const line = LINES.has(element.localName), indented = element.localName === "dd";
    const map = styles.of(element);
    if (line && ![...element.childNodes].some(isBlock)) {
      if (isSpace(element.textContent) && !element.querySelector("img")) element.remove();
      else space(styles.of(rename(element, "p", styles)), indented);
      return;
    }
    let run = null;
    for (const node of [...element.childNodes]) {
      if (isBlock(node)) {
        run = null;
      } else if (run) {
        run.appendChild(node);
      } else if (node.nodeType === 1 || (node.nodeType === 3 && !isSpace(node.data))) {
        run = element.ownerDocument.createElement("p");
        styles.set(run, space(new Map(), false));
        node.replaceWith(run);
        run.appendChild(node);
      }
    }
    if (map.size || indented) space(styles.of(rename(element, "div", styles)), indented);
    else unwrap(element);
  }

  const LEVEL_PT = 36;
  const BULLETS = ["disc", "circle", "square"];
  const HANDED_ON = /^(font-|color$|line-height$|mso-line-height-|text-align$|direction$)/;
  const points = (map, name) => Math.max(0, CS.cssText.toPt(map.get(name) ?? "") ?? 0);

  // The lists that stand directly in a list before anything else in it.
  function leading(list) {
    const found = [];
    for (const node of list.childNodes) {
      if (node.nodeType === 8 || (node.nodeType === 3 && isSpace(node.data))) continue;
      if (node.nodeType !== 1 || !node.matches("ul, ol")) break;
      found.push(node);
    }
    return found;
  }

  // The item that takes the list directly in `outer`: the last one of a list that stands directly before
  // `outer`. null when there is none; when it holds a list already, for Word counts and places a second one
  // wrongly; and when it would hand on a look that the inner list does not have in its place.
  function itemFor(outer, list, styles) {
    let before = outer.previousSibling;
    while (before && (before.nodeType === 8 || (before.nodeType === 3 && isSpace(before.data)))) before = before.previousSibling;
    const item = before?.nodeType === 1 && before.matches("ul, ol") ? before.lastElementChild : null;
    if (item?.localName !== "li" || item.querySelector("ul, ol")) return null;
    const direction = (element) => (element.closest("[dir]")?.getAttribute("dir") ?? "ltr").toLowerCase();
    if (direction(item) !== direction(outer)) return null;
    const isSaid = ([name, value]) => !HANDED_ON.test(name) || styles.of(outer).get(name) === value || styles.of(list).has(name)
      || [...list.children].every((one) => styles.of(one).has(name));
    return [...styles.of(before), ...styles.of(item)].every(isSaid) ? item : null;
  }

  // Outlook writes an item without one above it as a list directly in a list. An item around the inner
  // list would be a line of its own in Word, with a number, whatever its style says. So the inner list
  // goes into the last item of the list directly before. Where that cannot be, it comes out before the
  // outer list, and its items keep their place as a margin, as in paste/word-lists.js.
  function liftLists(body, styles) {
    const lists = [...body.querySelectorAll("ul, ol")];
    if (!lists.some((list) => leading(list).length)) return;
    const levelOf = (list) => {
      let level = 0;
      for (let node = list; node !== body; node = node.parentElement) if (node.matches("ul, ol")) level += 1;
      return level;
    };
    const levels = new Map(lists.map((list) => [list, levelOf(list)]));
    // Inner lists first: one that stands two levels in comes out twice.
    for (const outer of lists.reverse()) {
      const inner = leading(outer), item = inner.length === 1 ? itemFor(outer, inner[0], styles) : null;
      for (const list of inner) {
        // What the inner list has from the outer one goes with it.
        for (const name of ["dir", "lang"]) {
          if (outer.hasAttribute(name) && !list.hasAttribute(name)) list.setAttribute(name, outer.getAttribute(name));
        }
        const above = styles.of(outer);
        const own = styles.of(list);
        for (const [name, value] of above) if (HANDED_ON.test(name) && !own.has(name)) own.set(name, value);
        if (item) {
          item.append(list);
          continue;
        }
        const rtl = list.closest("[dir]")?.getAttribute("dir").toLowerCase() === "rtl";
        const side = rtl ? "margin-right" : "margin-left";
        const further = LEVEL_PT + points(above, side);
        for (const one of list.children) {
          if (one.localName !== "li") continue;
          const map = styles.of(one);
          map.set(side, CS.cssText.fmtPt(points(map, side) + further));
        }
        outer.before(list);
      }
      if (!outer.firstElementChild && isSpace(outer.textContent)) outer.remove();
    }
    // The bullet that a list had from its level alone is said where the level is another one now.
    for (const [list, level] of levels) {
      if (list.localName !== "ul" || list.hasAttribute("type") || styles.of(list).has("list-style-type") || !body.contains(list)) continue;
      if (levelOf(list) !== level) list.setAttribute("type", BULLETS[Math.min(level, 3) - 1]);
    }
  }

  // An item outside a list is as harmful as an element off the list, and with the caret in an item the
  // editor never comes back from a list that holds text without an item.
  function completeLists(body) {
    for (const item of body.querySelectorAll("li")) {
      if (item.parentElement.matches("ul, ol")) continue;
      const list = body.ownerDocument.createElement("ul");
      item.replaceWith(list);
      list.appendChild(item);
      for (;;) {
        let next = list.nextSibling;
        while (next && next.nodeType === 3 && isSpace(next.data)) next = next.nextSibling;
        if (!next || next.localName !== "li") break;
        list.appendChild(next);
      }
    }
    for (const list of body.querySelectorAll("ul, ol")) {
      if ([...list.children].some((child) => child.matches("li, ul, ol"))) continue;
      if (isSpace(list.textContent) && !list.querySelector("img, table, hr")) {
        list.remove();
        continue;
      }
      const item = body.ownerDocument.createElement("li");
      item.append(...list.childNodes);
      list.appendChild(item);
    }
  }

  const BLACK = "#000000";

  // Lists that come to stand in an item, but do not stand in it in the clip, must not take its colour or
  // stand on its fill. No value says "the colour of the message", so the colour goes from the item to what
  // it holds itself, and its number or bullet gives it up. Where a colour is set around the item, the lists
  // say that one instead. A black counts as none: automaticColor() may take it out. No value of a list takes
  // a fill away that lies behind it, so the fill always goes to what the item holds.
  function keepColor(item, lists, styles) {
    const map = styles.of(item), color = map.get("color");
    const takes = (list) => !styles.of(list).has("color") && [...list.children].some((one) => (styles.of(one).get("color") ?? BLACK) === BLACK);
    const fillOf = (element) => (styles.of(element).get("background-color") ?? "transparent").replace(/^(transparent|inherit)$/, "");
    const isBare = (list) => !fillOf(list) && [...list.children].some((one) => !fillOf(one));
    const taking = color && color !== "inherit" ? lists.filter(takes) : [];
    const moving = new Set(fillOf(item) && lists.some(isBare) ? ["background-color"] : []);
    if (taking.length) {
      let around = item.parentElement;
      while (around && around.localName !== "body" && !styles.of(around).has("color")) around = around.parentElement;
      if (around && around.localName !== "body") {
        for (const list of taking) styles.of(list).set("color", styles.of(around).get("color"));
      } else {
        // The fill goes with the colour: a light text is not seen without it.
        moving.add("color").add("background-color");
      }
    }
    const own = [...map].filter(([name]) => moving.has(name));
    if (!own.length) return;
    for (const [name] of own) map.delete(name);
    let run = null;
    for (const node of [...item.childNodes]) {
      if (lists.includes(node) || isBlock(node)) {
        run = null;
        if (lists.includes(node)) continue;
        // A list of the item's own says it on its items: another one can join it (CS.list.repair).
        for (const one of node.matches("ul, ol") ? node.children : [node]) {
          for (const [name, value] of own) if (!styles.of(one).has(name)) styles.of(one).set(name, value);
        }
      } else if (run) {
        run.append(node);
      } else if (node.nodeType === 1 || (node.nodeType === 3 && !isSpace(node.data))) {
        run = item.ownerDocument.createElement("span");
        styles.set(run, new Map(own));
        node.replaceWith(run);
        run.append(node);
      }
    }
  }

  // The lists that stand directly in a list go into the item before them (CS.list.repair).
  function keepColors(body, styles) {
    for (const list of body.querySelectorAll(":is(ul, ol) > :is(ul, ol)")) {
      let item = list.previousElementSibling;
      while (item && item.localName !== "li") item = item.previousElementSibling;
      if (item) keepColor(item, [list], styles);
    }
  }

  // Leaves only elements of the closed list. A quote of the clip becomes an ordinary indented block:
  // its marks would make it a part of the message that the writer did not write. Returns how many
  // elements went with their content.
  function known(body, styles) {
    let gone = 0;
    for (const element of body.querySelectorAll(SILENT)) element.remove();
    for (const element of body.querySelectorAll(GONE)) {
      if (!body.contains(element)) continue;
      element.remove();
      gone += 1;
    }
    for (const quote of body.querySelectorAll("blockquote")) {
      quote.removeAttribute("type");
      quote.removeAttribute("cite");
    }
    // Inner elements first, so that a part finds the blocks in it ready.
    for (const element of elements(body).reverse()) {
      const tag = element.localName;
      if (KNOWN.has(tag) || tag.includes(":") || element.matches(DROPPED)) continue;
      if (RENAMED.has(tag)) rename(element, RENAMED.get(tag), styles);
      else if ((PARTS.has(tag) || LINES.has(tag)) && !element.closest(PARAGRAPHS)) toParagraphs(element, styles);
      else if (styles.of(element).size) rename(element, isBlock(element) ? "div" : "span", styles);
      else unwrap(element);
    }
    liftLists(body, styles);
    completeLists(body);
    keepColors(body, styles);
    return gone;
  }

  // Whether elements stand in each other more than limit times. Without recursion.
  function isDeep(body, limit) {
    let node = body;
    let depth = 0;
    for (;;) {
      if (node.firstElementChild) {
        node = node.firstElementChild;
        depth += 1;
        if (depth > limit) return true;
        continue;
      }
      while (node !== body && !node.nextElementSibling) {
        node = node.parentElement;
        depth -= 1;
      }
      if (node === body) return false;
      node = node.nextElementSibling;
    }
  }

  const textNodes = (body) => {
    const found = [];
    const walker = body.ownerDocument.createTreeWalker(body, 4);
    while (walker.nextNode()) {
      if (walker.currentNode.data.trim() !== "") found.push(walker.currentNode);
    }
    return found;
  };

  // The elements that set the font of the text: each block with text, every cell, every empty
  // paragraph, and for text outside any block the outermost element around it (a span is made
  // if there is none).
  function carriers(body) {
    const found = new Set(body.querySelectorAll("td, th"));
    // Inline element -> its carrier, so that deep nesting is walked once only.
    const known = new Map();
    for (const text of textNodes(body)) {
      const path = [];
      let node = text.parentElement;
      while (node !== body && !known.has(node) && !TEXT_BLOCKS.has(node.localName)) {
        path.push(node);
        node = node.parentElement;
      }
      let carrier = node === body ? path[path.length - 1] : known.get(node) ?? node;
      if (!carrier) {
        carrier = body.ownerDocument.createElement("span");
        text.replaceWith(carrier);
        carrier.appendChild(text);
      }
      for (const element of path) known.set(element, carrier);
      found.add(carrier);
    }
    for (const element of body.querySelectorAll(PARAGRAPHS)) {
      if (element.textContent.trim() === "") found.add(element);
    }
    return found;
  }

  const isCell = (element) => element.localName === "td" || element.localName === "th";

  // Text of size 0 is not seen, but a picture beside it or a part with a size of its own is.
  function removeZeroText(body, styles) {
    let count = 0;
    const zero = new Map([[body, false]]);
    const setters = [];
    for (const element of elements(body)) {
      const size = styles.of(element).get("font-size");
      const none = size !== undefined && CS.cssText.toPt(size) === 0;
      zero.set(element, none || (size === undefined && zero.get(element.parentElement)));
      if (none) setters.push(element);
    }
    if (!setters.length) return 0;
    for (const text of textNodes(body)) {
      if (!zero.get(text.parentElement)) continue;
      text.remove();
      count += 1;
    }
    for (const element of setters.reverse()) {
      styles.of(element).delete("font-size");
      if (!element.closest("table") && element.textContent.trim() === ""
          && !element.querySelector("img, hr, table")) element.remove();
    }
    return count;
  }

  // Elements the writer of the clip did not see: hidden rows, hidden text. mso-hide is a word of
  // the Office programs: only their clips are read by it (office).
  function removeHidden(body, styles, options) {
    let count = 0;
    for (const element of elements(body)) {
      if (!body.contains(element) || element.localName === "col") continue;
      const map = styles.of(element);
      const display = map.get("display");
      if (/^none$/i.test(display ?? "") || (display === undefined && element.hasAttribute("hidden"))
          || /^(hidden|collapse)$/i.test(map.get("visibility") ?? "")) {
        element.remove();
        count += 1;
      } else if ((options?.office && /^all$/i.test(map.get("mso-hide") ?? "")) || /^(0+(\.0*)?|\.0+)%?$/.test(map.get("opacity") ?? "")) {
        // The place of a cell stays, or the row would shift.
        if (isCell(element)) element.replaceChildren();
        else element.remove();
        count += 1;
      }
    }
    return count + removeZeroText(body, styles);
  }

  // A paragraph or <div> with a border becomes a table of one cell that carries the border, the
  // padding and the fill: other programs draw borders on cells only. The element itself stays in
  // the cell. The mark says that the table is such a box (CS.box) and no table of the clip. Runs
  // before the mode step, which sets the font of cells.
  function boxes(body, styles) {
    const { borderSides, writeBorders } = CS.paste.officeCss;
    const zero = "0pt";
    for (const element of body.querySelectorAll(`${PARAGRAPHS}, div`)) {
      const map = styles.of(element);
      const sides = borderSides(map);
      if (!sides || SIDES.every((side) => /^(none|hidden)$/.test(sides[side]))) continue;
      const [table, tbody, row, cell] = ["table", "tbody", "tr", "td"]
        .map((name) => body.ownerDocument.createElement(name));
      element.replaceWith(table);
      table.setAttribute("data-cs-style", "box");
      table.append(tbody);
      tbody.append(row);
      row.append(cell);
      cell.append(element);

      const outer = new Map();
      const inner = new Map();
      // The font of the first paragraph, as on every other cell.
      const first = element.querySelector(PARAGRAPHS) || element;
      for (const name of ["font-family", "font-size", "color"]) {
        for (let node = first; node && node !== body; node = node.parentElement) {
          if (!styles.of(node).has(name)) continue;
          inner.set(name, styles.of(node).get(name));
          break;
        }
      }
      // A paragraph without margins has those of the browser: one line above and below.
      const line = element.localName === "div" ? zero : inner.get("font-size") ?? "12pt";
      const hanging = Math.max(0, -(CS.cssText.toPt(map.get("text-indent") ?? "") ?? 0));
      const left = map.get("margin-left") ?? zero;
      const margins = {
        top: map.get("margin-top") ?? line,
        right: map.get("margin-right") ?? zero,
        bottom: map.get("margin-bottom") ?? line,
        left: hanging ? CS.cssText.fmtPt(Math.max(0, (CS.cssText.toPt(left) ?? 0) - hanging)) : left,
      };
      for (const side of SIDES) {
        outer.set(`margin-${side}`, margins[side]);
        if (map.has(`padding-${side}`)) inner.set(`padding-${side}`, map.get(`padding-${side}`));
      }
      const given = pxValue(map.get("width") ?? "");
      const indented = [margins.left, margins.right].some((value) => CS.cssText.toPt(value) !== 0);
      // Beside a margin 100 % would be too wide; the cell's 100 % fills what is left.
      const width = /px$/.test(given ?? "") ? given : indented ? null : "100%";
      if (width) {
        outer.set("width", width);
        table.setAttribute("width", width.replace(/px$/, ""));
      }
      inner.set("width", width || "100%");
      if (map.has("background-color")) inner.set("background-color", map.get("background-color"));
      writeBorders(inner, sides, true);
      styles.set(table, outer);
      styles.set(cell, inner);

      for (const name of [...map.keys()]) {
        if (/^(border|padding|margin)(-|$)/.test(name)
            || ["background-color", "width", "height", "float", "box-shadow"].includes(name)) map.delete(name);
      }
      if (element.localName !== "div") {
        for (const side of SIDES) map.set(`margin-${side}`, zero);
        if (hanging) map.set("margin-left", CS.cssText.fmtPt(hanging));
      }
    }
  }

  // Keep source: text that would take its font from the message gets the clip's own base font.
  // more: further elements that take it (the header cells of a sheet).
  function fill(body, styles, base, more = []) {
    const names = ["font-family", "font-size", "color"].filter((name) => base.has(name));
    if (!names.length) return;
    const wanted = new Set([...carriers(body)]
      .filter((element) => FILLED.has(element.localName) || more.includes(element.localName)
        || !TEXT_BLOCKS.has(element.localName)));
    for (const name of names) {
      // From the outside in: every element finds the value of its parent ready.
      const values = new Map();
      for (const element of elements(body)) {
        const map = styles.of(element);
        let value = map.get(name) ?? values.get(element.parentElement);
        if (value === undefined && wanted.has(element)) {
          value = base.get(name);
          map.set(name, value);
        }
        values.set(element, value);
      }
    }
  }

  // Keep source: Word and Excel write the automatic text colour as a fixed black, which nobody can
  // read in a dark editor. Such text gets no colour. On a fill of the clip the black stays, because
  // the fill does not follow the editor.
  // place: { color, base }, the colour that the table cell or list item around the caret hands on, and
  // the one the message sets for all its text. Text without a colour gets the second, not the first.
  // Without a second one there is no way to write the automatic colour; then a black stays black.
  function automaticColor(body, styles, office, place) {
    const base = CS.cssText.normalizeColor(place?.base);
    if (place?.color && !base) return;
    const seen = new Map([[body, { filled: false, color: false, taken: false }]]);
    for (const element of office ? elements(body) : []) {
      const map = styles.of(element);
      const above = seen.get(element.parentElement);
      const fillColor = map.get("background-color") ?? CS.cssText.normalizeColor(element.getAttribute("bgcolor"));
      const painted = element.hasAttribute("background")
        || (Boolean(fillColor) && !/^(transparent|inherit)$/.test(fillColor));
      const state = { ...above, filled: above.filled || painted };
      const attribute = element.localName === "font" ? CS.cssText.normalizeColor(element.getAttribute("color")) : null;
      const given = map.get("color") ?? attribute;
      if (given === BLACK && !state.filled && !above.color) {
        map.delete("color");
        if (attribute) element.removeAttribute("color");
        state.taken = true;
      } else if (given && given !== "inherit") {
        state.color = true;
      } else if (painted && above.taken && !above.color) {
        // A fill inside text that has lost its black.
        map.set("color", BLACK);
        state.color = true;
      }
      seen.set(element, state);
    }
    if (place?.color) fill(body, styles, new Map([["color", base]]), ["th", "h1", "h2", "h3", "h4", "h5", "h6", "pre"]);
  }

  // Merge: family, size and colour come from the message; everything else stays. On a fill of the
  // clip the text keeps the clip's colour: a light title on a dark cell would not be seen else.
  function merge(body, styles, target) {
    const own = new Map();
    const family = String(target?.fontFamily ?? "").trim();
    if (family) {
      const stack = family.includes(",") ? family : CS.out.fontStack(family);
      own.set("font-family", CS.paste.officeCss.fontFamily(stack));
    }
    if (Number(target?.sizePt) > 0) own.set("font-size", CS.cssText.fmtPt(Number(target.sizePt)));
    const color = CS.cssText.normalizeColor(target?.color);

    const carrying = carriers(body);
    const seen = new Map([[body, { filled: false, color: undefined }]]);
    for (const element of elements(body)) {
      const map = styles.of(element);
      const above = seen.get(element.parentElement);
      const isFont = element.localName === "font";
      const fillColor = map.get("background-color") ?? CS.cssText.normalizeColor(element.getAttribute("bgcolor"));
      const painted = Boolean(fillColor) && !/^(transparent|inherit)$/.test(fillColor);
      const given = map.get("color") ?? (isFont ? CS.cssText.normalizeColor(element.getAttribute("color")) : null);
      const state = {
        filled: above.filled || painted,
        color: given && given !== "inherit" ? given : above.color,
      };
      seen.set(element, state);

      map.delete("font-size");
      // A character of a symbol font is another one in every other font.
      if (!SYMBOL_FONT.test(map.get("font-family") ?? "") || carrying.has(element) || element.firstElementChild) {
        map.delete("font-family");
      }
      map.delete("color");
      if (isFont) for (const name of ["face", "size", "color"]) element.removeAttribute(name);
      if (state.filled && state.color && (painted || given)) map.set("color", state.color);
      if (!carrying.has(element)) continue;
      for (const [name, value] of own) map.set(name, value);
      if (color && !(state.filled && state.color)) map.set("color", color);
    }
  }

  // The font size in points that most of the text has; null when none is given.
  function commonSize(body, styles) {
    const counts = new Map();
    const walker = body.ownerDocument.createTreeWalker(body, 4 /* SHOW_TEXT */);
    while (walker.nextNode()) {
      const { length } = walker.currentNode.data.trim();
      let element = walker.currentNode.parentElement;
      while (length && element && element !== body && !styles.of(element).has("font-size")) element = element.parentElement;
      const size = length && element && element !== body ? CS.cssText.toPt(styles.of(element).get("font-size")) : null;
      if (size > 0) counts.set(size, (counts.get(size) ?? 0) + length);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  // 36pt over 9pt. Above it the size that was read is not that of the text.
  const MAX_WIDEN = 4;

  // The width in px that an element has in its style or its attribute, else 0.
  const pixels = (element, map) => Number(/^([\d.]+)px$/.exec(map.get("width") ?? "")?.[1]
    ?? /^\d+$/.exec(element.getAttribute("width") || "")?.[0]) || 0;

  // The width in px that a table says it has: its own, else that of its columns or of its widest row. Its
  // own counts also where the columns add up to more: Word and Betterbird both show that one.
  function saidWidth(table, styles) {
    const own = (what) => [...table.querySelectorAll(what)].filter((element) => element.closest("table") === table);
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const padding = (map) => sum(["padding-left", "padding-right"].map((name) => CS.cssText.toPt(map.get(name) ?? "") ?? 0)) * PX_PER_PT;
    return pixels(table, styles.of(table)) || Math.max(
      sum(own("col").map((col) => pixels(col, styles.of(col)) * Math.max(1, parseInt(col.getAttribute("span"), 10) || 1))),
      ...own("tr").map((tr) => sum([...tr.cells].map((cell) => pixels(cell, styles.of(cell)) + padding(styles.of(cell))))),
    );
  }

  // Merge with larger text: the columns grow with it. Else the longest words push some of them wider
  // and the others get less. chosen(table): whether the table takes part. room: the width in px of the
  // place; no table grows beyond it, its own indent counted, and one in another grows as that one does.
  function widen(body, styles, factor, chosen, room) {
    if (!(factor > 1 && factor <= MAX_WIDEN)) return;
    const factors = new Map();
    for (const table of [...body.querySelectorAll("table")].filter(chosen)) {
      let around = table.parentElement.closest("table");
      while (around && !factors.has(around)) around = around.parentElement.closest("table");
      const map = styles.of(table), indent = (points(map, "margin-left") + points(map, "margin-right")) * PX_PER_PT;
      const most = room > 0 ? (room - indent) / saidWidth(table, styles) : factor;
      factors.set(table, factors.get(around) ?? (most < factor ? most : factor));
    }
    for (const element of body.querySelectorAll("table, col, colgroup, td, th")) {
      const times = factors.get(element.closest("table"));
      if (!(times > 1)) continue;
      const map = styles.of(element);
      const width = pixels(element, map);
      if (!(width > 0)) continue;
      const wider = times < factor ? Math.floor(width * times) : Math.round(width * times);
      if (!Number.isSafeInteger(wider)) continue;
      element.setAttribute("width", String(wider));
      map.set("width", `${wider}px`);
    }
  }

  // Text in which no line can break: letters and digits in one piece.
  const ONE_PIECE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\d.,]*$/u;

  // A sheet of many cells: what a cell need not say, because it changes nothing or its row says it.
  function lighten(body, styles) {
    for (const row of body.querySelectorAll("tr")) {
      const cells = [...row.cells];
      const heights = new Set(cells.map((cell) => styles.of(cell).get("vertical-align")));
      const [common] = heights;
      const shared = cells.length > 1 && heights.size === 1 && /^(top|middle|bottom)$/.test(common ?? "");
      if (shared) row.setAttribute("valign", common);
      for (const cell of cells) {
        const map = styles.of(cell);
        if (shared) {
          map.delete("vertical-align");
          cell.removeAttribute("valign");
        }
        if (map.get("text-align") === (cell.getAttribute("align") || "").toLowerCase()) cell.removeAttribute("align");
        if (map.get("white-space") === "nowrap" && ONE_PIECE.test(cell.textContent.trim())) map.delete("white-space");
      }
    }
  }

  const isBold = (element) => element.closest("b, strong, th, h1, h2, h3, h4, h5, h6") !== null;

  const pxValue = (value) => {
    if (/^[\d.]+%$/.test(value) || /^auto$/i.test(value)) return value;
    if (/^\d+(\.\d+)?$/.test(value)) return `${Math.round(Number(value))}px`;
    const points = CS.cssText.toPt(value);
    return points === null || points < 0 ? null : `${Math.round(points * PX_PER_PT)}px`;
  };

  // Keeps only the declarations the output rules allow on this element.
  function conformStyle(element, map, allowed, count) {
    const tag = element.localName;
    for (const name of [...map.keys()]) {
      if (!allowed.has(name)) map.delete(name);
    }
    if (map.get("background-color") === "transparent") {
      map.delete("background-color");
      element.removeAttribute("bgcolor");
    }

    const floated = tag === "img" && /^(left|right)$/i.test(map.get("float") ?? "");
    let visible = false;
    for (const [name, value] of [...map]) {
      if (name.startsWith("margin-") && INLINE.has(tag) && !floated) map.delete(name);
      else if (name.startsWith("padding") && !BOXES.has(tag)) map.delete(name);
      else if ((name === "width" || name === "height") && !PX_SIZED.has(tag)) map.delete(name);
      else if (name.startsWith("border") && name !== "border-collapse" && name !== "border-spacing"
          && name !== "border-radius" && !BOXES.has(tag) && tag !== "hr"
          && !(tag === "img" && /^border(-width|-style|-color)?$/.test(name))) {
        if (/^border(-top|-right|-bottom|-left)?(-style)?$/.test(name)
            && !/^(none|hidden|0[a-z]*)(\s|$)/i.test(value)) visible = true;
        map.delete(name);
      }
    }
    if (visible) count.borders += 1;

    if (PX_SIZED.has(tag)) {
      for (const name of ["width", "height"]) {
        if (!map.has(name)) continue;
        const value = pxValue(map.get(name));
        if (value === null) map.delete(name);
        else map.set(name, value);
      }
    }

    const height = map.get("line-height");
    const rule = map.get("mso-line-height-rule");
    if (height !== undefined && /pt$/.test(height)) {
      // "At least" has no counterpart; the line keeps its natural height.
      if (/^at-least$/i.test(rule ?? "")) map.delete("line-height");
      if (map.has("line-height")) map.set("mso-line-height-rule", "exactly");
      else map.delete("mso-line-height-rule");
    } else {
      map.delete("mso-line-height-rule");
    }
    // Beside a multiple the per cent that this add-on writes stays. Word writes other values there.
    const alt = map.get("mso-line-height-alt");
    if (alt !== undefined && alt !== CS.cssText.wordLine(map.get("line-height"))) map.delete("mso-line-height-alt");

    // A first line that hangs out needs room on the left, or it starts outside the text.
    const indent = CS.cssText.toPt(map.get("text-indent") ?? "");
    if (indent < 0 && /^(p|h[1-6])$/.test(tag) && !element.closest("ul, ol")) {
      const left = CS.cssText.toPt(map.get("margin-left") ?? "0");
      if (left !== null && left < -indent) map.set("margin-left", CS.cssText.fmtPt(-indent));
    }

    const margins = SIDES.filter((side) => map.has(`margin-${side}`));
    if (margins.length) {
      for (const side of SIDES) {
        const name = `margin-${side}`;
        if (CS.cssText.toPt(map.get(name) ?? "") < 0) map.set(name, "0pt");
        else if (!map.has(name) && (side === "top" || side === "bottom")
            && (MARGIN_BLOCKS.has(tag) || !floated)) map.set(name, "0pt");
      }
    }

    // What is the default anyway is not repeated on every cell and paragraph.
    if (tag === "td" || tag === "p" || tag === "div") {
      if (/^(400|normal)$/.test(map.get("font-weight") ?? "") && !isBold(element)) {
        map.delete("font-weight");
      }
      for (const [name, value] of [["font-style", "normal"], ["text-decoration", "none"],
        ["font-variant", "normal"]]) {
        if (map.get(name) === value && !element.parentElement.closest("i, em, u, s")) map.delete(name);
      }
    }
  }

  // The add-on's own marks. The one of a table style is kept only when it can be read, so that
  // "apply again" works after copy and paste and nothing else comes in with it.
  function isOwnMark(element, name, value) {
    if (name === "data-cs-style" || name === "data-cs-num") return true;
    return name === "data-cs-table-style" && element.localName === "table"
      && (CS.table?.style?.fromText(value) ?? null) !== null;
  }

  function conformAttributes(element) {
    for (const { name, value } of [...element.attributes]) {
      if (name === "class" || name === "id" || name === "contenteditable" || name.includes(":")
          || /^on/i.test(name) || name.startsWith("xmlns")
          || (name.startsWith("data-") && !isOwnMark(element, name, value))
          || (ADDRESSES.includes(name) && LOCAL.test(value))
          // a part of another message
          || (name === "background" && /^\s*cid:/i.test(value))) {
        element.removeAttribute(name);
      } else if ((name === "alt" || name === "title") && LOCAL_TEXT.test(value)) {
        element.setAttribute(name, value.split(/[\\/]/).pop());
      } else if (name === "bgcolor" || name === "bordercolor" || (name === "color" && element.localName === "font")) {
        const color = CS.cssText.normalizeColor(value);
        if (color) element.setAttribute(name, color);
        else element.removeAttribute(name);
      } else if (name === "border" && Number(value) > 8) {
        element.setAttribute(name, "8");
      }
    }
  }

  function conformFont(element, map) {
    const size = parseInt(element.getAttribute("size"), 10);
    if (element.hasAttribute("size")) {
      if (size >= 1 && size <= 7 && !map.has("font-size")) map.set("font-size", FONT_SIZES[size - 1]);
      element.removeAttribute("size");
    }
    if (element.hasAttribute("face")) {
      const family = CS.paste.officeCss.fontFamily(element.getAttribute("face"));
      if (family) element.setAttribute("face", family);
      else element.removeAttribute("face");
    }
  }

  // Width in pixels and height in pixels as the picture itself says them (PNG, GIF, JPEG).
  function naturalSize(src) {
    const data = /^data:image\/(png|gif|jpeg|jpg)[^,]*;base64,([A-Za-z0-9+/]+)/i.exec(src);
    if (!data) return null;
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (const c of data[2].slice(0, 90000)) {
      buffer = ((buffer << 6) | digits.indexOf(c)) & 0xffffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
      }
    }
    const two = (i) => (bytes[i] << 8) | bytes[i + 1];
    const type = data[1].toLowerCase();
    let size = null;
    if (type === "png" && bytes.length > 23) size = [two(16) * 65536 + two(18), two(20) * 65536 + two(22)];
    else if (type === "gif" && bytes.length > 9) size = [bytes[6] | (bytes[7] << 8), bytes[8] | (bytes[9] << 8)];
    else {
      for (let i = 2; i + 8 < bytes.length && bytes[i] === 0xff; i += 2 + two(i + 2)) {
        if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(bytes[i + 1])) {
          size = [two(i + 7), two(i + 5)];
          break;
        }
      }
    }
    return size && size[0] > 0 && size[1] > 0 ? size : null;
  }

  // The size the caller measured for an address, as [width, height].
  function measuredSize(sizes, src) {
    if (!sizes || typeof sizes !== "object") return null;
    const own = typeof sizes.get === "function" ? sizes.get(src)
      : Object.hasOwn(sizes, src) ? sizes[src] : null;
    const size = [Math.round(Number(own?.width)), Math.round(Number(own?.height))];
    return size.every((n) => n > 0 && Number.isFinite(n)) ? size : null;
  }

  function conformPicture(img, map, count, sizes) {
    if (!img.getAttribute("src")) {
      // Its address was a local one and has been taken out.
      CS.paste.pictures.blank(img);
      count.missing += 1;
    }
    const src = img.getAttribute("src");
    const given = ["width", "height"].map((name) => {
      const attribute = img.getAttribute(name) || "";
      if (/^\d+$/.test(attribute)) return Number(attribute);
      const styled = /^([\d.]+)px$/.exec(map.get(name) ?? "");
      return styled ? Math.round(Number(styled[1])) : null;
    });
    let [width, height] = given;
    if (width === null || height === null) {
      const natural = naturalSize(src) || measuredSize(sizes, src);
      if (natural) {
        if (width !== null) height = Math.round((width * natural[1]) / natural[0]);
        else if (height !== null) width = Math.round((height * natural[0]) / natural[1]);
        else [width, height] = natural;
      }
    }
    // Without a known size the picture stays as it is. This is the one case in which the result
    // may break an output rule (img-size); the warning tells the caller.
    if (width === null || height === null) count.unsized += 1;
    if (width !== null) img.setAttribute("width", String(width));
    if (height !== null) img.setAttribute("height", String(height));
    const float = (map.get("float") ?? "").toLowerCase();
    if ((float === "left" || float === "right") && !img.hasAttribute("align")) {
      img.setAttribute("align", float);
    }
    if (/^(left|right)$/i.test(img.getAttribute("align") || "")
        && !img.hasAttribute("hspace") && !img.hasAttribute("vspace")) {
      img.setAttribute("hspace", "12");
    }
  }

  function conformTable(table, styles) {
    table.setAttribute("cellspacing", "0");
    if (!table.hasAttribute("cellpadding")) table.setAttribute("cellpadding", "0");
    styles.of(table).set("border-collapse", "collapse");
    // Without border="1" a cell has no border of its own, so "none" need not be said.
    const bare = !(Number(table.getAttribute("border")) > 0) && !table.hasAttribute("rules");
    const shorten = (map) => {
      const sides = CS.paste.officeCss.borderSides(map);
      if (sides) CS.paste.officeCss.writeBorders(map, sides, bare);
    };
    shorten(styles.of(table));
    const padding = /^\d+$/.test(table.getAttribute("cellpadding"))
      ? CS.cssText.fmtPt(Number(table.getAttribute("cellpadding")) / PX_PER_PT) : null;
    const rows = [...table.querySelectorAll("tr")].filter((tr) => tr.closest("table") === table);
    const across = (cell) => Math.max(1, parseInt(cell.getAttribute("colspan"), 10) || 1);
    const columns = Math.max(1, ...rows.map((tr) => [...tr.cells].reduce((n, c) => n + across(c), 0)));
    for (const row of rows) {
      for (const cell of row.cells) {
        const map = styles.of(cell);
        shorten(map);
        // A side without padding has that of the table: said, all four fit in one declaration.
        const padded = SIDES.filter((side) => map.has(`padding-${side}`));
        if (padding && padded.length > 1 && padded.length < 4) {
          for (const side of SIDES) {
            if (!map.has(`padding-${side}`)) map.set(`padding-${side}`, padding);
          }
        }
        const attribute = pxValue(cell.getAttribute("width") || "");
        let width = map.get("width") || (attribute !== "auto" ? attribute : null);
        // No width anywhere: an equal share of the table.
        if (!width || width === "auto") width = `${Math.round((100 * across(cell)) / columns)}%`;
        map.set("width", width);
        cell.setAttribute("width", width.replace(/px$/, ""));
      }
    }
  }

  function paint(element, map) {
    const css = map.get("background-color");
    const attribute = element.getAttribute("bgcolor");
    if (css && css !== "inherit") element.setAttribute("bgcolor", css);
    else if (attribute) map.set("background-color", attribute);
  }

  // Line breaks of the clip's source and the space between blocks carry nothing.
  function tidy(body) {
    const walker = body.ownerDocument.createTreeWalker(body, 4);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    const blockOrNone = (node) => !node || (node.nodeType === 1 && BLOCKS.has(node.localName));
    for (const text of texts) {
      if (text.parentElement.closest("pre")) continue;
      if (/^[ \t\r\n]*$/.test(text.data) && BLOCKS.has(text.parentElement.localName)
          && blockOrNone(text.previousSibling) && blockOrNone(text.nextSibling)) {
        text.remove();
      } else {
        text.data = text.data.replace(/[ \t]*[\r\n][ \t\r\n]*/g, " ");
      }
    }
  }

  // Removes what only Office reads and brings the rest into the form of the output rules.
  // Returns how many borders were given up, how many pictures are missing and how many have no
  // known size. options.pictureSizes: address -> { width, height }, measured by the caller.
  function clean(body, styles, options) {
    const count = { borders: 0, unsized: 0, missing: 0 };
    const allowed = new Set(CS.sanitize.styleProperties());
    const comments = body.ownerDocument.createTreeWalker(body, 128);
    const gone = [];
    while (comments.nextNode()) gone.push(comments.currentNode);
    for (const comment of gone) comment.remove();
    for (const element of body.querySelectorAll(DROPPED)) element.remove();
    for (const element of elements(body)) {
      if (element.localName.includes(":")) unwrap(element);
    }

    for (const element of elements(body)) {
      const map = styles.of(element);
      conformAttributes(element);
      if (element.localName === "font") conformFont(element, map);
      conformStyle(element, map, allowed, count);
    }
    for (const table of body.querySelectorAll("table")) conformTable(table, styles);
    for (const element of body.querySelectorAll("table, tr, td, th")) paint(element, styles.of(element));
    for (const img of body.querySelectorAll("img")) {
      conformPicture(img, styles.of(img), count, options?.pictureSizes);
    }
    for (const list of body.querySelectorAll("ol[start]")) {
      const first = [...list.children].find((child) => child.localName === "li");
      if (first && list.getAttribute("start") !== "1") first.setAttribute("value", list.getAttribute("start"));
    }

    // Inner elements first, so that a span holding only empty spans goes too.
    for (const element of elements(body).reverse()) {
      const tag = element.localName;
      if (tag !== "span" && tag !== "a" && tag !== "font") continue;
      const styled = styles.of(element).size > 0;
      const others = [...element.attributes].filter((a) => a.name !== "style" && a.name !== "lang");
      if (tag === "a") {
        if (!element.hasAttribute("href") && !element.hasAttribute("name")) unwrap(element);
      } else if (!element.firstChild) {
        element.remove();
      } else if (!styled && !others.length) {
        unwrap(element);
      }
    }
    body.normalize();
    tidy(body);
    // The editor refuses an empty cell, and an empty paragraph has no height.
    for (const element of body.querySelectorAll("td, th, p")) {
      if (!element.firstElementChild && /^[ \t\r\n]*$/.test(element.textContent)) {
        element.appendChild(body.ownerDocument.createElement("br"));
      }
    }
    return count;
  }

  const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");

  // Plain text as HTML without any formatting. Tabs and runs of spaces stay.
  function textHtml(plain) {
    const text = String(plain ?? "").replace(/\r\n?/g, "\n").replace(/\0/g, "");
    const html = escapeText(text).replace(/\n/g, "<br>");
    return /\t| {2}|^ | $/m.test(text) ? `<span style="white-space: pre-wrap">${html}</span>` : html;
  }

  // The text of a clip that offers no plain text: cells apart by tabs, rows and blocks by lines.
  // Without recursion: a clip can be nested deeper than the call stack goes.
  function textOf(root) {
    const parts = [];
    const cells = [];
    const add = (text) => {
      if (text !== "") parts.push(text);
    };
    const endsLine = () => parts.length > 0 && parts[parts.length - 1].endsWith("\n");
    const leave = (element) => {
      const tag = element.localName;
      if (tag === "tr") add("\n");
      else if (isCell(element) && cells.length) {
        const start = cells.pop();
        while (parts.length > start) {
          const last = parts.pop().replace(/\n+$/, "");
          if (last === "") continue;
          parts.push(last);
          break;
        }
      } else if (TEXT_BLOCKS.has(tag) && !endsLine()) add("\n");
    };
    let node = root.firstChild;
    while (node) {
      let down = null;
      if (node.nodeType === 3) {
        if (node.data.trim() !== "" || !BLOCKS.has(node.parentNode.localName)) {
          add(node.data.replace(/\s*[\r\n]\s*/g, " "));
        }
      } else if (node.nodeType === 1 && !/^(style|script|title|xml)$/.test(node.localName)) {
        if (node.localName === "br") add("\n");
        if (isCell(node)) {
          if (node.previousElementSibling) add("\t");
          cells.push(parts.length);
        }
        down = node.firstChild;
        if (!down) leave(node);
      }
      if (down) {
        node = down;
        continue;
      }
      while (node !== root && !node.nextSibling) {
        node = node.parentNode;
        if (node !== root) leave(node);
      }
      node = node === root ? null : node.nextSibling;
    }
    return parts.join("");
  }

  CS.paste.clean = { isDeep, known, keepColor, removeHidden, boxes, fill, automaticColor, merge, commonSize, widen, lighten, clean, textHtml, textOf };
})((globalThis.CS = globalThis.CS || {}));
