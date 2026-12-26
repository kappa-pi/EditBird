/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The editor of the source window: a textarea with line numbers beside it. The rest of the page
// knows only the object made here, so an editor component can take its place:
//   getText, setText, getSelection, setSelection, replaceRange, goTo, markLine, position, focus,
//   setReadOnly, setWrap, setFontSize, layout, flush, onUpdate, onCaret
// Nothing reads the whole text on a key: lines are counted again after a pause.

import { heights, indent, lineStarts, offsetAt, oneRow, outdent, positionAt } from "./model.js";

export const PAUSE_MS = 300;

export function createEditor({ textarea, gutter, mirror, band }) {
  const document = textarea.ownerDocument, window = document.defaultView;
  const numbers = gutter.firstElementChild;
  let starts = [0], length = 0, dirty = false, timer = null, wrap = true, marked = null;
  let metrics = null, index = heights([1], 20);
  let cache = new Map(); // the rows of the wrapped lines there are now, by keyOf
  const updates = [], carets = [];

  // Stands for a line without holding on to its text: its length and two hashes of 32 bits.
  function keyOf(line) {
    let one = 0x811c9dc5, two = 0x9e3779b9;
    for (let i = 0; i < line.length; i += 1) {
      const c = line.charCodeAt(i);
      one = Math.imul(one ^ c, 0x01000193);
      two = Math.imul(two ^ c, 0x85ebca6b) + 0x1b873593 | 0;
    }
    return `${line.length}:${one}:${two}`;
  }

  const measure = () => {
    if (metrics) return metrics;
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(100);
    mirror.style.width = "";
    mirror.replaceChildren(probe);
    const box = probe.getBoundingClientRect();
    mirror.replaceChildren();
    // without a layout (no window on screen) usual values stand in
    const style = window.getComputedStyle(textarea);
    const side = (value) => (Number.isFinite(parseFloat(value)) ? parseFloat(value) : 4);
    metrics = {
      char: box.width / 100 || 8, line: parseFloat(style.lineHeight) || box.height || 20,
      padding: side(style.paddingLeft) + side(style.paddingRight),
    };
    return metrics;
  };

  // The rows each line takes. Only a line that may wrap is put into the mirror, and only once.
  function rowsOf(text) {
    const count = starts.length;
    const rows = new Array(count).fill(1);
    if (!wrap) return rows;
    const { char, line, padding } = measure();
    const inner = textarea.clientWidth - padding;
    if (inner <= 0) return rows;
    const now = new Map(); // only what this count uses is kept for the next
    const columns = Math.max(1, Math.floor(inner / char));
    const asked = new Map();
    for (let i = 0; i < count; i += 1) {
      const piece = text.slice(starts[i], i + 1 < count ? starts[i + 1] - 1 : text.length);
      if (oneRow(piece, columns)) continue;
      const key = keyOf(piece), known = cache.get(key);
      if (known) {
        rows[i] = known;
        now.set(key, known);
      } else if (asked.has(key)) asked.get(key).at.push(i);
      else asked.set(key, { piece, at: [i] });
    }
    cache = now;
    if (!asked.size) return rows;
    mirror.style.width = `${textarea.clientWidth}px`;
    const boxes = [...asked.values()].map(({ piece }) => {
      const div = document.createElement("div");
      div.textContent = piece;
      return div;
    });
    mirror.replaceChildren(...boxes);
    let n = 0;
    for (const [key, { at }] of asked) {
      const taken = Math.max(1, Math.round(boxes[n].getBoundingClientRect().height / line));
      cache.set(key, taken);
      for (const i of at) rows[i] = taken;
      n += 1;
    }
    mirror.replaceChildren();
    return rows;
  }

  function render() {
    const { first, last } = index.visible(textarea.scrollTop, textarea.clientHeight || 600);
    const list = [];
    for (let line = first; line <= last; line += 1) {
      const div = document.createElement("div");
      div.textContent = String(line);
      div.style.top = `${index.top(line)}px`;
      if (line === marked) div.className = "marked";
      list.push(div);
    }
    numbers.replaceChildren(...list);
    numbers.style.transform = `translateY(${-textarea.scrollTop}px)`;
    gutter.style.width = `${String(index.count).length + 1.5}ch`;
    band.hidden = marked === null;
    if (marked !== null) {
      band.style.top = `${index.top(marked) - textarea.scrollTop}px`;
      band.style.height = `${index.height(marked)}px`;
    }
  }

  function recount() {
    window.clearTimeout(timer);
    timer = null;
    dirty = false;
    const text = textarea.value;
    starts = lineStarts(text);
    length = text.length;
    index = heights(rowsOf(text), measure().line);
    render();
    for (const fn of updates) fn(text);
    caret();
  }

  const position = () => positionAt(starts, Math.min(textarea.selectionEnd, length));
  function caret() {
    if (dirty) return; // the next count says it
    for (const fn of carets) fn(position());
  }

  textarea.addEventListener("input", () => {
    dirty = true;
    if (marked !== null) {
      marked = null;
      band.hidden = true;
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(recount, PAUSE_MS);
  });
  textarea.addEventListener("scroll", render);
  for (const type of ["keyup", "mouseup", "focus", "select"]) textarea.addEventListener(type, caret);

  // One step of the field's own undo where the program can do that.
  function replaceRange(from, to, insert) {
    const before = document.activeElement;
    textarea.focus();
    textarea.setSelectionRange(from, to);
    const command = insert ? "insertText" : "delete";
    const done = !textarea.readOnly && typeof document.execCommand === "function" && (from !== to || insert !== "")
      && document.execCommand(command, false, insert);
    if (!done) {
      textarea.setRangeText(insert, from, to, "end");
      textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
    if (before && before !== textarea && before.focus) before.focus();
  }

  // Tab and Shift+Tab; Escape, then Tab, leaves the field.
  let leave = false;
  function tab(backwards) {
    const change = (backwards ? outdent : indent)(textarea.value, textarea.selectionStart, textarea.selectionEnd);
    if (!change) return;
    replaceRange(change.from, change.to, change.insert);
    textarea.setSelectionRange(change.start, change.end);
  }
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
      if (leave || textarea.readOnly) return;
      event.preventDefault();
      tab(event.shiftKey);
    } else if (event.key !== "Shift" && event.key !== "Escape") leave = false;
  });
  textarea.addEventListener("blur", () => { leave = false; });

  return {
    element: textarea,
    getText: () => textarea.value,
    setText(text) {
      marked = null;
      textarea.value = text;
      textarea.setSelectionRange(0, 0);
      textarea.scrollTop = 0;
      recount();
    },
    getSelection: () => ({ start: textarea.selectionStart, end: textarea.selectionEnd }),
    setSelection(start, end = start) {
      textarea.setSelectionRange(start, end);
      caret();
    },
    replaceRange,
    flush() {
      if (dirty) recount();
    },
    position() {
      this.flush();
      return position();
    },
    // Puts the caret there (select: the end of a selection), brings the line into view and marks it.
    goTo(line, column = 1, select = 0) {
      this.flush();
      const offset = offsetAt(starts, length, line, column);
      textarea.focus();
      textarea.setSelectionRange(offset, Math.min(length, offset + select));
      const at = positionAt(starts, offset);
      textarea.scrollTop = Math.max(0, index.top(at.line) - (textarea.clientHeight || 0) / 3);
      if (!wrap) textarea.scrollLeft = Math.max(0, (at.column - 1) * measure().char - (textarea.clientWidth || 0) / 2);
      this.markLine(at.line);
      caret();
    },
    // The caret at a place of the text as the field holds it, with that line in view; no mark.
    reveal(offset) {
      this.flush();
      const at = positionAt(starts, Math.min(length, offset));
      this.goTo(at.line, at.column);
      this.markLine(null);
    },
    markLine(line) {
      marked = line;
      render();
    },
    marked: () => marked,
    kept: () => cache.size,
    focus: () => textarea.focus(),
    setReadOnly(on) {
      textarea.readOnly = on;
    },
    // Escape was pressed: the next Tab leaves the field. False when it was pressed before.
    release() {
      if (leave) return false;
      leave = true;
      return true;
    },
    setWrap(on) {
      wrap = on;
      textarea.wrap = on ? "soft" : "off";
      textarea.classList.toggle("nowrap", !on);
      recount();
    },
    setFontSize(size) {
      const value = `${size / 16}rem`;
      for (const element of [textarea, gutter, mirror]) element.style.fontSize = value;
      this.layout();
    },
    // The size of the window or of the letters changed.
    layout() {
      metrics = null;
      cache.clear();
      recount();
    },
    onUpdate: (fn) => updates.push(fn),
    onCaret: (fn) => carets.push(fn),
  };
}
