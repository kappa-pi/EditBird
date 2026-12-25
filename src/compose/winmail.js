/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compose script: in a reply to or a forward of a message with a winmail.dat that has just opened,
// what the winmail.dat holds takes the place of the message's own text in the quote, with one
// insertHTML, and in a forward the event page puts its files in the place of the winmail.dat.
// See docs/reading.md. Needs compose/opening.js, compose/reply-header.js.
(function (CS) {
  "use strict";
  if (!CS.opening || !CS.replyHeaderDone || CS.winmailStarted) return;
  CS.winmailStarted = true;

  const ask = (step, more) => browser.runtime.sendMessage({ cs: `winmail-${step}`, ...more });
  // The words of a text, whatever its line breaks, spaces and marks of quoted lines are.
  const words = (text) => text.replace(/[\s\u00a0\u200b\ufeff>]+/g, "");
  const isBreak = (node) => node.nodeName === "BR" || (node.nodeType === 3 && !node.nodeValue.trim());

  // The quote of the original as {holder, kept, first, last}: the nodes from `first` to `last` below
  // `holder` give way, those in `kept` stay. null when there is none.
  function quoteOf() {
    const blocks = [...document.body.children];
    const cites = blocks.filter((node) => node.localName === "blockquote" && node.getAttribute("type") === "cite");
    const containers = blocks.filter((node) => node.classList.contains("moz-forward-container"));
    if (cites.length + containers.length !== 1) return null;
    if (cites.length) {
      const kept = [...document.body.childNodes].filter((node) => node !== cites[0]);
      return { cite: cites[0], holder: document.body, kept, first: cites[0], last: cites[0] };
    }
    const [holder] = containers;
    const table = [...holder.children].find((node) => node.localName === "table");
    let first = table?.nextSibling;
    while (first && isBreak(first)) first = first.nextSibling;
    if (!first) return null;
    const kept = [];
    for (let node = first.previousSibling; node; node = node.previousSibling) kept.push(node);
    return { holder, kept, first, last: holder.lastChild };
  }

  const rangeOf = (quote, range = document.createRange()) => {
    range.setStartBefore(quote.first);
    range.setEndAfter(quote.last);
    return range;
  };
  const textOf = (quote) => words(rangeOf(quote).cloneContents().textContent);

  // Only the whole text of the message gives way: not a part of it that was selected for the reply,
  // not a text the writer has changed, and not the one his caret stands in.
  function isUntouched(quote, own) {
    const { anchorNode } = window.getSelection();
    if (anchorNode && anchorNode !== quote.holder && rangeOf(quote).intersectsNode(anchorNode)) return false;
    return textOf(quote) === words(own);
  }

  // -> true when the restored body stands in the quote
  function putBody(quote, html) {
    // The editor drops a quote whose whole content is replaced: the quote goes in anew, with its
    // attributes.
    const shell = quote.cite?.cloneNode(false).outerHTML.replace(/<\/blockquote>$/, "");
    const wanted = words(new DOMParser().parseFromString(html, "text/html").body.textContent);
    const done = CS.opening.replace({
      holder: quote.holder, kept: quote.kept,
      html: shell ? `${shell}${html}</blockquote>` : html,
      setRange: (range) => rangeOf(quote, range),
      check: () => {
        const now = quoteOf();
        return !!now && !!now.cite === !!quote.cite && textOf(now) === wanted;
      },
    });
    if (!done) console.error("winmail.dat: not quoted");
    return done;
  }

  async function run() {
    await CS.replyHeaderDone;
    const found = await ask("quote");
    if (!found) return;
    await CS.opening.quietly(async (change) => {
      const quote = found.html ? quoteOf() : null;
      const quoted = !!quote && isUntouched(quote, found.own) && change(() => putBody(quote, found.html));
      if (found.forward && await ask("files", { quoted })) change(() => true);
    });
  }
  run().catch((e) => console.error(e));
})((globalThis.CS = globalThis.CS || {}));
