/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.sel: the selection of the message document. Reading, putting back, saving as child-index
// paths, and keeping the last range and the last right-clicked element. It changes no content.
// Needs engine/island.js.
(function (CS) {
  "use strict";
  const maxOffset = (n) => (n.nodeType === 1 ? n.childNodes.length : n.data.length);

  // The selection as [container, offset, container, offset] per range. back: a single range that
  // was drawn from its end to its start.
  function read() {
    const s = getSelection(), ranges = [];
    for (let i = 0; i < s.rangeCount; i++) {
      const r = s.getRangeAt(i);
      ranges.push([r.startContainer, r.startOffset, r.endContainer, r.endOffset]);
    }
    const back = s.rangeCount === 1 && !s.isCollapsed && (s.anchorNode !== ranges[0][0] || s.anchorOffset !== ranges[0][1]);
    return { ranges, back };
  }

  // Puts back what read() gave. False when a node is no longer in the document.
  function set(ranges, back) {
    if (!ranges || !ranges.length || !ranges.every((p) => p[0].isConnected && p[2].isConnected)) return false;
    const s = getSelection(), [a, ao, b, bo] = ranges[0];
    s.removeAllRanges();
    if (back) s.setBaseAndExtent(b, Math.min(bo, maxOffset(b)), a, Math.min(ao, maxOffset(a)));
    else {
      for (const [c, co, d, dof] of ranges) {
        const r = document.createRange();
        r.setStart(c, Math.min(co, maxOffset(c)));
        r.setEnd(d, Math.min(dof, maxOffset(d)));
        s.addRange(r);
      }
    }
    return true;
  }

  // One range of read() as a Range.
  function rangeOf([a, ao, b, bo]) {
    const r = document.createRange();
    r.setStart(a, ao);
    r.setEnd(b, bo);
    return r;
  }

  // The selection as paths from the body, and back. The paths survive a replaced node.
  function save() {
    const { ranges, back } = read();
    const p = (n) => CS.island.pathOf(n, document.body);
    const paths = ranges.map(([a, ao, b, bo]) => [p(a), ao, p(b), bo]).filter((r) => r[0] && r[2]);
    return paths.length ? { paths, back } : null;
  }
  function restore(saved) {
    if (!saved) return false;
    const n = (path) => CS.island.resolve(path, document.body);
    const ranges = saved.paths.map(([a, ao, b, bo]) => [n(a), ao, n(b), bo]);
    return ranges.every((r) => r[0] && r[2]) && set(ranges, saved.back);
  }

  const inBody = (n) => !!n && !!document.body && document.body.contains(n);
  let last = null; // the last selection inside the message, and at which change it was saved
  let clickedRef = null;

  // Counts the changes of the document. Saved paths name other text after one.
  let changes = 0;
  const observer = typeof document === "undefined" ? null : new MutationObserver((records) => { changes += records.length; });
  if (observer) observer.observe(document, { childList: true, characterData: true, subtree: true });
  function changeCount() {
    changes += observer.takeRecords().length;
    return changes;
  }

  // The selection to act on: the live one, else the last one that was inside the message, if the
  // message is still the same.
  function current() {
    const live = read();
    if (live.ranges.length && live.ranges.every((r) => inBody(r[0]) && inBody(r[2]))) return live;
    if (last && last.at === changeCount() && restore(last)) return read();
    return { ranges: [], back: false };
  }

  // The element of the last right click, or null when it is gone.
  function clicked() {
    const el = clickedRef && clickedRef.deref();
    return el && el.isConnected ? el : null;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("selectionchange", () => {
      const s = getSelection();
      if (!s.rangeCount || !inBody(s.anchorNode) || !inBody(s.focusNode)) return;
      last = save();
      if (last) last.at = changeCount();
    });
    document.addEventListener("contextmenu", (event) => {
      const t = event.target;
      clickedRef = t && t.nodeType === 1 ? new WeakRef(t) : null;
    }, true);
  }

  CS.sel = { read, set, rangeOf, save, restore, current, clicked };
})((globalThis.CS = globalThis.CS || {}));
