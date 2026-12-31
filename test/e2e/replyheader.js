/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The reply header in compose windows: each window is opened once with the module off and once with
// it on, and the second has to be the first with only the mail program's line or table replaced.
// Stores its messages in Local Folders/TestHeader and needs CS_E2E_OUT.
/* eslint-disable no-undef, no-unused-vars */

const CELL = "width: 100%; border-top: 1pt solid #e1e1e1; padding: 3pt 0pt 0pt 0pt; "
  + "font-family: Calibri, Carlito, Arial, sans-serif; font-size: 11pt";
const block = (rows) => "<table cellspacing=\"0\" cellpadding=\"0\" border=\"0\" width=\"100%\" "
  + "style=\"width: 100%; border-collapse: collapse\"><tbody><tr>"
  + `<td width="100%" style="${CELL}">${rows.map(([l, v]) => `<b>${l}</b> ${v}`).join("<br>")}</td></tr></tbody></table>`;

const WHEN = "Thu, 15 Oct 2026 14:17:00 +0300";
const two = (n) => String(n).padStart(2, "0");
function sentEn() {
  const d = new Date(WHEN);
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(d);
  return `${day} ${time}`.replace(/[\u00a0\u202f]/g, " ");
}
function sentEl() {
  const d = new Date(WHEN);
  const part = (options, type) => new Intl.DateTimeFormat("el-GR", options).formatToParts(d).find((p) => p.type === type).value;
  const full = { year: "numeric", month: "long", day: "numeric" };
  return `${part({ weekday: "long" }, "weekday")}, ${part(full, "day")} ${part(full, "month")} ${part(full, "year")} `
    + `${d.getHours() % 12 || 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? "πμ" : "μμ"}`;
}
function sentIso() {
  const d = new Date(WHEN);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const utf8 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const word = (s) => `=?UTF-8?B?${utf8(s)}?=`;
const source = (subject, head, type, body) => `${head}
Subject: ${subject}
Date: ${WHEN}
Message-ID: <${type.replace(/\W/g, "")}-${head.length}-${body.length}@example.test>
MIME-Version: 1.0
Content-Type: ${type}; charset=UTF-8
Content-Transfer-Encoding: base64

${utf8(body)}
`;

const lt = (name, mail) => `${name} &lt;${mail}&gt;`;
const MESSAGES = {
  plain: {
    subject: "header plain",
    raw: source("header plain", "From: Alex Example <alex@example.com>\nTo: Sam Example <sam@example.org>",
      "text/plain", "The shed is painted.\nThe gate is not.\n"),
    en: [["From:", lt("Alex Example", "alex@example.com")], ["Sent:", sentEn()],
      ["To:", lt("Sam Example", "sam@example.org")], ["Subject:", "header plain"]],
  },
  html: {
    subject: "header with cc",
    raw: source("header with cc", "From: \"Example, Alex\" <alex@example.com>\n"
      + "To: Sam Example <sam@example.org>, kim@example.net\nCc: Robin Example <robin@example.net>", "text/html",
      "<html><head><style>p.x { color: #1f4e79 }</style></head><body><p class=\"x\">Source para <b>bold</b></p>"
      + "<table border=\"1\"><tr><td style=\"background: #ddebf7\">Q1</td><td>Q2</td></tr></table></body></html>"),
    en: [["From:", lt("Example, Alex", "alex@example.com")], ["Sent:", sentEn()],
      ["To:", `${lt("Sam Example", "sam@example.org")}; kim@example.net`],
      ["Cc:", lt("Robin Example", "robin@example.net")], ["Subject:", "header with cc"]],
  },
  greek: {
    subject: "Έλεγχος στέγης",
    raw: source(word("Έλεγχος στέγης"), `From: ${word("Νίκος Δοκιμής")} <nikos@example.com>\nTo: Sam Example <sam@example.org>`,
      "text/html", "<p>Η στέγη βάφτηκε.</p>"),
    el: [["Από:", lt("Νίκος Δοκιμής", "nikos@example.com")], ["Αποστολή:", sentEl()],
      ["Προς:", lt("Sam Example", "sam@example.org")], ["Θέμα:", "Έλεγχος στέγης"]],
  },
};

const hdrOf = (key) => storedMessage("TestHeader", MESSAGES[key].subject, MESSAGES[key].raw);
const TYPES = {
  reply: () => Ci.nsIMsgCompType.ReplyToSender,
  "reply all": () => Ci.nsIMsgCompType.ReplyAll,
  forward: () => Ci.nsIMsgCompType.ForwardInline,
};
const ON = { replies: true, forwards: true, language: "auto", date: "long" };
const OFF = { ...ON, replies: false, forwards: false };

async function setOptions(value) {
  const win = await openCompose();
  await commandsReady(win);
  await csEval(win, "await browser.storage.local.set({ replyHeader: arg }); return true;", value);
  closeNoSave(win);
  await sleep(200);
}

const forwardTable = (d) => d.querySelector(".moz-forward-container > table:not(.moz-email-headers-table)");
const applied = (d) => d.querySelector(".moz-cite-prefix > table") || forwardTable(d);
const clean = (html) => html.replace(/ _moz[\w-]*="[^"]*"/g, "");
const blank = (n) => n && n.nodeType === 3 && !n.data.trim();

// The body without the module, with the change the module is expected to make.
function expectedBody(win, html, kind, header) {
  const doc = new (editorDoc(win).defaultView.DOMParser)().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html");
  if (kind !== "forward") {
    doc.querySelector(".moz-cite-prefix").innerHTML = `${header}<br>`;
    return doc.body.innerHTML;
  }
  const table = doc.querySelector(".moz-forward-container > table.moz-email-headers-table");
  let first = table.previousSibling;
  while (blank(first)) first = first.previousSibling;
  if (blank(table.nextSibling)) table.nextSibling.remove();
  const holder = doc.createElement("template");
  holder.innerHTML = header;
  first.before(holder.content);
  while (first.nextSibling !== table) first.nextSibling.remove();
  first.remove();
  table.remove();
  return doc.body.innerHTML;
}

// The original: the quote of a reply, or what stands below the header of a forward.
function original(d, kind) {
  if (kind !== "forward") return d.querySelector("blockquote[type=cite]").outerHTML;
  let out = "";
  const table = d.querySelector(".moz-forward-container > table");
  for (let n = table.nextSibling; n; n = n.nextSibling) {
    if (!blank(n)) out += n.nodeType === 1 ? n.outerHTML : n.textContent;
  }
  return out;
}

const state = (win) => {
  const d = editorDoc(win);
  return {
    body: clean(d.body.innerHTML),
    sel: selStr(d),
    focus: win.document.activeElement?.id || win.document.activeElement?.localName,
    scroll: d.defaultView.scrollY,
    signature: d.querySelector("body > .moz-signature")?.outerHTML ?? "",
  };
};

async function open(key, kind, identity, format) {
  closeAll();
  await sleep(300);
  const hdr = await hdrOf(key);
  if (format === undefined) return openFromHdr(TYPES[kind](), hdr, identity);
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const before = new Set(composeWindows());
  MailServices.compose.OpenComposeWindow(null, hdr, hdr.folder.getUriForMsg(hdr), TYPES[kind](), format,
    MailServices.accounts.getIdentity(identity), null, null);
  return waitComposeReady(before);
}

// Opens without and with the module and compares. -> the window with the header
async function pair(t, name, key, kind, identity, rows, options = ON) {
  await setOptions(OFF);
  const plainWin = await open(key, kind, identity);
  await commandsReady(plainWin);
  const off = state(plainWin);
  const offOriginal = original(editorDoc(plainWin), kind);
  await setOptions(options);
  const win = await open(key, kind, identity);
  const d = editorDoc(win), ed = editorOf(win);
  const there = await waitFor(() => applied(d), "header", 8000).catch(() => null);
  if (!t.ok(`${name}: the header is in`, there, d.body.innerHTML)) return win;
  await sleep(500);
  const on = state(win);
  const want = expectedBody(win, off.body, kind, block(rows));
  t.ok(`${name}: exact HTML, nothing else changed`, on.body === want, sdiff(want, on.body));
  const onOriginal = original(d, kind);
  t.ok(`${name}: original byte-equal`, onOriginal === offOriginal && offOriginal.length > 10, sdiff(offOriginal, onOriginal));
  const signed = identity === "id2" && (kind !== "forward" || Services.prefs.getBoolPref("mail.identity.id2.sig_on_fwd", false));
  t.ok(`${name}: signature byte-equal`, on.signature === off.signature && (!signed || on.signature.length > 20),
    sdiff(off.signature, on.signature));
  t.ok(`${name}: caret, focus and scroll as without it`,
    on.sel === off.sel && on.focus === off.focus && on.scroll === off.scroll,
    [[off.sel, off.focus, off.scroll], [on.sel, on.focus, on.scroll]]);
  t.ok(`${name}: the window does not count as written in`, !win.gContentChanged && !win.gMsgCompose.bodyModified,
    [win.gContentChanged, win.gMsgCompose.bodyModified]);
  ed.undo(1);
  await sleep(100);
  const undone = state(win);
  t.ok(`${name}: one undo brings the mail program's text back`, undone.body === off.body && !ed.canUndo,
    [ed.canUndo, sdiff(off.body, undone.body)]);
  t.ok(`${name}: caret after undo`, undone.sel === off.sel, [off.sel, undone.sel]);
  ed.redo(1);
  await sleep(100);
  const redone = state(win);
  t.ok(`${name}: redo`, redone.body === on.body && redone.sel === on.sel, [on.sel, redone.sel, sdiff(on.body, redone.body)]);
  return win;
}

async function unchanged(t, name, key, kind, identity, format) {
  const win = await open(key, kind, identity, format);
  await sleep(1500);
  const d = editorDoc(win);
  t.ok(name, !applied(d) && !editorOf(win).canUndo, d.body.innerHTML);
  return win;
}

async function stored(t, eml, win, name, texts) {
  const path = await sendLaterTo(win, name);
  eml.push(path);
  const raw = readBinary(path);
  const at = raw.indexOf("text/html");
  const [head, ...rest] = raw.slice(at).split(/\r?\n\r?\n/);
  let body = rest.join("\n\n").split(/\r?\n--[-\w]+/)[0];
  if (/quoted-printable/i.test(head)) {
    body = body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  } else if (/base64/i.test(head)) body = atob(body.replace(/\s/g, ""));
  const html = new TextDecoder().decode(Uint8Array.from(body, (c) => c.charCodeAt(0)));
  t.ok(`${name}: the stored message has the header`, texts.every((x) => html.includes(x)), html.slice(0, 900));
}

// The subject changed before the header arrives: the window still counts as written in.
async function changedEarly(t) {
  const hdr = await hdrOf("plain");
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  let early = false, win = null;
  for (let attempt = 0; attempt < 5 && !early; attempt++) {
    closeAll();
    await sleep(500);
    const known = new Set(composeWindows());
    MailServices.compose.OpenComposeWindow(null, hdr, hdr.folder.getUriForMsg(hdr), Ci.nsIMsgCompType.Reply,
      Ci.nsIMsgCompFormat.HTML, MailServices.accounts.getIdentity("id2"), null, null);
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      win = composeWindows().find((w) => !known.has(w));
      const d = win?.GetCurrentEditor?.()?.document;
      if (d?.querySelector(".moz-cite-prefix")) {
        early = !applied(d);
        if (early) {
          win.document.getElementById("msgSubject").value = "changed";
          win.gContentChanged = true;
        }
        break;
      }
      await sleep(5);
    }
  }
  if (!early) {
    t.note("subject changed before the header: not reached, the header was always in first");
    return;
  }
  const header = await waitFor(() => applied(editorDoc(win)), "header", 8000).catch(() => null);
  await sleep(1000);
  t.ok("subject changed before the header: the header is in and the window still counts as written in",
    header && win.gContentChanged === true, [!!header, win.gContentChanged]);
}

