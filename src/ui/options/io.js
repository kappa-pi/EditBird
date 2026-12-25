/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The section "Export and import settings" of the options page: CS.optionsIo.mount(element, env).
// Every rule about a file is that of CS.settingsIo (docs/settings-io.md); this module shows what it
// says and writes only what it answers, and only after "Import".
// Needs, as classic scripts before it: engine/css-text.js, output-rules.js, style.js,
// para.js, table-model.js, table.js, table-style.js, table-models.js, picture.js, blocks.js and
// ui/shared/settings-io.js.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";

const CS = (globalThis.CS = globalThis.CS || {});

const PART_KEYS = {
  settings: "settingsIoPartSettings", styles: "settingsIoPartStyles", tableStyles: "settingsIoPartTableStyles",
  tables: "settingsIoPartTables", borderStyles: "settingsIoPartBorderStyles", blocks: "settingsIoPartBlocks",
};
const MODES = [["merge", "settingsIoModeMerge"], ["replace", "settingsIoModeReplace"], ["skip", "settingsIoModeSkip"]];
const CHOICES = [["keep", "settingsIoSameKeep"], ["replace", "settingsIoSameReplace"], ["both", "settingsIoSameBoth"]];
const VALIDATORS = { settings: validSettings };
const REFUSED_KEYS = {
  "invalid": "optionsIoRefusedInvalid", "same-id": "optionsIoRefusedSameId", "not-read": "optionsIoRefusedNotRead",
  "no-room": "optionsIoRefusedNoRoom", "option": "optionsIoRefusedOption",
};
const WORKING_MS = 300;
// A character of a file takes three bytes at most.
const BYTES_PER_CHAR = 3;
// From this many characters on, the work is taken to need more than 300 ms.
const HEAVY_CHARS = 1000000;

// ---- what is decided -----------------------------------------------------------

// compose-studio-settings-2026-12-24.json, by the local date.
function fileName(date) {
  const two = (n) => String(n).padStart(2, "0");
  return `compose-studio-settings-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.json`;
}

// The file of the chosen parts, what is in it and what could be in it.
function exportOf(snapshot, chosen, defaults) {
  const parts = Object.fromEntries(CS.settingsIo.PARTS.map((part) => [part, chosen?.[part] !== false]));
  const { json, counts } = CS.settingsIo.exportAll(snapshot, { parts, validators: VALIDATORS, defaults });
  const held = CS.settingsIo.PARTS.filter((part) => counts[part]);
  return { json, counts, held };
}

// What an import of this file would do now. choices: a Map of "part:index" to the answer for an
// entry of the same name; an entry without one is "keep", which keeps the writer's.
function dryRun(text, snapshot, { modes, choices, window, defaults } = {}) {
  return CS.settingsIo.importAll(text, snapshot, {
    mode: modes ?? {},
    sameName: (part, name, conflict) => choices?.get(`${part}:${conflict.index}`) ?? "keep",
    validators: VALIDATORS,
    window,
    defaults,
  });
}

const sameStored = (a, b, parts) => parts.every((part) => JSON.stringify(a?.[part]) === JSON.stringify(b?.[part]));

// The sentences about one part of a report, each [name of the message, ...substitutions].
function linesOf(found) {
  // Each entry that is left out, by its name and the reason.
  const refused = (found.refused ?? []).map(({ name, reason }) => [
    REFUSED_KEYS[reason] ?? "optionsIoRefusedInvalid", name || { key: "optionsIoRefusedUnnamed" }]);
  if (found.error) return [[found.key, ...(found.subs ?? [])], ...refused];
  if (found.mode === "skip") return [["settingsIoModeSkip"]];
  const lines = [["settingsIoPartResult", found.added, found.replaced, found.kept, found.dropped]];
  const counted = (count, key) => { if (count > 0) lines.push([key, count]); };
  counted(found.same, "settingsIoSame");
  counted(found.removed, "settingsIoRemoved");
  counted(found.unreadable, "settingsIoUnreadable");
  counted(found.fields, "settingsIoFields");
  counted(found.repaired, "settingsIoRepaired");
  if (found.dropped > 0) lines.push(["optionsIoRefused"]);
  lines.push(...refused);
  const unnamed = (found.dropped ?? 0) - (found.refused ?? []).filter((r) => r.reason !== "option").length;
  if (unnamed > 0 && refused.length > 0) lines.push(["optionsIoRefusedMore", unnamed]);
  counted(found.changed, "settingsIoChanged");
  for (const { name, fields } of found.lost) {
    if (fields.includes("shortName")) lines.push(["settingsIoLostShortName", name]);
    if (fields.includes("key")) lines.push(["settingsIoLostKey", name]);
  }
  return lines;
}

