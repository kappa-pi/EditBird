/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the window "Check for Outlook" decides: how an answer of the compose tab is read, what is
// listed in which order, which sentence says what, and the talk with the tab. No page is needed.
// The messages and their answers are in docs/check-window.md.

// Heaviest first.
export const WEIGHTS = Object.freeze(["lost", "gmail", "outlook", "note"]);
const WEIGHT_KEYS = {
  lost: "checkReportWeightLost", gmail: "checkReportWeightGmail", outlook: "checkReportWeightOutlook",
  note: "checkReportWeightNote", signature: "checkReportSignature",
};
// Findings that are listed at most; the rest is only counted.
export const SHOWN_MOST = 500;
export const WAIT_MS = 10000;
export const WAIT_ALL_MS = 30000;
const SUB_MOST = 200;
// Why a finding that could be fixed elsewhere has no fix here.
const NO_FIX_KEYS = { body: "checkWinNoFixBody", fenced: "checkWinNoFixFenced", stays: "checkWinNoFixStays" };

const isObject = (value) => Object.prototype.toString.call(value) === "[object Object]";
const whole = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);
const textOf = (value) => (typeof value === "string" || Number.isFinite(value) ? String(value).slice(0, SUB_MOST) : "");

function itemOf(raw, index) {
  const fenced = raw.fenced === true;
  const fixable = !fenced && isObject(raw.fix);
  return {
    index,
    id: typeof raw.id === "string" && /^[a-z0-9-]{1,40}$/.test(raw.id) ? raw.id : "",
    weight: WEIGHTS.includes(raw.weight) ? raw.weight : "outlook",
    key: typeof raw.key === "string" && /^checkReport[A-Za-z0-9]{1,60}$/.test(raw.key) ? raw.key : "",
    subs: Array.isArray(raw.subs) ? Array.from(raw.subs.slice(0, 9), textOf) : [],
    fenced,
    fixable,
    noFix: !fenced && !fixable && typeof raw.noFix === "string" && Object.hasOwn(NO_FIX_KEYS, raw.noFix) ? raw.noFix : null,
    needs: fixable && typeof raw.fix.needs === "string" ? raw.fix.needs : null,
  };
}

// The report of an answer {ok, token, items, counts}, or null for an answer that is none. index is
// the place of an item in the answer, which is what the compose tab knows it by.
export function readReport(answer) {
  if (!isObject(answer) || answer.ok === false || !Array.isArray(answer.items)) return null;
  const { token } = answer;
  if (!(typeof token === "string" && token !== "") && !Number.isFinite(token)) return null;
  const items = [];
  for (let index = 0; index < answer.items.length; index += 1) {
    if (isObject(answer.items[index])) items.push(itemOf(answer.items[index], index));
  }
  const counts = isObject(answer.counts) ? answer.counts : {};
  return {
    token,
    items,
    fenced: whole(counts.fenced) ?? 0,
    bytes: whole(counts.bytes),
    gmailClip: whole(counts.gmailClip),
  };
}

// The findings of the writer by weight, then those of the signature.
export function groupsOf(report, most = SHOWN_MOST) {
  const groups = [];
  let room = most, more = 0;
  for (const name of [...WEIGHTS, "signature"]) {
    const found = report.items.filter((item) => (name === "signature"
      ? item.fenced : !item.fenced && item.weight === name));
    if (found.length === 0) continue;
    const entries = found.slice(0, room);
    room -= entries.length;
    more += found.length - entries.length;
    // A group with no room left is named too: the writer is told what is not listed.
    groups.push({ name, key: WEIGHT_KEYS[name], total: found.length, entries });
  }
  return { groups, more };
}

// The items in the order they are listed in.
export const listed = (report) => groupsOf(report).groups.flatMap((group) => group.entries);

// How many findings with a fix are of the kind of this one; none for a kind that is drawn, one picture
// at a time, or that changes quoted text.
export const sameKind = (report, item) => (item.id === "" || item.needs === "drawn" || item.needs === "quote"
  ? 0 : report.items.filter((other) => other.fixable && other.id === item.id).length);
// How many findings have a fix that needs no measurement.
export const plainFixes = (report) => report.items.filter((item) => item.fixable && item.needs === null).length;

