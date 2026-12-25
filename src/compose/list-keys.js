/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The keys of lists. Tab and Shift+Tab in a list item change its level through CS.list (the
// editor's own key would put a list straight into a list), and in a numbered paragraph the legal
// level. Enter on an empty item of a sub-list goes one level up (Enter on an empty item of the
// first level is style-keys.js), at the end of an item that has a sub-list it makes the new item
// before the sub-list, and an item made by Enter has no number of its own (the editor copies
// value=). Backspace at the start of an item makes it a further paragraph of the item above;
// Backspace again at its start takes it out of the list. Each is one insert, so one undo step.
// Every other key is the editor's own. Needs compose/lists.js.
(function (CS) {
  "use strict";
  if (typeof document === "undefined" || !CS.lists || CS.listKeys) return;
  CS.listKeys = true;
  const { itemOf, picked, edit, isNumbered } = CS.lists;

  const BLOCK = "p,div,h1,h2,h3,h4,h5,h6,pre,address";
  const isList = (node) => /^(UL|OL)$/.test(node?.nodeName ?? "");
  // Nothing to be seen in a node or a fragment; breaks: a line break counts as something.
  const shows = (part, breaks = true) => /[^ \t\r\n]/.test(part.textContent)
    || !!part.querySelector?.(breaks ? "br,img,table,hr" : "img,table,hr");
  // Nothing before the caret inside the element.
  function atStart(element, caret) {
    const before = document.createRange();
    before.setStart(element, 0);
    before.setEnd(caret.startContainer, caret.startOffset);
    const part = before.cloneContents();
    for (const number of part.querySelectorAll("span[data-cs-num]")) number.remove();
    return !shows(part);
  }
  // The block of the caret that is below the item (a paragraph in the item), or null.
  function innerBlock(item, node) {
    const block = (node.nodeType === 1 ? node : node.parentNode).closest(BLOCK);
    return block && block !== item && item.contains(block) ? block : null;
  }
  const topList = (item) => {
    let top = item.parentNode;
    for (let n = top; n && !/^(TD|TH|BLOCKQUOTE|BODY)$/.test(n.nodeName); n = n.parentNode) if (isList(n)) top = n;
    return top;
  };
  // Where the caret stands at the start of an element: inside its first inline elements.
  function startOf(element) {
    let node = element;
    while (node.firstChild?.nodeType === 1 && !/^(BR|IMG|TABLE|HR|UL|OL)$/.test(node.firstChild.nodeName)) node = node.firstChild;
    return node.firstChild?.nodeType === 3 ? [node.firstChild, 0] : [node, 0];
  }
  // A line break where the item has no line of its own to hold the caret, inside the styled
  // elements left there.
  function fill(element) {
    const sublist = [...element.childNodes].find(isList) ?? null, line = document.createElement("div");
    for (let n = element.firstChild; n && n !== sublist; n = n.nextSibling) line.append(n.cloneNode(true));
    if (shows(line)) return;
    let inner = element, last = sublist ? sublist.previousElementSibling : element.lastElementChild;
    for (; last && !isList(last); last = inner.lastElementChild) inner = last;
    inner.insertBefore(document.createElement("br"), inner === element ? sublist : null);
  }
  const run = (id, args) => CS.commands.run(id, args).ok;
  // Runs the command in the place of the key, also where it cannot change anything. False, so that
  // the key stays the editor's, when there is no such command.
  function take(id, args) {
    if (!CS.commands.has(id)) return false;
    run(id, args);
    return true;
  }

  // ---- Tab ------------------------------------------------------------------------

  // True: the key is taken, also where the level cannot change.
  function tab(caret, out) {
    const { items, paras } = picked([caret]);
    if (caret.collapsed ? itemOf(caret.startContainer) : items.length) return take(out ? "list.outdent" : "list.indent");
    const numbered = paras.filter((p) => !Array.isArray(p) && isNumbered(p));
    if (!numbered.length) return false;
    // in the middle of a numbered paragraph, and with a word of it selected, Tab is the editor's
    if (numbered.length === 1 && !atStart(numbered[0], caret)) return false;
    return take("legal.level", { by: out ? -1 : 1 });
  }

  // ---- Enter ----------------------------------------------------------------------

  // The item is split as the editor splits it, but the new one has no value=.
  function split(item, caret) {
    // the door moves the selection while it works: the ends are read before
    const { startContainer, startOffset, endContainer, endOffset, collapsed } = caret;
    return edit([topList(item)], (view, map) => {
      const own = map(item), rest = document.createRange();
      const from = [map(startContainer), startOffset];
      if (!collapsed) {
        const gone = document.createRange();
        gone.setStart(...from);
        gone.setEnd(map(endContainer), endOffset);
        gone.deleteContents();
      }
      rest.setStart(...from);
      rest.setEnd(own, own.childNodes.length);
      const next = own.cloneNode(false);
      next.removeAttribute("value");
      next.removeAttribute("id");
      next.append(rest.extractContents());
      own.after(next);
      fill(own);
      fill(next);
      return { point: startOf(next) };
    }).ok;
  }

  // The same with a selection that ends in one of the next items: what is left of the last one is
  // the new item, with the number and the level it has.
  function splitTo(item, last, { startContainer, startOffset, endContainer, endOffset }) {
    return edit([topList(item)], (view, map) => {
      const own = map(item), next = map(last), gone = document.createRange();
      gone.setStart(map(startContainer), startOffset);
      gone.setEnd(map(endContainer), endOffset);
      gone.deleteContents();
      fill(own);
      fill(next);
      return { point: startOf(next) };
    }).ok;
  }

  // Nothing to be seen between the end of the range and the sub-list of the item.
  function beforeSublist(item, { endContainer, endOffset }) {
    const sublist = [...item.childNodes].find(isList);
    if (!sublist) return false;
    const rest = document.createRange();
    rest.setStart(endContainer, endOffset);
    if (rest.comparePoint(item, [...item.childNodes].indexOf(sublist)) < 0) return false; // behind it
    rest.setEndBefore(sublist);
    return !shows(rest.cloneContents(), false);
  }

  function enter(caret) {
    const item = itemOf(caret.startContainer);
    if (!item) return false;
    if (caret.collapsed && !shows(item, false) && !item.querySelector("ul,ol")) {
      const list = item.parentNode;
      if (!isList(list.parentNode) && list.parentNode.nodeName !== "LI") return false;
      return take("list.outdent");
    }
    if (innerBlock(item, caret.startContainer)) return false;
    const last = itemOf(caret.endContainer), numbered = item.hasAttribute("value");
    if (last === item) return (numbered || beforeSublist(item, caret)) && split(item, caret);
    const near = last && !innerBlock(last, caret.endContainer)
      && (last.parentNode === item.parentNode || last.parentNode.parentNode === item);
    return numbered && near && splitTo(item, last, caret);
  }

  // ---- Backspace ------------------------------------------------------------------

  // The item becomes a further paragraph at the end of `into`, or before the sub-list it heads.
  function joinAbove(item) {
    return edit([topList(item)], (view, map) => {
      const own = map(item), list = own.parentNode;
      const above = own.previousElementSibling?.nodeName === "LI" ? own.previousElementSibling : null;
      const nodes = [...own.childNodes];
      const blockAt = nodes.findIndex((n) => n.nodeType === 1 && n.matches(`${BLOCK},ul,ol,table,blockquote`));
      const line = blockAt < 0 ? nodes : nodes.slice(0, blockAt), after = blockAt < 0 ? [] : nodes.slice(blockAt);
      const parts = [...after];
      let paragraph = null;
      if (line.some((n) => !CS.island.isWs(n)) || !after.length || isList(after[0])) {
        paragraph = document.createElement("p");
        const style = item.getAttribute("style") || "";
        const changes = {};
        for (const { name } of CS.cssText.parseDecls(style)) {
          if (/^(margin|padding|list-style|text-indent)/.test(name)) changes[name] = null;
        }
        const kept = CS.cssText.setProps(style, changes);
        if (kept) paragraph.setAttribute("style", kept);
        CS.para.setMargins(paragraph, { top: CS.para.marginOf(item, "top") ?? "0pt", bottom: CS.para.marginOf(item, "bottom") ?? "0pt" });
        for (const name of ["dir", "lang", "data-cs-style"]) {
          if (item.hasAttribute(name)) paragraph.setAttribute(name, item.getAttribute(name));
        }
        paragraph.append(...line);
        fill(paragraph);
        parts.unshift(paragraph);
      }
      if (above) above.append(...parts);
      else list.before(...parts);
      own.remove();
      if (![...list.children].some((n) => n.nodeName === "LI")) list.remove();
      return { point: startOf(paragraph ?? parts[0]) };
    }).ok;
  }

  // The further paragraph, and what is below it in its item, leave the list.
  function leave(item, block) {
    return edit([topList(item)], (view, map) => {
      CS.list.normalize(view);
      const own = map(item), out = own.cloneNode(false);
      let from = map(block);
      while (from.parentNode !== own) from = from.parentNode;
      out.removeAttribute("value");
      out.removeAttribute("id");
      while (from.nextSibling) out.append(from.nextSibling);
      out.prepend(from);
      own.after(out);
      const result = CS.list.toParagraphs([out]);
      return result.ok ? { point: startOf(result.selection[0]) } : result;
    }).ok;
  }

  function backspace(caret) {
    const item = itemOf(caret.startContainer);
    if (!item) return false;
    const block = innerBlock(item, caret.startContainer);
    if (block) {
      if (!atStart(block, caret)) return false;
      if (!atStart(item, { startContainer: block.parentNode, startOffset: [...block.parentNode.childNodes].indexOf(block) })) {
        return leave(item, block);
      }
    }
    if (!atStart(item, caret)) return false;
    const above = item.previousElementSibling?.nodeName === "LI" || item.parentNode.parentNode.nodeName === "LI";
    return above ? joinAbove(item) : run("list.outdent");
  }

  // Bubbling phase, after compose/style-keys.js: what another listener takes is left to it.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    const { key, shiftKey } = event;
    if (key !== "Tab" && !(!shiftKey && (key === "Enter" || key === "Backspace"))) return;
    if (CS.commands.isPlainText() !== false) return;
    const selection = window.getSelection();
    if (selection.rangeCount !== 1) return;
    const caret = selection.getRangeAt(0);
    if (CS.island.fenceOf(caret.startContainer)) return;
    try {
      let taken = false;
      if (key === "Tab") taken = tab(caret, shiftKey);
      else if (key === "Enter") taken = enter(caret);
      else if (caret.collapsed) taken = backspace(caret);
      if (taken) event.preventDefault();
    } catch (e) {
      console.error(e);
    }
  });
})((globalThis.CS = globalThis.CS || {}));