// The state of the section and what can be done with it.
function createTransfer({ storage, download, pickFile, now = () => new Date(), window, defaults, applied, onChange }) {
  const state = {
    busy: false,
    heavy: false, // the work will take long: said at once
    status: [], // sentences, each [name of the message, ...substitutions]
    counts: {}, // the entries of every part that there is to export
    view: "idle", // "idle", "preview" (a file is read, nothing is written) or "done"
    preview: null, // {name, report, conflicts, modes, choices, touched}
    result: null, // the report of the import that was made
  };
  let held = null; // {text, snapshot} of the file in the preview
  let due = null;

  const tell = () => onChange?.(state);
  const paint = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  // Reading and checking much text blocks the page, so that no timer can say "working" meanwhile:
  // it is said, and drawn, before.
  const heavy = async (chars) => {
    if (chars <= HEAVY_CHARS) return;
    state.heavy = true;
    tell();
    await paint(50);
  };

  async function alone(work) {
    if (state.busy) return false;
    state.busy = true;
    state.status = [];
    try {
      tell();
      await paint();
      await work();
    } catch {
      state.status = [["optionsIoFailed"]];
    } finally {
      state.busy = false;
      state.heavy = false;
    }
    try {
      tell();
    } catch (e) {
      console.error(e);
    }
    return true;
  }

  const stored = async () => {
    try {
      return (await storage.get()) ?? {};
    } catch {
      state.status = [["optionsIoReadFailed"]];
      return null;
    }
  };

  const refresh = () => alone(async () => {
    const snapshot = await stored();
    if (snapshot) state.counts = exportOf(snapshot, {}, defaults).counts;
  });

  // chosen: { part: false } leaves a part out.
  const exportNow = (chosen) => alone(async () => {
    const snapshot = await stored();
    if (!snapshot) return;
    const blocks = snapshot.blocks?.blocks;
    await heavy(Array.isArray(blocks) ? blocks.reduce((sum, b) => sum + (b?.html?.length ?? 0), 0) : 0);
    const { json, counts, held: parts } = exportOf(snapshot, chosen, defaults);
    const skipped = counts.dropped ? [["optionsIoExportSkipped", counts.dropped]] : [];
    if (parts.length === 0) {
      state.status = [["optionsIoNothing"], ...skipped];
      return;
    }
    const name = fileName(now());
    try {
      await download(name, json);
    } catch {
      state.status = [["optionsIoExportFailed"]];
      return;
    }
    state.status = [["optionsIoExported", name],
      ...parts.map((part) => ["optionsIoCount", { key: PART_KEYS[part] }, counts[part]]), ...skipped];
  });

  // The preview as the choices stand now. The entries of the same name are remembered for every
  // part: a part that does not fit answers none, and the writer has to be able to choose again.
  function compute() {
    const { modes, choices, conflicts } = state.preview;
    const { report } = dryRun(held.text, held.snapshot, { modes, choices, window, defaults });
    state.preview.report = report;
    for (const part of Object.keys(report.parts)) {
      const found = report.conflicts.filter((c) => c.part === part);
      if (found.length > 0) conflicts[part] = found;
    }
  }

  function close() {
    clearTimeout(due);
    due = null;
    held = null;
    state.preview = null;
    state.view = "idle";
  }

  // pickFile is called before anything is awaited: a file dialog opens only from a key or a click.
  async function choose() {
    if (state.busy) return false;
    let picked;
    try {
      picked = pickFile();
    } catch {
      picked = Promise.reject(new Error("no file dialog"));
    }
    let file = null, failed = false;
    try {
      file = await picked;
    } catch {
      failed = true;
    }
    if (!file && !failed) return false;
    return alone(async () => {
      close();
      state.result = null;
      if (failed) {
        state.status = [["settingsIoNotText"]];
        return;
      }
      if (file.size > CS.settingsIo.LIMITS.file * BYTES_PER_CHAR) {
        state.status = [["settingsIoTooLarge"]];
        return;
      }
      let text;
      try {
        text = await file.text();
      } catch {
        state.status = [["settingsIoNotText"]];
        return;
      }
      const snapshot = await stored();
      if (!snapshot) return;
      await heavy(text.length);
      held = { text, snapshot };
      state.preview = { name: String(file.name ?? ""), report: null, conflicts: {}, modes: {}, choices: new Map(), touched: false };
      compute();
      const { report } = state.preview;
      if (!report.ok) {
        state.status = [[report.key]];
        close();
        return;
      }
      if (Object.keys(report.parts).length === 0) {
        const unknown = report.unknownParts + report.unknownFields;
        state.status = [["optionsIoEmptyFile"], ...(unknown ? [["settingsIoUnknown", unknown]] : [])];
        close();
        return;
      }
      state.view = "preview";
    });
  }

  // A choice is taken at once; the preview is made again shortly after the last one.
  function later() {
    state.preview.touched = true;
    clearTimeout(due);
    due = setTimeout(flush, 200);
  }
  function flush() {
    if (due === null) return Promise.resolve(false);
    clearTimeout(due);
    due = null;
    return alone(async () => {
      await heavy(held.text.length);
      compute();
    });
  }

  function setMode(part, mode) {
    if (state.view !== "preview" || state.busy || !MODES.some(([m]) => m === mode)) return false;
    state.preview.modes[part] = mode;
    later();
    return true;
  }
  // index null: the answer for all entries of the part.
  function setChoice(part, index, choice) {
    if (state.view !== "preview" || state.busy || !CHOICES.some(([c]) => c === choice)) return false;
    const list = state.preview.conflicts[part] ?? [];
    for (const conflict of list) {
      if (index === null || conflict.index === index) state.preview.choices.set(`${part}:${conflict.index}`, choice);
    }
    later();
    return true;
  }

  // What is stored is not what the preview was made of: it is made again and shown. What was chosen
  // for a part that changed may name another entry now.
  function showAgain(fresh, parts) {
    for (const part of parts.filter((p) => !sameStored(held.snapshot, fresh, [p]))) {
      delete state.preview.conflicts[part];
      for (const key of [...state.preview.choices.keys()]) {
        if (key.startsWith(`${part}:`)) state.preview.choices.delete(key);
      }
    }
    held.snapshot = fresh;
    compute();
    state.status = [["optionsIoChangedMeanwhile"]];
  }

  async function doImport() {
    if (state.view !== "preview") return false;
    await flush();
    return alone(async () => {
      // Waited before storage is read, so that the read is as late as it can be.
      await heavy(held.text.length);
      const fresh = await stored();
      if (!fresh) return;
      const parts = Object.keys(state.preview.report.parts);
      if (!sameStored(held.snapshot, fresh, parts)) {
        showAgain(fresh, parts);
        return;
      }
      const { modes, choices } = state.preview;
      const { next, report } = dryRun(held.text, fresh, { modes, choices, window, defaults });
      if (!report.ok) {
        state.status = [[report.key]];
        return;
      }
      // Once more, directly before the write: reading and checking the file takes time.
      const last = await stored();
      if (!last) return;
      if (!sameStored(fresh, last, Object.keys(next))) {
        showAgain(last, parts);
        return;
      }
      const written = Object.keys(next).length > 0;
      if (written) {
        try {
          await storage.set(next);
        } catch {
          state.status = [["optionsIoSaveFailed"]];
          return;
        }
      }
      close();
      state.view = "done";
      state.result = report;
      state.status = [[written ? "optionsIoDone" : "optionsIoUnchanged"]];
      if (written) {
        try {
          state.counts = exportOf({ ...fresh, ...next }, {}, defaults).counts;
          await applied?.(next);
        } catch {
          // The settings are saved; only what the page shows is old.
        }
      }
    });
  }

  function cancel() {
    if (state.busy) return false;
    close();
    state.result = null;
    state.status = [];
    tell();
    return true;
  }

  return { state, refresh, exportNow, choose, setMode, setChoice, flush, doImport, cancel };
}

