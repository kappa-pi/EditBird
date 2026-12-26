/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The messages of the window to the compose tab; docs/library-window.md is their contract. The
// window serves the compose window it was opened from and no other, and closes with it. An answer
// is never thrown: what does not arrive is { ok: false, error: "not-ready" }. An insert that is not
// answered in time is "no-answer": it may still have been done.

import { entryOf } from "./model.js";

const NOT_READY = Object.freeze({ ok: false, error: "not-ready" });
// How long an answer is waited for.
const WAIT_MS = 10000;

// The answer, or late when it does not come in time.
function inTime(promise, late) {
  let timer = 0;
  const limit = new Promise((done) => { timer = setTimeout(done, WAIT_MS, late); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// windowId: the compose window the window was opened from, 0 or null for none. closed: called when
// that compose window is gone.
export async function composeLink(messenger, windowId, closed) {
  let served = windowId || null;
  const gone = () => {
    served = null;
    closed();
  };
  messenger.windows.onRemoved?.addListener((id) => {
    if (id === served) gone();
  });
  // it may have been closed before there was a listener
  if (served !== null && !await messenger.windows.get(served).catch(() => null)) gone();

  async function tab() {
    if (served === null) return null;
    const [found] = await messenger.tabs.query({ active: true, windowId: served }).catch(() => []);
    return found ?? null;
  }
  async function send(to, message, late = NOT_READY) {
    if (!to) return NOT_READY;
    try {
      const answer = await inTime(messenger.tabs.sendMessage(to.id, message), late);
      return answer !== null && typeof answer === "object" ? answer : NOT_READY;
    } catch {
      return NOT_READY;
    }
  }

  return {
    tab,
    async subject() {
      const to = await tab();
      const details = to ? await inTime(messenger.compose.getComposeDetails(to.id).catch(() => null), null) : null;
      return details ? details.subject ?? "" : null;
    },
    selection: async () => send(await tab(), { cs: "block.selection" }),
    context: async () => send(await tab(), { cs: "block.context" }),
    insert: async ({ html, text, token }) => send(await tab(), { cs: "block.insert", html, text, token },
      { ok: false, error: "no-answer" }),
    // Gives the keyboard back to the message.
    async focus() {
      const to = await tab();
      if (!to) return;
      await messenger.windows.update(to.windowId, { focused: true }).catch(() => null);
      await send(to, { cs: "focus" });
    },
  };
}

const ERRORS = {
  "not-ready": "libraryWinMsgNotReady", "no-answer": "libraryWinMsgNoAnswer", "no-selection": "libraryWinMsgNoSelection", "plain-text": "libraryWinMsgPlainText",
  "hidden-style": "errorHiddenStyle", "too-large": "libraryWinErrTooBig", "fence": "libraryWinMsgFence", "not-applied": "libraryWinMsgNotApplied",
  "not-restored": "libraryWinMsgNotRestored", "bad-argument": "libraryWinMsgNotApplied",
};
// The name of the sentence for an error answer.
export const answerError = (answer) => entryOf(ERRORS, answer?.error) ?? "libraryWinMsgFailed";
