/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The talk of the table window with the compose tab, and what the window holds between two
// messages. The contract of the messages is in docs/table-window.md. It touches no page.

import { createCopy, refusal } from "./copy.js";
import { fontOf } from "./newtable.js";

// The error codes of the compose side, and what the window adds to them.
export const ERRORS = Object.freeze({
  "not-ready": "tableWinErrNotReady",
  "plain-text": "tableWinErrPlainText",
  "fence": "tableWinErrFence",
  "gone": "tableWinErrGone",
  "changed": "tableWinErrChanged",
  "not-applied": "tableWinErrNotApplied",
  "not-restored": "tableWinErrNotRestored",
  "too-large": "tableWinErrTooLarge",
  "too-deep": "tableWinErrTooDeep",
  "picture": "tableWinErrPicture",
  "content": "tableWinErrContent",
  "unsettled": "tableWinErrUnsettled",
  "no-answer": "tableWinErrNoAnswer",
  "hidden-style": "errorHiddenStyle",
});
// Longer than this the window waits for no answer.
export const WAIT_MS = 10000;

// detail: what the sentence names, as the picture that cannot be written back.
const failed = (error, detail) => ({ kind: "error", error: Object.hasOwn(ERRORS, error) ? error : "not-ready",
  ...(typeof detail === "string" ? { detail } : {}) });

