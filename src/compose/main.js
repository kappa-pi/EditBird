/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compose script entry point: answers the messages of the other parts of the add-on.
//   {cs: "run", id, args}  runs a command and answers {ok, steps, notice, error}; with typed: true
//                          only while the message has the keyboard, else the answer is null
//   {cs: "state"}          answers the formatting at the selection, pasteNext, the mode chosen for the
//                          next paste or null, and painter, the mode of the format painter
//   {cs: "painted", format} the formatting the painter took in another window
//   {cs: "popup-closed"}   the panel over this window was closed
// The state also has picture, what the picture meant by the picture commands shows, or null.
//   {cs: "plain"}          answers whether the window writes plain text
//   {cs: "focus"}          gives the keyboard back to the message
//   {cs: "presend"}        the check before sending, see compose/send-check.js; for the background page
//   {cs: "pictures"}, {cs: "picture-go", n}, {cs: "picture-remove", n}, {cs: "picture-sizes"},
//   {cs: "send-anyway"}    for the window of that check: what it found, go to one, remove one, write
//                          the sizes that are missing, let the next send pass. Any other page of the
//                          add-on that sends one of these is answered {ok: false, error: "gone"}
// takes over the mail program's own bold, italic, ... on a selection, and tells the background page
// what came of it, {cs: "report", result}; and asks the background page once, {cs: "hello"}, whether
// this window writes plain text and what formatting the painter holds.
(function (CS) {
  "use strict";
  if (typeof browser === "undefined" || !browser.runtime?.onMessage) return;
  // The background page puts the scripts into windows that were open before the add-on was. If they
  // came twice, one set of listeners serves.
  const CHECK = {
    "pictures": () => CS.sendCheck.report(),
    "picture-go": ({ n }) => CS.sendCheck.show(n),
    "picture-remove": ({ n }) => CS.sendCheck.remove(n),
    "picture-sizes": () => CS.sendCheck.size(),
    "send-anyway": () => CS.sendCheck.pass(),
  };
  const gone = () => ({ ok: false, error: "gone" });
  const first = !CS.listening;
  CS.listening = true;
  if (first) browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.cs === "run") {
      if (message.typed && !document.hasFocus()) return Promise.resolve(null);
      const work = () => CS.commands.run(message.id, message.args);
      return message.id.startsWith("painter.") ? CS.paint.during(work) : Promise.resolve(work());
    }
    if (message?.cs === "plain") return Promise.resolve(CS.commands.isPlainText() === true);
    if (message?.cs === "state") {
      const state = CS.state.read();
      return Promise.resolve(state && { ...state, pasteNext: CS.pasteHook.next(), painter: CS.paint.mode(), picture: CS.pictureCommands.state() });
    }
    if (message?.cs === "painted") {
      CS.paint.receive(message.format);
      return Promise.resolve(true);
    }
    if (message?.cs === "popup-closed") return Promise.resolve(CS.paint.popupClosed());
    if (message?.cs === "presend") return CS.fromBackground(sender) ? CS.sendCheck.presend() : Promise.resolve(gone());
    if (Object.hasOwn(CHECK, String(message?.cs))) {
      return CS.fromOwnWindow(sender, "ui/send/send.html").then((own) => (own ? CHECK[message.cs](message) : gone()));
    }
    if (message?.cs === "focus") {
      window.focus();
      return Promise.resolve(true);
    }
    return undefined;
  });

  // The mail program's own bold, italic, underline, strikethrough, subscript and superscript, from a
  // key, its toolbar or its Format menu: on a selection the command of the add-on runs instead, as the
  // editor's one leaves text that has the format in part half done. At a caret the editor keeps them.
  const OWN = {
    formatBold: "font.bold", formatItalic: "font.italic", formatUnderline: "font.underline",
    formatStrikeThrough: "font.strike", formatSubscript: "font.sub", formatSuperscript: "font.sup",
  };
  // In a quote, a reply line, a forwarded message or a signature writers format their inline answers:
  // a selection that holds nothing else is left to the mail program's own commands.
  const inFence = (s) => Array.from({ length: s.rangeCount }, (_, i) => s.getRangeAt(i))
    .every((range) => !CS.island.own(document, range).ranges.length);
  if (first) document.addEventListener("beforeinput", (event) => {
    if (!Object.hasOwn(OWN, event.inputType) || !event.cancelable) return;
    const selection = window.getSelection();
    if (CS.commands.isPlainText() || selection.isCollapsed) return;
    if (inFence(selection)) return;
    event.preventDefault();
    // the editor takes no command while it asks
    setTimeout(() => {
      const result = CS.commands.run(OWN[event.inputType]);
      browser.runtime.sendMessage({ cs: "report", result }).catch((e) => console.error(e));
    }, 0);
  }, true);

  // Without an answer the style tells: the mail program gives the body of a plain-text window this.
  const byStyle = () => document.body?.style.whiteSpace === "pre-wrap";
  const noAnswer = new Promise((resolve) => { setTimeout(resolve, 5000); });
  Promise.race([browser.runtime.sendMessage({ cs: "hello" }), noAnswer]).catch(() => null)
    .then((answer) => {
      CS.commands.setPlainText(answer?.plainText ?? byStyle());
      if (answer?.painted) CS.paint.receive(answer.painted);
    });
})((globalThis.CS = globalThis.CS || {}));
