/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Helpers of the end-to-end suites. run.py puts this file in front of a suite; the whole text
// runs in the chrome context of a test mail program. ENV = {addonDir, addonFile, addonId, fixtures, outDir}.
/* eslint-disable no-undef, no-unused-vars */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what = "condition", ms = 30000, step = 200) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
    await sleep(step);
  }
}

// ---- the program ----
// Which mail program the suite runs in. Where two of them rightly differ, a case asks here and expects
// what is right in that one.
const PROGRAM = { name: Services.appinfo.name, version: Services.appinfo.version, major: parseInt(Services.appinfo.version, 10) };
// In 161 the sizes of a window have fractions (369.6); in 153 they are whole numbers.
const FRACTIONS = PROGRAM.major >= 161;
// Code of a page: its view as [width, height], to hold against scrollWidth, scrollHeight and rounded
// edges, which are whole numbers in both. With fractions the nearest whole number counts, but only in a
// direction in which the page cannot be scrolled at all: a page that runs over by less than one pixel is
// still found.
const VIEW_SIZE = FRACTIONS
  ? "[[content.innerWidth, content.scrollMaxX], [content.innerHeight, content.scrollMaxY]].map(([size, more]) => (more ? size : Math.round(size)))"
  : "[content.innerWidth, content.innerHeight]";
// The display scale when the suite begins, and whether a preference of the program sets it: a run that was
// killed can have left one.
const scaleLine = (ratio, pref = "layout.css.devPixelsPerPx") => `scale ${ratio > 0 ? Math.round(100 * ratio) + " %" : "unknown, no main window yet"}, ${pref} `
  + (Services.prefs.prefHasUserValue(pref) ? Services.prefs.getStringPref(pref) : "not set");
const SCALE_AT_START = scaleLine(Services.wm.getMostRecentWindow("mail:3pane")?.devicePixelRatio);
// The first line of every suite; run.py puts it there.
const programLine = () => `NOTE program: ${PROGRAM.name} ${PROGRAM.version}, window sizes `
  + (FRACTIONS ? "with fractions: a view that cannot be scrolled counts in whole pixels" : "in whole pixels, taken as they are") + `; ${SCALE_AT_START}`;

// ---- add-on ----
// Installs (or re-installs) src/ as a temporary add-on. It is gone at the next start.
async function installAddon() {
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  f.initWithPath(ENV.addonFile);
  for (const w of composeWindows()) closeNoSave(w);
  Services.obs.notifyObservers(null, "startupcache-invalidate");
  const a = await AddonManager.installTemporaryAddon(f);
  if (a.id !== ENV.addonId || !a.isActive) throw new Error("add-on not active: " + a.id);
  await sleep(500);
}

// The background page of the add-on, awake. It goes to rest after a while without an event, and to one that
// is on its way there wakeupBackground() does nothing: what is asked of it then is never answered. So its
// time begins anew first, as with an event, and it counts only when it runs.
async function backgroundPage() {
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  return waitFor(async () => {
    const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId);
    extension.emit("background-script-reset-idle", { reason: "event" });
    await extension.wakeupBackground();
    return extension.backgroundState === "running"
      && [...extension.views].find((v) => v.viewType === "background" && v.xulBrowser?.messageManager);
  }, "background page", 30000, 50);
}

// ---- compose windows ----
function composeWindows() { return [...Services.wm.getEnumerator("msgcompose")]; }
function mainWindow() { return Services.wm.getMostRecentWindow("mail:3pane"); }
function editorOf(win) { return win.GetCurrentEditor(); }
function editorDoc(win) { return win.GetCurrentEditor().document; }
function bodyHTML(win) { return editorDoc(win).body.innerHTML; }

async function waitComposeReady(before = new Set()) {
  const win = await waitFor(() => composeWindows().find((w) => !before.has(w)), "compose window");
  await waitFor(() => win.gMsgCompose && win.gLoadingComplete !== false && win.GetCurrentEditor && win.GetCurrentEditor(), "editor ready");
  await waitFor(() => win.document.documentElement.getAttribute("windowtype") === "msgcompose" && win.gContentChanged !== undefined, "compose init");
  await sleep(1500);
  return win;
}

// A new compose window; opts {subject, to, plain, identity}.
async function openCompose(opts = {}) {
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const before = new Set(composeWindows());
  const params = Cc["@mozilla.org/messengercompose/composeparams;1"].createInstance(Ci.nsIMsgComposeParams);
  const fields = Cc["@mozilla.org/messengercompose/composefields;1"].createInstance(Ci.nsIMsgCompFields);
  fields.to = opts.to || "someone@example.test";
  fields.subject = opts.subject || "test";
  params.type = Ci.nsIMsgCompType.New;
  params.format = opts.plain ? Ci.nsIMsgCompFormat.PlainText : Ci.nsIMsgCompFormat.HTML;
  params.composeFields = fields;
  params.identity = MailServices.accounts.getIdentity(opts.identity || "id1");
  MailServices.compose.OpenComposeWindowWithParams(null, params);
  return waitComposeReady(before);
}

