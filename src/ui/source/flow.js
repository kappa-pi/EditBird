/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the source window does: read, check, apply, close. It reaches the message only through
// `send`, which takes {cs: "source.read"} and {cs: "source.apply"} to the compose tab
// (docs/source-view.md of the engine, docs/source-window.md of this page).
//
//   CS      the engine; window: whose document cleans and parses
//   editor  {getText, setText, setReadOnly, position, goTo, reveal}
//   send    message -> promise of the answer
//   ask     question -> promise of the choice
//   ui      {say(list of [name, ...]), report({problems, removed, lint}), parts(list, scope),
//            scope(value), working(on), ready(on, gone), keep(text)}; endQuestion() gives an open question
//            the answer that loses nothing
//   close   closes the window
//   wait    how long an answer may take, in ms

import { errorName, partName, readAnswer, tooLarge } from "./model.js";

export const BIG = 20000; // characters from which work is announced before it starts
export const SLOW_MS = 300;
export const WAIT_MS = 120000;
const KEPT_IDS = 1000001; // folds of a text that was kept get numbers from here on

const NOTHING = { problems: [], removed: [], lint: [] };
const LATE = { ok: false, error: "late" }, STOPPED = { ok: false, error: "stopped" }, GONE = { ok: false, error: "gone" };

