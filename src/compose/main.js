/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Compose script entry point: answers the messages of the other parts of the add-on.
//   {cs: "run", id, args}  runs a command and answers {ok, steps, notice, error}
//   {cs: "state"}          answers the formatting at the selection
// and asks the background page once, {cs: "hello"}, whether this window writes plain text.
(function (CS) {
  "use strict";
  if (typeof browser === "undefined" || !browser.runtime?.onMessage) return;
  browser.runtime.onMessage.addListener((message) => {
    if (message?.cs === "run") return Promise.resolve(CS.commands.run(message.id, message.args));
    if (message?.cs === "state") return Promise.resolve(CS.state.read());
    return undefined;
  });

  // Without an answer the style tells: the mail program gives the body of a plain-text window this.
  const byStyle = () => document.body?.style.whiteSpace === "pre-wrap";
  const noAnswer = new Promise((resolve) => { setTimeout(resolve, 5000); });
  Promise.race([browser.runtime.sendMessage({ cs: "hello" }), noAnswer]).catch(() => null)
    .then((answer) => CS.commands.setPlainText(answer?.plainText ?? byStyle()));
})((globalThis.CS = globalThis.CS || {}));