// Reply / forward / draft of a stored message.
async function openFromHdr(type, hdr, identityKey) {
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const before = new Set(composeWindows());
  const id = identityKey ? MailServices.accounts.getIdentity(identityKey) : null;
  MailServices.compose.OpenComposeWindow(null, hdr, hdr.folder.getUriForMsg(hdr), type, Ci.nsIMsgCompFormat.HTML, id, null, null);
  return waitComposeReady(before);
}

function closeNoSave(win) {
  win.gContentChanged = false;
  if (win.gMsgCompose) win.gMsgCompose.bodyModified = false;
  win.close();
}
function closeAll() { for (const w of composeWindows()) closeNoSave(w); }

// ---- code in the compose script ----
// The sandbox of the add-on's compose scripts inside the editor document.
function contentScriptContext(win) {
  const { ExtensionContent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionContent.sys.mjs");
  return ExtensionContent.getContextByExtensionId(ENV.addonId, editorDoc(win).defaultView);
}
// Runs `body` (an async function body, `arg` in scope) in that sandbox; the value comes back as JSON.
async function csEval(win, body, arg = null) {
  const ctx = await waitFor(() => contentScriptContext(win), "compose script context", 15000, 100);
  const sb = ctx.cloneScope;
  const key = "__t" + Math.random().toString(36).slice(2);
  Cu.evalInSandbox("globalThis." + key + "={};(async()=>{const arg=" + JSON.stringify(arg) + ";" + body
    + "\n})().then(v=>{globalThis." + key + ".r=JSON.stringify({ok:true,v:v===undefined?null:v});},e=>{globalThis."
    + key + ".r=JSON.stringify({ok:false,e:String(e),s:e&&e.stack});});", sb);
  const r = await waitFor(() => Cu.evalInSandbox("globalThis." + key + ".r", sb), "compose script result", 60000, 20);
  const o = JSON.parse(r);
  if (!o.ok) throw new Error("in compose script: " + o.e + "\n" + o.s);
  return o.v;
}

// Waits until the compose script knows the kind of window: commands answer "not-ready" before.
const commandsReady = (win) => waitFor(() => csEval(win, "return CS.commands.isPlainText() !== null"), "the commands", 15000, 50);

// Runs a command that opens a window; one that is refused is said here and not waited for.
async function runOpening(win, id, args = {}) {
  const result = await csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  if (!result.ok) throw new Error(`${id} opens no window: ${JSON.stringify(result)}`);
  return result;
}
// The commands that the compose scripts register by name, as the source has them.
async function commandNames() {
  const { js } = JSON.parse(await IOUtils.readUTF8(PathUtils.join(ENV.addonDir, "manifest.json"))).compose_scripts[0];
  const names = [];
  for (const file of js.filter((f) => f.startsWith("compose/"))) {
    const source = await IOUtils.readUTF8(PathUtils.join(ENV.addonDir, ...file.split("/")));
    names.push(...[...source.matchAll(/\bregister\("([\w.]+)"/g)].map((m) => m[1]));
  }
  return names;
}

// In a reply the add-on puts its own header in when the window has opened. The compose script says when
// that is over, so a case does not start in the middle of it.
const replyHeaderDone = (win) => csEval(win, "await CS.replyHeaderDone;");

// Closes all compose windows and opens one; opts {reply: true} answers the stored source message.
async function freshWin(opts = {}) {
  closeAll();
  await sleep(300);
  const win = opts.reply
    ? await openFromHdr(Ci.nsIMsgCompType.Reply, await sourceMessage(), "id2")
    : await openCompose(opts);
  await commandsReady(win);
  if (opts.reply) await replyHeaderDone(win);
  return win;
}

// ---- stored messages ----
function localFolder(name) {
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const root = MailServices.accounts.localFoldersServer.rootFolder;
  if (!root.containsChildNamed(name)) root.createSubfolder(name, null);
  return root.getChildNamed(name);
}
async function addMessage(folderName, raw) {
  const f = localFolder(folderName);
  f.QueryInterface(Ci.nsIMsgLocalMailFolder);
  f.addMessage(raw.replace(/\r?\n/g, "\r\n"));
  await sleep(800);
}
async function storedMessage(folderName, subject, raw) {
  const find = () => [...localFolder(folderName).messages].find((m) => m.mime2DecodedSubject === subject);
  if (!find()) await addMessage(folderName, raw);
  return find();
}
// The message the reply cases answer: a style block, a table and a cid: picture.
async function sourceMessage() {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==";
  return storedMessage("TestSource", "test quoted source", `From: Some One <someone@example.test>
To: other@example.test
Subject: test quoted source
Date: Wed, 23 Dec 2026 10:00:00 +0200
Message-ID: <source-1@example.test>
MIME-Version: 1.0
Content-Type: multipart/related; boundary="BB"

--BB
Content-Type: text/html; charset=UTF-8

<html><head><style>p.x{color:#1f4e79;font-size:13pt}</style></head><body><p class="x">Source para <b>bold</b></p>
<table border="1" style="border-collapse:collapse"><tr><td style="background:#ddebf7">Q1</td><td>Q2</td></tr></table><p>Image: <img src="cid:im1@x" width="20" height="20"></p></body></html>
--BB
Content-Type: image/png; name="im1.png"
Content-ID: <im1@x>
Content-Disposition: inline; filename="im1.png"
Content-Transfer-Encoding: base64

${PNG}
--BB--
`);
}
// A message from test/fixtures, stored once.
async function fixtureMessage(file) {
  const raw = await IOUtils.readUTF8(PathUtils.join(ENV.fixtures, file));
  return storedMessage("TestFixtures", /^Subject: (?:Re: )?(.*?)\r?$/m.exec(raw)[1], raw);
}

function readBinary(path) {
  const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  f.initWithPath(path);
  const fis = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
  fis.init(f, 1, 0, 0);
  const bis = Cc["@mozilla.org/binaryinputstream;1"].createInstance(Ci.nsIBinaryInputStream);
  bis.setInputStream(fis);
  const data = bis.readBytes(bis.available());
  bis.close();
  return data;
}

// Send Later: the message is written as it would be sent and lands in Unsent Messages.
// The stored source goes to ENV.outDir/<name>.eml; returns the path.
async function sendLaterTo(win, name) {
  if (!ENV.outDir) throw new Error("set CS_E2E_OUT: the message must be written to a file");
  const folder = () => localFolder("Unsent Messages");
  const count = () => folder().getTotalMessages(false);
  const n = count();
  win.goDoCommand("cmd_sendLater");
  await waitFor(() => win.closed, "compose window to close after Send Later", 60000);
  await waitFor(() => count() > n, "stored message", 30000);
  await sleep(500);
  const mbox = readBinary(folder().filePath.path);
  const i = mbox.lastIndexOf("\nFrom - ");
  const msg = mbox.slice(i < 0 ? 0 : i + 1).replace(/^From - .*\r?\n/, "");
  const path = PathUtils.join(ENV.outDir, name + ".eml");
  await IOUtils.write(path, Uint8Array.from(msg, (c) => c.charCodeAt(0)));
  return path;
}

// ---- synthesised input into the editor ----
function tipFor(win) {
  const w = editorDoc(win).defaultView;
  const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
  if (!tip.beginInputTransactionForTests(w)) throw new Error("no input transaction");
  return [w, tip];
}
function typeText(win, text) {
  const [w, tip] = tipFor(win);
  for (const ch of text) {
    const e = new w.KeyboardEvent("", { key: ch === "\n" ? "Enter" : ch });
    tip.keydown(e);
    tip.keyup(e);
  }
}
function pressKey(win, key, mods = {}) {
  const [w, tip] = tipFor(win);
  const held = [];
  for (const k of ["Control", "Shift", "Alt"]) {
    if (mods[k]) {
      const e = new w.KeyboardEvent("", { key: k });
      tip.keydown(e);
      held.push(e);
    }
  }
  const e = new w.KeyboardEvent("", { key, keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0 });
  tip.keydown(e);
  tip.keyup(e);
  for (const x of held.reverse()) tip.keyup(x);
}
function mouse(d, type, el, button, count, modifiers) {
  const W = d.defaultView, r = el.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
  if (W.windowUtils.sendMouseEvent) W.windowUtils.sendMouseEvent(type, x, y, button, count, modifiers);
  else W.synthesizeMouseEvent(type, x, y, { button, clickCount: count, modifiers }, {});
}
// Ctrl+click on a cell: Gecko's own cell selection.
function ctrlClick(d, el) {
  for (const t of ["mousemove", "mousedown", "mouseup"]) mouse(d, t, el, 0, t === "mousemove" ? 0 : 1, 2);
}
// Right-clicks an element of the message and answers the menu when it holds what belongs to that place: the
// background page is asked when the menu opens and then has the entries of the add-on built anew (fitMenu
// in src/background.js), so ours go out of the open menu and come in again. When they do not come, the error
// says how far it got: "shown", when the mail program told the add-on of the menu; "rebuilt", when the mail
// program was asked to build the entries anew and whether it still knew the menu; "next", whether the menu after
// that gets its entries (if not, something in the background page never ended).
async function openContextMenu(win, el) {
  const menu = win.document.getElementById("msgComposeContext");
  const ours = (nodes) => [...nodes].some((n) => /^editbird/.test(n.id));
  await waitFor(() => menu.state === "closed", "the last context menu to close", 8000, 20);
  await backgroundPage(); // one that goes to rest just as the menu opens never fits it
  win.focus();
  win.document.getElementById("messageEditor").focus();
  let fitted = false;
  const start = Date.now(), seen = [], told = [], rebuilt = [];
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId), builder = ExtensionParent.apiManager.global.gMenuBuilder;
  const rebuild = builder.rebuildMenu, onTold = () => told.push(`${Date.now() - start} ms`);
  let watch = null;
  try {
    builder.rebuildMenu = function (...args) {
      rebuilt.push(`${Date.now() - start} ms, menu ${this.contextData ? "known" : "not known"}`);
      return rebuild.apply(this, args);
    };
    extension.on("webext-menu-shown", onTold);
    watch = new win.MutationObserver((records) => {
      for (const r of records) seen.push(`${Date.now() - start} ms -${[...r.removedNodes].map((n) => n.id)} +${[...r.addedNodes].map((n) => n.id)}`);
      if (records.some((r) => ours(r.removedNodes)) && ours(menu.children)) fitted = true;
    });
    watch.observe(menu, { childList: true });
    rightClick(editorDoc(win), el);
    await waitFor(() => menu.state === "open", "the context menu", 8000, 20);
    await waitFor(() => fitted, "the entries of that place", 15000, 20).catch(async (e) => {
      const state = `${e.message}: menu ${menu.state}, background ${extension.backgroundState}, focus ${win.document.activeElement?.id}, `
        + `active ${Services.focus.activeWindow === win}, seen ${JSON.stringify(seen)}, shown ${JSON.stringify(told)}, rebuilt ${JSON.stringify(rebuilt)}`;
      menu.hidePopup();
      await sleep(300);
      fitted = false;
      rightClick(editorDoc(win), el);
      const next = await waitFor(() => fitted, "the next menu", 12000, 20).catch(() => false);
      menu.hidePopup();
      throw new Error(`${state}, next ${next ? "has them" : "has none either"}`);
    });
  } finally {
    watch?.disconnect();
    builder.rebuildMenu = rebuild;
    extension.off("webext-menu-shown", onTold);
  }
  return menu;
}
function rightClick(d, el) {
  mouse(d, "mousemove", el, 0, 0, 0);
  mouse(d, "mousedown", el, 2, 1, 0);
  mouse(d, "mouseup", el, 2, 1, 0);
  mouse(d, "contextmenu", el, 2, 1, 0);
}

// ---- selection and undo ----
// Drops the undo history (after a fixture was written straight into the document).
function clearUndo(win) {
  const e = editorOf(win);
  if (e.clearUndoRedo) e.clearUndoRedo();
  else { e.enableUndo(false); e.enableUndo(true); }
}
const cmd = (win, c) => win.goDoCommand(c);
// Undo until nothing is left; number of steps and the body after each of the first three; then redo.
function countUndo(win) {
  const ed = editorOf(win), b = editorDoc(win).body, first = [];
  let n = 0;
  while (ed.canUndo && n < 50) {
    ed.undo(1);
    n++;
    if (first.length < 3) first.push(b.innerHTML);
  }
  for (let i = 0; i < n; i++) ed.redo(1);
  return { n, first };
}
// (text node, offset) of a text; `off` counts from the start of the found text.
function at(d, text, off = 1) {
  const w = d.createTreeWalker(d.body, 4);
  let n;
  while ((n = w.nextNode())) {
    const i = n.data.indexOf(text);
    if (i >= 0) return [n, i + off];
  }
  throw new Error("text not found: " + text);
}
// What read() finds while the add-on's display sheet for a dark editor (compose/ground.js) is taken out:
// the looks that the message itself has. It goes by its address, as scripting.removeCSS does it, and
// comes back afterwards.
async function asWritten(d, read) {
  await sleep(300); // it is put in a moment after a change
  const utils = d.defaultView.windowUtils;
  const ours = () => InspectorUtils.getAllStyleSheets(d, false).filter((s) => [...s.cssRules].some((r) => r.cssText.includes("--editbird-ground"))).map((s) => s.href);
  const out = ours();
  for (const href of out) utils.removeSheetUsingURIString(href, utils.USER_SHEET);
  try {
    if (ours().length) throw new Error("the display sheet is still there");
    return await read();
  } finally {
    for (const href of out) utils.loadSheetUsingURIString(href, utils.USER_SHEET);
  }
}
function caretAt(d, text, off = 1) { d.defaultView.getSelection().collapse(...at(d, text, off)); }
function selText(d, from, to) {
  d.defaultView.getSelection().setBaseAndExtent(...at(d, from, 0), ...at(d, to, to.length));
}
// Selection as a comparable string: child-index paths from the body.
function selStr(d) {
  const s = d.defaultView.getSelection();
  const p = (n) => {
    const o = [];
    for (; n && n !== d.body; n = n.parentNode) o.unshift([...n.parentNode.childNodes].indexOf(n));
    return o.join(".");
  };
  const o = [];
  for (let i = 0; i < s.rangeCount; i++) {
    const r = s.getRangeAt(i);
    o.push(p(r.startContainer) + ":" + r.startOffset + (r.collapsed ? "" : "-" + p(r.endContainer) + ":" + r.endOffset));
  }
  return o.join(" | ") || "none";
}

// ---- text helpers ----
const kill = (s, n = 160) => s.replace(/base64,[A-Za-z0-9+/=]{40,}/g, "base64,<b64>").slice(0, n);
// First difference of two strings with some context, or null.
function sdiff(a, b) {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return { at: i, want: kill(a.slice(Math.max(0, i - 60), i + 120), 220), got: kill(b.slice(Math.max(0, i - 60), i + 120), 220), lenWant: a.length, lenGot: b.length };
}

// ---- replies ----
// The writer's own signature: the quote may hold one of its writer.
const quoteGuard = (d) => ({
  prefix: d.querySelector(".moz-cite-prefix"), quote: d.querySelector("blockquote[type=cite]"),
  signature: [...d.querySelectorAll(".moz-signature")].findLast((e) => !e.closest("blockquote")) ?? null,
});
// Puts own HTML into a reply: "top" (instead of the empty first line), "between" (prefix and
// quote) or "end" (above the signature).
function ownText(d, html, where) {
  const h = d.createElement("div");
  h.innerHTML = html;
  const g = quoteGuard(d);
  const ref = where === "top" ? g.prefix : where === "between" ? g.quote : g.signature;
  if (where !== "between") {
    while (ref.previousSibling && ref.previousSibling !== (where === "end" ? g.quote : null)) ref.previousSibling.remove();
  }
  ref.before(...h.childNodes);
}

// ---- result lines ----
function checker() {
  const lines = [];
  let passed = 0, failed = 0;
  return {
    lines,
    ok(name, cond, detail) {
      if (cond) passed++;
      else failed++;
      lines.push((cond ? "PASS " : "FAIL ") + name + (cond ? "" : " " + kill(JSON.stringify(detail === undefined ? null : detail), 400)));
      return !!cond;
    },
    note(text) { lines.push("NOTE " + text); },
    result(extra = {}) { return { lines, passed, failed, ...extra }; },
  };
}

// ---- one door case ----
/* c = { name,
     html      fixture, written into the body before the undo history is cleared (omit: window as it is)
     setup(d)  more DOM work on the fixture
     prior(d)  puts the caret where a letter is typed first (an own undo step)
     sel(d)    the selection of the user
     island(d) element or [first, last]
     engine(view, map)   for CS.door.replace
     css       styleWithCSS during the insert
     guard(d)  {name: element}: parts that must stay byte-equal
     type: false = no typing checks } */
async function runCase(win, c) {
  const r = { name: c.name, fail: [] }, d = editorDoc(win), ed = editorOf(win), b = d.body, W = d.defaultView;
  const bad = (k, v) => { r.fail.push(k); r[k] = v; };
  if (c.html !== undefined) b.innerHTML = c.html;
  if (c.setup) c.setup(d);
  clearUndo(win);
  await sleep(60);
  if (c.html !== undefined && !c.setup && sdiff(c.html, b.innerHTML)) r.fixtureChanged = sdiff(c.html, b.innerHTML);
  if (c.prior) {
    c.prior(d);
    typeText(win, "w");
    await sleep(50);
  }
  c.sel(d);
  if (c.scrollTo !== undefined) { W.scrollTo(0, c.scrollTo); await sleep(100); }
  const u0 = countUndo(win).n;
  c.sel(d);
  if (c.scrollTo !== undefined) { W.scrollTo(0, c.scrollTo); await sleep(50); }
  if (c.css !== undefined) d.execCommand("styleWithCSS", false, c.css);
  const css0 = d.queryCommandState("styleWithCSS");
  const B0 = b.innerHTML, S0 = selStr(d), Y0 = W.scrollY;
  const guards = c.guard ? Object.fromEntries(Object.entries(c.guard(d)).map(([k, e]) => [k, e.outerHTML])) : {};
  const guardCheck = (when) => {
    if (!c.guard) return;
    const g = c.guard(d);
    for (const k in guards) if (!g[k] || g[k].outerHTML !== guards[k]) bad("guard " + k + " " + when, sdiff(guards[k], g[k] ? g[k].outerHTML : ""));
  };
  // Expected: the same engine on a clone of the whole body, plus what the door says it normalised.
  const isl = c.island(d), orig = Array.isArray(isl) ? isl : [isl, isl];
  const P = (n) => { const p = []; for (; n !== b; n = n.parentNode) p.unshift([...n.parentNode.childNodes].indexOf(n)); return p; };
  const paths = orig.map(P);
  const walk = (p, root) => p.reduce((x, i) => x.childNodes[i], root);
  const cb = b.cloneNode(true), cf = walk(paths[0], cb), cl = walk(paths[1], cb);
  const expected = (rep) => {
    const lim = [cf.previousSibling, cl.nextSibling, cf.parentNode];
    const inIsland = (x) => {
      if (rep.edge && rep.edge.climb) return true;
      for (let n = lim[0] ? lim[0].nextSibling : lim[2].firstChild; n && n !== lim[1]; n = n.nextSibling) if (n.contains(x)) return true;
      return false;
    };
    let end = null;
    if (rep.edge && rep.edge.addNl) {
      const p = rep.island.path;
      end = walk(p.slice(0, -1), cb);
      end = [end, end.childNodes[p.at(-1) + rep.island.count] || null];
    }
    const h = d.createElement("div");
    cf.before(h);
    for (let n = cf; n;) {
      const nx = n === cl ? null : n.nextSibling;
      h.appendChild(n);
      n = nx;
    }
    c.engine(h, () => null);
    if (rep.filledCells) {
      for (const cell of h.querySelectorAll("td,th")) if (!cell.querySelector("br,img,hr,table,ul,ol") && !/[^ \t\r\n]/.test(cell.textContent)) cell.append(d.createElement("br"));
    }
    h.replaceWith(...h.childNodes);
    if (end) end[0].insertBefore(d.createTextNode("\n"), end[1]);
    if (rep.normalised) {
      for (const l of cb.querySelectorAll("ul,ol")) if (inIsland(l)) for (const k of [...l.childNodes]) if (k.nodeType === 3 && !k.data.trim()) k.remove();
      for (const t of cb.querySelectorAll("table")) {
        if ([...t.children].some((x) => x.nodeName === "TR")) {
          const y = d.createElement("tbody");
          y.append(...t.children);
          t.append(y);
        }
      }
      for (const p of cb.querySelectorAll("p,h1,h2,h3")) {
        if (p.querySelector("table,p,div,ul,ol,blockquote")) {
          const y = d.createElement("div");
          for (const k of p.attributes) y.setAttribute(k.name, k.value);
          y.append(...p.childNodes);
          p.replaceWith(y);
        }
      }
    }
    return cb.innerHTML;
  };
  // hand the island to the door by path
  r.door = await csEval(win, "const a=CS.island.resolve(arg.p[0],document.body),z=CS.island.resolve(arg.p[1],document.body);const t=performance.now(),r=CS.door.replace([a,z],(" + c.engine.toString() + "));return {...r,ms:Math.round(performance.now()-t)};", { p: paths });
  if (c.settle) await sleep(c.settle);
  else if (c.scrollTo !== undefined) await sleep(150);
  const E = expected(r.door), A = b.innerHTML, S1 = selStr(d);
  r.sel = [S0, S1];
  const ek = Object.entries(r.door.edge || {}).filter((x) => x[1]).map((x) => x.join("=")).join(" ");
  if (ek) r.note = "edge " + ek;
  if (!r.door.ok) bad("doorDiff", r.door.diff || "not ok");
  // c.sizesWritten: the door writes the size of a picture that had none, which E does not know of
  if ((c.sizesWritten ? A.replace(c.sizesWritten, "") : A) !== E) bad("structure", sdiff(E, A));
  if (c.sizesWritten && !c.sizesWritten.test(A)) bad("sizes of the picture", c.sizesWritten.source);
  if (E === B0) bad("engineNoOp", true);
  if (d.queryCommandState("styleWithCSS") !== css0) bad("styleWithCSS changed", css0);
  if (r.door.ok && r.door.inputEvents !== 1) bad("input events", r.door.inputEvents);
  if (Math.abs(W.scrollY - Y0) > 0) bad("scroll", [Y0, W.scrollY]);
  guardCheck("after");
  if (!r.door.ok && c.stopOnFail !== false) { // was the message put back?
    r.backAfterFail = b.innerHTML === B0;
    r.pass = false;
    r.note = (r.note || "") + " message put back: " + r.backAfterFail + ", undo calls " + r.door.undone;
    return r;
  }
  const u = countUndo(win);
  r.undoSteps = u.n - u0;
  if (r.undoSteps !== 1) bad("steps", r.undoSteps);
  if (u.first[0] !== B0) bad("undo(editor)", sdiff(B0, u.first[0] || ""));
  if (b.innerHTML !== A) bad("redo(editor)", sdiff(A, b.innerHTML));
  cmd(win, "cmd_undo");
  await sleep(30);
  if (b.innerHTML !== B0) bad("cmd_undo", sdiff(B0, b.innerHTML));
  guardCheck("after undo");
  if (c.settle) await sleep(c.settle);
  else if (c.scrollTo !== undefined) await sleep(150);
  r.selAfterUndo = selStr(d);
  if (c.checkSel !== false && r.selAfterUndo !== S0) bad("selection after undo", [S0, r.selAfterUndo]);
  r.scrollAfterUndo = W.scrollY - Y0;
  if (r.scrollAfterUndo && c.undoScroll !== false) bad("scroll after undo", r.scrollAfterUndo);
  cmd(win, "cmd_redo");
  await sleep(30);
  if (b.innerHTML !== A) bad("cmd_redo", sdiff(A, b.innerHTML));
  r.selAfterRedo = selStr(d);
  if (c.checkSel !== false && r.selAfterRedo !== S1) bad("selection after redo", [S1, r.selAfterRedo]);
  pressKey(win, "z", { Control: true });
  await sleep(30);
  if (b.innerHTML !== B0) bad("Ctrl+Z", sdiff(B0, b.innerHTML));
  pressKey(win, "y", { Control: true });
  await sleep(30);
  if (b.innerHTML !== A) bad("Ctrl+Y", sdiff(A, b.innerHTML));
  if (c.type !== false) {
    // typing after redo, with the selection as the program left it (collapsed first, as a click would)
    const TYPED = "z~q";
    const typeCheck = async (k, state) => {
      if (c.typeAt) c.typeAt(d);
      else {
        const s = W.getSelection();
        if (!s.isCollapsed) s.collapseToStart();
      }
      typeText(win, TYPED);
      await sleep(50);
      const h = b.innerHTML;
      if (h.split(TYPED).length !== 2 || h.replace(TYPED, "") !== state) bad(k, sdiff(state, h.replace(TYPED, "")) || "typed text count " + (h.split(TYPED).length - 1));
      cmd(win, "cmd_undo");
      await sleep(30);
      if (b.innerHTML !== state) bad(k + " undo", sdiff(state, b.innerHTML));
    };
    await typeCheck("typeAfterRedo", A);
    cmd(win, "cmd_undo");
    await sleep(30);
    if (b.innerHTML !== B0) bad("undo after typing", sdiff(B0, b.innerHTML));
    await typeCheck("typeAfterUndo", B0);
  }
  r.pass = !r.fail.length;
  return r;
}
const lineOf = (r) => (r.pass ? "PASS " : "FAIL ") + r.name + " | undo steps " + (r.undoSteps ?? "-") + " | door " + (r.door ? r.door.ms + " ms" : "-")
  + (r.fail.length ? " | " + r.fail.map((k) => k + ": " + kill(JSON.stringify(r[k]) || "", (arg && arg.wide) || 230)).join(" ;; ") : "") + (r.note ? " | " + r.note : "");
async function runAll(cases, winOpts) {
  const out = [];
  for (const c of cases) {
    if (arg && arg.only && !arg.only.some((x) => c.name.startsWith(x))) continue;
    let r;
    try {
      const win = await freshWin(c.win || winOpts);
      r = await runCase(win, c);
    } catch (e) {
      r = { name: c.name, pass: false, fail: ["error"], error: String(e) + " " + (e.stack || "").slice(0, 400) };
    }
    out.push(r);
  }
  closeAll();
  const passed = out.filter((r) => r.pass).length;
  return { lines: out.map(lineOf).concat([passed + " of " + out.length + " pass"]), passed, failed: out.length - passed, results: out };
}

// ---- command cases ----
// A case c: {name, id, args,
//   word(x)       a word as the fixtures of the cells and the reply write it (default: as it is)
//   prepare       [[id, args], ...] run on the word before the command (typed text)
//   out           RegExp the message must match after the command
//   picked        the selected text after the command (default "beta"; null: not looked at)
//   state         [key, value] of CS.state.read() after the command, or (before, after) => boolean}
function commandKit(t, eml) {
  const run = (win, id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  const state = (win) => csEval(win, "return CS.state.read()");
  const html = (win) => editorDoc(win).body.innerHTML;
  const steps = (win) => countUndo(win).n;
  const undo = async (win) => { cmd(win, "cmd_undo"); await sleep(50); };
  const redo = async (win) => { cmd(win, "cmd_redo"); await sleep(50); };
  const picked = (win) => editorDoc(win).defaultView.getSelection().toString();
  const word = (c, x) => (c.word ? c.word(x) : x);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };
  // The end of the first paragraph or line, where typing goes on.
  const lastCaret = (win) => {
    const d = editorDoc(win), p = d.body.querySelector("p") || d.body;
    d.defaultView.getSelection().collapse(p, p.childNodes.length - (p.lastChild && p.lastChild.nodeName === "BR" ? 1 : 0));
  };
  const text = (win) => editorDoc(win).body.textContent.replace(/\u00a0/g, " ");

  // U and C: type, command, type; one undo step per command; redo; typing after undo.
  async function typed(c) {
    await step(c.name + " U", async () => {
      const win = await freshWin(), d = editorDoc(win);
      win.document.getElementById("messageEditor").focus();
      typeText(win, "alpha beta gamma");
      await sleep(80);
      for (const [id, args] of c.prepare || []) {
        selText(d, "beta", "beta");
        await run(win, id, args);
        await sleep(40);
      }
      const h0 = html(win), n0 = steps(win), found = c.find || "beta";
      selText(d, found, found);
      const before = c.state ? await state(win) : null;
      const r = await run(win, c.id, c.args);
      await sleep(80);
      const h1 = html(win), want = c.picked === undefined ? "beta" : c.picked;
      t.ok(c.name + " U ok, one step announced", r.ok && r.steps === 1 && !r.error, r);
      t.ok(c.name + " U output", c.out.test(h1), h1);
      if (want !== null) t.ok(c.name + " C selection on the same text", picked(win) === want, picked(win));
      if (c.state) {
        const after = await state(win);
        t.ok(c.name + " state", typeof c.state === "function" ? c.state(before, after) : after[c.state[0]] === c.state[1], after);
      }
      await undo(win);
      t.ok(c.name + " U undo", html(win) === h0, sdiff(h0, html(win)));
      await redo(win);
      t.ok(c.name + " U redo", html(win) === h1, sdiff(h1, html(win)));
      t.ok(c.name + " U one undo step", steps(win) === n0 + 1, { before: n0, after: steps(win) });
      lastCaret(win);
      typeText(win, " delta");
      await sleep(80);
      t.ok(c.name + " U typing after the command", text(win).includes(" delta"), html(win));
      await undo(win);
      t.ok(c.name + " U undo of the typing", html(win) === h1, sdiff(h1, html(win)));
      await undo(win);
      t.ok(c.name + " U undo of the command", html(win) === h0, sdiff(h0, html(win)));
      lastCaret(win);
      typeText(win, " after");
      await sleep(80);
      t.ok(c.name + " U typing after undo", text(win).includes(" after"), html(win));
      await undo(win);
      t.ok(c.name + " U undo after that", html(win) === h0, sdiff(h0, html(win)));
    });
  }

  // Two selected table cells, as a mouse drag over them makes them; the other two stay.
  async function cells(c) {
    await step(c.name + " cells", async () => {
      const win = await freshWin(), d = editorDoc(win), b = d.body;
      const fixture = "<table border=\"1\"><tbody><tr><td>" + word(c, "aa") + "</td><td>" + word(c, "bb") + "</td></tr><tr><td>"
        + word(c, "cc") + "</td><td>" + word(c, "dd") + "</td></tr></tbody></table><p>z</p>";
      b.innerHTML = fixture;
      clearUndo(win);
      const all = () => [...b.querySelectorAll("td")].map((td) => td.outerHTML);
      const was = all(), s = d.defaultView.getSelection();
      s.removeAllRanges();
      for (const i of [0, 3]) {
        const r = d.createRange();
        r.selectNode(b.querySelectorAll("td")[i]);
        s.addRange(r);
      }
      const r = await run(win, c.id, c.args);
      await sleep(80);
      const now = all(), n = steps(win);
      // an insertion is made once, at the last cell
      const changed = c.once ? [false, false, false, true] : [true, false, false, true];
      t.ok(c.name + " cells: the selected ones change", r.ok && now.every((x, i) => (x !== was[i]) === changed[i]), [r, html(win)]);
      t.ok(c.name + " cells: one step", r.steps === 1 && n === 1, [r, n]);
      await undo(win);
      t.ok(c.name + " cells: undo", html(win) === fixture, sdiff(fixture, html(win)));
    });
  }

  // A reply to test/fixtures/reply.eml with own text above and below the quote.
  async function replyWin(c) {
    closeAll();
    await sleep(300);
    const win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2"), d = editorDoc(win);
    await commandsReady(win);
    await replyHeaderDone(win);
    ownText(d, "<p>alpha " + word(c, "beta") + " gamma</p>", "top");
    clearUndo(win);
    await sleep(80);
    const guard = quoteGuard(d);
    return { win, d, guard, parts: () => [guard.prefix.outerHTML, guard.quote.outerHTML, guard.signature.outerHTML].join("") };
  }

  async function quote(c) {
    await step(c.name + " quote", async () => {
      const { win, d, guard, parts } = await replyWin(c);
      guard.quote.insertAdjacentHTML("afterend", "<p>delta " + word(c, "epsilon") + " zeta</p>");
      clearUndo(win);
      const own = () => [d.body.firstElementChild.outerHTML, guard.quote.nextElementSibling.outerHTML];
      const q0 = parts(), h0 = html(win), o0 = own();
      d.defaultView.getSelection().selectAllChildren(d.body);
      const r = await run(win, c.id, c.args);
      await sleep(80);
      const n = c.once ? 1 : 2;
      t.ok(c.name + " quote: own text changes, one step a part", r.ok && r.steps === n && r.notice === "fence" && steps(win) === n
        && (c.once ? html(win) !== h0 : own().every((x, i) => x !== o0[i])), [r, steps(win), html(win).slice(0, 500)]);
      t.ok(c.name + " quote: prefix, quote, signature byte-equal", parts() === q0, sdiff(q0, parts()));
      while (editorOf(win).canUndo) await undo(win);
      t.ok(c.name + " quote: undo", html(win) === h0, sdiff(h0, html(win)));
    });
  }

  // M: send later; run.py lints the stored source.
  async function sent(c) {
    await step(c.name + " M", async () => {
      closeAll();
      await sleep(300);
      const win = await openCompose({ to: "sam@example.org", subject: "command " + c.name }), d = editorDoc(win);
      await commandsReady(win);
      win.document.getElementById("messageEditor").focus();
      typeText(win, "alpha beta gamma\nsecond line");
      await sleep(80);
      for (const [id, args] of c.prepare || []) {
        selText(d, "beta", "beta");
        await run(win, id, args);
        await sleep(40);
      }
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      await sleep(80);
      t.ok(c.name + " M command", r.ok && c.out.test(html(win)), [r, html(win)]);
      eml.push(await sendLaterTo(win, "command-" + c.name.replace(/\W+/g, "-")));
    });
  }

  // L: the same in a reply; the quote stays, also in undo and in the stored message.
  async function reply(c) {
    await step(c.name + " L", async () => {
      const { win, d, parts } = await replyWin(c);
      const q0 = parts(), h0 = html(win);
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      await sleep(80);
      t.ok(c.name + " L command", r.ok && c.out.test(html(win)), [r, html(win).slice(0, 400)]);
      t.ok(c.name + " L prefix, quote, signature byte-equal", parts() === q0, sdiff(q0, parts()));
      for (let i = 0; i < r.steps; i++) await undo(win);
      t.ok(c.name + " L after undo byte-equal", parts() === q0 && html(win) === h0, sdiff(h0, html(win)));
      for (let i = 0; i < r.steps; i++) await redo(win);
      eml.push(await sendLaterTo(win, "reply-" + c.name.replace(/\W+/g, "-")));
    });
  }

  // A fixture, a selection, a command, the whole body afterwards; then undo and redo.
  async function exact(name, fixture, select, id, args, want, stepsWanted = 1) {
    await step(name, async () => {
      const win = await freshWin(), d = editorDoc(win), b = d.body;
      win.document.getElementById("messageEditor").focus();
      b.innerHTML = fixture;
      clearUndo(win);
      select(d);
      const h0 = html(win);
      const r = await run(win, id, args);
      await sleep(80);
      const h1 = html(win);
      t.ok(name + ": output", r.ok && h1 === want, [r, sdiff(want, h1), h1]);
      t.ok(name + ": steps " + stepsWanted, r.steps === stepsWanted && steps(win) === stepsWanted, [r, steps(win)]);
      if (!stepsWanted) return;
      await undo(win);
      t.ok(name + ": undo", html(win) === h0, sdiff(h0, html(win)));
      await redo(win);
      t.ok(name + ": redo", html(win) === h1, sdiff(h1, html(win)));
    });
  }

  return { run, state, html, steps, undo, redo, picked, step, typed, cells, quote, sent, reply, exact };
}