export function createFlow({ CS, window, editor, send, ask, ui, close, wait = WAIT_MS }) {
  let data = null; // of the last read: {scope, text, baseline, folds, parts, token, addresses, model}
  let busy = false;
  let stop = null; // ends the wait for an answer
  let gone = false, closed = false; // the compose window; this window
  let kept = "", keptFolds = []; // edited text of a part that could not be applied, and its folded values

  const edited = () => !!data && editor.getText() !== data.baseline;
  const dirty = () => edited() || kept !== "";
  const live = () => !!data && data.token !== null && !gone;
  const folds = () => [...data.folds, ...keptFolds];
  const leave = () => {
    closed = true;
    close();
  };

  // An answer that takes long is announced; one that never comes ends after a while.
  async function call(message) {
    const working = window.setTimeout(() => ui.working(true), SLOW_MS);
    let limit = null;
    const ended = new Promise((done) => {
      stop = done;
      limit = window.setTimeout(() => done(LATE), wait);
    });
    try {
      const answered = Promise.resolve().then(() => send(message)).catch(() => null).then((answer) => readAnswer(answer, message));
      return await Promise.race([answered, ended]);
    } finally {
      stop = null;
      window.clearTimeout(limit);
      window.clearTimeout(working);
      ui.working(false);
    }
  }

  // The compose window is gone: this one closes when it holds nothing, else it keeps the text to copy.
  function settle() {
    if (!dirty()) {
      leave();
      return;
    }
    editor.setReadOnly(true);
    if (data) ui.scope(data.scope);
    ui.ready(false, true);
    ui.say([["sourceWinComposeGone"]]);
  }

  // One action at a time; while it runs the text cannot change.
  async function act(fn, always) {
    if (busy) return "busy";
    if (gone && !always) return "gone";
    busy = true;
    editor.setReadOnly(true);
    try {
      return await fn();
    } catch (error) {
      console.error(error);
      ui.say([["sourceWinErrorFailed"]]);
      return "failed";
    } finally {
      ui.working(false);
      editor.setReadOnly(!live());
      busy = false;
      if (gone && !closed) settle();
    }
  }
  // Before work on a long text, which holds up the page, the window shows that it works.
  async function announce(size) {
    if (size <= BIG) return;
    ui.working(true);
    await new Promise((done) => window.setTimeout(done, 30));
  }

  // One sentence. An answer that cannot be used leaves nothing to go on with but a new read.
  function sayError(answer, reading) {
    if (answer.error === "bad-answer") {
      if (data) data.token = null;
      ui.ready(false);
    }
    if (answer.where?.excerpt && ["not-applied", "refused"].includes(answer.error)) {
      ui.say([["sourceWinErrorNotAppliedAt", { key: partName(answer.where) }, answer.where.excerpt]]);
      return;
    }
    if (answer.size !== undefined) {
      ui.say([[errorName(answer.error), answer.size, answer.limit]]);
      return;
    }
    const large = answer.problems?.map((p) => tooLarge(p.message)).find(Boolean) ?? "sourceWinTooLimits";
    ui.say([answer.error === "too-large"
      ? [reading ? "sourceWinTooLargeRead" : "sourceWinProblemTooLarge", { key: large }] : [errorName(answer.error)]]);
  }

  // Whether the field was set anew. A text that is the field's already stays, with the field's own undo.
  function adopt(answer, scope) {
    const fresh = !data || editor.getText() !== answer.text;
    data = {
      scope, text: answer.text, baseline: answer.text, folds: answer.folds, parts: answer.parts, token: answer.token,
      addresses: answer.addresses, model: null,
    };
    if (fresh) {
      editor.setText(data.text);
      data.baseline = editor.getText(); // as the field holds it
    }
    ui.scope(scope);
    ui.parts(data.parts, scope);
    ui.report(NOTHING);
    ui.ready(data.token !== null);
    return fresh;
  }

  async function read(scope, said = []) {
    const answer = await call({ cs: "source.read", scope });
    if (!answer.ok) {
      sayError(answer, true);
      ui.scope(data ? data.scope : scope);
      if (!data) ui.ready(false);
      return answer.error === "no-own" ? "no-own" : "failed";
    }
    await announce(answer.text.length);
    ui.say(said);
    adopt(answer, scope);
    if (answer.at !== undefined) editor.reveal?.(answer.at);
    return "read";
  }

  // The message as far as the window has it: the text that was read, as nodes of a document of its
  // own. The engine compares the edited text with it, so only what was edited is cleaned and listed.
  function model() {
    if (data.model) return data.model;
    const made = CS.source.fromText(data.baseline, data.folds, window.document);
    if (!made.nodes) return null;
    const body = window.document.implementation.createHTMLDocument("").body;
    body.append(...made.nodes.map((node) => body.ownerDocument.importNode(node, true)));
    data.model = body;
    return body;
  }

  // CS.source.prepare on that copy.
  function prepare(text) {
    const root = model();
    if (!root) return { problems: [{ line: 0, column: 0, message: "the part of the message to change is missing" }], removed: [], lint: [], change: null };
    const run = { first: root.firstChild, last: root.lastChild };
    const known = new Set([...data.addresses, ...folds().map((f) => f.value)]);
    return CS.source.prepare(text, folds(), { window, root, run, known });
  }

  // What the pane under the editor shows for the text as it is now. It runs at once.
  function check() {
    if (!live()) return null;
    const text = editor.getText();
    const result = text === data.baseline ? { ...NOTHING, change: null } : prepare(text);
    ui.report(result);
    return result;
  }

  async function question(text, content) {
    const choice = await ask(content);
    if (choice && typeof choice === "object" && choice.goto) return { ...choice, text };
    return choice;
  }

  async function applyNow() {
    if (!data) return "failed";
    const text = editor.getText();
    if (text === data.baseline) {
      ui.say([["sourceWinNothing"]]);
      return "nothing";
    }
    if (data.token === null) {
      ui.say([["sourceWinGone"]]);
      return "failed";
    }
    await announce(text.length);
    const result = prepare(text);
    ui.report(result);
    if (result.problems.length) {
      ui.say([["sourceWinHasProblems"]]);
      return "problems";
    }
    if (!result.change && !result.removed.length) {
      ui.say([["sourceWinNothing"]]);
      return "nothing";
    }
    ui.working(false);
    // the engine replaces a block whose only new things are removed again by the block as it is
    const change = result.change ?? [];
    const idle = change.every((e) => (e.kind === "own" || e.kind === "fence")
      && CS.source.same(CS.island.run(e.first, e.last), e.nodes));
    const fence = idle ? [] : change.filter((e) => e.kind === "fence").map((e) => e.part);
    // what stood there before the edit is shown in the pane and not asked about
    const errors = idle ? [] : result.lint.filter((f) => f.severity === "error" && f.added);
    const agreed = { removed: result.removed.length > 0, fence: fence.length > 0 };
    if (agreed.removed || agreed.fence || errors.length) {
      const choice = await question(text, { kind: "apply", removed: result.removed, fence, lint: errors, steps: change.length });
      if (choice !== "apply") return choice?.goto ? choice : "back";
    }
    if (gone) return "gone";
    if (!idle) return post(text, agreed, result.lint.filter((f) => f.rule === "closed-tag"));
    // what was agreed to be removed is all that was new: the text goes back to the message's
    if (agreed.removed) {
      editor.setText(data.baseline);
      ui.report(NOTHING);
    }
    ui.say([["sourceWinNothing"]]);
    return "nothing";
  }

  // closed: tags that the text left open. What was done about them is said after Apply as well.
  async function post(text, agreed, closed) {
    const answer = await call({ cs: "source.apply", scope: data.scope, token: data.token, text, folds: folds(), agreed });
    if (answer.ok) {
      const caret = editor.position();
      const fresh = adopt(answer, data.scope);
      if (fresh && data.token !== null) editor.goTo(caret.line, caret.column);
      const { steps } = answer;
      if (data.token === null) ui.say([["sourceWinGone"]]);
      else if (!steps) ui.say([["sourceWinNothing"]]);
      else ui.say([steps > 1 ? ["sourceWinAppliedSteps", steps] : ["sourceWinApplied"]]);
      if (closed.length) ui.report({ ...NOTHING, lint: closed.map((f) => ({ ...f, done: true })) });
      return steps ? "applied" : "nothing";
    }
    if (answer === GONE) return "gone";
    if (answer.error === "changed") return stale();
    // the compose side found more to ask about than the copy of this window showed
    if ((answer.error === "removed" && !agreed.removed) || (answer.error === "fence" && !agreed.fence)) {
      const what = answer.error;
      const choice = await question(text, {
        kind: "apply", removed: what === "removed" ? answer.removed ?? [] : [],
        fence: what === "fence" ? answer.fence ?? [] : [], lint: [],
      });
      if (choice !== "apply") return choice?.goto ? choice : "back";
      if (gone) return "gone";
      return post(text, { ...agreed, [what]: true }, closed);
    }
    if (answer.error === "problems") {
      ui.report({ ...NOTHING, problems: answer.problems ?? [] });
      ui.say([["sourceWinHasProblems"]]);
      return "problems";
    }
    sayError(answer, false);
    if (answer.steps > 0) {
      // part of it is in the message: what the window read does not hold any more
      data.token = null;
      ui.ready(false);
      ui.say([["sourceWinPartial", answer.steps]]);
    }
    return "failed";
  }

  const sameFolds = (a, b) => a.length === b.length && a.every((f, i) => f.standIn === b[i].standIn && f.value === b[i].value);

  // The edited text goes to the field below the editor. Its stand-ins get numbers of their own, so that
  // a piece copied back brings the value it had, whatever was read since.
  function keep(text) {
    let out = text;
    for (const f of data.folds) {
      if (!out.includes(f.standIn)) continue;
      const id = KEPT_IDS + keptFolds.length;
      const standIn = f.standIn.replace(`[fold ${f.id},`, `[fold ${id},`);
      out = out.replaceAll(f.standIn, () => standIn);
      keptFolds.push({ id, standIn, value: f.value });
    }
    kept = kept ? `${kept}\n\n${out}` : out;
    ui.keep(kept);
  }

  // The message changed since the window read it. Nothing has been applied.
  async function stale() {
    const now = await call({ cs: "source.read", scope: data.scope, token: data.token });
    if (now === GONE) return "gone";
    if (!now.ok) {
      sayError(now, true);
      return "failed";
    }
    // Only the compose side can tell that it is the part the text was read from: another part may
    // read the same. When it is, and it is as it was, the change can go to the new state.
    const other = now.part !== "same-part";
    const same = !other && now.text === data.text && sameFolds(now.folds, data.folds);
    const choice = await ask({ kind: "stale", same, other });
    if (gone) return "gone";
    if (choice === "apply" && same) {
      Object.assign(data, { token: now.token, addresses: now.addresses, parts: now.parts });
      ui.parts(data.parts, data.scope);
      return applyNow();
    }
    if (choice === "read") {
      keep(editor.getText());
      adopt(now, data.scope);
      ui.say([["sourceWinKeptSaid"]]);
      return "read";
    }
    ui.say([["sourceWinStaleKept"]]);
    return "back";
  }

  // all: the kept text goes as well, not only what is edited in the editor
  const discard = async (all) => !(all ? dirty() : edited())
    || (await ask({ kind: "discard", edited: edited(), kept: !!all && kept !== "" })) === "discard";

  // A "go to" of a question is done after the text can be edited again.
  async function apply() {
    const result = await act(applyNow);
    if (result && typeof result === "object") {
      editor.goTo(result.goto.line, result.goto.column);
      return "back";
    }
    return result;
  }

  const cancel = () => act(async () => {
    if (!(await discard(true))) return "back";
    leave();
    return "closed";
  }, true);

  return {
    // a message without own text opens whole
    start: () => act(async () => {
      const result = await read("own");
      return result === "no-own" ? read("whole", [["sourceWinNoOwnWhole"]]) : result;
    }),
    setScope: (scope) => act(async () => {
      if (data && scope === data.scope) return "read";
      if (!(await discard())) {
        ui.scope(data.scope);
        return "back";
      }
      return read(scope);
    }),
    readAgain: () => act(async () => ((await discard()) ? read(data?.scope ?? "own") : "back")),
    check,
    // the same, asked for: a long text is announced first
    checkNow: () => act(async () => {
      await announce(editor.getText().length);
      return check();
    }),
    apply,
    async ok() {
      const result = await apply();
      if ((result === "applied" || result === "nothing") && !closed) await cancel();
      return result;
    },
    // While an answer is waited for, Cancel ends the wait and nothing else.
    cancel() {
      if (!stop) return cancel();
      stop(STOPPED);
      return Promise.resolve("stopped");
    },
    composeGone() {
      if (gone) return;
      gone = true;
      stop?.(GONE);
      ui.endQuestion?.();
      if (!busy) settle();
    },
    dropKept() {
      kept = "";
      ui.keep("");
    },
    dirty,
    live,
    busy: () => busy,
    data: () => data,
  };
}