// The section of the options page: its texts, its values and what it stores.
async function optionsPage(t) {
  closeAll();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const viewOf = (match) => waitFor(() => [...extension.views].find((v) => v.xulBrowser?.messageManager && match(v)),
    "a page of the add-on", 15000, 100);
  async function inPage(match, code) {
    const mm = (await (match === background ? backgroundPage() : viewOf(match))).xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(
      `(async () => { const b = content.wrappedJSObject.browser, clone = (x) => Cu.cloneInto(x, content), d = content.document; `
      + `const v = await (async () => { ${code} })(); sendAsyncMessage("${name}", JSON.stringify(v ?? null)); })();`), false);
    await waitFor(() => got, "the answer of the page", 15000, 20);
    mm.removeMessageListener(name, listener);
    return JSON.parse(got);
  }
  const background = (v) => v.viewType === "background";
  const options = (v) => v.xulBrowser.currentURI?.spec.includes("/ui/options/options.html");
  await inPage(background, "await b.storage.local.remove(clone('replyHeader')); await b.windows.create(clone("
    + "{type: 'popup', url: b.runtime.getURL('ui/options/options.html'), width: 600, height: 700}));");
  const read = "const e = (i) => d.getElementById(i); "
    + "for (let i = 0; i < 50 && !e('replyHeaderReplies')?.labels[0].textContent.trim(); i++) await new Promise((r) => content.setTimeout(r, 100)); "
    + "await new Promise((r) => content.setTimeout(r, 500)); ";
  const shown = await inPage(options, read + "return {text: e('replyHeaderReplies').closest('section').textContent.replace(/\\s+/g, ' ').trim(), "
    + "values: [e('replyHeaderReplies').checked, e('replyHeaderForwards').checked, e('replyHeaderLanguage').value, e('replyHeaderDate').value]};");
  t.ok("options: defaults and texts", JSON.stringify(shown.values) === JSON.stringify([true, true, "auto", "long"])
    && shown.text.includes("Reply header") && shown.text.includes("as the original message"), shown);
  const stored = await inPage(options, "const e = (i) => d.getElementById(i); e('replyHeaderForwards').click(); "
    + "for (const [i, v] of [['replyHeaderLanguage', 'el'], ['replyHeaderDate', 'iso']]) { e(i).value = v; "
    + "e(i).dispatchEvent(new content.Event('change', {bubbles: true})); } await new Promise((r) => content.setTimeout(r, 500)); "
    + "return JSON.stringify((await b.storage.local.get(clone('replyHeader'))).replyHeader);");
  t.ok("options: stored", stored === '{"replies":true,"forwards":false,"language":"el","date":"iso"}', stored);
  for (const w of Services.wm.getEnumerator("mail:extensionPopup")) w.close();
  await sleep(500);
}

