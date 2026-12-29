/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The Quick Parts window in the running mail program: saving a selection, inserting with and without
// fields, the short name key, hostile and imported blocks, quotes, two compose windows with a window
// each, HTML sent straight to the compose tab. The page is
// reached through its message manager; the file picker is replaced by one that answers by itself.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
  };
  const same = (name, got, want) => t.ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

  // ---- extension pages ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  const libViews = () => views().filter((v) => specOf(v).includes("/ui/library/library.html"));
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
    const raw = await waitFor(() => got, "answer of the page", 30000, 10);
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
  const stored = async () => (await background("return JSON.stringify(await b.storage.local.get(null))").then(JSON.parse));
  const store = (values) => background("await b.storage.local.set(clone(arg))", values);
  const used = []; // every block of the suite
  const block = (id, name, html, more = {}) => {
    const made = { id, name, shortName: "", key: "", category: "", html, text: "", pictures: [], ...more };
    used.push(made);
    return made;
  };
  const library = (...blocks) => store({ quickParts: { version: 1, blocks }, quickPartsUsed: {}, quickPartsValues: {} });
  const winId = (win) => extension().windowManager.getWrapper(win).id;
  const tabOf = (win) => background("return (await b.tabs.query({windowId: arg}))[0].id", winId(win));
  // the library window of a compose window
  const libOf = (win) => libViews().find((v) => new URL(specOf(v)).searchParams.get("window") === String(winId(win)));
  // The compose side as the Quick Parts window reaches it; its listener answers that window alone.
  const ask = (win, message) => csEval(win, "const L = CS.libraryWindow; return arg.cs === 'block.selection' ? L.selection() "
    + ": arg.cs === 'block.context' ? L.context() : L.insert(arg)", message);

  // ---- the window ----
  const el = (view, id, what = "textContent") => inView(view, "return d.getElementById(arg.id)[arg.what]", { id, what });
  const press = (view, id) => inView(view, "const h = content.windowUtils.setHandlingUserInput(true); "
    + "d.getElementById(arg).click(); h.destruct();", id);
  const fill = (view, values) => inView(view, "for (const [id, value] of Object.entries(arg)) { const e = d.getElementById(id); "
    + "e.value = value; e.dispatchEvent(new content.Event('input', {bubbles: true})); }", values);
  const shown = (view) => inView(view, "return ['view-main','view-props','view-fields','view-import','view-export','ask']"
    + ".find((id) => !d.getElementById(id).hidden)");
  const ready = (view) => waitFor(() => inView(view, "return !!d.getElementById('serves').textContent && d.getElementById('working').hidden"),
    "the window", 30000, 50).catch(async (e) => {
      t.note("window state: " + JSON.stringify(await inView(view, "return {serves: d.getElementById('serves').textContent, "
        + "working: !d.getElementById('working').hidden, notice: d.getElementById('notice').textContent, url: content.location.search}"))
        + " views " + libViews().length);
      throw e;
    });
  async function libView() {
    const view = await waitFor(() => libViews()[0], "the Quick Parts window", 20000, 50);
    await ready(view);
    return view;
  }
  const run = (win, id) => csEval(win, "return await CS.commands.run(arg)", id);
  async function openLib(win) {
    await run(win, "blocks.window");
    return libView();
  }
  async function closeLib() {
    for (const view of libViews()) await inView(view, "content.setTimeout(() => content.wrappedJSObject.close(), 0);");
    await waitFor(() => !libViews().length, "the window to close", 10000, 50);
  }
  const choose = async (view, name) => {
    await waitFor(() => inView(view, "const o = [...d.querySelectorAll('#list [role=option]')].find((e) => e.textContent.includes(arg)); "
      + "if (!o) return false; o.click(); return true;", name), "the block " + name, 10000, 50);
  };
  const until = (fn, what) => waitFor(fn, what, 15000, 50);
  const notice = (view) => el(view, "notice");
  // inserts the named block and waits for what the window says
  async function insertFrom(view, name) {
    await choose(view, name);
    await inView(view, "d.getElementById('notice').textContent = ''");
    await press(view, "insert");
    await until(async () => (await notice(view)) || (await shown(view)) !== "view-main", "the answer to the insert");
    return { view: await shown(view), notice: await notice(view) };
  }

  // ---- the message ----
  const html = (win) => bodyHTML(win).replace(/ _moz[\w-]*="[^"]*"/g, "");
  async function fixture(win, body) {
    const d = editorDoc(win);
    d.body.innerHTML = body;
    clearUndo(win);
    await sleep(80);
    return d;
  }
  const select = async (win, from, to) => {
    const d = editorDoc(win);
    d.defaultView.getSelection().setBaseAndExtent(...at(d, from[0], from[1]), ...at(d, to[0], to[1]));
    await sleep(60);
  };
  const caret = async (win, text, off) => {
    caretAt(editorDoc(win), text, off);
    await sleep(60);
  };
  // one undo step, and undo and redo give back exactly what was there
  const oneStep = (win, name, before) => {
    const after = bodyHTML(win), steps = countUndo(win);
    t.ok(name + ": one undo step", steps.n === 1, steps.n);
    same(name + ": undo gives the message back", steps.first[0], before);
    same(name + ": redo gives the insert again", bodyHTML(win), after);
  };

  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==";

  await closeAll();
  await library();

  // ---- the selection as a block ----
  await step("selection", async () => {
    const win = await freshWin();
    await fixture(win, "<p>Hello <b>brave new</b> world</p><p>Second</p>");
    await select(win, ["brave", 0], [" world", 2]);
    same("selection: part of a paragraph keeps its inline format", (await ask(win, { cs: "block.selection" })).html, "<b>brave new</b> w");
    await select(win, ["new", 0], ["new", 3]);
    same("selection: inside bold text", (await ask(win, { cs: "block.selection" })).html, "<b>new</b>");

    await fixture(win, '<table border="1"><tbody><tr><td>alpha</td><td>beta</td></tr><tr><td>gamma</td><td>delta</td></tr></tbody></table><p>after</p>');
    await select(win, ["alpha", 2], ["beta", 2]);
    same("selection: part of a table is whole cells in a table of the rows it touches",
      (await ask(win, { cs: "block.selection" })).html, '<table border="1"><tbody><tr><td>alpha</td><td>beta</td></tr></tbody></table>');
    await select(win, ["beta", 1], ["gamma", 2]);
    same("selection: over two rows", (await ask(win, { cs: "block.selection" })).html,
      '<table border="1"><tbody><tr><td>beta</td></tr><tr><td>gamma</td></tr></tbody></table>');
    const d = editorDoc(win), cells = d.querySelectorAll("td");
    d.defaultView.getSelection().removeAllRanges();
    ctrlClick(d, cells[1]);
    ctrlClick(d, cells[3]);
    await sleep(80);
    t.note("cell selection ranges: " + d.defaultView.getSelection().rangeCount);
    same("selection: selected cells stand in one table", (await ask(win, { cs: "block.selection" })).html,
      '<table border="1"><tbody><tr><td>beta</td></tr><tr><td>delta</td></tr></tbody></table>');

    await fixture(win, '<ul type="square"><li>first item</li><li>second item</li><li>third item</li></ul><p>x</p>');
    await select(win, ["first", 3], ["second", 3]);
    same("selection: part of a list is whole items in their list", (await ask(win, { cs: "block.selection" })).html,
      '<ul type="square"><li>first item</li><li>second item</li></ul>');

    await fixture(win, '<h2>Head</h2><p>plain line</p><p style="text-align: center">mid</p>');
    await select(win, ["Head", 0], ["Head", 4]);
    same("selection: a whole heading stays a heading", (await ask(win, { cs: "block.selection" })).html, "<h2>Head</h2>");
    await select(win, ["plain line", 0], ["plain line", 10]);
    same("selection: a whole plain paragraph gives its content", (await ask(win, { cs: "block.selection" })).html, "plain line");
    await select(win, ["plain", 6], ["mid", 2]);
    same("selection: over two paragraphs", (await ask(win, { cs: "block.selection" })).html,
      '<p>line</p><p style="text-align: center">mi</p>');

    await fixture(win, `<p>see <img src="${PNG}"> here</p>`);
    await waitFor(() => editorDoc(win).querySelector("img").naturalWidth === 5, "the picture", 5000, 50);
    await select(win, ["see", 0], [" here", 5]);
    const picture = await ask(win, { cs: "block.selection" });
    same("selection: a picture without a size is measured", picture.sizes, { [PNG]: { width: 5, height: 5 } });
    same("selection: a data: picture needs no entry", picture.pictures, {});

    await caret(win, "see", 1);
    same("selection: a caret is no selection", await ask(win, { cs: "block.selection" }), { ok: false, error: "no-selection" });
  });

  await step("selection in a quote and in plain text", async () => {
    let win = await freshWin({ reply: true });
    const d = editorDoc(win), quote = d.querySelector("blockquote[type=cite]");
    const img = quote.querySelector("img");
    t.note("picture of the quote: " + String(img && img.getAttribute("src")).replace(/\?.*/, "?...").slice(0, 90));
    await waitFor(() => img.naturalWidth > 0, "the quoted picture", 8000, 100).catch(() => {});
    const r = d.createRange();
    r.selectNodeContents(quote);
    d.defaultView.getSelection().removeAllRanges();
    d.defaultView.getSelection().addRange(r);
    await sleep(80);
    const got = await ask(win, { cs: "block.selection" });
    t.ok("selection: text of a quote is given", got.ok && got.html.includes("Source para"), got);
    t.ok("selection: no mark of a quote or a signature", !/type="cite"|moz-cite-prefix|moz-signature|moz-forward|_moz/.test(got.html), got.html);
    const src = img.getAttribute("src");
    t.ok("selection: the picture of the quoted message comes with its data",
      /^data:image\//.test(src) || /^data:image\//.test((got.pictures || {})[src] || ""), { src: src.slice(0, 80), have: Object.keys(got.pictures || {}).length });

    win = await freshWin({ plain: true });
    same("selection: plain text has no HTML to give", await ask(win, { cs: "block.selection" }), { ok: false, error: "plain-text" });
  });

  await step("a question opens on the harmless answer", async () => {
    await closeLib().catch(() => {});
    await library(block("d1", "Keep me", "<b>words</b>"));
    const win = await freshWin();
    const view = await openLib(win);
    const seen = await inView(view, "d.querySelector('#list [role=option]').click(); d.getElementById('delete').click(); "
      + "await new Promise((r) => content.setTimeout(r, 500)); return {on: d.activeElement.id, last: d.querySelector('#ask-buttons').lastElementChild.id};");
    t.ok("Delete asks with the keyboard on Cancel", seen.on === "ask-cancel" && seen.last === seen.on, seen);
    await closeLib().catch(() => {});
  });

  // ---- save through the window, find it, insert it ----
  await step("save and insert", async () => {
    await closeLib().catch(() => {});
    await library();
    let win = await freshWin();
    await fixture(win, '<p>Keep <b>this part</b> for later</p>');
    await select(win, ["this part", 0], [" for later", 4]);
    await run(win, "blocks.saveSelection");
    const view = await libView();
    await until(async () => (await shown(view)) === "view-props", "the form of the new block");
    await fill(view, { "name": "Kept words", "short-name": "kw", "category": "Tests" });
    await press(view, "props-save");
    await until(async () => (await shown(view)) === "view-main", "the block to be saved");
    const saved = (await stored()).quickParts.blocks[0];
    used.push(saved);
    same("save: the stored HTML", saved.html, "<b>this part</b> for");
    same("save: name, short name, category and text", [saved.name, saved.shortName, saved.category, saved.text], ["Kept words", "kw", "Tests", "this part for"]);
    await fill(view, { search: "kept" });
    t.ok("save: the search finds it", await inView(view, "return d.querySelectorAll('#list [role=option]').length") === 1);
    await fill(view, { search: "" });

    await run(win, "blocks.window");
    await sleep(600);
    t.ok("a second call keeps one window", libViews().length === 1, libViews().length);

    // the second way to save: the button in the window
    await select(win, ["Keep", 0], ["Keep", 4]);
    await press(view, "save-selection");
    await until(async () => (await shown(view)) === "view-props", "the form of the second block");
    await fill(view, { name: "One word" });
    await press(view, "props-save");
    await until(async () => (await shown(view)) === "view-main", "the second block to be saved");
    used.push((await stored()).quickParts.blocks[1]);

    await fixture(win, "<p>Start end</p>");
    await caret(win, "Start end", 6);
    const before = bodyHTML(win);
    await insertFrom(view, "Kept words");
    same("insert: exact HTML at the caret", html(win), "<p>Start <b>this part</b> forend</p>");
    oneStep(win, "insert", before);
    same("insert: the use is remembered", Object.keys((await stored()).quickPartsUsed), [saved.id]);

    await fixture(win, "<p>Start MIDDLE end</p>");
    await select(win, ["Start MIDDLE", 6], ["Start MIDDLE", 12]);
    await insertFrom(view, "One word");
    same("insert: a selection is replaced", html(win), "<p>Start Keep end</p>");
  });

  await step("blocks with whole paragraphs, tables and lists", async () => {
    await closeLib().catch(() => {});
    const table = '<table style="border-collapse: collapse;" border="1"><tbody><tr><td>c1</td><td>c2</td></tr></tbody></table>';
    await library(block("t1", "Table", table), block("p1", "Two paragraphs", "<p>one</p><p>two</p>"),
      block("l1", "List", "<ul><li>a</li><li>b</li></ul>"), block("i1", "Inline", '<span style="color: #ff0000;">red</span>'),
      block("pic", "Picture", '<p><img src="cid:qp1@quickparts" width="5" height="5"></p>', { pictures: [{ cid: "qp1@quickparts", data: PNG }] }));
    const win = await freshWin();
    const view = await openLib(win);
    const cases = [
      ["Table", "<p>abcdef</p>", "abcdef", 3, `<p>abc</p>${table}<p>def</p>`],
      ["Two paragraphs", "<p>abcdef</p>", "abcdef", 6, "<p>abcdef</p><p>one</p><p>two</p>"],
      ["Two paragraphs", "<p>abcdef</p>", "abcdef", 0, "<p>one</p><p>two</p><p>abcdef</p>"],
      ["Two paragraphs", "<p>x</p><p><br></p><p>y</p>", null, 0, "<p>x</p><p>one</p><p>two</p><p>y</p>"],
      ["List", "<p>abcdef</p><p>z</p>", "abcdef", 6, "<p>abcdef</p><ul><li>a</li><li>b</li></ul><p>z</p>"],
      ["Table", "<p><b>bold text</b></p>", "bold text", 4, `<p><b>bold</b></p>${table}<p><b> text</b></p>`],
      ["Table", "<table><tbody><tr><td>cell</td></tr></tbody></table><p>z</p>", "cell", 4, `<table><tbody><tr><td>cell${table}</td></tr></tbody></table><p>z</p>`],
      ["Inline", "<ul><li>item</li></ul><p>z</p>", "item", 2, '<ul><li>it<span style="color: #ff0000;">red</span>em</li></ul><p>z</p>'],
    ];
    for (const [name, body, text, off, want] of cases) {
      await step(name + " into " + body, async () => {
        const d = await fixture(win, body);
        if (text === null) d.defaultView.getSelection().collapse(d.querySelectorAll("p")[1], 0);
        else caretAt(d, text, off);
        await sleep(60);
        const before = bodyHTML(win);
        const said = await insertFrom(view, name);
        same(`${name} into ${body} at ${off}: exact HTML`, html(win), want);
        if (html(win) !== want) t.note("window said: " + said.notice);
        else oneStep(win, `${name} into ${body} at ${off}`, before);
      });
    }
    await fixture(win, "<p>pic: </p>");
    await caret(win, "pic: ", 5);
    const before = bodyHTML(win);
    await insertFrom(view, "Picture");
    same("insert: a block with a picture", html(win), `<p>pic: </p><p><img src="${PNG}" width="5" height="5"></p>`);
    oneStep(win, "insert with a picture", before);
  });

  await step("fields", async () => {
    await closeLib().catch(() => {});
    await library(block("f1", "Letter", "<p>Dear {{to.firstName}} ({{to.fullName}}), about {{subject}}, {{sender.name}}</p>"),
      block("f2", "Asks", "<p>Code {{Code}} for {{to.fullName}}</p>", { shortName: "ask1" }));
    const win = await freshWin({ to: '"Γιώργος <i>Π</i>" <giorgos@example.test>', subject: "<b>Offer</b> & {{date}}" });
    const view = await openLib(win);
    const context = await ask(win, { cs: "block.context" });
    const me = win.gCurrentIdentity;
    t.ok("context: the identity of the profile has a name and an address", !!me.fullName && !!me.email);
    same("context: persons as {name, email}", context.to, [{ name: "Γιώργος <i>Π</i>", email: "giorgos@example.test" }]);
    same("context: the sender and the subject", [context.from.name, context.from.email, context.subject], [me.fullName, me.email, "<b>Offer</b> & {{date}}"]);
    t.ok("context: typing does not change the token", await (async () => {
      typeText(win, "q");
      return (await ask(win, { cs: "block.context" })).token === context.token;
    })());
    await fixture(win, "<p><br></p>");
    await insertFrom(view, "Letter");
    same("fields: filled from the message, markup in names inserted as text", html(win),
      `<p>Dear Γιώργος (Γιώργος &lt;i&gt;Π&lt;/i&gt;), about &lt;b&gt;Offer&lt;/b&gt; &amp; {{date}}, ${me.fullName}</p>`);
    t.ok("fields: nothing of a name became an element", !editorDoc(win).querySelector("b, i"));

    await fixture(win, "<p><br></p>");
    await choose(view, "Asks");
    await press(view, "insert");
    await until(async () => (await shown(view)) === "view-fields", "the form of the fields");
    await fill(view, { "field-0": "A<7>" });
    await press(view, "fields-insert");
    await until(async () => (await shown(view)) === "view-main", "the insert after the form");
    same("fields: a typed value is inserted as text", html(win), "<p>Code A&lt;7&gt; for Γιώργος &lt;i&gt;Π&lt;/i&gt;</p>");

    const answer = await ask(win, { cs: "block.insert", html: "<p>x</p>", text: "x", token: "other" });
    same("insert: a token that is not the present one", answer, { ok: false, error: "changed" });
    same("insert: no text for html", await ask(win, { cs: "block.insert", html: 1, text: "x", token: context.token }), { ok: false, error: "bad-argument" });
    win.document.getElementById("msgSubject").value = "another";
    win.document.getElementById("msgSubject").dispatchEvent(new win.Event("input", { bubbles: true }));
    await sleep(300);
    t.ok("context: the subject changes the token", (await ask(win, { cs: "block.context" })).token !== context.token);
  });

  // ---- the short name ----
  await step("short name", async () => {
    await closeLib().catch(() => {});
    await library(block("s1", "Greeting", "<p>Καλημέρα <b>{{to.firstName}}</b></p>", { shortName: "kal" }),
      block("s2", "Sign", "<i>Regards</i>", { shortName: "sg" }), block("f2", "Asks", "<p>Code {{Code}}</p>", { shortName: "ask1" }));
    const win = await freshWin({ to: "Ελένη Νίκου <eleni@example.test>" });
    const d = editorDoc(win), W = d.defaultView;
    // what the add-on left of the key, and the mail program is kept from its Find Again
    let taken = null;
    const spy = (event) => {
      if (event.key !== "F3") return;
      taken = event.defaultPrevented;
      event.preventDefault();
    };
    W.addEventListener("keydown", spy);
    const windows = () => [...Services.wm.getEnumerator(null)].length;
    const count = windows();

    await fixture(win, "<p><br></p>");
    d.defaultView.getSelection().collapse(d.querySelector("p"), 0);
    typeText(win, "See you sg");
    await sleep(100);
    clearUndo(win);
    let before = bodyHTML(win);
    pressKey(win, "F3");
    await until(() => html(win).includes("<i>"), "the short name to be replaced");
    same("F3: the short name is replaced by its block", html(win).replace(/<br>(?=<\/p>)/, ""), "<p>See you <i>Regards</i></p>");
    oneStep(win, "F3", before);

    await fixture(win, "<p>kal</p><p>after</p>");
    await caret(win, "kal", 3);
    before = bodyHTML(win);
    pressKey(win, "F3");
    await until(() => html(win).includes("<b>"), "the greeting");
    same("F3: fields are filled", html(win), "<p>Καλημέρα <b>Ελένη</b></p><p>after</p>");
    oneStep(win, "F3 with fields", before);
    t.ok("F3: no window of the mail program opened", windows() === count, [count, windows()]);

    await fixture(win, "<p>nothing here</p>");
    await caret(win, "nothing here", 12);
    pressKey(win, "F3");
    await sleep(300);
    t.ok("F3 without a short name stays with the mail program", taken === false, taken);
    same("F3 without a short name changes nothing", html(win), "<p>nothing here</p>");

    await fixture(win, "<p>ask1</p>");
    await caret(win, "ask1", 4);
    pressKey(win, "F3");
    const view = await libView().catch(async (e) => {
      t.note("F3 result: " + await background("return JSON.stringify(await b.storage.session.get(null))")
        + " taken " + String(taken) + " message " + html(win));
      throw e;
    });
    const chosenName = () => inView(view, "return d.querySelector('#list [aria-selected=true] .name')?.textContent ?? null");
    same("F3 on a block with a field to ask for opens the window", libViews().length, 1);
    await until(async () => (await chosenName()) === "Asks", "the block of the short name to be chosen");
    t.ok("F3 on a block with a field to ask for: the window opens on that block", true);
    same("F3 on a block with a field to ask for changes nothing", html(win), "<p>ask1</p>");
    await choose(view, "Greeting");
    await caret(win, "ask1", 4);
    pressKey(win, "F3");
    await until(async () => (await chosenName()) === "Asks", "the block to be chosen in the open window");
    same("F3 again: the same window, on that block", libViews().length, 1);
    W.removeEventListener("keydown", spy);
  });

  // ---- hostile and imported blocks ----
  await step("hostile stored block", async () => {
    await closeLib().catch(() => {});
    await library(block("h1", "Hostile", '<p onclick="alert(1)">safe<script>window.x=1</script><a href="javascript:alert(2)">link</a>'
      + '<img src="x" onerror="alert(3)"><iframe src="https://example.test/"></iframe><form><input></form></p>'));
    const win = await freshWin();
    const view = await openLib(win);
    await fixture(win, "<p><br></p>");
    await insertFrom(view, "Hostile");
    const got = html(win);
    t.ok("hostile block: nothing active is inserted", got.includes("safe") && !/<script|onclick|onerror|javascript:|<iframe|<form|<input/i.test(got), got);
    t.note("hostile block inserted as: " + got);
  });

  await step("quote", async () => {
    await closeLib().catch(() => {});
    await library(block("q1", "Words", "<b>words</b>"), block("q2", "Table", "<table><tbody><tr><td>c</td></tr></tbody></table>"));
    const win = await freshWin({ reply: true });
    const view = await openLib(win);
    const d = editorDoc(win);
    clearUndo(win);
    const before = bodyHTML(win);
    for (const [name, where] of [["Words", "Source para "], ["Table", "Source para "], ["Words", "quoted signature"]]) {
      const node = where.startsWith("quoted") ? d.querySelector(".moz-signature") : null;
      if (node) d.defaultView.getSelection().collapse(node, 0);
      else caretAt(d, where, 3);
      await sleep(80);
      const said = await insertFrom(view, name);
      same(`${name} with the caret in ${node ? "the signature" : "the quote"}: refused, message unchanged`, bodyHTML(win), before);
      t.ok("the window says why", /quote|signature/i.test(said.notice), said.notice);
    }
    same("quote: no undo step", countUndo(win).n, 0);
  });

  // ---- HTML that did not come through the window ----
  await step("html sent to the compose tab", async () => {
    await closeLib().catch(() => {});
    const win = await freshWin();
    await fixture(win, "<p>ab</p>");
    await caret(win, "ab", 1);
    const before = bodyHTML(win);
    const { token } = await ask(win, { cs: "block.context" });
    const hostile = '<p onclick="alert(1)" style="position:fixed;background:url(https://example.test/bg.png)">h<script>window.x=1</script>'
      + '<a href="javascript:alert(2)">j</a><iframe src="https://example.test/frame"></iframe><svg onload="alert(4)"></svg></p>';
    same("direct insert: answered", await ask(win, { cs: "block.insert", html: hostile, text: "h", token }), { ok: true, steps: 1 });
    same("direct insert: sanitised on the compose side", html(win), "<p>a</p><p>h<a>j</a></p><p>b</p>");
    oneStep(win, "direct insert", before);
    same("direct insert: nothing left after sanitising is refused",
      await ask(win, { cs: "block.insert", html: "<script>window.x=1</script>", text: "", token }), { ok: false, error: "bad-argument" });
  });

  // ---- import and export ----
  const folder = ENV.outDir;
  const writeText = async (name, text) => {
    const path = PathUtils.join(folder, name);
    await IOUtils.writeUTF8(path, text);
    return path;
  };
  // A file picker that gives the file at once and counts how often it was asked.
  function fakePicker(path) {
    const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
    const contract = "@mozilla.org/filepicker;1", old = registrar.contractIDToCID(contract);
    const id = Components.ID("{6f7f8f10-1d2e-4a55-9c59-000000000001}");
    const log = { opened: 0 };
    const file = () => new FileUtils.File(path);
    const factory = {
      createInstance(iid) {
        return {
          QueryInterface: ChromeUtils.generateQI(["nsIFilePicker"]),
          init() {}, appendFilter() {}, appendFilters() {}, appendRawFilter() {},
          set defaultString(v) {}, set defaultExtension(v) {}, set filterIndex(v) {}, set displayDirectory(v) {},
          set displaySpecialDirectory(v) {}, set okButtonLabel(v) {}, set capture(v) {},
          get file() { return file(); }, get fileURL() { return Services.io.newFileURI(file()); },
          get files() { return [file()][Symbol.iterator](); },
          get domFileOrDirectory() { return this.domFile; },
          get domFileOrDirectoryEnumerator() { return [this.domFile].values(); },
          domFile: null,
          open(callback) {
            log.opened += 1;
            File.createFromNsIFile(file()).then((made) => {
              this.domFile = made;
              callback.done(Ci.nsIFilePicker.returnOK);
            });
          },
        }.QueryInterface(iid);
      },
    };
    const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
    registrar.registerFactory(id, "test picker", contract, factory);
    log.restore = () => {
      registrar.unregisterFactory(id, factory);
      registrar.registerFactory(old, "", contract, null);
    };
    return log;
  }

  await step("import", async () => {
    if (!folder) return t.note("import and export need CS_E2E_OUT");
    await closeLib().catch(() => {});
    await library();
    const file = await writeText("import.json", JSON.stringify({
      format: "editbird-blocks", version: 1,
      blocks: [{ id: "r1", name: "Remote", shortName: "", key: "", category: "", text: "", pictures: [],
        html: '<p>logo <img src="https://example.test/logo.png" width="20" height="10"></p>' }],
    }));
    const win = await freshWin();
    const view = await openLib(win);
    const picker = fakePicker(file);
    try {
      await press(view, "import");
      await until(async () => (await shown(view)) === "view-import", "the list of what will be imported").catch(async (e) => {
        throw new Error(e.message + "; picker asked " + picker.opened + " times; window says: " + await notice(view));
      });
    } finally {
      picker.restore();
    }
    same("import: the file picker of the window was asked once", picker.opened, 1);
    await press(view, "import-apply");
    await until(async () => (await shown(view)) === "view-main", "the import");
    await choose(view, "Remote");
    await until(async () => (await el(view, "preview-loads")).includes("https://example.test/logo.png"), "the address under the preview");
    t.ok("import: the remote address is listed before the insert", true);
    t.ok("import: the preview loads nothing", await inView(view, "return d.querySelectorAll('#preview img[src^=http]').length") === 0);
    await fixture(win, "<p><br></p>");
    await insertFrom(view, "Remote");
    same("import: the block is inserted with its linked picture", html(win),
      '<p>logo <img src="https://example.test/logo.png" width="20" height="10"></p>');
  });

  // ---- two compose windows, each with its library window ----
  await step("two compose windows", async () => {
    await closeLib().catch(() => {});
    await library(block("w1", "Mark", "<b>mark</b>"));
    await closeAll();
    await sleep(300);
    const one = await openCompose({ subject: "first window" }), two = await openCompose();
    await commandsReady(one);
    await commandsReady(two);
    const subject = two.document.getElementById("msgSubject");
    subject.value = "";
    subject.dispatchEvent(new two.Event("input", { bubbles: true }));
    await fixture(one, "<p>one </p>");
    await fixture(two, "<p>two </p>");
    await caret(one, "one ", 4);
    await caret(two, "two ", 4);
    const open = async (win) => {
      await run(win, "blocks.window");
      const view = await waitFor(() => libOf(win), "the library window of the compose window", 20000, 50);
      await ready(view);
      return view;
    };
    const first = await open(one), second = await open(two);
    same("two windows: one library window each", libViews().length, 2);
    // a page of the add-on is answered by its own compose window only
    const answered = async (view, win, message) => inView(view, "const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(arg.tab, "
      + "Components.utils.cloneInto(arg.message, page)); return answer.ok ? 'ok' : answer.error;", { tab: await tabOf(win), message });
    const elsewhere = async (win, message) => background("const answer = await b.tabs.sendMessage(arg.tab, clone(arg.message)); "
      + "return answer.ok ? 'ok' : answer.error;", { tab: await tabOf(win), message });
    const context = { cs: "block.context" }, put = { cs: "block.insert", html: "<p>x</p>", text: "x", token: "x" };
    const got = [await answered(first, one, context), await answered(first, two, context), await answered(first, two, put),
      await elsewhere(one, context), await elsewhere(one, { cs: "block.selection" })];
    same("two windows: its own compose tab answers the window; another compose tab, and another page, get gone", got,
      ["ok", "gone", "gone", "gone", "gone"]);
    same("two windows: each names its message", [await el(first, "serves"), await el(second, "serves")],
      ["Message: first window", "Message: (no subject)"]);
    const windowOf = (view) => inView(view, "return (await content.wrappedJSObject.browser.windows.getCurrent()).id");
    const front = async (view) => background("return (await b.windows.get(arg)).focused", await windowOf(view));
    const where = () => Services.focus.activeWindow?.document.title;
    await run(two, "blocks.window");
    await until(() => front(second), "the window of the second message in front").catch(() => {});
    const secondInFront = await front(second);
    t.ok("two windows: a second request brings the own window to the front", secondInFront, where());
    await run(one, "blocks.window");
    await until(() => front(first), "the window of the first message in front").catch(() => {});
    const firstInFront = await front(first);
    t.ok("two windows: and the other one its own", firstInFront, where());
    await sleep(400);
    same("two windows: a second call keeps one window each", libViews().length, 2);
    await insertFrom(second, "Mark");
    same("two windows: the block lands in the message of its own window", [html(one), html(two)],
      ["<p>one </p>", "<p>two <b>mark</b></p>"]);
    await insertFrom(first, "Mark");
    same("two windows: and the other one in its own", [html(one), html(two)], ["<p>one <b>mark</b></p>", "<p>two <b>mark</b></p>"]);

    // both write the library at the same moment: nothing is lost
    await library(block("w1", "Mark", "<b>mark</b>"));
    await sleep(500);
    t.ok("two windows: the pages have the lock they share", await inView(first, "return !!content.wrappedJSObject.navigator.locks"));
    for (let i = 0; i < 5; i += 1) {
      for (const view of [first, second]) await inView(view, "d.getElementById('notice').textContent = ''");
      await Promise.all([press(first, "duplicate"), press(second, "duplicate")]);
      // both have written
      await until(async () => (await notice(first)) && (await notice(second)), "both copies");
    }
    same("two windows: five pairs of writes at the same moment keep every block", (await stored()).quickParts.blocks.length, 11);

    closeNoSave(two);
    await until(() => libViews().length === 1, "the library window of the closed compose window to close");
    t.ok("compose window closed: its library window closes, the other one stays", !!libOf(one));
    await select(one, ["one ", 0], ["one ", 3]);
    await run(one, "blocks.saveSelection");
    await until(async () => (await shown(first)) === "view-props", "the form of the new block");
    closeNoSave(one);
    await until(() => libViews().length === 0, "the last library window to close");
    t.ok("compose window closed with a form open: its library window closes", true);
  });

  // ---- the context menu, a plain-text message, an address that stays in the sanitised HTML ----
  const ours = (menu) => [...menu.querySelectorAll("menu, menuitem")]
    .filter((e) => e.id.startsWith("editbird") && !e.hidden && !e.closest("[hidden]"));
  const focusEditor = (win) => { win.focus(); win.document.getElementById("messageEditor").focus(); };
  const openMenu = async (win, el) => {
    const d = editorDoc(win), menu = win.document.getElementById("msgComposeContext");
    focusEditor(win);
    rightClick(d, el);
    await waitFor(() => menu.state === "open", "the context menu", 8000, 100);
    await sleep(400);
    return menu;
  };
  await step("context menu", async () => {
    await closeLib().catch(() => {});
    await library();
    const win = await freshWin();
    const d = await fixture(win, "<p>menu words here</p>");
    await select(win, ["menu words", 0], ["menu words", 10]);
    let menu = await openMenu(win, d.querySelector("p"));
    const labels = ours(menu).map((e) => e.getAttribute("label"));
    t.note("context menu on a selection: " + JSON.stringify(labels));
    const item = ours(menu).find((e) => e.id.endsWith("_blocks-save"));
    t.ok("menu: Save selection to Quick Parts on a selection", !!item && item.getAttribute("label") === "Save selection to Quick Parts", labels);
    item.doCommand();
    menu.hidePopup();
    const view = await libView();
    await until(async () => (await shown(view)) === "view-props", "the form of the new block");
    t.ok("menu: the window opens on the form of the new block", await inView(view, "return d.getElementById('props-preview').textContent.trim()") === "menu words");
    await press(view, "props-cancel");
    await closeLib();
    await caret(win, "menu words", 2);
    menu = await openMenu(win, d.querySelector("p"));
    t.ok("menu: no Save selection without a selection", !ours(menu).some((e) => e.id.endsWith("_blocks-save")),
      ours(menu).map((e) => e.getAttribute("label")));
    t.ok("menu: the Quick Parts window is offered", ours(menu).some((e) => e.id.endsWith("_blocks-window")));
    menu.hidePopup();
  });

  await step("plain text", async () => {
    await closeLib().catch(() => {});
    await library(block("x1", "Words", "<p>first <b>line</b></p><p>second</p>", { text: "first line\nsecond", shortName: "wd" }));
    const win = await freshWin({ plain: true });
    const view = await openLib(win);
    const d = editorDoc(win);
    clearUndo(win);
    d.defaultView.getSelection().collapse(d.body, 0);
    await sleep(80);
    const before = bodyHTML(win);
    await insertFrom(view, "Words");
    t.ok("plain text: the text of the block is inserted, no HTML", d.body.textContent.includes("first line")
      && d.body.textContent.includes("second") && !d.body.querySelector("b, p"), bodyHTML(win));
    oneStep(win, "plain text insert", before);
  });

  await step("hidden address", async () => {
    await closeLib().catch(() => {});
    await library();
    const win = await freshWin();
    await fixture(win, '<table><tbody><tr><td background="https://example.test/b.png">tracked</td><td>other</td></tr></tbody></table>');
    await select(win, ["tracked", 0], ["other", 5]);
    const got = await ask(win, { cs: "block.selection" });
    t.note("selection with a cell background: " + got.html);
    await run(win, "blocks.saveSelection");
    const view = await libView();
    await until(async () => (await notice(view)) || (await shown(view)) === "view-props", "the answer to the save");
    // the sanitiser takes a background attribute away, so the block is saved without the address
    await until(async () => (await shown(view)) === "view-props", "the form of the new block");
    await fill(view, { "name": "Tracked" });
    await press(view, "props-save");
    await until(async () => (await stored()).quickParts.blocks.length === 1, "the block is stored");
    const saved = (await stored()).quickParts.blocks[0];
    t.ok("an address in a cell background is not stored with the block",
      saved.html.includes("tracked") && !/background=|b\.png/i.test(saved.html), saved.html);
    const said = await until(async () => await notice(view), "the sentence after the save").catch(() => "");
    t.ok("and the window says so in one sentence", /background picture was left out|δεν συμπεριλήφθηκε/.test(said), said);
  });

  // The address the mail program writes for a picture: its file name as a parameter, percent encoded.
  await step("a picture named by the mail program", async () => {
    const NAMED = PNG.replace("data:image/png;", "data:image/png;filename=%CE%B5%20(1).png;");
    await closeLib().catch(() => {});
    await background("await b.storage.local.clear();");
    await library();
    const win = await freshWin();
    await fixture(win, `<p>x <img src="${NAMED}" width="5" height="5"></p>`);
    const d = editorDoc(win);
    d.defaultView.getSelection().selectAllChildren(d.body);
    await sleep(80);
    await run(win, "blocks.saveSelection");
    const view = await libView();
    await until(async () => (await shown(view)) === "view-props", "the form of the new block");
    await fill(view, { name: "Named" });
    await press(view, "props-save");
    await until(async () => (await shown(view)) === "view-main", "the block to be saved");
    const saved = (await stored()).quickParts.blocks[0];
    t.ok("named picture: stored with the block as it is", saved.pictures.length === 1 && saved.pictures[0].data === NAMED,
      saved.pictures.map((p) => String(p.data).slice(0, 80)));
    await fixture(win, "<p><br></p>");
    await insertFrom(view, "Named");
    t.ok("named picture: inserted with the same address", d.querySelector("img")?.getAttribute("src") === NAMED, html(win).slice(0, 200));
  });

  // ---- what is sent: saved from one message, inserted into another, stored ----
  const eml = [];
  await step("stored message", async () => {
    if (!folder) return;
    await closeLib().catch(() => {});
    await library();
    let win = await freshWin();
    const table = '<table style="border-collapse: collapse;" border="1" cellspacing="0" cellpadding="0"><tbody><tr>'
      + '<td width="133" style="border: 1pt solid #000000; width: 100pt; padding: 0pt 5pt; font-family: Calibri, sans-serif; '
      + 'font-size: 11pt;">cell</td></tr></tbody></table>';
    await fixture(win, `<p>Text <b>bold</b></p>${table}<ul><li>item</li></ul><p><img src="${PNG}" width="5" height="5"></p>`);
    const d = editorDoc(win);
    d.defaultView.getSelection().selectAllChildren(d.body);
    await sleep(80);
    await run(win, "blocks.saveSelection");
    const view = await libView();
    await until(async () => (await shown(view)) === "view-props", "the form of the new block");
    await fill(view, { name: "All" });
    await press(view, "props-save");
    await until(async () => (await shown(view)) === "view-main", "the block to be saved");
    const saved = (await stored()).quickParts.blocks[0];
    used.push(saved);
    t.ok("round trip: the picture is kept in the block's list", saved.pictures.length === 1 && saved.pictures[0].data === PNG
      && saved.html.includes("cid:" + saved.pictures[0].cid), { html: saved.html, pictures: saved.pictures.length });
    t.note("round trip, stored HTML: " + saved.html);
    await closeLib();
    closeNoSave(win);
    win = await freshWin({ subject: "quick part stored" });
    const second = await openLib(win);
    await fixture(win, "<p><br></p>");
    await insertFrom(second, "All");
    same("round trip: the other message gets the stored block, its picture as data", html(win),
      saved.html.replace("cid:" + saved.pictures[0].cid, PNG));
    t.ok("round trip: paragraph, table, list and picture are there",
      /^<p>Text <b>bold<\/b><\/p><table[^>]*>.*cell.*<\/table><ul[^>]*><li[^>]*>item<\/li><\/ul><p><img /.test(html(win)), html(win));
    await closeLib();
    eml.push(await sendLaterTo(win, "quick-part"));
  });

  // ---- what is clean already is not changed by the compose side ----
  await step("sanitising twice", async () => {
    const win = await freshWin();
    const got = await csEval(win, "return arg.map((b) => { const made = CS.blocks.toInsert(b, {}, {window}); "
      + "return {name: b.name, ok: made.ok, same: made.ok && CS.sanitize.clean(made.html, {window}).html === made.html}; })", used);
    const changed = got.filter((one) => !one.ok || !one.same);
    t.note("blocks of the suite looked at: " + got.length);
    t.ok("every block of the suite comes out of the second sanitising unchanged", got.length === used.length && got.length > 15 && changed.length === 0, changed);
  });

  await step("F3 while an input method composes, and 300 % text", async () => {
    await closeLib().catch(() => {});
    await library(block("s2", "Sign", "<i>Regards</i>", { shortName: "sg" }));
    const win = await freshWin();
    await fixture(win, "<p>sg</p>");
    await caret(win, "sg", 2);
    const prevented = await csEval(win, "const e = new window.KeyboardEvent('keydown', {key: 'F3', isComposing: true, bubbles: true, cancelable: true}); "
      + "document.body.dispatchEvent(e); await new Promise((r) => setTimeout(r, 400)); return e.defaultPrevented;");
    t.ok("F3 while composing passes and changes nothing", !prevented && html(win).includes("<p>sg</p>"), [prevented, html(win)]);
    const view = await openLib(win);
    view.xulBrowser.browsingContext.textZoom = 3;
    await sleep(800);
    const seen = await inView(view, "const stops = [...d.querySelectorAll('button, input, select, [tabindex=\"0\"]')]"
      + ".filter((e) => !e.disabled && e.tabIndex >= 0 && e.getClientRects().length); const out = []; "
      + "for (const e of stops) { e.focus(); await new Promise((r) => content.setTimeout(r, 40)); const b = e.getBoundingClientRect(); "
      + "const top = d.elementFromPoint(Math.max(1, Math.min(content.innerWidth - 2, b.left + Math.min(b.width, 20) / 2)), Math.max(1, Math.min(content.innerHeight - 2, b.top + Math.min(b.height, 20) / 2))); "
      + "if (b.top > content.innerHeight - 8 || b.bottom < 8 || !(top && (e === top || e.contains(top) || top.contains(e)))) out.push((e.id || e.localName) + ' ' + Math.round(b.top)); } "
      + "return {out, stops: stops.length, view: content.innerHeight, page: d.documentElement.scrollHeight};");
    view.xulBrowser.browsingContext.textZoom = 1;
    t.ok("300 % text: the window scrolls and every stop comes into view", seen.stops > 4 && seen.out.length === 0, seen);
  });

  await closeLib().catch(() => {});
  closeAll();
  return t.result({ eml });
}
