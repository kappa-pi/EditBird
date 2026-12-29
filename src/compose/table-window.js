/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose side of the table window: answers {cs: "tableWin.read" | "tableWin.other" |
// "tableWin.apply" | "tableWin.insert"} as docs/table-window.md says, and {cs: "tableWin.at"}: is the clicked place or
// the caret in a table of the writer's own. A table changes only through CS.door, so one apply is
// one undo step. Needs engine/{css-text,sanitize,island,table-model}.js and
// compose/{selection,replace,commands}.js.
(function (CS) {
  "use strict";
  if (CS.tableWin) return;

  // What the window can open (docs/table-window.md), and how deep the message may get.
  const MOST = Object.freeze({ chars: 3000000, rows: 1000, cols: 63, slots: 5000, depth: 200 });
  const ADDRESS = /(?:^|:)(?:href|src)$|^(?:srcset|background|poster|cite|longdesc|usemap)$/i;
  const BLOCKS = "p,div,h1,h2,h3,h4,h5,h6,ul,ol,dl,table,blockquote,pre,hr,address";

  const refuse = (error, detail) => ({ ok: false, error, ...(detail ? { detail } : {}) });
  const elementOf = (node) => (node && node.nodeType !== 1 ? node.parentElement : node);
  const tables = () => [...document.body.querySelectorAll("table")];

  // ---- the command of the list: opens the window ----
  CS.commands.register("table.window", {
    whole: true,
    run({ fresh } = {}) {
      CS.commands.send({ cs: "tableWin.open", fresh: fresh === true }).catch((e) => console.error(e));
      return CS.commands.tools.done(0);
    },
  });

  // ---- the place that was clicked, while it is the last thing the writer did in the message ----
  let pointed = null;
  if (typeof document !== "undefined") {
    document.addEventListener("contextmenu", (event) => {
      pointed = event.target?.nodeType === 1 ? new WeakRef(event.target) : null;
    }, true);
    document.addEventListener("mousedown", (event) => { if (event.button !== 2) pointed = null; }, true);
    document.addEventListener("keydown", () => { pointed = null; }, true);
    // A table on the right stands in a block of its own for Word (CS.table.seat). When the table is selected
    // and deleted, or typed over, the block goes with it: a right-aligned line would stay. "Delete Table" in the
    // mail program's own menu gives no sign that it takes the whole table, so there the line stays.
    document.addEventListener("beforeinput", (event) => {
      const selection = getSelection();
      if (!/^(delete|insertText$)/.test(event.inputType) || selection.rangeCount !== 1) return;
      const { startContainer: holder, startOffset: at, endContainer, endOffset } = selection.getRangeAt(0);
      if (endContainer !== holder || endOffset !== at + 1) return;
      const table = holder.childNodes[at];
      if (table?.nodeName !== "TABLE" || CS.table.seatOf(table) !== holder) return;
      if ([...holder.childNodes].some((n) => n !== table && !CS.island.isWs(n))) return;
      const place = [...holder.parentNode.childNodes].indexOf(holder);
      selection.setBaseAndExtent(holder.parentNode, place, holder.parentNode, place + 1);
    }, true);
  }

  // The node at the caret or selection: the one element that is selected, else where it starts.
  function caretNode() {
    const { ranges } = CS.sel.current();
    if (!ranges.length) return null;
    const [start, startOffset, end, endOffset] = ranges[0];
    if (start.nodeType !== 1) return start;
    const child = start.childNodes[startOffset];
    if (start === end && endOffset === startOffset) return child && !["TABLE", "BLOCKQUOTE"].includes(child.nodeName) ? child : start;
    return child || start;
  }
  function placeNode() {
    const el = pointed?.deref();
    return el && el.isConnected && document.body.contains(el) ? el : caretNode();
  }
  const tableAt = (node) => elementOf(node)?.closest("table") ?? null;

  // ---- what is read of the message ----
  // The HTML of a table without what the editor adds for itself and never writes out.
  function htmlOf(table) {
    const copy = table.cloneNode(true);
    for (const el of [copy, ...copy.querySelectorAll("*")]) {
      for (const { name } of [...el.attributes]) if (name.startsWith("_moz")) el.removeAttribute(name);
    }
    return CS.sanitize.markup(copy);
  }

  // The number of elements from the body down to the node, and below the node.
  function depthOf(node) {
    let n = 0;
    for (let up = node; up && up !== document.body; up = up.parentNode) n += 1;
    return n;
  }
  function heightOf(root) {
    let most = 0;
    const stack = [[root, 1]];
    while (stack.length) {
      const [el, level] = stack.pop();
      if (level > most) most = level;
      for (const child of el.children) stack.push([child, level + 1]);
    }
    return most;
  }

  function sizeError(table) {
    const { rowCount, colCount } = CS.tableModel.read(table);
    return rowCount > MOST.rows || colCount > MOST.cols || rowCount * colCount > MOST.slots ? "too-large" : null;
  }

  // The inner width of the block the node stands in, or is.
  function lineWidth(node) {
    let el = elementOf(node) || document.body;
    while (el !== document.body && (el.clientWidth === 0 || getComputedStyle(el).display.startsWith("inline"))) el = el.parentElement;
    const style = getComputedStyle(el);
    return Math.max(1, el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) || 600;
  }

  // The font the message declares for the text at the node, null where it declares none, and a
  // colour that is not the one of the message as a whole.
  function fontAt(node) {
    const el = elementOf(node) || document.body, font = CS.state.fontAt(el);
    const color = CS.cssText.normalizeColor(getComputedStyle(el).color);
    if (color && color !== CS.cssText.normalizeColor(getComputedStyle(document.body).color)) font.color = color;
    return font;
  }

  // The text a cell is written in: its first piece of text, else the cell.
  function textIn(cell) {
    const walker = document.createTreeWalker(cell, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/[^ \t\r\n]/.test(n.data)) return n;
    let at = cell;
    while (at.firstElementChild && !/^(BR|IMG|HR|TABLE)$/.test(at.firstElementChild.nodeName)) at = at.firstElementChild;
    return at;
  }

  // The width of every column on screen. A column without a cell of its own shares what the cells
  // over it leave; a column that is not shown gets a little, as the window takes no 0.
  function columnsOf(table, model) {
    const widths = new Array(model.colCount).fill(0);
    const boxes = model.cells.filter((c) => c.el).map((c) => ({ ...c, px: c.el.getBoundingClientRect().width }))
      .filter((c) => c.px > 0).sort((a, b) => a.colspan - b.colspan);
    for (const { col, colspan, px } of boxes) {
      const open = [];
      let known = 0;
      for (let c = col; c < col + colspan; c += 1) {
        if (widths[c]) known += widths[c];
        else open.push(c);
      }
      for (const c of open) widths[c] = Math.max(1, (px - known) / open.length);
    }
    const share = Math.max(1, (table.getBoundingClientRect().width || 0) / (model.colCount || 1));
    return widths.map((w) => Math.round((w || share) * 100) / 100);
  }

  // ---- tokens: the states of a table that the window knows ----
  // token: { token, elements, html, path, others, line }. elements: the nodes that were this table;
  // html and path: its HTML and the child indexes down to it when the token was given; others: the
  // tables that stood in the message beside it then; line: all states of the same table, the oldest
  // first. An undo in the message goes back in the line, a redo forward.
  const tokens = new Map();
  const MOST_STATES = 20;
  let count = 0, observer = null;
  // What the window was told last: { entry, table }, table null when it is gone.
  let watched = null;

  const inMessage = (el) => el.isConnected && document.body.contains(el);
  const standing = (entry) => entry.elements.find(inMessage) ?? null;
  // The table that stands at the place of the state with its HTML, when the nodes are others: one that
  // was another table before, or two with this HTML, are not taken. Never a guess.
  function same(entry) {
    const el = CS.island.resolve(entry.path, document.body);
    if (el?.nodeName !== "TABLE" || entry.others.has(el) || htmlOf(el) !== entry.html) return null;
    if (tables().some((t) => t !== el && htmlOf(t) === entry.html)) return null;
    entry.elements.push(el);
    return el;
  }
  // The table of a token as it is in the message now, { entry, table }, entry the state it comes
  // from; null when it is gone.
  function find(entry) {
    if (!entry) return null;
    const states = [entry, ...entry.line.filter((e) => e !== entry).reverse()];
    for (const look of [standing, same]) {
      for (const state of states) {
        const table = look(state);
        if (table) return { entry: state, table };
      }
    }
    return null;
  }

  const tell = (message) => browser.runtime.sendMessage(message).catch(() => null);
  function watch(found) {
    watched = found;
    if (observer || typeof MutationObserver === "undefined") return;
    observer = new MutationObserver(() => {
      if (!watched || (watched.table && inMessage(watched.table))) return;
      const was = watched, now = find(was.entry);
      watched = now ?? { entry: was.entry, table: null };
      if (!now && was.table) tell({ cs: "tableWin.lost" });
      if (now && (now.entry !== was.entry || !was.table)) tell({ cs: "tableWin.back", token: now.entry.token });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // A table that only a block of another program puts on the right says nothing of its place. The window
  // reads the place in the margins, so it is given the table with those of a table on the right; they are
  // written into the message only when they are changed. The editor computes "-moz-right" for a block
  // with align="right"; text-align does not move a table.
  const marginsOf = (table) => CS.cssText.parseDecls(table.getAttribute("style") || "").filter((d) => /^margin(-|$)/.test(d.name));
  const marginText = (table) => CS.cssText.serializeDecls(marginsOf(table));
  function shownRight(table) {
    const says = ["left", "right"].some((side) => /^auto$/i.test(CS.para.marginOf(table, side) ?? ""))
      || /^(left|right|center)$/i.test(table.getAttribute("align") ?? "")
      || /^(left|right)$/i.test(CS.cssText.getProp(table.getAttribute("style") || "", "float") ?? "");
    if (says || getComputedStyle(table.parentElement).textAlign !== "-moz-right") return null;
    const copy = table.cloneNode(true);
    CS.table.place(copy, "right");
    return { html: htmlOf(copy), margins: marginText(copy), own: marginsOf(table) };
  }
  // Takes out of a table from the window the margins that were only shown.
  function unshow(table, shown) {
    if (!shown || marginText(table) !== shown.margins) return;
    const rest = CS.cssText.parseDecls(table.getAttribute("style") || "").filter((d) => !/^margin(-|$)/.test(d.name));
    const style = CS.cssText.serializeDecls([...rest, ...shown.own]);
    if (style) table.setAttribute("style", style);
    else table.removeAttribute("style");
  }

  // A new token for the table, a new state in its line.
  function give(table, known = null) {
    const line = known ?? [...tokens.values()].find((e) => e.elements.includes(table))?.line ?? [];
    const entry = {
      token: `t${(count += 1)}-${Math.random().toString(36).slice(2, 10)}`, elements: [table], html: htmlOf(table),
      path: CS.island.pathOf(table, document.body), others: new WeakSet(tables().filter((t) => t !== table)), line,
      shown: shownRight(table),
    };
    line.push(entry);
    tokens.set(entry.token, entry);
    while (line.length > MOST_STATES) tokens.delete(line.shift().token);
    watch({ entry, table });
    return entry.token;
  }
  function forget(entry) {
    for (const { token } of entry.line) tokens.delete(token);
    watched = null;
  }

  // The cells of this table at both ends of every range, in order: a selection of several cells is
  // one range for each cell, or one that begins in one cell and ends in another.
  function selectedCells(table) {
    const found = [];
    for (const [start, startOffset, end, endOffset] of CS.sel.current().ranges) {
      const inRow = (node, offset) => (node.nodeName === "TR" ? node.childNodes[offset] ?? node : node);
      const ends = [inRow(start, startOffset)];
      // a range that ends before the first character of a cell does not hold it
      if (end.nodeName === "TR" || endOffset > 0) ends.push(inRow(end, Math.max(0, end.nodeName === "TR" ? endOffset - 1 : endOffset)));
      for (const node of ends) {
        const cell = cellOf(table, node);
        if (cell) found.push(cell);
      }
    }
    return found;
  }

  // Cells chosen one by one (Ctrl and click: one range for each, each one cell of a row) that do not
  // fill a rectangle: {apart: their places, cell, cellTo: the corners around them}, else null.
  function apartCells(table, model) {
    const { ranges } = CS.sel.current();
    const oneCell = ([start, from, end, to]) => start === end && start.nodeName === "TR" && to - from === 1;
    if (ranges.length < 2 || !ranges.every(oneCell)) return null;
    const chosen = new Set(ranges.map(([row, at]) => row.childNodes[at]).filter((node) => cellOf(table, node) === node)
      .map((node) => model.byElement.get(node)).filter(Boolean));
    if (chosen.size < 2) return null;
    const cells = [...chosen];
    const box = CS.tableModel.expand(model, {
      top: Math.min(...cells.map((c) => c.row)), left: Math.min(...cells.map((c) => c.col)),
      bottom: Math.max(...cells.map((c) => c.row + c.rowspan - 1)),
      right: Math.max(...cells.map((c) => c.col + c.colspan - 1)),
    });
    const within = model.cells.filter((c) => c.el && c.row <= box.bottom && c.row + c.rowspan > box.top
      && c.col <= box.right && c.col + c.colspan > box.left);
    if (within.every((c) => chosen.has(c))) return null;
    return {
      apart: cells.map(({ row, col }) => ({ row, col })),
      cell: { row: box.top, col: box.left }, cellTo: { row: box.bottom, col: box.right },
    };
  }

  function answerFor(table, cell, line = null, selected = []) {
    const model = CS.tableModel.read(table);
    // several selected cells, the one that was named among them: from the first to the last
    const several = selected.length > 1 && (!cell || selected.includes(cell));
    const to = several && selected.at(-1) !== selected[0] ? model.byElement.get(selected.at(-1)) : null;
    if (to) cell = selected[0];
    const at = cell && model.byElement.get(cell);
    const first = at ? cell : model.cells.find((c) => c.el)?.el;
    const text = first ? textIn(first) : table, token = give(table, line);
    return {
      ok: true, token, table: tokens.get(token).shown?.html ?? htmlOf(table), outer: !!table.parentElement.closest("table"),
      font: fontAt(text), lineWidthPx: lineWidth(table.parentNode), measured: columnsOf(table, model),
      ...(at ? { cell: { row: at.row, col: at.col } } : {}),
      ...(at && to ? { cellTo: { row: to.row, col: to.col } } : {}),
      ...(several ? apartCells(table, model) : null),
    };
  }

  // The cell of this table that is, or holds, the node.
  function cellOf(table, node) {
    const cell = elementOf(node)?.closest("td,th");
    return cell && cell.closest("table") === table ? cell : null;
  }

  function readable(table) {
    if (CS.island.touchesFence(table, table)) return "fence";
    if (depthOf(table) + heightOf(table) > MOST.depth) return "too-deep";
    if (htmlOf(table).length > MOST.chars) return "too-large";
    return sizeError(table);
  }

  function read({ token, outer, fresh }) {
    let table = null, node = null, found = null;
    if (token !== undefined && token !== null) {
      found = find(tokens.get(token));
      table = found?.table;
      if (table && outer) {
        table = table.parentElement.closest("table");
        found = null;
      }
      if (!table) return refuse("gone");
    } else {
      node = placeNode();
      if (!fresh) table = tableAt(node);
    }
    if (!table) {
      watched = null; // the window goes on with a new table
      const place = elementOf(node) || document.body;
      return {
        ok: true, token: null, table: null, outer: false, measured: null,
        font: fontAt(place), lineWidthPx: lineWidth(place),
      };
    }
    const error = readable(table);
    if (error) return refuse(error);
    return found ? { ...answerFor(table, cellOf(table, node), found.entry.line), was: found.entry.token }
      : answerFor(table, cellOf(table, node), null, selectedCells(table));
  }

  // Whether the caret, or the clicked place, is in another table than the one of the token.
  function other({ token }) {
    const table = tableAt(placeNode());
    return { ok: true, other: !!table && table !== find(tokens.get(token))?.table };
  }

  // ---- what the window sends ----
  const addressesIn = (root) => [root, ...root.querySelectorAll("*")].flatMap((el) => [...el.attributes]
    .filter((a) => ADDRESS.test(a.name))
    .flatMap((a) => (a.name === "srcset" ? [a.value, ...a.value.split(",").map((s) => s.trim().split(/\s+/)[0])] : [a.value])));

  // The HTML without what could act, as nodes of a document of its own: { nodes }, or { error }, the
  // answer for the window, when something that is seen in the message would be lost. The table is the
  // writer's own: it brings no mark of a quote or a signature.
  function safeNodes(html, keepUrls) {
    const { html: safe, refused } = CS.sanitize.safe(html, { window, keepUrls, own: true });
    if (refused.length) return { error: refuse(refused[0].kind, refused[0].name) };
    if (safe === null) return { error: refuse("unsettled") };
    const body = new DOMParser().parseFromString(`<body>${safe}`, "text/html").body;
    return { nodes: [...body.childNodes].filter((n) => n.nodeType !== 3 || /[^ \t\r\n]/.test(n.data)) };
  }

  // What a door report means for the window.
  function errorOf(rep) {
    if (rep.ok) return null;
    console.warn("table window: the editor did something else", rep.error, rep.diff);
    return ["fence", "not-restored", "hidden-style"].includes(rep.error) ? rep.error : "not-applied";
  }

  const emptyLine = () => {
    const p = document.createElement("p");
    p.append(document.createElement("br"));
    return p;
  };

  function apply({ token, html }) {
    const found = find(tokens.get(token));
    if (!found) return refuse("gone");
    const { entry, table } = found;
    if (entry.token !== token || htmlOf(table) !== entry.html) return refuse("changed");
    if (CS.island.touchesFence(table, table)) return refuse("fence");
    if (typeof html !== "string") return refuse("not-ready");
    if (html.length > MOST.chars) return refuse("too-large");
    let next = null;
    if (html !== "") {
      const { nodes, error } = safeNodes(html, addressesIn(table));
      if (error) return error;
      if (nodes.length !== 1 || nodes[0].nodeName !== "TABLE") return refuse("not-applied");
      [next] = nodes;
      if (depthOf(table) + heightOf(next) > MOST.depth) return refuse("too-deep");
      const size = sizeError(next);
      if (size) return refuse(size);
    }
    const index = tables().indexOf(table);
    // a caret in the table comes back to the cell it was in; one elsewhere stays where it is
    const model = CS.tableModel.read(table), caret = caretNode(), was = cellOf(table, caret);
    const at = was ? model.byElement.get(was) : null, outside = !!caret && !table.contains(caret);
    const block = CS.table.seatOf(table), around = CS.out.sideAround(block);
    watched = null;
    const rep = CS.door.replace(block, (view) => {
      if (!next) {
        const line = emptyLine(), old = view.querySelector("table");
        CS.table.clearSeat(old);
        CS.table.seatOf(old).replaceWith(line);
        return line;
      }
      const made = document.importNode(next, true);
      unshow(made, entry.shown);
      view.querySelector("table").replaceWith(made);
      CS.table.seat(made, { around });
      if (outside) return null;
      const after = CS.tableModel.read(made);
      return (at && CS.tableModel.cellAt(after, at.row, at.col)?.el) || after.cells.find((c) => c.el)?.el || null;
    });
    const error = errorOf(rep);
    if (error) {
      watch(find(entry) ?? { entry, table: null });
      return refuse(error);
    }
    if (!next) {
      forget(entry);
      return { ok: true, token: null };
    }
    const now = rep.unchanged ? table : tables()[index];
    return now ? { ok: true, token: give(now, entry.line) } : refuse("not-applied");
  }

  const isEmptyLine = (node) => /^(P|DIV)$/.test(node.nodeName) && !CS.island.isFence(node)
    && !node.querySelector("img,hr,table,ul,ol,video") && !/[^ \t\r\n]/.test(node.textContent);
  const isBlockNode = (node) => node.nodeType === 1 && node.matches(BLOCKS);

  // Where a new table goes: {first, last, replace} siblings it stands after or takes the place of, or
  // {into} an element without content. null: not in the writer's own text.
  function placeForNew() {
    const { ranges } = CS.sel.current();
    if (!ranges.length) return null;
    let [node, offset] = ranges[0];
    const cell = elementOf(caretNode())?.closest("td,th");
    let holder = cell && document.body.contains(cell) ? cell : document.body;
    if (ranges.length > 1 && cell) [node, offset] = [cell, 0];
    else if (node.nodeType === 1 && /^(TR|TBODY|THEAD|TFOOT|TABLE|COLGROUP)$/.test(node.nodeName)) [node, offset] = [holder, holder.childNodes.length];
    if (CS.island.fenceOf(node)) return null;
    const childOf = (parent) => {
      if (node === parent) return parent.childNodes[Math.min(offset, parent.childNodes.length - 1)] ?? null;
      let n = node;
      while (n && n.parentNode !== parent) n = n.parentNode;
      return n;
    };
    let child = childOf(holder);
    // a block that only holds blocks is a place, not the paragraph of the caret; so is the list item
    // that holds the caret
    const itemIn = (list) => [...list.children].find((li) => li.nodeName === "LI" && li.contains(node));
    while (child && child.nodeType === 1 && child.contains(node)) {
      if (/^(UL|OL)$/.test(child.nodeName) && itemIn(child)) holder = itemIn(child);
      else if (/^(DIV|BLOCKQUOTE)$/.test(child.nodeName) && [...child.children].some(isBlockNode)
        && CS.table.seatOf([...child.children].find((n) => n.nodeName === "TABLE")) !== child) holder = child;
      else break;
      child = childOf(holder);
    }
    if (!child) return { into: holder };
    if (CS.island.isFence(child)) return null;
    if (isBlockNode(child)) return { first: child, last: child, replace: isEmptyLine(child) };
    // a line that stands on its own: inline nodes up to and with the next <br>
    const stops = (n) => !n || isBlockNode(n) || CS.island.isFence(n);
    let first = child, last = child;
    while (!stops(first.previousSibling) && !CS.island.isBr(first.previousSibling)) first = first.previousSibling;
    while (!CS.island.isBr(last) && !stops(last.nextSibling)) last = last.nextSibling;
    return { first, last, replace: first === last && CS.island.isBr(first) };
  }

  function insert({ token, html }) {
    if (typeof html !== "string") return refuse("not-ready");
    if (html.length > MOST.chars) return refuse("too-large");
    let entry = null, table = null, place = null;
    if (token !== null && token !== undefined) {
      const found = find(tokens.get(token));
      if (!found) return refuse("gone");
      ({ entry, table } = found);
      if (CS.island.touchesFence(table, table)) return refuse("fence");
      const seat = CS.table.seatOf(table);
      let next = seat.nextSibling;
      while (next && CS.island.isWs(next)) next = next.nextSibling;
      const follows = next && next.nodeName === "P" && !CS.island.isFence(next);
      place = { first: seat, last: follows ? next : seat, between: !follows };
    } else {
      place = placeForNew();
      if (!place) return refuse("fence");
    }
    const { nodes, error: unsafe } = safeNodes(html, addressesIn(document.body));
    if (unsafe) return unsafe;
    if (nodes[0]?.nodeName !== "TABLE") return refuse("not-applied");
    const size = sizeError(nodes[0]);
    if (size) return refuse(size);
    if (nodes.length !== 2 || !nodes[1].isEqualNode(emptyLine())) return refuse("not-applied");
    const parent = place.into || place.first.parentNode;
    if (depthOf(parent) + Math.max(...nodes.map((n) => (n.nodeType === 1 ? heightOf(n) : 1))) > MOST.depth) return refuse("too-deep");
    const index = table ? tables().indexOf(table) : -1;
    const before = new Set(tables());
    const target = place.into ? place.into : [place.first, place.last];
    const around = CS.out.sideAround(place.into ?? place.first);
    const rep = CS.door.replace(target, (view) => {
      const into = place.into ? view.firstElementChild : view;
      const made = nodes.map((n) => document.importNode(n, true));
      if (place.between) into.append(emptyLine());
      if (place.replace) into.replaceChildren(...made);
      else into.append(...made);
      CS.table.seat(made[0], { around });
      return CS.tableModel.read(made[0]).cells.find((c) => c.el)?.el || null;
    });
    const error = errorOf(rep);
    if (error) return refuse(error);
    const at = tables().findIndex((t) => !before.has(t) && (!table || t !== tables()[index]));
    const added = tables()[at];
    if (table) {
      // the editor put a copy of the table beside which the new one was made: the token stays good
      const copy = tables()[index];
      if (copy && !entry.elements.includes(copy)) entry.elements.unshift(copy);
      if (added) entry.others.add(added);
      watch(find(entry));
      return { ok: true };
    }
    return added ? answerFor(added, null) : { ok: true, token: null };
  }

  // ---- messages ----
  function answer(handle, message) {
    const plain = CS.commands.isPlainText();
    if (plain === null) return refuse("not-ready");
    if (plain) return refuse("plain-text");
    try {
      return handle(message);
    } catch (e) {
      console.error(e);
      return refuse("not-ready");
    }
  }
  const HANDLERS = { "tableWin.read": read, "tableWin.other": other, "tableWin.apply": apply, "tableWin.insert": insert };
  CS.tableWin = {
    at() {
      const table = tableAt(placeNode());
      return { inTable: !!table && !CS.island.touchesFence(table, table) };
    },
    send: (message) => answer(HANDLERS[message.cs], message),
  };
  if (typeof browser === "undefined" || !browser.runtime?.onMessage) return;
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.cs === "tableWin.at") return Promise.resolve(CS.tableWin.at());
    if (!Object.hasOwn(HANDLERS, message?.cs ?? "")) return undefined;
    // only the table window of this compose window reads and changes
    return CS.fromOwnWindow(sender, "ui/table/table.html").then((own) => (own ? CS.tableWin.send(message) : refuse("gone")));
  });
})((globalThis.CS = globalThis.CS || {}));