// ---- the section ---------------------------------------------------------------

function mount(element, env = {}) {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  const h = (tag, props = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value);
    }
    node.append(...children.filter((c) => c !== null));
    return node;
  };
  const word = (name) => h("span", { "data-i18n": name });
  const say = ([key, ...subs]) => msg(key, ...subs.map((s) => (s?.key ? msg(s.key) : s)));
  const lines = (list) => list.map((line) => h("p", {}, say(line)));

  // A row of buttons: one tab stop, the arrow keys move in it.
  function row(label, ...buttons) {
    const bar = h("div", { "class": "row", "role": "toolbar", "data-i18n-label": label }, ...buttons);
    const all = () => [...bar.querySelectorAll("button")];
    const rove = (current) => {
      for (const b of all()) b.tabIndex = b === current ? 0 : -1;
    };
    bar.addEventListener("keydown", (event) => {
      const list = all(), at = list.indexOf(event.target);
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
      if (at < 0 || to === undefined) return;
      event.preventDefault();
      list[(to + list.length) % list.length].focus();
    });
    bar.addEventListener("focusin", (event) => rove(event.target));
    rove(all()[0]);
    return bar;
  }
  const button = (name, title, onclick) => h("button", { "type": "button", "data-do": name, "data-i18n": title, onclick });

  const storage = env.storage ?? globalThis.messenger.storage.local;
  let section, status, boxes, fileLine, preview, discard, session, timer = null, shown = null;

  const download = env.download ?? ((name, text) => {
    const url = view.URL.createObjectURL(new view.Blob([text], { type: "application/json" }));
    const link = h("a", { href: url, download: name, hidden: "" });
    element.append(link);
    link.click();
    link.remove();
    setTimeout(() => view.URL.revokeObjectURL(url), 60000);
  });
  const pickFile = env.pickFile ?? (() => new Promise((resolve) => {
    const input = h("input", { type: "file", accept: ".json,application/json" });
    input.addEventListener("change", () => resolve(input.files[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  }));

  const exportNow = () => session.exportNow(Object.fromEntries(
    CS.settingsIo.PARTS.map((part) => [part, boxes[part].input.checked])));

  // Asks before choices are thrown away.
  function leave() {
    if (session.state.view === "preview" && session.state.preview.touched) {
      discard.hidden = false;
      discard.querySelector("[data-do=back]").focus();
    } else drop();
  }
  function drop() {
    discard.hidden = true;
    session.cancel();
    section.querySelector("[data-do=choose]").focus();
  }
  function back() {
    discard.hidden = true;
    (preview.querySelector("[data-do=import]") ?? section.querySelector("[data-do=choose]")).focus();
  }

  // A list to choose from, named by the label around it.
  function select(id, label, options, value, take) {
    const node = h("select", { "data-id": id }, ...options.map(([v, name]) => h("option", { value: v, "data-i18n": name })));
    node.value = value;
    node.addEventListener("change", () => { if (node.value) take(node.value); });
    return h("label", { class: "pair" }, label, node);
  }

  function partOfPreview(part, found, state) {
    const { modes, conflicts, choices } = state.preview;
    const node = h("fieldset", { "data-part": part }, h("legend", { "data-i18n": PART_KEYS[part] }),
      h("p", {}, select(`mode:${part}`, word("optionsIoMode"), MODES, modes[part] ?? "merge",
        (mode) => session.setMode(part, mode))),
      ...lines(linesOf(found)));
    const same = found.mode === "merge" ? conflicts[part] ?? [] : [];
    if (same.length > 0) {
      const answers = same.map((c) => choices.get(`${part}:${c.index}`) ?? "keep");
      const all = answers.every((a) => a === answers[0]) ? answers[0] : "";
      node.append(
        h("p", {}, msg("optionsIoConflicts", same.length)),
        h("p", {}, select(`all:${part}`, word("optionsIoForAll"), [["", "optionsIoEach"], ...CHOICES], all,
          (choice) => session.setChoice(part, null, choice))),
        h("ul", {}, ...same.map((c, i) => h("li", {},
          select(`one:${part}:${c.index}`, h("span", {}, msg("settingsIoConflict", c.mine.name, c.theirs.name)), CHOICES, answers[i],
            (choice) => session.setChoice(part, c.index, choice))))));
    }
    if (part === "blocks" && !found.error && found.mode !== "skip") {
      if (found.remote === null) node.append(h("p", {}, msg("optionsIoRemoteUnchecked")));
      for (const { name, count, addresses } of found.remote ?? []) {
        if (count === null) node.append(h("p", { class: "warn" }, msg("settingsIoRemoteUnknown", name)));
        else {
          node.append(h("p", { class: "warn" }, msg("settingsIoRemote", name, count)),
            h("ul", { class: "addresses" }, ...addresses.map((a) => h("li", {}, a))));
        }
      }
    }
    return node;
  }

  const unknownOf = (report) => {
    const count = report.unknownParts + report.unknownFields;
    return count ? [h("p", {}, msg("settingsIoUnknown", count))] : [];
  };

  function drawPreview(state) {
    // The list that had the keyboard gets it back.
    const focused = preview.contains(doc.activeElement) ? doc.activeElement.dataset.id ?? doc.activeElement.dataset.do : null;
    preview.replaceChildren();
    if (state.view === "preview") {
      const { report, name } = state.preview;
      preview.append(h("h3", {}, msg("optionsIoFileHolds", name)),
        ...CS.settingsIo.PARTS.filter((part) => report.parts[part])
          .map((part) => partOfPreview(part, report.parts[part], state)),
        ...unknownOf(report),
        row("optionsIoImportHeading",
          button("import", "optionsIoImport", () => session.doImport()),
          button("cancel", "optionsIoCancel", leave)));
    } else if (state.view === "done") {
      const report = state.result;
      for (const part of CS.settingsIo.PARTS) {
        const found = report.parts[part];
        if (found) preview.append(h("div", { "data-part": part }, h("h4", { "data-i18n": PART_KEYS[part] }), ...lines(linesOf(found))));
      }
      preview.append(...unknownOf(report));
    }
    localize(preview);
    if (focused) preview.querySelector(`[data-id="${focused}"], [data-do="${focused}"]`)?.focus();
  }

  function show(state) {
    if (state.busy && state.heavy) {
      section.querySelector(".working").textContent = msg("optionsIoWorking");
    } else if (state.busy) {
      timer ??= setTimeout(() => { section.querySelector(".working").textContent = msg("optionsIoWorking"); }, WORKING_MS);
    } else {
      clearTimeout(timer);
      timer = null;
      section.querySelector(".working").textContent = "";
    }
    status.replaceChildren(...lines(state.status));
    for (const part of CS.settingsIo.PARTS) {
      const { input, count } = boxes[part];
      const n = state.counts[part] ?? 0;
      input.disabled = n === 0;
      // The options are one entry: their number says nothing.
      count.textContent = part === "settings" ? "" : `(${n})`;
    }
    const key = state.view === "idle" ? "idle" : [state.view, state.preview?.report, state.result];
    if (key === "idle" ? shown !== "idle" : !Array.isArray(shown) || key.some((v, i) => v !== shown[i])) {
      shown = key;
      discard.hidden = true;
      drawPreview(state);
    }
    // Not "disabled": a disabled button loses the keyboard.
    for (const b of section.querySelectorAll("button")) {
      if (state.busy) b.setAttribute("aria-disabled", "true");
      else b.removeAttribute("aria-disabled");
    }
  }

  function build() {
    fileLine = h("p", { class: "file-name" }, msg("optionsIoFileName", fileName((env.now ?? (() => new Date()))())));
    boxes = {};
    const parts = CS.settingsIo.PARTS.map((part) => {
      const input = h("input", { type: "checkbox", "data-part": part });
      input.checked = true;
      const count = h("span", { class: "count" });
      boxes[part] = { input, count };
      return h("label", { class: "part" }, input, word(PART_KEYS[part]), " ", count);
    });
    status = h("div", { class: "status", role: "status" });
    preview = h("div", { class: "preview" });
    discard = h("div", { class: "discard", role: "alertdialog", hidden: "", "aria-labelledby": "options-io-discard-text" },
      h("p", { "data-i18n": "optionsIoDiscard", id: "options-io-discard-text" }),
      row("optionsIoImportHeading", button("discard", "optionsIoDiscardYes", drop), button("back", "optionsIoDiscardNo", back)));
    const exporting = h("fieldset", { class: "export" }, h("legend", { "data-i18n": "optionsIoExportHeading" }),
      h("p", { "data-i18n": "optionsIoParts" }), ...parts, fileLine,
      row("optionsIoExportHeading", button("export", "optionsIoExport", exportNow)));
    const importing = h("fieldset", { class: "import" }, h("legend", { "data-i18n": "optionsIoImportHeading" }),
      row("optionsIoImportHeading", button("choose", "optionsIoChoose", () => session.choose())), preview, discard);
    section = h("section", { "class": "options-io", "data-i18n-label": "optionsIoTitle" },
      h("h2", { "data-i18n": "optionsIoTitle" }), status, h("div", { class: "working", role: "status" }), exporting, importing);

    // Enter runs the default action of where the keyboard is; a button and a list keep their own.
    // An import is run only by its button: Enter elsewhere in that part does nothing.
    section.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        if (event.repeat) event.preventDefault();
        else if (!event.target.closest("button, select, a")) {
          event.preventDefault();
          if (event.target.closest(".export")) exportNow();
        }
      } else if (event.key === "Escape" && session.state.view !== "idle") {
        event.preventDefault();
        if (discard.hidden) leave();
        else back();
      }
    });
    element.replaceChildren(section);
    localize(section);
    shown = "idle";
  }

  // The page's own choices are those of the settings that were imported.
  const applied = env.applied ?? (async (next) => {
    if (!next.settings) return;
    // The choices first: the page writes all of them at the next change of one.
    for (const [name, value] of Object.entries(next.settings)) {
      const control = doc.getElementById(name);
      if (control?.localName === "select") control.value = value;
    }
    await useLanguage(next.settings.language);
    localize(doc);
    fileLine.textContent = msg("optionsIoFileName", fileName((env.now ?? (() => new Date()))()));
  });

  // The page's language was changed: the sentences made here are made again.
  doc.addEventListener("cs:language", () => {
    if (!section) return;
    fileLine.textContent = msg("optionsIoFileName", fileName((env.now ?? (() => new Date()))()));
    shown = null;
    show(session.state);
  });

  session = createTransfer({
    storage, download, pickFile, applied, now: env.now, window: env.window ?? view, defaults: env.defaults,
    onChange: (state) => show(state),
  });

  const ready = (async () => {
    const stored = await storage.get().catch(() => ({}));
    await useLanguage(validSettings(stored?.settings).language).catch(() => null);
    build();
    await session.refresh();
  })();
  return { session, ready };
}

CS.optionsIo = { mount, createTransfer, fileName, exportOf, dryRun, linesOf };

// The options page only needs an element with this id.
const host = globalThis.document?.getElementById("options-io");
if (host && globalThis.messenger?.storage) mount(host);
