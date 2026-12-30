/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.list: every list operation, on <ul> and <ol> of a detached copy that are changed in place.
// A valid tree has a nested list inside the <li> it belongs to, never directly in a list.
// repair() and normalize() make such a tree; the other operations refuse any other one.
// Every operation returns { ok, caret, selection, reason }: caret is the element for the caret,
// selection the elements to select afterwards; ok false gives a reason and leaves the tree
// untouched. An operation that is not refused brings the lists it touches into the form of
// normalize() first. The last argument of each may be opts; none is read yet.
// The rules are listed in docs/lists.md. Needs engine/css-text.js loaded first.
(function (CS) {
  "use strict";

  const MAX_LEVEL = 9;
  const MAX_START = 100000;
  // What one level is worth as a margin, for a list that lost the item above it. As in Word.
  const LEVEL_PT = 36;
  const BULLETS = ["disc", "circle", "square"];
  const NUMBERS = ["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"];
  // The type attribute of each style: classic Outlook reads it.
  const TYPES = {
    disc: "disc", circle: "circle", square: "square", decimal: "1", "lower-alpha": "a",
    "upper-alpha": "A", "lower-roman": "i", "upper-roman": "I",
    // No type attribute says these two: classic Outlook shows a disc, and numbers, instead.
    dash: "disc", "lower-greek": null,
  };
  // Styles that are offered beside those above and belong to no scheme.
  const MORE = { bullet: ["dash"], number: ["lower-greek"] };
  // What list-style-type says where that is not the name of the style.
  const CSS_OF = { dash: "'\u2013 '" };
  const DASH = /^(["'])[\u2013\u2014-]\s*\1$/;
  const SCHEMES = { numbers: ["decimal", "lower-alpha", "lower-roman"], bullets: BULLETS };
  const SIDES = ["top", "right", "bottom", "left"];
  // The space around a list is that of its items. Without this every program adds its own.
  const NO_SPACE = { "margin-top": "0pt", "margin-bottom": "0pt" };
  const HEADING = /^h[1-6]$/;
  const BLOCKS = new Set([
    "address", "blockquote", "center", "div", "dl", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
    "ol", "p", "pre", "table", "ul",
  ]);
  // Lists on two sides of such an element have nothing to do with each other.
  const SCOPES = "td, th, blockquote, caption, body";

  const isList = (node) => node?.localName === "ul" || node?.localName === "ol";
  const isItem = (node) => node?.localName === "li" && isList(node.parentElement);
  const itemsOf = (list) => [...list.children].filter((child) => child.localName === "li");
  const listsOf = (element) => [...element.children].filter(isList);
  const isSpace = (node) => node.nodeType === 8 || (node.nodeType === 3 && !/[^ \t\r\n]/.test(node.data));

  const fail = (reason) => ({ ok: false, caret: null, selection: null, reason });
  const done = (caret, selection = caret ? [caret] : []) => ({ ok: true, caret, selection, reason: null });

  // ---- reading -----------------------------------------------------------------

  // The list around a nested list, or null.
  function upper(list) {
    const parent = list.parentElement;
    if (isList(parent)) return parent;
    return isItem(parent) ? parent.parentElement : null;
  }

  function levelOf(list) {
    let level = 1;
    for (let node = upper(list); node; node = upper(node)) level += 1;
    return level;
  }

  function topOf(list) {
    let top = list;
    while (upper(top)) top = upper(top);
    return top;
  }

  // Every list under root, root included, in document order.
  const allLists = (root) => [...(isList(root) ? [root] : []), ...root.querySelectorAll("ul, ol")];

  const isValid = (top) => allLists(top).every((list) => !isList(list.parentElement));

  const kindOf = (list) => (list.localName === "ol" ? "number" : "bullet");

  // The style a declaration names, on its own or in the shorthand.
  function namedIn({ name, value }) {
    if (name !== "list-style-type" && name !== "list-style") return null;
    const words = CS.cssText.splitValue(value.toLowerCase());
    const types = words.filter((word) => !/^(inside|outside|url\(.*)$/.test(word));
    return types.find((word) => word !== "none") ?? types[0] ?? null;
  }

  // The last style the CSS of the list names, whether this engine knows it or not.
  function cssStyle(list) {
    const named = CS.cssText.parseDecls(list.getAttribute("style") || "").map(namedIn).filter(Boolean);
    if (!named.length) return null;
    return DASH.test(named.at(-1)) ? "dash" : named.at(-1).replace("latin", "alpha");
  }

  // The style the list says it has, in CSS or else by its type. null: none, or another one than
  // those in TYPES.
  function declaredStyle(list) {
    const css = cssStyle(list);
    if (css) return Object.hasOwn(TYPES, css) ? css : null;
    const type = list.getAttribute("type") || "";
    const name = type.length > 1 ? type.toLowerCase() : type;
    return Object.keys(TYPES).find((style) => TYPES[style] === name) ?? null;
  }

  // The style the list shows.
  function styleOf(list) {
    return declaredStyle(list)
      ?? (list.localName === "ol" ? "decimal" : BULLETS[Math.min(levelOf(list), 3) - 1]);
  }

  const numberOf = (element, name) => {
    const value = parseInt(element.getAttribute(name), 10);
    return Number.isInteger(value) ? value : null;
  };

  // The number each item of the list shows.
  function valuesOf(list) {
    let next = numberOf(list, "start") ?? 1;
    return itemsOf(list).map((item) => {
      const value = numberOf(item, "value") ?? next;
      next = value + 1;
      return value;
    });
  }

  function describe(list, level) {
    const values = valuesOf(list);
    const numbered = list.localName === "ol";
    return {
      el: list,
      kind: kindOf(list),
      style: styleOf(list),
      level,
      start: numbered ? values[0] ?? numberOf(list, "start") ?? 1 : null,
      items: itemsOf(list).map((item, i) => ({
        el: item,
        level,
        value: numbered ? values[i] : null,
        lists: listsOf(item).map((child) => describe(child, level + 1)),
      })),
    };
  }

  const fits = (kind, style) => (kind === "number" ? NUMBERS : BULLETS).includes(style) || MORE[kind]?.includes(style) === true;
  const kindOfStyle = (style) => ["bullet", "number"].find((kind) => fits(kind, style)) ?? null;

  // The tree: { lists: [{ el, kind, style, level, start, items }], valid }, every item
  // { el, level, value, lists }. valid is false when the tree leaves something out (a list
  // directly in a list) or a list has a style of the other kind.
  function read(root) {
    const lists = allLists(root);
    return {
      lists: lists.filter((list) => !upper(list)).map((list) => describe(list, 1)),
      valid: lists.every((list) => !isList(list.parentElement)
        && fits(kindOf(list), declaredStyle(list) ?? styleOf(list))),
    };
  }

  // ---- writing -----------------------------------------------------------------

  function setStyle(element, changes) {
    const before = element.getAttribute("style") || "";
    const after = CS.cssText.setProps(before, changes);
    if (after === "") element.removeAttribute("style");
    else if (after !== before) element.setAttribute("style", after);
  }

  // The margin of each side as written, from the shorthand and the longhands in their order.
  function marginsOf(element) {
    const sides = {};
    for (const { name, value } of CS.cssText.parseDecls(element.getAttribute("style") || "")) {
      if (name === "margin") {
        const t = CS.cssText.splitValue(value);
        const four = [t[0], t[1] ?? t[0], t[2] ?? t[0], t[3] ?? t[1] ?? t[0]];
        SIDES.forEach((side, i) => {
          sides[side] = four[i];
        });
      } else if (name.startsWith("margin-") && SIDES.includes(name.slice(7))) {
        sides[name.slice(7)] = value;
      }
    }
    return sides;
  }

  // A margin in pt, never below 0; null when it is no absolute length.
  function marginPt(value) {
    const points = value === undefined ? null : CS.cssText.toPt(value);
    return points === null ? null : Math.max(0, points);
  }

  // A margin already in pt and not negative stays as written.
  const written = (value) => {
    const points = marginPt(value);
    if (points === null) return null;
    return /^(\d+(\.\d+)?|\.\d+)pt$/i.test(value) ? value : CS.cssText.fmtPt(points);
  };

  // Writes the margins of an item or paragraph: top and bottom always, the sides when given.
  function writeMargins(element, sides) {
    const before = marginsOf(element);
    const wanted = {};
    for (const side of SIDES) {
      const value = written(sides[side]);
      if (value !== null) wanted[side] = value;
      else if (side === "top" || side === "bottom") wanted[side] = "0pt";
    }
    if (SIDES.every((side) => before[side] === wanted[side])) return;
    const changes = { margin: null };
    for (const side of SIDES) changes[`margin-${side}`] = null;
    setStyle(element, changes);
    setStyle(element, Object.fromEntries(Object.entries(wanted).map(([side, v]) => [`margin-${side}`, v])));
  }

  // Adds to the side margins of an item. Above and below, the larger space counts.
  function widen(item, side, points) {
    if (!item || !points) return;
    const own = marginsOf(item);
    const before = marginPt(own[side]) ?? 0;
    own[side] = CS.cssText.fmtPt(side === "left" || side === "right" ? before + points : Math.max(before, points));
    writeMargins(item, own);
  }

  function paint(list, style) {
    if (TYPES[style]) list.setAttribute("type", TYPES[style]);
    else list.removeAttribute("type");
    setStyle(list, { "list-style": null, "list-style-type": CSS_OF[style] ?? style });
    // Letters and roman numbers begin at 1.
    if (style !== "decimal" && valuesOf(list)[0] < 1) {
      writeStart(list, 1, true);
      dropCopies(list);
    }
  }

  // The type attribute and list-style-type say the same; the shorthand becomes the longhand. A
  // list that names no style, or one TYPES does not have, gets none.
  function completePair(list) {
    const style = declaredStyle(list);
    if (style) paint(list, style);
    else if (CS.cssText.getProp(list.getAttribute("style") || "", "list-style") !== null) {
      setStyle(list, { "list-style": null, "list-style-type": cssStyle(list) });
    }
  }

  // An empty list in the form every operation writes.
  function create(doc, { kind, style, start } = {}) {
    const list = doc.createElement(kind === "number" ? "ol" : "ul");
    paint(list, style ?? (kind === "number" ? "decimal" : "disc"));
    setStyle(list, NO_SPACE);
    if (kind === "number" && Number.isInteger(start) && start !== 1) list.setAttribute("start", String(start));
    return list;
  }

  // The same list as <ul> or <ol>. Returns the element now in its place.
  function retag(list, tag) {
    if (list.localName === tag) return list;
    const next = list.ownerDocument.createElement(tag);
    for (const { name, value } of list.attributes) next.setAttribute(name, value);
    next.append(...list.childNodes);
    list.replaceWith(next);
    // Numbers do not carry over from one kind of list to the other.
    next.removeAttribute("start");
    next.removeAttribute("reversed");
    for (const item of itemsOf(next)) item.removeAttribute("value");
    return next;
  }

  function restyle(list, kind, style) {
    const next = retag(list, kind === "number" ? "ol" : "ul");
    paint(next, style);
    for (const item of itemsOf(next)) {
      item.removeAttribute("type");
      setStyle(item, { "list-style": null, "list-style-type": null });
    }
    return next;
  }

  // The number the list starts at: start on the list and value on its first item. plain leaves
  // both out for 1.
  function writeStart(list, n, plain) {
    const first = itemsOf(list)[0];
    if (plain && n === 1) {
      list.removeAttribute("start");
      first?.removeAttribute("value");
      return;
    }
    list.setAttribute("start", String(n));
    first?.setAttribute("value", String(n));
  }

  const dropValues = (list) => itemsOf(list).forEach((item) => item.removeAttribute("value"));

  // Takes away each value after the first item that says nothing: the number the count gives
  // anyway, or that of an item before, which Enter copies. A list that skips to a number keeps it.
  function dropCopies(list) {
    const said = new Set();
    let next = numberOf(list, "start") ?? 1;
    itemsOf(list).forEach((item, i) => {
      const value = numberOf(item, "value");
      if (value !== null && (i === 0 || (value !== next && !said.has(value)))) next = value;
      else item.removeAttribute("value");
      if (i === 0) said.add(next);
      else if (value !== null) said.add(value);
      next += 1;
    });
  }

  // A second list with the look of the first one, for the items that move out of it.
  function twin(list) {
    const next = list.cloneNode(false);
    for (const name of ["start", "id"]) next.removeAttribute(name);
    return next;
  }

  // The list at the end of an item's content, when it has one.
  function lastList(item) {
    let node = item.lastChild;
    while (node && isSpace(node)) node = node.previousSibling;
    return isList(node) ? node : null;
  }

  // ---- kind, style, numbers ------------------------------------------------------

  // A nested list without items is not worked on: an empty one goes when its tree is brought into
  // one form.
  const isUsable = (list) => isList(list) && (!upper(list) || itemsOf(list).length > 0);

  // Brings the whole trees of these lists into one form, once it is clear that nothing is refused.
  function prepare(lists) {
    for (const top of new Set(lists.map(topOf))) normalize(top);
  }

  function setType(list, type) {
    if (!isUsable(list)) return fail("selection");
    const { kind, style } = type || {};
    if (kind !== "bullet" && kind !== "number") return fail("value");
    const wanted = style ?? (kind === "number" ? "decimal" : BULLETS[(levelOf(list) - 1) % 3]);
    if (!fits(kind, wanted)) return fail("value");
    if (!isValid(topOf(list))) return fail("invalid-tree");
    if (kind !== kindOf(list) && !list.parentNode) return fail("no-parent");
    prepare([list]);
    const next = restyle(list, kind, wanted);
    return done(itemsOf(next)[0] ?? next, [next]);
  }

  // Letters and roman numbers have no zero.
  const goodStart = (n, list) => Number.isInteger(n) && n <= MAX_START
    && n >= (styleOf(list) === "decimal" ? 0 : 1);

  function setStart(list, n) {
    if (!isUsable(list)) return fail("selection");
    if (list.localName !== "ol") return fail("not-numbered");
    if (!goodStart(n, list)) return fail("value");
    if (!isValid(topOf(list))) return fail("invalid-tree");
    prepare([list]);
    dropValues(list);
    writeStart(list, n, true);
    return done(itemsOf(list)[0] ?? list, [list]);
  }

  // The list is split at the item; the part that starts there gets the number n.
  function restart(item, n = 1) {
    if (!isItem(item)) return fail("selection");
    const list = item.parentElement;
    if (list.localName !== "ol") return fail("not-numbered");
    if (!goodStart(n, list)) return fail("value");
    if (!isValid(topOf(list))) return fail("invalid-tree");
    // Whatever stands before the item is an item of its own after prepare().
    let before = item.previousSibling;
    while (before && isSpace(before)) before = before.previousSibling;
    if (before && !list.parentNode) return fail("no-parent");
    prepare([list]);
    const items = itemsOf(list);
    const at = items.indexOf(item);
    let target = list;
    if (at > 0) {
      target = twin(list);
      target.append(...items.slice(at));
      list.after(target);
    }
    dropValues(target);
    writeStart(target, n, false);
    return done(item, [target]);
  }

  // The list before this one that has its kind and level, in the same cell or quote.
  function previousOf(list) {
    let scope = list.parentElement?.closest(SCOPES) ?? null;
    if (!scope) for (scope = list; scope.parentElement;) scope = scope.parentElement;
    const level = levelOf(list);
    let found = null;
    for (const other of allLists(scope)) {
      if (other === list) break;
      if (other.localName === list.localName && !other.contains(list) && levelOf(other) === level
          && (other.parentElement.closest(SCOPES) ?? scope) === scope && itemsOf(other).length) found = other;
    }
    return found;
  }

  function onlySpaceBetween(first, second) {
    let node = first.nextSibling;
    while (node && isSpace(node)) node = node.nextSibling;
    return node === second;
  }

  // Joins the list with the one before when nothing stands between them, else numbers on from it.
  function continuePrevious(list) {
    if (!isUsable(list)) return fail("selection");
    const previous = previousOf(list);
    if (![list, previous ?? list].every((one) => isValid(topOf(one)))) return fail("invalid-tree");
    if (!previous) return fail("no-previous");
    const joined = onlySpaceBetween(previous, list);
    if (!joined && list.localName !== "ol") return fail("not-numbered");
    prepare([previous, list]);
    const items = itemsOf(list);
    dropValues(list);
    if (joined) {
      previous.append(...items);
      list.remove();
      return done(items[0] ?? previous, items);
    }
    writeStart(list, valuesOf(previous).at(-1) + 1, true);
    return done(items[0] ?? list, [list]);
  }

  // ---- levels ----------------------------------------------------------------------

  // The levels an item and what hangs on it take.
  const height = (item) => 1 + Math.max(0, ...listsOf(item).flatMap((list) => itemsOf(list).map(height)));

  // The style the scheme gives one level below a list of this style.
  function below(style, level) {
    // (a dash has a round bullet below it)
    const scheme = Object.values(SCHEMES).find((names) => names.includes(style)) ?? (MORE.bullet.includes(style) ? BULLETS : null);
    return scheme ? scheme[(scheme.indexOf(style) + 1) % 3] : SCHEMES.numbers[(level - 1) % 3];
  }

  // The style of a new list under `parent`: that of the other lists of its level in the same
  // tree, else the next one of the scheme.
  function styleBelow(parent) {
    const level = levelOf(parent) + 1;
    const like = allLists(topOf(parent))
      .find((list) => list.localName === parent.localName && levelOf(list) === level);
    return like ? styleOf(like) : below(styleOf(parent), level);
  }

  // After a move of one level: the lists under `item` that followed the scheme below their old
  // parent follow it below the new one.
  function follow(item, from, to) {
    for (const list of listsOf(item)) {
      const old = declaredStyle(list) ?? styleOf(list);
      if (old !== below(from, 0) || from === to) continue;
      const next = below(to, 0);
      if (!fits(kindOf(list), next)) continue;
      paint(list, next);
      for (const child of itemsOf(list)) follow(child, old, next);
    }
  }

  // The items of the argument, in document order, without those inside another one of them.
  function chosen(items, nested) {
    const list = Array.isArray(items) ? items : [items];
    if (!list.length || !list.every(isItem)) return null;
    const set = new Set(list);
    const inside = (item) => {
      for (let node = item.parentElement; node; node = node.parentElement) if (set.has(node)) return true;
      return false;
    };
    return [...set].filter((item) => nested || !inside(item))
      .sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }

  // Whether an item stands before this one, whatever else stands between them.
  function hasItemBefore(item) {
    let node = item.previousElementSibling;
    while (node && node.localName !== "li") node = node.previousElementSibling;
    return node !== null;
  }

  // Each item goes into a list at the end of the item before it. typeOf(item): the { kind, style } that a
  // new list for it is to have, or nothing for that of its level.
  function indent(items, { typeOf } = {}) {
    const list = chosen(items);
    if (!list) return fail("selection");
    if (!list.every((item) => isValid(topOf(item.parentElement)))) return fail("invalid-tree");
    for (const item of list) {
      if (!hasItemBefore(item)) return fail("first-item");
      if (levelOf(item.parentElement) + height(item) > MAX_LEVEL) return fail("too-deep");
    }
    prepare(list.map((item) => item.parentElement));
    const set = new Set(list);
    const runs = [];
    for (const item of list) {
      if (set.has(item.previousElementSibling)) runs.at(-1).push(item);
      else runs.push([item]);
    }
    for (const run of runs) {
      const from = run[0].parentElement;
      const holder = run[0].previousElementSibling;
      let target = lastList(holder);
      if (!target) {
        const wanted = typeOf?.(run[0]);
        const type = wanted && fits(wanted.kind, wanted.style) ? wanted : { kind: kindOf(from), style: styleBelow(from) };
        target = create(from.ownerDocument, type);
        holder.append(target);
      }
      const oldStyle = styleOf(from);
      for (const item of run) {
        item.removeAttribute("value");
        target.append(item);
        follow(item, oldStyle, styleOf(target));
      }
      dropCopies(from);
    }
    return done(list[0], list);
  }

  // An item without content has no height.
  function keepLine(item) {
    if ([...item.childNodes].every(isSpace)) item.appendChild(item.ownerDocument.createElement("br"));
  }

  // A nested item moves behind the item that holds its list. The items after it stay at their
  // level and become its own list. What stands behind the list in the item that holds it goes with
  // the raised item, its text as a paragraph of its own, so that nothing changes its place.
  function raise(item) {
    const list = item.parentElement;
    const holder = list.parentElement;
    const outer = holder.parentElement;
    const following = itemsOf(list).slice(itemsOf(list).indexOf(item) + 1);
    const tail = [];
    for (let node = list.nextSibling; node; node = node.nextSibling) tail.push(node);
    const oldStyle = styleOf(list);
    follow(item, oldStyle, styleOf(outer));
    if (following.length) {
      let target = lastList(item);
      if (!target || target.localName !== list.localName) {
        target = twin(list);
        paint(target, oldStyle);
        item.append(target);
      }
      for (const next of following) next.removeAttribute("value");
      target.append(...following);
    }
    item.removeAttribute("value");
    item.append(...released(holder, tail, {}));
    holder.after(item);
    dropCopies(outer);
    if (!itemsOf(list).length) list.remove();
    keepLine(holder);
  }

  // The nodes in their order, each run of text and inline elements in a paragraph from open().
  function inBlocks(nodes, open) {
    const parts = [];
    let paragraph = null;
    for (const node of nodes) {
      if (BLOCKS.has(node.localName)) {
        parts.push(node);
        paragraph = null;
      } else if (paragraph || !isSpace(node)) {
        if (!paragraph) parts.push(paragraph = open());
        paragraph.appendChild(node);
      }
    }
    return parts;
  }

  // What an item says about its text.
  const textStyle = (item) => CS.cssText.parseDecls(item.getAttribute("style") || "")
    .filter((d) => !/^(margin|list-style|text-indent|padding)/.test(d.name));

  // An empty paragraph that looks like the text of the item.
  function paragraphOf(item, margins) {
    const p = item.ownerDocument.createElement("p");
    const own = textStyle(item);
    if (own.length) p.setAttribute("style", CS.cssText.serializeDecls(own));
    for (const name of ["dir", "lang"]) {
      if (item.hasAttribute(name)) p.setAttribute(name, item.getAttribute(name));
    }
    writeMargins(p, margins);
    return p;
  }

  // Nodes of an item as blocks that keep their look without it. The margins are for the
  // paragraphs made here.
  function released(item, nodes, margins) {
    const own = textStyle(item).filter((d) => /^(font|color|line-height|mso-line-height-alt|text-align)/.test(d.name));
    for (const block of nodes) {
      if (!BLOCKS.has(block.localName) || isList(block)) continue;
      const missing = own.filter((d) => CS.cssText.getProp(block.getAttribute("style") || "", d.name) === null);
      setStyle(block, Object.fromEntries(missing.map((d) => [d.name, d.value])));
    }
    return inBlocks(nodes, () => paragraphOf(item, margins));
  }

  // The content of an item as blocks with its nested lists between them, in their order.
  function blocksOf(item) {
    const { top, bottom } = marginsOf(item);
    const parts = released(item, [...item.childNodes], { top, bottom });
    if (parts.every(isList)) {
      const empty = paragraphOf(item, { top, bottom });
      empty.appendChild(item.ownerDocument.createElement("br"));
      parts.unshift(empty);
    }
    return parts;
  }

  // Items that no longer have an item above them keep the place of their level, as a margin.
  function keepPlace(items, level) {
    for (const item of items) {
      const dir = item.closest("[dir]")?.getAttribute("dir").toLowerCase();
      widen(item, dir === "rtl" ? "right" : "left", (level - 1) * LEVEL_PT);
    }
  }

  // The items after this one as a list of their own. The first one gets the number n, or its own.
  function rest(item, n, level) {
    const list = item.parentElement;
    const items = itemsOf(list);
    const following = items.slice(items.indexOf(item) + 1);
    if (!following.length) return [];
    const next = twin(list);
    if (level > 1) paint(next, styleOf(list));
    keepPlace(following, level);
    next.append(...following);
    if (list.localName === "ol") {
      writeStart(next, numberOf(following[0], "value") ?? n, true);
      dropCopies(next);
    }
    return [next];
  }

  // An item becomes a paragraph of the first level, between the two parts of its tree. What comes
  // after it keeps its level, its number and its order.
  function leave(item) {
    const list = item.parentElement;
    const top = topOf(list);
    const level = levelOf(list);
    const parts = blocksOf(item);
    for (const part of parts.filter(isList)) keepPlace(itemsOf(part), level);
    const behind = [];
    let node = item;
    for (let at = level; at > 0; at -= 1) {
      const inside = node.parentElement;
      const number = valuesOf(inside)[itemsOf(inside).indexOf(node)];
      behind.push(...rest(node, node === item ? number : number + 1, at));
      if (at === 1) break;
      const holder = inside.parentElement;
      const tail = [];
      for (let next = inside.nextSibling; next; next = next.nextSibling) tail.push(next);
      behind.push(...released(holder, tail, {}));
      node = holder;
    }
    top.after(...parts, ...behind);
    const holder = upper(list) ? list.parentElement : null;
    item.remove();
    if (!itemsOf(list).length) list.remove();
    if (holder) keepLine(holder);
    return parts.filter((part) => !isList(part));
  }

  // Whether every list that would have to be split has a place around it.
  const placed = (list) => list.every((item) => upper(item.parentElement) || item.parentElement.parentNode);

  // One level up; an item of the first level becomes a paragraph.
  function outdent(items) {
    const list = chosen(items);
    if (!list) return fail("selection");
    if (!list.every((item) => isValid(topOf(item.parentElement)))) return fail("invalid-tree");
    if (!placed(list)) return fail("no-parent");
    prepare(list.map((item) => item.parentElement));
    const result = [];
    for (const item of list) {
      if (upper(item.parentElement)) {
        raise(item);
        result.push(item);
      } else {
        result.push(...leave(item));
      }
    }
    return done(result[0], result);
  }

  function toParagraphs(items) {
    const list = chosen(items, true);
    if (!list) return fail("selection");
    if (!list.every((item) => isValid(topOf(item.parentElement)))) return fail("invalid-tree");
    if (!list.every((item) => topOf(item.parentElement).parentNode)) return fail("no-parent");
    prepare(list.map((item) => item.parentElement));
    const result = list.flatMap(leave);
    return done(result[0], result);
  }

  const isParagraph = (block) => (block?.localName === "p" || block?.localName === "div"
    || HEADING.test(block?.localName ?? "")) && block.parentNode !== null && !block.closest("li")
    && ![...block.children].some((child) => BLOCKS.has(child.localName));

  // Paragraphs that follow each other become the items of one list.
  function fromParagraphs(blocks, type) {
    const list = Array.isArray(blocks) ? [...new Set(blocks)] : [blocks];
    if (!list.length || !list.every(isParagraph)) return fail("not-a-paragraph");
    const { kind, style } = type || {};
    if ((kind !== "bullet" && kind !== "number") || (style !== undefined && !fits(kind, style))) {
      return fail("value");
    }
    list.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
    const items = [];
    let target = null;
    for (const block of list) {
      const doc = block.ownerDocument;
      if (!target || !onlySpaceBetween(target, block)) {
        target = create(doc, { kind, style });
        block.before(target);
      }
      const item = doc.createElement("li");
      const heading = HEADING.test(block.localName);
      if (!heading) {
        const margins = marginsOf(block);
        const decls = CS.cssText.parseDecls(block.getAttribute("style") || "")
          .filter((d) => !/^(margin|text-indent|padding)/.test(d.name));
        if (decls.length) item.setAttribute("style", CS.cssText.serializeDecls(decls));
        const align = block.getAttribute("align");
        if (align && CS.cssText.getProp(item.getAttribute("style") || "", "text-align") === null) {
          setStyle(item, { "text-align": align.toLowerCase() });
        }
        for (const name of ["dir", "lang"]) {
          if (block.hasAttribute(name)) item.setAttribute(name, block.getAttribute(name));
        }
        writeMargins(item, { top: margins.top, bottom: margins.bottom });
        item.append(...block.childNodes);
        block.remove();
      } else {
        writeMargins(item, {});
        item.appendChild(block);
      }
      if (!item.firstChild) item.appendChild(doc.createElement("br"));
      target.appendChild(item);
      items.push(item);
    }
    return done(items[0], items);
  }

  // Every level of the tree takes the style of the scheme, numbers or bullets.
  function scheme(list, name) {
    if (!isUsable(list)) return fail("selection");
    if (!Object.hasOwn(SCHEMES, name)) return fail("value");
    const top = topOf(list);
    if (!isValid(top)) return fail("invalid-tree");
    const kind = name === "numbers" ? "number" : "bullet";
    if (!top.parentNode && top.localName !== (kind === "number" ? "ol" : "ul")) return fail("no-parent");
    prepare([top]);
    const apply = (one, level) => {
      const next = restyle(one, kind, SCHEMES[name][(level - 1) % 3]);
      for (const item of itemsOf(next)) for (const child of listsOf(item)) apply(child, level + 1);
      return next;
    };
    const next = apply(top, 1);
    return done(itemsOf(next)[0] ?? next, [next]);
  }

  // ---- one form ----------------------------------------------------------------------

  // Moves a list to the end of an item, into the list already there when it has the same look.
  function sink(list, holder) {
    const target = lastList(holder);
    if (target && target.localName === list.localName && styleOf(target) === styleOf(list)) {
      target.append(...list.childNodes);
      list.remove();
    } else {
      holder.appendChild(list);
    }
  }

  // What stands directly in the list and is no item joins the item before it, so that no number
  // changes: text as a paragraph of its own, a lone <br> as it is. Before the first item it joins
  // that one, and only a list without items gets one. A list moves into the item before it; before
  // the first item there is none: its items move up a level.
  function repairList(list) {
    const plain = () => {
      const p = list.ownerDocument.createElement("p");
      setStyle(p, NO_SPACE);
      return p;
    };
    const shows = (node) => !isSpace(node) && node.localName !== "br";
    let holder = null;
    let front = [];
    let node = list.firstChild;
    while (node) {
      let next = node.nextSibling;
      if (node.localName === "li") {
        holder = node;
        holder.prepend(...front);
        front = [];
      } else if (isList(node)) {
        if (holder) sink(node, holder);
        else {
          next = node.firstChild ?? next;
          node.replaceWith(...node.childNodes);
        }
      } else if (!isSpace(node)) {
        const run = [node];
        while (next && next.localName !== "li" && !isList(next)) {
          run.push(next);
          next = next.nextSibling;
        }
        const parts = run.some(shows) ? inBlocks(run, plain) : run;
        if (holder) holder.append(...parts);
        else {
          for (const part of parts) part.remove();
          front.push(...parts);
        }
      }
      node = next;
    }
    if (front.length) {
      // no item at all: one is made of what there is, as it was
      const item = list.ownerDocument.createElement("li");
      for (const part of front) item.append(...(part.localName === "p" ? part.childNodes : [part]));
      list.appendChild(item);
    }
  }

  // Every list has items only, and every nested list is in one of them.
  function repair(root) {
    for (const list of allLists(root)) repairList(list);
    for (const list of allLists(root).reverse()) {
      if (list !== root && [...list.childNodes].every(isSpace)) list.remove();
    }
    return done(null);
  }

  // The margins and indents of a list belong to its items: other programs keep them there only.
  function listSpacing(list) {
    const margins = marginsOf(list);
    const decls = CS.cssText.parseDecls(list.getAttribute("style") || "")
      .filter((d) => /^(margin|padding|text-indent)/.test(d.name));
    if (decls.length === 2 && decls.every((d) => NO_SPACE[d.name] === d.value)) return;
    const items = itemsOf(list);
    widen(items[0], "top", marginPt(margins.top));
    widen(items.at(-1), "bottom", marginPt(margins.bottom));
    for (const item of items) {
      widen(item, "left", marginPt(margins.left));
      widen(item, "right", marginPt(margins.right));
    }
    setStyle(list, Object.fromEntries(decls.map((d) => [d.name, null])));
    setStyle(list, NO_SPACE);
  }

  function normalize(root) {
    repair(root);
    for (const list of allLists(root)) {
      completePair(list);
      listSpacing(list);
      const items = itemsOf(list);
      const numbered = list.localName === "ol";
      list.removeAttribute("reversed");
      if (numbered) dropCopies(list);
      else {
        list.removeAttribute("start");
        dropValues(list);
      }
      items.forEach((item) => {
        writeMargins(item, marginsOf(item));
        const styles = CS.cssText.parseDecls(item.getAttribute("style") || "");
        const gone = styles.filter((d) => d.name.startsWith("padding")
          || (d.name === "text-indent" && (CS.cssText.toPt(d.value) ?? 0) < 0));
        if (gone.length) setStyle(item, Object.fromEntries(gone.map((d) => [d.name, null])));
      });
      if (!numbered || !items.length) continue;
      // A list that says its number on the first item says it itself too, also for 1.
      const first = numberOf(items[0], "value");
      const n = first ?? numberOf(list, "start");
      if (first !== null || (n !== null && n !== 1)) writeStart(list, n, false);
    }
    return done(null);
  }

  CS.list = {
    read, create, setType, setStart, restart, continuePrevious, indent, outdent, scheme,
    repair, normalize, toParagraphs, fromParagraphs, kindOfStyle,
    more: (kind) => [...(MORE[kind] ?? [])],
    styles: (kind) => [...(kind === "number" ? NUMBERS : BULLETS)],
    schemes: () => Object.keys(SCHEMES),
  };
})((globalThis.CS = globalThis.CS || {}));
