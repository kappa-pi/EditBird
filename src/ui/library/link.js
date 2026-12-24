/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The messages of the window to the compose tab; docs/library-window.md is their contract. The
// window follows the compose window that had the focus last, as the pinned panel does. An answer
// is never thrown: what does not arrive is { ok: false, error: "not-ready" }. An insert that is not
// answered in time is "no-answer": it may still have been done.

import { follower } from "../shared/view.js";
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

export async function composeLink(messenger, windowId) {
  const open = async () => (await messenger.windows.getAll({ windowTypes: ["messageCompose"] }))
    .filter((w) => w.type === "messageCompose");
  const listeners = [];
  const changed = () => listeners.forEach((listen) => listen());
  const all = await open().catch(() => []);
  const windows = follower(all.map((w) => w.id));
  const first = all.find((w) => w.id === windowId) ?? all.find((w) => w.focused);
  if (first) windows.focus(first.id);

  messenger.windows.onFocusChanged?.addListener(async (id) => {
    const w = await messenger.windows.get(id).catch(() => null);
    if (w?.type !== "messageCompose" || id === windows.current()) return;
    windows.focus(id);
    changed();
  });
  messenger.windows.onRemoved?.addListener((id) => {
    const served = id === windows.current();
    windows.remove(id);
    if (served) changed();
  });

  async function tab() {
    const current = windows.current();
    if (current === null) return null;
    const [found] = await messenger.tabs.query({ active: true, windowId: current }).catch(() => []);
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
    onChange: (listen) => listeners.push(listen),
    async subject() {
      const to = await tab();
      const details = to ? await inTime(messenger.compose.getComposeDetails(to.id).catch(() => null), null) : null;
      return details ? details.subject ?? "" : null;
    },
    selection: async () => send(await tab(), { cs: "block.selection" }),
    // The answer with the tab it came from.
    async context() {
      const to = await tab();
      return { ...(await send(to, { cs: "block.context" })), tabId: to?.id ?? null };
    },
    // Another message than the one the fields were filled from counts as changed.
    async insert({ html, text, token, tabId }) {
      const to = await tab();
      if (to && to.id !== tabId) return { ok: false, error: "changed" };
      return send(to, { cs: "block.insert", html, text, token }, { ok: false, error: "no-answer" });
    },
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
  "too-large": "libraryWinErrTooBig", "fence": "libraryWinMsgFence", "not-applied": "libraryWinMsgNotApplied",
  "not-restored": "libraryWinMsgNotRestored", "bad-argument": "libraryWinMsgNotApplied",
};
// The name of the sentence for an error answer.
export const answerError = (answer) => entryOf(ERRORS, answer?.error) ?? "libraryWinMsgFailed";