async function suite() {
  const t = checker(), eml = [];
  const prefs = ["mail.identity.id2.reply_on_top", "mail.identity.id2.sig_bottom", "mail.identity.id2.sig_on_fwd"];
  const had = prefs.filter((p) => Services.prefs.prefHasUserValue(p));
  t.note(`prefs with a value of their own before the suite: ${had.join(", ") || "none"}`);
  try {
    let win = await pair(t, "plain original, reply, signature", "plain", "reply", "id2", MESSAGES.plain.en);
    await pair(t, "plain original, reply, no signature", "plain", "reply", "id1", MESSAGES.plain.en);
    await pair(t, "plain original, forward", "plain", "forward", "id2", MESSAGES.plain.en);

    win = await pair(t, "HTML with Cc, reply all", "html", "reply all", "id2", MESSAGES.html.en);
    await stored(t, eml, win, "header-reply-all", ["<b>Cc:</b>", "Example, Alex", "Source para", "type=\"cite\""]);
    win = await pair(t, "HTML with Cc, forward", "html", "forward", "id2", MESSAGES.html.en);
    win.addressRowAddRecipientsArray(win.document.getElementById("addressRowTo"), ["pat@example.test"]);
    await stored(t, eml, win, "header-forward", ["<b>Cc:</b>", "header with cc", "Source para", "moz-forward-container"]);

    win = await pair(t, "Greek original, reply", "greek", "reply", "id2", MESSAGES.greek.el);
    await stored(t, eml, win, "header-greek", ["Αποστολή:", "Προς:", "Θέμα:", "Νίκος Δοκιμής"]);
    await pair(t, "Greek original, forward, no signature", "greek", "forward", "id1", MESSAGES.greek.el);

    for (const [onTop, sigBottom] of [[1, true], [1, false], [0, true]]) {
      Services.prefs.setIntPref("mail.identity.id2.reply_on_top", onTop);
      Services.prefs.setBoolPref("mail.identity.id2.sig_bottom", sigBottom);
      await pair(t, `reply_on_top ${onTop}, sig_bottom ${sigBottom}`, "html", "reply", "id2", MESSAGES.html.en);
    }
    for (const p of prefs) if (!had.includes(p)) Services.prefs.clearUserPref(p);

    Services.prefs.setBoolPref("mail.identity.id2.sig_on_fwd", true);
    await pair(t, "forward with a signature", "html", "forward", "id2", MESSAGES.html.en);
    Services.prefs.clearUserPref("mail.identity.id2.sig_on_fwd");

    // typing after the header: undo takes the letters first, then the header
    win = await pair(t, "for typing", "plain", "reply", "id2", MESSAGES.plain.en);
    const d = editorDoc(win), withHeader = clean(d.body.innerHTML);
    typeText(win, "ok");
    await sleep(100);
    t.ok("typing after the header goes to the writer's own line",
      !d.querySelector(".moz-cite-prefix").textContent.includes("ok") && d.body.textContent.includes("ok"), d.body.innerHTML);
    for (let i = 0; i < 5 && clean(d.body.innerHTML) !== withHeader; i++) editorOf(win).undo(1);
    t.ok("undo of the letters leaves the header", applied(d) && clean(d.body.innerHTML) === withHeader,
      d.body.innerHTML);
    // undo and redo of later steps leave the caret to the editor
    const typedAt = () => { typeText(win, "xy"); return selStr(d); };
    const end = typedAt();
    for (let i = 0; i < 2; i++) { editorOf(win).undo(1); }
    await sleep(100);
    for (let i = 0; i < 2; i++) { editorOf(win).redo(1); }
    await sleep(100);
    t.ok("redo of later typing does not move the caret back", selStr(d) === end, [end, selStr(d)]);

    const german = [["Von:", lt("Alex Example", "alex@example.com")], ["Gesendet:", sentIso()],
      ["An:", lt("Sam Example", "sam@example.org")], ["Betreff:", "header plain"]];
    await pair(t, "language German, date iso", "plain", "reply", "id2", german, { ...ON, language: "de", date: "iso" });

    await setOptions({ ...ON, replies: false });
    await unchanged(t, "replies off: a reply is left alone", "plain", "reply", "id2");
    win = await open("plain", "forward", "id2");
    t.ok("replies off: a forward gets the header",
      await waitFor(() => applied(editorDoc(win)), "header", 8000).catch(() => null));
    await setOptions({ ...ON, forwards: false });
    await unchanged(t, "forwards off: a forward is left alone", "plain", "forward", "id2");

    await setOptions(OFF);
    win = await unchanged(t, "module off: a reply is left alone", "plain", "reply", "id2");
    const before = editorDoc(win).body.innerHTML;
    await csEval(win, "await browser.storage.local.set({ replyHeader: arg }); return true;", ON);
    await sleep(1500);
    t.ok("a window opened while the module was off is not changed later", editorDoc(win).body.innerHTML === before,
      editorDoc(win).body.innerHTML);
    await unchanged(t, "a plain-text reply is left alone", "plain", "reply", "id1", Ci.nsIMsgCompFormat.PlainText);

    // a reply saved as a draft without the header and opened again stays as it is
    await setOptions(OFF);
    win = await open("plain", "reply", "id2");
    typeText(win, "draft text");
    const drafts = () => [...draftsOf("id2").messages];
    const count = drafts().length;
    win.goDoCommand("cmd_saveAsDraft");
    await waitFor(() => drafts().length > count, "draft", 30000);
    await sleep(800);
    closeAll();
    await setOptions(ON);
    const known = new Set(composeWindows());
    const draft = drafts().at(-1);
    const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
    MailServices.compose.OpenComposeWindow(null, draft, draft.folder.getUriForMsg(draft),
      Ci.nsIMsgCompType.Draft, Ci.nsIMsgCompFormat.Default, MailServices.accounts.getIdentity("id2"), null, null);
    win = await waitComposeReady(known);
    await sleep(1500);
    t.ok("a draft opened again is left alone",
      !applied(editorDoc(win)) && editorDoc(win).querySelector(".moz-cite-prefix"), editorDoc(win).body.innerHTML);
    // the add-on loaded anew while a reply without the header is open: it stays as it is
    await setOptions(OFF);
    win = await open("plain", "reply", "id2");
    const untouched = editorDoc(win).body.innerHTML;
    await csEval(win, "await browser.storage.local.set({ replyHeader: arg }); return true;", ON);
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const folder = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    folder.initWithPath(ENV.addonFile);
    await AddonManager.installTemporaryAddon(folder);
    await sleep(4000);
    t.ok("a window open when the add-on starts is not changed", editorDoc(win).body.innerHTML === untouched,
      editorDoc(win).body.innerHTML);
    win = await open("plain", "reply", "id2");
    t.ok("a window opened after that gets the header",
      await waitFor(() => applied(editorDoc(win)), "header", 8000).catch(() => null));

    await changedEarly(t);
    await changedAsItArrives(t);
    await odd(t);

    await optionsPage(t);
  } finally {
    for (const p of prefs) if (!had.includes(p)) Services.prefs.clearUserPref(p);
    closeAll();
    await setOptions(ON).catch(() => {});
    closeAll();
  }
  return t.result({ eml });
}

