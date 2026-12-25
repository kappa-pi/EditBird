/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.opening: what the add-on changes by itself in a reply or forward that has just opened.
//   replace(change)  one insertHTML, checked and taken back when anything else changed; the caret and
//                    the scroll position stay, also after undo and redo of the step
//   quietly(work)    runs changes, and lets the window count as "not modified" again when, and only
//                    when, nothing but them was changed. See docs/reply-header.md.
(function (CS) {
  "use strict";
  if (typeof browser === "undefined" || !browser.runtime?.sendMessage || CS.opening) return;

  const send = (name) => browser.runtime.sendMessage({ cs: `opening-${name}` });

  const caretOf = (s) => (s.anchorNode ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null);
  const putCaret = (caret) => {
    if (caret && caret[0].isConnected && caret[2].isConnected) window.getSelection().setBaseAndExtent(...caret);
  };
  const serialise = (node) => (node.nodeType === 1 ? node.outerHTML : node.nodeValue);
  const blank = (node) => node.nodeType === 3 && node.nodeValue.trim() === "";

  // What the undo and redo of each step need for the caret: {holder, isIn, native, ours, before,
  // after}. Only the undo or redo that takes a step out or puts it back moves the caret.
  const steps = [];
  function onHistory(event) {
    const isUndo = event.inputType === "historyUndo";
    if (!isUndo && event.inputType !== "historyRedo") return;
    const step = steps.find((one) => one.isIn === isUndo
      && one.holder.innerHTML === (isUndo ? one.native : one.ours));
    if (!step) return;
    putCaret(isUndo ? step.before : step.after);
    step.isIn = !isUndo;
  }

  // change: {holder, setRange(range), html, kept: nodes below `holder` that have to stay, check()}.
  // Every node beside `holder` has to stay too. -> true when the step is in
  function replace({ holder, setRange, html, kept = [], check = () => true }) {
    const stay = [...kept];
    for (let node = holder; node !== document.body; node = node.parentNode) {
      stay.push(...[...node.parentNode.childNodes].filter((other) => other !== node));
    }
    const was = stay.filter((node) => !blank(node)).map((node) => [node, serialise(node)]);
    const selection = window.getSelection();
    const before = caretOf(selection);
    const native = holder.innerHTML;
    const range = document.createRange();
    setRange(range);
    const x = window.scrollX, y = window.scrollY;
    selection.removeAllRanges();
    selection.addRange(range);
    const done = document.execCommand("insertHTML", false, html);
    const whole = done && holder.isConnected && check()
      && was.every(([node, text]) => node.isConnected && serialise(node) === text);
    if (done && !whole) document.execCommand("undo");
    putCaret(before);
    window.scrollTo(x, y);
    if (!whole) return false;
    if (!steps.length) document.addEventListener("input", onHistory, true);
    steps.push({ holder, isIn: true, native, ours: holder.innerHTML, before, after: caretOf(selection) });
    return true;
  }

  // work(change) makes its changes with change(step), a step being a function that gives true when it
  // changed something. No answer of the mail program says "not modified" and "since when" in one: so
  // what stands in the window is compared from before the first question on, before the mark is taken
  // off (by the event page) and again after it, and the mark is put back when the writer was in
  // between. A change after the mark is off sets it by itself.
  async function quietly(work) {
    let expected = document.body.innerHTML;
    let ours = await send("begin");
    let changed = false;
    await work((step) => {
      if (document.body.innerHTML !== expected) ours = false;
      const done = step();
      changed = true; // a step taken back leaves the mark too
      expected = document.body.innerHTML;
      return done;
    });
    if (!changed || !ours || document.body.innerHTML !== expected) return;
    if (await send("clear") && document.body.innerHTML !== expected) await send("modified");
  }

  CS.opening = { replace, quietly };
})((globalThis.CS = globalThis.CS || {}));