// The summary line, as [name of the message, ...substitutions] and the labels to put into them.
export function summaryOf(report) {
  const out = { found: report.items.length, weights: [], signature: 0, size: null };
  for (const weight of WEIGHTS) {
    const count = report.items.filter((item) => !item.fenced && item.weight === weight).length;
    if (count > 0) out.weights.push({ key: WEIGHT_KEYS[weight], count });
  }
  // Those of the signature are counted on their own, as they are listed.
  out.signature = report.items.filter((item) => item.fenced).length;
  if (report.bytes !== null && report.gmailClip) {
    out.size = ["checkWinSize", Math.ceil(report.bytes / 1024), Math.round(report.gmailClip / 1024)];
  }
  return out;
}

// The sentence of a finding, and why it has no fix where that is known. msg: the lookup of the
// texts, "" for a name it does not know.
export function sentenceOf(item, msg) {
  const said = (item.key && msg(item.key, ...item.subs)) || msg("checkWinUnknown");
  return item.noFix ? `${said} ${msg(NO_FIX_KEYS[item.noFix])}` : said;
}

// What is said after a fix.
function fixedNotice({ fixed, left, steps }) {
  const refused = whole(left) ?? 0, undo = whole(steps) ?? 1;
  if (refused > 0) {
    const counts = [whole(fixed) ?? 0, refused];
    return undo > 1 ? ["checkWinFixedSomeSteps", ...counts, undo] : ["checkWinFixedSome", ...counts];
  }
  return undo > 1 ? ["checkWinFixedSteps", undo] : ["checkWinFixed"];
}

const ERRORS = {
  "changed": "checkWinChanged", "gone": "checkWinGone", "refused": "checkReportFixRefused",
  "not-ready": "checkWinNotReady", "plain-text": "checkWinPlainText", "not-applied": "checkWinNotApplied",
  "not-restored": "checkWinNotRestored", "no-answer": "checkWinNoAnswer", "too-large": "checkWinTooLarge",
  "hidden-style": "errorHiddenStyle",
};
const REFUSALS = new Set(["checkReportFixStale", "checkReportFixMeasure", "checkReportFixRefused"]);

// The sentence for a refusal of the compose tab.
export function errorOf(answer) {
  if (answer?.error === "refused" && REFUSALS.has(answer.key)) return [answer.key];
  const error = typeof answer?.error === "string" ? answer.error : "";
  return [Object.hasOwn(ERRORS, error) ? ERRORS[error] : "checkWinFailed"];
}

// send: a message to the compose tab. The answer is always an object; one that comes too late or
// a second time is dropped.
export function asker(send) {
  return async (message, wait = WAIT_MS) => {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: "no-answer" }), wait);
    });
    const sent = new Promise((resolve) => resolve(send(message))).then(
      (answer) => (answer === undefined || answer === null ? { ok: false, error: "not-ready" } : answer),
      () => ({ ok: false, error: "gone" }));
    const answer = await Promise.race([sent, late]);
    clearTimeout(timer);
    return isObject(answer) ? answer : { ok: false, error: "failed" };
  };
}

