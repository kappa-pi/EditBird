/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Paste and drop in the compose window. A clip with a style block or Office marks, one with a
// picture from a local file, and every clip while a mode other than "keep source" applies is
// converted by CS.paste.run and inserted with one insertHTML, so that one undo step takes it back.
// Everything else stays with the mail program. The clip stays in the memory of this script, until
// the next edit of the message, for "paste again". Needs engine/{css-text,output-rules,sanitize,
// island}.js, engine/paste/*, compose/{selection,replace,commands,state}.js.
(function (CS) {
  "use strict";
  if (CS.pasteHook) return;

  const MODES = ["keep", "merge", "text"];
  const SETTING = { word: "pasteWord", excel: "pasteExcel", other: "pasteOther" };
  const FALLBACK = { word: "keep", excel: "keep", other: "merge" };
  // A picture of a web address that does not answer is not waited for longer.
  const MEASURE_MS = 3000;
  const LOCAL_PICTURE = /<img\b[^>]*?\bsrc\s*=\s*["']?\s*file:/i;

  let stored = {};
  let nextMode = null;
  // The last paste: {clip, before, after, saved}. Gone with the next edit.
  let last = null;
  let waiting = null; // a paste left to the mail program, until its input event
  let inserting = false;
  let dragging = false; // a drag that started in this message

  const modeFor = (source) => {
    const kind = source === "word" || source === "excel" ? source : "other";
    return MODES.includes(stored[SETTING[kind]]) ? stored[SETTING[kind]] : FALLBACK[kind];
  };

  // The body without what the editor adds for itself and never writes out.
  const snapshot = () => document.body.innerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "");

  const isPlain = () => CS.commands.isPlainText() ?? document.body.style.whiteSpace === "pre-wrap";

  // Read while the event is being handled: the data is gone after it.
  const readClip = (data) => ({
    html: data.getData("text/html"),
    plain: data.getData("text/plain"),
    rtf: data.getData("text/rtf"),
    files: [...(data.files || [])],
  });

  // The mode this clip gets, or null when the mail program is to paste it.
  function takenAs(clip, chosen) {
    if (!clip.html && !clip.plain) return null; // a file or a picture alone
    const { source, hasStyle } = clip.html ? CS.paste.detect(clip.html) : { source: "other", hasStyle: false };
    const mode = chosen ?? (clip.html ? modeFor(source) : "keep");
    return hasStyle || source !== "other" || LOCAL_PICTURE.test(clip.html) || mode !== "keep" ? mode : null;
  }

  // ---- the look of the text at the caret, for "merge" ----
  // Declared values only: what the message does not say, the pasted text gets from it anyway.
  function lookAt(range) {
    const node = CS.state.typedIn(range);
    const found = {};
    const pointSizes = [7.5, 10, 12, 13.5, 18, 24, 36]; // <font size> 1 to 7
    for (let el = node.nodeType === 1 ? node : node.parentNode; el && el.nodeType === 1; el = el.parentNode) {
      const style = el.getAttribute("style") || "", font = el.nodeName === "FONT";
      const size = CS.cssText.getProp(style, "font-size");
      found.fontFamily ??= CS.cssText.getProp(style, "font-family") ?? (font ? el.getAttribute("face") : null) ?? undefined;
      found.sizePt ??= (size === null ? (font ? pointSizes[el.getAttribute("size") - 1] : undefined) : CS.cssText.toPt(size) ?? undefined);
      found.color ??= CS.cssText.getProp(style, "color") ?? (font ? el.getAttribute("color") : null) ?? undefined;
      if (el === document.body) break;
    }
    return found;
  }

  // Addresses that are in the message already may stay in it; the sanitiser never keeps file:.
  const addresses = () => [...document.body.querySelectorAll("img[src]")].map((img) => img.getAttribute("src"));

  // ---- what has to be waited for ----
  const dataUrlOf = (file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, dataUrl: reader.result });
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  const sizeOf = (address) => new Promise((resolve) => {
    const image = new Image();
    const end = (size) => { clearTimeout(timer); resolve(size); };
    const timer = setTimeout(() => end(null), MEASURE_MS);
    image.onload = () => end(image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight } : null);
    image.onerror = () => end(null);
    image.src = address;
  });

  async function sizesOf(html) {
    const body = new DOMParser().parseFromString(html, "text/html").body;
    const unsized = [...body.querySelectorAll("img:not([width]), img:not([height])")].map((img) => img.getAttribute("src"));
    const sizes = new Map();
    await Promise.all([...new Set(unsized)].map(async (address) => {
      const size = await sizeOf(address);
      if (size) sizes.set(address, size);
    }));
    return sizes;
  }

  // ---- converting and inserting ----
  // What the engine makes of the clip. A promise only when a file or a picture size is needed.
  function convert(clip, mode, range) {
    const options = {
      window, mode, lists: "real", keepUrls: addresses(),
      target: mode === "merge" ? lookAt(range) : undefined,
    };
    const run = (files, pictureSizes) => CS.paste.run(
      { html: clip.html, plain: clip.plain, rtf: clip.rtf, files }, { ...options, pictureSizes });
    const unsized = (result) => result.warnings.some((w) => w.id === "picture-unsized");
    const measured = async (files, result) => (unsized(result) ? run(files, await sizesOf(result.html)) : result);
    if (mode !== "text" && clip.files.length && LOCAL_PICTURE.test(clip.html)) {
      return Promise.all(clip.files.map(dataUrlOf)).then((read) => {
        const files = read.filter(Boolean);
        return measured(files, run(files));
      });
    }
    const result = run([]);
    return unsized(result) ? measured([], result) : result;
  }

  // The last resort when the steps here fail: the fragment through the sanitiser, else the text.
  function cleaned(clip) {
    let html = "";
    try {
      if (clip.html) html = CS.sanitize.clean(CS.paste.split(clip.html).wrapped, { window }).html;
    } catch (e) {
      console.error(e);
    }
    return { html, fallback: true, warnings: [{ id: "fallback", count: 1 }] };
  }

  // Puts the result where the selection is, with one command. Answers the warning ids.
  function insert(clip, result) {
    const before = snapshot(), saved = CS.sel.save();
    let done = false;
    inserting = true;
    try {
      if (result.html) done = document.execCommand("insertHTML", false, result.html);
      // the text of the clip when the editor takes no HTML; never for a clip the engine left empty on purpose
      if (!done && clip.plain && (result.html || result.fallback)) done = document.execCommand("insertText", false, clip.plain);
    } finally {
      inserting = false;
    }
    last = done ? { clip, before, after: snapshot(), saved } : null;
    return { ok: done, warnings: result.warnings.map((w) => w.id) };
  }

  // The answer {ok, steps, notice, error, warnings} of a paste, or a promise of it.
  // range: the place, which stays right while files are being read.
  function paste(clip, mode, range) {
    const at = () => {
      const s = getSelection();
      if (range.startContainer.isConnected && range.endContainer.isConnected) {
        s.removeAllRanges();
        s.addRange(range);
      }
    };
    const finish = (result) => {
      at();
      const { ok, warnings } = insert(clip, result);
      // a clip that holds nothing at all is no failure
      const failed = !ok && !!result.html;
      return { ok: !failed, steps: ok ? 1 : 0, notice: null, error: failed ? "command-failed" : null, warnings };
    };
    const recover = (e) => {
      console.error(e);
      return finish(cleaned(clip));
    };
    try {
      const result = convert(clip, mode, range);
      return result instanceof Promise ? result.then(finish, recover) : finish(result);
    } catch (e) {
      return recover(e);
    }
  }

  const tell = (result) => browser.runtime?.sendMessage({ cs: "report", result }).catch((e) => console.error(e));

  // A paste or drop that the add-on does itself: the answer goes to the panel.
  function take(event, clip, mode, range) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const result = paste(clip, mode, range);
    if (result instanceof Promise) result.then(tell);
    else tell(result);
  }

  // The quoted and the signature parts are left to the mail program.
  const fenced = (range) => !!(CS.island.fenceOf(range.startContainer) || CS.island.fenceOf(range.endContainer));

  // A paste left to the mail program can be done again in another mode too.
  function leave(clip) {
    waiting = { clip, before: snapshot(), saved: CS.sel.save() };
  }

  function onPaste(event) {
    const chosen = nextMode;
    nextMode = null;
    if (!event.clipboardData || isPlain()) return;
    const s = getSelection();
    if (!s.rangeCount) return;
    let range = s.getRangeAt(0).cloneRange();
    if (fenced(range)) return;
    const clip = readClip(event.clipboardData);
    const mode = takenAs(clip, chosen);
    if (!mode) {
      if (clip.html || clip.plain) leave(clip);
      return;
    }
    // Selected table cells would be deleted by an insert: the first one gets the clip.
    const cell = s.rangeCount > 1 && range.startContainer.childNodes[range.startOffset];
    if (cell && /^(TD|TH)$/.test(cell.nodeName)) {
      range = document.createRange();
      range.selectNodeContents(cell);
    }
    take(event, clip, mode, range);
  }

  function onDrop(event) {
    const internal = dragging;
    dragging = false;
    if (internal || !event.dataTransfer || isPlain()) return;
    const chosen = nextMode;
    nextMode = null;
    const point = document.caretPositionFromPoint(event.clientX, event.clientY);
    if (!point || !document.body.contains(point.offsetNode) || CS.island.fenceOf(point.offsetNode)) return;
    const clip = readClip(event.dataTransfer);
    const mode = takenAs(clip, chosen);
    if (!mode) return;
    const range = document.createRange();
    range.setStart(point.offsetNode, point.offset);
    range.collapse(true);
    take(event, clip, mode, range);
  }

  function onInput(event) {
    if (inserting) return;
    const left = waiting;
    waiting = null;
    last = left && /^insertFrom(Paste|Drop)/.test(event.inputType) ? { ...left, after: snapshot() } : null;
  }

  // ---- commands ----
  const answer = (error) => ({ ok: !error, steps: 0, notice: null, error });

  // The last paste again in another mode: the paste is taken back and made anew, so that one undo
  // step still removes it.
  function again(mode) {
    const kept = last;
    if (!kept || kept.after !== snapshot()) return answer("no-clip");
    inserting = true;
    try {
      document.execCommand("undo");
    } finally {
      inserting = false;
    }
    if (snapshot() !== kept.before) {
      inserting = true;
      document.execCommand("redo");
      inserting = false;
      return answer("not-applied");
    }
    CS.sel.restore(kept.saved);
    const s = getSelection();
    return s.rangeCount ? paste(kept.clip, mode, s.getRangeAt(0).cloneRange()) : answer("no-selection");
  }

  CS.commands.register("paste.next", {
    whole: true,
    run({ mode }) {
      if (!MODES.includes(mode)) return answer("bad-argument");
      nextMode = mode;
      return answer(null);
    },
  });
  CS.commands.register("paste.again", {
    whole: true,
    run: ({ mode }) => (MODES.includes(mode) ? again(mode) : answer("bad-argument")),
  });

  if (typeof document !== "undefined") {
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("drop", onDrop, true);
    document.addEventListener("input", onInput, true);
    document.addEventListener("dragstart", () => { dragging = true; }, true);
    for (const type of ["dragend", "mousedown"]) document.addEventListener(type, () => { dragging = false; }, true);

    // The defaults of the options page.
    if (typeof browser !== "undefined" && browser.storage) {
      const read = () => browser.storage.local.get("settings").then((found) => { stored = found.settings || {}; })
        .catch((e) => console.error(e));
      read();
      browser.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.settings) read();
      });
    }
  }

  CS.pasteHook = { modeFor };
})((globalThis.CS = globalThis.CS || {}));
