/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The picture window in the running mail program: how it opens, what it applies to the message, and
// what it refuses. The pictures are drawn by the test. The window's page lives in another process and
// is reached through its message manager.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
    await closePages();
  };

  // ---- the window ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  const pages = () => views().filter((v) => specOf(v).includes("/ui/picture/picture.html"));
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
    const raw = await waitFor(() => got, "answer of the page", 30000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in page: " + out.e);
    return out.v;
  }
  async function closePages() {
    for (const w of Services.wm.getEnumerator(null)) {
      if (w.document.documentElement.getAttribute("windowtype") === "mail:extensionPopup") w.close();
    }
    await waitFor(() => !pages().length, "the picture windows to close", 8000, 100).catch(() => null);
  }
  const LOOK = "const v = (i) => d.getElementById(i).value, x = (i) => d.getElementById(i), s = (i) => x(i).textContent.trim(); "
    + "return {width: v('size-width'), height: v('size-height'), cropW: v('crop-width'), cropH: v('crop-height'), alt: v('alt'), "
    + "caption: v('caption'), link: v('link'), align: v('align'), wrap: x('wrap').checked, format: v('format'), "
    + "notice: s('notice'), error: s('error'), warnings: s('warnings'), bytes: s('bytes'), resultSize: s('result-size'), "
    + "asks: !x('question').hidden, apply: !x('apply').disabled, crop: !x('crop-width').disabled, busy: !x('busy').hidden, "
    + "address: s('remote')};";
  const look = (view) => inView(view, LOOK);
  const until = async (view, test, what, ms = 15000) => {
    let last = null;
    await waitFor(async () => test(last = await look(view)), what, ms, 100).catch((e) => { throw new Error(e.message + " " + JSON.stringify(last)); });
    return last;
  };
  // [kind, id, value]
  const DO = "const e = d.getElementById(arg.id); if (!e || e.disabled) throw new Error('no usable control ' + arg.id); "
    + "const fire = (n) => e.dispatchEvent(new content.Event(n, {bubbles: true})); "
    + "if (arg.kind === 'click') e.click(); else if (arg.kind === 'check') { if (e.checked !== arg.value) e.click(); } "
    + "else { e.value = arg.value; if (e.tagName === 'SELECT' && e.value !== arg.value) throw new Error('no option ' + arg.value); "
    + "fire('input'); fire('change'); }";
  async function act(view, ...actions) {
    for (const [kind, id, value] of actions) await inView(view, DO, { kind, id, value: value ?? null });
  }

  // ---- the message ----
  const run = (win, id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  const html = (win) => editorDoc(win).body.innerHTML;
  const pics = (win) => [...editorDoc(win).body.querySelectorAll("img")];
  const attrsOf = (el) => Object.fromEntries([...el.attributes].filter((a) => !a.name.startsWith("_moz")).map((a) => [a.name, a.value]));
  const short = (s) => s.replace(/base64,[^"]{40,}/g, "base64,...");
  const select = (win, index = 0) => csEval(win, "const img = document.body.querySelectorAll('img')[arg]; const r = document.createRange(); "
    + "r.selectNode(img); getSelection().removeAllRanges(); getSelection().addRange(r); return true;", index);
  // a picture of four colours: red and green above blue and yellow
  const draw = (win, w, h, type = "image/png") => csEval(win, "const c = document.createElement('canvas'); c.width = arg.w; c.height = arg.h; "
    + "const x = c.getContext('2d'); ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].forEach((colour, i) => { x.fillStyle = colour; "
    + "x.fillRect((i % 2) * arg.w / 2, Math.floor(i / 2) * arg.h / 2, arg.w / 2, arg.h / 2); }); return c.toDataURL(arg.type);", { w, h, type });
  // colours of a picture of the message at shares of its size
  const sample = (win, index, points) => csEval(win, "const img = document.body.querySelectorAll('img')[arg.index]; await img.decode(); "
    + "const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); "
    + "x.drawImage(img, 0, 0); return {size: [c.width, c.height], at: arg.points.map(([px, py]) => [...x.getImageData(Math.floor(px * c.width), "
    + "Math.floor(py * c.height), 1, 1).data])};", { index, points });
  const COLOUR = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], yellow: [255, 255, 0] };
  const near = (got, names, slack = 8) => got.every((c, i) => COLOUR[names[i]].every((v, k) => Math.abs(c[k] - v) <= slack));
  const QUARTERS = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  async function fixture(win, source, index = 0) {
    const d = editorDoc(win);
    d.body.innerHTML = source;
    await waitFor(() => [...d.images].every((i) => i.complete), "the pictures");
    clearUndo(win);
    if (d.images.length > index) await select(win, index);
    await sleep(100);
  }
  // opens the window of the selected picture and waits until it shows it
  async function open(win) {
    const before = new Set(pages());
    const answer = await run(win, "picture.window");
    if (!answer.ok) throw new Error("picture.window: " + answer.error);
    const view = await waitFor(() => pages().find((v) => !before.has(v)), "the picture window", 20000, 100).catch((e) => { throw new Error(e.message + " " + JSON.stringify({answer, before: before.size, now: pages().map(specOf), windows: [...Services.wm.getEnumerator(null)].map((w) => w.document.documentElement.getAttribute("windowtype")), views: views().map(specOf)})); });
    await until(view, (s) => s.width !== "" || s.notice !== "" || s.error !== "", "the picture in the window", 30000);
    await sleep(150);
    return view;
  }
  // Apply, and the message has changed
  async function applyNow(win, view) {
    const from = html(win);
    await act(view, ["click", "apply"]);
    await waitFor(() => html(win) !== from, "a change", 15000, 50).catch(async (e) => { throw new Error(e.message + " " + JSON.stringify(await look(view))); });
    await until(view, (s) => !s.busy && !s.apply, "the window to be done");
    await sleep(150);
    return html(win);
  }
  // one undo step: undo gives `from`, redo the present again
  async function oneStep(name, win, from) {
    const to = html(win);
    cmd(win, "cmd_undo");
    await sleep(150);
    const back = html(win);
    cmd(win, "cmd_redo");
    await sleep(150);
    t.ok(`${name}: one undo step, undo and redo exact`, back === from && html(win) === to,
      back === from ? { redo: short(html(win)).slice(0, 300) } : { back: short(back).slice(0, 300), from: short(from).slice(0, 300) });
  }

  closeAll();
  await closePages();
  const win = await freshWin();
  const FOUR = await draw(win, 80, 40);
  const ONE = `<p>alpha <img src="${FOUR}" alt="four" width="80" height="40"> end</p><p>next</p>`;

  await step("open", async () => {
    await fixture(win, ONE);
    const view = await open(win);
    const s = await look(view);
    t.ok("open: the window shows the picture's size and text, nothing to apply",
      pages().length === 1 && s.width === "80" && s.height === "40" && s.alt === "four" && !s.apply && s.crop, s);
    const again = await run(win, "picture.window");
    await sleep(1500);
    t.ok("a second request makes no second window", again.ok && pages().length === 1, pages().length);
    await act(view, ["set", "alt", "not applied"]);
    await run(win, "picture.window");
    await until(view, (x) => x.notice !== "", "the sentence");
    const kept = await look(view);
    t.ok("a second request with changes keeps them and says so", pages().length === 1 && kept.alt === "not applied" && kept.notice !== "", kept);
    t.ok("opening changes nothing in the message", html(win) === ONE && !editorOf(win).canUndo, short(html(win)));
  });

  await step("context menu and panel", async () => {
    await fixture(win, `<p>alpha <img src="${FOUR}" alt="from the menu" width="80" height="40"> end</p>`, 1);
    const d = editorDoc(win), menu = win.document.getElementById("msgComposeContext");
    win.focus();
    win.document.getElementById("messageEditor").focus();
    rightClick(d, d.querySelector("img"));
    await waitFor(() => menu.state === "open", "the context menu", 8000, 100);
    await sleep(200);
    const item = [...menu.querySelectorAll("menuitem")].find((e) => e.id.endsWith("_picture-window"));
    t.ok("context menu on a picture: the entry is there", !!item && !item.hidden && !item.parentNode.parentNode.hidden, item?.getAttribute("label"));
    item.doCommand();
    menu.hidePopup();
    let view = await waitFor(() => pages()[0], "the window from the menu", 20000, 100);
    const shown = await until(view, (s) => s.width !== "", "the picture");
    t.ok("context menu: the window shows that picture, the message is unchanged", shown.alt === "from the menu" && !editorOf(win).canUndo, shown.alt);
    await closePages();
    await select(win, 0);
    const panel = () => views().find((v) => specOf(v).includes("/ui/panel/panel.html") && !specOf(v).includes("?window="));
    win.document.querySelector("[id*='composeAction']").click();
    const popup = await waitFor(panel, "the panel", 15000, 100);
    await waitFor(() => inView(popup, "const e = d.getElementById('picture-edit'); return !!e && !e.disabled && e.textContent !== '';"), "the button", 15000, 200);
    await inView(popup, "content.setTimeout(() => d.getElementById('picture-edit').click(), 0);");
    view = await waitFor(() => pages()[0], "the window from the panel", 20000, 100);
    const got = await until(view, (s) => s.width !== "", "the picture");
    t.ok("panel: the button opens the window of the selected picture", got.alt === "from the menu", got.alt);
    if (panel()) await inView(panel(), "content.setTimeout(() => content.wrappedJSObject.close(), 0);");
  });

  await step("alt text only", async () => {
    await fixture(win, `<p style="text-align: right;">alpha <a href="https://example.test/x"><img src="${FOUR}" width="50%" style="margin: 1px 2px; border: 2px dotted rgb(1, 2, 3);" class="keep"></a> end</p>`);
    const from = html(win), view = await open(win);
    await act(view, ["set", "alt", 'new "text" </script>']);
    await applyNow(win, view);
    const img = pics(win)[0], got = attrsOf(img);
    t.ok("alt only: nothing else changes", got.alt === 'new "text" </script>'
      && html(win).replace(/ alt="[^"]*"/, "") === from, { got: short(html(win)), from: short(from) });
    await oneStep("alt only", win, from);
  });

  await step("crop, turn, resize", async () => {
    await fixture(win, ONE);
    const from = html(win), view = await open(win);
    await act(view, ["set", "crop-width", "40"], ["click", "turn-right"], ["set", "size-width", "30"]);
    await until(view, (s) => s.apply && !s.busy && s.width === "30", "the new state");
    await sleep(800);
    const shown = await look(view);
    await applyNow(win, view);
    const got = attrsOf(pics(win)[0]), pixels = await sample(win, 0, QUARTERS);
    t.ok("crop, turn, size: attributes", got.width === "30" && got.height === "30" && got.alt === "four"
      && /^data:image\/png;base64,/.test(got.src) && Object.keys(got).sort().join() === "alt,height,src,width", Object.assign({}, got, { src: got.src.slice(0, 30) }));
    t.ok("crop, turn: pixels (left blue, right red)", near(pixels.at, ["blue", "red", "blue", "red"]), pixels);
    t.note(`written ${pixels.size.join("x")}, ${Math.floor((got.src.length - got.src.indexOf(",") - 1) * 3 / 4)} B; the page showed: ${shown.resultSize} | ${shown.bytes}`);
    await oneStep("crop, turn, size", win, from);
    // the message is taken back, then applied again: the picture is whole
    cmd(win, "cmd_undo");
    await sleep(200);
    await act(view, ["set", "alt", "again"]);
    await act(view, ["click", "apply"]);
    await until(view, (s) => s.asks, "the question about the changed picture");
    await act(view, ["click", "q-force"]);
    await waitFor(() => attrsOf(pics(win)[0]).alt === "again", "the forced change", 15000, 50);
    await sleep(300);
    const whole = attrsOf(pics(win)[0]), again = await sample(win, 0, QUARTERS);
    t.ok("apply, undo in the message, apply again: the picture is whole", whole.width === "30" && whole.height === "30"
      && again.size.join() === pixels.size.join() && near(again.at, ["blue", "red", "blue", "red"]), { again, width: whole.width });
  });

  await step("mirror and JPEG", async () => {
    await fixture(win, ONE);
    const from = html(win), view = await open(win);
    await act(view, ["click", "mirror-h"], ["click", "mirror-v"], ["set", "format", "jpeg"]);
    await until(view, (s) => s.apply && !s.busy, "the new state");
    await sleep(800);
    await applyNow(win, view);
    const got = attrsOf(pics(win)[0]), pixels = await sample(win, 0, QUARTERS);
    t.ok("mirrored both ways, as JPEG: pixels and size", /^data:image\/jpeg;base64,/.test(got.src) && got.width === "80" && got.height === "40"
      && near(pixels.at, ["yellow", "blue", "green", "red"], 12), { pixels, width: got.width });
    await oneStep("mirror and JPEG", win, from);
  });

  await step("compress", async () => {
    const large = await draw(win, 400, 200);
    await fixture(win, `<p>alpha <img src="${large}" alt="large" width="100" height="50"> end</p>`);
    const view = await open(win);
    for (const [name, actions, type, size] of [
      ["192 pixels per inch", [["set", "preset", "192"]], "png", "200,100"],
      ["96 pixels per inch, as JPEG", [["set", "preset", "96"], ["set", "format", "jpeg"], ["set", "quality", "60"]], "jpeg", "100,50"],
    ]) {
      const from = html(win);
      await act(view, ...actions);
      await until(view, (s) => s.apply && !s.busy, "the new state");
      await sleep(800);
      const shown = await look(view);
      await applyNow(win, view);
      const got = attrsOf(pics(win)[0]), pixels = await sample(win, 0, QUARTERS);
      t.ok(`compress, ${name}: pixels of the picture, the shown size stays`, got.src.startsWith(`data:image/${type};base64,`)
        && pixels.size.join() === size && got.width === "100" && got.height === "50" && got.alt === "large"
        && Object.keys(got).sort().join() === "alt,height,src,width" && near(pixels.at, ["red", "green", "blue", "yellow"], 16),
      { pixels, width: got.width, height: got.height, src: got.src.slice(0, 30) });
      t.note(`written ${Math.floor((got.src.length - got.src.indexOf(",") - 1) * 3 / 4)} B; the page showed: ${shown.resultSize} | ${shown.bytes}`);
      await oneStep(`compress, ${name}`, win, from);
    }
  });

  await step("caption", async () => {
    await fixture(win, ONE);
    let from = html(win);
    const view = await open(win);
    await act(view, ["set", "caption", "Four colours <b>"]);
    await applyNow(win, view);
    const table = () => editorDoc(win).body.querySelector("table[data-cs-style='caption']");
    t.ok("caption added: the block stands before the paragraph, the text stays", !!table() && table().rows[1].textContent === "Four colours <b>"
      && table().getAttribute("width") === "80" && table().nextElementSibling.textContent.replace(/\s+/g, " ") === "alpha end"
      && attrsOf(pics(win)[0]).src === FOUR, short(html(win)));
    await oneStep("caption added", win, from);
    from = html(win);
    await act(view, ["set", "caption", "Other words"]);
    await applyNow(win, view);
    t.ok("caption changed", table().rows[1].textContent === "Other words" && editorDoc(win).body.querySelectorAll("table").length === 1, short(html(win)));
    await oneStep("caption changed", win, from);
    from = html(win);
    await act(view, ["set", "size-width", "40"]);
    await applyNow(win, view);
    t.ok("resize under a caption: the block follows, its text stays", table().getAttribute("width") === "40" && attrsOf(pics(win)[0]).width === "40"
      && table().rows[1].textContent === "Other words", short(html(win)));
    await oneStep("resize under a caption", win, from);
    from = html(win);
    await act(view, ["set", "caption", ""]);
    await applyNow(win, view);
    t.ok("caption removed: the picture stands in a paragraph again", !table() && pics(win)[0].parentNode.nodeName === "P"
      && !/Other words/.test(html(win)), short(html(win)));
    await oneStep("caption removed", win, from);
  });

  await step("the focused crop frame", async () => {
    await fixture(win, ONE);
    const view = await open(win);
    const at = await inView(view, "const e = d.getElementById('frame'); e.focus({focusVisible: true}); const s = content.getComputedStyle(e); "
      + "return [e.matches(':focus-visible'), parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset), parseFloat(s.outlineWidth)];");
    t.ok("the outline of the focused crop frame is drawn inside it, so the view clips none of it", at[0] === true && at[2] >= 2 && at[1] <= 0, at);
  });

  await step("size of the style", async () => {
    await fixture(win, `<p><img src="${FOUR}" width="80" height="40" style="width: 120px; height: 60px"></p>`);
    const from = html(win), view = await open(win);
    const s = await look(view);
    t.ok("a size of the style wins over the attributes: the window shows what the editor shows", s.width === "120" && s.height === "60"
      && html(win) === from, [s.width, s.height]);
  });

  await step("caption of a picture alone", async () => {
    await fixture(win, `<p>before</p><p><img src="${FOUR}" width="80" height="40"></p><p>after</p>`);
    const from = html(win), view = await open(win);
    await act(view, ["set", "caption", "Alone"]);
    await applyNow(win, view);
    const kinds = [...editorDoc(win).body.children].map((e) => e.nodeName).join();
    t.ok("caption of a picture alone: the block takes the paragraph's place", kinds === "P,TABLE,P", [kinds, short(html(win))]);
    const font = await csEval(win, "const cell = document.querySelector(\"table[data-cs-style='caption']\").rows[1].cells[0]; "
      + "return [cell.style.fontFamily, cell.style.fontSize, CS.out.lintTree(document.body).filter((f) => f.rule === 'cell-font').length];");
    t.ok("caption in a message without a font: the cell names none either", !font[0] && !font[1] && font[2] === 0, font);
    await oneStep("caption of a picture alone", win, from);
  });

  await step("caption of a picture with words behind a break", async () => {
    const IMG = `<img src="${FOUR}" width="80" height="40">`;
    // What parts the block and the words behind it: the lines of text that fit between.
    const gap = () => csEval(win, "const t = document.querySelector(\"table[data-cs-style='caption']\").getBoundingClientRect(); const r = document.createRange(); "
      + "const w = document.createTreeWalker(document.body, 4); while (w.nextNode()) if (w.currentNode.data.includes('behind')) { r.selectNodeContents(w.currentNode); break; } "
      + "const b = r.getClientRects()[0]; return (b.top - t.bottom) / b.height;");
    for (const [name, source, lines, breaks] of [
      ["right-aligned block", `<div align="right">${IMG}<br>words behind</div>`, 0, 0],
      ["centred block", `<div align="center">${IMG}<br>words behind</div>`, 0, 0],
      ["block of the editor's style", `<div style="text-align: right">${IMG}<br>words behind</div>`, 0, 0],
      ["right-aligned block, words before", `<div align="right">words before ${IMG}<br>words behind</div>`, 0, 0],
      ["right-aligned block, a picture with a link", `<div align="right"><a href="https://example.test/">${IMG}</a> <br>words behind</div>`, 0, 0],
      ["right-aligned paragraph", `<p style="margin: 0pt; text-align: right">${IMG}<br>words behind</p>`, 0, 0],
      ["right-aligned block, an empty line of the writer", `<div align="right">${IMG}<br><br>words behind</div>`, 1, 1],
      ["paragraph, words before: the break still parts them", `<p style="margin: 0pt">words before ${IMG}<br>words behind</p>`, 1, 1],
    ]) {
      await fixture(win, `<p>first</p>${source}<p>after</p>`);
      const from = html(win), view = await open(win);
      await act(view, ["set", "caption", "Words"]);
      await applyNow(win, view);
      const is = Math.round(await gap()), left = editorDoc(win).querySelectorAll("br").length;
      t.ok(`caption, ${name}: ${lines ? "one line" : "no line"} between the block and the words`, is === lines && left === breaks, [is, left, short(html(win))]);
      await oneStep(`caption, ${name}`, win, from);
      await closePages();
    }
  });

  // The placing "inline" says nothing of a side: the block of another program does.
  await step("caption in a right-aligned block", async () => {
    const side = () => csEval(win, "const t = document.querySelector(\"table[data-cs-style='caption']\").getBoundingClientRect(), p = document.querySelector('p').getBoundingClientRect(); "
      + "return Math.abs(t.right - p.right) < 2 ? 'right' : Math.abs(t.left - p.left) < 2 ? 'left' : 'between';");
    for (const [name, inside] of [["the picture alone", `<img src="${FOUR}" width="80" height="40">`], ["in a paragraph", `<p><img src="${FOUR}" width="80" height="40"></p>`]]) {
      await fixture(win, `<p>before</p><div align="right">${inside}</div><p>after</p>`);
      const from = html(win);
      let view = await open(win);
      t.note(`right-aligned block, ${name}: the window says ${(await look(view)).align}`);
      await act(view, ["set", "caption", "On the right"]);
      await applyNow(win, view);
      t.ok(`right-aligned block, ${name}: the caption stays on the right`, await side() === "right" && editorDoc(win).querySelectorAll("div[align]").length === 1, short(html(win)));
      await oneStep(`right-aligned block, ${name}`, win, from);
      await closePages();
      await select(win, 0);
      const captioned = html(win);
      view = await open(win);
      await act(view, ["set", "caption", "Other words"]);
      await applyNow(win, view);
      t.ok(`right-aligned block, ${name}: with other words too`, await side() === "right" && editorDoc(win).querySelectorAll("div[align]").length === 1, short(html(win)));
      await act(view, ["set", "align", "left"]);
      await applyNow(win, view);
      t.ok(`right-aligned block, ${name}: moved to the left it goes there`, await side() === "left", short(html(win)));
      await closePages();
    }
  });

  await step("link", async () => {
    await fixture(win, ONE);
    let from = html(win);
    const view = await open(win);
    await act(view, ["set", "link", "example.test/page"]);
    await applyNow(win, view);
    const a = () => pics(win)[0].closest("a");
    t.ok("link added", a()?.getAttribute("href") === "https://example.test/page" && a().childNodes.length === 1, short(html(win)));
    await oneStep("link added", win, from);
    from = html(win);
    await act(view, ["set", "link", ""]);
    await applyNow(win, view);
    t.ok("link removed", !a() && !editorDoc(win).body.querySelector("a"), short(html(win)));
    await oneStep("link removed", win, from);
    await fixture(win, `<p><a href="https://example.test/all">before <img src="${FOUR}" width="80" height="40"> after</a></p>`);
    from = html(win);
    const other = await (async () => { await closePages(); return open(win); })();
    await act(other, ["set", "link", "https://example.test/one"]);
    await applyNow(win, other);
    const links = [...editorDoc(win).body.querySelectorAll("a")].map((x) => [x.getAttribute("href"), x.textContent.trim(), x.querySelectorAll("img").length]);
    t.ok("link of one picture inside a longer link: the link is split", JSON.stringify(links) === JSON.stringify([
      ["https://example.test/all", "before", 0], ["https://example.test/one", "", 1], ["https://example.test/all", "after", 0]]), links);
    await oneStep("link split", win, from);
  });

  await step("placing", async () => {
    await fixture(win, ONE);
    const view = await open(win);
    for (const [align, wrap, check] of [
      ["left", true, (img) => img.style.float === "left" && img.getAttribute("align") === "left"],
      ["right", true, (img) => img.style.float === "right" && img.getAttribute("align") === "right"],
      ["center", false, (img) => !img.style.float && !img.hasAttribute("align") && img.parentNode.style.textAlign === "center"],
    ]) {
      const from = html(win);
      await act(view, ["set", "align", align]);
      const now = await look(view);
      if (align !== "center" && now.wrap !== wrap) await act(view, ["check", "wrap", wrap]);
      await applyNow(win, view);
      t.ok(`placing ${align}, ${wrap ? "wrapped" : "not wrapped"}`, check(pics(win)[0]), short(html(win)));
      await oneStep(`placing ${align}`, win, from);
    }
  });

  await step("loose picture in the body", async () => {
    await fixture(win, `<img src="${FOUR}" width="80" height="40"><br><p>next</p>`);
    const from = html(win), view = await open(win);
    await act(view, ["set", "align", "center"]);
    await applyNow(win, view);
    const p = pics(win)[0].parentNode;
    t.ok("a picture directly in the body gets a paragraph to be centred in", p.nodeName === "P" && p.style.textAlign === "center", short(html(win)));
    await oneStep("loose picture", win, from);
  });

  await step("effects", async () => {
    await fixture(win, ONE);
    const from = html(win), view = await open(win);
    await act(view, ["set", "borderWidth", "3"], ["set", "borderStyle", "dashed"], ["set", "borderColor", "#112233"]);
    await applyNow(win, view);
    const got = attrsOf(pics(win)[0]);
    t.ok("a border alone is a style, the picture stays", got.src === FOUR && /border: 3pt dashed (#112233|rgb\(17, 34, 51\))/.test(got.style), got.style);
    await oneStep("border", win, from);
  });

  // ---- a linked remote picture ----
  await step("remote picture", async () => {
    const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(Ci.nsIServerSocket);
    server.init(-1, true, -1);
    let hits = 0;
    server.asyncListen({ onSocketAccepted: (s, transport) => { hits++; transport.close(0); }, onStopListening() {} });
    const url = `http://127.0.0.1:${server.port}/remote.png`;
    await fixture(win, `<p><a href="https://example.test/y"><img src="${url}" width="30" height="20" moz-do-not-send="true"></a></p>`);
    await sleep(1000);
    const before = hits, from = html(win), view = await open(win);
    await sleep(1500);
    const s = await look(view);
    await act(view, ["set", "alt", "remote"]);
    await applyNow(win, view);
    const got = attrsOf(pics(win)[0]);
    t.ok("remote linked picture: nothing requested by the window", hits === before, { byTheEditor: before, after: hits });
    t.ok("remote linked picture: no crop, address shown, only the alt text changes", !s.crop && s.address.includes("/remote.png")
      && got.src === url && got["moz-do-not-send"] === "true" && html(win).replace(' alt="remote"', "") === from, { s, html: html(win) });
    await oneStep("remote alt", win, from);
    server.close();
  });

  await step("gone", async () => {
    await fixture(win, ONE);
    const view = await open(win);
    await act(view, ["set", "alt", "late"]);
    editorDoc(win).body.innerHTML = "<p>the picture was deleted</p>";
    const from = html(win);
    await act(view, ["click", "apply"]);
    await until(view, (s) => s.asks || s.error !== "" || s.notice !== "", "the answer");
    const s = await look(view);
    t.ok("the picture removed while the window is open: said, nothing changes", html(win) === from && (s.asks || s.notice !== ""), s);
  });

  await step("changed", async () => {
    await fixture(win, ONE);
    const view = await open(win);
    await act(view, ["set", "alt", "mine"]);
    pics(win)[0].setAttribute("alt", "theirs");
    await act(view, ["click", "apply"]);
    await until(view, (s) => s.asks, "the question");
    const over = await inView(view, "return ['apply', 'ok', 'cancel'].filter((id) => { const r = d.getElementById(id).getBoundingClientRect(); "
      + "const e = d.elementFromPoint(r.left + 5, r.top + 5); return !e || !e.closest('#question'); });");
    t.ok("a question lies over the buttons at the foot too", over.length === 0, over);
    t.ok("changed in the message: asked, not overwritten", attrsOf(pics(win)[0]).alt === "theirs", short(html(win)));
    await act(view, ["click", "q-reread"]);
    await until(view, (s) => s.alt === "theirs" && !s.asks, "the picture read again");
    t.ok("changed: read again shows what the message has", true);
  });

  await step("plain checks", async () => {
    await fixture(win, ONE);
    const from = html(win);
    const answers = await csEval(win, "const img = document.body.querySelector('img'); const r = document.createRange(); r.selectNode(img); "
      + "const first = await CS.pictureWindow.read({cs: 'picture-read'}); const base = {cs: 'picture-apply', token: first.token, attrs: {}, style: {}, "
      + "paragraph: 'keep', link: null, caption: null}; return [{attrs: {onerror: 'x'}}, {attrs: {src: 'https://example.test/a.png'}}, "
      + "{attrs: {src: 'data:image/svg+xml,x'}}, {attrs: {src: null}}, {style: {position: 'fixed'}}, {style: {width: '1px; position: fixed'}}, "
      + "{paragraph: 'middle'}, {link: 'javascript:alert(1)'}, {caption: {text: 'x'}}, {attrs: {alt: 'a'.repeat(2001)}}, "
      + "{attrs: {width: 'expression(alert(1))'}}, {style: {width: 'calc(100% + 5000px)'}}, {style: {'margin-left': '-9999px'}}, "
      + "{link: 'https://user:pass@example.test/'}, {extra: 1}, {token: 'no such'}].map((part) => "
      + "CS.pictureWindow.apply({...base, ...part}).error);");
    t.ok("what is not of the form is refused", answers.join() === `${"bad-argument,".repeat(15)}gone` && html(win) === from, answers);
    editorDoc(win).defaultView.getSelection().collapse(editorDoc(win).body.lastChild, 0);
    const none = await run(win, "picture.window");
    t.ok("without a picture at the selection: refused, no window", !none.ok && none.error === "no-picture" && !pages().length, none);
  });

  await step("two compose windows, and one closed", async () => {
    await fixture(win, ONE);
    const first = await open(win);
    const second = await openCompose();
    await commandsReady(second);
    await fixture(second, `<p><img src="${FOUR}" width="20" height="10" alt="second"></p>`);
    const other = await open(second);
    const a = await look(first), b = await look(other);
    t.ok("two compose windows: a window each, each with its picture", pages().length === 2 && a.alt === "four" && b.alt === "second", [pages().length, a.alt, b.alt]);
    // a page of the add-on is answered by its own compose window only
    const tabOf = (view) => inView(view, "return Number(new content.URL(content.location.href).searchParams.get('tab'));");
    const tabs = [await tabOf(first), await tabOf(other)];
    const ask = (view, tab, cs) => inView(view, "const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(arg.tab, "
      + "Components.utils.cloneInto({cs: arg.cs}, page)); return answer.ok ? 'ok' : answer.error;", { tab, cs });
    const got = [await ask(first, tabs[0], "picture-read"), await ask(first, tabs[1], "picture-read"),
      await ask(first, tabs[1], "picture-apply"), await ask(first, tabs[0], "tableWin.read")];
    t.ok("its own compose tab answers the window; another compose tab, and another page, get gone", got.join() === "ok,gone,gone,gone", got);
    await act(other, ["set", "alt", "changed second"]);
    await applyNow(second, other);
    t.ok("two compose windows: applies to its own message", attrsOf(pics(second)[0]).alt === "changed second" && attrsOf(pics(win)[0]).alt === "four");
    closeNoSave(second);
    await waitFor(() => pages().length === 1, "the window of the closed message to close", 10000, 100).catch(() => null);
    t.ok("compose window closed: its picture window closes, the other stays", pages().length === 1 && (await look(pages()[0])).alt === "four", pages().length);
  });

  // ---- what the reader's picture allows ----
  await step("quoted", async () => {
    const reply = await freshWin({ reply: true });
    await sleep(1000);
    await select(reply, 0);
    const from = html(reply), view = await open(reply);
    const s = await look(view);
    t.ok("a picture in a quote: shown, nothing can be applied", !s.apply && !s.crop && s.notice !== "" && html(reply) === from, s);
    const answer = await csEval(reply, "const read = await CS.pictureWindow.read({cs: 'picture-read'}); return [read.quoted, read.canApply, "
      + "CS.pictureWindow.apply({cs: 'picture-apply', token: read.token, attrs: {alt: 'x'}, style: {}, paragraph: 'keep', link: null, caption: null}).error];");
    t.ok("a picture in a quote: apply answers fence", JSON.stringify(answer) === JSON.stringify([true, false, "fence"]) && html(reply) === from, answer);
  });

  await step("focus ring of a handle, and the link field", async () => {
    const win = await freshWin();
    await fixture(win, ONE);
    await select(win);
    const view = await open(win);
    const ring = await inView(view, "const h = d.querySelector('.handle'); h.focus({focusVisible: true}); const s = content.getComputedStyle(h); "
      + "return [s.outlineStyle, s.outlineColor, s.borderTopColor];");
    t.ok("a crop handle with the keyboard: a black and a white ring", ring.join(" ") === "solid rgb(0, 0, 0) rgb(255, 255, 255)", ring);
    // first the field is put behind the bar of buttons: in the window, yet not seen
    const link = await inView(view, "const f = d.getElementById('link'), bar = d.getElementById('bar'); content.scrollTo(0, 0); "
      + "content.scrollBy(0, f.getBoundingClientRect().bottom - content.innerHeight); await new Promise((r) => content.setTimeout(r, 100)); "
      + "const under = f.getBoundingClientRect().bottom > bar.getBoundingClientRect().top; f.focus(); await new Promise((r) => content.setTimeout(r, 150)); "
      + "return [under, Math.round(f.getBoundingClientRect().bottom), Math.round(bar.getBoundingClientRect().top)];");
    t.ok("the link field, behind the bar of buttons, comes into view when it takes the keyboard", link[0] && link[1] <= link[2], link);
    await closePages();
  });

  // ---- the stored message ----
  const eml = [];
  await step("stored message", async () => {
    const sent = await freshWin();
    await fixture(sent, ONE);
    const view = await open(sent);
    await act(view, ["click", "turn-right"], ["set", "caption", "Turned"], ["set", "link", "https://example.test/t"], ["set", "alt", "turned picture"]);
    await until(view, (s) => s.apply && !s.busy, "the new state");
    await sleep(800);
    await applyNow(sent, view);
    await closePages();
    if (ENV.outDir) {
      const path = await sendLaterTo(sent, "picturewin");
      eml.push(path);
      const raw = await IOUtils.readUTF8(path);
      const cid = /<img[^>]*src=(3D)?"cid:/.test(raw.replace(/=\r?\n/g, ""));
      t.ok("stored message: the new picture is an attached part with cid:", cid && /Content-ID: </i.test(raw) && /Content-Type: image\/png/i.test(raw),
        raw.split("\n").filter((l) => /^Content-/i.test(l)));
    }
  });

  closeAll();
  return { ...t.result(), eml };
}
