/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// "Export and import settings" on the options page in the running mail program: export, import
// into an empty state, import over a changed state, refused entries, a broken, a large and a
// hostile file. The page's own buttons are clicked; the file the page saves is read from its
// link, and the file of an import is put into its file field, so that no file dialog opens.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const step = async (name, fn) => {
    if (arg && !arg.includes(name)) return;
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
  };

  // ---- extension pages ----
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const specOf = (v) => v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
  async function inView(view, code, data = null) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const arg = " + JSON.stringify(data) + "; const d = content.document; "
      + "const w = content.wrappedJSObject; const X = (o) => Cu.cloneInto(o, content); const local = w.browser.storage.local; "
      + "const v = await (async () => { " + code + " })(); out = {ok: true, v: v === undefined ? null : v}; } "
      + "catch (e) { out = {ok: false, e: String(e) + ' ' + e.stack}; } sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the page", 90000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in the page: " + out.e);
    return out.v;
  }
  const background = async (code) => {
    await extension().wakeupBackground();
    const view = await waitFor(() => views().find((v) => v.viewType === "background"), "background page", 15000, 100);
    return inView(view, code);
  };
  const optionsView = () => views().find((v) => specOf(v).includes("/ui/options/options.html"));
  async function closeOptions() {
    const view = optionsView();
    if (!view) return;
    view.xulBrowser.ownerDocument.defaultView.top.close();
    await waitFor(() => !optionsView(), "the options page to close", 8000, 50);
  }
  async function openOptions() {
    await closeOptions();
    await background("await w.browser.windows.create(X({type: 'popup', url: w.browser.runtime.getURL('ui/options/options.html'), width: 640, height: 640}));");
    const view = await waitFor(() => optionsView(), "the options page", 15000, 100);
    await waitFor(() => inView(view, "const b = d.querySelector('#options-io [data-do=choose]'); return !!b && !b.hasAttribute('aria-disabled');"),
      "the section", 15000, 100);
    // no download and no file dialog: what the page saves is kept, what it asks for is given later
    await inView(view, `
      d.addEventListener("click", (event) => {
        const link = event.target.closest && event.target.closest("a[download]");
        if (link) {
          event.preventDefault();
          content.fetch(link.href).then((r) => r.text()).then((text) => { d.documentElement.dataset.saved = JSON.stringify({name: link.download, text}); });
        }
      }, true);
      // the page's file field is never put into the page: its click is taken where it is made
      Cu.exportFunction(function () {
        d.documentElement.dataset.asked = "yes";
        content.csFileField = this;
      }, w.HTMLInputElement.prototype, {defineAs: "click"});`);
    return view;
  }

  // Nothing is out in the section.
  const idle = (view) => waitFor(() => inView(view, "const s = d.querySelector('#options-io'); "
    + "return !s.querySelector('button[aria-disabled]') && s.querySelector('.working').textContent === ''"), "the section to be idle", 90000, 50);
  const click = async (view, what) => {
    await inView(view, "const b = d.querySelector('#options-io [data-do=' + arg + ']'); if (!b) throw new Error('no button ' + arg); b.click();", what);
    await sleep(100);
    await idle(view);
  };
  const said = (view) => inView(view, "const s = d.querySelector('#options-io'); return {status: [...s.querySelectorAll('.status p')].map((p) => p.textContent), "
    + "preview: [...s.querySelectorAll('.preview p, .preview h3, .preview li > label > span')].map((p) => p.textContent), "
    + "imports: !!s.querySelector('[data-do=import]')}");
  async function exportFile(view) {
    await inView(view, "delete d.documentElement.dataset.saved;");
    await click(view, "export");
    return JSON.parse(await waitFor(() => inView(view, "return d.documentElement.dataset.saved || null"), "the file", 20000, 50));
  }
  // The button "Choose", and this text as the file that is chosen.
  async function chooseFile(view, text, name = "invented.json") {
    await inView(view, "delete d.documentElement.dataset.asked; d.querySelector('#options-io [data-do=choose]').click();");
    await inView(view, `
      if (d.documentElement.dataset.asked !== "yes") throw new Error("the page asked for no file");
      const field = content.csFileField, transfer = new content.DataTransfer();
      transfer.items.add(new content.File([arg.text], arg.name, {type: "application/json"}));
      field.files = transfer.files;
      field.dispatchEvent(new content.Event("change", {bubbles: true}));`, { text, name });
    await sleep(100);
    await idle(view);
  }

  // ---- what is stored ----
  const PARTS = ["settings", "styles", "tableStyles", "tables", "borderStyles", "blocks"];
  const read = async (view) => JSON.parse(await inView(view, "return w.JSON.stringify(await local.get(null))"));
  const clearParts = (view) => inView(view, "await local.remove(X(arg));", PARTS);
  const put = (view, values) => inView(view, "await local.set(w.JSON.parse(arg));", JSON.stringify(values));
  const same = (a, b) => PARTS.filter((part) => JSON.stringify(a[part]) !== JSON.stringify(b[part]));
  const fileOf = (parts, more = {}) => JSON.stringify({ format: "compose-studio-settings", version: 1, parts, ...more });
  const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==";

  // One entry or more of every part, made by the engines of the page.
  const seed = async (view) => JSON.parse(await inView(view, `
    const CS = w.CS;
    const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
    const style = (id, name, more) => clean(JSON.parse(w.JSON.stringify(CS.style.validate(X({id, name, kind: "paragraph", ...more})).def)));
    const page = new w.DOMParser().parseFromString(CS.table.create(w.document, X({rows: 2, cols: 2, widthPx: 300})), "text/html");
    const table = page.querySelector("table");
    table.rows[0].cells[0].textContent = "Item";
    const block = (id, name, more) => JSON.parse(w.JSON.stringify(CS.blocks.validate(X({id, name, html: "<p>" + name + " \\u03b1\\u03b2</p>", created: 1, changed: 2, ...more})).block));
    return JSON.stringify({
      settings: {language: "en", open: "popup", pasteWord: "merge", pasteExcel: "keep", pasteOther: "merge", sendCheck: "off"},
      styles: [style("letter", "Letter", {sizePt: 11}), style("small", "Small", {basedOn: "letter", sizePt: 9})],
      tableStyles: [Object.assign(JSON.parse(w.JSON.stringify(CS.table.style.get("Banded"))), {name: "Offer"})],
      tables: [JSON.parse(w.JSON.stringify(CS.table.model.save(table, X({name: "Price list", text: true}))))],
      borderStyles: [{name: "Thin grey", border: {width: 0.75, style: "solid", color: "#808080"}}],
      blocks: {version: 1, blocks: [block("b1", "Greeting", {shortName: "hi"}), block("b2", "Closing", {pictures: [{cid: "csb-1", data: arg}]})]},
    });`, PIXEL));
  // Data of the add-on that is no part of a file: an import does not touch it.
  const OTHER = { recentColors: ["#123456"], toolBounds: { left: 1, top: 2, width: 380, height: 700 } };

  let first = null, exported = null;

  await step("roundtrip", async () => {
    let view = await openOptions();
    await clearParts(view);
    const data = await seed(view);
    await put(view, data);
    view = await openOptions();
    // the options as the page stores them
    const full = await read(view);
    first = Object.fromEntries(PARTS.map((part) => [part, part === "settings" ? full.settings : data[part]]));
    exported = await exportFile(view);
    const parts = JSON.parse(exported.text).parts;
    t.ok("export: the file is named by the date and holds every part", /^compose-studio-settings-\d{4}-\d\d-\d\d\.json$/.test(exported.name)
      && PARTS.every((part) => parts[part]), { name: exported.name, parts: Object.keys(parts) });

    await clearParts(view);
    await put(view, OTHER);
    view = await openOptions();
    const empty = await read(view);
    await chooseFile(view, exported.text, exported.name);
    const seen = await said(view), untouched = await read(view);
    t.ok("import: the preview writes nothing", seen.imports && JSON.stringify(untouched) === JSON.stringify(empty), seen);
    await click(view, "import");
    const now = await read(view);
    t.ok("import into an empty state: every part is byte-equal", same(first, now).length === 0, { differ: same(first, now), was: first.settings, is: now.settings });
    const others = Object.keys({ ...empty, ...now }).filter((k) => !PARTS.includes(k) && JSON.stringify(empty[k]) !== JSON.stringify(now[k]));
    t.ok("import: nothing but the parts is written", others.length === 0 && JSON.stringify(now.recentColors) === JSON.stringify(OTHER.recentColors), others);
    const again = await exportFile(view);
    t.ok("export of the imported state: the same file", again.text === exported.text, [again.text.length, exported.text.length]);
  });

  await step("changed", async () => {
    let view = await openOptions();
    await clearParts(view);
    const data = await seed(view);
    await put(view, data);
    view = await openOptions();
    // the file has "Letter" at 11 pt; here it has 14 pt
    const mine = data.styles.map((s) => (s.id === "letter" ? { ...s, sizePt: 14 } : s));
    await put(view, { styles: mine });
    await chooseFile(view, fileOf({ styles: data.styles }));
    let seen = await said(view);
    t.ok("conflict: the style of the same name is asked about", seen.preview.some((line) => line.includes("Letter")), seen.preview);
    // another page writes while the preview is open
    const extra = { ...data.styles[1], id: "later", name: "Later" };
    delete extra.basedOn;
    await put(view, { styles: [...mine, extra] });
    await click(view, "import");
    seen = await said(view);
    let now = await read(view);
    t.ok("changed meanwhile: said, the preview stays, nothing is written", seen.imports && seen.status.length === 1
      && JSON.stringify(now.styles) === JSON.stringify([...mine, extra]), { status: seen.status });
    await click(view, "import");
    now = await read(view);
    const letter = now.styles.find((s) => s.id === "letter");
    t.ok("second Import: the writer's style is kept and the one added meanwhile is still there", !(await said(view)).imports
      && letter.sizePt === 14 && now.styles.some((s) => s.id === "later"), now.styles.map((s) => [s.id, s.sizePt]));
    // the same file, and this time the one of the file is taken
    await chooseFile(view, fileOf({ styles: data.styles }));
    await inView(view, "const s = d.querySelector('#options-io select[data-id^=\"one:styles:\"]'); s.value = 'replace'; s.dispatchEvent(new content.Event('change', {bubbles: true}));");
    await sleep(500);
    await idle(view);
    await click(view, "import");
    now = await read(view);
    t.ok("chosen to replace: the style of the file is taken", now.styles.find((s) => s.id === "letter").sizePt === 11, now.styles.map((s) => [s.id, s.sizePt]));
  });

  await step("refused", async () => {
    let view = await openOptions();
    await clearParts(view);
    view = await openOptions();
    const data = await seed(view);
    const bad = { id: "broken", name: "Broken style", kind: "nonsense" };
    const twice = { ...data.styles[0], name: "Twice" };
    await chooseFile(view, fileOf({ styles: [data.styles[0], bad, twice], borderStyles: [{ name: "Bad border", border: { width: -1 } }, ...data.borderStyles] }));
    const seen = await said(view);
    const names = ["Broken style", "Twice", "Bad border"];
    t.ok("refused entries are named before the import", names.every((n) => seen.preview.some((line) => line.includes(n))), seen.preview);
    await click(view, "import");
    const now = await read(view);
    const after = await inView(view, "return [...d.querySelectorAll('#options-io .preview p')].map((p) => p.textContent)");
    t.ok("refused entries are named after the import and are not stored", names.every((n) => after.some((line) => line.includes(n)))
      && now.styles.length === 1 && now.borderStyles.length === 1, { after, styles: now.styles.map((s) => s.name) });
    t.note("refused: " + JSON.stringify(after));
  });

  await step("broken", async () => {
    let view = await openOptions();
    await clearParts(view);
    view = await openOptions();
    const before = await read(view);
    const cases = [
      ["not JSON", "{\"format\": "], ["another file", "{\"a\": 1}"], ["a newer file", fileOf({}, { version: 99 })],
      ["cut off", (exported?.text ?? fileOf({ styles: [] })).slice(0, 200)], ["deeply nested", "[".repeat(200000)],
    ];
    for (const [name, text] of cases) {
      await chooseFile(view, text);
      const seen = await said(view);
      t.ok(`broken file (${name}): said, no Import, nothing written`, seen.status.length > 0 && !seen.imports
        && JSON.stringify(await read(view)) === JSON.stringify(before), seen);
    }
    await chooseFile(view, fileOf({ styles: [], futurePart: { a: 1 } }, { extra: true }));
    const seen = await said(view);
    t.ok("unknown parts are said", seen.preview.concat(seen.status).some((line) => /2/.test(line)), seen);
  });

  await step("large", async () => {
    let view = await openOptions();
    await clearParts(view);
    view = await openOptions();
    const blocks = Array.from({ length: 60 }, (_, i) => ({ id: "big" + i, name: "Big " + i, created: 1, changed: 2,
      html: "<p>" + "an invented line of a large block. ".repeat(2500) + "</p>" }));
    const text = fileOf({ blocks: { version: 1, blocks } });
    let t0 = Date.now();
    await chooseFile(view, text);
    const preview = Date.now() - t0, seen = await said(view);
    t0 = Date.now();
    await click(view, "import");
    const written = Date.now() - t0, now = await read(view);
    t.ok("a file of 5 MB is read and imported", text.length > 5000000 && seen.imports && now.blocks?.blocks.length === 60,
      { chars: text.length, stored: now.blocks?.blocks.length, status: (await said(view)).status });
    t.note(`large file: ${text.length} characters, preview ${preview} ms, import ${written} ms`);
    await clearParts(view);
  });

  await step("hostile", async () => {
    let view = await openOptions();
    await clearParts(view);
    view = await openOptions();
    const data = await seed(view);
    const evil = "<img src=x onerror=\"window.csHostile=1\">";
    const block = (id, name, html) => ({ id, name, html, created: 1, changed: 2 });
    const hostile = `{"format":"compose-studio-settings","version":1,"__proto__":{"polluted":1},"${evil.replace(/"/g, "\\\"")}":1,"parts":{`
      + `"settings":{"language":"<script>window.csHostile=2</script>","__proto__":{"polluted":2},"extra":"x","pasteWord":"merge"},`
      + `"styles":${JSON.stringify([{ ...data.styles[0], name: evil, fontFamily: "x\"; background: url(https://invented.invalid/t)" }, { ...data.styles[1], basedOn: "__proto__" }])},`
      + `"borderStyles":${JSON.stringify([{ name: evil, border: { width: 1, style: "solid", color: "url(javascript:window.csHostile=3)" } }])},`
      + `"blocks":${JSON.stringify({ version: 1, blocks: [
        block("h1", evil, "<p onclick=\"window.csHostile=4\">one<script>window.csHostile=5</script><img src=\"https://invented.invalid/p.png\" onerror=\"window.csHostile=6\"></p>"),
        block("h2", "Second " + evil, "<p><a href=\"javascript:window.csHostile=7\">two</a></p><iframe src=\"https://invented.invalid/\"></iframe><style>p{color:red}</style>"),
      ] })},"constructor":{"x":1}}}`;
    await chooseFile(view, hostile, "h.json");
    const markup = () => inView(view, "return {nodes: d.querySelectorAll('#options-io img, #options-io script, #options-io iframe, #options-io [onerror], #options-io [onclick]').length, "
      + "ran: w.csHostile === undefined ? null : w.csHostile, polluted: w.Object.prototype.polluted === undefined ? null : w.Object.prototype.polluted}");
    let seen = await said(view), state = await markup();
    t.ok("hostile file: the preview shows it as text only", seen.imports && state.nodes === 0 && state.ran === null && state.polluted === null, { state, seen });
    await click(view, "import");
    const now = await read(view);
    state = await markup();
    const live = JSON.stringify({ border: now.borderStyles?.map((b) => b.border), css: now.styles?.map((s) => [s.fontFamily, s.basedOn]), settings: now.settings });
    // The HTML of a block is stored as the file has it and is made safe each time it is inserted.
    const inserted = await inView(view, `
      for (const file of ["vendor/purify.min.js", "engine/sanitize.js", "engine/fields.js"]) {
        await new Promise((resolve, reject) => {
          const script = d.createElement("script");
          script.src = "../../" + file;
          script.onload = resolve;
          script.onerror = () => reject(new Error(file));
          d.head.append(script);
        });
      }
      const opts = new w.Object();
      opts.window = w;
      return arg.map((block) => { const made = w.CS.blocks.toInsert(X(block), X({}), opts); return made.ok ? made.html : "not inserted: " + w.JSON.stringify(made); });`, now.blocks?.blocks ?? []);
    t.ok("hostile file: nothing of it runs, on the page or in storage", state.nodes === 0 && state.ran === null && state.polluted === null
      && !/url\(|<|javascript:|__proto__|extra/i.test(live), { state, live: live.slice(0, 600) });
    t.ok("hostile file: an imported block is inserted without anything that could run", inserted.length === 2 && /one/.test(inserted[0]) && /two/.test(inserted[1])
      && !/<script|onerror|onclick|<iframe|<style|javascript:/i.test(inserted.join("")) && (await markup()).ran === null, inserted);
    t.note("hostile: stored " + live.slice(0, 300) + " | inserted " + JSON.stringify(inserted).slice(0, 300));
  });

  await step("language", async () => {
    let view = await openOptions();
    await clearParts(view);
    view = await openOptions();
    const title = () => inView(view, "return d.querySelector('#options-io h2').textContent");
    const english = await title();
    await chooseFile(view, fileOf({ settings: { language: "el" } }));
    await click(view, "import");
    const greek = await title(), line = (await said(view)).status.join(" ");
    t.ok("imported language: the page and the section are in Greek at once", greek !== english && /[\u0370-\u03ff]/.test(greek) && /[\u0370-\u03ff]/.test(line), [english, greek, line]);
    await inView(view, "const s = d.getElementById('language'); s.value = 'en'; s.dispatchEvent(new content.Event('change', {bubbles: true}));");
    await waitFor(async () => (await title()) === english, "the section in English", 8000, 100).catch(() => null);
    t.ok("language chosen on the page: the section follows", (await title()) === english, await title());
  });

  await step("end", async () => {
    const view = await openOptions();
    await inView(view, "await local.remove(X(arg));", [...PARTS, "recentColors", "toolBounds"]);
    await closeOptions();
  });
  await closeOptions().catch(() => null);
  return t.result();
}
