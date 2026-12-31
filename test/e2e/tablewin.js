/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The table window in the running mail program: opened on a table of the message, one action of
// each group applied as one undo step, and what happens when the message changes meanwhile.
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
  const tableViews = () => views().filter((v) => specOf(v).includes("/ui/table/table.html"));
  async function inView(view, code, data = null) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const arg = " + JSON.stringify(data) + "; const d = content.document; "
      + PAGE_HELPERS
      + "const v = await (async () => { " + code + " })(); out = {ok: true, v: v === undefined ? null : v}; } "
      + "catch (e) { out = {ok: false, e: String(e) + ' ' + e.stack}; } sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the window", 20000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in the window: " + out.e);
    return out.v;
  }
  const PAGE_HELPERS = "const shown = (e) => !!e && !e.closest('[hidden]'); "
    + "const byKey = (k) => [...d.querySelectorAll('[data-i18n=\"' + k + '\"]')].find(shown); "
    + "const click = (k) => { const e = byKey(k); if (!e) throw new Error('no control ' + k); if (e.disabled) throw new Error('disabled ' + k); e.click(); }; "
    + "const cells = () => [...d.querySelectorAll('.paper td, .paper th')]; "
    + "const mouse = (e, type, more) => e.dispatchEvent(new content.MouseEvent(type, Object.assign({bubbles: true, cancelable: true, button: 0}, more))); "
    + "const pick = (i, shift) => { mouse(cells()[i], 'mousedown', {shiftKey: !!shift}); mouse(d.body, 'mouseup'); }; "
    + "const tab = (n) => d.getElementById('tab-' + n).click(); "
    + "const type = (id, v) => { const e = d.getElementById(id); e.value = v; e.dispatchEvent(new content.Event('input', {bubbles: true})); "
    + "e.dispatchEvent(new content.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})); }; "
    + "const choose = (id, v) => { const e = d.getElementById(id); e.value = v; if (e.value !== v) throw new Error('no option ' + v); "
    + "e.dispatchEvent(new content.Event('change', {bubbles: true})); }; "
    + "const optionOf = (id, k) => [...d.getElementById(id).options].find((o) => o.getAttribute('data-i18n') === k).value; "
    + "const rest = () => new Promise((r) => content.setTimeout(r, 120)); ";
  const loaded = (view) => waitFor(() => inView(view, "return !!(d.querySelector('.paper td') || (d.getElementById('new-rows') && "
    + "!d.getElementById('new-rows').closest('[hidden]')) || (d.getElementById('notice') || {}).textContent);"), "the window to draw", 20000, 50).catch(async (e) => {
    const state = "return {ready: d.readyState, body: d.body && d.body.childElementCount, busy: d.body && d.body.getAttribute('aria-busy'), "
      + "retry: shown(d.getElementById('retry')), title: d.title};";
    throw new Error(`${e.message}: ${JSON.stringify({ spec: specOf(view), there: tableViews().includes(view), windows: tableViews().length, background: extension().backgroundState,
      page: await inView(view, state).catch((x) => String(x)) })}`);
  });
  const page = (view) => inView(view, "const n = d.getElementById('notice'), q = d.getElementById('question'); "
    + "return {notice: n ? n.textContent : '', question: q && shown(q) ? q.textContent : '', cells: cells().map((c) => c.textContent), "
    + "apply: !!(d.getElementById('apply') || {}).disabled, lang: d.documentElement.lang};");

  // Runs the command of the list in the compose window and answers the window that opened for it.
  async function openWindow(win, { fresh = false } = {}) {
    const before = new Set(tableViews());
    await runOpening(win, "table.window", { fresh });
    const view = await waitFor(() => tableViews().find((v) => !before.has(v)), "the table window", 20000, 50);
    await loaded(view);
    return view;
  }
  const chromeOf = (view) => view.xulBrowser.ownerDocument.defaultView.top;
  async function closeEverything() {
    for (const view of tableViews()) chromeOf(view).close();
    await waitFor(() => tableViews().length === 0, "the table windows to close", 8000, 50).catch(() => null);
    closeAll();
    await sleep(300);
  }
  const press = async (view, code) => inView(view, code + " await rest();");
  // OK: applies and closes the window.
  async function okay(view) {
    await inView(view, "const b = d.getElementById('ok'); if (b.disabled) throw new Error('OK is disabled'); content.setTimeout(() => b.click(), 0);");
    await waitFor(() => !tableViews().includes(view), "the window to close after OK", 15000, 50);
  }

  // ---- the message ----
  const body = (win) => editorDoc(win).body.innerHTML;
  async function fixture(html, at = "td") {
    const win = await freshWin();
    const d = editorDoc(win);
    d.body.innerHTML = html;
    clearUndo(win);
    const el = d.querySelector(at);
    d.defaultView.getSelection().collapse(el, 0);
    win.focus();
    await sleep(200);
    return win;
  }
  const oneStep = (name, win, before) => {
    const after = body(win), u = countUndo(win);
    t.ok(name + ": one undo step", u.n === 1, u.n);
    t.ok(name + ": undo gives the message before, exact", u.first[0] === before, sdiff(u.first[0] || "", before));
    t.ok(name + ": redo gives the result again, exact", body(win) === after, sdiff(body(win), after));
  };

  // the form of the add-on's own tables, so that what is stored passes the output rules
  const BOX = "padding: 0.75pt; font-family: Arial, sans-serif; font-size: 11pt";
  const CELL = (text) => `<td style="width: 100px; ${BOX};" width="100">${text}</td>`;
  const TABLE = '<table style="border-collapse: collapse; width: 300px;" width="300" cellspacing="0" cellpadding="0" border="0"><tbody>'
    + `<tr>${CELL("a1")}${CELL("b1")}${CELL("c1")}</tr><tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr></tbody></table>`;
  const MESSAGE = `<p>before</p>${TABLE}<p>after</p>`;
  const MERGED = MESSAGE.replace(CELL("a1") + CELL("b1"), `<td colspan="2" style="width: 200px; ${BOX};" width="200">a1</td>`);

  // ---- what each group of actions has to give ----
  const OPEN = '<table style="border-collapse: collapse; width: 300px;" width="300" cellspacing="0" cellpadding="0" border="0">';
  const EXPECTED = Object.freeze({
    "insert-rows": `<p>before</p>${OPEN}<tbody>`
      + `<tr>${CELL("a1")}${CELL("b1")}${CELL("c1")}</tr>`
      + `<tr><td style="width: 100px; ${BOX}" width="100"><br></td><td style="width: 100px; ${BOX}" width="100"><br></td><td style="width: 100px; ${BOX}" width="100"><br></td></tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "delete-rows": `<p>before</p>${OPEN}<tbody>`
      + `<tr>${CELL("a1")}${CELL("b1")}${CELL("c1")}</tr>`
      + `</tbody></table><p>after</p>`,
    "insert-columns": `<p>before</p>${OPEN}<tbody>`
      + `<tr><td style="width: 75px; ${BOX}" width="75">a1</td><td style="width: 75px; ${BOX}" width="75">b1</td><td style="width: 75px; ${BOX}" width="75"><br></td><td style="width: 75px; `
      + `${BOX}" width="75">c1</td></tr>`
      + `<tr><td style="width: 75px; ${BOX}" width="75">a2</td><td style="width: 75px; ${BOX}" width="75">b2</td><td style="width: 75px; ${BOX}" width="75"><br></td><td style="width: 75px; `
      + `${BOX}" width="75">c2</td></tr>`
      + `</tbody></table><p>after</p>`,
    "delete-columns": `<p>before</p><table style="border-collapse: collapse; width: 200px" width="200" cellspacing="0" cellpadding="0" border="0"><tbody>`
      + `<tr>${CELL("a1")}${CELL("b1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "merge": `<p>before</p>${OPEN}<tbody>`
      + `<tr><td style="width: 200px; ${BOX}" width="200" colspan="2"><div>a1</div><div>b1</div></td>${CELL("c1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "split": `<p>before</p>${OPEN}<tbody>`
      + `<tr><td style="width: 100px; ${BOX}" width="100">a1</td><td style="width: 100px; ${BOX}" width="100"><br></td>${CELL("c1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "borders": `<p>before</p>${OPEN}<tbody>`
      + `<tr><td style="width: 100px; ${BOX}; border: 1pt solid #000000" width="100">a1</td><td style="width: 100px; ${BOX}; border: 1pt solid #000000" width="100">b1</td><td style="width: 100px; `
      + `${BOX}; border: 1pt solid #000000" width="100">c1</td></tr>`
      + `<tr><td style="width: 100px; ${BOX}; border: 1pt solid #000000" width="100">a2</td><td style="width: 100px; ${BOX}; border: 1pt solid #000000" width="100">b2</td><td style="width: 100px; `
      + `${BOX}; border: 1pt solid #000000" width="100">c2</td></tr>`
      + `</tbody></table><p>after</p>`,
    "shading": `<p>before</p>${OPEN}<tbody>`
      + `<tr><td style="width: 100px; ${BOX}; background-color: #ffcc00" width="100" bgcolor="#ffcc00">a1</td>${CELL("b1")}${CELL("c1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "alignment": `<p>before</p>${OPEN}<tbody>`
      + `<tr>${CELL("a1")}<td style="width: 100px; ${BOX}; text-align: center; vertical-align: middle" width="100" align="center" valign="middle">b1</td>${CELL("c1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "sizes": `<p>before</p><table style="border-collapse: collapse; width: 360px" width="360" cellspacing="0" cellpadding="0" border="0"><tbody>`
      + `<tr><td style="width: 160px; ${BOX}; height: 38px" width="160" height="38">a1</td><td style="width: 100px; ${BOX}; height: 38px" width="100" height="38">b1</td><td style="width: 100px; `
      + `${BOX}; height: 38px" width="100" height="38">c1</td></tr>`
      + `<tr><td style="width: 160px; ${BOX}" width="160">a2</td>${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p>`,
    "table-style": `<p>before</p><table style="border-collapse: collapse; width: 300px;" width="300" cellspacing="0" cellpadding="0" border="0" data-cs-table-style="Grid"><tbody>`
      + `<tr><td style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">a1</td><td style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">b1</td><td`
      + ` style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">c1</td></tr>`
      + `<tr><td style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">a2</td><td style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">b2</td><td`
      + ` style="width: 100px; ${BOX}; border: 0.5pt solid #000000" width="100">c2</td></tr>`
      + `</tbody></table><p>after</p>`,
    "saved-table": `<p>before</p>${OPEN}<tbody>`
      + `<tr>${CELL("a1")}${CELL("b1")}${CELL("c1")}</tr>`
      + `<tr>${CELL("a2")}${CELL("b2")}${CELL("c2")}</tr>`
      + `</tbody></table><p>after</p><table style="border-collapse: collapse; width: 300px" width="300" cellspacing="0" cellpadding="0"><tbody>`
      + `<tr><td style="width: 100px; ${BOX}" width="100">a1</td><td style="width: 100px; ${BOX}" width="100">b1</td><td style="width: 100px; ${BOX}" width="100">c1</td></tr>`
      + `<tr><td style="width: 100px; ${BOX}" width="100">a2</td><td style="width: 100px; ${BOX}" width="100">b2</td><td style="width: 100px; ${BOX}" width="100">c2</td></tr>`
      + `</tbody></table><p><br></p>`,
  });

  // [name, message, what is done in the window]
  const ACTIONS = [
    ["insert-rows", MESSAGE, "pick(0); tab('layout'); click('tableWinInsertBelow');"],
    ["delete-rows", MESSAGE, "pick(3); tab('layout'); click('tableWinDeleteRows');"],
    ["insert-columns", MESSAGE, "pick(1); tab('layout'); click('tableWinInsertRight');"],
    ["delete-columns", MESSAGE, "pick(2); tab('layout'); click('tableWinDeleteColumns');"],
    ["merge", MESSAGE, "pick(0); pick(1, true); tab('layout'); click('tableWinMerge');"],
    ["split", MERGED, "pick(0); tab('layout'); click('tableWinSplit');"],
    ["borders", MESSAGE, "d.querySelector('.corner').click(); await rest(); tab('borders'); click('tableWinSideAll');"],
    ["shading", MESSAGE, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');"],
    ["alignment", MESSAGE, "pick(1); tab('cells'); click('tableWinAlignCenter'); await rest(); click('tableWinAlignMiddle');"],
    ["sizes", MESSAGE, "pick(0); tab('size'); choose('column-width-unit', 'pt'); type('column-width', '120'); await rest(); type('row-height', '1');"],
    ["table-style", MESSAGE, "tab('styles'); choose('style', optionOf('style', 'tableWinStyleGrid'));"],
  ];

  // A new table of two columns on a line of this many px: whole px that add up to the line, so
  // the two columns of an odd line differ by one.
  const newTable = (line) => {
    const cell = (width) => `<td style="padding: 3pt; width: ${width}px; border: 0.5pt solid #000000" width="${width}"><br></td>`;
    const row = `<tr>${cell(Math.round(line / 2))}${cell(line - Math.round(line / 2))}</tr>`;
    return `<p>before</p><table cellspacing="0" cellpadding="4" style="border-collapse: collapse; width: ${line}px" width="${line}">`
      + `<tbody>${row}${row}</tbody></table><p><br></p><p>after</p>`;
  };

  const exact = (name, got) => {
    if (EXPECTED[name] === undefined) t.note("got " + name + " " + JSON.stringify(got));
    t.ok(name + ": the message, exact", got === EXPECTED[name], sdiff(got, EXPECTED[name] || ""));
  };

  for (const [name, message, code] of ACTIONS) {
    await step(name, async () => {
      const win = await fixture(message);
      const before = body(win);
      const view = await openWindow(win);
      await press(view, code);
      await okay(view);
      await sleep(200);
      exact(name, body(win));
      oneStep(name, win, before);
      eml.push(await sendLaterTo(win, "tablewin-" + name));
    });
  }

  await step("place on the right", async () => {
    let win = await fixture(MESSAGE), before = body(win);
    let view = await openWindow(win);
    await press(view, "tab('size'); click('tableWinAlignRight');");
    await okay(view);
    await sleep(200);
    const table = () => editorDoc(win).querySelector("table"), seat = () => table().parentNode;
    t.ok("place on the right: a block of its own holds the table", seat().outerHTML.startsWith('<div align="right"><table ') && seat().childNodes.length === 1
      && seat().previousElementSibling.textContent === "before" && seat().nextElementSibling.textContent === "after", body(win));
    t.ok("place on the right: the table stands there, its text on the left", await csEval(win, "const t = document.querySelector('table'), r = t.getBoundingClientRect(); "
      + "const p = document.querySelector('p').getBoundingClientRect(); return Math.abs(r.right - p.right) < 2 && getComputedStyle(t.rows[0].cells[0]).textAlign === 'left'"), body(win));
    oneStep("place on the right", win, before);
    const held = body(win);
    eml.push(await sendLaterTo(win, "tablewin-right"));
    win = await fixture(held);
    view = await openWindow(win);
    await press(view, "tab('size'); click('tableWinAlignLeft');");
    await okay(view);
    await sleep(200);
    t.ok("place on the left again: the block goes", seat() === editorDoc(win).body && !body(win).includes("align=\"right\""), body(win));
    oneStep("place on the left again", win, held);
  });

  // Word leaves a table where such a block puts it, so the place on the left needs a block of its own there.
  await step("place on the left of a right-aligned block", async () => {
    for (const [name, open] of [["a style", '<div align="right" style="color: #333333">'], ["text-align", '<div style="text-align: right">']]) {
      const win = await fixture(`<p>before</p>${open}${TABLE.replace('style="', 'style="margin: 0pt 0pt 0pt auto; ')}</div><p>after</p>`), before = body(win);
      const text = () => csEval(win, "const c = document.querySelector('td'), r = document.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect().left - c.getBoundingClientRect().left");
      const stood = await text(), view = await openWindow(win);
      await press(view, "tab('size'); click('tableWinAlignLeft');");
      await okay(view);
      await sleep(200);
      const table = editorDoc(win).querySelector("table");
      t.ok(`left in a block with ${name}: a block of its own holds the table`, table.parentNode.getAttribute("align") === "left" && table.parentNode.parentNode.outerHTML.startsWith(open), body(win));
      t.ok(`left in a block with ${name}: the table stands on the left, its text on the side where it was`, Math.abs(await text() - stood) < 1
        && await csEval(win, "return Math.abs(document.querySelector('table').getBoundingClientRect().left - document.querySelector('p').getBoundingClientRect().left) < 2"), body(win));
      oneStep(`left in a block with ${name}`, win, before);
      t.ok(`left in a block with ${name}: the check names nothing`, !(await csEval(win, "return CS.checkReport.build(document.body).items.map((i) => i.id)")).some((id) => /^table-(side|held)$/.test(id)), body(win));
      await closeEverything();
    }
  });

  await step("typing beside a table on the right", async () => {
    const win = await fixture(MESSAGE.replace("<table", '<div align="right"><table').replace("</table>", "</table></div>").replace("width: 300px;", "width: 300px; margin: 0pt 0pt 0pt auto;"));
    const d = editorDoc(win), div = () => [...d.querySelectorAll("div[align]")];
    d.defaultView.getSelection().collapse(div()[0], 1);
    typeText(win, "typed");
    await sleep(120);
    clearUndo(win);
    const before = body(win);
    t.ok("typing beside: the mail program puts it into the block", div().length === 1 && div()[0].textContent.endsWith("typed"), before);
    d.defaultView.getSelection().collapse(d.querySelector("td").firstChild, 0);
    const view = await openWindow(win);
    await press(view, "pick(0); tab('layout'); click('tableWinInsertBelow');");
    await okay(view);
    await sleep(200);
    t.ok("typing beside: a block for the table and one for the text", div().length === 2 && div()[0].children.length === 1 && div()[0].firstChild.nodeName === "TABLE"
      && div()[1].textContent === "typed" && !d.querySelector("div[align] div[align]"), body(win));
    oneStep("typing beside", win, before);
  });

  await step("a right-aligned line that is not of the window", async () => {
    // what the mail program and others write; the table itself says nothing of its place
    const side = (win) => csEval(win, "const t = document.querySelector('table').getBoundingClientRect(), p = document.querySelector('p').getBoundingClientRect(); "
      + "return Math.abs(t.right - p.right) < 2 ? 'right' : Math.abs(t.left - p.left) < 2 ? 'left' : Math.abs(t.left + t.right - p.left - p.right) < 4 ? 'center' : 'between';");
    const ZERO = TABLE.replace("width: 300px;", "width: 300px; margin: 0pt;");
    const inside = (html) => `<p>before</p><div align="right">${html}</div><p>after</p>`;
    const ROW = "pick(0); tab('layout'); click('tableWinInsertBelow');", TO = (key) => `tab('size'); click('tableWinAlign${key}');`;
    for (const [name, message, code, want, words] of [
      ["the table alone, a row added", inside(TABLE), ROW, "right", ""],
      ["the table alone, margins of 0, a row added", inside(ZERO), ROW, "right", ""],
      ["words and a table, a row added", inside(`Regards ${TABLE}the end<br>`), ROW, "right", "Regards |the end"],
      ["the table alone, moved to the left", inside(TABLE), TO("Left"), "left", ""],
      ["words and a table, moved to the centre", inside(`Regards ${TABLE}the end<br>`), TO("Center"), "center", "Regards |the end"],
    ]) {
      const win = await fixture(message), before = body(win), was = await side(win);
      const view = await openWindow(win);
      await press(view, code);
      await okay(view);
      await sleep(200);
      const table = editorDoc(win).querySelector("table"), now = await side(win);
      t.ok(`right-aligned line, ${name}: from the right to the ${want}`, was === "right" && now === want && table.rows.length === (code === ROW ? 3 : 2)
        && (table.parentNode === editorDoc(win).body) === (want !== "right"), { was, now, html: body(win) });
      t.ok(`right-aligned line, ${name}: the words stay on the right`, [...editorDoc(win).querySelectorAll('div[align="right"]')].filter((e) => !e.querySelector("table"))
        .map((e) => e.textContent).join("|") === words, body(win));
      oneStep("right-aligned line, " + name, win, before);
      await closeEverything();
    }
  });

  await step("where a table of another program stands", async () => {
    const PLACES = "tab('size'); await rest(); return ['Left', 'Center', 'Right'].filter((k) => byKey('tableWinAlign' + k).getAttribute('aria-pressed') === 'true').join();";
    const OTHER = TABLE.replace(/ width: 300px;"/, ' width: 300px; margin-top: 3pt;"');
    for (const [name, message, want] of [
      ["in a right-aligned block", `<p>before</p><div align="right">${OTHER}</div><p>after</p>`, "Right"],
      ["in such a block with a style", `<p>before</p><div style="color: #333333" align="right">${OTHER}</div><p>after</p>`, "Right"],
      ["in a block that aligns its text only", `<p>before</p><div style="text-align: right">${OTHER}</div><p>after</p>`, "Left"],
      ["on the left inside it", `<p>before</p><div align="right">${TABLE.replace("300px;", "300px; margin: 0pt auto 0pt 0pt;")}</div><p>after</p>`, "Left"],
    ]) {
      const win = await fixture(message), before = body(win), view = await openWindow(win);
      const says = await inView(view, PLACES);
      t.ok(`a table ${name}: the window shows it there`, says === want, says);
      if (want === "Right") {
        await press(view, "tab('size'); click('tableWinAlignRight');");
        await okay(view);
        await sleep(200);
        t.ok(`a table ${name}: choosing the right changes nothing`, body(win) === before && !editorOf(win).canUndo, body(win));
      }
      await closeEverything();
    }
    // two in one block: a change of each leaves the block one block
    const right = TABLE.replace("300px;", "300px; margin: 0pt 0pt 0pt auto;");
    const win = await fixture(`<p>before</p><div align="right">${right}${right}</div><p>after</p>`), d = editorDoc(win);
    for (const i of [0, 1]) {
      d.defaultView.getSelection().collapse(d.querySelectorAll("table")[i].querySelector("td").firstChild, 0);
      const view = await openWindow(win);
      await press(view, "pick(0); tab('layout'); click('tableWinInsertBelow');");
      await okay(view);
      await sleep(200);
    }
    t.ok("two tables in one right-aligned block: no second block in it", d.querySelectorAll("div").length === 1 && [...d.querySelectorAll("table")].every((x) => x.rows.length === 3 && x.parentNode.nodeName === "DIV"), body(win));
  });

  await step("a table on the right is deleted by the keyboard", async () => {
    const right = TABLE.replace("300px;", "300px; margin: 0pt 0pt 0pt auto; text-align: left;");
    for (const [name, inside, key, want] of [["Delete", right, "Delete", "<p>before</p><br><p>after</p>"], ["Backspace", right, "Backspace", "<p>before</p><br><p>after</p>"],
      ["Delete beside words", "words " + right, "Delete", null]]) {
      const win = await fixture(`<p>before</p><div align="right">${inside}</div><p>after</p>`), d = editorDoc(win), before = body(win);
      const table = d.querySelector("table"), at = [...table.parentNode.childNodes].indexOf(table);
      d.defaultView.focus();
      d.defaultView.getSelection().setBaseAndExtent(table.parentNode, at, table.parentNode, at + 1);
      pressKey(win, key);
      await sleep(200);
      if (want) t.ok(`${name}: no empty right-aligned line is left`, body(win) === want, body(win));
      else t.ok(`${name}: the words stay on the right`, d.querySelector("div[align]")?.textContent.trim() === "words" && !d.querySelector("table"), body(win));
      oneStep(name, win, before);
    }
  });

  await step("new-table takes a font the message names", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p>before</p><p style=\"font-family: Georgia, serif; font-size: 10pt\"><br></p><p>after</p>";
    clearUndo(win);
    d.defaultView.getSelection().collapse(d.querySelectorAll("p")[1], 0);
    const { font } = await csEval(win, "return CS.tableWin.send({cs: 'tableWin.read', fresh: true})");
    t.ok("the font of the place is read as it is named", /^Georgia/.test(font.family) && font.sizePt === 10, font);
    d.defaultView.getSelection().collapse(d.querySelector("p").firstChild, 0);
    const other = await csEval(win, "return CS.tableWin.send({cs: 'tableWin.read', fresh: true})");
    t.ok("no font named: none is read", other.font.family === null && other.font.sizePt === null, other.font);
  });

  await step("saved-table", async () => {
    const win = await fixture(MESSAGE);
    const before = body(win);
    const view = await openWindow(win);
    // saved tables of an earlier run go
    await inView(view, "await content.wrappedJSObject.browser.storage.local.remove('tableModels');");
    await sleep(500);
    await press(view, "tab('styles'); d.getElementById('model-text').checked = true; d.getElementById('model-name').value = 'e2e'; click('tableWinModelSave');");
    await waitFor(() => inView(view, "return [...d.getElementById('models').options].some((o) => o.textContent === 'e2e');"), "the saved table", 8000, 100);
    t.ok("saved-table: saving leaves the message as it is", body(win) === before, sdiff(body(win), before));
    await press(view, "choose('models', [...d.getElementById('models').options].find((o) => o.textContent === 'e2e').value); "
      + "await rest(); click('tableWinModelInsert');");
    await waitFor(() => editorDoc(win).querySelectorAll("table").length === 2, "the second table", 10000, 50);
    await sleep(300);
    exact("saved-table", body(win));
    oneStep("saved-table", win, before);
    // the window still serves the first table
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    await okay(view);
    await sleep(200);
    const found = [...editorDoc(win).querySelectorAll("table")].map((x) => x.outerHTML.includes("background-color"));
    t.ok("saved-table: OK afterwards changes the first table", found[0] === true && found[1] === false, found);
    eml.push(await sendLaterTo(win, "tablewin-saved-table"));
  });

  await step("new-table", async () => {
    // An odd and an even line width: the message gets narrower by one pixel of the screen where needed.
    // Not the window by 1 px: at 150 % its line can go 857, 859, 859, 861 and never be even.
    for (const [odd, name] of [[1, "new-table"], [0, "new-table, even width"]]) {
      const win = await freshWin();
      const d = editorDoc(win);
      d.body.innerHTML = "<p>before</p><p><br></p><p>after</p>";
      clearUndo(win);
      d.defaultView.getSelection().collapse(d.querySelectorAll("p")[1], 0);
      win.focus();
      // the table takes the width of a line of this window
      const lineNow = async () => Math.round((await csEval(win, "return CS.tableWin.send({cs: 'tableWin.read', fresh: true})")).lineWidthPx);
      const frame = d.defaultView.browsingContext.embedderElement;
      let line = await lineNow();
      for (let i = 1; i <= 8 && line % 2 !== odd; i++) {
        frame.style.marginInlineEnd = `${i / win.devicePixelRatio}px`;
        await sleep(300);
        line = await lineNow();
      }
      t.ok(`${name}: the line is ${odd ? "odd" : "even"}`, line % 2 === odd, line);
      const before = body(win);
      const view = await openWindow(win, { fresh: true });
      await inView(view, "type('new-rows', '2'); type('new-cols', '2'); await rest(); content.setTimeout(() => d.getElementById('insert').click(), 0);");
      await waitFor(() => d.querySelector("table"), "the new table", 15000, 50);
      await waitFor(() => !tableViews().includes(view), "the window to close", 10000, 50);
      await sleep(200);
      t.ok(`${name}: the message, exact`, body(win) === newTable(line), sdiff(body(win), newTable(line)));
      oneStep(name, win, before);
      eml.push(await sendLaterTo(win, odd ? "tablewin-new-table" : "tablewin-new-table-even"));
      await closeEverything();
    }
  });

  await step("new table with a window open", async () => {
    const win = await fixture(MESSAGE);
    const view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    await csEval(win, "return CS.commands.run('table.window', {fresh: true})");
    const said = await waitFor(async () => { const p = await page(view); return p.notice && p; }, "the window to say something", 8000, 100);
    t.ok("new table, window open: with changes the window says that they come first", /changes first/.test(said.notice) && said.cells.length === 6 && tableViews().length === 1, said);
    await inView(view, "const b = d.getElementById('apply'); content.setTimeout(() => b.click(), 0);");
    await waitFor(async () => (await page(view)).apply, "the window to be done", 10000, 50);
    const d = editorDoc(win);
    win.focus();
    d.defaultView.getSelection().collapse(d.querySelectorAll("p")[1].firstChild, 5);
    await csEval(win, "return CS.commands.run('table.window', {fresh: true})");
    await waitFor(() => inView(view, "return shown(d.getElementById('new-rows'));"), "the new-table form", 8000, 100);
    await inView(view, "type('new-rows', '2'); type('new-cols', '2'); await rest(); content.setTimeout(() => d.getElementById('insert').click(), 0);");
    await waitFor(() => d.querySelectorAll("table").length === 2, "the new table", 15000, 50);
    t.ok("new table, window open: it goes in after the paragraph of the caret", d.querySelectorAll("p")[1].nextElementSibling?.nodeName === "TABLE", body(win).slice(-400));
  });

  await step("Table properties with the new-table window open", async () => {
    const win = await fixture(MESSAGE);
    const d = editorDoc(win);
    const into = (node, at) => {
      win.focus();
      d.defaultView.getSelection().collapse(node, at);
    };
    const paragraph = () => into(d.querySelector("p").firstChild, 1);
    const cell = () => into(d.querySelector("td").firstChild, 1);
    const formShown = (view) => waitFor(() => inView(view, "return shown(d.getElementById('new-rows'));"), "the new-table form", 8000, 100);
    paragraph();
    const view = await openWindow(win, { fresh: true });
    await formShown(view);
    cell();
    await csEval(win, "return CS.commands.run('table.window')");
    const took = await waitFor(async () => { const p = await page(view); return p.cells.length === 6 && p; }, "the table at the caret", 8000, 100)
      .catch(() => page(view));
    t.ok("new-table window, caret in a table: Table properties shows that table", took.cells.length === 6 && tableViews().length === 1, took);
    paragraph();
    await csEval(win, "return CS.commands.run('table.window', {fresh: true})");
    await formShown(view);
    // no Enter: that would insert the table
    await inView(view, "for (const id of ['new-rows', 'new-cols']) { const e = d.getElementById(id); e.focus(); e.value = '1'; "
      + "for (const kind of ['input', 'change']) e.dispatchEvent(new content.Event(kind, {bubbles: true})); } await rest();");
    const one = await inView(view, "return d.querySelector('.new .size').textContent;");
    t.ok("new table of one cell: row and column are said as one", one === "1 row, 1 column", one);
    cell();
    await csEval(win, "return CS.commands.run('table.window')");
    const said = await waitFor(async () => { const p = await page(view); return p.notice && p; }, "the window to say something", 8000, 100)
      .catch(() => page(view));
    const kept = await inView(view, "return {shown: shown(d.getElementById('new-rows')), rows: d.getElementById('new-rows').value, cols: d.getElementById('new-cols').value};");
    t.ok("new-table window with numbers typed: a sentence, and nothing is lost",
      /set up is still here/.test(said.notice) && kept.shown && kept.rows === "1" && kept.cols === "1", { said, kept });
  });

  await step("Table properties with the window open on another table", async () => {
    const second = TABLE.replace(/>([abc])([12])</g, ">$1$2-second<");
    const win = await fixture(MESSAGE + second);
    const d = editorDoc(win), view = await openWindow(win);
    const into = (n) => {
      win.focus();
      d.defaultView.getSelection().collapse(d.querySelectorAll("table")[n].querySelector("td").firstChild, 1);
    };
    const properties = () => csEval(win, "return CS.commands.run('table.window')");
    const holds = (p) => p.cells.join(" ").includes("-second");
    const before = body(win);
    into(1);
    await properties();
    const took = await waitFor(async () => { const p = await page(view); return holds(p) && p; }, "the other table", 8000, 100)
      .catch(() => page(view));
    t.ok("window on a table, unchanged, caret in another: Table properties shows that table",
      holds(took) && tableViews().length === 1 && body(win) === before, took);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    into(0);
    await properties();
    const said = await waitFor(async () => { const p = await page(view); return p.notice && p; }, "the window to say something", 8000, 100)
      .catch(() => page(view));
    t.ok("window with a change not applied, caret in another table: it keeps its table and says so",
      holds(said) && /another table/.test(said.notice) && body(win) === before, said);
    await inView(view, "const b = d.getElementById('apply'); content.setTimeout(() => b.click(), 0);");
    await waitFor(() => body(win).includes("#ffcc00"), "the change", 10000, 50).catch(() => null);
    await sleep(200);
    const tables = d.querySelectorAll("table");
    t.ok("window with a change not applied: Apply then writes it, to the table it was made on",
      tables[1].innerHTML.includes("#ffcc00") && !tables[0].innerHTML.includes("#ffcc00"), body(win).slice(-600));
    // a value typed in a field and not yet taken is a change too
    await press(view, "pick(0); tab('cells'); const e = d.getElementById('shading-hex'); e.focus(); e.value = '#00aa55'; "
      + "e.dispatchEvent(new content.Event('input', {bubbles: true}));");
    into(0);
    await properties();
    await sleep(1500);
    const kept = await inView(view, "return d.getElementById('shading-hex').value;");
    t.ok("window with a value typed and not yet taken: it keeps its table and the value", holds(await page(view)) && kept === "#00aa55",
      { kept, page: await page(view) });
  });

  // the caret, or the start of the selection, as the text of its cell or paragraph and the offset
  const caretAtNow = (win) => {
    const s = editorDoc(win).defaultView.getSelection(), n = s.anchorNode, el = n.nodeType === 1 ? n : n.parentElement;
    return `${el.closest("td,p,li")?.textContent} ${s.anchorOffset} ${s.isCollapsed}`;
  };
  await step("caret after Apply", async () => {
    const win = await fixture(MESSAGE);
    const d = editorDoc(win), sel = d.defaultView.getSelection(), view = await openWindow(win);
    const shadeWith = async (color) => {
      await press(view, `pick(0); tab('cells'); type('shading-hex', '${color}');`);
      await inView(view, "const b = d.getElementById('apply'); content.setTimeout(() => b.click(), 0);");
      await waitFor(() => body(win).includes(color), "the change", 10000, 50);
      await sleep(200);
    };
    sel.collapse(d.querySelectorAll("p")[1].firstChild, 3);
    await shadeWith("#ffcc00");
    t.ok("caret after Apply: outside the table it stays", caretAtNow(win) === "after 3 true", caretAtNow(win));
    sel.setBaseAndExtent(d.querySelectorAll("p")[0].firstChild, 1, d.querySelectorAll("p")[0].firstChild, 4);
    await shadeWith("#00aa55");
    t.ok("caret after Apply: a selection outside the table stays", sel.toString() === "efo", sel.toString());
    sel.collapse(d.querySelectorAll("td")[4].firstChild, 1);
    await shadeWith("#3366ff");
    t.ok("caret after Apply: in a cell it stays in the cell", caretAtNow(win).startsWith("b2 "), caretAtNow(win));
  });

  await step("new table in a list item", async () => {
    const cases = [
      ["the text of an item", "<ul><li>one</li><li>two</li></ul><p>after</p>", (d) => [d.querySelector("li").firstChild, 2], "<ul><li>one{T}</li><li>two</li></ul><p>after</p>"],
      ["the first line of two", "<ol><li>one<br>more</li></ol><p>after</p>", (d) => [d.querySelector("li").firstChild, 1], "<ol><li>one<br>{T}more</li></ol><p>after</p>"],
      ["an item with a list in it", "<ul><li>one<ul><li>in</li></ul></li></ul><p>after</p>", (d) => [d.querySelector("li").firstChild, 1], "<ul><li>one{T}<ul><li>in</li></ul></li></ul><p>after</p>"],
      ["the inner item", "<ul><li>one<ul><li>in</li></ul></li></ul><p>after</p>", (d) => [d.querySelector("li li").firstChild, 1], "<ul><li>one<ul><li>in{T}</li></ul></li></ul><p>after</p>"],
      ["a paragraph of an item", "<ul><li><p>one</p></li></ul><p>after</p>", (d) => [d.querySelector("li p").firstChild, 1], "<ul><li><p>one</p>{T}</li></ul><p>after</p>"],
      ["an empty item", "<ul><li>one</li><li><br></li></ul><p>after</p>", (d) => [d.querySelectorAll("li")[1], 0], "<ul><li>one</li><li>{T}</li></ul><p>after</p>"],
    ];
    const NEW = '<table style="border-collapse: collapse; width: 100px;" width="100" cellspacing="0" cellpadding="0" border="0"><tbody><tr>' + CELL("new") + "</tr></tbody></table><p><br></p>";
    for (const [name, html, place, want] of cases) {
      const win = await fixture(html, "li");
      const d = editorDoc(win), before = body(win);
      d.defaultView.getSelection().collapse(...place(d));
      const r = await csEval(win, "return CS.tableWin.send(arg)", { cs: "tableWin.insert", token: null, html: NEW });
      const got = body(win).replace(NEW, "{T}");
      t.ok("new table in a list item, " + name, r.ok === true && got === want, [r.error, got]);
      oneStep("new table in a list item, " + name, win, before);
      if (name === "the text of an item") eml.push(await sendLaterTo(win, "tablewin-list-item"));
      await closeEverything();
    }
  });

  await step("an insert of another form", async () => {
    const win = await fixture(MESSAGE), before = body(win);
    const T1 = "<table><tbody><tr><td>x</td></tr></tbody></table>";
    for (const more of ["", "<p>tail</p>", "<p><br></p><div>more</div>", '<p class="a"><br></p>', "<p><br></p>" + T1, "text<p><br></p>"]) {
      const r = await csEval(win, "return CS.tableWin.send(arg)", { cs: "tableWin.insert", token: null, html: T1 + more });
      t.ok("an insert of another form is refused: " + more, r.ok === false && r.error === "not-applied" && body(win) === before, r);
    }
  });

  await step("hidden rows", async () => {
    const hidden = '<tr style="display: none;"><td class="x1" data-k="1">hidden  one<o:p></o:p></td><td style="mso-number-format: General;">two</td></tr>';
    const win = await fixture('<table border="1"><tbody><tr><td>a</td><td>b</td></tr>' + hidden + "<tr><td>c</td><td>d</td></tr></tbody></table><p><br></p>");
    const was = editorDoc(win).querySelectorAll("tr")[1].outerHTML;
    const view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00'); await rest(); tab('layout'); click('tableWinInsertBelow');");
    await okay(view);
    await sleep(200);
    const rows = [...editorDoc(win).querySelectorAll("tr")];
    const now = rows.find((r) => r.style.display === "none");
    t.ok("hidden rows: the row is kept byte-equal", !!now && now.outerHTML === was, [was, now?.outerHTML]);
    t.ok("hidden rows: the other rows changed", rows.length === 4 && /ffcc00|rgb\(255, 204, 0\)/.test(body(win)), body(win));
  });

  await step("a cell that is not touched", async () => {
    const shade = async (win, color) => {
      const view = await openWindow(win);
      await press(view, `pick(0); tab('cells'); type('shading-hex', '${color}');`);
      await inView(view, "const b = d.getElementById('apply'); content.setTimeout(() => b.click(), 0);");
      await waitFor(async () => { const p = await page(view); return p.notice && p; }, "the window to say something", 10000, 100);
      const said = (await page(view)).notice;
      await inView(view, "content.setTimeout(() => d.getElementById('cancel').click(), 0);");
      await sleep(400);
      return said;
    };
    const types = ["png", "svg+xml", "avif", "x-icon", "tiff", "bmp", "webp"];
    const inner = types.map((x) => `<img src="data:image/${x};base64,AAAABGZ0eXA=" alt="${x}" width="10" height="10">`).join("")
      + '<p>lines</p><pre></pre><form><input type="checkbox" checked="checked"> done</form><select><option>one</option></select>';
    const win = await fixture(MESSAGE.replace("b1<", inner + "<"));
    const cell = () => editorDoc(win).querySelectorAll("td")[1];
    cell().querySelector("pre").textContent = "\n\n\n\n\n\ncode";
    clearUndo(win);
    const was = cell().cloneNode(true);
    for (const color of ["#ffcc00", "#00aa55", "#3366ff"]) {
      const said = await shade(win, color);
      if (!said.includes("was changed")) throw new Error("the window says: " + said);
    }
    t.ok("not touched: pictures of every type, empty lines and controls are as they were after three applies",
      body(win).includes("#3366ff") && cell().isEqualNode(was), cell().outerHTML);
    // the data of these pictures is no picture: the check before sending would stop the message
    const sendCheck = async (value) => {
      const view = await backgroundPage();
      await inView(view, `await content.wrappedJSObject.browser.storage.local.set(Cu.cloneInto({settings: {sendCheck: "${value}"}}, content));`);
    };
    await sendCheck("off");
    let stored;
    try {
      stored = await IOUtils.readUTF8(await sendLaterTo(win, "tablewin-untouched"));
    } finally {
      await sendCheck("on");
    }
    t.ok("not touched: the stored message has every picture", types.every((x) => stored.includes(`image/${x}`))
      && (stored.match(/cid:/g) ?? []).length === types.length, (stored.match(/^Content-Type.*/gm) ?? []).join(" "));
    for (const [html, word] of [['<img src="javascript:x()" alt="Site plan">', "Site plan"], ["<svg><circle r=\"5\"></circle></svg>", "svg"],
      ['<form action="https://example.org/">f</form>', "form"], ['<object data="x">text</object>', "object"]]) {
      const other = await fixture(MESSAGE.replace("b1<", html + "<")), before = body(other);
      const said = await shade(other, "#ffcc00");
      t.ok("not touched: refused and named, " + word, said.includes(word) && body(other) === before, [said, sdiff(body(other), before)]);
    }
    // without the template the parser loses the last row of this table
    const broken = await fixture("<table><tbody><tr><td>k0</td><td><math><mtext><table><mglyph><style>s</style></mglyph></table></mtext></math>k1</td></tr>"
      + "<tr><td><template><b>x</b></template>k2</td><td>k3</td></tr></tbody></table><p>after</p>"), whole = body(broken);
    const why = await shade(broken, "#ffcc00");
    t.ok("not touched: a table with broken HTML is refused with the reason", why.includes("cannot be checked") && body(broken) === whole, [why, whole, sdiff(body(broken), whole)]);
  });

  await step("hostile table", async () => {
    const win = await fixture('<table onclick="x()"><tbody><tr onmouseover="x()"><td onfocus="x()"><a href="javascript:x()">k0</a></td>'
      + '<td><img src="x-none:1" onerror="x()">k1<iframe src="about:blank"></iframe></td></tr></tbody></table><p><br></p>');
    const view = await openWindow(win);
    await press(view, "pick(0); tab('layout'); click('tableWinInsertBelow');");
    await okay(view);
    await sleep(300);
    const out = body(win);
    t.ok("hostile table: nothing active is left after Apply", !/ on[a-z]+=|javascript:|<iframe|<script/i.test(out), out);
    t.ok("hostile table: the text stays", /k0/.test(out) && /k1/.test(out) && editorDoc(win).querySelectorAll("tr").length === 2, out);
    // a mark of a quote or a signature would make the writer's own table a part of others
    const marked = await csEval(win, "const read = CS.tableWin.send({cs: 'tableWin.read'}); return CS.tableWin.send({cs: 'tableWin.apply', token: read.token, "
      + "html: read.table.replace('k1', '<blockquote type=\"cite\">k1</blockquote><p class=\"moz-signature x\">k2</p>')});");
    const kept = body(win);
    t.ok("hostile table: marks of a quote and a signature go, their text stays", !marked.error && /<blockquote>k1<\/blockquote><p class="x">k2<\/p>/.test(kept)
      && !/type="?cite|moz-signature/.test(kept), [marked.error, kept]);
  });

  await step("changed meanwhile", async () => {
    const win = await fixture(MESSAGE);
    const view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    const d = editorDoc(win), cell = d.querySelectorAll("td")[5];
    win.focus();
    d.defaultView.getSelection().collapse(cell.firstChild, 2);
    typeText(win, "X");
    await sleep(200);
    const typed = body(win);
    await inView(view, "const b = d.getElementById('apply'); content.setTimeout(() => b.click(), 0);");
    const asked = await waitFor(async () => (await page(view)).question, "the question", 10000, 100);
    t.ok("changed meanwhile: the window asks, the message is not written", body(win) === typed && /changed/i.test(asked), [asked, sdiff(body(win), typed)]);
    await inView(view, "content.setTimeout(() => byKey('tableWinApplyToNew').click(), 0);");
    await waitFor(() => /ffcc00|rgb\(255, 204, 0\)/.test(body(win)), "the change on the new table", 10000, 50);
    t.ok("changed meanwhile: apply to the new table keeps what was typed", /c2X/.test(body(win)), body(win));
  });

  await step("table gone", async () => {
    const win = await fixture(MESSAGE);
    const view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    const d = editorDoc(win), range = d.createRange();
    range.selectNode(d.querySelector("table"));
    d.defaultView.getSelection().removeAllRanges();
    d.defaultView.getSelection().addRange(range);
    win.focus();
    win.goDoCommand("cmd_delete");
    await waitFor(() => !d.querySelector("table"), "the table to be deleted", 5000, 50);
    const left = body(win);
    const seen = await waitFor(async () => { const p = await page(view); return p.notice && p; }, "the window to hear of it", 8000, 100);
    t.ok("table gone: the window says so and has nothing to apply to", seen.apply === true && seen.notice.length > 0, seen);
    t.note("table gone says: " + seen.notice);
    t.ok("table gone: the message is not written", body(win) === left, sdiff(body(win), left));
  });

  await step("undone in the message", async () => {
    const win = await fixture(MESSAGE);
    const before = body(win);
    const view = await openWindow(win);
    const applyIt = async () => {
      await inView(view, "const b = d.getElementById('apply'); if (b.disabled) throw new Error('Apply is disabled'); content.setTimeout(() => b.click(), 0);");
      await waitFor(async () => (await page(view)).apply, "the window to be done", 10000, 50);
      await sleep(200);
    };
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    await applyIt();
    const first = body(win);
    win.focus();
    cmd(win, "cmd_undo");
    const said = await waitFor(async () => { const p = await page(view); return !p.apply && p; }, "Apply to be on again", 8000, 100);
    t.ok("undone in the message: the window says that the table changed", /changed/.test(said.notice), said);
    t.ok("undone in the message: the message is as it was", body(win) === before, sdiff(body(win), before));
    await press(view, "pick(4); type('shading-hex', '#00aa55');");
    await applyIt();
    const both = body(win);
    t.ok("undone in the message: Apply writes both changes", /ffcc00/.test(both) && /00aa55/.test(both), both);
    win.focus();
    cmd(win, "cmd_undo");
    await sleep(300);
    cmd(win, "cmd_redo");
    await waitFor(async () => { const p = await page(view); return p.apply && !p.notice; }, "nothing to apply after the redo", 8000, 100);
    t.ok("undone in the message: a redo gives the applied state again", body(win) === both && both !== first, sdiff(body(win), both));
  });

  await step("deleted and undone", async () => {
    const win = await fixture(MESSAGE);
    const before = body(win);
    const view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    const d = editorDoc(win), range = d.createRange();
    range.selectNode(d.querySelector("table"));
    d.defaultView.getSelection().removeAllRanges();
    d.defaultView.getSelection().addRange(range);
    win.focus();
    win.goDoCommand("cmd_delete");
    await waitFor(async () => (await page(view)).apply, "Apply to be off", 8000, 100);
    cmd(win, "cmd_undo");
    const p = await waitFor(async () => { const q = await page(view); return !q.apply && q; }, "Apply to be on again", 8000, 100);
    t.ok("deleted and undone: the table is back and the window says so", body(win) === before && p.notice.length > 0, [p.notice, sdiff(body(win), before)]);
    await okay(view);
    t.ok("deleted and undone: OK changes it", /ffcc00/.test(body(win)) && editorDoc(win).querySelectorAll("table").length === 1, body(win));
  });

  await step("states of a table", async () => {
    // sent before the window can have heard of the undo
    const win = await fixture(MESSAGE);
    const r = await csEval(win, "const read = CS.tableWin.send({cs: 'tableWin.read'}); "
      + "const one = CS.tableWin.send({cs: 'tableWin.apply', token: read.token, html: read.table.replace('a1', 'A1')}); document.execCommand('undo'); "
      + "const html = read.table.replace('b1', 'B1'); const two = CS.tableWin.send({cs: 'tableWin.apply', token: one.token, html}); "
      + "const again = CS.tableWin.send({cs: 'tableWin.read', token: one.token}); return {one: one.ok, two, was: again.was === read.token, same: again.table === read.table};");
    t.ok("states of a table: an apply on an undone state is not written and the read names the state", r.one && r.two.error === "changed" && r.was && r.same
      && body(win) === MESSAGE, [r, sdiff(body(win), MESSAGE)]);
    // a command on a selection that holds the table puts equal nodes in its place
    const other = await fixture(MESSAGE);
    const o = await csEval(other, "const read = CS.tableWin.send({cs: 'tableWin.read'}); const old = document.querySelector('table'); "
      + "CS.door.replace([document.querySelector('p'), old], (view) => { view.querySelector('p').className = 'x'; }); "
      + "const fresh = document.querySelector('table') !== old; return {fresh, r: CS.tableWin.send({cs: 'tableWin.apply', token: read.token, html: read.table.replace('a1', 'A1')})};");
    t.ok("states of a table: found by place and HTML when the nodes are others", o.fresh && o.r.ok === true && body(other) === MESSAGE.replace("a1", "A1").replace("<p>", '<p class="x">'), [o, body(other)]);
  });

  await step("the same table twice", async () => {
    // one deleted: the other stands at its place with the same HTML and is not taken for it
    const win = await fixture(`${TABLE}${TABLE}<p>after</p>`);
    const d = editorDoc(win), view = await openWindow(win);
    await press(view, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    const range = d.createRange();
    range.selectNode(d.querySelector("table"));
    d.defaultView.getSelection().removeAllRanges();
    d.defaultView.getSelection().addRange(range);
    win.focus();
    win.goDoCommand("cmd_delete");
    await waitFor(() => d.querySelectorAll("table").length === 1, "one table to go", 5000, 50);
    const left = body(win);
    const p = await waitFor(async () => { const q = await page(view); return q.apply && q; }, "Apply to be off", 8000, 100);
    t.ok("the same table twice: the other one is not taken for it", p.notice.length > 0 && body(win) === left, [p, body(win)]);
  });

  await step("quoted table", async () => {
    const win = await freshWin({ reply: true });
    const d = editorDoc(win);
    const cell = d.querySelector("blockquote[type=cite] td");
    t.ok("quoted table: the reply has one", !!cell, body(win).slice(0, 300));
    d.defaultView.getSelection().collapse(cell, 0);
    win.focus();
    const before = body(win);
    const read = await csEval(win, "return CS.tableWin.send({cs: 'tableWin.read'})");
    t.ok("quoted table: refused as quoted text", read.ok === false && read.error === "fence", read);
    t.ok("quoted table: the menu has no table properties", (await csEval(win, "return CS.tableWin.at()")).inTable === false);
    const view = await openWindow(win);
    const p = await page(view);
    t.ok("quoted table: the window says why and shows no table", p.cells.length === 0 && p.notice.length > 0, p);
    t.note("quoted table says: " + p.notice);
    t.ok("quoted table: the message is as it was", body(win) === before, sdiff(body(win), before));
  });

  await step("two compose windows", async () => {
    const first = await fixture(MESSAGE);
    const one = await openWindow(first);
    const second = await openCompose();
    await commandsReady(second);
    const d2 = editorDoc(second);
    d2.body.innerHTML = MESSAGE.replace(/a1/, "z9");
    clearUndo(second);
    d2.defaultView.getSelection().collapse(d2.querySelector("td"), 0);
    second.focus();
    const two = await openWindow(second);
    t.ok("two windows: one table window each", tableViews().length === 2 && (await page(one)).cells[0] === "a1" && (await page(two)).cells[0] === "z9",
      [tableViews().length, (await page(one)).cells, (await page(two)).cells]);
    await csEval(first, "return CS.commands.run('table.window')");
    await sleep(1500);
    t.ok("two windows: a second call opens no further window", tableViews().length === 2, tableViews().length);
    t.ok("two windows: the second call brings the window to the front", Services.focus.activeWindow === chromeOf(one),
      Services.focus.activeWindow?.document.title);
    const h2 = body(second);
    await press(one, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    await okay(one);
    await sleep(200);
    t.ok("two windows: Apply changes its own message only", /ffcc00|rgb\(255, 204, 0\)/.test(body(first)) && body(second) === h2, sdiff(body(second), h2));
  });

  await step("compose window closed", async () => {
    const win = await fixture(MESSAGE);
    const view = await openWindow(win);
    closeNoSave(win);
    await waitFor(() => !tableViews().includes(view), "the table window to close with it", 10000, 50).catch(() => null);
    t.ok("compose closed: a window without changes closes", !tableViews().includes(view), tableViews().length);
    const other = await fixture(MESSAGE);
    const dirty = await openWindow(other);
    await press(dirty, "pick(0); tab('cells'); type('shading-hex', '#ffcc00');");
    closeNoSave(other);
    await sleep(1500);
    const stays = tableViews().includes(dirty);
    const p = stays ? await page(dirty) : null;
    t.ok("compose closed: a window with unapplied changes stays and says so", stays && p.notice.length > 0 && p.apply === true, p);
    t.note("compose closed says: " + p?.notice);
  });

  // The address the mail program writes for a picture: its file name as a parameter, percent encoded.
  await step("a picture named by the mail program", async () => {
    const NAMED = "data:image/png;filename=%CE%B5%20(1).png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
    const win = await fixture(MESSAGE.replace(">a1<", `><img src="${NAMED}" width="4" height="3"><`));
    const view = await openWindow(win);
    await press(view, "pick(1); tab('cells'); type('shading-hex', '#ffcc00');");
    await okay(view);
    await sleep(200);
    const got = editorDoc(win).querySelector("td img")?.getAttribute("src");
    t.ok("named picture: unchanged by the table window", got === NAMED && /background-color/.test(body(win)), String(got).slice(0, 80));
  });

  await step("selected cells, the foot and the sort form", async () => {
    const win = await fixture(MESSAGE);
    const d = editorDoc(win);
    // a block of cells as the editor selects it by a drag: one range for each cell of it
    const selection = d.defaultView.getSelection();
    selection.removeAllRanges();
    for (const td of [1, 2, 4, 5].map((i) => d.querySelectorAll("td")[i])) {
      const range = d.createRange();
      range.selectNode(td);
      selection.addRange(range);
    }
    await sleep(100);
    const view = await openWindow(win);
    const got = await inView(view, "return {selected: cells().filter((c) => c.getAttribute('aria-selected') === 'true').map((c) => c.textContent), "
      + "stop: [...d.querySelectorAll('.foot button')].filter((b) => shown(b) && b.tabIndex === 0).map((b) => b.id), "
      + "undo: d.getElementById('undo').title, redo: d.getElementById('redo').title};");
    t.ok("several selected cells: all selected in the window", got.selected.join() === "b1,c1,b2,c2", got.selected);
    t.ok("after loading: the foot's Tab stop is OK", got.stop.join() === "ok", got.stop);
    t.ok("undo and redo name their keys", /Ctrl\+Z/.test(got.undo) && /Ctrl\+Y/.test(got.redo), got);

    // Escape and Enter while a list of the sort form is open belong to the list.
    await press(view, "d.getElementById('sort').click();");
    const chrome = view.xulBrowser.ownerDocument.defaultView;
    const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
    const key = (name, keyCode, mods = {}) => {
      if (!tip.beginInputTransaction(chrome, () => true)) throw new Error("no input transaction");
      const event = new chrome.KeyboardEvent("", { key: name, code: name, keyCode, ...mods });
      tip.keydown(event);
      tip.keyup(event);
    };
    const popup = () => [...chrome.document.querySelectorAll("menupopup")].find((p) => p.state === "open");
    const form = () => inView(view, "return {form: !!d.querySelector('[role=dialog]'), focus: d.activeElement && d.activeElement.id, "
      + "value: d.getElementById('sort-direction-1') && d.getElementById('sort-direction-1').value};");
    for (const [name, keyCode] of [["Escape", 27], ["Enter", 13]]) {
      await press(view, "d.getElementById('sort-direction-1').focus();");
      chrome.focus();
      view.xulBrowser.focus();
      await inView(view, "const e = d.getElementById('sort-direction-1'); d.notifyUserGestureActivation(); e.showPicker();").catch((e) => t.note(String(e)));
      const opened = await waitFor(popup, "the drop-down list", 5000, 50).catch(() => null);
      t.ok(`${name}: the list is open`, !!opened, await form());
      if (!opened) continue;
      key(name, keyCode);
      await sleep(600);
      const after = await form();
      t.ok(`${name} in an open list: the list closes, the form stays`, !popup() && after.form, [after, !!popup()]);
    }
    await press(view, "d.getElementById('sort-cancel').click();");

    const fill = await inView(view, "return content.getComputedStyle(cells()[1]).backgroundImage;");
    t.ok("a selected cell that is not hidden is tinted, not hatched", /linear-gradient/.test(fill) && !/repeating/.test(fill), fill);
    const size = async (width, height) => {
      for (let i = 0; i < 3; i++) {
        const [w, h] = await inView(view, "return [content.innerWidth, content.innerHeight];");
        if (Math.abs(w - width) <= 1 && Math.abs(h - height) <= 1) break;
        chrome.top.resizeBy(width - w, height - h);
        await sleep(500);
      }
      return inView(view, "d.getElementById('tab-cells').click(); await rest(); const r = (e) => e.getBoundingClientRect(); "
        + "const lines = [...d.querySelectorAll('.swatches')].filter(shown).map((row) => new Set([...row.querySelectorAll('button')]"
        + ".filter((b) => b.offsetParent).map((b) => Math.round(r(b).top))).size); "
        + "const m = d.querySelector('main'); return {view: " + VIEW_SIZE + ", lines, "
        + "forControls: Math.round(r(m).top + m.clientHeight - r(d.querySelector('.controls')).top), "
        + "foot: Math.round(r(d.querySelector('.foot')).bottom)};");
    };
    const large = await size(900, 640);
    t.ok("900 x 640: no swatch wraps alone", large.lines.length > 0 && large.lines.every((n) => n === 1), large);
    const small = await size(480, 360);
    t.note("480 x 360: " + JSON.stringify(small));
    t.ok("480 x 360: the foot is in sight and more than a third of the height is for the controls",
      small.foot <= small.view[1] && small.forControls > small.view[1] / 3, small);
  });

  await step("cells chosen apart", async () => {
    const win = await fixture(MESSAGE);
    const d = editorDoc(win);
    const selection = d.defaultView.getSelection();
    selection.removeAllRanges();
    for (const td of [d.querySelectorAll("td")[0], d.querySelectorAll("td")[5]]) {
      const range = d.createRange();
      range.selectNode(td);
      selection.addRange(range);
    }
    await sleep(100);
    const before = body(win);
    const view = await openWindow(win);
    const marked = () => inView(view, "return cells().filter((c) => c.getAttribute('aria-selected') === 'true').map((c) => c.textContent);");
    const got = await marked(), said = await page(view);
    t.ok("cells apart: only the chosen cells are marked", got.join() === "a1,c2", got);
    t.ok("cells apart: the window says before any action what takes the whole block",
      /whole block|όλο το ορθογώνιο/.test(said.notice), said.notice);
    await press(view, "tab('cells'); type('shading-hex', '#ffcc00');");
    await okay(view);
    await sleep(200);
    const filled = [...d.querySelectorAll("td")].filter((c) => c.style.backgroundColor).map((c) => c.textContent);
    t.ok("cells apart: shading goes on the chosen cells only", filled.join() === "a1,c2", filled);
    oneStep("cells apart", win, before);
  });

  await step("cells chosen apart, 300 % text in Greek", async () => {
    const win = await fixture(MESSAGE);
    await csEval(win, "await browser.storage.local.set({settings: {language: 'el'}})");
    try {
      const d = editorDoc(win), selection = d.defaultView.getSelection();
      selection.removeAllRanges();
      for (const td of [d.querySelectorAll("td")[0], d.querySelectorAll("td")[5]]) {
        const range = d.createRange();
        range.selectNode(td);
        selection.addRange(range);
      }
      await sleep(100);
      const view = await openWindow(win);
      view.xulBrowser.browsingContext.textZoom = 3;
      await sleep(900);
      const seen = await inView(view, "return {view: " + VIEW_SIZE + "[1], lang: d.documentElement.lang, main: d.querySelector('main').clientHeight, "
        + "note: Math.round(d.getElementById('notice').getBoundingClientRect().height)};");
      // a small window: the header and the foot stay, what does not fit scrolls between them
      const top = view.xulBrowser.ownerDocument.defaultView.top, was = [top.outerWidth, top.outerHeight];
      top.resizeTo(700, 450);
      await sleep(900);
      const small = await inView(view, "const r = (e) => e.getBoundingClientRect(); const tab = d.querySelector('[role=tab]'); d.activeElement?.blur(); tab.focus(); "
        + "await new Promise((x) => content.setTimeout(x, 150)); return {view: " + VIEW_SIZE + "[1], page: d.documentElement.scrollHeight, "
        + "tab: [Math.round(r(tab).top - r(d.querySelector('header')).bottom), Math.round(r(tab).bottom)], foot: Math.round(r(d.querySelector('.foot')).bottom)};");
      // the table stays in view whatever has the keyboard, and does not cover it
      const kept = [];
      for (const [zoom, w, h] of [[3, 700, 600], [2, 700, 600], [3, 900, 640], [3, 820, 560], [3, 560, 700]]) {
        top.resizeTo(w, h);
        view.xulBrowser.browsingContext.textZoom = zoom;
        await sleep(900);
        kept.push([zoom, w, h, await inView(view, "const box = d.querySelector('.preview'), out = []; let least = Infinity, count = 0; d.activeElement?.blur(); "
          + "const drawn = () => new Promise((x) => content.requestAnimationFrame(() => content.requestAnimationFrame(x))); "
          + "for (const t of d.querySelectorAll('[role=tab]')) { t.click(); await drawn(); "
          + "for (const e of d.querySelectorAll('.controls button, .controls input, .controls select')) { if (e.disabled || !e.getClientRects().length) continue; "
          + "count += 1; e.focus(); await drawn(); const r = e.getBoundingClientRect(), p = box.getBoundingClientRect(); "
          + "const hit = d.elementFromPoint(r.left + Math.min(8, r.width / 2), r.top + Math.min(8, r.height / 2)); "
          + "if (!hit || !(hit === e || e.contains(hit) || hit.contains(e))) out.push(t.id + ' ' + (e.id || e.textContent)); "
          + "least = Math.min(least, Math.min(p.bottom, content.innerHeight) - Math.max(p.top, 0)); } } "
          + "d.querySelector('[role=tab]').click(); return {least: Math.round(least), view: content.innerHeight, count, out};")]);
      }
      t.ok("200 % and 300 % text: the table stays in view beside every control of every tab and covers none",
        kept.every(([, , , k]) => k.count > 40 && k.least >= k.view / 4 && k.out.length === 0), kept);
      top.resizeTo(...was);
      view.xulBrowser.browsingContext.textZoom = 1;
      t.note("300 % Greek, cells apart: " + JSON.stringify({ ...seen, small }));
      t.ok("300 % text, small window: a tab with the keyboard is below the header, the foot in sight without scrolling the window",
        seen.lang.startsWith("el") && small.page <= small.view + 1 && small.foot <= small.view + 1 && small.tab[0] >= -1 && small.tab[1] <= small.view, small);
      t.ok("300 % text: a long note leaves the tabs a usable height (a quarter of the window or more)", seen.main >= seen.view / 4, seen);
    } finally {
      await csEval(win, "await browser.storage.local.remove('settings')");
    }
  });

  // Two keys: the amounts as numbers from the largest on, equal ones by the name. The header row stays.
  await step("a sort", async () => {
    const row = ([name, amount]) => `<tr>${CELL(name)}${CELL(amount)}</tr>`;
    const table = (rows) => `<p>before</p>${TABLE.replace(/<tbody>.*<\/tbody>/, () => `<tbody>${rows.map(row).join("")}</tbody>`)}<p>after</p>`;
    const HEAD = ["name", "amount"], [a, b, c, d] = [["a", "9"], ["b", "10"], ["c", "10"], ["d", "100"]];
    const win = await fixture(table([HEAD, c, a, d, b]));
    const before = body(win), view = await openWindow(win);
    await press(view, "d.getElementById('sort').click();");
    await press(view, "choose('sort-column-1', '1'); choose('sort-type-1', 'number'); choose('sort-direction-1', 'desc'); "
      + "choose('sort-column-2', '0'); choose('sort-type-2', 'text'); choose('sort-direction-2', 'asc'); d.getElementById('sort-ok').click();");
    const want = [HEAD, d, b, c, a];
    const seen = await waitFor(async () => { const now = await page(view); return now.cells.join() === want.flat().join() ? now : null; }, "the sorted table", 8000, 50)
      .catch(() => page(view));
    t.ok("a sort: the window shows the new order and no form", seen.cells.join() === want.flat().join()
      && !(await inView(view, "return !!d.querySelector('[role=dialog]');")), seen);
    t.ok("a sort: the message is changed only by OK", body(win) === before && countUndo(win).n === 0, sdiff(body(win), before));
    await okay(view);
    await waitFor(() => body(win) !== before, "the change", 8000, 50).catch(() => null);
    t.ok("a sort: the rows in their order, all else as it was", body(win) === table(want), sdiff(body(win), table(want)));
    oneStep("a sort", win, before);
    eml.push(await sendLaterTo(win, "tablewin-sort"));
  });

  // A refusal of the sort: the form comes back with the reason and with what was chosen.
  await step("a sort that is refused", async () => {
    const rows = ["date", "12/31/2025", "01/02/2025"].map((text) => `<tr>${CELL(text)}${CELL("x")}</tr>`).join("");
    const dates = TABLE.replace(/<tbody>.*<\/tbody>/, () => `<tbody>${rows}</tbody>`);
    const win = await fixture(`<p>before</p>${dates}<p>after</p>`);
    const before = body(win);
    const view = await openWindow(win);
    await press(view, "d.getElementById('sort').click();");
    await press(view, "choose('sort-type-1', 'date'); d.getElementById('sort-ok').click();");
    const form = () => inView(view, "const why = d.getElementById('sort-why'); return {form: !!d.querySelector('[role=dialog]'), "
      + "why: why ? why.textContent : '', type: d.getElementById('sort-type-1') && d.getElementById('sort-type-1').value};");
    const got = await waitFor(async () => { const f = await form(); return f.why ? f : null; }, "the reason", 8000, 100)
      .catch(() => form());
    t.ok("a refused sort: the form comes back with the reason", got.form && /month first|πρώτα τον μήνα|μήνα/.test(got.why), got);
    t.ok("a refused sort: with what was chosen", got.type === "date", got);
    await press(view, "d.getElementById('sort-cancel').click();");
    await okay(view).catch(() => null);
    await sleep(200);
    t.ok("a refused sort: the message is not changed", body(win) === before && countUndo(win).n === 0, sdiff(body(win), before));
  });

  // ---- the ways in ----
  const ours = (menu) => [...menu.querySelectorAll("menuitem")].filter((e) => /_table-(window|new)$/.test(e.id));
  const visible = (menu) => ours(menu).filter((e) => !e.hidden).map((e) => e.getAttribute("label"));

  await step("context menu", async () => {
    const win = await fixture(MESSAGE, "p");
    const d = editorDoc(win);
    let menu = await openContextMenu(win, d.querySelector("p"));
    const off = visible(menu);
    menu.hidePopup();
    menu = await openContextMenu(win, d.querySelectorAll("td")[4]);
    const on = visible(menu);
    t.ok("menu: new table everywhere, table properties on a table only",
      JSON.stringify(off) === '["New table…"]' && JSON.stringify(on) === '["Table properties…","New table…"]', [off, on]);
    const before = new Set(tableViews());
    ours(menu).find((e) => e.id.endsWith("_table-window")).doCommand();
    menu.hidePopup();
    const view = await waitFor(() => tableViews().find((v) => !before.has(v)), "the table window", 15000, 50);
    await loaded(view);
    const marked = await inView(view, "return cells().filter((c) => c.getAttribute('aria-selected') === 'true').map((c) => c.textContent);");
    t.ok("menu: the window opens on the cell that was clicked", JSON.stringify(marked) === '["b2"]', marked);
  });

  // The mail program answers composeAction.setPopup, which the background page calls when it wakes, only when
  // every compose window has drawn its next frame. One that closes just before that draws none.
  await step("context menu after a window that closed while the background page woke", async () => {
    const win = await fixture(MESSAGE, "p"), other = await openCompose();
    await backgroundPage();
    await extension().terminateBackground({ disableResetIdleForTest: true });
    await waitFor(() => extension().backgroundState === "stopped", "the background page to rest", 8000, 20);
    let frames = 0, byButton = null; // whether the call that closed the window came from the mail program's button
    other.requestAnimationFrame = () => {
      frames += 1;
      if (!other.closed) {
        byButton = new Error().stack.includes("ExtensionToolbarButtons");
        closeNoSave(other);
      }
      return 0;
    };
    await backgroundPage();
    await waitFor(() => other.closed, "the other window to close", 8000, 20);
    for (const [where, el, want] of [["beside a table", "p", '["New table…"]'], ["on a table", "td", '["Table properties…","New table…"]']]) {
      const menu = await openContextMenu(win, editorDoc(win).querySelector(el));
      t.ok(`a window closed while the background page woke: the menu ${where} has its entries`, byButton && frames > 0 && JSON.stringify(visible(menu)) === want, [byButton, frames, visible(menu)]);
      menu.hidePopup();
    }
  });

  await step("panel", async () => {
    const win = await fixture(MESSAGE);
    const button = win.document.querySelector("toolbarbutton[id*='composeAction'], button[id*='composeAction']")
      || win.document.querySelector("[id*='composeAction']");
    button.click();
    const panel = await waitFor(() => views().find((v) => specOf(v).includes("/ui/panel/panel.html")), "the panel", 15000, 100);
    await waitFor(() => inView(panel, "const e = d.getElementById('table-window'); return !!e && !e.disabled;"), "the button", 15000, 100).catch(async (e) => {
      const state = "const b = d.getElementById('table-window'); return {ready: d.readyState, seen: d.visibilityState, controls: d.querySelectorAll('button').length, off: b && b.disabled};";
      throw new Error(`${e.message}: ${JSON.stringify({ there: views().includes(panel), background: extension().backgroundState, page: await inView(panel, state).catch((x) => String(x)) })}`);
    });
    await inView(panel, "const b = d.getElementById('table-window'); content.setTimeout(() => b.click(), 0);");
    const view = await waitFor(() => tableViews()[0], "the table window", 15000, 50);
    await loaded(view);
    t.ok("panel: the button opens the window on the table", (await page(view)).cells.length === 6, await page(view));
    await waitFor(() => !views().some((v) => specOf(v).includes("/ui/panel/panel.html")), "the panel to close", 5000, 100).catch(() => null);
    t.ok("panel: the popup closes", !views().some((v) => specOf(v).includes("/ui/panel/panel.html")));
  });

  return t.result({ eml });
}