// The window's state and what can be done with it. One request is out at a time: what is asked for
// meanwhile is not done. onChange is told the state after every step. draw: makes of the answer to
// checkWin.picture what a fix that needs "drawn" takes.
export function createSession({ send, draw, onChange = () => {}, wait = WAIT_MS, waitAll = WAIT_ALL_MS }) {
  const ask = asker(send);
  const state = {
    report: null,
    busy: false,
    notice: null, // [name of the message, ...substitutions]
    // {op, index, possible, unseen}: the message changed, and the writer is asked; unseen is how
    // many findings would be fixed that he has not seen. quote: nothing changed, the fix would change
    // quoted text
    ask: null,
    focusAt: null, // the place in the list that gets the keyboard
  };
  let again = false;

  const tell = () => onChange(state);
  const placeOf = (index) => {
    const at = state.report ? listed(state.report).findIndex((item) => item.index === index) : -1;
    return at < 0 ? null : at;
  };
  const itemAt = (index) => state.report?.items.find((item) => item.index === index);

  async function load(notice) {
    const answer = await ask({ cs: "checkWin.read" }, wait);
    const report = answer.ok === false ? null : readReport(answer);
    if (report) {
      state.report = report;
      state.notice = notice;
    } else {
      state.notice = answer.ok === false ? errorOf(answer) : ["checkWinFailed"];
      // What is listed cannot be acted on any more.
      if (["gone", "plain-text", "not-ready", "too-large"].includes(answer.error)) state.report = null;
    }
  }

  // Runs one piece of work at a time.
  async function alone(work) {
    if (state.busy) return false;
    state.busy = true;
    state.focusAt = null;
    try {
      tell();
      await work();
    } catch {
      state.notice = ["checkWinFailed"];
    } finally {
      state.busy = false;
    }
    try {
      tell();
    } catch (e) {
      console.error(e);
    }
    if (again) {
      again = false;
      await read();
    }
    return true;
  }

  function read() {
    return alone(async () => {
      state.ask = null;
      state.notice = null;
      await load(null);
    });
  }

  // op: "show" one place, "fix" one finding, "fixAll" its kind, or all that need no measurement
  // (index null). force: the writer asked for it although the message changed. isAgreed: he was asked
  // about the quoted text.
  function act(op, index, force, isAgreed = force) {
    if (!state.report || state.busy || (state.ask && !isAgreed)) return Promise.resolve(false);
    // Only "Fix all" can be asked for without a finding.
    if (index === null && op !== "fixAll") return Promise.resolve(false);
    const item = index === null ? null : itemAt(index);
    if (index !== null && !item) return Promise.resolve(false);
    if (op === "fix" && !item.fixable) return Promise.resolve(false);
    if (op === "fixAll" && (item ? sameKind(state.report, item) === 0 : plainFixes(state.report) === 0)) {
      return Promise.resolve(false);
    }
    if (op === "fix" && item.needs === "quote" && !isAgreed) {
      state.ask = { op, index, possible: true, unseen: 0, quote: true };
      state.notice = null;
      tell();
      return Promise.resolve(true);
    }
    const place = item ? placeOf(index) : 0;
    return alone(async () => {
      state.ask = null;
      state.notice = null;
      const message = { cs: `checkWin.${op}`, token: state.report.token };
      if (index !== null) message.index = index;
      if (force) message.force = true;
      const picture = op === "fix" && item.needs === "drawn"
        ? await ask({ cs: "checkWin.picture", token: message.token, index }, wait) : null;
      if (picture?.ok === true) {
        message.drawn = await draw(picture).catch((e) => {
          console.error(e);
          return null;
        });
      }
      const answer = picture && picture.ok !== true ? picture : await ask(message, op === "fixAll" ? waitAll : wait);
      // A report that does not say "ok" is one all the same.
      if (answer.ok === true || (answer.ok === undefined && op !== "show" && readReport(answer))) {
        if (op === "show") {
          state.notice = ["checkWinShown"];
          return;
        }
        const notice = fixedNotice(answer);
        const report = readReport(answer);
        if (report) {
          state.report = report;
          state.notice = notice;
        } else await load(notice);
        state.focusAt = place;
        return;
      }
      if (answer.error === "changed") {
        const possible = answer.possible === true;
        state.ask = { op, index, possible, unseen: possible ? whole(answer.unseen) ?? 0 : 0 };
        return;
      }
      state.notice = errorOf(answer);
      const listedBefore = state.report;
      if (answer.error === "gone" && op !== "show") state.report = null;
      else if (answer.error === "plain-text") state.report = null;
      else if (answer.error === "not-restored") await load(state.notice);
      // The keyboard stays on its button unless the list was drawn again.
      if (state.report !== listedBefore) state.focusAt = place;
    });
  }

  return {
    state,
    read,
    // Asked for from outside: after what is running, if something is.
    refresh() {
      if (!state.busy) return read();
      again = true;
      return Promise.resolve(false);
    },
    show: (index) => act("show", index, false),
    fix: (index) => act("fix", index, false),
    fixAll: (index = null) => act("fixAll", index, false),
    // The answers to the question.
    applyNow() {
      const asked = state.ask;
      return asked?.possible ? act(asked.op, asked.index, !asked.quote, true) : Promise.resolve(false);
    },
    cancel() {
      if (!state.ask || state.busy) return false;
      state.focusAt = state.ask.index === null ? 0 : placeOf(state.ask.index);
      state.notice = state.ask.quote ? null : ["checkWinChanged"];
      state.ask = null;
      tell();
      return true;
    },
  };
}
