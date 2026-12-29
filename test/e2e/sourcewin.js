/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The HTML source window in the running mail program: opening at the caret, applying, what is
// removed, a message that changed meanwhile, the whole message with a quote, closing and sending
// with edits that are not applied, two compose windows, large tables, marks of a quote in own text. The page is reached through its message
// manager; its field is filled and its buttons are pressed as a script of the page would.
/* eslint-disable no-undef, no-unused-vars, no-useless-assignment */
async function suite() {
  const t = checker();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
  };
  const same = (name, got, want) => t.ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const eml = [];

  // ---- extension pages ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  const sources = () => views().filter((v) => specOf(v).includes("/ui/source/source.html"));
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
    const raw = await waitFor(() => got, "answer of the page", 60000, 10);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in page: " + out.e);
    return out.v;
  }
  async function background(code, data = null) {
    await extension().wakeupBackground();
    const view = await waitFor(() => views().find((v) => v.viewType === "background"), "background page", 15000, 100);
    return inView(view, "const b = content.wrappedJSObject.browser, clone = (x) => Cu.cloneInto(x, content); " + code, data);
  }
  const winId = (win) => extension().windowManager.getWrapper(win).id;
  const tabOf = (win) => background("return (await b.tabs.query({windowId: arg}))[0].id", winId(win));
  // the source window of a compose window
  async function sourceOf(win) {
    const tab = String(await tabOf(win));
    return sources().find((v) => new URL(specOf(v)).searchParams.get("tab") === tab);
  }
  // the chrome window that shows a source window
  const chromeOf = (tab) => [...Services.wm.getEnumerator(null)].find((w) => [...w.document.querySelectorAll("browser")]
    .some((b) => (b.currentURI?.spec || "").endsWith("source.html?tab=" + tab)));
  const until = (fn, what, ms = 15000) => waitFor(fn, what, ms, 50);

  // ---- the window ----
  const page = (view) => inView(view, "const $ = (id) => d.getElementById(id); return {text: $('source').value, "
    + "notice: $('notice').textContent, ask: !$('ask').hidden, title: $('ask-title').textContent, "
    + "question: $('ask-text').textContent, items: [...d.querySelectorAll('#ask-list li span')].map((e) => e.textContent), "
    + "choices: [...d.querySelectorAll('#ask-buttons button')].map((e) => e.dataset.choice), "
    + "working: !$('working').hidden, before: $('parts-before').textContent, after: $('parts-after').textContent, "
    + "scope: $('scope').value, disabled: $('apply').disabled}");
  const press = (view, selector) => inView(view, "const h = content.windowUtils.setHandlingUserInput(true); "
    + "d.querySelector(arg).click(); h.destruct();", selector);
  const clearNotice = (view) => inView(view, "d.getElementById('notice').textContent = ''");
  const setText = (view, text) => inView(view, "const e = d.getElementById('source'); e.value = arg; "
    + "e.dispatchEvent(new content.Event('input', {bubbles: true}));", text);
  const change = async (view, from, to) => {
    const text = (await page(view)).text;
    if (!text.includes(from)) throw new Error("the text has no " + from + ": " + text.slice(0, 300));
    await setText(view, text.replace(from, () => to));
  };
  // presses a button and waits for what the window says or asks
  async function act(view, selector) {
    await clearNotice(view);
    await press(view, selector);
    return until(async () => {
      const now = await page(view);
      return !now.working && (now.notice || now.ask) ? now : null;
    }, "an answer to " + selector, 60000);
  }
  const gone = (view) => until(() => !sources().includes(view), "the source window to close", 10000);
  // discard and cancel end the window: there is no page to wait for
  const discard = async (view) => {
    await press(view, '#ask-buttons button[data-choice="discard"]').catch(() => {});
    await gone(view);
  };
  const answer = async (view, choice) => {
    await clearNotice(view);
    await press(view, `#ask-buttons button[data-choice="${choice}"]`);
    await sleep(400);
    return until(async () => {
      const now = await page(view);
      return now.working ? null : now;
    }, "the answer " + choice, 60000);
  };
  const run = (win, id) => csEval(win, "return await CS.commands.run(arg)", id);
  const focusEditor = (win) => { win.focus(); win.document.getElementById("messageEditor").focus(); };
  // the first read is done: the field or the status line holds something
  async function ready(view) {
    await until(() => inView(view, "return d.readyState === 'complete' && d.getElementById('working').hidden "
      + "&& !d.getElementById('apply').disabled && !!(d.getElementById('source').value || d.getElementById('notice').textContent)"),
    "the source window to have read", 60000);
  }
  async function open(win) {
    await run(win, "source.window");
    const view = await until(() => sourceOf(win), "the source window", 20000);
    await ready(view);
    return view;
  }
  // Clearing up between the cases. A page with edits that was used calls close(): 161 puts its own
  // question "Are you sure?" and the window stays until somebody answers, 153 closes it. So in 161 that
  // question is switched off here, and only here: the cases below run with it, as a writer has it.
  const ASKED = PROGRAM.major >= 161, LEAVE = "dom.disable_beforeunload";
  if (ASKED) t.note(`${PROGRAM.name} ${PROGRAM.version} asks before a page with edits closes itself: switched off while the suite clears up`);
  async function closeSources() {
    if (ASKED) Services.prefs.setBoolPref(LEAVE, true);
    try {
      for (const view of sources()) {
        await inView(view, "content.setTimeout(() => content.wrappedJSObject.close(), 0);").catch(() => {});
      }
      await sleep(300);
      for (const view of sources()) {
        if ((await page(view).catch(() => null))?.ask) await discard(view);
      }
      await until(() => !sources().length, "the source windows to close", 10000);
    } finally {
      if (ASKED) Services.prefs.clearUserPref(LEAVE);
    }
  }
  async function reset() {
    await closeSources().catch((e) => t.note("closing: " + e));
    closeAll();
    await sleep(400);
  }

  // ---- the message ----
  const html = (win) => bodyHTML(win).replace(/ _moz[\w-]*="[^"]*"/g, "");
  const caret = async (win, text, off) => {
    caretAt(editorDoc(win), text, off);
    await sleep(60);
  };
  // a reply with own text above the quote
  async function replyWin(own = "<p>alpha beta gamma</p><p>second line</p>") {
    await reset();
    const win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2"), d = editorDoc(win);
    await commandsReady(win);
    await replyHeaderDone(win);
    ownText(d, own, "top");
    clearUndo(win);
    await sleep(80);
    const guard = quoteGuard(d);
    const parts = () => [guard.prefix, guard.quote, guard.signature].map((e) => (e.isConnected ? e.outerHTML : "(gone)")).join("");
    return { win, d, guard, parts };
  }
  const steps = (win) => countUndo(win);
  // n undo steps, and undo and redo give back exactly what was there
  const undoable = (win, name, before, n = 1) => {
    const after = bodyHTML(win), found = steps(win);
    t.ok(`${name}: ${n} undo step${n > 1 ? "s" : ""}`, found.n === n, found.n);
    if (found.n !== n) return;
    same(`${name}: undo gives the message back`, found.first[n - 1], before);
    same(`${name}: redo gives the change again`, bodyHTML(win), after);
  };

  // ---- the cases ----
  await step("open at the caret", async () => {
    const { win } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    const now = await page(view);
    t.ok("open: the own part at the caret is shown", now.scope === "own" && /alpha beta gamma/.test(now.text)
      && /second line/.test(now.text) && !/blockquote/.test(now.text), now);
    t.ok("open: the parts of others are listed after it", now.after.length > 10, now);
    const at = await inView(view, "const e = d.getElementById('source'); return [e.selectionStart, e.value.slice(e.selectionStart - 1, e.selectionStart + 3)];");
    t.ok("open: the field's caret stands where the message's caret is", at[0] > 0 && at[1] === "beta", at);
    // the window at its smallest, with the find bar open: nothing scrolls, the status line is in sight
    const chrome = view.xulBrowser.ownerDocument.defaultView.top;
    await press(view, "#open-replace");
    for (let i = 0; i < 3; i++) {
      const [w, h] = await inView(view, "return [content.innerWidth, content.innerHeight];");
      if (Math.abs(w - 480) <= 1 && Math.abs(h - 362) <= 1) break;
      chrome.resizeBy(480 - w, 362 - h);
      await sleep(500);
    }
    const small = await inView(view, "const r = (id) => Math.round(d.getElementById(id).getBoundingClientRect().bottom); "
      + "return {view: " + VIEW_SIZE + ", page: d.documentElement.scrollHeight, body: d.body.scrollHeight, "
      + "status: r('status'), foot: r('cancel'), field: Math.round(d.getElementById('editor').getBoundingClientRect().height)};");
    t.note("480 x 362 with the replace bar: " + JSON.stringify(small));
    t.ok("small window: the status line and the buttons are in sight, the page does not scroll",
      small.page <= small.view[1] && small.body <= small.view[1] && small.foot <= small.view[1] && small.field >= 40, small);
    await run(win, "source.window");
    await sleep(600);
    t.ok("open: a second call does not open a second window", sources().length === 1, sources().length);
    const focused = await background("return (await b.windows.getLastFocused({populate: true})).tabs[0].url || ''");
    t.note("window in front after the second call: " + focused.replace(/^moz-extension:\/\/[^/]+/, ""));
  });

  await step("one paragraph", async () => {
    const { win, parts } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    const before = bodyHTML(win), was = html(win), quoted = parts();
    await change(view, "alpha beta gamma", "alpha <b>BETA</b> gamma");
    const now = await act(view, "#apply");
    t.ok("apply: the window says so", /applied/i.test(now.notice), now);
    same("apply: the message, exactly", html(win), was.replace("alpha beta gamma", "alpha <b>BETA</b> gamma"));
    t.ok("apply: prefix, quote and signature byte-equal", parts() === quoted, sdiff(quoted, parts()));
    undoable(win, "apply", before);
    t.ok("apply: the window stays and shows the new text", /<b>BETA<\/b>/.test((await page(view)).text), await page(view));
    const again = await act(view, "#apply");
    t.ok("apply twice: nothing to do, no step", steps(win).n === 1, [again.notice, steps(win).n]);
    eml.push(await sendLaterTo(win, "source-reply"));
    await until(() => !sources().length, "the window to close with the message", 15000);
    t.ok("sent: the source window closes with its compose window", !sources().length);
  });

  // What is taken out within a list, a table or a paragraph leaves nothing new behind, but it is a change.
  await step("something is taken out", async () => {
    for (const [name, own, word, gone] of [
      ["an item of a list", "<ul><li>alpha</li><li>beta</li><li>last</li></ul>", "alpha", "<li>beta</li>"],
      ["a row of a table", '<table border="1"><tbody><tr><td>alpha</td></tr><tr><td>beta</td></tr></tbody></table>', "alpha", /<tr>\s*<td>alpha<\/td>\s*<\/tr>/],
      ["a hidden style element", "<p><style>p{color:red}</style>alpha beta</p>", "alpha", "<style>p{color:red}</style>"],
    ]) {
      const { win, parts } = await replyWin(own + "<p>end</p>");
      await caret(win, word, 1);
      const view = await open(win), before = bodyHTML(win), was = html(win), quoted = parts();
      const text = (await page(view)).text;
      await setText(view, text.replace(gone, ""));
      const now = await act(view, "#apply");
      same(`${name}: it is gone, nothing else`, html(win), was.replace(gone, ""));
      t.ok(`${name}: quote and signature byte-equal`, parts() === quoted && !now.ask, now);
      undoable(win, name, before);
    }
  });

  await step("the advice for a hidden element", async () => {
    const text = (win) => editorDoc(win).body.textContent;
    const shapes = [
      ["a style within the selection", "alpha <style>p{color:red}</style>beta<br>gamma<br>", "<style>p{color:red}</style>",
        (win) => selText(editorDoc(win), "alpha", "beta"), "font.case", { mode: "upper" }],
      ["a meta at the start of the next line", 'alpha beta<br><meta name="x">gamma<br>', '<meta name="x">',
        (win) => caretAt(editorDoc(win), "beta", 1), "para.align", { value: "center" }],
    ];
    for (const [name, own, element, pick, id, args] of shapes) {
      // "take the element out in the window HTML source"
      let win = (await replyWin(own + "<p>end</p>")).win;
      pick(win);
      await sleep(60);
      const refused = await csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
      t.ok(`${name}: refused as hidden-style`, refused.error === "hidden-style", [refused, html(win)]);
      await caret(win, "alpha", 1);
      const view = await open(win);
      const shown = (await page(view)).text;
      await change(view, shown.includes(element) ? element : element.replace(";", ""), "");
      await act(view, "#apply");
      await closeSources();
      pick(win);
      await sleep(60);
      const after = await csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
      t.ok(`${name}: with the element taken out in the source window the change is made`,
        !html(win).includes(element) && after.ok && after.steps >= 1, [after, html(win)]);
      // "delete the line and type it again": tried, to know whether it could be advised
      win = (await replyWin(own + "<p>end</p>")).win;
      const d = editorDoc(win);
      selText(d, "alpha", "beta");
      win.goDoCommand("cmd_delete");
      await sleep(100);
      typeText(win, "alpha beta");
      await sleep(150);
      selText(editorDoc(win), "alpha", "beta");
      const again = await csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
      t.note(`${name}, typed again: ${JSON.stringify([again.error ?? "made", text(win), html(win).slice(0, 200)])}`);
    }
  });

  await step("480 x 360 in Greek with the longest sentence", async () => {
    await background("await b.storage.local.set(clone({settings: {language: 'el'}}));");
    try {
      const { win } = await replyWin();
      await caret(win, "beta", 1);
      const view = await open(win);
      const outer = chromeOf(String(await tabOf(win)));
      outer.resizeTo(480, 360);
      await sleep(900);
      const seen = await inView(view, "const all = await (await content.fetch('/_locales/el/messages.json')).json(); "
        + "const long = Object.entries(all).filter(([k]) => k.startsWith('sourceWin') && !k.startsWith('sourceWinRule')).map(([, v]) => v.message).sort((a, b) => b.length - a.length)[0]; "
        + "const $ = (id) => d.getElementById(id); $('notice').textContent = long; await new Promise((r) => content.setTimeout(r, 300)); "
        + "const e = $('source'), line = parseFloat(content.getComputedStyle(e).lineHeight); "
        + "const out = {lang: d.documentElement.lang, view: [content.innerWidth, content.innerHeight], sentence: long.length, lines: +(e.clientHeight / line).toFixed(1)}; "
        + "for (const id of ['parts-before', 'parts-after']) { const l = $(id); l.scrollIntoView({block: 'nearest'}); const b = l.getBoundingClientRect(); "
        + "out[id] = l.hidden ? null : {items: l.children.length, high: Math.round(b.height), seen: b.top >= -1 && b.bottom <= content.innerHeight + 1}; } return out;");
      t.note("source window 480 x 360: " + JSON.stringify(seen));
      const lists = [seen["parts-before"], seen["parts-after"]].filter(Boolean);
      t.ok("480 x 360, Greek, longest sentence: five lines of the source or more, the lists of quoted parts in reach",
        seen.lang.startsWith("el") && seen.view[1] <= 380 && seen.lines >= 5 && lists.length > 0 && lists.every((l) => l.items > 0 && l.high >= 14 && l.seen), seen);
    } finally {
      await background("await b.storage.local.remove('settings');");
    }
  });

  await step("hostile edit", async () => {
    const { win, parts } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    const was = html(win), quoted = parts();
    await change(view, "alpha beta gamma", '<a href="javascript:alert(1)">alpha</a> <span onclick="alert(2)">beta</span> gamma<script>alert(3)</script>');
    const asked = await act(view, "#apply");
    t.ok("hostile: what is removed is listed first", asked.ask && asked.choices.join() === "apply,back"
      && /script/i.test(asked.items.join(" ")) && /onclick/i.test(asked.items.join(" ")) && /href|javascript/i.test(asked.items.join(" ")), asked);
    t.ok("hostile: nothing is changed while it asks", html(win) === was && steps(win).n === 0, [steps(win).n]);
    await answer(view, "back");
    t.ok("hostile, back: nothing is changed", html(win) === was && steps(win).n === 0);
    await act(view, "#apply");
    await answer(view, "apply");
    await until(() => html(win) !== was, "the change", 15000);
    const got = html(win);
    t.ok("hostile, applied: no script, handler or javascript address", !/<script|onclick|javascript:/i.test(got) && /alpha/.test(got), got.slice(0, 300));
    t.ok("hostile: prefix, quote and signature byte-equal", parts() === quoted, sdiff(quoted, parts()));
  });

  await step("the message changed meanwhile", async () => {
    const { win, d } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    await change(view, "alpha beta gamma", "alpha BETA gamma");
    await caret(win, "second line", 11);
    typeText(win, " typed");
    await sleep(100);
    const was = html(win);
    const asked = await act(view, "#apply");
    t.ok("stale, text differs: asks, no apply offered", asked.ask && asked.choices.join() === "read,cancel", asked);
    t.ok("stale: nothing is changed", html(win) === was, html(win).slice(0, 300));
    await answer(view, "read");
    const read = await page(view);
    t.ok("stale, read again: the new text, the edited one kept", /second line typed/.test(read.text)
      && await inView(view, "return d.getElementById('kept-text').value.includes('alpha BETA gamma')"), read);
    await press(view, "#kept-drop");

    // the part moves, its text does not
    await change(view, "alpha beta gamma", "alpha GAMMA gamma");
    const q = d.createElement("blockquote");
    q.setAttribute("type", "cite");
    q.textContent = "a quote put above";
    d.body.firstElementChild.before(q);
    clearUndo(win);
    await sleep(100);
    const moved = await act(view, "#apply");
    t.ok("stale, part moved: apply to the new state is offered", moved.ask && moved.choices.join() === "apply,read,cancel", moved);
    await answer(view, "apply");
    await until(() => html(win).includes("alpha GAMMA gamma"), "the change", 15000);
    t.ok("stale: applied to the new state, the quote above untouched",
      html(win).startsWith('<blockquote type="cite">a quote put above</blockquote><p>alpha GAMMA gamma</p>'), html(win).slice(0, 300));
    t.ok("stale: one undo step", steps(win).n === 1, steps(win).n);
  });

  await step("whole message", async () => {
    const own = "<p>alpha beta gamma</p><p>second line</p>";
    const whole = async (view) => {
      await inView(view, "const e = d.getElementById('scope'); e.value = 'whole'; e.dispatchEvent(new content.Event('change'));");
      await ready(view);
      await until(async () => /blockquote/.test((await page(view)).text), "the whole text", 15000).catch(async (e) => {
        t.note("page without the whole text: " + JSON.stringify(await page(view)));
        throw e;
      });
    };
    // text inside the quote
    let { win, d, guard, parts } = await replyWin(own);
    await caret(win, "beta", 1);
    let view = await open(win);
    await whole(view);
    const quoteText = guard.quote.textContent.match(/[A-Za-z]{4,}/)[0];
    let was = html(win), before = bodyHTML(win);
    const fixed = [guard.prefix.outerHTML, guard.signature.outerHTML];
    let text = (await page(view)).text;
    const at = text.indexOf(quoteText, text.indexOf("<blockquote"));
    await setText(view, text.slice(0, at) + "QUOTED" + text.slice(at + quoteText.length));
    let now = await act(view, "#apply");
    t.ok("whole, edit in the quote: asks before", now.ask && /quot/i.test(now.question) && html(win) === was, now);
    await answer(view, "back");
    t.ok("whole, back: nothing is changed", html(win) === was && steps(win).n === 0);
    await act(view, "#apply");
    now = await answer(view, "apply");
    t.ok("whole, edit in the quote: applied", html(win) !== was && /QUOTED/.test(d.querySelector("blockquote[type=cite]").textContent), [now.notice, html(win).slice(0, 400)]);
    same("whole: the message is the old one with that word changed", html(win).replace("QUOTED", quoteText), was);
    t.ok("whole: prefix and signature byte-equal", JSON.stringify([guard.prefix.outerHTML, guard.signature.outerHTML]) === JSON.stringify(fixed));
    undoable(win, "whole, quote", before);

    // own text and quote together are two steps
    ({ win, d, guard, parts } = await replyWin(own));
    await caret(win, "beta", 1);
    view = await open(win);
    await whole(view);
    was = html(win);
    before = bodyHTML(win);
    text = (await page(view)).text.replace("alpha beta gamma", "alpha TWO gamma");
    const at2 = text.indexOf(quoteText, text.indexOf("<blockquote"));
    await setText(view, text.slice(0, at2) + "QUOTED" + text.slice(at2 + quoteText.length));
    await act(view, "#apply");
    now = await answer(view, "apply");
    same("whole, two parts: both changed", html(win).replace("QUOTED", quoteText).replace("alpha TWO gamma", "alpha beta gamma"), was);
    t.ok("whole, two parts: the window says two steps", /2/.test(now.notice), now.notice);
    undoable(win, "whole, two parts", before, 2);

    // a new block between the quote and the signature, where no block can be replaced
    ({ win, d, guard, parts } = await replyWin(own));
    await caret(win, "beta", 1);
    view = await open(win);
    await whole(view);
    was = html(win);
    before = bodyHTML(win);
    text = (await page(view)).text;
    const end = text.lastIndexOf("</blockquote>") + "</blockquote>".length;
    await setText(view, text.slice(0, end) + "\n<p>below the quote</p>" + text.slice(end));
    now = await act(view, "#apply");
    if (now.ask) now = await answer(view, "apply");
    t.ok("whole, new block after the quote: applied", /<\/blockquote>\s*<p>below the quote<\/p>/.test(html(win)), [now.notice, html(win).slice(-600)]);
    same("whole, new block: the message is the old one with that block added", html(win).replace("<p>below the quote</p>", ""), was);
    t.ok("whole, new block: the quote and signature elements are not replaced", guard.quote.isConnected && guard.signature.isConnected,
      [guard.quote.isConnected, guard.signature.isConnected]);
    if (html(win) !== was) undoable(win, "whole, new block", before);

    // an own block taken away
    ({ win, d, guard, parts } = await replyWin(own));
    await caret(win, "beta", 1);
    view = await open(win);
    before = bodyHTML(win);
    const quoted = parts();
    text = (await page(view)).text;
    await setText(view, text.replace(/<p>second line<\/p>\n?/, ""));
    now = await act(view, "#apply");
    if (now.ask) now = await answer(view, "apply");
    t.ok("own block removed: applied", !/second line/.test(html(win)) && /alpha beta gamma/.test(html(win)), [now.notice, html(win).slice(0, 400)]);
    t.ok("own block removed: quote and signature byte-equal", parts() === quoted, sdiff(quoted, parts()));
    if (!/second line/.test(html(win))) undoable(win, "own block removed", before);

    // all own text taken away
    ({ win, d, guard, parts } = await replyWin(own));
    await caret(win, "beta", 1);
    view = await open(win);
    before = bodyHTML(win);
    const quotedAll = parts();
    await setText(view, "");
    now = await act(view, "#apply");
    if (now.ask) now = await answer(view, "apply");
    t.ok("all own text removed: applied", !/alpha|second line/.test(html(win)), [now.notice, html(win).slice(0, 400)]);
    t.ok("all own text removed: quote and signature byte-equal", parts() === quotedAll, sdiff(quotedAll, parts()));
    if (!/alpha/.test(html(win))) undoable(win, "all own text removed", before);

    // the quote taken away
    ({ win, d, guard, parts } = await replyWin(own));
    await caret(win, "beta", 1);
    view = await open(win);
    await whole(view);
    before = bodyHTML(win);
    text = (await page(view)).text;
    const from = text.indexOf("<blockquote"), to = text.lastIndexOf("</blockquote>") + "</blockquote>".length;
    await setText(view, text.slice(0, from) + text.slice(to));
    now = await act(view, "#apply");
    t.ok("quote removed: asks before", now.ask && guard.quote.isConnected, now);
    now = await answer(view, "apply");
    t.ok("quote removed: applied", !d.querySelector("blockquote[type=cite]") && /alpha beta gamma/.test(html(win)), [now.notice, html(win).slice(0, 400)]);
    if (!d.querySelector("blockquote[type=cite]")) undoable(win, "quote removed", before);
  });

  const showWhole = async (view) => {
    await inView(view, "const e = d.getElementById('scope'); e.value = 'whole'; e.dispatchEvent(new content.Event('change'));");
    await until(async () => /blockquote/.test((await page(view)).text), "the whole text", 60000);
  };
  // the compose side asked without the window
  const applied = (win, scope, from, to, all = false) => csEval(win, "const r = await CS.sourceWindow.handle({cs: 'source.read', scope: arg.scope}); "
    + "return await CS.sourceWindow.handle({cs: 'source.apply', scope: arg.scope, token: r.token, text: r.text[arg.all ? 'replaceAll' : 'replace'](arg.from, () => arg.to), "
    + "folds: r.folds, agreed: {removed: true, fence: true}});", { scope, from, to, all });

  await step("a quote keeps what was not edited", async () => {
    const { win, d, guard } = await replyWin("<p>own</p>");
    const { quote } = guard;
    const outer = d.createElement("p"), inner = d.createElement("p");
    inner.textContent = "inner";
    outer.append("outer", inner);
    quote.innerHTML = "<p>first words</p><table><tbody><tr><td></td><td>cell text</td><td> </td></tr></tbody></table>"
      + "<ul><li></li><li>item text</li></ul><p><br></p><!-- note --><p>last words</p>";
    quote.append(outer);
    clearUndo(win);
    const was = quote.outerHTML, before = bodyHTML(win);
    await caret(win, "own", 1);
    const view = await open(win);
    await showWhole(view);
    for (const [from, to] of [["first words", "FIRST words"], ["cell text", "CELL text"], ["last words", "LAST words"]]) {
      await change(view, from, to);
      let now = await act(view, "#apply");
      t.ok(`quote, ${from}: the question says that the changed part is written anew`, now.ask && /anew/.test(now.question), now.question);
      now = await answer(view, "apply");
      same(`quote, ${from}: everything else is byte-equal`, d.querySelector("blockquote[type=cite]").outerHTML.replace(to, from), was);
      undoable(win, `quote, ${from}`, before);
      win.GetCurrentEditor().undo(1);
      same(`quote, ${from}: put back for the next edit`, bodyHTML(win), before);
      await press(view, "#read");
      await until(async () => (await page(view)).text.includes(from) && !(await page(view)).working, "a new read");
    }
    // the mail program does not write an empty list item
    await change(view, "item text", "ITEM text");
    await act(view, "#apply");
    const now = await answer(view, "apply");
    t.ok("quote, list with an empty item: the window names the place", /Quoted message/.test(now.notice) && /item text/.test(now.notice), now.notice);
    t.ok("quote, list with an empty item: nothing is changed", bodyHTML(win) === before && steps(win).n === 0, sdiff(before, bodyHTML(win)));

    // the only other thing in the quote is blank: the editor would take the quote away
    d.querySelector("blockquote[type=cite]").innerHTML = "<p></p><p>only words</p>";
    clearUndo(win);
    const only = d.querySelector("blockquote[type=cite]").outerHTML;
    const r = await applied(win, "whole", "only words", "ONLY words");
    same("quote with one text: byte-equal but for the word", d.querySelector("blockquote[type=cite]")?.outerHTML.replace("ONLY", "only"), only);
    t.ok("quote with one text: one step", r.ok && r.steps === 1, r.error);
  });

  await step("what stands between two changes in a quote", async () => {
    const { win, d } = await replyWin("<p>own</p>");
    const between = {
      "nothing": ["", 1], "a comment and an empty paragraph": ["<!-- note --><p></p>", 1], "loose words": ["loose<br>", 1],
      "a table with an empty cell": ["<table><tbody><tr><td></td><td>x</td></tr></tbody></table>", 2], "an empty span": ["<span></span>", 2],
      "an empty item": ["<ul><li></li><li>x</li></ul>", 2], "an item with an empty paragraph": ["<ul><li><p></p></li></ul>", 2],
      "a style sheet": ["<style>p { color: red; }</style>", 1],
    };
    for (const [name, [inner, count]] of Object.entries(between)) {
      const quote = d.querySelector("blockquote[type=cite]"); // the quote itself may have been put in again
      quote.innerHTML = `<p>zero</p><p>word one</p>${inner}<p>word two</p><p>three</p>`;
      clearUndo(win);
      const was = quote.innerHTML, before = bodyHTML(win);
      const r = await applied(win, "whole", "word", "WORD", true);
      t.ok(`between two changes, ${name}: applied in ${count}`, r.ok && r.steps === count, { error: r.error, steps: r.steps, where: r.where });
      same(`between two changes, ${name}: everything else is as it was`, d.querySelector("blockquote[type=cite]").innerHTML.replaceAll("WORD", "word"), was);
      undoable(win, `between two changes, ${name}`, before, count);
    }
  });

  await step("a picture without a size beside the change", async () => {
    const px = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
    const line = `<p>zero</p>word one <img src="${px}"> rest<br><p>three</p>`;
    const { win, d } = await replyWin("<p>own</p>");
    d.querySelector("blockquote[type=cite]").innerHTML = line;
    await until(() => d.querySelector("blockquote[type=cite] img").naturalWidth, "the picture", 10000);
    clearUndo(win);
    let before = bodyHTML(win), r = await applied(win, "whole", "word", "WORD");
    t.ok("in a quote: applied", r.ok && r.steps === 1, r.error);
    same("in a quote: only the word is another one, the picture gets no size", bodyHTML(win).replace("WORD", "word"), before);
    undoable(win, "in a quote", before);
    d.body.innerHTML = line;
    await until(() => d.querySelector("img").naturalWidth, "the picture", 10000);
    clearUndo(win);
    before = bodyHTML(win);
    r = await applied(win, "own", "word", "WORD");
    t.ok("in own text: applied", r.ok && r.steps === 1, r.error);
    same("in own text: its line is put in again, so the picture gets the size it is shown at", bodyHTML(win).replace("WORD", "word"),
      before.replace(/(<img [^>]*)>/, '$1 width="4" height="3">'));
    undoable(win, "in own text", before);
  });

  await step("large tables", async () => {
    await reset();
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p>above</p><table><tbody>" + Array.from({ length: 120 }, (_, r) => "<tr>"
      + Array.from({ length: 120 }, (_, c) => `<td>${r}.${c}</td>`).join("") + "</tr>").join("") + "</tbody></table><p>below</p>";
    clearUndo(win);
    const was = html(win), before = bodyHTML(win);
    // the longest time in which the compose window does nothing else
    await csEval(win, "const c = new MessageChannel(); const b = globalThis.__beat = {on: true, last: performance.now(), longest: 0}; "
      + "c.port1.onmessage = () => { const n = performance.now(); b.longest = Math.max(b.longest, n - b.last); b.last = n; if (b.on) c.port2.postMessage(0); }; c.port2.postMessage(0);");
    let r = await applied(win, "own", "60.60", "EDITED");
    const longest = await csEval(win, "globalThis.__beat.on = false; return Math.round(globalThis.__beat.longest);");
    t.ok("14,400 cells, one cell: applied in one step", r.ok && r.steps === 1, r.error);
    same("14,400 cells: everything else is as it was", html(win).replace("EDITED", "60.60"), was);
    t.ok("14,400 cells: no block of 2 s", longest <= 2000, longest);
    t.note("14,400 cells: longest block " + longest + " ms");
    undoable(win, "14,400 cells", before);
    r = await applied(win, "own", "</tr>", "</tr><tr><td>new row</td></tr>");
    t.ok("14,400 cells, a new row: applied in one step", r.ok && r.steps === 1 && html(win).includes("new row"), r.error);
    steps(win);
    // typing while a change is prepared
    r = await csEval(win, "const r = await CS.sourceWindow.handle({cs: 'source.read', scope: 'own'}); "
      + "const p = CS.sourceWindow.handle({cs: 'source.apply', scope: 'own', token: r.token, text: r.text.replace('50.50', 'LATE'), folds: r.folds, agreed: {}}); "
      + "await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); }); "
      + "getSelection().collapse(document.body.firstChild.firstChild, 0); document.execCommand('insertText', false, 'typed '); "
      + "const a = await p; return {ok: a.ok, error: a.error};");
    t.ok("typing while a change is prepared: nothing is applied", r.error === "changed" && /typed above/.test(html(win)) && !/LATE/.test(html(win)), r);

    // more than one call of the editor may do
    d.body.innerHTML = "<table><tbody>" + ("<tr>" + "<td>x</td>".repeat(180) + "</tr>").repeat(120) + "</tbody></table>";
    clearUndo(win);
    let now = bodyHTML(win);
    r = await applied(win, "own", "</tr>", "</tr><tr><td>new row</td></tr>");
    t.ok("21,600 cells, a new row: refused with the size", r.error === "part-too-large" && r.size > r.limit && r.steps === 0, { ...r, text: "" });
    t.ok("21,600 cells, a new row: nothing is changed", bodyHTML(win) === now && !steps(win).n);
    const many = await replyWin("<p>own</p>");
    many.guard.quote.innerHTML = Array.from({ length: 60 }, (_, i) => `<p>word ${i}.</p><table><tbody><tr><td></td><td>x</td></tr></tbody></table>`).join("");
    clearUndo(many.win);
    now = bodyHTML(many.win);
    r = await applied(many.win, "whole", "word", "WORD", true);
    t.ok("60 places in a quote: refused with the count", r.error === "too-many-places" && r.size === 60 && r.limit === 50, { ...r, text: "" });
    t.ok("60 places in a quote: nothing is changed", bodyHTML(many.win) === now && !steps(many.win).n);
  });

  await step("the writer's own signature", async () => {
    const { win, d, guard } = await replyWin("<p>own</p>");
    t.ok("signature: it is the writer's own, not one in the quote", !!guard.signature && !guard.signature.closest("blockquote"), guard.signature?.outerHTML);
    const word = guard.signature.innerHTML.match(/>[^<]*?([A-Za-z]{4,})/)[1];
    const before = bodyHTML(win), quote = guard.quote.outerHTML;
    await caret(win, "own", 1);
    const view = await open(win);
    await showWhole(view);
    const { text } = await page(view), at = text.lastIndexOf(word);
    await setText(view, text.slice(0, at) + "SIGNED" + text.slice(at + word.length));
    let now = await act(view, "#apply");
    t.ok("signature: the window asks and names it", now.ask && /Signature/.test(now.question), now.question);
    now = await answer(view, "apply");
    const after = quoteGuard(d);
    t.ok("signature: changed, and still a signature", /SIGNED/.test(after.signature.textContent), now.notice);
    same("signature: the message is the old one with that word changed", bodyHTML(win).replace("SIGNED", word), before);
    same("signature: the quote is as it was", after.quote.outerHTML, quote);
    undoable(win, "signature", before);
  });

  await step("marks of others in own text", async () => {
    const { win, d } = await replyWin("<p>own</p>");
    const fences = () => d.querySelectorAll("blockquote[type=cite], .moz-cite-prefix, .moz-forward-container, .moz-signature").length;
    const n = fences();
    await caret(win, "own", 1);
    const view = await open(win);
    await setText(view, '<p>own</p><blockquote type="cite"><p>typed quote</p></blockquote><p class="moz-signature mine">typed name</p>');
    let now = await act(view, "#apply");
    t.ok("marks: the window lists them", now.ask && now.items.filter((x) => /mark of a quote/.test(x)).length === 2, now.items);
    now = await answer(view, "apply");
    t.ok("marks: the elements stay without the marks", /<blockquote>\s*<p>typed quote/.test(html(win)) && /<p class="mine">typed name/.test(html(win)), html(win).slice(0, 400));
    t.ok("marks: no new part of others", fences() === n, [fences(), n]);
    const r = await csEval(win, "const c = await CS.libraryWindow.context(); return await CS.libraryWindow.insert({html: arg, text: 'x', token: c.token});",
      '<blockquote type="cite"><p>from a block</p></blockquote>');
    t.ok("marks: a block of the library brings none either", /from a block/.test(html(win)) && fences() === n, [r, fences(), n]);
  });

  await step("a tag that is left open", async () => {
    const { win, d } = await replyWin("<p>one</p><p>two</p><p>three</p>");
    const [, two, three] = d.body.children;
    await caret(win, "one", 1);
    const view = await open(win);
    await change(view, "<p>one</p>", "<p>one <b>bold</p>");
    const now = await act(view, "#apply");
    t.ok("left open: it ends with its block", /<p>one <b>bold<\/b><\/p>\s*<p>two<\/p>/.test(html(win)), [now, html(win).slice(0, 300)]);
    t.ok("left open: the blocks behind it are not replaced", two.isConnected && three.isConnected);
    const said = await inView(view, "return d.getElementById('reports').textContent");
    t.ok("left open: the list says so", /<b> is left open \(line 1, column/.test(said), said);
  });

  await step("which message it is", async () => {
    const { win } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    const serves = () => inView(view, "return d.getElementById('serves').textContent");
    t.ok("the window names its message", /^Message: .+/.test(await serves()), await serves());
    const field = win.document.getElementById("msgSubject");
    field.value = "Another subject";
    field.dispatchEvent(new win.Event("input", { bubbles: true }));
    await inView(view, "content.dispatchEvent(new content.Event('focus'))");
    await until(async () => (await serves()) === "Message: Another subject", "the new subject", 5000).catch(() => null);
    same("it follows the subject", await serves(), "Message: Another subject");
  });

  await step("tokens of a wrong type", async () => {
    await reset();
    const win = await freshWin();
    const errors = await csEval(win, "const out = []; for (const token of [null, 5, 'x', {}, {id: '1'}, {id: 1.5}, []]) { "
      + "out.push((await CS.sourceWindow.handle({cs: 'source.read', scope: 'own', token})).error, "
      + "(await CS.sourceWindow.handle({cs: 'source.apply', scope: 'own', token, text: '', folds: [], agreed: {}})).error); } return out;");
    t.ok("a token of a wrong type is a bad argument", errors.every((e) => e === "bad-argument"), errors);
    const gone = await csEval(win, "return (await CS.sourceWindow.handle({cs: 'source.apply', scope: 'own', token: {id: 99999}, text: '', folds: [], agreed: {}})).error");
    same("a token that is not kept is a changed message", gone, "changed");
  });

  await step("closing with edits", async () => {
    const { win } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    const was = html(win);
    await change(view, "alpha beta gamma", "alpha KEPT gamma");
    let now = await act(view, "#cancel");
    t.ok("cancel with edits: asks and says why", now.ask && now.choices.join() === "discard,keep" && now.question.length > 10, now);
    await answer(view, "keep");
    t.ok("cancel, keep: the window stays with its text", sources().length === 1 && /alpha KEPT gamma/.test((await page(view)).text));
    // the close button of the window itself asks the page first (extensionPopup.js, window.onclose);
    // the page holds it back only after the writer has used it, so the test gives that mark
    const chrome = chromeOf(await tabOf(win));
    t.ok("close: the chrome window is found", !!chrome);
    const br = chrome.gBrowser.selectedBrowser;
    const held = async () => !(await br.asyncPermitUnload("dontUnload")).permitUnload;
    // the leave-page check counts only in a page the writer has used: the test gives that mark
    await inView(view, "d.userInteractionForTesting()");
    await sleep(300);
    t.ok("close button with edits: the page holds the closing back", await held());
    await act(view, "#apply");
    await sleep(300);
    t.ok("close button after apply: nothing holds the closing back", !(await held()));
    await change(view, "alpha KEPT gamma", "alpha LAST gamma");
    now = await act(view, "#cancel");
    await discard(view);
    t.ok("cancel, discard: closed, the message as the last apply left it", /alpha KEPT gamma/.test(html(win)) && !/LAST/.test(html(win)), html(win).slice(0, 300));
    await sleep(500);
    t.ok("closed: the compose window is in front again", Services.focus.activeWindow === win, String(Services.focus.activeWindow?.document.title));
  });

  await step("send with edits", async () => {
    const { win } = await replyWin();
    await caret(win, "beta", 1);
    const view = await open(win);
    await change(view, "alpha beta gamma", "alpha SEND gamma");
    const outbox = () => localFolder("Unsent Messages").getTotalMessages(false);
    const drafts = () => localFolder("Drafts").getTotalMessages(false);
    const n = outbox(), m = drafts();
    await clearNotice(view);
    win.goDoCommand("cmd_sendLater");
    const held = await until(async () => (await page(view)).notice, "the sentence about the held message", 20000);
    await sleep(2500);
    t.ok("send later with edits: stopped", !win.closed && outbox() === n, [win.closed, outbox() - n]);
    t.ok("send later with edits: the window says why", /not sent/i.test(held), held);
    t.ok("send later with edits: the source window is in front", Services.focus.activeWindow === chromeOf(await tabOf(win)),
      String(Services.focus.activeWindow?.document.title));
    t.ok("send later with edits: the compose window takes input again", !win.gWindowLocked, win.gWindowLocked);
    win.goDoCommand("cmd_saveAsDraft");
    await until(() => drafts() > m, "the draft", 30000).catch(() => {});
    t.ok("save as draft with edits: saved", drafts() === m + 1, drafts() - m);
    await sleep(1500);
    await act(view, "#apply");
    eml.push(await sendLaterTo(win, "source-after-apply"));
    t.ok("after apply: send later goes on", win.closed && outbox() === n + 1, outbox() - n);
  });

  await step("compose window closed", async () => {
    const { win } = await replyWin();
    await caret(win, "beta", 1);
    let view = await open(win);
    closeNoSave(win);
    await until(() => !sources().length, "the source window to close", 15000);
    t.ok("compose window closed, no edits: the source window closes", !sources().length);

    const second = await replyWin();
    await caret(second.win, "beta", 1);
    view = await open(second.win);
    await change(view, "alpha beta gamma", "alpha LOST gamma");
    closeNoSave(second.win);
    const now = await until(async () => {
      const p = await page(view);
      return p.notice ? p : null;
    }, "the sentence", 15000);
    t.ok("compose window closed with edits: the window stays, keeps the text and says so",
      sources().length === 1 && /LOST/.test(now.text) && now.disabled && /closed|sent/i.test(now.notice), now);
  });

  await step("two compose windows", async () => {
    await reset();
    const one = await freshWin({ subject: "first" });
    const two = await openCompose({ subject: "second" });
    await commandsReady(two);
    for (const [win, word] of [[one, "uno"], [two, "duo"]]) {
      const d = editorDoc(win);
      d.body.innerHTML = `<p>${word} text</p>`;
      clearUndo(win);
    }
    const a = await open(one), b = await open(two);
    t.ok("two compose windows: a source window each", sources().length === 2 && a !== b, sources().length);
    // a page of the add-on is answered by its own compose window only
    const answered = async (view, win, message) => inView(view, "const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(arg.tab, "
      + "Components.utils.cloneInto(arg.message, page)); return answer.ok ? 'ok' : answer.error;", { tab: await tabOf(win), message });
    const elsewhere = async (win, message) => background("const answer = await b.tabs.sendMessage(arg.tab, clone(arg.message)); "
      + "return answer.ok ? 'ok' : answer.error;", { tab: await tabOf(win), message });
    const read = { cs: "source.read", scope: "own" };
    const got = [await answered(a, one, read), await answered(a, two, read),
      await answered(a, two, { cs: "source.apply", scope: "own", token: "x", text: "<p>x</p>", folds: [] }),
      await elsewhere(one, read)];
    t.ok("its own compose tab answers the source window; another compose tab, and another page, get gone",
      got.join() === "ok,gone,gone,gone" && html(two) === "<p>duo text</p>", got);
    await change(a, "uno text", "uno changed");
    await change(b, "duo text", "duo changed");
    await act(b, "#apply");
    await act(a, "#apply");
    t.ok("each applies to its own message", html(one) === "<p>uno changed</p>" && html(two) === "<p>duo changed</p>", [html(one), html(two)]);
    await run(one, "source.window");
    await sleep(800);
    t.ok("second call: its own window comes to the front", sources().length === 2 && Services.focus.activeWindow === chromeOf(await tabOf(one)),
      String(Services.focus.activeWindow?.document.title));
    await act(a, "#ok").catch(() => {});
    await until(() => sources().length === 1, "OK to close", 10000);
    await sleep(500);
    t.ok("OK: that window closes, the compose window of it is in front", sources().length === 1 && Services.focus.activeWindow === one,
      String(Services.focus.activeWindow?.document.title));
  });

  await step("shortcut and panel button", async () => {
    await reset();
    const win = await freshWin();
    const keys = [...win.document.querySelectorAll("key")].filter((k) => /alt/.test(k.getAttribute("modifiers") || "")
      && /shift/.test(k.getAttribute("modifiers") || "") && (k.getAttribute("key") || "").toUpperCase() === "U"
      && !(k.closest("keyset")?.id || "").startsWith("ext-keyset"));
    const menus = [...win.document.querySelectorAll("menubar > menu")].map((m) => m.getAttribute("accesskey")).filter(Boolean);
    t.note("access letters of the menus: " + menus.join(" "));
    t.ok("Alt+Shift+U is no key of the compose window and no menu letter", !keys.length && !menus.includes("U"), [keys.length, menus]);
    focusEditor(win);
    await sleep(200);
    pressKey(win, "U", { Alt: true, Shift: true });
    const view = await until(() => sourceOf(win), "the source window after Alt+Shift+U", 20000);
    await ready(view);
    t.ok("Alt+Shift+U opens the window of this message", sources().length === 1, sources().length);
    await closeSources();
    focusEditor(win);
    await sleep(300);
    pressKey(win, "W", { Alt: true, Shift: true });
    const panel = await until(() => views().find((v) => specOf(v).includes("/ui/panel/panel.html") && specOf(v).includes("?window=")),
      "the pinned panel", 20000);
    await until(() => inView(panel, "return !!d.getElementById('source-window') && !d.getElementById('source-window').disabled"),
      "the button", 15000);
    await press(panel, "#tab-insert");
    await press(panel, "#source-window");
    const again = await until(() => sourceOf(win), "the source window after the button", 20000);
    await ready(again);
    t.ok("the button on the panel's Format text tab opens the window", sources().length === 1, sources().length);
    await inView(panel, "content.setTimeout(() => content.wrappedJSObject.close(), 0);").catch(() => {});
  });

  await step("plain text", async () => {
    await reset();
    const win = await freshWin({ plain: true });
    const r = await run(win, "source.window");
    await sleep(500);
    t.ok("plain text: the command answers plain-text and opens nothing", r.error === "plain-text" && !sources().length, [r, sources().length]);
  });

  await reset();
  return t.result({ eml });
}
