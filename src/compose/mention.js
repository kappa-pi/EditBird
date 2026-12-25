/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compose script: "@name" in the writer's own text. A list of address book matches at the caret,
// the chosen one written as a mail link (as text in a plain-text message), Backspace behind a
// mention, and the recipient that comes and goes with it. See docs/mentions.md.
//
// The list is not in the document at all: a style sheet of the add-on draws it as generated content
// of the root element. The editor writes any element added to the document, outside the body too,
// into what it saves; a style sheet that the document only adopts it does not.
// Needs engine/{css-text,output-rules,island,mention}.js and compose/commands.js.
(function (CS) {
  "use strict";
  if (typeof browser === "undefined" || !browser.runtime?.sendMessage || CS.mentionsStarted) return;
  CS.mentionsStarted = true;

  // The option of storage.local "mention"; nothing is done before it has been read. With it off "@" and
  // Backspace are the editor's, and no recipient changes.
  let enabled = false;
  const setEnabled = (value) => {
    enabled = value?.enabled !== false;
    if (enabled) return;
    close();
    dismissed = typedAt = null;
    records.clear();
  };

  const PAUSE = 80; // the address books are asked when the typing stops for this long
  const LINE_MOST = 200; // characters before the caret that are looked at
  const BLOCK = /^(ADDRESS|ARTICLE|BLOCKQUOTE|BODY|CAPTION|CENTER|DD|DIV|DL|DT|FIGURE|H[1-6]|HR|LI|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
  // In a plain-text message the quote is a span of the editor.
  const FENCED = `${CS.out.fenced}, [_moz_quote]`;
  const fenced = (node) => !!(node.nodeType === 1 ? node : node.parentNode)?.closest(FENCED);

  const isMention = (element) => element?.nodeType === 1 && element.localName === "a"
    && /^mailto:/i.test(element.getAttribute("href") || "") && element.textContent.startsWith("@");
  const addressOf = (link) => {
    const raw = link.getAttribute("href").slice("mailto:".length).split("?")[0];
    try {
      return decodeURIComponent(raw).toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  };

  // ---- the text before the caret ----
  // The text node or element without children that ends where `node` begins, in the same line;
  // null at the start of the line.
  function leafBefore(node) {
    let n = node;
    while (!n.previousSibling) {
      n = n.parentNode;
      if (!n || BLOCK.test(n.nodeName)) return null;
    }
    n = n.previousSibling;
    for (;;) {
      if (n.nodeName === "BR" || BLOCK.test(n.nodeName)) return null;
      if (n.nodeType === 8) return leafBefore(n);
      if (!n.lastChild) return n;
      n = n.lastChild;
    }
  }

  // The "@name" being typed at the caret: {query, node, offset} (the place of the "@") or null.
  function typedName() {
    const selection = window.getSelection();
    if (!selection.isCollapsed) return null;
    let node = selection.anchorNode, offset = selection.anchorOffset;
    if (node && node.nodeType !== 3) {
      node = node.childNodes[offset - 1];
      if (node?.nodeType !== 3) return null;
      offset = node.length;
    }
    if (!node || !node.parentNode || fenced(node) || node.parentNode.closest("a")) return null;
    const parts = [{ node, text: node.data.slice(0, offset) }];
    let length = offset;
    for (let n = leafBefore(node); n && length < LINE_MOST; n = leafBefore(n)) {
      const text = n.nodeType === 3 ? n.data : " ";
      parts.unshift({ node: n, text });
      length += text.length;
    }
    const line = parts.map((part) => part.text).join("");
    const found = CS.mention.match(line, line.length);
    if (!found || !found.query.trim()) return null;
    let start = found.start;
    for (const part of parts) {
      if (start < part.text.length) return { query: found.query, node: part.node, offset: start };
      start -= part.text.length;
    }
    return null;
  }

  // ---- the list ----
  // {contacts, lines, index, first, count, query, node, offset, left, top, width, height} while it is
  // open; `count` rows from `first` on are drawn
  let list = null;
  // waiting: a search is on its way; takeWhenThere: the key pressed before its answer was there
  let timer = 0, asked = 0, waiting = false, takeWhenThere = "", dismissed = null, typedAt = null;
  let sheet = null;

  const same = (a, b) => !!a && !!b && a.node === b.node && a.offset === b.offset;

  const ROW = 22, WIDEST = 420; // px
  const LOOK = "all: initial !important; display: block !important; position: fixed !important; "
    + "z-index: 2147483647 !important; box-sizing: border-box !important; overflow: hidden !important; "
    + "white-space: pre !important; text-overflow: ellipsis !important; padding: 0 10px !important; "
    + "color-scheme: light dark !important; color: CanvasText !important; border: 1px solid GrayText !important; "
    + "box-shadow: 0 3px 10px rgba(0, 0, 0, 0.3) !important; font: menu !important; font-size: 13px !important; "
    + `line-height: ${ROW}px !important; cursor: default !important; user-select: none !important;`;

  // Any text as a CSS string: everything but letters of the latin alphabet and digits as its number,
  // so that no name of a contact can end the string.
  const cssText = (value) => String(value).replace(/[^A-Za-z0-9 ]/gu, (c) => `\\${c.codePointAt(0).toString(16)} `);
  const shown = (value) => String(value ?? "").slice(0, 400).replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();

  // Two people can have the same name, so the address is always there: what does not fit is cut off
  // the name first, then out of the middle of the address.
  const GAP = "\u2003", CUT = "\u2026", SIDES = 22, NAME_LEAST = 80; // px
  let ruler = null;
  const widthOf = (text) => ruler.measureText(text).width;
  function cutTo(text, room, middle) {
    if (widthOf(text) <= room) return text;
    const signs = [...text];
    const kept = (n) => (middle
      ? `${signs.slice(0, Math.ceil(n / 2)).join("")}${CUT}${signs.slice(signs.length - Math.floor(n / 2)).join("")}`
      : `${signs.slice(0, n).join("").trimEnd()}${CUT}`);
    let least = 1, most = signs.length - 1;
    while (least < most) {
      const n = Math.ceil((least + most) / 2);
      if (widthOf(kept(n)) <= room) least = n;
      else most = n - 1;
    }
    return kept(least);
  }
  function lineOf(contact) {
    const name = shown(contact.name), email = shown(contact.email);
    const room = list.width - SIDES;
    if (!name) return cutTo(email, room, true);
    const gap = widthOf(GAP);
    const address = cutTo(email, room - gap - Math.min(NAME_LEAST, widthOf(name)), true);
    return `${cutTo(name, room - gap - widthOf(address), false)}${GAP}${address}`;
  }
  const drawing = () => window.getComputedStyle(document.documentElement, "::after");

  function draw() {
    const from = (list.index - list.first) * ROW, to = from + ROW;
    const mark = "color-mix(in srgb, Highlight 35%, Canvas)";
    sheet.replaceSync(`html::after { ${LOOK} left: ${list.left}px !important; top: ${list.top}px !important; `
      + `width: ${list.width}px !important; height: ${list.height}px !important; `
      + `background: linear-gradient(transparent ${from}px, ${mark} ${from}px, ${mark} ${to}px, transparent ${to}px) `
      + `padding-box, Canvas !important; content: "${list.lines.slice(list.first, list.first + list.count).map(cssText).join("\\a ")}" !important; }`);
  }

  // Whether the list is what the window shows: a style of the message can be stronger than the
  // add-on's. A list nobody sees takes no key and no press.
  function isDrawn() {
    const now = drawing();
    return now.content === sheet.cssRules[0].style.getPropertyValue("content") && now.display === "block"
      && now.visibility === "visible" && now.opacity === "1";
  }

  function close() {
    clearTimeout(timer);
    asked += 1;
    waiting = false;
    takeWhenThere = "";
    if (list) document.adoptedStyleSheets = Array.from(document.adoptedStyleSheets).filter((other) => other !== sheet);
    list = null;
  }

  function select(index) {
    list.index = (index + list.contacts.length) % list.contacts.length;
    list.first = Math.min(Math.max(list.first, list.index - list.count + 1), list.index);
    draw();
  }

  // Under the "@", or above it where there is no room below; with room for a part of the rows only, on
  // the larger side. Closed where not one row can be seen, or the "@" is scrolled away.
  function place() {
    const range = document.createRange();
    range.setStart(list.node, list.offset);
    range.setEnd(list.node, Math.min(list.offset + 1, list.node.length));
    const at = range.getBoundingClientRect();
    const viewWidth = document.documentElement.clientWidth || window.innerWidth;
    const wanted = list.contacts.length * ROW + 2;
    const below = window.innerHeight - at.bottom - 3, above = at.top - 3;
    const isAbove = wanted > below && above > below;
    list.count = Math.min(list.contacts.length, Math.floor(((isAbove ? above : below) - 2) / ROW));
    if (list.count < 1 || at.bottom < 0 || at.top > window.innerHeight) {
      close();
      return;
    }
    list.width = Math.min(WIDEST, viewWidth - 8);
    list.height = list.count * ROW + 2;
    list.top = Math.max(0, Math.round(isAbove ? at.top - list.height - 2 : at.bottom + 2));
    list.left = Math.max(0, Math.round(Math.min(at.left, viewWidth - list.width - 4)));
    if (!ruler) {
      // the font is known once something is drawn
      draw();
      const { fontWeight, fontSize, fontFamily } = drawing();
      ruler = document.createElement("canvas").getContext("2d");
      ruler.font = `${fontWeight} ${fontSize} ${fontFamily}`;
    }
    list.lines = list.contacts.map(lineOf);
    select(list.index);
  }

  function show(contacts, found) {
    close();
    sheet ??= new CSSStyleSheet();
    list = { contacts, lines: contacts.map(() => ""), index: 0, first: 0, count: 1, query: found.query, node: found.node, offset: found.offset };
    document.adoptedStyleSheets = [...Array.from(document.adoptedStyleSheets), sheet];
    place();
  }

  // The row of the list at a point of the window, or null.
  function rowAt(x, y) {
    if (!list || x < list.left || x >= list.left + list.width || y < list.top || y >= list.top + list.height) return null;
    return list.first + Math.min(list.count - 1, Math.max(0, Math.floor((y - list.top - 1) / ROW)));
  }

  async function ask(found) {
    const number = ++asked;
    const contacts = await browser.runtime.sendMessage({ cs: "mention-search", query: found.query });
    if (number !== asked) return;
    const key = takeWhenThere;
    const now = typedName();
    const isThere = same(now, found) && now.query === found.query;
    if (!isThere || !contacts?.length) {
      close();
      // the key was kept for a name that is not there: it is an ordinary Enter
      if (isThere && key === "Enter") document.execCommand("insertParagraph");
      return;
    }
    show(contacts, now);
    if (key) take(0);
  }

  // After a change of the text: `typing` opens a list, any other change only keeps an open one.
  function look(typing) {
    if (CS.commands.isPlainText() === null) return;
    const found = typedName();
    if (dismissed && !same(found, dismissed)) dismissed = null;
    if (typing) typedAt = found;
    // deleting letters brings the list back only for the name that was just typed
    if (!found || dismissed || (!typing && !list && !same(found, typedAt))) {
      close();
      return;
    }
    if (list && !same(found, list)) close();
    clearTimeout(timer);
    asked += 1;
    waiting = true;
    timer = setTimeout(() => ask(found).catch((e) => console.error(e)), PAUSE);
  }

  // ---- the recipients ----
  // address -> {field, entry, in, text}: the recipients that mentions of this window put in; `in` is
  // false while the last mention is gone. `text`: what a mention in a plain-text message reads.
  const records = new Map();
  const firstNames = new Map(); // address -> first name of the contact
  let queue = Promise.resolve();
  const later = (step) => {
    queue = queue.then(step).catch((e) => console.error(e));
  };

  // The addresses mentioned in the writer's own text.
  function mentioned() {
    if (!CS.commands.isPlainText()) return CS.mention.mentionsIn(document.body);
    let own = "";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!fenced(n)) own += n.data;
    own = own.replace(/\u00a0/g, " ");
    return [...records].filter(([, record]) => own.includes(record.text)).map(([address]) => address);
  }

  function addRecipient(address, record) {
    later(async () => {
      const added = await browser.runtime.sendMessage({ cs: "mention-add", contact: record.contact });
      if (added) Object.assign(record, added);
      // the person is a recipient already, or none is to be added: nothing to take out later
      else if (records.get(address) === record) records.delete(address);
    });
  }

  function syncRecipients() {
    if (!records.size) return;
    const now = new Set(mentioned());
    const gone = [];
    for (const [address, record] of records) {
      if (record.in && !now.has(address)) {
        record.in = false;
        gone.push([address, record]);
      } else if (!record.in && now.has(address)) {
        record.in = true;
        addRecipient(address, record);
      }
    }
    if (!gone.length) return;
    later(async () => {
      const added = gone.filter(([, record]) => record.entry).map(([, { field, entry }]) => ({ field, entry }));
      const removed = await browser.runtime.sendMessage({
        cs: "mention-remove", was: gone.map(([address]) => address), mentions: [...now], added,
      });
      // an entry the writer removed or changed is his: the mention has nothing to do with it any more
      for (const [address, record] of gone) {
        if (!removed?.includes(record.entry) && records.get(address) === record) records.delete(address);
      }
    });
  }

  // ---- taking a name ----
  // After an insert, a delete, undo or redo of its own the editor writes the next letters into the
  // link; a caret set from here, behind the link, ends that.
  function leaveLink() {
    const selection = window.getSelection();
    const node = selection.anchorNode;
    const link = (node?.nodeType === 1 ? node : node?.parentNode)?.closest("a[href]");
    if (!link || mentionBeforeCaret() !== link) return;
    selection.collapse(link.parentNode, Array.prototype.indexOf.call(link.parentNode.childNodes, link) + 1);
  }

  // The editor cuts the elements round the caret apart to put a link in, and the link loses their
  // font and colour; so it goes in with copies of them round it.
  function inStyleOf(node, html) {
    const isInline = (element) => !BLOCK.test(element.nodeName) && window.getComputedStyle(element).display === "inline";
    for (let element = node.parentElement; element && isInline(element); element = element.parentElement) {
      const copy = element.cloneNode(false);
      copy.removeAttribute("id");
      const end = `</${copy.localName}>`;
      html = copy.outerHTML.slice(0, -end.length) + html + end;
    }
    return html;
  }

  const textOf = (html) => new DOMParser().parseFromString(html, "text/html").body.textContent;

  function take(index) {
    if (!list) return;
    const contact = list.contacts[index], found = typedName();
    const at = { node: list.node, offset: list.offset };
    close();
    if (!same(found, at)) return;
    const html = CS.mention.html(contact);
    if (!html) return;
    const selection = window.getSelection();
    const caret = [selection.anchorNode, selection.anchorOffset];
    selection.setBaseAndExtent(found.node, found.offset, ...caret);
    const plain = CS.commands.isPlainText();
    const text = textOf(html);
    if (!document.execCommand(plain ? "insertText" : "insertHTML", false, plain ? text : inStyleOf(found.node, html))) {
      selection.collapse(...caret);
      return;
    }
    if (!plain) leaveLink();
    const address = contact.email.trim().toLowerCase();
    if (contact.firstName) firstNames.set(address, contact.firstName);
    const before = records.get(address);
    if (before?.in) return;
    const record = { in: true, text, contact: { name: contact.name, email: contact.email.trim() } };
    records.set(address, record);
    addRecipient(address, record);
  }

  // ---- Backspace behind a mention ----
  // The mention that ends at the caret, or null.
  function mentionBeforeCaret() {
    const selection = window.getSelection();
    if (!selection.isCollapsed) return null;
    let node = selection.anchorNode;
    const offset = selection.anchorOffset;
    if (!node) return null;
    let leaf;
    if (node.nodeType === 3) {
      if (offset > 0 && offset < node.length) return null;
      leaf = offset > 0 ? node : leafBefore(node);
    } else if (offset > 0) {
      leaf = node.childNodes[offset - 1];
      while (leaf.lastChild) leaf = leaf.lastChild;
    } else {
      leaf = leafBefore(node);
    }
    while (leaf && leaf.nodeType === 3 && !leaf.length) leaf = leafBefore(leaf);
    const link = leaf && (leaf.nodeType === 1 ? leaf : leaf.parentNode).closest("a[href]");
    if (!isMention(link) || fenced(link)) return null;
    // at the end of the link, not inside it
    let last = link;
    while (last.lastChild) last = last.lastChild;
    while (last !== link && last.nodeType === 3 && !last.length) last = leafBefore(last);
    return last === leaf ? link : null;
  }

  // Selects the text of the link from its character `from` on.
  function selectTail(link, from) {
    const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
    let left = from, start = null, end = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!start && left < n.length) start = [n, left];
      left -= n.length;
      if (n.length) end = [n, n.length];
    }
    if (start && end) window.getSelection().setBaseAndExtent(...start, ...end);
    return !!(start && end);
  }

  // The name is cut to the first name; a mention that has no more to cut goes as a whole.
  function cut(link) {
    const short = CS.mention.shorten(link, { firstName: firstNames.get(addressOf(link)) });
    if (short) {
      const next = textOf(short);
      if (link.textContent.replace(/\u00a0/g, " ").startsWith(next)) {
        if (selectTail(link, next.length)) document.execCommand("delete");
      } else if (selectTail(link, 1)) {
        document.execCommand("insertText", false, next.slice(1));
      }
      leaveLink();
      return;
    }
    const range = document.createRange();
    range.selectNode(link);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("delete");
  }

  // ---- events ----
  const KEYS = {
    ArrowDown: () => select(list.index + 1),
    ArrowUp: () => select(list.index - 1),
    Escape: () => {
      dismissed = { node: list.node, offset: list.offset };
      close();
    },
    Enter: takeSelected,
    Tab: takeSelected,
  };
  function takeSelected(key) {
    const found = typedName();
    // the list still shows the matches of fewer letters: the first of the new ones is taken
    if (found && found.query !== list.query) takeWhenThere = key;
    else take(list.index);
  }

  window.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (list && !event.shiftKey && Object.hasOwn(KEYS, event.key) && !isDrawn()) close();
    if (list && !event.shiftKey && Object.hasOwn(KEYS, event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      KEYS[event.key](event.key);
      return;
    }
    if (enabled && event.key === "Backspace" && !event.defaultPrevented && !list && CS.commands.isPlainText() === false) {
      const link = mentionBeforeCaret();
      if (!link) return;
      event.preventDefault();
      cut(link);
    }
  }, true);

  const TYPED = new Set(["insertText", "insertCompositionText"]);
  const DELETED = new Set(["deleteContentBackward", "deleteContentForward", "deleteWordBackward"]);
  document.addEventListener("input", (event) => {
    if (!enabled) return;
    syncRecipients();
    if (TYPED.has(event.inputType)) {
      look(true);
      return;
    }
    if (/^(delete|history)/.test(event.inputType) && !CS.commands.isPlainText()) leaveLink();
    if (DELETED.has(event.inputType)) look(false);
    else close();
  }, true);
  document.addEventListener("selectionchange", () => {
    if (!list) return;
    const found = typedName();
    // the caret has moved within the name: the rows are not those of the letters before it
    if (!same(found, list) || (!waiting && found.query !== list.query)) close();
  });
  // A press on the list reaches the root element, which its drawing belongs to; the caret stays.
  const overList = (event) => (list && event.target === document.documentElement && isDrawn()
    ? rowAt(event.clientX, event.clientY) : null);
  window.addEventListener("mousemove", (event) => {
    const row = overList(event);
    if (row !== null && row !== list.index) select(row);
  }, true);
  for (const type of ["mousedown", "mouseup", "click"]) {
    window.addEventListener(type, (event) => {
      const row = overList(event);
      if (row === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === "click" && event.button === 0) take(row);
    }, true);
  }
  window.addEventListener("blur", (event) => {
    if (event.target === window || event.target === document) close();
  }, true);
  const move = () => {
    if (list) place();
  };
  window.addEventListener("scroll", move, true);
  window.addEventListener("resize", move);

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.mention) setEnabled(changes.mention.newValue);
  });
  browser.storage.local.get("mention").then(({ mention }) => setEnabled(mention)).catch((e) => console.error(e));
})((globalThis.CS = globalThis.CS || {}));
