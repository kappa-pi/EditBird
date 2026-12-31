/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The panel, the pinned window, the context menu, the shortcuts and the options page in the running
// mail program. Extension pages live in another process and are reached through their message manager.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 200)); }
  };

  // ---- the display scale ----
  // "a low screen" sets another one for a moment and writes down here what there was. What a run left that was
  // killed in that moment is taken back at the start; a scale the program runs at on purpose has no such mark.
  const SCALE = "layout.css.devPixelsPerPx", SCALE_BEFORE = "editbird.test.scaleBefore";
  const setScale = (value) => (value ? Services.prefs.setStringPref(SCALE, value) : Services.prefs.clearUserPref(SCALE));
  async function scaleBack() {
    if (!Services.prefs.prefHasUserValue(SCALE_BEFORE)) return false;
    setScale(Services.prefs.getStringPref(SCALE_BEFORE));
    Services.prefs.clearUserPref(SCALE_BEFORE);
    await sleep(1500);
    return true;
  }
  if (await scaleBack()) t.note("the display scale of a run that was killed is taken back: now " + mainWindow().devicePixelRatio);

  // ---- extension pages ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  const panelView = (pinned) => views().find((v) => specOf(v).includes("/ui/panel/panel.html") && specOf(v).includes("?window=") === pinned);
  const pageView = (part) => views().find((v) => specOf(v).includes(part));
  async function inView(view, code, data = null) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const arg = " + JSON.stringify(data) + "; const d = content.document; "
      + "const v = await (async () => { " + code + " })(); out = {ok: true, v: v === undefined ? null : v}; } "
      + "catch (e) { out = {ok: false, e: String(e) + ' ' + e.stack}; } sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the page", 15000, 20).catch((e) => {
      const now = { page: specOf(view), type: view.viewType, there: views().includes(view), background: extension().backgroundState };
      throw new Error(`${e.message}: ${JSON.stringify(now)}, asked: ${code.slice(0, 80)}`);
    });
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in page: " + out.e);
    return out.v;
  }
  // the panel shows a state, the options page its heading
  const ready = (view) => waitFor(() => inView(view, "const v = (i, k) => (d.getElementById(i) || {})[k]; "
    + "return !!(v('size', 'value') || v('condition', 'textContent') || (d.querySelector('h1') || {}).textContent);"), "the page", 20000, 200);
  async function background(code, data = null) {
    const view = await backgroundPage();
    return inView(view, "const b = content.wrappedJSObject.browser, clone = (x) => Cu.cloneInto(x, content); " + code, data);
  }

  const actionButton = (win) => win.document.querySelector("toolbarbutton[id*='composeAction'], button[id*='composeAction']")
    || win.document.querySelector("[id*='composeAction']");
  // the add-on's entries in a context menu
  const ours = (menu) => [...menu.querySelectorAll("menu, menuitem")].filter((e) => e.id.startsWith("editbird"));
  async function openPopup(win) {
    if (!panelView(false)) actionButton(win).click();
    const view = await waitFor(() => panelView(false), "the popup", 15000, 100);
    await ready(view);
    return view;
  }
  async function closePopup() {
    const view = panelView(false);
    if (!view) return;
    await inView(view, "content.setTimeout(() => content.wrappedJSObject.close(), 0);");
    await waitFor(() => !panelView(false), "the popup to close", 8000, 100);
  }
  async function pinnedView() {
    const view = await waitFor(() => panelView(true), "the pinned window", 15000, 100);
    await ready(view);
    return view;
  }

  // ---- what is done in a page: [kind, id, value] ----
  const FIND = "const e = d.getElementById(arg.id); if (!e || e.disabled) throw new Error('no usable control ' + arg.id); "
    + "const fire = (el, n) => el.dispatchEvent(new content.Event(n, {bubbles: true})); ";
  const ENTER = "for (const n of ['keydown', 'keyup']) (arg.value instanceof Array ? d.getElementById('space-after') : e)"
    + ".dispatchEvent(new content.KeyboardEvent(n, {key: 'Enter', bubbles: true, cancelable: true}));";
  const DO = {
    click: "e.click();",
    // what a browser sends for a double click
    double: "e.click(); e.click(); e.dispatchEvent(new content.MouseEvent('dblclick', {bubbles: true}));",
    set: "e.value = arg.value; fire(e, 'change');",
    type: "e.value = arg.value; fire(e, 'input'); " + ENTER,
    pick: "e.value = arg.value; if (e.value !== arg.value) throw new Error('no option ' + arg.value); fire(e, 'change');",
    space: "const a = d.getElementById('space-after'); e.value = arg.value[0]; fire(e, 'input'); a.value = arg.value[1]; fire(a, 'input'); " + ENTER,
    whole: "for (const [i, v] of Object.entries(arg.value)) d.getElementById(i).value = v; e.click();",
  };
  const act = (view, [kind, id, value]) => inView(view, FIND + DO[kind], { id, value: value ?? null });
  const screen = (view) => inView(view, "const v = (i) => d.getElementById(i).value, p = (i) => d.getElementById(i).getAttribute('aria-pressed'), "
    + "s = (i) => d.getElementById(i).textContent; return {font: v('font'), size: v('size'), line: v('line'), before: v('space-before'), "
    + "bold: p('bold'), italic: p('italic'), center: p('align-center'), red: p('color-ff0000'), notice: s('notice'), "
    + "condition: s('condition'), lang: d.documentElement.lang, title: d.getElementById('bold').title, disabled: d.getElementById('bold').disabled};");
  const shows = async (view, want) => {
    let last = null;
    await waitFor(async () => {
      last = await screen(view);
      return Object.entries(want).every(([k, v]) => last[k] === v);
    }, "the panel to show", 5000, 100).catch(() => null);
    return { ok: Object.entries(want).every(([k, v]) => last[k] === v), last };
  };

  // ---- the message ----
  const run = (win, id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  const html = (win) => editorDoc(win).body.innerHTML;
  const picked = (win) => editorDoc(win).defaultView.getSelection().toString();
  const focusEditor = (win) => { win.focus(); win.document.getElementById("messageEditor").focus(); };
  async function fixture(win, source, prepare) {
    const d = editorDoc(win);
    d.body.innerHTML = source || "<p>alpha beta gamma</p>";
    clearUndo(win);
    for (const [id, args] of prepare || []) {
      selText(d, "beta", "beta");
      await run(win, id, args);
    }
    clearUndo(win);
    if (d.body.textContent.includes("beta")) selText(d, "beta", "beta");
    await sleep(60);
  }
  const changed = async (win, from) => {
    await waitFor(() => html(win) !== from, "a change", 6000, 50).catch(() => null);
    await sleep(150);
    return html(win);
  };
  const undo = async (win) => { cmd(win, "cmd_undo"); await sleep(60); };
  const lastCaret = (win) => {
    const d = editorDoc(win), p = d.body.querySelector("p");
    d.defaultView.getSelection().collapse(p, p.childNodes.length - (p.lastChild && p.lastChild.nodeName === "BR" ? 1 : 0));
  };
  const words = (win) => editorDoc(win).body.textContent.replace(/\u00a0/g, " ");

  await step("the settings at the start", () => background("await b.storage.local.clear();"));

  // ---- the popup: marks U and C for five controls ----
  const FIVE = [
    ["bold", ["click", "bold"], /<b>beta<\/b>|font-weight: bold/],
    ["size", ["type", "size", "14"], /font-size: 14pt/],
    ["colour", ["click", "color-ff0000"], /color: (#ff0000|rgb\(255, 0, 0\))/],
    ["align", ["click", "align-center"], /text-align: center/],
    ["line spacing", ["pick", "line", "1.5"], /line-height: (1\.5|150%)/],
  ];
  for (const [name, action, expect] of FIVE) {
    await step(name + " U", async () => {
      await closePopup().catch(() => null);
      const win = await freshWin(), d = editorDoc(win);
      focusEditor(win);
      typeText(win, "alpha beta gamma");
      await sleep(80);
      const h0 = html(win), n0 = countUndo(win).n;
      selText(d, "beta", "beta");
      const view = await openPopup(win);
      await act(view, action);
      const h1 = await changed(win, h0);
      t.ok(name + " U output", h1 !== h0 && expect.test(h1), h1);
      t.ok(name + " U one undo step", countUndo(win).n === n0 + 1, { before: n0, after: countUndo(win).n });
      t.ok(name + " C selection on the same text", picked(win) === "beta", picked(win));
      await sleep(200);
      const focused = Services.focus.focusedWindow;
      t.ok(name + " focus back in the message", focused === d.defaultView, String(focused && focused.location && focused.location.href));
      t.note(name + ": popup still open after the command: " + !!panelView(false));
      await undo(win);
      t.ok(name + " U undo", html(win) === h0, sdiff(h0, html(win)));
      t.ok(name + " C selection after undo", picked(win) === "beta", picked(win));
      cmd(win, "cmd_redo");
      await sleep(60);
      t.ok(name + " U redo", html(win) === h1, sdiff(h1, html(win)));
      await closePopup().catch(() => null);
      focusEditor(win);
      lastCaret(win);
      typeText(win, " delta");
      await sleep(80);
      t.ok(name + " U typing after the command", words(win).includes("gamma delta"), html(win));
      await undo(win);
      await undo(win);
      t.ok(name + " U both undone", html(win) === h0, sdiff(h0, html(win)));
      lastCaret(win);
      typeText(win, " after");
      await sleep(80);
      t.ok(name + " U typing after undo", words(win).includes("gamma after"), html(win));
    });
  }

  // ---- the pinned window: opened from the popup, every control once ----
  let win, pin;
  // No page of the add-on is open, so the program would stop the background page after 30 s without an event;
  // to wake it takes longer than a right click into a window that is not in front.
  await step("plain text, a menu after a while", async () => {
    await closePopup().catch(() => null);
    closeAll();
    const written = await openCompose(), plain = await openCompose({ plain: true });
    await commandsReady(written);
    await commandsReady(plain);
    const menu = plain.document.getElementById("msgComposeContext");
    const shownIn = () => ours(menu).filter((e) => !e.hidden && !e.closest("[hidden]")).length;
    written.focus();
    await sleep(45000);
    t.ok("plain text: the background page stays awake while such a window is open", extension().backgroundState === "running", extension().backgroundState);
    const flashes = [];
    for (let i = 0; i < 5; i++) {
      written.focus();
      await sleep(700);
      plain.focus();
      await sleep(80); // the menu opens when the button is let go
      rightClick(editorDoc(plain), editorDoc(plain).body);
      await waitFor(() => menu.state === "open", "the context menu", 8000, 1);
      let most = 0;
      for (const end = Date.now() + 250; Date.now() < end; await sleep(2)) most = Math.max(most, shownIn());
      flashes.push(most);
      menu.hidePopup();
      await waitFor(() => menu.state === "closed", "the menu to close", 5000, 10);
    }
    t.ok("plain text: no entry shows for a moment in a window that has just come to the front", flashes.every((n) => n === 0), flashes);
    closeAll();
  });

  await step("pin", async () => {
    await closePopup().catch(() => null);
    win = await freshWin();
    const view = await openPopup(win);
    await act(view, ["click", "pin"]);
    pin = await pinnedView();
    t.ok("pin: the window is open and follows the compose window", !!pin, specOf(pin));
  });

  const none = (part) => new RegExp("^(?![\\s\\S]*" + part + ")");
  const CONTROLS = [
    ["font name field", ["type", "font", "Georgia"], /font-family: Georgia/],
    ["font list", ["pick", "font-pick", "Verdana"], /font-family: Verdana/],
    ["size field", ["type", "size", "14"], /font-size: 14pt/],
    ["size list", ["pick", "size-pick", "18"], /font-size: 18pt/],
    ["grow", ["click", "grow"], /font-size: \d/],
    ["shrink", ["click", "shrink"], /font-size: \d/],
    ["bold", ["click", "bold"], /<b>beta<\/b>|font-weight: bold/],
    ["italic", ["click", "italic"], /<i>beta<\/i>|font-style: italic/],
    ["underline", ["click", "underline"], /<u>beta<\/u>|underline/],
    ["strike", ["click", "strike"], /line-through/],
    ["subscript", ["click", "sub"], /<sub>|vertical-align: sub/],
    ["superscript", ["click", "sup"], /<sup>|vertical-align: super/],
    ["clear", ["click", "clear"], none("<b>"), { prepare: [["font.bold"]] }],
    ["clear all", ["click", "clear-all"], none("(<b>|center)"), { prepare: [["font.bold"], ["para.align", { value: "center" }]] }],
    ["case", ["pick", "case", "upper"], /BETA/],
    ["colour swatch", ["click", "color-ff0000"], /color: (#ff0000|rgb\(255, 0, 0\))/],
    ["colour automatic", ["click", "color-auto"], none("color:"), { prepare: [["font.color", { color: "#ff0000" }]] }],
    ["colour as hex", ["type", "color-hex", "0070C0"], /color: (#0070c0|rgb\(0, 112, 192\))/],
    ["recent colour", ["click", "recent-0070c0"], /color: (#0070c0|rgb\(0, 112, 192\))/],
    ["highlight swatch", ["click", "highlight-ffff00"], /background-color: (#ffff00|rgb\(255, 255, 0\))/],
    ["highlight none", ["click", "highlight-none"], none("background"), { prepare: [["font.highlight", { color: "#ffff00" }]] }],
    ["highlight as hex", ["type", "highlight-hex", "#00ff00"], /background-color: (#00ff00|rgb\(0, 255, 0\))/],
    ["align left", ["click", "align-left"], none("center"), { prepare: [["para.align", { value: "center" }]] }],
    ["align center", ["click", "align-center"], /text-align: center/],
    ["align right", ["click", "align-right"], /text-align: right/],
    ["justify", ["click", "align-justify"], /text-align: justify/],
    ["indent more", ["click", "indent-more"], /margin-left: 18pt/],
    ["indent less", ["click", "indent-less"], none("margin-left: 18pt"), { prepare: [["para.indentMore"]] }],
    ["line spacing list", ["pick", "line", "2"], /line-height: (2|200%)/],
    ["line spacing exact", ["type", "line-exact", "18"], /line-height: 18pt/],
    ["space before and after", ["space", "space-before", ["6", "12"]], /margin-top: 6pt; margin-bottom: 12pt/],
    ["indent left field", ["type", "indent-left", "36"], /margin-left: 36pt/],
    ["indent right field", ["type", "indent-right", "9"], /margin-right: 9pt/],
    ["first line field", ["type", "indent-first", "18"], /text-indent: 18pt/],
    ["horizontal line", ["click", "hr"], /<hr/],
    ["whole message", ["whole", "all-apply", { "all-font": "Arial", "all-size": "11", "all-line": "" }], /font-size: 11pt/],
  ];
  for (const [name, action, expect, opts] of CONTROLS) {
    await step(name, async () => {
      await fixture(win, opts?.html, opts?.prepare);
      await sleep(500); // the window has shown the new selection
      const h0 = html(win);
      await act(pin, action);
      const h1 = await changed(win, h0), n = countUndo(win).n;
      t.ok("control " + name, h1 !== h0 && expect.test(h1) && n === 1, { h1, steps: n, screen: (await screen(pin)).notice });
    });
  }

  await step("state", async () => {
    await fixture(win, "<p>alpha <b>beta</b> gamma</p><p style=\"text-align: center; line-height: 1.5; margin-top: 6pt\">"
      + "<span style=\"font-size: 18pt; color: #ff0000\">delta</span></p>");
    let s = await shows(pin, { bold: "true", center: "false", line: "normal" });
    t.ok("state: bold word", s.ok, s.last);
    selText(editorDoc(win), "delta", "delta");
    s = await shows(pin, { bold: "false", center: "true", line: "1.5", size: "18", before: "6", red: "true" });
    t.ok("state: after a change of the selection", s.ok, s.last);
    selText(editorDoc(win), "alpha", "beta");
    s = await shows(pin, { bold: "mixed" });
    t.ok("state: mixed bold", s.ok, s.last);
    selText(editorDoc(win), "gamma", "delta");
    s = await shows(pin, { size: "", line: "" });
    t.ok("state: mixed size and spacing are empty", s.ok, s.last);
  });

  await step("notices", async () => {
    await fixture(win);
    await act(pin, ["type", "size", "big"]);
    let s = await shows(pin, { notice: "That value cannot be used. Check what you typed." });
    t.ok("notice: a value that is no number", s.ok, s.last);
    await fixture(win, "<p style=\"font-size: 14pt\">alpha beta gamma</p>");
    caretAt(editorDoc(win), "beta", 1);
    await sleep(500);
    await act(pin, ["click", "clear"]);
    s = await shows(pin, { notice: "This format belongs to the whole paragraph. Select its text to change it." });
    t.ok("notice: the format of the whole paragraph", s.ok, s.last);
    await fixture(win, "<p>mine</p><blockquote type=\"cite\"><p>beta</p></blockquote>");
    await sleep(500);
    s = await shows(pin, { condition: "The cursor is in a quote, a forwarded message or a signature. These are not changed." });
    t.ok("notice: in a quote", s.ok, s.last);
  });

  await step("keyboard", async () => {
    await fixture(win);
    await sleep(600);
    const got = await inView(pin, "const key = (k) => d.activeElement.dispatchEvent(new content.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true})); "
      + "const stops = [...d.querySelectorAll('[role=toolbar]')].map((r) => [...r.querySelectorAll('button')].filter((x) => x.tabIndex === 0).length); "
      + "d.getElementById('bold').focus(); key('ArrowRight'); const right = d.activeElement.id; key('End'); const end = d.activeElement.id; "
      + "key('ArrowRight'); const round = d.activeElement.id; d.getElementById('tab-text').focus(); key('ArrowRight'); const tab = d.activeElement.id; "
      + "key('ArrowLeft'); const unnamed = [...d.querySelectorAll('button, input, select')].filter((x) => !(x.getAttribute('aria-label') "
      + "|| x.textContent.trim() || x.closest('label'))).map((x) => x.id); return {stops, right, end, round, tab, unnamed};");
    t.ok("keyboard: one tab stop in each row", got.stops.length > 5 && got.stops.every((n) => n <= 1), got);
    t.ok("keyboard: arrow keys in a row", got.right === "italic" && got.end === "clear-all" && got.round === "bold", got);
    t.ok("keyboard: arrow keys in the tabs", got.tab === "tab-styles", got);
    t.ok("keyboard: every control has a name", got.unnamed.length === 0, got.unnamed);
    const h0 = html(win);
    const line = "const e = d.getElementById('line'); const key = (k) => e.dispatchEvent(new content.KeyboardEvent('keydown', {key: k, bubbles: true})); ";
    await inView(pin, line + "key('ArrowDown'); e.value = '1.5'; e.dispatchEvent(new content.Event('change', {bubbles: true}));");
    await sleep(500);
    t.ok("keyboard: browsing a list changes nothing", html(win) === h0, sdiff(h0, html(win)));
    await inView(pin, line + "e.value = '1.5'; key('Enter');");
    const h1 = await changed(win, h0);
    t.ok("keyboard: Enter takes the value of the list", /line-height: (1\.5|150%)/.test(h1), h1);
  });

  // ---- the mail program's own keys, buttons and Format menu ----
  await step("own formats", async () => {
    const SOURCE = "<p><b>bo</b>ld <u>un</u>der end</p>", LINES = "<span style=\"text-decoration: line-through\">";
    const inside = (open, close, x) => "<p>" + open + x + close + "</p>";
    const B = inside("<b>", "</b>", "bold <u>un</u>der end"), I = inside("<i>", "</i>", "<b>bo</b>ld <u>un</u>der end"), UL = inside("<u>", "</u>", "<b>bo</b>ld under end");
    const item = (name) => [...win.document.querySelectorAll("menuitem")].find((m) => m.getAttribute("observes") === name || m.getAttribute("command") === name).doCommand();
    const button = (id) => win.document.getElementById(id).click();
    const WAYS = [
      ["Ctrl+B", () => pressKey(win, "b", { Control: true }), B], ["Ctrl+I", () => pressKey(win, "i", { Control: true }), I],
      ["Ctrl+U", () => pressKey(win, "u", { Control: true }), UL],
      ["bold button", () => button("boldButton"), B], ["italic button", () => button("italicButton"), I], ["underline button", () => button("underlineButton"), UL],
      ["menu bold", () => item("cmd_bold"), B], ["menu strikethrough", () => item("cmd_strikethrough"), inside(LINES, "</span>", "<b>bo</b>ld <u>un</u>der end")],
      ["menu superscript", () => item("cmd_superscript"), inside("<sup>", "</sup>", "<b>bo</b>ld <u>un</u>der end")],
      ["menu subscript", () => item("cmd_subscript"), inside("<sub>", "</sub>", "<b>bo</b>ld <u>un</u>der end")],
    ];
    const whole = () => editorDoc(win).defaultView.getSelection().selectAllChildren(editorDoc(win).body.querySelector("p"));
    for (const [name, go, want] of WAYS) {
      await fixture(win, SOURCE);
      whole();
      focusEditor(win);
      await sleep(300);
      const text = picked(win);
      go();
      const h1 = await changed(win, SOURCE), n = countUndo(win).n, kept = picked(win) === text;
      t.ok(name + ": the command of the add-on, one step, the selection stays", h1 === want && n === 1 && kept, { h1, n, picked: picked(win) });
      await undo(win);
      const back = html(win);
      cmd(win, "cmd_redo");
      await sleep(60);
      t.ok(name + ": undo and redo", back === SOURCE && html(win) === want, { back, h: html(win) });
    }
    // at a caret the editor keeps its own
    for (const [key, open, close] of [["b", "<b>", "</b>"], ["i", "<i>", "</i>"], ["u", "<u>", "</u>"]]) {
      await fixture(win);
      caretAt(editorDoc(win), "beta", 2);
      focusEditor(win);
      await sleep(300);
      pressKey(win, key, { Control: true });
      await sleep(100);
      typeText(win, "Qw");
      await sleep(100);
      t.ok("Ctrl+" + key + " at a caret: the text typed next has the format", html(win) === "<p>alpha be" + open + "Qw" + close + "ta gamma</p>", html(win));
    }
    // inside a fenced part the mail program's own commands run as they are
    const FENCED = [
      ["a quote", "<p>mine</p><blockquote type=\"cite\"><p>beta gamma</p></blockquote>"],
      ["a signature", "<p>mine</p><div class=\"moz-signature\">beta gamma</div>"],
      ["a reply line", "<p>mine</p><div class=\"moz-cite-prefix\">beta gamma</div>"],
      ["a forwarded message", "<p>mine</p><div class=\"moz-forward-container\"><p>beta gamma</p></div>"],
    ];
    const OWN_THERE = [
      ["Ctrl+B", () => pressKey(win, "b", { Control: true }), "b"], ["italic button", () => button("italicButton"), "i"],
      ["menu underline", () => item("cmd_underline"), "u"], ["menu strikethrough", () => item("cmd_strikethrough"), "strike"],
      ["menu superscript", () => item("cmd_superscript"), "sup"], ["menu subscript", () => item("cmd_subscript"), "sub"],
    ];
    for (const [where, source] of FENCED) {
      for (const [name, go, tag] of OWN_THERE) {
        await fixture(win, source);
        selText(editorDoc(win), "beta", "beta");
        focusEditor(win);
        await sleep(300);
        go();
        const h1 = await changed(win, source), n = countUndo(win).n;
        await sleep(400);
        const badge = actionButton(win).getAttribute("badge");
        t.ok(name + " in " + where + ": the mail program's own, one step, no mark",
          h1 === source.replace("beta", "<" + tag + ">beta</" + tag + ">") && n === 1 && badge !== "!", { h1, n, badge });
      }
    }
    // the reply line and the quote behind it: two fenced parts, no own text
    const both = "<p>mine</p><div class=\"moz-cite-prefix\">beta</div><blockquote type=\"cite\"><p>gamma</p></blockquote>";
    for (const [name, go, tag] of OWN_THERE) {
      await fixture(win, both);
      selText(editorDoc(win), "beta", "gamma");
      focusEditor(win);
      await sleep(300);
      go();
      const h1 = await changed(win, both), n = countUndo(win).n;
      await sleep(400);
      const badge = actionButton(win).getAttribute("badge");
      t.ok(name + " in a reply line and its quote: the mail program's own, one step, no mark",
        h1 === both.replace("beta", `<${tag}>beta</${tag}>`).replace("gamma", `<${tag}>gamma</${tag}>`) && n === 1 && badge !== "!", { h1, n, badge });
    }
    // a selection that reaches out of the quote is for the add-on: it changes the writer's own text only
    const across = "<p>mine</p><blockquote type=\"cite\"><p>beta</p></blockquote>";
    await fixture(win, across);
    selText(editorDoc(win), "mine", "beta");
    focusEditor(win);
    await sleep(300);
    pressKey(win, "b", { Control: true });
    const h2 = await changed(win, across);
    t.ok("Ctrl+B over own text and a quote: the quote stays", h2 === across.replace("mine", "<b>mine</b>"), h2);
    // a line spacing goes by "Default"
    await fixture(win, "<p style=\"line-height: 2\">alpha beta gamma</p>");
    await shows(pin, { line: "2" });
    await act(pin, ["pick", "line", "normal"]);
    const h1 = await changed(win, "<p style=\"line-height: 2\">alpha beta gamma</p>");
    t.ok("line spacing Default takes it away", h1 === "<p>alpha beta gamma</p>" && countUndo(win).n === 1, h1);
  });

  // ---- typing in the panel never reaches the message ----
  // Keys for the page, and for whatever has the keyboard afterwards.
  const TIP = "const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor); "
    + "if (!tip.beginInputTransactionForTests(content)) throw new Error('no input transaction'); const CODES = {Tab: 9, Enter: 13, Escape: 27}; "
    + "const press = (key, up = true) => { const e = new content.KeyboardEvent('', {key, keyCode: CODES[key] || key.toUpperCase().charCodeAt(0)}); "
    + "const f = key.length > 1 ? tip.KEY_NON_PRINTABLE_KEY : 0; tip.keydown(e, f); if (up) tip.keyup(e, f); }; "
    + "const wait = (ms) => new Promise((r) => content.setTimeout(r, ms)), id = (i) => d.getElementById(i); "
    + "const until = async (f) => { for (let i = 0; i < 250 && !f(); i++) await wait(20); }; ";
  const keys = (view, code, data) => inView(view, TIP + code, data);
  const inMessage = (w) => Services.focus.focusedWindow === editorDoc(w).defaultView;
  const LEAVE = {
    "Tab": "press('Tab'); ",
    "a click on another field": "id(arg.next).focus(); id(arg.next).select(); ",
  };
  async function leaving(name, open) {
    for (const [how, leave] of Object.entries(LEAVE)) {
      for (const [from, next, want] of [["space-before", "space-after", /margin-top: 3pt/], ["indent-left", "indent-right", /margin-left: 3pt/]]) {
        await step(name + ": " + how + " from " + from, async () => {
          await fixture(win);
          const view = await open();
          const got = await keys(view, "const a = id(arg.from); a.focus(); a.select(); press('3'); await wait(60); " + leave
            + "await wait(900); const at = d.activeElement.id; press('1'); press('2'); await wait(100); return [at, id(arg.next).value, d.hasFocus()];", { from, next });
          t.ok(name + ": " + how + " takes the value and the next keys stay in the panel, " + from,
            got[0] === next && got[1].includes("12") && got[2] && want.test(html(win)) && words(win) === "alpha beta gamma" && countUndo(win).n === 1, { got, h: html(win) });
          await closePopup().catch(() => null);
        });
      }
    }
    await step(name + ": a button and Enter", async () => {
      await fixture(win);
      let view = await open();
      await keys(view, "const a = id('indent-left'); a.focus(); a.select(); press('3'); await wait(60); id('bold').focus(); await wait(500); id('bold').click();");
      await waitFor(() => inMessage(win), "the keyboard in the message", 4000, 50).catch(() => null);
      t.ok(name + ": a click on a button runs both and gives the keyboard back", inMessage(win) && /margin-left: 3pt/.test(html(win)) && /<b>beta<\/b>/.test(html(win))
        && countUndo(win).n === 2, html(win));
      await fixture(win);
      view = await open();
      await keys(view, "const a = id('size'); a.focus(); a.select(); press('1'); press('4'); press('Enter', false); await wait(700); return null;");
      const held = !inMessage(win);
      await inView(view, "d.dispatchEvent(new content.KeyboardEvent('keyup', {key: 'Enter', bubbles: true}));");
      await waitFor(() => inMessage(win), "the keyboard in the message", 4000, 50).catch(() => null);
      t.ok(name + ": Enter gives the keyboard back when the key is up", held && inMessage(win) && /<p>alpha <span style="font-size: 14pt">beta<\/span> gamma<\/p>/.test(html(win)), { held, h: html(win) });
      await fixture(win);
      view = await open();
      const on = await keys(view, "const a = id('size'); a.focus(); a.select(); press('1'); press('4'); press('Enter'); press('Tab'); await wait(700); return d.hasFocus();");
      t.ok(name + ": who goes on in the panel keeps the keyboard", on && !inMessage(win) && /font-size: 14pt/.test(html(win)), html(win));
      await closePopup().catch(() => null);
    });
    await step(name + ": Escape and wrong values", async () => {
      await fixture(win);
      const h0 = html(win), view = await open();
      let got = await keys(view, "const a = id('size'), was = a.value; a.focus(); a.select(); press('3'); await wait(60); press('Escape'); await wait(60); const now = a.value; "
        + "id('grow').focus(); await wait(700); return [was, now, d.hasFocus()];");
      t.ok(name + ": Escape puts the value back and takes nothing", got[0] === got[1] && got[2] && html(win) === h0, { got, h: html(win) });
      got = await keys(view, "const a = id('size'), was = a.value; a.focus(); a.select(); press('x'); press('Enter'); await until(() => a.value !== 'x'); const one = a.value; "
        + "const b = id('space-before'), wasB = b.value; b.focus(); b.select(); press('x'); press('Enter'); await until(() => b.value !== 'x'); await wait(200); return [was, one, wasB, b.value, id('notice').textContent];");
      t.ok(name + ": a wrong value goes, the sentence stays", got[0] === got[1] && got[2] === got[3] && !!got[4] && html(win) === h0, got);
      got = await keys(view, "const a = id('size-pick'); a.focus(); a.dispatchEvent(new content.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true})); a.value = '9'; "
        + "a.dispatchEvent(new content.Event('change', {bubbles: true})); id('bold').focus(); await wait(300); return a.value;");
      t.ok(name + ": a value that was only browsed goes", got === "" && html(win) === h0, got);
      await closePopup().catch(() => null);
    });
  }
  await step("typing", async () => {
    const pinnedTop = pin.xulBrowser.ownerDocument.defaultView.top;
    await leaving("pinned", async () => {
      focusEditor(win);
      await sleep(500);
      pinnedTop.focus();
      await sleep(400);
      return pin;
    });
    // another paragraph is clicked while a value is typed: it must not get it
    await fixture(win, "<p>alpha beta gamma</p><p>delta</p>");
    focusEditor(win);
    await sleep(500);
    pinnedTop.focus();
    await sleep(400);
    const h0 = html(win);
    await keys(pin, "const a = id('indent-left'); a.focus(); a.select(); press('3'); await wait(60);");
    focusEditor(win);
    caretAt(editorDoc(win), "delta", 2);
    await sleep(1200);
    const left = await inView(pin, "return d.getElementById('indent-left').value;");
    t.ok("pinned: a value is dropped when the message is clicked", html(win) === h0 && left === "0", { left, h: html(win) });
    // a colour that is refused is no recent colour
    await fixture(win, "<p>mine</p><blockquote type=\"cite\"><p>beta</p></blockquote>");
    await sleep(500);
    await act(pin, ["type", "color-hex", "#a1b2c3"]);
    await sleep(500);
    t.ok("pinned: a refused colour is no recent colour", !(await inView(pin, "return !!d.getElementById('recent-a1b2c3');")));
    await leaving("popup", async () => {
      await closePopup().catch(() => null);
      focusEditor(win);
      await sleep(300);
      pressKey(win, "A", { Alt: true, Shift: true });
      const view = await waitFor(() => panelView(false), "the popup", 8000, 100);
      await ready(view);
      await sleep(300);
      view.xulBrowser.focus(); // as a click into the panel does
      await waitFor(() => !inMessage(win), "the keyboard in the popup", 5000, 50);
      await sleep(200);
      return view;
    });
  });

  // A window that was opened from the panel closes: the message has the keyboard again, where it was.
  await step("the keyboard after a window", async () => {
    const PATHS = { "blocks-window": "/ui/library/", "source-window": "/ui/source/", "table-window": "/ui/table/" };
    for (const from of ["pinned", "popup"]) {
      for (const [button, path] of Object.entries(PATHS)) {
        await fixture(win, "<p>alpha gamma</p><table><tbody><tr><td>cell</td></tr></tbody></table>");
        caretAt(editorDoc(win), "cell", 2);
        focusEditor(win);
        await sleep(400);
        const panel = from === "popup" ? await openPopup(win) : pin;
        if (from === "pinned") pin.xulBrowser.ownerDocument.defaultView.top.focus();
        await waitFor(() => inView(panel, "return !d.getElementById(arg).disabled;", button), "the button", 5000, 100);
        await act(panel, ["click", button]);
        const view = await waitFor(() => pageView(path), "the window", 15000, 100);
        const has = await waitFor(() => inView(view, "return d.hasFocus();"), "the keyboard in the window", 6000, 100).catch(() => false);
        await sleep(800);
        const kept = await inView(view, "return d.hasFocus();");
        view.xulBrowser.ownerDocument.defaultView.top.close();
        await waitFor(() => inMessage(win), "the keyboard in the message", 6000, 50).catch(() => null);
        await sleep(400);
        const s = editorDoc(win).getSelection();
        t.ok(`${from}, ${button}: the window has the keyboard, and the message after it, at the old place`,
          has && kept && inMessage(win) && s.anchorNode?.textContent === "cell" && s.anchorOffset === 2, { has, kept, back: inMessage(win) });
        await closePopup().catch(() => null);
      }
    }
  });

  // The popup by its shortcut: Tab goes through it from the first control on, and after Escape the message
  // has the keyboard, but not when the subject had it.
  await step("the keyboard in the popup and after it", async () => {
    const open = async () => {
      pressKey(win, "A", { Alt: true, Shift: true });
      const view = await waitFor(() => panelView(false), "the popup", 8000, 100);
      await ready(view);
      await sleep(600);
      return view;
    };
    const escape = async () => {
      pressKey(win, "Escape");
      await waitFor(() => !panelView(false), "the popup to close", 5000, 50).catch(() => null);
      await sleep(400);
      pressKey(win, "x");
      await sleep(300);
    };
    for (const [name, inside] of [["Tab", "tab"], ["a field", "size"], ["nothing", null]]) {
      await fixture(win, "<p>before</p>");
      focusEditor(win);
      caretAt(editorDoc(win), "before", 3);
      await sleep(300);
      const view = await open(), seen = [];
      if (inside === "tab") {
        for (let i = 0; i < 4; i++) {
          pressKey(win, "Tab");
          await sleep(150);
          seen.push(await inView(view, "return d.activeElement.id;"));
        }
        t.ok("popup: Tab goes from control to control", new Set(seen).size === 4 && seen[0] === "tab-text", seen);
      } else if (inside) {
        view.xulBrowser.focus(); // as a click into the panel does
        await inView(view, "d.getElementById(arg).focus();", inside);
        await sleep(200);
      }
      await escape();
      t.ok(`popup, ${name}, Escape: typing goes into the message, at the old place`, html(win) === "<p>befxore</p>", html(win));
    }
    await fixture(win, "<p>before</p>");
    win.document.getElementById("msgSubject").focus();
    await sleep(500);
    await open();
    await escape();
    t.ok("popup over the subject, Escape: the message takes nothing", html(win) === "<p>before</p>", html(win));
    focusEditor(win);
  });

  await step("plain text", async () => {
    const plain = await openCompose({ plain: true });
    await commandsReady(plain);
    focusEditor(plain);
    const s = await shows(pin, { condition: "This message is plain text, which has no formatting.", disabled: true });
    t.ok("plain text: the window follows it and is disabled", s.ok, s.last);
    pressKey(plain, "S", { Alt: true, Shift: true });
    const badge = await waitFor(() => actionButton(plain)?.getAttribute("badge"), "the badge", 6000, 100).catch(() => null);
    t.ok("plain text: a shortcut marks the button", badge === "!", badge);
    const b = actionButton(plain);
    t.ok("the label of the button stays, the sentence is its tooltip", b.getAttribute("label") === "Format" && b.getAttribute("tooltiptext").startsWith("This message is plain text"),
      [b.getAttribute("label"), b.getAttribute("tooltiptext")]);
    const menu = plain.document.getElementById("msgComposeContext");
    rightClick(editorDoc(plain), editorDoc(plain).body);
    await waitFor(() => menu.state === "open", "the context menu", 8000, 100);
    const shownIn = () => ours(menu).filter((e) => !e.hidden && !e.closest("[hidden]")).length;
    await waitFor(() => shownIn() === 0, "the entries to go", 4000, 50).catch(() => null);
    t.ok("plain text: the menu has no entries of the add-on", shownIn() === 0, shownIn());
    menu.hidePopup();
    closeNoSave(plain);
  });

  await step("follow", async () => {
    // The user goes to a message and from there to the pinned window, which then names that message. A
    // command from it gives the keyboard back to the message when it is over.
    const goTo = async (target, subject) => {
      target.document.getElementById("msgSubject").value = subject;
      focusEditor(target);
      await waitFor(() => inMessage(target), "the keyboard in " + subject, 8000, 20);
      pin.xulBrowser.ownerDocument.defaultView.top.focus();
      await waitFor(() => inView(pin, "return d.hasFocus();"), "the keyboard in the pinned window", 8000, 50);
      const named = () => inView(pin, "return d.getElementById('serves').textContent;");
      await waitFor(async () => (await named()) === subject, "the pinned window to name " + subject, 8000, 50);
      return shows(pin, { bold: "false", italic: "false" });
    };
    const over = (target) => waitFor(() => inMessage(target), "the keyboard back in the message", 8000, 20);
    const second = await openCompose();
    await commandsReady(second);
    await fixture(second);
    await goTo(second, "Second");
    let h0 = html(second);
    const first = html(win);
    await act(pin, ["click", "bold"]);
    let h1 = await changed(second, h0);
    t.ok("follow: the second window when it has the focus", /<b>beta<\/b>|font-weight: bold/.test(h1) && html(win) === first, { h1, first: html(win), panel: await screen(pin) });
    await over(second);
    await fixture(win);
    await goTo(win, "First");
    h0 = html(win);
    const other = html(second);
    await act(pin, ["click", "italic"]);
    h1 = await changed(win, h0);
    t.ok("follow: back to the first", /<i>beta<\/i>|font-style: italic/.test(h1) && html(second) === other, { h1, other: html(second), panel: await screen(pin) });
    await over(win);
    closeNoSave(second);
    await sleep(500);
    t.ok("follow: the pinned window stays while a compose window is open", !!panelView(true));
  });

  await step("size and place", async () => {
    const own = pin.xulBrowser.ownerDocument.defaultView.top;
    // on a low screen (a large display scale) a size that has room under the 70 px
    const tall = Math.min(610, Math.floor(own.screen.availHeight) - 80);
    own.resizeTo(520, tall);
    own.moveTo(90, 70);
    await sleep(2500);
    const before = await background("return JSON.stringify(await b.storage.local.get(clone('toolBounds')));");
    closeAll();
    const gone = await waitFor(() => !panelView(true), "the pinned window to close", 10000, 100).catch(() => false);
    t.ok("closes with the last compose window", !!gone);
    win = await freshWin();
    focusEditor(win);
    pressKey(win, "W", { Alt: true, Shift: true });
    pin = await pinnedView();
    await sleep(800);
    const again = pin.xulBrowser.ownerDocument.defaultView.top;
    t.ok("Alt+Shift+W opens the pinned window", !!pin);
    t.ok("size and place are remembered", Math.abs(again.outerWidth - 520) <= 2 && Math.abs(again.outerHeight - tall) <= 2
      && Math.abs(again.screenX - 90) <= 10 && Math.abs(again.screenY - 70) <= 10,
    { before, after: [again.outerWidth, again.outerHeight, again.screenX, again.screenY] });
  });

  // ---- the painter's button ----
  const SOURCE = '<p><span style="color: #c00000"><b>alpha</b></span> one</p><p>beta gamma</p>';
  const painter = (target) => csEval(target, "return CS.paint.mode()");
  const drag = async (target, word) => {
    const d = editorDoc(target), el = d.querySelectorAll("p")[1];
    mouse(d, "mousedown", el, 0, 1, 0);
    selText(d, word, word);
    mouse(d, "mouseup", el, 0, 1, 0);
    await sleep(500);
  };
  const isPainted = (target, word) => new RegExp(`c00000[^<]*<b>${word}`).test(html(target));
  await step("painter button", async () => {
    await fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await sleep(500);
    await act(pin, ["click", "painter"]);
    await sleep(700);
    const on = await inView(pin, "return d.getElementById('painter').getAttribute('aria-pressed');");
    t.ok("painter: a click, pressed and on once", on === "true" && await painter(win) === "once", [on, await painter(win)]);
    await drag(win, "beta");
    t.ok("painter: the selection is painted, off again", isPainted(win, "beta") && await painter(win) === "idle" && countUndo(win).n === 1, html(win));
    await fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await sleep(500);
    await act(pin, ["double", "painter"]);
    await sleep(700);
    t.ok("painter: a double click, on until Escape", await painter(win) === "locked", await painter(win));
    await drag(win, "beta");
    await drag(win, "gamma");
    t.ok("painter: two selections painted, still on", isPainted(win, "beta") && isPainted(win, "gamma") && await painter(win) === "locked", html(win));
    await sleep(500);
    await inView(pin, "d.dispatchEvent(new content.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));");
    await sleep(700);
    t.ok("painter: Escape in the panel ends it", await painter(win) === "idle", await painter(win));
  });

  await step("Escape in the name of a new style", async () => {
    await act(pin, ["click", "tab-styles"]);
    await inView(pin, "const e = d.getElementById('style-name'); e.focus(); e.value = 'Invented'; "
      + "e.dispatchEvent(new content.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));");
    await sleep(700);
    const left = await inView(pin, "return d.getElementById('style-name').value;").catch((e) => String(e));
    t.ok("pinned: Escape empties a typed style name first, the window stays", left === "" && !!panelView(true), left);
  });

  // ---- the "Picture" tab ----
  await step("picture tab", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
    const values = (...ids) => inView(pin, "return arg.map((i) => d.getElementById(i).value);", ids);
    const picture = () => editorDoc(win).querySelector("img");
    const usable = () => inView(pin, "return [d.getElementById('picture-shadow').disabled, d.getElementById('picture-none').hidden];");
    await fixture(win, `<p>alpha <img src="data:image/png;base64,${PNG}" alt="square" width="40" height="30"> end</p>`);
    caretAt(editorDoc(win), "alpha", 2);
    await act(pin, ["click", "tab-picture"]);
    await sleep(900);
    t.ok("picture tab: without a picture it says so", JSON.stringify(await usable()) === "[true,false]", await usable());
    const range = editorDoc(win).createRange();
    range.selectNode(picture());
    editorDoc(win).defaultView.getSelection().removeAllRanges();
    editorDoc(win).defaultView.getSelection().addRange(range);
    await sleep(900);
    t.ok("picture tab: shows the picture that is selected", JSON.stringify(await usable()) === "[false,true]"
      && JSON.stringify(await values("picture-w", "picture-h")) === '["40","30"]', [await usable(), await values("picture-w", "picture-h")]);
    const style = () => picture().getAttribute("style") || "", size = () => `${picture().getAttribute("width")}x${picture().getAttribute("height")}`;
    // one after the other on the same picture: [name, actions, what is there then]
    const STEPS = [
      ["border", [["set", "picture-style", "dashed"], ["set", "picture-color", "#c00000"], ["type", "picture-width-pt", "1.5"]], () => style() === "border: 1.5pt dashed #c00000"],
      ["shadow", [["click", "picture-shadow"]], () => /box-shadow/.test(style())],
      ["shadow off", [["click", "picture-shadow"]], () => !/box-shadow/.test(style())],
      ["corners", [["type", "picture-radius", "6"]], () => /border-radius: 6px/.test(style())],
      ["width", [["type", "picture-w", "80"]], () => size() === "80x60"],
      ["height", [["type", "picture-h", "30"]], () => size() === "40x30"],
      ["height without the lock", [["click", "picture-lock"], ["type", "picture-h", "50"]], () => size() === "40x50"],
      ["width in cm", [["click", "picture-lock"], ["set", "picture-unit", "cm"], ["type", "picture-w", "2"]], () => size() === "76x57"],
      ["original size", [["click", "picture-original"]], () => size() === "4x3"],
      ["no border", [["click", "picture-border-none"]], () => !/border:/.test(style())],
      ["border by its button", [["click", "picture-border"]], () => /border: \d/.test(style())],
    ];
    for (const [name, actions, expect] of STEPS) {
      const before = html(win), n0 = countUndo(win).n;
      for (const action of actions) await act(pin, action);
      await waitFor(expect, name, 5000, 50).catch(() => null);
      await sleep(600);
      t.ok(`picture tab: ${name}`, expect() && countUndo(win).n === n0 + 1 && html(win) !== before, [style(), size(), countUndo(win).n - n0]);
    }
    const saved = () => background("return (await b.storage.local.get(clone('borderStyles'))).borderStyles;");
    const had = style();
    await inView(pin, "d.getElementById('picture-name').value = 'thin';");
    await act(pin, ["click", "picture-saved-save"]);
    await sleep(500);
    const kept = await saved();
    t.ok("picture tab: a border is saved under a name", kept.length === 1 && kept[0].name === "thin" && (await values("picture-saved"))[0] === "thin", kept);
    await act(pin, ["click", "picture-border-none"]);
    await sleep(900);
    const label = await inView(pin, "return d.getElementById('picture-saved-apply').textContent;");
    t.ok("picture tab: the button of a saved border says what it applies", label === "Apply saved", label);
    await act(pin, ["click", "picture-saved-apply"]);
    await waitFor(() => style() === had, "the saved border", 5000, 50).catch(() => null);
    t.ok("picture tab: the saved border is put on", style() === had, [style(), had]);
    await sleep(600);
    await act(pin, ["click", "picture-saved-delete"]);
    await sleep(500);
    t.ok("picture tab: the saved border is deleted", (await saved()).length === 0, await saved());
    await act(pin, ["set", "picture-unit", "px"]);
    await act(pin, ["click", "tab-text"]);
  });

  // ---- shortcuts ----
  await step("Alt+Shift+G and B", async () => {
    await fixture(win, SOURCE);
    focusEditor(win);
    caretAt(editorDoc(win), "alpha", 2);
    await sleep(300);
    pressKey(win, "G", { Alt: true, Shift: true });
    await sleep(900);
    selText(editorDoc(win), "beta", "beta");
    pressKey(win, "B", { Alt: true, Shift: true });
    await waitFor(() => isPainted(win, "beta"), "the formatting", 6000, 50).catch(() => null);
    t.ok("shortcuts Alt+Shift+G and Alt+Shift+B: formatting copied and pasted", isPainted(win, "beta") && countUndo(win).n === 1, html(win));
  });
  const KEYS = [
    ["Y", /background-color: (#ffff00|rgb\(255, 255, 0\))/],
    ["N", none("background"), [["font.highlight", { color: "#ffff00" }]]],
    ["S", /line-through/],
    ["X", none("<b>"), [["font.bold"]]],
    ["M", /text-align: center/],
    ["L", none("center"), [["para.align", { value: "center" }]]],
    ["R", /text-align: right/],
    ["J", /text-align: justify/],
  ];
  for (const [key, expect, prepare] of KEYS) {
    await step("Alt+Shift+" + key, async () => {
      await fixture(win, null, prepare);
      focusEditor(win);
      await sleep(300); // the window is activated a moment later
      const h0 = html(win);
      pressKey(win, key, { Alt: true, Shift: true });
      const h1 = await changed(win, h0), n = countUndo(win).n;
      t.ok("shortcut Alt+Shift+" + key, h1 !== h0 && expect.test(h1) && n === 1,
        { h1, steps: n, active: Services.focus.activeWindow === win, on: Services.focus.activeWindow?.document.documentElement.getAttribute("windowtype") });
    });
  }
  await step("Alt+Shift+A", async () => {
    await fixture(win);
    focusEditor(win);
    pressKey(win, "A", { Alt: true, Shift: true });
    const view = await waitFor(() => panelView(false), "the popup", 8000, 100).catch(() => null);
    t.ok("shortcut Alt+Shift+A opens the panel", !!view);
    await closePopup();
  });

  // ---- where the keyboard is ----
  // A key for a window of the program that is not a compose window.
  function keyInto(top, key, mods) {
    const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
    if (!tip.beginInputTransactionForTests(top)) throw new Error("no input transaction");
    const event = (k, keyCode) => new top.KeyboardEvent("", { key: k, keyCode });
    const held = Object.keys(mods).map((m) => event(m, { Alt: 18, Shift: 16, Control: 17 }[m]));
    for (const e of held) tip.keydown(e, tip.KEY_NON_PRINTABLE_KEY);
    tip.keydown(event(key, key.charCodeAt(0)));
    tip.keyup(event(key, key.charCodeAt(0)));
    for (const e of held.reverse()) tip.keyup(e, tip.KEY_NON_PRINTABLE_KEY);
  }
  await step("a shortcut elsewhere", async () => {
    await fixture(win);
    focusEditor(win);
    await sleep(500);
    const h0 = html(win), badge = () => actionButton(win).getAttribute("badge") || "";
    const subject = win.document.getElementById("msgSubject"), b0 = badge();
    subject.value = "Offer 12";
    subject.focus();
    await sleep(300);
    pressKey(win, "S", { Alt: true, Shift: true });
    await sleep(900);
    t.ok("a shortcut in the subject does nothing", html(win) === h0 && badge() === b0 && win.document.activeElement === subject, [html(win), badge()]);
    const top = pin.xulBrowser.ownerDocument.defaultView.top;
    top.focus();
    await inView(pin, "d.getElementById('italic').focus();");
    await sleep(500);
    const title = await inView(pin, "return [d.title, d.getElementById('serves').textContent];");
    t.ok("the pinned window names the message", title[0] === "Offer 12 - EditBird" && title[1] === "Offer 12", title);
    keyInto(top, "S", { Alt: true, Shift: true });
    const h1 = await changed(win, h0);
    t.ok("a shortcut in the pinned window acts on its message, the keyboard stays", /line-through/.test(h1) && countUndo(win).n === 1 && !inMessage(win)
      && (await inView(pin, "return d.hasFocus();")), h1);
  });

  // ---- the context menu ----
  const openMenu = (on = "p") => openContextMenu(win, editorDoc(win).querySelector(on));
  await step("context menu", async () => {
    await fixture(win);
    const menu = await openMenu();
    const labels = ours(menu).map((e) => e.getAttribute("label"));
    t.note("context menu: " + JSON.stringify(labels));
    t.ok("menu: the entries are there", ["Font", "Align right", "Horizontal line", "Clear formatting"].every((x) => labels.includes(x)), labels);
    const item = ours(menu).find((e) => e.id.endsWith("_align-right"));
    const h0 = html(win);
    item.doCommand();
    menu.hidePopup();
    const h1 = await changed(win, h0), n = countUndo(win).n;
    t.ok("menu: an entry runs its command", /text-align: right/.test(h1) && n === 1, { h1, steps: n });
  });

  await step("context menu: painter, clear all and pictures", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
    // selects the text of an element, right-clicks it and waits until the entry has done its work
    const choose = async (on, name, done = null) => {
      const d = editorDoc(win), el = d.querySelector(on);
      if (on !== "img") d.defaultView.getSelection().selectAllChildren(el);
      const menu = await openMenu(on), n0 = countUndo(win).n, h0 = html(win);
      const item = ours(menu).find((e) => e.id.endsWith(`_${name}`));
      const there = item && !item.hidden && !item.parentNode.parentNode.hidden;
      item.doCommand();
      menu.hidePopup();
      await waitFor(done || (() => html(win) !== h0), "the entry to do its work", 8000, 50).catch(() => null);
      await sleep(600); // a second step would come now
      return { there, steps: countUndo(win).n - n0 };
    };
    await fixture(win, SOURCE.replace("beta", "<i>beta</i>"));
    const none = await choose("b", "painter-pick", async () => (await painter(win)) !== "idle");
    const one = await choose("i", "painter-apply");
    t.ok("menu: copy and paste formatting", none.steps === 0 && one.steps === 1 && isPainted(win, "beta"), [none, one, html(win)]);
    const all = await choose("p:last-child b", "clear-all");
    t.ok("menu: clear all formatting", all.steps === 1 && html(win).endsWith("<p>beta gamma</p>"), [all, html(win)]);
    await fixture(win, `<p>alpha <img src="data:image/png;base64,${PNG}" alt="square" width="40" height="30"> end</p>`);
    const picture = () => editorDoc(win).querySelector("img").outerHTML;
    for (const [name, expect] of [["picture-border", /border: 1pt solid #000000/], ["picture-shadow", /box-shadow/], ["picture-corners", /border-radius: 8px/],
      ["picture-border-none", /^(?!.*border:)/], ["picture-size-original", /width="4" height="3"/]]) {
      const got = await choose("img", name);
      t.ok(`menu: ${name}`, got.there && got.steps === 1 && expect.test(picture()), [got, picture().slice(-160)]);
    }
  });

  // ---- options and Greek ----
  async function openOptions() {
    await background("await b.windows.create(clone({type: 'popup', url: b.runtime.getURL('ui/options/options.html'), width: 500, height: 400}));");
    const view = await waitFor(() => pageView("/ui/options/options.html"), "the options page", 15000, 100);
    await ready(view);
    return view;
  }
  await step("options", async () => {
    const options = await openOptions();
    await act(options, ["pick", "language", "el"]);
    await sleep(800);
    const title = await inView(options, "return [d.querySelector('h1').textContent, d.documentElement.lang];");
    t.ok("options: Greek is shown at once", title[0] === "Επιλογές του EditBird" && title[1] === "el", title);
    await act(options, ["pick", "open", "window"]);
    await sleep(800);
    const stored = await background("return (await b.storage.local.get(clone('settings'))).settings;");
    t.ok("options: stored", stored && stored.language === "el" && stored.open === "window", stored);
    options.xulBrowser.ownerDocument.defaultView.top.close();

    // the pinned window anew, in Greek
    closeAll();
    await waitFor(() => !panelView(true), "the pinned window to close", 10000, 100).catch(() => null);
    win = await freshWin();
    focusEditor(win);
    actionButton(win).click();
    pin = await pinnedView();
    t.ok("options: the button opens the window", !!pin && !panelView(false));
    const s = await shows(pin, { lang: "el", title: "Έντονη γραφή" });
    t.ok("Greek: the panel", s.ok, s.last);
    await fixture(win);
    const menu = await openMenu();
    const labels = ours(menu).map((e) => e.getAttribute("label"));
    menu.hidePopup();
    t.ok("Greek: the context menu", labels.includes("Γραμματοσειρά") && labels.includes("Στοίχιση δεξιά"), labels);
  });

  // ---- the popup: numbers of the language, and all of it in the 600 px a popup gets ----
  await step("painter button in the popup", async () => {
    closeAll();
    await background("await b.storage.local.set(clone({settings: {open: 'popup', language: 'en'}}));");
    await sleep(600);
    win = await freshWin();
    await fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await act(await openPopup(win), ["click", "painter"]);
    await sleep(900);
    t.note(`popup still open after the click on the painter: ${!!panelView(false)}`);
    await closePopup();
    await sleep(700);
    t.ok("the popup is closed: the painter is off", await painter(win) === "idle", await painter(win));
    await drag(win, "beta");
    t.ok("painter in the popup: a selection after it closed is left as it is", !isPainted(win, "beta") && countUndo(win).n === 0, html(win));
    caretAt(editorDoc(win), "alpha", 2);
    await act(await openPopup(win), ["click", "painter"]);
    await sleep(500);
    const d = editorDoc(win), el = d.querySelectorAll("p")[1];
    mouse(d, "mousedown", el, 0, 1, 0);
    await closePopup();
    await sleep(700);
    selText(d, "beta", "beta");
    mouse(d, "mouseup", el, 0, 1, 0);
    await sleep(500);
    t.ok("painter in the popup: a selection begun before it closed is painted", isPainted(win, "beta") && await painter(win) === "idle", html(win));
  });
  for (const [lang, number, points] of [["en", "10.5", "8 pt"], ["el", "10,5", "8 στ."]]) {
    await step("popup " + lang, async () => {
      closeAll();
      await background("await b.storage.local.set(clone({settings: {language: arg, open: 'popup'}, recentColors: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#804000', '#408000']}));", lang);
      await sleep(600);
      win = await freshWin();
      await fixture(win, "<p>alpha beta gamma</p>", [["font.size", { pt: 10.5 }]]);
      let view = await openPopup(win);
      const s = await shows(view, { size: number, lang });
      const more = await inView(view, "const opt = (i, v) => [...d.getElementById(i).options].find((o) => o.value === v).textContent; "
        + "return [opt('all-size', '8'), opt('size-pick', '10.5'), opt('line', '1.15')];");
      t.ok(lang + ": numbers", s.ok && more[0] === points && more[1] === number && more[2] === (lang === "el" ? "1,15" : "1.15"), [s.last, more]);
      await act(view, ["type", "size", lang === "el" ? "13,5 στ." : "13.5 pt"]);
      await waitFor(() => /13\.5pt/.test(html(win)), "the size", 5000, 50).catch(() => null);
      t.ok(lang + ": a typed number", /font-size: 13\.5pt/.test(html(win)), html(win));
      await closePopup();
      const quoted = "<p>mine</p><blockquote type=\"cite\"><p>beta</p></blockquote>";
      await fixture(win, quoted);
      view = await openPopup(win);
      await act(view, ["click", "bold"]);
      await sleep(900);
      const m = await inView(view, "const tops = [...d.querySelectorAll('#page-text .swatches')].map((r) => new Set([...r.children].map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2))).size); "
        + "return {recent: d.querySelectorAll('#recent button').length, height: d.documentElement.scrollHeight, view: " + VIEW_SIZE + "[1], tops, notice: d.getElementById('notice').textContent, condition: d.getElementById('condition').getBoundingClientRect().height, "
        + "wide: d.documentElement.scrollWidth <= " + VIEW_SIZE + "[0], "
        + "head: [...d.querySelectorAll('header button')].map((e) => [Math.round(e.getBoundingClientRect().height), e.scrollWidth - e.clientWidth])};");
      t.note("popup " + lang + ": " + JSON.stringify(m));
      t.ok(lang + ": the tabs and \"Pin\" are one line each and hold their text", m.head.length === 6 && m.head.every(([high, over]) => high < 30 && over <= 0), m.head);
      const middles = await inView(view, "return [...d.querySelectorAll('header button')].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });");
      t.ok(lang + ": the header is one line", Math.max(...middles) - Math.min(...middles) <= 4, middles);
      t.ok(lang + ": the popup with a notice fits, each row of swatches is one line", m.height <= m.view && m.view <= 600 && m.wide && m.tops.every((n) => n === 1)
        && !!m.notice && m.condition === 0 && html(win) === quoted, m);
      await closePopup();
      // the longest sentence there is
      const hidden = "alpha <style>p{color:red}</style>beta<br>gamma<br>";
      await fixture(win, hidden);
      selText(editorDoc(win), "alpha", "beta");
      view = await openPopup(win);
      await act(view, ["pick", "case", "upper"]);
      await sleep(900);
      for (const tab of ["tab-text", "tab-insert", "tab-picture", "tab-styles", "tab-lists"]) {
        await act(view, ["click", tab]);
        await sleep(500);
        const long = await inView(view, "return {tab: d.querySelector('[role=tab][aria-selected=true]').id, height: d.documentElement.scrollHeight, view: " + VIEW_SIZE + "[1], notice: d.getElementById('notice').textContent};");
        t.note("popup, the longest sentence, " + lang + ": " + JSON.stringify(long));
        t.ok(lang + ": the popup with the longest sentence fits, " + tab, long.tab === tab && long.height <= long.view && long.view <= 600
          && long.notice.length > 150 && html(win) === hidden, [long, html(win)]);
        // every sentence the line can hold, one after another: the tallest is found by measuring
        const worst = await inView(view, "const all = await (await content.fetch('/_locales/' + arg + '/messages.json')).json(); "
          + "const line = d.getElementById('notice'), was = line.textContent, page = d.documentElement; "
          + "const list = Object.entries(all).filter(([k]) => /^(error|notice)/.test(k)).map(([k, v]) => [k, v.message.replace(/\\$\\d/g, '30')]); "
          + "const measure = (text) => { line.textContent = text; return page.scrollHeight; }; "
          + "const sized = list.map(([k, text]) => [measure(text), k, text]).sort((a, b) => b[0] - a[0] || b[2].length - a[2].length); "
          + "const two = measure(sized[0][2] + ' ' + sized[1][2]); "
          + "const tops = new Set([...d.querySelectorAll('#recent button')].map((e) => Math.round(e.getBoundingClientRect().top))).size; "
          + "const recent = d.querySelectorAll('#recent button').length; measure(was); "
          + "return {sentences: list.length, height: sized[0][0], key: sized[0][1], two, recent, tops, view: " + VIEW_SIZE + "[1]};", lang);
        t.note("popup, every sentence, " + lang + ", " + tab + ": " + JSON.stringify(worst));
        t.ok(lang + ": the tallest sentence leaves 16 px or more, eight recent colours in one line, " + tab, worst.sentences > 40
          && worst.height <= 584 && worst.view <= 600 && (tab !== "tab-text" || (worst.recent === 8 && worst.tops === 1)), worst);
        t.ok(lang + ": two sentences together do not make the popup scroll, " + tab, worst.two <= 600, worst);
      }
      await closePopup();
    });
  }

  await background("await b.storage.local.clear();");

  await step("Normal follows the mail program's font: in the options of Normal", async () => {
    closeAll();
    await sleep(300);
    win = await freshWin();
    await fixture(win, "<p>alpha beta</p>");
    await run(win, "style.change", { id: "normal", def: { font: "Georgia", sizePt: 10 } });
    await sleep(300);
    const view = await openPopup(win);
    await act(view, ["click", "tab-styles"]);
    await waitFor(() => inView(view, "return !!d.querySelector('#gallery [data-style=normal]');"), "the gallery", 8000, 100);
    const menu = () => inView(view, "const e = d.getElementById('style-follow'); return [!d.getElementById('style-menu').hidden, e.hidden, e.disabled, e.textContent];");
    await act(view, ["click", "style-options"]);
    const at = await menu();
    t.ok("options of Normal: the entry is there and can be used", at[0] && !at[1] && !at[2] && !!at[3], at);
    await act(view, ["click", "style-follow"]);
    await waitFor(() => !/data-cs-style/.test(html(win)), "Normal without a mark", 8000, 100).catch(() => null);
    t.ok("options of Normal: the paragraph is the mail program's again", !/data-cs-style|Georgia/.test(html(win)), html(win));
    await sleep(600);
    await act(view, ["click", "style-options"]);
    const after = await menu();
    t.ok("options of Normal: nothing left to take back", !after[1] && after[2], after);
    await closePopup();
    await background("await b.storage.local.clear();");
  });

  // ---- a low screen ----
  // A display scale at which the screen is 500 px high, by a preference of the mail program: the popup and the
  // windows of the add-on do not go over its edges, and what does not fit is scrolled to.
  await step("a low screen", async () => {
    const main = mainWindow();
    // the mail program makes its windows fit such a screen and stores their size: they get theirs back
    const size = (w) => [Math.round(w.outerWidth), Math.round(w.outerHeight)], own = [size(main), size(win)];
    Services.prefs.setStringPref(SCALE_BEFORE, Services.prefs.getStringPref(SCALE, ""));
    setScale(String(main.devicePixelRatio * main.screen.availHeight / 500));
    try {
      await sleep(1500);
      closeAll();
      win = await freshWin();
      win.resizeTo(620, 400);
      const seen = [], stops = [];
      let under = null;
      for (const at of [0, 180]) {
        win.moveTo(0, at);
        await sleep(500);
        await fixture(win);
        const view = await openPopup(win);
        for (let i = 0; i < 4; i++) {
          pressKey(win, "Tab");
          await sleep(150);
          stops.push(await inView(view, "return d.activeElement.id;"));
        }
        // a notice of three lines and more, and the keyboard from the last control to the first
        if (at === 0) {
          under = await inView(view, "const n = d.getElementById('notice'), wait = () => new Promise((r) => content.setTimeout(r, 200)), out = []; "
            + "for (const times of [2, 4]) { n.textContent = 'A sentence that stands in the notice of the popup, about as long as this one. '.repeat(times); await wait(); "
            + "for (const e of [...d.querySelectorAll('button, input, select')].reverse()) { if (e.closest('header') || e.disabled || !e.getClientRects().length) continue; "
            + "e.focus(); const more = n.getBoundingClientRect().bottom - e.getBoundingClientRect().top; if (more > 0.5) out.push([times, e.id, Math.round(more)]); } } "
            + "const high = Math.round(n.getBoundingClientRect().height); n.textContent = ''; d.body.scrollTop = 0; await wait(); return [high, out];");
        }
        for (const tab of ["tab-text", "tab-styles", "tab-insert"]) {
          await act(view, ["click", tab]);
          await sleep(700);
          seen.push([at, tab, ...await inView(view, "const from = content.screen.availTop, end = from + content.screen.availHeight, out = []; "
            + "for (const e of d.querySelectorAll('button, input, select')) { if (!e.getClientRects().length) continue; e.scrollIntoView({block: 'nearest'}); "
            + "const r = e.getBoundingClientRect(), hit = d.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), y = content.mozInnerScreenY; "
            + "if (!(hit && (hit === e || e.contains(hit))) || y + r.bottom > end + 1 || y + r.top < from) out.push(e.id || e.textContent); } "
            + "return [Math.round(content.mozInnerScreenY - from), content.innerHeight, content.screen.availHeight, out, d.body.scrollHeight];")]);
        }
        await closePopup();
      }
      t.note("low screen, popup: " + JSON.stringify(seen));
      t.ok("low screen: the popup ends at the edge of the screen and every control can be reached", seen.length === 6
        && seen.every(([, , top, high, tall, out]) => top >= 0 && top + high <= tall + 1 && tall <= 502 && out.length === 0), seen);
      // above the button the mail program puts it at the top of the screen, over the button too
      const above = seen.filter(([at]) => at === 180);
      t.ok("low screen: above its button the popup is as high as its content or as the screen", above.length === 3
        && above.every(([, , , high, tall, , content]) => high >= Math.min(content, tall - 4)), above);
      t.ok("low screen: a control that gets the keyboard stands below the notice, however long that is", under?.[0] > 50 && under[1].length === 0, under);
      t.ok("low screen: Tab goes from control to control in the popup, not to what scrolls", stops.length === 8
        && [stops.slice(0, 4), stops.slice(4)].every((four) => four[0] === "tab-text" && new Set(four).size === 4 && !four.includes("")), stops);
      const sizes = [];
      const view = await openPopup(win);
      await act(view, ["click", "pin"]);
      await pinnedView();
      await run(win, "blocks.window");
      await run(win, "check.window");
      await waitFor(() => pageView("/ui/library/") && pageView("/ui/check/"), "the windows", 15000, 100);
      await sleep(1500);
      for (const page of [panelView(true), pageView("/ui/library/"), pageView("/ui/check/")]) {
        const top = page.xulBrowser.ownerDocument.defaultView.top, s = top.screen;
        sizes.push([Math.round(top.screenX - s.availLeft), Math.round(top.screenY - s.availTop), Math.round(top.outerWidth), Math.round(top.outerHeight), Math.round(s.availWidth), Math.round(s.availHeight)]);
        top.close();
      }
      t.ok("low screen: a window that is larger than the screen is made to fit, its title bar in sight",
        sizes.every(([x, y, w, h, wide, tall]) => x >= -1 && y >= -1 && x + w <= wide + 1 && y + h <= tall + 1), sizes);
      const { toolBounds } = JSON.parse(await background("return JSON.stringify(await b.storage.local.get(clone('toolBounds')));"));
      t.ok("low screen: the size the pinned window was asked for is kept, not the one of the screen", toolBounds?.width === 380 && toolBounds?.height === 700, toolBounds);
    } finally {
      await scaleBack();
      const small = size(main);
      for (const [w, [wide, tall]] of [[main, own[0]], [win, own[1]]]) if (!w.closed) w.resizeTo(wide, tall);
      await sleep(500);
      t.note("low screen, main window before, after, given back: " + JSON.stringify([own[0], small, size(main)]));
      closeAll();
      await background("await b.storage.local.clear();");
    }
  });

  // ---- a compose window that is open when the add-on comes ----

  // An update closes every window of the add-on, so one that is found waits for them. The mail program's
  // own call is made, with a version that only counts.
  await step("an update waits", async () => {
    const { AddonManagerPrivate } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    closeAll();
    win = await freshWin();
    await fixture(win);
    for (const [asleep, isWindowLast] of [[false, false], [true, false], [false, true], [true, true]]) {
      let installed = 0;
      await runOpening(win, "blocks.window");
      const library = await waitFor(() => pageView("/ui/library/"), "the window", 15000, 100).catch((e) => {
        throw new Error(`${e.message}: ${JSON.stringify({ asleep, isWindowLast, pages: views().map(specOf), background: extension().backgroundState })}`);
      });
      await background("await b.tabs.create(clone({url: b.runtime.getURL('ui/options/options.html')}));");
      const options = await waitFor(() => pageView("/ui/options/"), "the options", 15000, 100);
      await sleep(500);
      if (asleep) await extension().terminateBackground({ ignoreDevToolsAttached: true });
      AddonManagerPrivate.getUpgradeListener(ENV.addonId)({ version: "9.9.9", install: () => { installed += 1; } });
      await sleep(2000);
      const seen = [installed];
      const close = [() => library.xulBrowser.ownerDocument.defaultView.top.close(),
        () => inView(options, "content.setTimeout(() => content.wrappedJSObject.close(), 0);")];
      if (isWindowLast) close.reverse();
      await close[0]();
      await sleep(2000);
      seen.push(installed);
      if (asleep) await extension().terminateBackground({ ignoreDevToolsAttached: true });
      await close[1]();
      await waitFor(() => installed, "the update", 6000, 100).catch(() => null);
      await sleep(1500);
      seen.push(installed);
      t.ok(`an update waits for the last page of the add-on, a ${isWindowLast ? "window" : "tab"}, and goes in once` + (asleep ? ", background page asleep" : ""), seen.join() === "0,0,1", seen);
      delete extension().upgrade;
    }
  });

  await step("open windows", async () => {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    closeAll();
    win = await freshWin();
    const folder = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    folder.initWithPath(ENV.addonFile);
    const CTRL_B = "<p>alpha <b>beta</b> gamma</p>";
    const WAYS = [["installed again", () => AddonManager.installTemporaryAddon(folder)], ["switched off and on", async () => {
      const addon = await AddonManager.getAddonByID(ENV.addonId);
      await addon.disable();
      await sleep(800);
      await fixture(win);
      focusEditor(win);
      await sleep(300);
      pressKey(win, "b", { Control: true });
      await sleep(300);
      t.ok("switched off: the editor has its keys back", html(win) === CTRL_B, html(win));
      await addon.enable();
    }]];
    for (const [name, go] of WAYS) {
      await fixture(win);
      await go();
      await commandsReady(win);
      await fixture(win, "<p><b>bo</b>ld <u>un</u>der end beta</p>");
      const d = editorDoc(win);
      d.defaultView.getSelection().selectAllChildren(d.body.querySelector("p"));
      focusEditor(win);
      await sleep(300);
      const h0 = html(win);
      pressKey(win, "b", { Control: true });
      const h1 = await changed(win, h0), n = countUndo(win).n;
      t.ok("open window, " + name + ": Ctrl+B is the command of the add-on, once", h1 === "<p><b>bold <u>un</u>der end beta</b></p>" && n === 1, { h1, n });
      await waitFor(() => actionButton(win), "the button", 8000, 100);
      const s = await shows(await openPopup(win), { bold: "true", disabled: false });
      t.ok("open window, " + name + ": the panel works", s.ok, s.last);
      await closePopup();
    }
  });
  closeAll();
  return t.result();
}