// Typed or changed in the instant the header arrives: the window has to count as changed. Without a
// change it does not.
async function changedAsItArrives(t) {
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const hdr = await hdrOf("plain");
  const letters = (win) => typeText(win, "RACE");
  const subject = (win) => {
    win.document.getElementById("msgSubject").value = "changed";
    win.gContentChanged = true;
  };
  const cases = [["nothing", null], ["letters with the header", letters, -1], ["letters in the next task", letters, 0],
    ["letters 2 ms later", letters, 2], ["letters 5 ms later", letters, 5],
    ["letters right before the mark is taken off", letters, "mark"], ["the subject in the next task", subject, 0]];
  for (const [name, change, at] of cases) {
    const known = new Set(composeWindows());
    MailServices.compose.OpenComposeWindow(null, hdr, hdr.folder.getUriForMsg(hdr), Ci.nsIMsgCompType.Reply,
      Ci.nsIMsgCompFormat.HTML, MailServices.accounts.getIdentity("id2"), null, null);
    let win = null;
    await waitFor(() => {
      win = composeWindows().find((w) => !known.has(w));
      return win?.GetCurrentEditor?.()?.document?.body;
    }, "the window", 25000, 2);
    const d = win.GetCurrentEditor().document;
    let seen = false;
    const observer = new d.defaultView.MutationObserver(() => {
      if (seen || !applied(d)) return;
      seen = true;
      if (at === -1) change(win);
      else if (at === "mark") {
        const set = win.SetComposeDetails;
        win.SetComposeDetails = function once(details) {
          win.SetComposeDetails = set;
          change(win);
          return set.call(win, details);
        };
      } else if (change) win.setTimeout(() => change(win), at);
    });
    observer.observe(d, { childList: true, subtree: true });
    await waitFor(() => seen, "the header", 15000, 5);
    await sleep(1500);
    observer.disconnect();
    const modified = win.gContentChanged || win.gMsgCompose.bodyModified;
    const there = !change || d.body.textContent.includes("RACE") || win.document.getElementById("msgSubject").value === "changed";
    t.ok(`changed as the header arrives, ${name}: ${change ? "counts as changed" : "not changed"}`, there && modified === !!change, [there, modified]);
    closeNoSave(win);
    await sleep(200);
  }
}

