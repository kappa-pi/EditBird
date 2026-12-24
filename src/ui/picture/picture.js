/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The picture window (picture.html?tab=N): connects the controls to state.js and form.js, asks the
// compose tab for the picture and sends it back (docs/picture-window.md). It draws only through the
// adapter it is started with.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";
import { showNumber } from "../shared/view.js";
import { applyMessage, changesNothing, errorName, needsPicture, normalizeLink, open, readAnswer, refusal, wanted } from "./form.js";
import { convert, typed } from "./number.js";
import { MAX_TEXT, history, limits, percentOf, plan, reduce, resetPicture, shownNatural, warnings } from "./state.js";

const WAIT_MS = 300;
const VIEW_MOST = 800;
const UNITS = ["px", "cm"];
const LENGTHS = ["px", "cm", "mm", "in"];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export async function start({ adapter }) {
  const $ = (id) => document.getElementById(id);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const query = new URLSearchParams(location.search);
  const tabId = query.has("tab") ? Number(query.get("tab")) : NaN;

  // {info, data, picture, decoded, steps, first, read, now: what the picture had and what the message
  //  has now (wanted() of form.js), fresh: it is new and not in the message yet}
  let doc = null;
  let unit = "px";
  let sending = false;
  let drag = null;
  let viewed = "";
  // The last written picture: {key, result: promise, done: {dataUrl, bytes} | null}
  let written = null;
  let timer = null;
  let busyCount = 0;
  let loads = 0;

  // takes what was typed into each field, false when a value is refused
  const takers = [];
  const flush = () => takers.map((take) => take()).every(Boolean);
  const state = () => doc.steps.present();
  const editable = () => !!doc && doc.info.canApply;
  const next = (s = state()) => wanted(doc.info, doc.first, s, doc.picture, doc.now);
  const dirty = () => editable() && (doc.fresh || !changesNothing(applyMessage(doc.info, doc.now, next())));

  const say = (name, ...subs) => { $("error").textContent = name ? msg(name, ...subs) : ""; };
  function notice(extra) {
    const names = [];
    if (doc?.info.quoted && !doc.info.canApply) names.push("pictureWinQuoted");
    else if (doc && !doc.picture.pixels) names.push("pictureWinNoPixels");
    if (extra) names.push(extra);
    $("notice").textContent = names.map((name) => msg(name)).join(" ");
  }

  // Shows "working" for work that takes longer than a moment.
  async function working(promise) {
    let counted = false;
    const late = setTimeout(() => {
      counted = true;
      busyCount += 1;
      $("busy").hidden = false;
    }, WAIT_MS);
    try {
      return await promise;
    } finally {
      clearTimeout(late);
      if (counted) busyCount -= 1;
      $("busy").hidden = busyCount === 0;
    }
  }

  // ---- showing ----
  function set(id, value) {
    const input = $(id);
    if (!input.dataset.typed && input.value !== value) input.value = value;
  }
  const number = (value) => showNumber(value, msg("decimalMark"));
  const length = (px) => number(convert(px, "px", unit));
  function sizeText(bytes) {
    if (bytes === null || bytes === undefined) return msg("pictureWinUnknown");
    return bytes < 1024 * 1024 ? msg("pictureWinKB", Math.max(1, Math.round(bytes / 1024)))
      : msg("pictureWinMB", showNumber(Number((bytes / 1048576).toFixed(1)), msg("decimalMark")));
  }
  function enable(selector, on) {
    for (const control of all(selector)) control.disabled = !on;
  }

  // Exactly one button of each row takes the Tab key: an enabled one.
  function rove(row, current) {
    const buttons = [...row.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden);
    const chosen = buttons.includes(current) ? current : buttons.find((b) => b.tabIndex === 0) ?? buttons[0];
    for (const b of row.querySelectorAll("button")) b.tabIndex = b === chosen ? 0 : -1;
  }
  const roveAll = () => {
    for (const row of all("[role=toolbar]")) rove(row);
  };

  function drawView(s) {
    const { decoded } = doc;
    $("view").hidden = !decoded;
    $("remote").hidden = !!decoded;
    if (!decoded) {
      const { natural } = doc.picture;
      $("remote-size").textContent = natural ? msg("pictureWinRemote", natural.width, natural.height) : msg("pictureWinRemoteNoSize");
      $("remote-address").textContent = doc.info.address.startsWith("data:") ? "" : doc.info.address;
      return;
    }
    const key = `${s.rotation} ${s.flip.horizontal} ${s.flip.vertical}`;
    if (key !== viewed) {
      viewed = key;
      adapter.view($("preview"), decoded, s.rotation, s.flip, VIEW_MOST);
    }
    const bounds = shownNatural(doc.picture.natural, s.rotation), frame = $("frame");
    frame.hidden = !editable();
    const share = (n, of) => `${(n / of) * 100}%`;
    Object.assign(frame.style, {
      left: share(s.crop.x, bounds.width), top: share(s.crop.y, bounds.height),
      width: share(s.crop.width, bounds.width), height: share(s.crop.height, bounds.height),
    });
  }

  // The picture as it would be sent, with the effects that are style, in the ratio of its size.
  const EFFECT = /^(border|box-shadow)/;
  function showResult(planned, done) {
    const picture = $("result"), url = !editable() || !planned.size ? null : planned.encode ? done?.dataUrl : doc.picture.pixels ? doc.data : null;
    $("result-box").hidden = !url;
    if (!url) {
      picture.removeAttribute("src");
      return;
    }
    if (picture.getAttribute("src") !== url) picture.src = url;
    const { width, height } = planned.size;
    picture.removeAttribute("style");
    picture.style.setProperty("aspect-ratio", `${width} / ${height}`);
    for (const [name, value] of Object.entries(next().style)) if (value && EFFECT.test(name)) picture.style.setProperty(name, value);
    $("result-size").textContent = msg("pictureWinPixels", width, height);
  }

  // The bytes and the written result of the present state.
  function showWeight() {
    const s = state(), { picture } = doc, planned = plan(s, picture);
    const key = JSON.stringify(planned.job);
    const done = planned.encode && written?.key === key ? written.done : null;
    const bytes = planned.encode ? done?.bytes : picture.bytes;
    const pixels = planned.job ?? (picture.pixels ? picture.natural : null);
    $("bytes").textContent = planned.encode && !done ? "\u2026"
      : [sizeText(bytes), pixels ? msg("pictureWinPixels", pixels.width, pixels.height) : ""].filter(Boolean).join(", ");
    showResult(planned, done);
    $("warnings").replaceChildren(...warnings(s, picture, planned, bytes).map((name) => {
      const item = document.createElement("li");
      item.textContent = msg(name);
      return item;
    }));
  }

  // s: the state to show; while a frame is dragged it is not yet the present one.
  function render(s = doc && state()) {
    const on = editable();
    enable("#controls input, #controls select, #controls button, #frame button", on);
    enable("#apply", false);
    enable("#ok", !sending);
    if (!doc) {
      $("view").hidden = true;
      $("remote").hidden = true;
      $("result-box").hidden = true;
      roveAll();
      return;
    }
    const { picture, steps } = doc;
    const pixels = on && picture.pixels;
    enable("#group-crop input, #group-crop select, #group-crop button, #group-weight input, #group-weight select, #frame button", pixels);
    enable("#group-size input, #group-size select", on && !!picture.natural);
    $("percent").disabled = !(on && picture.natural && picture.real);
    $("enlarge").disabled = !(on && picture.natural && picture.real);
    $("frame").tabIndex = pixels ? 0 : -1;
    drawView(s);

    set("ratio", s.ratio);
    for (const field of ["x", "y", "width", "height"]) set(`crop-${field}`, s.crop ? String(s.crop[field]) : "");
    $("mirror-h").setAttribute("aria-pressed", String(s.flip.horizontal));
    $("mirror-v").setAttribute("aria-pressed", String(s.flip.vertical));
    const size = plan(s, picture).size;
    set("unit", unit);
    set("size-width", size ? length(size.width) : "");
    set("size-height", size ? length(size.height) : "");
    set("percent", picture.natural && picture.real ? String(percentOf(s)) : "");
    $("lock").checked = s.lock;
    $("enlarge").checked = s.enlarge;
    set("preset", s.preset);
    set("format", s.format);
    set("quality", String(s.quality));
    set("align", s.align);
    const floats = s.align === "left" || s.align === "right";
    $("wrap").checked = s.wrap;
    $("wrap").disabled = !(on && floats);
    set("hspace", String(s.hspace));
    set("vspace", String(s.vspace));
    for (const id of ["hspace", "vspace"]) $(id).disabled = !(on && floats && s.wrap);
    set("borderWidth", number(s.borderWidth));
    set("borderStyle", s.borderStyle);
    set("borderColor", s.borderColor);
    $("shadow").checked = s.shadow;
    set("radius", String(s.radius));
    set("effect", s.effect);
    $("effect").disabled = !(pixels && (s.shadow || s.radius > 0));
    for (const name of ["alt", "caption", "link"]) set(name, s[name]);

    $("undo").disabled = !(on && steps.canUndo());
    $("redo").disabled = !(on && steps.canRedo());
    $("reset").disabled = !(on && resetPicture(s, doc.first) !== s);
    if (!drag) {
      $("apply").disabled = sending || !dirty();
      showWeight();
    }
    roveAll();
  }

  // ---- writing the picture ----
  function write(planned) {
    const key = JSON.stringify(planned.job);
    if (written?.key === key) return written.result;
    const entry = { key, done: null };
    entry.result = working(Promise.resolve().then(() => adapter.encode(doc.decoded, planned.job))).then((result) => {
      entry.done = result;
      if (written === entry) showWeight();
      return result;
    }, (error) => {
      if (written === entry) written = null;
      throw error;
    });
    written = entry;
    return entry.result;
  }
  // Writing takes time: it waits until the changes pause.
  function schedule() {
    clearTimeout(timer);
    if (!doc) return;
    const planned = plan(state(), doc.picture);
    if (!planned.encode) return;
    const of = doc;
    timer = setTimeout(() => {
      write(planned).catch((error) => {
        console.error(error);
        if (doc === of) say("pictureWinErrEncode");
      });
    }, WAIT_MS);
  }

  function changed() {
    say(null);
    notice();
    render();
    schedule();
  }
  function dispatch(action) {
    if (!editable()) return;
    doc.steps.push(reduce(state(), doc.picture, action));
    changed();
  }
  const put = (name, value) => dispatch({ type: "set", name, value });
  function travel(way) {
    if (!editable()) return;
    doc.steps[way]();
    changed();
  }

  // ---- the compose tab ----
  const send = async (message) => {
    try {
      if (!Number.isFinite(tabId)) throw new Error("no tab");
      return (await messenger.tabs.sendMessage(tabId, message)) ?? { ok: false, error: "not-ready" };
    } catch (error) {
      console.error(error);
      return { ok: false, error: "not-ready" };
    }
  };

  // Reads the picture of the token, or the one that was clicked.
  // Until it is there nothing can be edited; the last call counts.
  async function load(token) {
    loads += 1;
    const own = loads;
    clearTimeout(timer);
    doc = null;
    written = null;
    viewed = "";
    for (const input of all("[data-typed]")) delete input.dataset.typed;
    for (const name of ["alt", "caption"]) $(`${name}-note`).textContent = "";
    render();
    const answer = await working(send(token ? { cs: "picture-read", token } : { cs: "picture-read" }));
    if (own !== loads) return;
    let found = null;
    try {
      found = answer.ok ? readAnswer(answer, window) : null;
    } catch (error) {
      console.error(error);
    }
    if (!found?.info) {
      say(!answer.ok ? errorName(answer.error) : found?.error ?? "pictureWinErrNoPicture");
      notice();
      render();
      return;
    }
    const { info, data } = found;
    let decoded = null, failed = false;
    if (data) {
      try {
        decoded = await working(adapter.decode(data));
      } catch (error) {
        console.error(error);
        failed = true;
      }
    }
    if (own !== loads) return;
    const { picture, state: first } = open(info, data, decoded);
    if (decoded && !picture.pixels) {
      // a size the engine does not take
      decoded = null;
      failed = true;
    }
    const read = wanted({ ...info, insert: false }, first, first, picture);
    doc = { info, data, decoded, picture, first, steps: history(first), read, now: read, fresh: info.insert };
    say(failed ? "pictureWinErrDecode" : null);
    notice();
    render();
    schedule();
  }

  const focusFirst = () => $(doc?.picture.pixels && editable() ? "frame" : "cancel").focus();

  // {cs: "picture-open", tab}: the window was asked for once more. It reads the picture that was
  // clicked now, unless something here is not applied.
  async function another() {
    try {
      const own = await messenger.windows.getCurrent();
      await messenger.windows.update(own.id, { focused: true });
    } catch (error) {
      console.error(error);
    }
    if (sending || asked || drag || (doc && (dirty() || all("[data-typed]").length))) {
      notice("pictureWinOther");
      return { ok: true, read: false };
    }
    await load();
    focusFirst();
    return { ok: true, read: true };
  }

  async function closeWindow() {
    const own = await messenger.windows.getCurrent();
    await messenger.windows.remove(own.id);
  }

  // ---- the question ----
  let asked = null;
  function ask(text, buttons, data = {}) {
    asked = { ...data, back: document.activeElement };
    $("question-text").textContent = msg(text);
    for (const id of ["q-force", "q-reread", "q-discard", "q-keep"]) $(id).hidden = !buttons.includes(id);
    for (const element of [$("page"), document.querySelector("footer")]) element.setAttribute("inert", "");
    $("question").hidden = false;
    roveAll();
    $(buttons.at(-1)).focus();
  }
  function answered() {
    const was = asked;
    asked = null;
    $("question").hidden = true;
    for (const element of [$("page"), document.querySelector("footer")]) element.removeAttribute("inert");
    was?.back?.focus?.();
    return was;
  }

  async function apply({ close = false, token = null } = {}) {
    if (sending || asked || !flush()) return;
    if (!dirty()) {
      if (close) await closeWindow();
      return;
    }
    const s = state(), target = next(s), refused = refusal(doc.now, target);
    if (refused) {
      say(refused);
      $(refused === "pictureWinErrLink" ? "link" : "caption").focus();
      return;
    }
    say(null);
    sending = true;
    render();
    let answer = null;
    try {
      const planned = plan(s, doc.picture), force = !!token;
      // Without a job the picture is the one that was read: its bytes, for its old part may be gone.
      const data = !needsPicture(doc.now, target, force) ? null : planned.encode ? (await write(planned)).dataUrl : doc.data;
      const message = applyMessage(doc.info, doc.now, target, { read: doc.read, data, force });
      if (force) message.token = token;
      answer = await working(send(message));
    } catch (error) {
      console.error(error);
      say("pictureWinErrEncode");
    }
    sending = false;
    if (answer?.ok) {
      doc.now = target;
      doc.fresh = false;
      if (typeof answer.token === "string") doc.info.token = answer.token;
      if (close) {
        await closeWindow();
        return;
      }
      notice("pictureWinApplied");
      render();
      return;
    }
    render();
    if (answer?.error === "changed") {
      const possible = answer.possible === true && typeof answer.token === "string" && !!answer.token;
      ask("pictureWinAskChanged", [...(possible ? ["q-force"] : []), "q-reread", "q-keep"], { close, token: answer.token });
    } else if (answer?.error === "gone") {
      ask("pictureWinAskGone", ["q-reread", "q-keep"]);
    } else if (answer) say(errorName(answer.error));
  }

  function cancel() {
    if (asked) return;
    flush();
    if (dirty()) ask("pictureWinAskDiscard", ["q-discard", "q-keep"]);
    else closeWindow();
  }

  // ---- controls ----
  // What was typed is taken on Enter and when the field is left; Escape puts back what was shown.
  // commit() takes it, or answers why not: a message and what stands in it.
  function field(id, commit) {
    const input = $(id);
    const take = () => {
      if (!input.dataset.typed) return true;
      delete input.dataset.typed;
      const refused = doc ? commit(input.value) : ["pictureWinErrNotReady"];
      if (refused) {
        render();
        say(...refused);
      }
      return !refused;
    };
    takers.push(take);
    input.addEventListener("input", () => {
      input.dataset.typed = "1";
      // a disabled button would not take the keyboard from the field, and so not the value
      $("apply").disabled = !editable() || sending;
    });
    input.addEventListener("change", take);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        if (!take()) event.preventDefault();
      } else if (event.key === "Escape" && input.dataset.typed) {
        event.preventDefault();
        event.stopPropagation();
        delete input.dataset.typed;
        render();
      }
    });
  }
  // A number field. base: what limits() and the action have; own(): the unit that is shown; units:
  // those that may be typed after the number.
  function numeric(id, base, units, commit, own = () => base) {
    field(id, (text) => {
      const got = typed(text, { mark: msg("decimalMark"), unit: own(), units });
      if (got.error === "unit" && units.length) return ["pictureWinErrUnit", units.join(", ")];
      if (got.error) return ["pictureWinErrNumber", number(10.5)];
      const range = limits(state(), doc.picture, id);
      if (!range) return ["pictureWinErrBadArgument"];
      // a share of the side of the source
      const share = got.unit === "%" && base === "px";
      let value = share ? (state().crop[id.slice(5)] * got.value) / 100 : convert(got.value, got.unit, base);
      if (id === "quality" && !Number.isInteger(value)) return ["pictureWinErrWhole"];
      if (base === "px") value = Math.round(value);
      const isNone = id === "borderWidth" && value === 0;
      if (!isNone && (value < range[0] || value > range[1])) {
        return ["pictureWinErrRange", ...range.map((side) => number(convert(side, base, own())))];
      }
      commit(value);
      return null;
    });
  }

  function wire() {
    for (const name of ["x", "y", "width", "height"]) {
      numeric(`crop-${name}`, "px", ["px"], (value) => dispatch({ type: "cropField", field: name, value }));
    }
    for (const side of ["width", "height"]) {
      numeric(`size-${side}`, "px", [...LENGTHS, "%"], (value) => dispatch({ type: "size", side, value }), () => unit);
    }
    numeric("percent", "%", ["%"], (value) => dispatch({ type: "percent", value }));
    numeric("quality", "", ["%"], (value) => put("quality", value));
    for (const name of ["hspace", "vspace", "radius"]) numeric(name, "px", LENGTHS, (value) => put(name, value));
    numeric("borderWidth", "pt", ["pt", ...LENGTHS], (value) => put("borderWidth", value));
    for (const name of ["alt", "caption"]) {
      field(name, (value) => {
        put(name, value);
        $(`${name}-note`).textContent = value.length > MAX_TEXT[name] ? msg("pictureWinCut", MAX_TEXT[name]) : "";
        return null;
      });
    }
    field("link", (value) => {
      // half an address is another address
      if (value.trim().length > MAX_TEXT.link) return ["pictureWinErrLinkLong", MAX_TEXT.link];
      put("link", value.trim());
      if (normalizeLink(value) === null) say("pictureWinErrLink");
      return null;
    });
    for (const name of ["preset", "format", "align", "borderStyle", "borderColor", "effect"]) {
      $(name).addEventListener("change", () => put(name, $(name).value));
    }
    for (const name of ["wrap", "shadow"]) $(name).addEventListener("change", () => put(name, $(name).checked));
    for (const name of ["lock", "enlarge"]) $(name).addEventListener("change", () => dispatch({ type: name, value: $(name).checked }));
    $("ratio").addEventListener("change", () => dispatch({ type: "ratio", value: $("ratio").value }));
    $("unit").addEventListener("change", () => {
      unit = UNITS.includes($("unit").value) ? $("unit").value : "px";
      messenger.storage.local.set({ pictureWindow: { unit } });
      for (const side of ["width", "height"]) delete $(`size-${side}`).dataset.typed;
      say(null);
      render();
    });

    const click = (id, run) => $(id).addEventListener("click", run);
    click("turn-left", () => dispatch({ type: "turn", angle: -90 }));
    click("turn-right", () => dispatch({ type: "turn", angle: 90 }));
    click("mirror-h", () => dispatch({ type: "mirror", axis: "horizontal" }));
    click("mirror-v", () => dispatch({ type: "mirror", axis: "vertical" }));
    click("undo", () => travel("undo"));
    click("redo", () => travel("redo"));
    click("reset", () => {
      if (!editable()) return;
      doc.steps.push(resetPicture(state(), doc.first));
      changed();
    });
    click("apply", () => apply());
    click("ok", () => apply({ close: true }));
    click("cancel", cancel);
    click("q-keep", answered);
    click("q-discard", () => { answered(); closeWindow(); });
    click("q-reread", () => {
      answered();
      load(doc?.info.token);
    });
    click("q-force", () => {
      const was = answered();
      apply({ close: was.close, token: was.token });
    });

    for (const row of all("[role=toolbar]")) {
      row.addEventListener("keydown", (event) => {
        const buttons = [...row.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden);
        const at = buttons.indexOf(event.target);
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (at < 0 || to === undefined) return;
        event.preventDefault();
        buttons[(to + buttons.length) % buttons.length].focus();
      });
      row.addEventListener("focusin", (event) => rove(row, event.target));
    }
    wireFrame();
    document.addEventListener("keydown", keys);
    messenger.runtime.onMessage.addListener((message) => (
      message?.cs === "picture-open" && message.tab === tabId ? another() : undefined));
  }

  // Arrows move the frame, Shift+arrows resize it (from the focused handle, else the lower right
  // one); Ctrl takes ten px at a time. The frame is one stop of Tab: Space goes from it to its handles
  // and round, Shift+Space back.
  function wireFrame() {
    const frame = $("frame"), stops = [frame, ...frame.querySelectorAll(".handle")];
    frame.addEventListener("keydown", (event) => {
      if (event.key === " " && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        stops[(stops.indexOf(event.target) + (event.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
        return;
      }
      const way = ARROWS[event.key];
      if (!way || event.altKey || event.metaKey) return;
      event.preventDefault();
      const step = event.ctrlKey ? 10 : 1, dx = way[0] * step, dy = way[1] * step;
      dispatch(event.shiftKey ? { type: "drag", handle: event.target.dataset.handle ?? "se", dx, dy } : { type: "move", dx, dy });
    });
    frame.addEventListener("pointerdown", (event) => {
      if (drag || event.button !== 0 || !editable() || !doc.picture.pixels) return;
      const box = $("preview").getBoundingClientRect();
      if (!box.width || !box.height) return;
      event.preventDefault();
      const target = event.target;
      target.focus();
      try {
        target.setPointerCapture?.(event.pointerId);
      } catch {
        // without the capture the moves come to the document all the same
      }
      drag = { from: state(), now: state(), x: event.clientX, y: event.clientY, box, handle: target.dataset.handle ?? null };
    });
    document.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const { from, box, handle } = drag;
      const bounds = shownNatural(doc.picture.natural, from.rotation);
      const dx = ((event.clientX - drag.x) * bounds.width) / box.width;
      const dy = ((event.clientY - drag.y) * bounds.height) / box.height;
      drag.now = reduce(from, doc.picture, handle ? { type: "drag", handle, dx, dy } : { type: "move", dx, dy });
      render(drag.now);
    });
    const drop = (keep) => () => {
      if (!drag) return;
      const { now } = drag;
      drag = null;
      if (keep) doc.steps.push(now);
      changed();
    };
    document.addEventListener("pointerup", drop(true));
    document.addEventListener("pointercancel", drop(false));
  }

  // The list of a select is open; not every engine knows the selector.
  function isOpen(target) {
    try {
      return target.localName === "select" && target.matches(":open");
    } catch {
      return false;
    }
  }

  // Enter runs OK, Escape cancels, Ctrl+Z and Ctrl+Y undo and redo: by the letter, and where the
  // layout has other letters (Greek) by the place of the key.
  function keys(event) {
    if (event.defaultPrevented) return;
    const target = event.target, name = String(event.key ?? "").toLowerCase();
    const key = /^[^a-z]$/.test(name) ? { KeyZ: "z", KeyY: "y" }[event.code] ?? name : name;
    if (key === "escape") {
      // it closes the list only
      if (isOpen(target)) return;
      event.preventDefault();
      if (asked) answered();
      else cancel();
    } else if (key === "enter" && !asked && !event.repeat) {
      const own = (target.localName === "button" && !target.classList.contains("handle")) || target.localName === "select"
        || target.type === "color";
      if (own) return;
      event.preventDefault();
      apply({ close: true });
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !asked && (key === "z" || key === "y")) {
      if (target.dataset?.typed) return;
      event.preventDefault();
      travel(key === "y" || event.shiftKey ? "redo" : "undo");
    }
  }

  const stored = await messenger.storage.local.get(["settings", "pictureWindow"]);
  await useLanguage(validSettings(stored.settings).language);
  if (UNITS.includes(stored.pictureWindow?.unit)) unit = stored.pictureWindow.unit;
  localize();
  document.title = msg("pictureWinTitle");
  wire();
  render();
  await load();
  focusFirst();
}
