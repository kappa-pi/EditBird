/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compose script: in a reply or forward that has just opened, the mail program's reply line or
// header table gives way to the block of CS.replyHeader, with one insertHTML. The line and the
// forwarded message are fenced parts, which CS.door refuses, so CS.opening does it: only what
// CS.replyHeader.find names is selected, and the step is taken back when anything else changed.
// CS.replyHeaderDone: a promise, kept when the header is in or will not come.
// Needs engine/reply-header.js and compose/opening.js.
(function (CS) {
  "use strict";
  if (!CS.opening || CS.replyHeaderDone) return;

  const WAIT = 100, TRIES = 100; // the message text may still be on its way

  // Whether the writer is in the reply line or header already.
  let touched = false;
  function onTyped() {
    const found = CS.replyHeader.find(document.body);
    const at = window.getSelection().anchorNode;
    if (!found || !at) return;
    for (let node = found.first; node; node = node === found.last ? null : node.nextSibling) {
      if (node.contains(at)) touched = true;
    }
  }

  // -> true when the block is in
  function apply(found, html) {
    const reply = found.kind === "reply";
    const holder = reply ? found.prefix : found.prefix.parentNode;
    const kept = []; // in a forward: the original message below the header
    for (let node = reply ? null : found.last.nextSibling; node; node = node.nextSibling) kept.push(node);
    // Thunderbird looks for the <div class="moz-cite-prefix">, so only its content changes
    const ends = reply && holder.lastChild?.nodeName === "BR";
    const done = CS.opening.replace({
      holder, kept,
      html: reply && !ends ? `${html}<br>` : html,
      setRange(range) {
        if (reply) {
          range.selectNodeContents(holder);
          if (ends) range.setEndBefore(holder.lastChild);
        } else {
          range.setStartBefore(found.first);
          range.setEndAfter(found.last);
        }
      },
      check: () => !CS.replyHeader.find(document.body),
    });
    if (!done) console.error("reply header: not applied");
    return done;
  }

  async function run() {
    const info = await browser.runtime.sendMessage({ cs: "reply-header" });
    if (!info) return;
    document.addEventListener("input", onTyped, true);
    try {
      for (let i = 0; i < TRIES; i++) {
        if (CS.replyHeader.find(document.body)) {
          await CS.opening.quietly((change) => {
            const found = CS.replyHeader.find(document.body);
            if (found && !touched) change(() => apply(found, CS.replyHeader.build(info.message, info.opts).html));
          });
          return;
        }
        await new Promise((resolve) => { setTimeout(resolve, WAIT); });
      }
    } finally {
      document.removeEventListener("input", onTyped, true);
    }
  }
  CS.replyHeaderDone = run().catch((e) => console.error(e));
})((globalThis.CS = globalThis.CS || {}));