// The language named by the message's own header, and a message without a date.
async function odd(t) {
  const from = "From: Alex Example <alex@example.com>\nTo: Sam Example <sam@example.org>\nMIME-Version: 1.0\n";
  const text = "Content-Type: text/plain; charset=UTF-8\n";
  const labels = (d) => [...applied(d).querySelectorAll("b")].map((b) => b.textContent);
  const cases = [
    ["Content-Language", `${from}Subject: header language\nDate: ${WHEN}\nMessage-ID: <language@example.test>\nContent-Language: de-DE\n${text}\nMoin.\n`,
      "header language", ["Von:", "Gesendet:", "An:", "Betreff:"]],
    ["Content-Language of a part", `${from}Subject: header language part\nDate: ${WHEN}\nMessage-ID: <language-part@example.test>\n`
      + `Content-Type: multipart/mixed; boundary="BB"\n\n--BB\n${text}Content-Language: de-DE\n\nMoin.\n--BB--\n`,
      "header language part", ["Von:", "Gesendet:", "An:", "Betreff:"]],
    ["no date", `${from}Subject: header no date\nMessage-ID: <no-date@example.test>\n${text}\nThe shed.\n`,
      "header no date", ["From:", "To:", "Subject:"]],
    ["a date nobody can read", `${from}Subject: header bad date\nDate: soon\nMessage-ID: <bad-date@example.test>\n${text}\nThe shed.\n`,
      "header bad date", ["From:", "To:", "Subject:"]],
  ];
  for (const [name, raw, subject, expected] of cases) {
    const hdr = await storedMessage("TestHeader", subject, raw);
    const win = await openFromHdr(TYPES.reply(), hdr, "id2");
    const there = await waitFor(() => applied(editorDoc(win)), "header", 8000).catch(() => null);
    const got = there ? labels(editorDoc(win)) : null;
    t.ok(`${name}: the labels`, there && got.join() === expected.join(), got);
    closeNoSave(win);
    await sleep(200);
  }
}

function draftsOf(identity) {
  const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const uri = MailServices.accounts.getIdentity(identity).draftsFolderURI
    || MailServices.accounts.getIdentity(identity).draftFolder;
  return MailUtils.getOrCreateFolder(uri);
}
