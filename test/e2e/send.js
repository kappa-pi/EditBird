/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* The check before sending: a picture that will not arrive or has no size stops the send, the window
   names it, "send anyway" lets the next send of the same message pass, "write the sizes" is one undo
   step, the option switches the stop off, the check never changes the message, the undo history or the
   selection, and the time it takes. "Send" is Send Later into the Outbox of the test profile. */
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  await installAddon();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const sendView = () => views().find((v) => (v.xulBrowser.currentURI?.spec || "").includes("/ui/send/send.html"));
  // Code in a page of the add-on; `d` is its document.
  async function inView(view, code) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const d = content.document; const v = await (async () => { " + code
      + " })(); out = {ok: true, v: v === undefined ? null : v}; } catch (e) { out = {ok: false, e: String(e)}; } "
      + "sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the page", 15000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in page: " + out.e);
    return out.v;
  }
  const press = (view, id) => inView(view, `const e = d.getElementById("${id}"); if (!e) throw new Error("no ${id}"); `
    + "content.setTimeout(() => e.click(), 0); return true;");
  const items = (view) => inView(view, "return [...d.querySelectorAll('#pictures li')].map((li) => li.firstChild.textContent);");
  const backgroundView = async () => {
    await extension().wakeupBackground();
    return waitFor(() => views().find((v) => v.viewType === "background"), "background page", 15000, 100);
  };
  const background = async (code) => {
    const view = await backgroundView();
    return inView(view, "const b = content.wrappedJSObject.browser; " + code);
  };
  const option = (value) => background(`await b.storage.local.set(Cu.cloneInto({settings: {sendCheck: "${value}"}}, content)); return true;`);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
  };
  const html = (win) => editorDoc(win).body.innerHTML;

  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
  const file = PathUtils.join(ENV.outDir, "local-picture.png");
  await IOUtils.write(file, Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0)));
  const LOCAL = Services.io.newFileURI(new FileUtils.File(file)).spec;
  const DATA = `data:image/png;base64,${PNG}`;

  async function open(source) {
    const win = await freshWin();
    editorDoc(win).body.innerHTML = source;
    clearUndo(win);
    await sleep(600);
    return win;
  }
  // Send is pressed and nothing is to be sent: the window of the add-on comes.
  async function stopped(win) {
    win.goDoCommand("cmd_sendLater");
    const view = await waitFor(sendView, "the window of the check", 15000, 100);
    await waitFor(async () => (await items(view)).length >= 0, "the page", 15000, 200);
    await sleep(800);
    return view;
  }
  const closed = () => waitFor(() => !sendView(), "the window of the check to close", 10000, 100);

  await option("on");

  await step("stopped and listed", async () => {
    const win = await open(`<p>one <img src="${LOCAL}" alt="local" width="4" height="3"></p><p>two <img src="${DATA}" width="4" height="3"></p>`);
    const view = await stopped(win);
    const listed = await items(view);
    t.ok("a file: picture: not sent, the window stays", !win.closed && composeWindows().includes(win), win.closed);
    t.ok("a file: picture: listed", listed.length === 1 && listed[0].startsWith("local - file:"), listed);
    await press(view, "cancel");
    await closed();
    t.ok("cancel: the message as it was", !win.closed && /file:/.test(html(win)), html(win));
    const again = await stopped(win);
    await press(again, "go-0");
    await sleep(500);
    const s = editorDoc(win).defaultView.getSelection(), range = s.rangeCount && s.getRangeAt(0);
    t.ok("go to the picture: it is selected", range && range.startContainer.childNodes[range.startOffset]?.alt === "local", range && String(range));
    await press(again, "anyway");
    await closed();
    eml.push({ path: await sendLaterTo(win, "send-anyway"), errors: ["address-local"] });
    t.ok("send anyway: the next send passes", win.closed, win.closed);
  });

  await step("removed", async () => {
    const win = await open(`<p>one <img src="${LOCAL}" alt="local" width="4" height="3"> <b>end</b></p>`);
    const view = await stopped(win);
    const before = html(win), u0 = countUndo(win).n;
    await press(view, "remove-0");
    await waitFor(async () => (await items(view)).length === 0, "the list to empty", 10000, 200);
    t.ok("remove it: gone, one undo step", !/<img/.test(html(win)) && countUndo(win).n - u0 === 1, [html(win), countUndo(win).n - u0]);
    cmd(win, "cmd_undo");
    await sleep(100);
    t.ok("remove it: undo", html(win) === before, sdiff(before, html(win)));
    cmd(win, "cmd_redo");
    await press(view, "cancel");
    await closed();
    const path = await sendLaterTo(win, "send-removed");
    eml.push(path);
    t.ok("after removing: sent without a question", win.closed && !/file:\/\//.test(readBinary(path)), readBinary(path).slice(-400));
  });

  const strip = (win) => html(win).replace(/ _moz[\w-]*="[^"]*"/g, "");
  const kinds = (win) => csEval(win, "return (await CS.sendCheck.presend()).pictures.map((x) => x.kind).join(' ')");
  const stored = (path) => [...readBinary(path).replace(/=\r?\n/g, "").replace(/=3D/g, "=").matchAll(/<img\b[^>]*>/g)]
    .map((m) => [/ width="([\d%]+)"/.exec(m[0])?.[1] ?? null, / height="(\d+)"/.exec(m[0])?.[1] ?? null]);

  await step("no size at all", async () => {
    const styled = await open(`<p><img src="${DATA}" style="width: 40px"></p>`);
    t.ok("one sized by style alone stays a finding", await kinds(styled) === "size", await kinds(styled));
    const win = await open(`<p>bare <img src="${DATA}"> here</p><p>next</p>`);
    const bare = await csEval(win, "const r = await CS.sendCheck.presend(); return {kinds: r.pictures.map((x) => x.kind).join(' '), stop: r.stop}");
    t.ok("a picture with no size at all is a finding that stops nothing", bare.kinds === "bare" && !bare.stop, bare);
    caretAt(editorDoc(win), "bare", 2);
    const before = strip(win);
    clearUndo(win);
    const r = await csEval(win, "return CS.commands.run('para.align', {value: 'center'})");
    await sleep(200);
    const img = editorDoc(win).querySelector("img");
    t.ok("a command that rewrites it writes its size, in its own undo step", r.ok && img.getAttribute("width") === "4"
      && img.getAttribute("height") === "3" && countUndo(win).n === 1, [r, strip(win), countUndo(win).n]);
    cmd(win, "cmd_undo");
    await sleep(100);
    t.ok("undo takes both back", strip(win) === before, sdiff(before, strip(win)));
    const sent = await open(`<p>bare <img src="${DATA}"></p>`);
    const path = await sendLaterTo(sent, "send-bare");
    t.ok("sent without a question, as it is", sent.closed && !sendView() && JSON.stringify(stored(path)) === "[[null,null]]", stored(path));
    eml.push({ path, errors: ["img-size"] });
    closeAll();
  });

  // Held narrow by a max-width: the size written is the one shown, in the natural ratio.
  await step("no size, held narrow", async () => {
    const win = await open("<p>a</p>");
    const wide = await csEval(win, "const c = document.createElement('canvas'); c.width = 80; c.height = 40; return c.toDataURL()");
    editorDoc(win).body.innerHTML = `<p>bare <img src="${wide}" style="max-width: 20px"></p><p>one side <img src="${DATA}" width="40"></p>`;
    clearUndo(win);
    await sleep(600);
    const view = await stopped(win);
    const listed = await items(view);
    t.ok("beside a finding that stops, the bare picture is listed too", listed.length === 2, listed);
    await press(view, "fix");
    await waitFor(async () => (await items(view)).length === 0, "the list to empty", 10000, 200);
    const sizes = [...editorDoc(win).querySelectorAll("img")].map((img) => [img.getAttribute("width"), img.getAttribute("height")]);
    t.ok("write the sizes: a picture held narrow gets width and height in its natural ratio",
      JSON.stringify(sizes) === '[["20","10"],["40","30"]]' && countUndo(win).n === 1, [sizes, countUndo(win).n]);
    await press(view, "cancel");
    await closed();
    closeAll();
  });

  await step("sizes", async () => {
    const win = await open(`<p>plain <img src="${DATA}" height="3"></p><p>one side <img src="${DATA}" width="40"></p><p>share <img src="${DATA}" width="50%"></p>`);
    const before = strip(win), u0 = countUndo(win).n;
    const view = await stopped(win);
    const said = await inView(view, "return [...d.querySelectorAll('#pictures li')].length;");
    t.ok("pictures with one side only: listed, the one with a share of the width is not", said === 2, said);
    t.ok("the check leaves the message and its undo history as they are", strip(win) === before && countUndo(win).n === u0, countUndo(win).n - u0);
    await press(view, "fix");
    await waitFor(async () => (await items(view)).length === 0, "the list to empty", 10000, 200);
    const sizes = [...editorDoc(win).querySelectorAll("img")].map((img) => [img.getAttribute("width"), img.getAttribute("height")]);
    t.ok("write the sizes: as shown, one undo step", JSON.stringify(sizes) === '[["4","3"],["40","30"],["50%",null]]' && countUndo(win).n - u0 === 1,
      [sizes, countUndo(win).n - u0]);
    cmd(win, "cmd_undo");
    await sleep(100);
    t.ok("write the sizes: undo", strip(win) === before, sdiff(before, strip(win)));
    cmd(win, "cmd_redo");
    await sleep(100);
    await press(view, "cancel");
    await closed();
    const path = await sendLaterTo(win, "send-sizes");
    t.ok("stored message: the sizes that were written", JSON.stringify(stored(path)) === '[["4","3"],["40","30"],["50%",null]]', stored(path));
    eml.push({ path, errors: ["img-size"] });
  });

  // An empty attribute is no size; what cannot be written stays in the list and is said.
  await step("sizes that are left", async () => {
    let win = await open(`<p>empty <img src="${DATA}" width="" height="3"></p>`);
    t.ok("an empty width counts as none", await kinds(win) === "size", await kinds(win));
    let view = await stopped(win);
    await press(view, "fix");
    await waitFor(async () => (await items(view)).length === 0, "the list to empty", 10000, 200);
    const img = editorDoc(win).querySelector("img");
    t.ok("and is written", img.getAttribute("width") === "4" && img.getAttribute("height") === "3" && countUndo(win).n === 1, strip(win));
    await press(view, "cancel");
    await closed();
    closeAll();
    win = await open(`<p>one <img src="${DATA}" width="40"></p><blockquote type="cite"><p>q</p></blockquote>`
      + `<p>two <style>p{}</style><img src="${DATA}" width="40" style="display: none"></p>`);
    const answer = await csEval(win, "const before = await CS.sendCheck.presend(); return [before.pictures.length, await CS.sendCheck.size()]");
    const left = answer[0] - (answer[1].wrote ?? 0);
    t.ok("Write the sizes says how many it wrote and left", answer[1].left === left && answer[1].ok === (left === 0), answer);
    t.note("sizes that are left: " + JSON.stringify(answer));
    closeAll();
  });

  // The messages of this check are answered to its own window, and the question before a send to the
  // background page.
  await step("who is answered", async () => {
    const viewsAt = (page) => views().filter((v) => (v.xulBrowser.currentURI?.spec || "").includes(`/ui/${page}/${page}.html`));
    const tabOf = (view) => new URL(view.xulBrowser.currentURI.spec).searchParams.get("tab");
    const windowOf = async (win, id, page) => {
      const had = new Set(viewsAt(page));
      win.focus();
      caretAt(editorDoc(win), "one", 1);
      await csEval(win, "return CS.commands.run(arg)", id);
      const view = await waitFor(() => viewsAt(page).find((v) => !had.has(v)), `the window ${page}`, 15000, 100);
      await sleep(600);
      return view;
    };
    const source = `<p>one <img src="${DATA}" width="4"></p>`;
    const other = await open(source), others = { "their check": await windowOf(other, "check.window", "check"), "their source": await windowOf(other, "source.window", "source") };
    others["their send"] = await stopped(other);
    const win = await openCompose({ subject: "the second window" }); // the first one stays open
    await commandsReady(win);
    editorDoc(win).body.innerHTML = source;
    await sleep(600);
    const tab = Number(tabOf(await windowOf(win, "check.window", "check").then((v) => (others["own check"] = v))));
    others["own source"] = await windowOf(win, "source.window", "source");
    t.ok("five windows of the add-on are open", Object.values(others).every((v) => v.xulBrowser), Object.keys(others));
    others.background = null; // it is found anew each time: it may have gone to sleep
    const before = strip(win), wrong = [];
    clearUndo(win);
    const messages = [{ cs: "pictures" }, { cs: "picture-go", n: 0 }, { cs: "picture-remove", n: 0 }, { cs: "picture-sizes" }, { cs: "send-anyway" }, { cs: "presend" }];
    const send = (view, message) => inView(view, `const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(${tab}, `
      + `Cu.cloneInto(${JSON.stringify(message)}, page)); return answer === undefined ? null : JSON.parse(JSON.stringify(answer));`);
    for (const message of messages) {
      for (const [who, view] of Object.entries(others)) {
        const answer = await send(view ?? await backgroundView(), message), mine = message.cs === "presend" && who === "background";
        if (mine ? !(answer?.pictures?.length === 1 && answer.stop && !answer.passed) : answer?.error !== "gone") wrong.push([message.cs, who, answer]);
      }
    }
    t.ok("every other page of the add-on is answered gone, the background page its question", !wrong.length, wrong);
    t.ok("the message is as it was, no undo step", strip(win) === before && countUndo(win).n === 0, [sdiff(before, strip(win)), countUndo(win).n]);
    const stop = win;
    stop.goDoCommand("cmd_sendLater");
    const own = await waitFor(() => viewsAt("send").find((v) => tabOf(v) === String(tab)), "the window of the check", 15000, 100);
    await sleep(800);
    t.ok("a stopped send stays stopped", !win.closed, win.closed);
    const got = await send(own, { cs: "pictures" });
    t.ok("its own window is answered", got?.pictures?.length === 1, got);
    closeAll();
    await waitFor(() => !viewsAt("send").length && !viewsAt("check").length && !viewsAt("source").length, "the windows to close", 15000, 100);
  });

  await step("send anyway", async () => {
    const win = await open(`<p>plain <img src="${DATA}" width="4"></p>`);
    await press(await stopped(win), "anyway");
    await closed();
    caretAt(editorDoc(win), "plain", 3);
    typeText(win, "x");
    await sleep(200);
    const view = await stopped(win);
    t.ok("send anyway: not for a message that has changed since", !win.closed && (await items(view)).length === 1, win.closed);
    await press(view, "anyway");
    await closed();
    // a send that ends behind the check, as one that fails does: the pass is used up
    const complete = win.CompleteGenericSendMessage;
    let reached = 0;
    win.CompleteGenericSendMessage = async () => { reached += 1; };
    const u0 = countUndo(win).n, s0 = selStr(editorDoc(win)), before = strip(win);
    win.goDoCommand("cmd_sendLater");
    await waitFor(() => reached, "the send to pass the check", 15000, 100);
    await sleep(500);
    t.ok("a send that ends later: message, undo history and selection are as they were",
      strip(win) === before && countUndo(win).n === u0 && u0 > 0 && selStr(editorDoc(win)) === s0, [countUndo(win).n, u0, s0]);
    win.CompleteGenericSendMessage = complete;
    await press(await stopped(win), "anyway");
    await closed();
    t.ok("send anyway: used up by one send", reached === 1 && !win.closed, reached);
    const path = await sendLaterTo(win, "send-as-it-is");
    t.ok("send anyway: the message is sent as it is", JSON.stringify(stored(path)) === '[["4",null]]', stored(path));
    eml.push({ path, errors: ["img-size"] });
  });

  await step("Check for Outlook", async () => {
    const checks = () => views().filter((v) => (v.xulBrowser.currentURI?.spec || "").includes("/ui/check/check.html"));
    const win = await open(`<p>one <img src="${LOCAL}" alt="local" width="4" height="3"></p>`);
    const before = strip(win), view = await stopped(win);
    await press(view, "check");
    const check = await waitFor(() => checks()[0], "the window Check for Outlook", 15000, 100);
    const rows = await waitFor(() => inView(check, "return [...d.querySelectorAll('#list [id^=finding-]')].map((p) => p.textContent);").then((r) => r.length && r), "its list", 15000, 200);
    t.ok("Check for Outlook opens from here, for this message, and lists the picture", rows.length === 1 && rows[0].length > 10, rows);
    await press(view, "check");
    await sleep(800);
    t.ok("pressed again: the same window; nothing is sent or changed and this window stays", checks().length === 1 && !win.closed
      && strip(win) === before && !!sendView(), [checks().length, win.closed]);
    closeNoSave(win);
    await closed();
    await waitFor(() => !checks().length, "the window Check for Outlook to close", 10000, 100);
    t.ok("both close with their message", !sendView() && !checks().length, true);
  });

  await step("the message is closed", async () => {
    const win = await open(`<p>plain <img src="${DATA}" width="4"></p>`);
    await stopped(win);
    closeNoSave(win);
    await closed();
    t.ok("the window of the check closes with its message", !sendView(), true);
  });

  await step("what did not load", async () => {
    let win = await open('<p>part <img src="cid:none@example.org" alt="part"> web <img src="https://pictures.example.invalid/a.png" alt="web"></p>'
      + '<p>old <img src="mailbox:///~/Inbox?number=1&amp;part=1.2&amp;filename=a.png" alt="old"></p>');
    const before = strip(win);
    const view = await stopped(win);
    const listed = await inView(view, "return [...d.querySelectorAll('#pictures li')].map((li) => [...li.querySelectorAll('div')].map((x) => x.textContent));");
    t.ok("not loaded, from the web and from a stored message: each listed with its reason", listed.length === 3
      && new Set(listed.map(([, why]) => why)).size === 3 && listed.every(([, why]) => why.length > 10), listed);
    t.ok("what did not load gets no size", strip(win) === before && await inView(view, "return d.getElementById('fix').hidden;"), strip(win));
    await press(view, "cancel");
    await closed();
    win = await open('<p>web <img src="https://pictures.example.invalid/a.png" alt="web"> <b>x</b></p>');
    eml.push({ path: await sendLaterTo(win, "send-web"), errors: ["img-size"] });
    t.ok("only a picture from the web that did not load: sent", win.closed, win.closed);
  });

  await step("messages the mail program makes", async () => {
    const reply = await freshWin({ reply: true });
    await sleep(500);
    t.ok("a reply to a message with a picture: nothing to say", await kinds(reply) === "", await kinds(reply));
    const forward = await openFromHdr(Ci.nsIMsgCompType.ForwardInline, await sourceMessage());
    await commandsReady(forward);
    await sleep(500);
    t.ok("forwarded: nothing to say", editorDoc(forward).querySelector("img") && await kinds(forward) === "",
      [await kinds(forward), [...editorDoc(forward).querySelectorAll("img")].map((i) => i.outerHTML.slice(0, 200))]);
    closeAll();
  });

  // Pastes HTML with a picture that comes as a file of `size` bytes: a placeholder until it is read.
  const pasteBig = (win, size, more) => csEval(win, `
      const png = Uint8Array.from(window.atob(arg.png), (c) => c.charCodeAt(0)), bytes = new Uint8Array(arg.size);
      bytes.set(png);
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", '<p>BIG <img src="file:///tmp/tester/clip/image001.png" width="4" height="3"> end</p>');
      event.clipboardData.setData("text/plain", "BIG");
      event.clipboardData.items.add(new window.File([bytes], "image001.png", {type: "image/png"}));
      const node = getSelection().anchorNode;
      (node.nodeType === 1 ? node : node.parentNode).dispatchEvent(event);
      ${more}`, { png: PNG, size });

  await step("a pending paste", async () => {
    const win = await open("<p>mine</p>");
    caretAt(editorDoc(win), "mine", 4);
    // a 4 MB picture file: the paste puts a placeholder there and reads the file after that
    const answer = await pasteBig(win, 4 * 1048576, `
      const before = document.querySelector("img")?.src.length ?? 0;
      const a = await CS.sendCheck.presend();
      return {before, after: document.querySelector("img")?.getAttribute("src").length ?? 0, pictures: a.pictures.length, late: a.late};`);
    t.ok("a paste still pending is waited for: the message has the picture, not the placeholder",
      answer.before < 5000 && answer.after > 5000000 && answer.pictures === 0 && answer.late === 0, answer);
  });

  // The reading of a picture file takes 0.7 s from now on (after 1 s the paste gives up).
  const slowFiles = (win) => csEval(win, `
      const Reader = globalThis.FileReader;
      globalThis.FileReader = function () {
        const reader = new Reader(), read = reader.readAsDataURL.bind(reader);
        reader.readAsDataURL = (file) => { setTimeout(() => read(file), 700); };
        return reader;
      };
      return true;`);
  await step("a picture that comes while the window is locked", async () => {
    const win = await open("<p>mine</p>");
    caretAt(editorDoc(win), "mine", 4);
    typeText(win, " own");
    await sleep(100);
    const u0 = countUndo(win).n;
    // locked by hand, as a send under way does, and sent with the picture still owed
    await slowFiles(win);
    await pasteBig(win, 8 * 1048576, "return true;");
    win.ToggleWindowLock(true);
    await waitFor(() => csEval(win, "return (await CS.pasteHook.settled()) === 1"), "the picture to be owed", 15000, 100);
    win.SendMessageLater();
    const view = await waitFor(sendView, "the window of the check", 15000, 100);
    await waitFor(async () => await inView(view, "return !d.getElementById('late').hidden;"), "the window to say why", 15000, 200);
    const src = editorDoc(win).querySelector("img").getAttribute("src").length;
    t.ok("the send is stopped, the picture is in the message and the window says so", !win.closed && src > 10000000, [win.closed, src]);
    await press(view, "cancel");
    await closed();
    // and without a send
    const other = await open("<p>mine</p>");
    caretAt(editorDoc(other), "mine", 4);
    const u1 = countUndo(other).n;
    other.ToggleWindowLock(true);
    const locked = await csEval(other, "return document.queryCommandEnabled('insertHTML')");
    other.ToggleWindowLock(false);
    await slowFiles(other);
    await pasteBig(other, 8 * 1048576, "return true;");
    other.ToggleWindowLock(true);
    const late = await csEval(other, "const a = await CS.sendCheck.presend(); return [a.late, document.querySelector('img').src.length];");
    other.ToggleWindowLock(false);
    await sleep(600);
    const now = editorDoc(other).querySelector("img").getAttribute("src").length;
    t.ok("locked: one picture is owed; unlocked: it is in the message", !locked && late[0] === 1 && late[1] < 5000 && now > 10000000, [locked, late, now]);
    for (let n = countUndo(other).n; n > u1; n -= 1) cmd(other, "cmd_undo");
    await sleep(200);
    t.ok("undo takes it back", strip(other) === "<p>mine</p>", strip(other).slice(0, 200));
    closeAll();
  });

  await step("the option", async () => {
    await option("off");
    const win = await open(`<p>one <img src="${LOCAL}" alt="local" width="4" height="3"></p>`);
    const path = await sendLaterTo(win, "send-option-off");
    t.ok("option off: sent without a question", win.closed && !sendView(), win.closed);
    eml.push({ path, errors: ["address-local"] });
    await option("on");
  });

  await step("time", async () => {
    const line = "<p style=\"margin: 0pt 0pt 6pt\">The quick brown fox jumps over the lazy dog and back again, <b>twice</b>.</p>\n";
    const win = await open(line.repeat(Math.ceil(300000 / line.length)) + `<p><img src="${DATA}" width="4" height="3"></p>`);
    const times = await csEval(win, "const out = []; for (let i = 0; i < 5; i += 1) { const t0 = performance.now(); "
      + "await CS.sendCheck.presend(); out.push(Math.round(performance.now() - t0)); } return {out, chars: document.body.innerHTML.length};");
    t.note(`check of a message of ${times.chars} characters, 5 runs, ms: ${times.out.join(" ")}`);
    t.ok("the check of a 300,000 character message takes under 300 ms", times.chars >= 300000 && Math.max(...times.out) < 300, times);
    const t0 = Date.now();
    eml.push(await sendLaterTo(win, "send-large"));
    t.note(`Send Later of that message until it is stored: ${Date.now() - t0} ms (with the waits of the test)`);
  });

  await step("a compose side that does not answer", async () => {
    // the largest message of the suites: the text of "time", 1,000 cells and a picture of 4 MB
    const line = "<p style=\"margin: 0pt 0pt 6pt\">The quick brown fox jumps over the lazy dog and back again, <b>twice</b>.</p>\n";
    const cells = "<table><tbody>" + "<tr><td>a</td><td>b</td><td>c</td><td>d</td><td>e</td></tr>".repeat(200) + "</tbody></table>";
    const big = await open(line.repeat(3000) + cells);
    const healthy = await csEval(big, "const img = document.createElement('img'); img.setAttribute('src', 'data:image/png;base64,' + 'A'.repeat(5592408)); "
      + "img.setAttribute('width', '4'); img.setAttribute('height', '3'); document.body.append(img); "
      + "const out = []; for (let i = 0; i < 3; i += 1) { const t0 = performance.now(); await CS.sendCheck.presend(); out.push(Math.round(performance.now() - t0)); } return out;");
    t.note(`a healthy check of the largest message, 3 runs, ms: ${healthy.join(" ")}`);
    t.ok("the wait for the check is at least ten times a healthy answer", Math.max(...healthy) * 10 <= 10000, healthy);
    const win = await open("<p>mine</p>");
    await csEval(win, "CS.sendCheck.presend = () => new Promise(() => {}); return true;");
    const t0 = Date.now();
    const path = await sendLaterTo(win, "send-unanswered");
    const took = Date.now() - t0;
    t.ok("a compose side that does not answer: after the time limit the message is stored, unchecked",
      took >= 9000 && took < 30000 && readBinary(path).includes("mine"), took);
  });

  return t.result({ eml });
}
