/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window "Check for Outlook" in the running mail program: a clean message, every kind of
// finding with Show and Fix, Fix all, quoted and signature text, a message that changed, two
// compose windows, closing, a draft and the stored message.
// The window is an extension page and is reached through its message manager.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const eml = [];
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  // arg: the names of the parts to run, for looking into one of them
  const step = async (name, fn) => {
    if (arg && !arg.includes(name)) return;
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
    await closeEverything();
  };

  // ---- extension pages ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  const checkViews = () => views().filter((v) => specOf(v).includes("/ui/check/check.html"));
  async function inView(view, code, data = null) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const arg = " + JSON.stringify(data) + "; const d = content.document; "
      + "const rest = () => new Promise((r) => content.setTimeout(r, 150)); "
      + "const v = await (async () => { " + code + " })(); out = {ok: true, v: v === undefined ? null : v}; } "
      + "catch (e) { out = {ok: false, e: String(e) + ' ' + e.stack}; } sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the window", 40000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in the window: " + out.e);
    return out.v;
  }
  const chromeOf = (view) => view.xulBrowser.ownerDocument.defaultView.top;
  // Nothing is out: no button is off and no work is said.
  const idle = (view) => waitFor(() => inView(view, "await rest(); return !!d.getElementById('list') "
    + "&& (d.getElementById('list').children.length > 0 || d.getElementById('notice').textContent !== '') "
    + "&& d.getElementById('working').textContent === '' && !d.querySelector('button[aria-disabled]') "
    + "|| (!d.getElementById('ask').hidden && d.getElementById('working').textContent === '');"), "the window to be idle", 60000, 50);
  const page = (view) => inView(view, "return {notice: d.getElementById('notice').textContent, "
    + "summary: d.getElementById('summary').textContent, none: (d.getElementById('none') || {}).textContent || '', "
    + "fenced: d.getElementById('fenced').hidden ? '' : d.getElementById('fenced').textContent, "
    + "rows: d.querySelectorAll('#list li').length, ask: !d.getElementById('ask').hidden, unseen: d.getElementById('ask-unseen').textContent, "
    + "apply: !d.getElementById('ask-apply').hidden, plain: d.getElementById('fix-plain').hidden ? '' : d.getElementById('fix-plain').textContent, "
    + "headings: [...d.querySelectorAll('#list h2')].map((h) => h.textContent), lang: d.documentElement.lang};");
  // The buttons of a finding, by the place of its item in the report.
  const buttons = (view, index) => inView(view, "const p = d.getElementById('finding-' + arg); return p ? "
    + "[...p.parentElement.querySelectorAll('button')].map((b) => b.getAttribute('data-do')) : null;", index);
  const press = async (view, selector) => {
    await inView(view, "const b = d.querySelector(arg); if (!b) throw new Error('no control ' + arg); b.click();", selector);
    await idle(view);
  };
  const onFinding = (view, index, what) => press(view, `#finding-${index} ~ [role=toolbar] button[data-do=${what}]`);

  async function openWindow(win) {
    const before = new Set(checkViews());
    await runOpening(win, "check.window");
    const view = await waitFor(() => checkViews().find((v) => !before.has(v)), "the check window", 20000, 50);
    await idle(view);
    return view;
  }
  async function closeEverything() {
    for (const view of checkViews()) chromeOf(view).close();
    await waitFor(() => checkViews().length === 0, "the check windows to close", 8000, 50).catch(() => null);
    closeAll();
    await sleep(300);
  }

  // ---- the message ----
  const body = (win) => editorDoc(win).body;
  const clean = (html) => html.replace(/ _moz[-\w]*="[^"]*"/g, "");
  const html = (win) => clean(body(win).innerHTML);
  function write(win, content) {
    body(win).innerHTML = content;
    editorDoc(win).defaultView.getSelection().collapse(body(win), 0);
    clearUndo(win);
  }
  // The report as the compose side builds it now; it gives no new token.
  const report = (win) => csEval(win, "return CS.checkReport.build(document.body).items");
  const selection = (win) => csEval(win, "const r = getSelection(); if (!r.rangeCount) return null; const g = r.getRangeAt(0); "
    + "return {a: CS.island.pathOf(g.startContainer, document.body), ao: g.startOffset, b: CS.island.pathOf(g.endContainer, document.body), bo: g.endOffset, collapsed: g.collapsed}");
  const selects = (sel, path) => {
    if (!sel) return false;
    if (!path.length) return sel.collapsed && sel.a.length === 0 && sel.ao === 0;
    const parent = path.slice(0, -1).join("."), at = path.at(-1);
    return sel.a.join(".") === parent && sel.b.join(".") === parent && sel.ao === at && sel.bo === at + 1;
  };

  const PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==";
  const table = (cells, extra = "") => `<table width="300" cellspacing="0" cellpadding="0" style="border-collapse: collapse; width: 300px${extra}"><tbody><tr>${cells}</tr></tbody></table>`;
  const cell = (style, attrs = "") => table(`<td width="300" ${attrs} style="width: 300px; ${style}">a</td>`);
  // One invented message for every kind; fixable says whether the kind has a fix.
  const KINDS = [
    ["font-stack", true, '<p style="font-family: Segoe UI">one</p>'],
    ["color-hex", true, '<p style="color: rgb(1, 2, 3)">one</p>'],
    ["address-local", false, '<p><a href="file:///tmp/invented.pdf">one</a></p>'],
    ["address-mail", false, '<p>one <img width="10" height="10" src="mailbox:///tmp/invented?number=1"></p>'],
    ["pt-sizes", true, '<p><span style="font-size: 14px">one</span></p>'],
    ["pt-spacing", true, '<p style="margin-top: 8px; margin-bottom: 0pt">one</p>'],
    ["margin-negative", false, '<p style="margin-top: -4pt; margin-bottom: 0pt">one</p>'],
    ["pt-borders", true, cell("border-top: 2px solid #000000")],
    ["border-max", false, cell("border-top: 30pt solid #000000")],
    ["box-on-cell", false, '<p style="padding: 4pt">one</p>'],
    ["boxes-as-tables", false, '<div style="border: 1pt solid #000000">one</div>'],
    ["word-ignored", false, '<p style="box-shadow: 1pt 1pt #000000">one</p>'],
    ["px-sizes", true, '<table width="300" cellspacing="0" cellpadding="0" style="border-collapse: collapse; width: 225pt"><tbody><tr><td width="300" style="width: 300px">a</td></tr></tbody></table>'],
    ["margin-blocks", false, '<p><span style="margin-left: 5pt">one</span></p>'],
    ["margin-both", false, '<p style="margin-top: 5pt">one</p>'],
    ["inline-only", false, "<style>.invented { color: #000000 }</style><p>one</p>"],
    ["ui-markup", false, "<form><p>one</p></form>"],
    ["class-format", false, '<style>.invented { color: #000000 }</style><p class="invented">one</p>'],
    ["line-height-exact", true, '<p style="line-height: 18pt">one</p>'],
    ["table-attrs", true, '<table width="300" style="width: 300px"><tbody><tr><td width="300" style="width: 300px">a</td></tr></tbody></table>'],
    ["cell-width", true, table('<td style="width: 150px">a</td><td width="150" style="width: 150px">b</td>')],
    ["cell-font", false, table('<td width="300" style="width: 300px">a</td>', "; font-family: Arial, sans-serif; font-size: 11pt")],
    ["cell-bgcolor", true, cell("background-color: #ff0000")],
    ["img-size", true, `<p><img src="${PX}">one</p>`],
    ["img-wrap", true, `<p><img src="${PX}" width="20" height="20" style="float: left">one</p>`],
    ["list-start", true, '<ol start="3" type="1" style="list-style-type: decimal"><li>one</li><li>two</li></ol>'],
    ["list-type", true, "<ul><li>one</li></ul>"],
    ["line-height-word", true, '<p style="line-height: 1.5">one</p>'],
    ["line-height-word", true, '<p style="font: 11pt/1.5 Arial, Helvetica, sans-serif">one</p>'],
    ["table-side", true, table('<td width="300" style="width: 300px">a</td>', "; margin-top: 0pt; margin-bottom: 0pt; margin-left: auto; margin-right: 0pt")],
    ["table-held", true, `<div align="right">${table('<td width="300" style="width: 300px">a</td>', "; margin-top: 0pt; margin-bottom: 0pt; margin-left: 0pt; margin-right: auto")}</div>`],
    ["table-held", true, `<table cellspacing="0" cellpadding="0" width="400" style="border-collapse: collapse; width: 400px"><tbody><tr><th width="400" style="width: 400px">${table('<td width="300" style="width: 300px">a</td>', "; margin-top: 0pt; margin-bottom: 0pt; margin-left: 0pt; margin-right: auto")}</th></tr></tbody></table>`],
    ["row-empty", true, table('<td width="300" style="width: 300px">a</td></tr><tr><td width="300" style="width: 300px"><br></td>')],
    ["cell-own-font", true, cell("font-family: sans-serif; font-size: 12.75pt")],
    ["picture-border", true, `<p><img src="${PX}" width="20" height="20" style="border: 1pt solid #000000"></p>`],
    ["picture-border", true, `<p><img src="${PX}" width="20" height="20" border="3"></p>`],
    ["picture-border", false, `<p><img src="${PX}" width="20" height="20" style="border-top: 1pt solid #000000"></p>`],
    ["list-marker", false, `<ul style="list-style-type: '– '"><li>one</li></ul>`],
    ["list-marker", false, '<ul style="list-style: lower-greek"><li>one</li></ul>'],
    ["line-height-percent", true, '<p style="line-height: 115%">one <span style="font-size: 20pt">two</span></p>'],
    ["quote-style", true, '<blockquote type="cite"><style>@scope { p { color: #ff0000 } }</style><p>one</p></blockquote>'],
    ["picture-data", false, `<p><img src="${PX}" width="20" height="20"></p>`],
    ["picture-wide", true, `<p><img src="${PX}" width="900" height="90"></p>`],
    ["font-unsafe", false, `<p style="font-family: 'Invented Sans', serif">one</p>`],
    ["table-width", true, '<table cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr><td>a</td></tr></tbody></table>'],
    ["html-size", false, `<p>${"x".repeat(1000)}</p>`.repeat(95)],
    ["gmail-clip", false, `<p>${"x".repeat(1000)}</p>`.repeat(110)],
  ];

  await step("clean", async () => {
    const win = await freshWin();
    write(win, "<p>An invented message without a finding.</p>");
    const view = await openWindow(win);
    const seen = await page(view);
    t.ok("clean message: says that nothing is found", seen.none !== "" && seen.rows === 0 && seen.plain === "", seen);
    t.note("clean: " + JSON.stringify(seen.none));
  });

  await step("kinds", async () => {
    const win = await freshWin();
    write(win, "<p>a</p>");
    const view = await openWindow(win);
    t.ok("kinds: every kind of the engine has a message here", (await csEval(win, "return CS.checkReport.ids()"))
      .every((id) => KINDS.some(([k]) => k === id)), KINDS.length);
    for (const [id, fixable, content] of KINDS) {
      write(win, "<p>Before.</p>" + content + "<p>After.</p>");
      await press(view, "#again");
      const items = await report(win), index = items.findIndex((i) => i.id === id);
      if (!t.ok(`${id}: found`, index >= 0, items.map((i) => i.id))) continue;
      const shown = await buttons(view, index);
      t.ok(`${id}: listed, ${fixable ? "with" : "without"} Fix`, !!shown && shown.includes("show") && shown.includes("fix") === fixable, shown);
      const before = html(win);
      await onFinding(view, index, "show");
      const sel = await selection(win);
      t.ok(`${id}: Show selects exactly it`, selects(sel, items[index].path) && html(win) === before, { sel, path: items[index].path });
      if (!fixable) continue;
      // what the engine's own fix makes of a copy; a measured fix is checked by its effect
      const expected = items[index].fix.needs ? null : await csEval(win,
        "const copy = document.body.cloneNode(true); const opts = {sizeOf: () => 12.75}; const done = CS.checkReport.applyFix(copy, CS.checkReport.build(document.body, opts).items[arg].fix, null, opts); return done.ok ? copy.innerHTML : done", index);
      await onFinding(view, index, "fix");
      // the fix of a quote asks first
      if (id === "quote-style") {
        t.ok(`${id}: asks before it changes the quote`, (await page(view)).ask && html(win) === before, html(win));
        await press(view, "#ask-apply");
      }
      const after = html(win), seen = await page(view), next = await report(win);
      const undo = countUndo(win);
      const same = next.filter((i) => i.id === id).length;
      t.ok(`${id}: fixed, the finding is gone`, after !== before && same === 0, { notice: seen.notice, after: after.slice(0, 200), left: next.map((i) => i.id) });
      if (expected !== null) t.ok(`${id}: exactly the change of the fix`, clean(expected) === after, { expected: clean(expected).slice(0, 300), after: after.slice(0, 300) });
      t.ok(`${id}: one undo step, undo exact, redo exact`, undo.n === 1 && clean(undo.first[0] ?? "") === before && html(win) === after,
        { n: undo.n, undone: clean(undo.first[0] ?? "").slice(0, 200), before: before.slice(0, 200) });
    }
  });

  const PLAIN = ["font-stack", "color-hex", "pt-sizes", "pt-spacing", "line-height-exact", "img-wrap", "list-start", "list-type"];
  const several = () => "<p>Start.</p>" + KINDS.filter(([id]) => PLAIN.includes(id)).map((k) => k[2]).join("") + "<p>End.</p>";

  await step("fixall", async () => {
    const win = await freshWin();
    write(win, several());
    const view = await openWindow(win);
    const before = html(win), had = (await report(win)).filter((i) => i.fix && !i.fix.needs).length;
    t.ok("fix all: offered", (await page(view)).plain !== "" && had >= PLAIN.length, { had });
    await press(view, "#fix-plain");
    const after = html(win), left = (await report(win)).filter((i) => i.fix && !i.fix.needs), seen = await page(view);
    t.ok("fix all: no fix without measuring is left", left.length === 0, { left: left.map((i) => i.id), notice: seen.notice });
    const undo = countUndo(win);
    t.ok("fix all: one undo step, undo exact, redo exact", undo.n === 1 && clean(undo.first[0] ?? "") === before && html(win) === after, { n: undo.n });
    t.note(`fix all: ${had} findings with a fix, notice ${JSON.stringify(seen.notice)}`);
    // the fixes that measure, of one kind at a time
    write(win, "<p>a</p>" + KINDS.find((k) => k[0] === "cell-bgcolor")[2] + "<p>b</p>" + KINDS.find((k) => k[0] === "cell-bgcolor")[2]);
    await press(view, "#again");
    const tables = html(win), items = await report(win), index = items.findIndex((i) => i.id === "cell-bgcolor");
    await onFinding(view, index, "kind");
    const done = html(win), rest = (await report(win)).filter((i) => i.id === "cell-bgcolor");
    const two = countUndo(win);
    t.ok("fix all of a kind that measures: both, one undo step, undo exact", rest.length === 0 && two.n === 1 && clean(two.first[0] ?? "") === tables && html(win) === done,
      { rest: rest.length, n: two.n, notice: (await page(view)).notice });
  });

  // The border of a picture is drawn into it: what the pixels are, and that the picture is where it was.
  await step("picture border", async () => {
    const make = (win, type) => csEval(win, "const c = document.createElement('canvas'); c.width = 80; c.height = 40; const x = c.getContext('2d'); "
      + "x.fillStyle = '#00ff00'; x.fillRect(0, 0, 80, 40); x.fillStyle = '#0000ff'; x.fillRect(0, 0, 8, 40); return c.toDataURL(arg);", type);
    // the colours at the middle of the left border, just inside it, and at the middle of the picture
    const pixels = (win) => csEval(win, "const img = document.querySelector('img'); await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; "
      + "const x = c.getContext('2d'); x.drawImage(img, 0, 0); const k = img.naturalWidth / img.width; "
      + "const at = (px, py) => [...x.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data]; "
      + "return {natural: [img.naturalWidth, img.naturalHeight], line: at(2, 14), edge: at(5.5, 14), middle: at(24, 14), corner: at(47, 27), type: img.src.slice(0, 15)}");
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 40);
    const RED = [192, 0, 0, 255];
    for (const [type, attrs, colour, kind] of [["image/png", 'style="border: 3pt solid #c00000"', RED, "image/png"], ["image/jpeg", 'border="4" style="border-color: #c00000"', RED, "image/jpeg"],
      ["image/png", 'style="border: 3pt solid rgba(192, 0, 0, 0.5)"', [223, 128, 128, 255], "half-transparent"]]) {
      const win = await freshWin(), d = editorDoc(win);
      write(win, `<p>Before <img src="${await make(win, type)}" width="40" height="20" ${attrs} alt="invented"> after.</p>`);
      const view = await openWindow(win);
      await press(view, "#again");
      const before = html(win), items = await report(win), index = items.findIndex((i) => i.id === "picture-border");
      await onFinding(view, index, "fix");
      const img = d.querySelector("img"), after = html(win), left = (await report(win)).map((i) => i.id), seen = await pixels(win);
      t.ok(`border of a ${kind}: the picture is larger by the border and has none in its style`, img.getAttribute("width") === "48" && img.getAttribute("height") === "28"
        && !img.hasAttribute("border") && !/border/.test(img.getAttribute("style") ?? "") && img.alt === "invented" && !left.includes("picture-border"), [after.replace(/base64,[^"]*/, ""), left, (await page(view)).notice]);
      t.ok(`border of a ${kind}: drawn round all of the picture, with its own pixels`, seen.natural.join() === "96,56" && near(seen.line, colour) && near(seen.corner, colour)
        && near(seen.edge, [0, 0, 255, 255]) && near(seen.middle, [0, 255, 0, 255]) && seen.type.startsWith("data:" + type), seen);
      const undo = countUndo(win);
      t.ok(`border of a ${kind}: one undo step, undo exact, redo exact`, undo.n === 1 && clean(undo.first[0] ?? "") === before && html(win) === after, undo.n);
      eml.push(await sendLaterTo(win, "checkwin-border-" + kind.split("/").at(-1)));
      await closeEverything();
    }
  });

  // The style sheet of a quoted message, as the mail program quotes one of Outlook.
  await step("quote style", async () => {
    const win = await freshWin();
    const quote = "<div class=\"moz-cite-prefix\">On a day, somebody wrote:<br></div><blockquote type=\"cite\"><meta http-equiv=\"content-type\" content=\"text/html; charset=UTF-8\">"
      + "<style>@scope { p.MsoNormal{margin:0cm;font-size:11.0pt;font-family:\"Calibri\",sans-serif} p.x{color:#1f4e79} td.q{background:#ddebf7} }</style>"
      + "<p class=\"MsoNormal\">Dear all,</p><p class=\"x\">A blue <b>line</b></p><table border=\"1\"><tbody><tr><td class=\"q\">Q1</td></tr></tbody></table></blockquote>";
    write(win, `<p style="font-size: 14px">mine</p>${quote}<p>end</p>`);
    const view = await openWindow(win), before = html(win), held = body(win).querySelector("blockquote").textContent;
    const looks = () => asWritten(editorDoc(win), () => csEval(win, "return [...document.querySelectorAll('blockquote p, blockquote td, blockquote b')].map((e) => { const s = getComputedStyle(e); "
      + "return [s.fontFamily, s.fontSize, s.color, s.backgroundColor, s.margin, s.fontWeight].join(); }).join(' | ')"));
    const shown = await looks();
    let index = (await report(win)).findIndex((i) => i.id === "quote-style");
    t.ok("quote style: no Fix all of this kind", (await buttons(view, index)).join() === "show,fix", await buttons(view, index));
    await press(view, "#fix-plain");
    t.ok("quote style: Fix all leaves the quote as it is", html(win).includes(clean(quote)) && html(win) !== before, html(win));
    index = (await report(win)).findIndex((i) => i.id === "quote-style");
    const mine = html(win);
    clearUndo(win);
    await onFinding(view, index, "fix");
    t.ok("quote style: Fix asks first", (await page(view)).ask && html(win) === mine);
    await press(view, "#ask-cancel");
    t.ok("quote style: Cancel changes nothing", !(await page(view)).ask && html(win) === mine);
    await onFinding(view, index, "fix");
    await press(view, "#ask-apply");
    const after = html(win), styles = [...body(win).querySelectorAll("blockquote [style]")].map((e) => e.getAttribute("style"));
    t.ok("quote style: written into the quoted elements, the sheet stays", styles.some((s) => /Calibri/.test(s) && /11\.0pt/.test(s) && /margin: 0/.test(s)) && styles.some((s) => /#1f4e79/.test(s))
      && styles.some((s) => /background-color: #ddebf7/.test(s)) && after.includes("@scope { p.MsoNormal{margin:0cm"), styles);
    t.ok("quote style: the words are the same, and the mail program shows them the same", body(win).querySelector("blockquote").textContent === held && await looks() === shown, [shown, await looks()]);
    const undo = countUndo(win);
    t.ok("quote style: one undo step, undo exact, redo exact", undo.n === 1 && clean(undo.first[0] ?? "") === mine && html(win) === after, undo.n);
    t.ok("quote style: nothing more is named", (await report(win)).length === 0, (await report(win)).map((i) => i.id));
    eml.push(await sendLaterTo(win, "checkwin-quote-style"));
  });

  // Two quoted messages apart from each other, one of them in a block, with rules the mail program does not
  // apply: one finding, one question, one undo step.
  await step("two quotes", async () => {
    const win = await freshWin();
    const sheet = (css) => `<style>@scope { ${css} }</style>`;
    const strict = "*{padding:0} blockquote{border-left:3pt solid #ff0000} blockquote p{color:#ff0000} & p{color:#ff0000} body p{color:#ff0000} ";
    write(win, `<p>mine</p><div><blockquote type="cite">${sheet(strict + "p.a{color:#1f4e79} :scope > p{margin:0} :scope{color:#333333}")}<p class="a">one</p>`
      + '<ul type="disc"><li style="mso-list: l0 level1 lfo1">item</li></ul></blockquote></div><p>between</p>'
      + `<div class="moz-forward-container">${sheet("<!-- p{margin:30pt} p{font-size:9.0pt;color:windowtext} -->")}<p>two</p></div><p>end</p>`);
    const looks = () => csEval(win, "return [...document.querySelectorAll('blockquote, blockquote *, .moz-forward-container, .moz-forward-container *')].filter((e) => !/STYLE|META/.test(e.nodeName))"
      + ".map((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return [e.nodeName, s.color, s.fontSize, s.margin, s.padding, s.borderLeft, s.listStyleType, r.left, r.top, r.width, r.height].join(); })");
    const view = await openWindow(win), before = html(win), shown = await looks(), items = (await report(win)).filter((i) => i.id === "quote-style");
    t.ok("two quotes: one finding", items.length === 1 && !!items[0].fix, items);
    await onFinding(view, (await report(win)).findIndex((i) => i.id === "quote-style"), "fix");
    await press(view, "#ask-apply");
    const styles = [...body(win).querySelectorAll("blockquote, blockquote p, li, .moz-forward-container p")].map((e) => e.getAttribute("style"));
    t.ok("two quotes: both are written, the element that holds a sheet only by :scope", JSON.stringify(styles)
      === JSON.stringify(["color: #333333", "padding: 0; color: #1f4e79; margin: 0", "padding: 0", "font-size: 9.0pt; color: windowtext"]), styles);
    t.ok("two quotes: the mail program shows both the same", JSON.stringify(await looks()) === JSON.stringify(shown), [shown, await looks()]);
    const after = html(win), undo = countUndo(win);
    t.ok("two quotes: one undo step, undo exact, redo exact", undo.n === 1 && clean(undo.first[0] ?? "") === before && html(win) === after, undo.n);
    t.ok("two quotes: nothing more is named", !(await report(win)).some((i) => i.id === "quote-style"));
  });

  await step("quote", async () => {
    const win = await freshWin();
    const quote = '<blockquote type="cite"><p style="font-size: 14px">quoted</p></blockquote>';
    const signature = '<div class="moz-signature"><p style="font-size: 14px">signature</p></div>';
    write(win, '<p style="font-size: 14px">mine</p>' + quote + signature);
    const view = await openWindow(win);
    let items = await report(win), seen = await page(view);
    t.ok("quote: counted, not listed; the signature is listed without Fix", items.length === 2 && seen.rows === 2 && seen.fenced !== ""
      && (await buttons(view, 1)).join() === "show", { seen, items: items.length, b: await buttons(view, 1) });
    const fenced = () => [body(win).querySelector("blockquote").outerHTML, body(win).querySelector(".moz-signature").outerHTML].join("");
    const was = fenced(), before = html(win);
    await press(view, "#fix-plain");
    const undo = countUndo(win);
    t.ok("quote: Fix all changes the writer's text only", fenced() === was && /font-size: 10.5pt/.test(body(win).firstElementChild.innerHTML + body(win).firstElementChild.outerHTML)
      && undo.n === 1 && clean(undo.first[0] ?? "") === before, { n: undo.n, html: html(win).slice(0, 300) });

    // findings on both sides of quotes, in blocks and in loose text: one press fixes them all
    const mid = '<blockquote type="cite"><p style="font-size: 14px">q</p></blockquote>';
    const size = (px) => `<span style="font-size: ${px}">x</span>`;
    write(win, '<p style="font-size: 14px">above</p>' + mid + "one " + size("14px") + " two<br>" + mid + '<p style="font-size: 16px">below</p>' + signature);
    const start = html(win), theirs3 = () => [...body(win).querySelectorAll("blockquote, .moz-signature")].map((e) => e.outerHTML).join("");
    const kept3 = theirs3();
    const made = await csEval(win, "const read = await CS.checkWin.answer({cs: 'checkWin.read'}); const t0 = performance.now(); "
      + "const a = await CS.checkWin.answer({cs: 'checkWin.fixAll', token: read.token}); return {ms: Math.round(performance.now() - t0), ok: a.ok, steps: a.steps, fixed: a.fixed, left: a.left};");
    const all = html(win);
    t.ok("three runs between quotes: one press fixes all, an undo step for each", made.ok && made.steps === 3 && made.fixed === 3 && made.left === 0
      && all === start.replace('14px">above', '10.5pt">above').replace("one " + size("14px"), "one " + size("10.5pt")).replace('16px">below', '12pt">below'), { made, all });
    t.ok("three runs between quotes: quotes and signature are byte-equal", theirs3() === kept3);
    const three = countUndo(win);
    t.ok("three runs between quotes: undo and redo are exact", three.n === 3 && clean(three.first[2] ?? "") === start && html(win) === all, three.n);
    t.ok("three runs between quotes: within 1.5 s", made.ms < 1500, made.ms);
    t.note("three runs between quotes: " + JSON.stringify(made));
    await press(view, "#again");

    // a reply with its real quote
    const reply = await freshWin({ reply: true });
    const p = editorDoc(reply).createElement("p");
    p.setAttribute("style", "font-size: 14px");
    p.textContent = "answer";
    body(reply).insertBefore(p, body(reply).firstChild);
    clearUndo(reply);
    const other = await openWindow(reply);
    const theirs = () => [...body(reply).querySelectorAll("blockquote[type=cite], .moz-cite-prefix, .moz-signature")].map((e) => e.outerHTML).join("");
    const kept = theirs();
    items = await report(reply);
    await press(other, "#fix-plain");
    const steps = countUndo(reply);
    t.ok("reply: the writer's paragraph is fixed, quote and signature are byte-equal", items.some((i) => i.id === "pt-sizes")
      && !(await report(reply)).some((i) => i.id === "pt-sizes") && theirs() === kept && kept !== "" && steps.n === 1, { n: steps.n, kept: kept.length, ids: items.map((i) => i.id) });
  });

  // a fix of an inline part changes no character beside it, in the message and in the stored one
  await step("beside", async () => {
    const win = await freshWin();
    const word = (px) => `<span style="font-size: ${px}">word</span>`;
    const beside = { "one space": ["one ", " two"], "two spaces": ["one  ", "  two"], Greek: ["\u03bb\u03ad\u03be\u03b7 ", " \u03bb\u03ad\u03be\u03b7"], breaks: ["one<br>", "<br>two"], "breaks and spaces": ["one <br>", "<br> two"], "a break behind": ["", "<br>"] };
    const around = { loose: ["", ""], p: ["<p>", "</p>"], li: ["<ul><li>", "</li></ul>"], td: ["<table><tbody><tr><td>", "</td></tr></tbody></table>"] };
    const wrong = [];
    for (const [where, [open, close]] of Object.entries(around)) {
      for (const [name, [before, after]] of Object.entries(beside)) {
        for (const what of ["fix", "fixAll"]) {
          write(win, open + before + word("14px") + after + close);
          const start = html(win);
          const a = await csEval(win, "const read = await CS.checkWin.answer({cs: 'checkWin.read'}); return CS.checkWin.answer({cs: 'checkWin.' + arg, token: read.token, index: read.items.findIndex((i) => i.id === 'pt-sizes')})", what);
          const got = html(win), undo = countUndo(win);
          if (!a.ok || got !== start.replace("14px", "10.5pt") || undo.n !== 1 || clean(undo.first[0] ?? "") !== start || html(win) !== got) wrong.push([where, name, what, a.ok || a.error, got]);
        }
      }
    }
    t.ok("beside: Fix and Fix all in loose text, p, li and td leave the text beside as it is, one undo step", wrong.length === 0, wrong.slice(0, 4));
    write(win, `one ${word("14px")} two<br>three<br>${word("16px")}<br><p>four ${word("14px")} five</p>`);
    await csEval(win, "const read = await CS.checkWin.answer({cs: 'checkWin.read'}); return CS.checkWin.answer({cs: 'checkWin.fixAll', token: read.token})");
    const path = await sendLaterTo(win, "checkwin_beside");
    const stored = (await IOUtils.readUTF8(path)).replace(/[ \r\n]+/g, " ");
    t.ok("beside: the stored message has the fixed sizes and no no-break space", stored.includes(`one ${word("10.5pt")} two<br> three<br> ${word("12pt")}<br>`)
      && stored.includes(`four ${word("10.5pt")} five`) && !/&nbsp;|\u00a0|=C2=A0/.test(stored), stored.slice(stored.indexOf("<body")));
    eml.push(path);
  });

  await step("answers", async () => {
    const win = await freshWin();
    const ask = (m) => csEval(win, "return CS.checkWin.answer(arg)", m);
    const P = '<p style="font-size: 14px">one</p>';
    // why there is no fix
    write(win, '<div style="font-size: 14px">mine<blockquote type="cite">q</blockquote></div>');
    body(win).style.fontSize = "14px";
    const read = await ask({ cs: "checkWin.read" });
    body(win).removeAttribute("style");
    const why = read.items.filter((i) => i.id === "pt-sizes").map((i) => [i.path.length, !!i.fix, i.noFix ?? null]);
    t.ok("answers: a finding on the message itself or on what holds a quote has no fix and says why", JSON.stringify(why) === JSON.stringify([[0, false, "body"], [1, false, "fenced"]]), why);
    // a fix that would leave its own finding is not offered: the row says so
    write(win, '<table width="300" cellspacing="0" cellpadding="0" style="border-collapse: collapse; width: 300px; background: url(x.png)"><tbody><tr><td width="300" style="width: 300px">a</td></tr></tbody></table>');
    const view = await openWindow(win), at = (await report(win)).findIndex((i) => i.id === "cell-bgcolor");
    const row = at < 0 ? null : await inView(view, "return d.getElementById('finding-' + arg).textContent;", at);
    t.ok("answers: a finding that its fix would leave has no Fix and says why", (await buttons(view, at))?.join() === "show"
      && /There is no fix: the finding would still be there/.test(row), [at, row, await buttons(view, at)]);
    // findings that came after the report
    write(win, P + '<p style="color: rgb(1, 2, 3)">two</p>');
    const first = await ask({ cs: "checkWin.read" });
    body(win).insertAdjacentHTML("beforeend", P + P + '<blockquote type="cite">' + P + "</blockquote>");
    const now = html(win);
    const all = await ask({ cs: "checkWin.fixAll", token: first.token }), kind = await ask({ cs: "checkWin.fixAll", token: first.token, index: 0 });
    t.ok("answers: a changed message: how many findings are not in the list", all.error === "changed" && all.possible === true && all.unseen === 2 && kind.unseen === (first.items[0].id === "pt-sizes" ? 2 : 0) && html(win) === now, { all, kind });
    const forced = await ask({ cs: "checkWin.fixAll", token: first.token, force: true });
    t.ok("answers: then it fixes those too", forced.ok && forced.fixed === 4 && (html(win).match(/14px/g) || []).length === 1, [forced.ok, forced.fixed, html(win)]);
    // tokens
    const [one, two] = [forced, await ask({ cs: "checkWin.read" })].map((a) => /^t\d+-([0-9a-z]+)$/.exec(a.token)?.[1]);
    t.ok("answers: a part of every token is random", !!one && !!two && one !== two, [forced.token, one, two]);
    // too large
    write(win, P);
    const small = await ask({ cs: "checkWin.read" });
    body(win).append(editorDoc(win).createTextNode("x".repeat(3000001)));
    const big = [];
    for (const m of [{ cs: "checkWin.read" }, { cs: "checkWin.fix", token: small.token, index: 0 }, { cs: "checkWin.fixAll", token: small.token, force: true }]) big.push((await ask(m)).error);
    t.ok("answers: too large, for read, fix and fix all", big.every((e) => e === "too-large") && html(win).includes("14px"), big);
    write(win, "<p>a</p>");
  });

  // A picture with no size at all is a finding with a Fix, as the check before sending counts it.
  await step("bare picture", async () => {
    const win = await freshWin();
    const wide = await csEval(win, "const c = document.createElement('canvas'); c.width = 80; c.height = 40; return c.toDataURL()");
    write(win, `<p>bare <img src="${wide}" style="max-width: 20px"> here</p>`);
    await sleep(600);
    const counted = () => csEval(win, "const r = await CS.sendCheck.presend(); return {kinds: r.pictures.map((x) => x.kind).join(' '), stop: r.stop}");
    const before = html(win), sent = await counted();
    const view = await openWindow(win);
    const index = (await report(win)).findIndex((i) => i.id === "img-size");
    t.ok("bare picture: found by both, the send is not stopped", index >= 0 && sent.kinds === "bare" && !sent.stop, [index, sent]);
    await onFinding(view, index, "fix");
    const img = body(win).querySelector("img");
    t.ok("bare picture: Fix writes width and height in the natural ratio, one undo step",
      img.getAttribute("width") === "20" && img.getAttribute("height") === "10" && countUndo(win).n === 1, [html(win).replace(/base64,[^"]+/, "base64,"), countUndo(win).n]);
    const after = await counted();
    t.ok("bare picture: no finding left for either", after.kinds === "" && !(await report(win)).some((i) => i.id === "img-size"), after);
    cmd(win, "cmd_undo");
    await sleep(100);
    t.ok("bare picture: undo gives the message before", html(win) === before, sdiff(before, html(win)));
  });

  // A picture that did not load has no size to write, whatever its address.
  await step("pictures that did not load", async () => {
    const win = await freshWin();
    const ask = (m) => csEval(win, "return CS.checkWin.answer(arg)", m);
    const addresses = { data: "data:image/png;base64,AAAA", web: "https://pictures.example.invalid/a.png", file: "file:///none/a.png" };
    const wide = await csEval(win, "const c = document.createElement('canvas'); c.width = 80; c.height = 40; return c.toDataURL()");
    write(win, Object.entries(addresses).map(([name, src]) => `<p>${name} <img src="${src}" alt="${name}"> x</p>`).join("") + `<p>good <img src="${wide}" alt="good"> x</p>`);
    await sleep(800);
    const before = html(win), read = await ask({ cs: "checkWin.read" });
    const sizes = read.items.flatMap((item, index) => (item.id === "img-size" ? [index] : []));
    t.ok("not loaded: the pictures without a size are listed", sizes.length === 4, read.items.map((i) => [i.id, i.excerpt]));
    const answers = [];
    for (const index of sizes.slice(0, 3)) answers.push(await ask({ cs: "checkWin.fix", token: read.token, index }));
    t.ok("not loaded: Fix is refused with the reason, the message as before", answers.every((a) => !a.ok && a.error === "refused" && a.key === "checkReportFixMeasure")
      && html(win) === before && countUndo(win).n === 0, [answers, sdiff(before, html(win))]);
    const all = await ask({ cs: "checkWin.fixAll", token: read.token, index: sizes[0] });
    const found = [...body(win).querySelectorAll("img")].map((img) => [img.alt, img.getAttribute("width"), img.getAttribute("height")].join(" "));
    t.ok("not loaded: Fix all writes the size of the one that loaded and says how many it left", all.ok && all.fixed === 1 && all.left === 3
      && countUndo(win).n === 1 && JSON.stringify(found) === '["data  ","web  ","file  ","good 80 40"]', [all.ok, all.fixed, all.left, found]);
    // the stored message; "send anyway" is given, as the window of the check does it
    body(win).querySelector("[alt=file]").remove(); // the mail program would ask for the file
    clearUndo(win);
    await csEval(win, "await CS.sendCheck.report(); return CS.sendCheck.pass()");
    const path = await sendLaterTo(win, "checkwin_unloaded");
    const stored = [...readBinary(path).replace(/=\r?\n/g, "").replace(/=3D/g, "=").matchAll(/<img\b[^>]*>/g)]
      .map(([tag]) => [/ alt="(\w+)"/.exec(tag)?.[1], / width="(\d+)"/.exec(tag)?.[1] ?? null, / height="(\d+)"/.exec(tag)?.[1] ?? null].join(" "));
    t.ok("not loaded: the stored message has a size on the loaded one only", JSON.stringify(stored) === '["data  ","web  ","good 80 40"]', stored);
  });

  await step("changed", async () => {
    const win = await freshWin();
    write(win, '<p style="font-size: 14px">one</p><p style="font-size: 16px">two</p>');
    const written = body(win).firstElementChild, view = await openWindow(win);
    caretAt(editorDoc(win), "two", 3);
    typeText(win, " typed");
    const typed = html(win), first = body(win).firstElementChild;
    await onFinding(view, 0, "fix");
    let seen = await page(view);
    t.ok("changed: asked, nothing is changed", seen.ask && seen.apply && html(win) === typed,
      { ...seen, windows: checkViews().length, typed, now: html(win), isSame: first === body(win).firstElementChild, wasSame: first === written, fixes: (await report(win)).map((i) => [i.id, i.path, i.fix]) });
    await press(view, "#ask-read");
    seen = await page(view);
    t.ok("changed: Check again reads the message as it is", !seen.ask && seen.rows === 2, seen);
    typeText(win, "!");
    await onFinding(view, 0, "fix");
    await press(view, "#ask-apply");
    seen = await page(view);
    const items = await report(win);
    t.ok("changed: 'as it is now' fixes the same element and keeps what was typed", items.length === 1 && /typed!/.test(html(win)) && !seen.ask, { seen, html: html(win) });
    // the element is gone
    await press(view, "#again");
    body(win).firstElementChild.nextElementSibling.remove();
    const gone = html(win);
    await onFinding(view, 0, "fix");
    seen = await page(view);
    t.ok("changed: a fix whose element is gone is not offered again", seen.ask && !seen.apply && html(win) === gone, seen);
    await press(view, "#ask-cancel");
    await onFinding(view, 0, "show");
    seen = await page(view);
    t.ok("changed: Show of a finding that is gone says so", seen.ask || seen.notice !== "", seen);
    // Fix all on what is not in the list, on both sides of a quote
    write(win, '<p style="font-size: 14px">one</p><blockquote type="cite">q</blockquote><div style="font-size: 14px">x<blockquote type="cite">q</blockquote></div>');
    await press(view, "#again");
    const why = await inView(view, "return [...d.querySelectorAll('#list li p')].map((p) => p.textContent)");
    t.ok("changed: a finding on what holds a quote says why it has no fix", why.length === 2 && why[1].length > why[0].length + 20, why);
    body(win).insertAdjacentHTML("beforeend", '<p style="font-size: 16px">new</p>');
    await press(view, "#fix-plain");
    seen = await page(view);
    t.ok("changed: the question says how many findings are not in the list", seen.ask && seen.apply && /1/.test(seen.unseen), seen);
    await press(view, "#ask-apply");
    seen = await page(view);
    t.ok("changed: fixed on both sides of the quote, the number of undo steps is said", (await report(win)).length === 1 && countUndo(win).n === 2 && /2/.test(seen.notice), seen);
    const stale = await csEval(win, "return CS.checkWin.answer({cs: 'checkWin.fix', token: 'old', index: 0})");
    t.ok("an old token is refused", stale.ok === false && stale.error === "changed" && stale.possible === false, stale);
    const missing = await csEval(win, "return CS.checkWin.answer({cs: 'checkWin.fixAll'})");
    t.ok("a missing token is refused", missing.ok === false && missing.error === "changed", missing);
    await csEval(win, "return CS.checkWin.answer({cs: 'checkWin.read'})");
    const bad = await csEval(win, "const a = await CS.checkWin.answer({cs: 'checkWin.read'}); return CS.checkWin.answer({cs: 'checkWin.fix', token: a.token, index: 99})");
    t.ok("an index out of range is refused", bad.ok === false && bad.error === "refused" && bad.key === "checkReportFixStale", bad);
  });

  await step("two", async () => {
    const one = await freshWin();
    write(one, '<p style="font-size: 14px">first window</p>');
    const viewOne = await openWindow(one);
    const two = await openCompose({ subject: "second" });
    await commandsReady(two);
    write(two, '<p style="color: rgb(1, 2, 3)">second window</p><p style="color: rgb(4, 5, 6)">x</p>');
    const viewTwo = await openWindow(two);
    t.ok("two windows: each has its own", checkViews().length === 2 && (await page(viewOne)).rows === 1 && (await page(viewTwo)).rows === 2, checkViews().length);
    const untouched = html(two);
    // a page of the add-on is answered by its own compose window only
    const tabIn = (view) => inView(view, "return Number(new content.URL(content.location.href).searchParams.get('tab'));");
    const tabs = [await tabIn(viewOne), await tabIn(viewTwo)];
    const answered = (tab, cs) => inView(viewOne, "const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(arg.tab, "
      + "Components.utils.cloneInto(arg.message, page)); return answer.ok ? 'ok' : answer.error;", { tab, message: { cs } });
    const back = await backgroundPage();
    const got = [await answered(tabs[0], "checkWin.read"), await answered(tabs[1], "checkWin.read"),
      await answered(tabs[1], "checkWin.fixAll"), await inView(back, "const page = content.wrappedJSObject; const answer = await page.browser.tabs.sendMessage(arg.tab, "
      + "Components.utils.cloneInto(arg.message, page)); return answer.ok ? 'ok' : answer.error;", { tab: tabs[0], message: { cs: "checkWin.read" } })];
    t.ok("two windows: its own compose tab answers the window; another compose tab, and another page, get gone",
      got.join() === "ok,gone,gone,gone" && html(two) === untouched, got);
    await press(viewOne, "#again"); // the read above gave a new token, which the page does not have
    await press(viewOne, "#fix-plain");
    t.ok("two windows: a fix stays in its own message", html(two) === untouched && (await report(one)).length === 0);
    // asked again for the same window: it checks again and no second window opens
    write(one, '<p style="font-size: 14px">again</p>');
    await csEval(one, "return CS.commands.run('check.window')");
    await waitFor(async () => (await page(viewOne)).rows === 1, "the window to check again", 10000, 100);
    t.ok("asked again: the same window, with the new report", checkViews().length === 2, checkViews().length);
    closeNoSave(one);
    await waitFor(() => checkViews().length === 1, "the window of the closed compose window", 10000, 100).catch(() => null);
    t.ok("compose window closed: its check window closes, the other stays", checkViews().length === 1 && checkViews()[0] === viewTwo, checkViews().length);
  });

  // The background page is put to rest between a window that opens and the answer to the compose script, as it
  // happens on a slow machine: the script asks again, and the page that wakes has to know of that window.
  await step("rest", async () => {
    for (const id of ["check.window", "table.window", "source.window", "blocks.window"]) {
      const win = await freshWin(), made = [];
      write(win, several());
      await csEval(win, `const send = browser.runtime.sendMessage.bind(browser.runtime); window.csAnswers = [];
        browser.runtime.sendMessage = (message, ...more) => {
          const sent = send(message, ...more);
          if (/open$/i.test(message.cs)) sent.then(() => window.csAnswers.push("ok"), (e) => window.csAnswers.push(e.message));
          return sent;
        };`);
      const answers = (count) => waitFor(async () => {
        const found = await csEval(win, "return window.csAnswers");
        return found.length >= count && found;
      }, `${count} answers to ${id}`, 20000, 50);
      await backgroundPage();
      const watch = { observe(w, topic) {
        if (topic === "domwindowopened" && made.push(w) === 1) extension().terminateBackground({ disableResetIdleForTest: true });
      } };
      Services.ww.registerNotification(watch);
      try {
        await runOpening(win, id);
        const got = await answers(2);
        t.ok(`${id}, the background page goes to rest while the window opens: asked again, one window`,
          /Receiving end does not exist/.test(got[0]) && got[1] === "ok" && made.length === 1, [got, made.length]);
        await runOpening(win, id);
        await answers(3);
        t.ok(`${id} after that: the same window`, made.length === 1, made.length);
      } finally {
        Services.ww.unregisterNotification(watch);
        for (const w of made) w.close();
        closeAll();
      }
    }
    // The same for a request that is not asked again. The window that has loaded takes back what was written down of
    // its opening, so when it is closed the next request has nothing to wait for.
    const written = async () => inView(await backgroundPage(), "const all = await content.wrappedJSObject.browser.storage.session.get(null); "
      + "return Object.keys(all).filter((k) => k.startsWith('opening:')).map((k) => k.replace(/^.*[/]/, ''));");
    for (const [id, cs, file] of [["check.window", "checkWin.open", "check.html"], ["table.window", "tableWin.open", "table.html"],
      ["source.window", "source.open", "source.html"], ["blocks.window", "library.open", "library.html"]]) {
      const win = await freshWin(), made = [];
      write(win, several());
      await backgroundPage();
      const watch = { observe(w, topic) {
        if (topic === "domwindowopened" && made.push(w) === 1) extension().terminateBackground({ disableResetIdleForTest: true });
      } };
      Services.ww.registerNotification(watch);
      try {
        const said = await csEval(win, "return browser.runtime.sendMessage({cs: arg}).then(() => 'ok', (e) => e.message)", cs);
        const view = await waitFor(() => views().find((v) => specOf(v).includes(`/${file}`)), `the window of ${id}`, 20000, 50);
        await waitFor(() => inView(view, "await rest(); return d.readyState === 'complete';"), "the page to load", 20000, 50);
        const left = await written();
        t.ok(`${id}, its opening was lost: nothing is written down once it has loaded`, /Receiving end does not exist/.test(said) && !left.length, [said, left]);
        made[0].close();
        await waitFor(() => made[0].closed, "the window to close", 8000, 20);
        const t0 = Date.now();
        await runOpening(win, id);
        await waitFor(() => made.length === 2, "the next window", 15000, 10).catch(() => null);
        const ms = Date.now() - t0;
        t.ok(`${id}, closed and asked for again: there at once`, made.length === 2 && ms < 2000, [made.length, ms]);
        t.note(`${id}, closed and asked for again: ${ms} ms`);
        await waitFor(() => views().some((v) => specOf(v).includes(`/${file}`)), "the next window to load", 20000, 50);
        await sleep(500);
      } finally {
        Services.ww.unregisterNotification(watch);
        for (const w of made) w.close();
        closeAll();
      }
    }
    // The window is there and the background page does not know it.
    const win = await freshWin(), made = [];
    write(win, several());
    await backgroundPage();
    const watch = { observe(w, topic) {
      if (topic === "domwindowopened" && made.push(w) === 1) extension().terminateBackground({ disableResetIdleForTest: true });
    } };
    Services.ww.registerNotification(watch);
    try {
      const said = await csEval(win, "return browser.runtime.sendMessage({cs: 'checkWin.open'}).then(() => 'ok', (e) => e.message)");
      await idle(await waitFor(() => checkViews()[0], "the check window", 20000, 50));
      win.focus();
      await waitFor(() => Services.focus.activeWindow === win, "the message in front", 8000, 50);
      await runOpening(win, "check.window");
      await waitFor(() => Services.focus.activeWindow === made[0], "the check window in front", 5000, 50).catch(() => null);
      t.ok("a window that the background page does not know: in front after one request, no second one",
        /Receiving end does not exist/.test(said) && Services.focus.activeWindow === made[0] && made.length === 1,
        [said, Services.focus.activeWindow?.location.href, made.length]);
    } finally {
      Services.ww.unregisterNotification(watch);
      for (const w of made) w.close();
    }
  });

  await step("stored", async () => {
    const subject = "invented draft " + Date.now();
    const win = await freshWin({ subject });
    write(win, several());
    const view = await openWindow(win);
    const first = (await report(win))[0];
    const unmoved = await selection(win);
    await press(view, `#finding-${first.index ?? 0}`);
    const clicked = await selection(win);
    const look = await inView(view, "const p = d.getElementById('finding-' + arg); return content.getComputedStyle(p).cursor;", first.index ?? 0);
    t.ok("the sentence of a finding is text: a click moves nothing, no pointer on it",
      JSON.stringify(clicked) === JSON.stringify(unmoved) && !selects(clicked, first.path) && look !== "pointer", [unmoved, clicked, look]);
    await onFinding(view, 0, "show");
    const shown = await selection(win);
    t.ok("\"Show\" of the finding goes to its place", selects(shown, first.path), [shown, first.path]);
    win.goDoCommand("cmd_saveAsDraft");
    const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
    // whichever folder the profile keeps drafts in
    let drafts = null, message = null;
    await waitFor(() => MailServices.accounts.allFolders.some((folder) => {
      try {
        message = [...folder.messages].find((m) => m.mime2DecodedSubject === subject);
      } catch (e) { return false; }
      drafts = folder;
      return !!message;
    }), "the draft", 30000, 200);
    t.note("draft in " + drafts.URI.replace(/^.*\//, ""));
    await sleep(1000);
    const mbox = readBinary(drafts.filePath.path);
    const draft = mbox.slice(mbox.lastIndexOf("Subject: " + subject));
    t.ok("draft saved while the window is open holds no trace of it", draft.includes("Start.") && !/moz-extension|checkWin|check-window|data-cs|editbird/i.test(draft),
      { start: draft.includes("Start."), trace: draft.match(/.{0,80}(moz-extension|checkWin|check-window|data-cs|editbird).{0,80}/i)?.[0] ?? null, body: draft.slice(draft.search(/\r?\n\r?\n/), 1200) });
    await press(view, "#again");
    await press(view, "#fix-plain");
    t.ok("stored: nothing with a fix that needs no measuring is left", (await report(win)).every((i) => !i.fix), (await report(win)).map((i) => i.id));
    eml.push(await sendLaterTo(win, "checkwin"));
  });

  await step("small", async () => {
    const win = await freshWin();
    write(win, several());
    const view = await openWindow(win);
    chromeOf(view).resizeTo(480, 360);
    await sleep(600);
    const seen = await inView(view, "content.scrollTo(0, d.documentElement.scrollHeight); await rest(); "
      + "const b = d.getElementById('close').getBoundingClientRect(); "
      + "return {top: b.top, bottom: b.bottom, h: " + VIEW_SIZE + "[1], w: " + VIEW_SIZE + "[0], sw: d.documentElement.scrollWidth};");
    t.ok("480x360: the buttons at the foot are reached by scrolling, nothing runs out to the side",
      seen.h < 360 && seen.top >= 0 && seen.bottom <= seen.h + 1 && seen.sw <= seen.w, seen);
    chromeOf(view).resizeTo(520, 640);
  });

  await step("plain", async () => {
    const win = await freshWin({ plain: true });
    // the command list refuses a plain text window; the panel's button asks the background itself
    await csEval(win, "return browser.runtime.sendMessage({cs: 'checkWin.open'})");
    const view = await waitFor(() => checkViews()[0], "the check window", 20000, 50);
    await idle(view);
    const seen = await page(view);
    t.ok("plain text: said, no list", seen.rows === 0 && seen.notice !== "", seen);
    // a window is opened for a compose tab only
    const { tabManager } = extension();
    const main = tabManager.getWrapper(mainWindow().document.getElementById("tabmail").currentTabInfo).id;
    const answers = await csEval(win, "const out = []; for (const tab of arg) out.push(await browser.runtime.sendMessage({cs: 'checkWin.open', tab}) === null); return out", [main, 0, -1, 987654]);
    t.ok("no compose tab: no window, null is answered", answers.every((a) => a === true) && checkViews().length === 1, { main, answers, n: checkViews().length });
  });

  return t.result({ eml });
}