// window: for its DOMParser. send: a message to the compose tab, resolving to the answer.
// onLate(): an answer that came after its time changed what the window knows.
export function createSession(window, send, { waitMs = WAIT_MS, onLate = () => {} } = {}) {
  let copy = null;
  let token = null;
  let mode = "none";
  let font = fontOf(null);
  let lineWidthPx = 600;
  let cell = null; // the one that was clicked or holds the caret
  let cellTo = null; // the last one, when several were selected
  let apart = null; // the cells chosen one by one that fill no rectangle, or null
  let outer = false; // the table stands in a cell of another one
  let lost = null; // "table" | "window": there is nothing any more to send to
  let known = new Map(); // which step of the copy the message had at each token

  async function ask(message) {
    try {
      const answer = await send(message);
      return answer && typeof answer.ok === "boolean" ? answer : { ok: false, error: "not-ready" };
    } catch (error) {
      console.error(error);
      return { ok: false, error: "not-ready" };
    }
  }

  // late(answer): what to do with an answer that comes after "no-answer" was said.
  async function call(message, late = null) {
    const asked = ask(message);
    let timer = null;
    const over = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, null); });
    const answer = await Promise.race([asked, over]);
    clearTimeout(timer);
    if (answer) return answer;
    if (late) {
      asked.then((found) => {
        if (!found.ok) return;
        late(found);
        onLate();
      });
    }
    return { ok: false, error: "no-answer" };
  }

  const slotOf = (at) => (Number.isInteger(at?.row) && Number.isInteger(at?.col)
    ? { row: at.row, col: at.col } : null);

  function use(answer) {
    token = typeof answer.token === "string" ? answer.token : null;
    if (answer.font) font = fontOf(answer.font);
    if (Number.isFinite(answer.lineWidthPx) && answer.lineWidthPx > 0) lineWidthPx = answer.lineWidthPx;
    outer = answer.outer === true;
    lost = null;
    cell = slotOf(answer.cell);
    cellTo = slotOf(answer.cellTo);
    apart = Array.isArray(answer.apart) ? answer.apart.map(slotOf).filter(Boolean) : null;
  }

  // The answer of a read becomes the state of the window: a copy of its table, or a new table
  // when there is none. keep: a table that cannot be opened leaves the window as it is.
  function take(answer, keep = false) {
    if (!answer.table) {
      use(answer);
      copy = null;
      mode = "new";
      return { kind: "new" };
    }
    const why = refusal(window, answer.table);
    if (why) {
      if (!keep) {
        copy = null;
        mode = "none";
      }
      return failed(why === "too-large" ? "too-large" : "gone");
    }
    use(answer);
    copy = createCopy(window, answer.table, { measured: answer.measured });
    known = new Map([[token, copy.applied]]);
    mode = "edit";
    return { kind: "edit" };
  }

  // fresh: a new table was asked for. Else the table clicked or at the caret.
  async function load({ fresh = false } = {}) {
    const answer = await call(fresh ? { cs: "tableWin.read", fresh: true } : { cs: "tableWin.read" });
    if (!answer.ok) {
      // Changes of the writer are not thrown away because the message does not answer.
      if (mode !== "edit" || !copy.dirty()) {
        copy = null;
        mode = "none";
      }
      return failed(answer.error);
    }
    return take(fresh ? { ...answer, table: null } : answer);
  }

  // Whether the caret is in a table that is not the one of this window.
  async function elsewhere() {
    const answer = await call({ cs: "tableWin.other", token });
    return answer.ok && answer.other === true;
  }

  // The table around the one that is open.
  async function loadOuter() {
    const answer = await call({ cs: "tableWin.read", token, outer: true });
    if (!answer.ok || !answer.table) return failed(answer.ok ? "gone" : answer.error);
    return take(answer, true);
  }

  // The message changed since it was read: read the same table again and offer what can be done.
  // Nothing is written without an answer of the writer.
  async function stale() {
    const again = await call({ cs: "tableWin.read", token });
    if (!again.ok || !again.table) return failed(again.ok ? "gone" : again.error);
    // After an undo in the message the changes since that state are the ones it does not have.
    if (known.has(again.was)) copy.markApplied(known.get(again.was));
    const other = copy.replayOn(again.table, { measured: again.measured });
    return {
      kind: "stale",
      sorted: copy.holdsSort(),
      // The window's changes on the table as it is now, sent at once.
      replay: other ? async () => {
        copy = other;
        use(again);
        known = new Map([[token, copy.applied]]);
        return apply();
      } : null,
      reread: () => take(again),
    };
  }

  // Sends the whole table. { kind: "done" | "removed" | "error" | "stale" }
  async function apply() {
    if (mode !== "edit") return failed("gone");
    if (!copy.dirty()) return { kind: "done", sent: false };
    if (lost) return failed("gone");
    const html = copy.html();
    const sent = copy;
    const step = copy.at();
    // The message has what was sent, now or, after "no-answer", later than that.
    const applied = (answer) => {
      if (copy !== sent) return { kind: "done", sent: true };
      if (html === "") {
        copy = null;
        token = null;
        mode = "new";
        return { kind: "removed", sent: true };
      }
      token = typeof answer.token === "string" ? answer.token : token;
      copy.markApplied(step);
      known.set(token, step);
      return { kind: "done", sent: true };
    };
    const answer = await call({ cs: "tableWin.apply", token, html }, applied);
    if (answer.ok) return applied(answer);
    return answer.error === "changed" ? stale() : failed(answer.error, answer.detail);
  }

  // The compose side says that the table is in the message again, or in another state that the
  // window knows by its token: after an undo there Apply sends what the message lost. A state it
  // does not know is read, unless the writer's changes would go: then Apply asks.
  async function found(there) {
    if (lost === "window" || mode !== "edit") return { kind: "none" };
    lost = null;
    if (known.has(there)) {
      token = there;
      copy.markApplied(known.get(there));
      return { kind: "found" };
    }
    if (copy.dirty()) return { kind: "found" };
    const answer = await call({ cs: "tableWin.read", token });
    if (!answer.ok || !answer.table) return failed(answer.ok ? "gone" : answer.error);
    return take(answer, true);
  }

  // A new table goes into the message. In "new" mode the window goes on with it when the
  // answer brings it back; a model inserted beside a table leaves the window on that table.
  async function insert(built) {
    if (lost) return failed("gone");
    const inserted = (answer) => {
      if (mode === "new" && answer.table) take(answer);
      return { kind: "done", sent: true };
    };
    const answer = await call({ cs: "tableWin.insert", html: built.html,
      token: mode === "edit" ? token : null }, inserted);
    return answer.ok ? inserted(answer) : failed(answer.error, answer.detail);
  }

  return {
    get copy() { return copy; },
    get mode() { return mode; },
    get token() { return token; },
    get outer() { return mode === "edit" && outer && !lost; },
    get lost() { return lost; },
    get context() { return { font, lineWidthPx, cell, cellTo, apart }; },
    load,
    loadOuter,
    elsewhere,
    // The compose side says that the table or its window went away. The copy stays.
    lose(what) { lost = what; },
    found,
    apply,
    insert,
    // Changes the message does not have yet.
    dirty: () => mode === "edit" && copy.dirty(),
  };
}
