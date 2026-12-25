/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The places where a key of the editor leaves a paragraph that is not as a style says: Enter at the
// end of a heading (the next paragraph is Normal), Enter on an empty list item (the paragraph after
// the list is Normal, the items behind it keep their numbers), a key that replaces everything after
// "select all" (the text is in a Normal paragraph), and, once the writer has changed Normal, the first
// key of a new message. Each is done in the place of the key, with one insert, so one undo step takes
// back what one key did. Every other key is the editor's own, and nothing is done for it.
// Needs engine/{island,list,style}.js and compose/{replace,commands,styles}.js.
(function (CS) {
  "use strict";
  if (typeof document === "undefined" || CS.styleKeys) return;
  CS.styleKeys = true;

  const roundOf = (node) => {
    const range = document.createRange();
    range.selectNode(node);
    return range;
  };
  const elementAt = (node) => (node.nodeType === 1 ? node : node.parentNode);
  const isBlank = (part) => !/[^ \t\r\n]/.test(part.textContent) && !part.querySelector("img,table,hr,ul,ol");
  // Nothing but line breaks and white space behind the end of the range in the block.
  function endsIn(block, range) {
    if (!block.contains(range.endContainer)) return false;
    const rest = document.createRange();
    rest.setStart(range.endContainer, range.endOffset);
    rest.setEnd(block, block.childNodes.length);
    return isBlank(rest.cloneContents());
  }
  // Replaces the node in one step; edit(copy, map) returns where the caret goes.
  function replaced(node, edit) {
    const where = CS.island.of(document, roundOf(node));
    return where.ok && CS.door.replace(where.target, (view, map) => edit(map(node), map)).ok;
  }

  // Also with the end of the heading selected: that text goes.
  function afterHeading(range, set) {
    const { startContainer, startOffset, endContainer, endOffset, collapsed } = range;
    const block = elementAt(startContainer).closest("p,h1,h2,h3,h4,h5,h6,li,td,th,div,body");
    if (!block || !/^(P|H[1-6])$/.test(block.nodeName) || CS.island.fenceOf(block) || !endsIn(block, range)) return false;
    const fresh = document.createElement("p");
    fresh.append(document.createElement("br"));
    const next = CS.style.afterEnter(block, fresh, set)?.replacement;
    if (!next) return false;
    const after = next.getAttribute(CS.style.MARKER) === "normal" ? CS.styles.normalParagraph() : next;
    return replaced(block, (copy, map) => {
      if (!collapsed) {
        const gone = document.createRange();
        gone.setStart(map(startContainer), startOffset);
        gone.setEnd(map(endContainer), endOffset);
        gone.deleteContents();
        if (isBlank(copy) && !copy.querySelector("br")) copy.append(document.createElement("br"));
      }
      copy.after(after);
      return [after, 0];
    });
  }

  // Enter on an empty item of a list that is in no list: the item goes, a paragraph comes in its
  // place, the items behind it are a list of their own that numbers on. An item of a sub-list is
  // left to list-keys.js.
  function leaveList(caret) {
    const item = elementAt(caret.startContainer).closest("li,td,th,body");
    if (!item || item.nodeName !== "LI" || CS.island.fenceOf(item)) return false;
    if (!isBlank(item)) return false;
    const list = item.parentNode;
    if (!/^(UL|OL)$/.test(list.nodeName) || /^(UL|OL|LI)$/.test(list.parentNode.nodeName)) return false;
    const where = CS.island.of(document, roundOf(list));
    if (!where.ok) return false;
    let left = false;
    const report = CS.door.replace(where.target, (view, map) => {
      CS.list.normalize(view);
      const result = CS.list.toParagraphs([map(item)]);
      if (!result.ok) return false;
      left = true;
      const p = CS.styles.normalParagraph();
      result.selection[0].replaceWith(p);
      return [p, 0];
    });
    return left && report.ok;
  }

  // What a key leaves in an empty message: an empty paragraph, two after Enter, or the character. A
  // space at the edge of a paragraph would not show.
  const written = (key) => (key === "Enter" ? [CS.styles.normalParagraph(), CS.styles.normalParagraph()]
    : [CS.styles.normalParagraph([...key].length === 1 ? key.replace(" ", "\u00a0") : "")]);

  // "Select all" and the next key would leave text without a paragraph. The selection that covers the
  // whole message is replaced by Normal paragraphs.
  function overAll(range, key) {
    const body = document.body;
    if (range.startContainer !== body || range.startOffset !== 0 || range.endContainer !== body) return false;
    for (let n = body.childNodes[range.endOffset]; n; n = n.nextSibling) if (!CS.island.isWs(n) && !CS.island.isBr(n)) return false;
    const made = written(key), last = made[made.length - 1];
    if (!last.textContent) last.textContent = ""; // the editor puts its own line break there, behind the caret
    return document.execCommand("insertHTML", false, made.map((p) => p.outerHTML).join(""));
  }

  // A new message opens with an empty paragraph of the editor. When Normal is a style of the writer's,
  // the first key makes it Normal. Only a signature may stand beside it: a reply is no new message.
  function firstKey(caret, key) {
    const { startContainer: at, startOffset } = caret, p = at === document.body ? at.childNodes[startOffset] : elementAt(at);
    if (p?.nodeName !== "P" || p.parentNode !== document.body || !isBlank(p) || !CS.styles.ownNormal()) return false;
    const others = [...document.body.childNodes].filter((n) => n !== p && !CS.island.isWs(n) && !CS.island.isBr(n));
    // the editor marks what it makes with _moz attributes
    if ([...p.attributes].some((a) => !a.name.startsWith("_moz")) || !others.every((n) => n.nodeType === 1 && n.matches(".moz-signature"))) return false;
    return replaced(p, (copy) => {
      const made = written(key), last = made[made.length - 1], text = last.firstChild;
      copy.replaceWith(...made);
      return text.nodeType === 3 ? [text, text.length] : [last, 0];
    });
  }

  // Bubbling phase: whatever else takes the key (a list of names to pick from) comes first.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const { key } = event, held = event.ctrlKey || event.altKey || event.metaKey;
    const typed = [...key].length === 1 && (!held || event.getModifierState("AltGraph"));
    const enter = key === "Enter" && !held && !event.shiftKey;
    const erase = !event.altKey && !event.metaKey && (key === "Backspace" || (key === "Delete" && !event.shiftKey));
    if (!(typed || enter || erase) || CS.commands.isPlainText() !== false) return;
    const selection = window.getSelection();
    if (selection.rangeCount !== 1) return;
    const range = selection.getRangeAt(0);
    try {
      let taken = false;
      if (!range.collapsed) taken = overAll(range, key) || (enter && afterHeading(range, CS.styles.set()));
      else if (typed) taken = firstKey(range, key);
      else if (enter) taken = firstKey(range, key) || afterHeading(range, CS.styles.set()) || leaveList(range);
      if (taken) event.preventDefault();
    } catch (e) {
      console.error(e);
    }
  });
})((globalThis.CS = globalThis.CS || {}));
