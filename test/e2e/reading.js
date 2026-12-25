/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Showing winmail.dat in a displayed message. The messages are built at run time with
// fixtures/reading/tnef-writer.js, all content invented, and stored with addMessage into the Local
// Folders folder TestReading of the test profile. No network: a server on this computer counts
// what a message tries to load. Saved files go to <CS_E2E_OUT>/downloads and nowhere else.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  if (!ENV.outDir) throw new Error("set CS_E2E_OUT: files are saved there");
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
  const { PhishingDetector } = ChromeUtils.importESModule("resource:///modules/PhishingDetector.sys.mjs");
  const { DownloadIntegration } = ChromeUtils.importESModule("resource://gre/modules/DownloadIntegration.sys.mjs");
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 300)); }
  };

  // ---- the messages ----
  // Runs in a sandbox together with the writer: gives [name, winmail.dat in base64, ...].
  function buildCases(port) {
    const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const b64 = (bytes) => {
      let s = "";
      for (let i = 0; i < bytes.length; i += 32766) s += String.fromCharCode(...bytes.subarray(i, i + 32766));
      return btoa(s);
    };
    const html = (text) => [0x1013, PT.binary, utf8(text)];
    const file = (name, data, more = []) => ({ data, props: [[0x3707, PT.unicode, name], ...more] });
    const named = (guid, lid, type, value) => ({ id: 0x8000 + (lid & 0x7ff), guid, lid, type, value });
    const meet = (lid, type, value) => named(GUID.appointment, lid, type, value);
    const greek = (text) => ansi(text, "windows-1253");
    const host = `http://127.0.0.1:${port}`;
    const inner = winmail({ subject: "inner minutes", props: [[0x0037, PT.unicode, "inner minutes"], html("<p>INNERMARK text of the message inside</p>")] });
    const contact = winmail({
      messageClass: "IPM.Contact", subject: "Kim Sample",
      props: [[0x3001, PT.unicode, "Kim Sample"], [0x3a16, PT.unicode, "Example Works"], [0x3a08, PT.unicode, "+00 111"],
        named(GUID.address, 0x8083, PT.unicode, "kim@example.com")],
    });
    const cases = {
      contact,
      html: winmail({
        props: [html("<p>MARKHTML restored <b>bold</b></p><table border=\"1\"><tr><td style=\"background-color:#ddebf7\">Q1</td></tr></table>"
          + "<p><a href=\"https://example.test/plan\">the plan page</a></p>")],
        attachments: [file("plan.pdf", utf8("%PDF-1.4 invented plan")), file("figures.xlsx", utf8("PK invented figures"))],
      }),
      rtf: winmail({ props: [[0x1009, PT.binary, compressedRtf(ascii("{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 {\\*\\htmltag64 <p>}MARKRTF "
        + "{\\*\\htmltag84 <b>}MARKBOLD{\\*\\htmltag92 </b>}{\\*\\htmltag72 </p>}{\\*\\htmltag64 <p>}second line{\\*\\htmltag72 </p>}}"))]] }),
      plainrtf: winmail({ props: [[0x1009, PT.binary, compressedRtf(ascii("{\\rtf1\\ansi MARKPLAIN \\b words\\b0\\par second line\\par }"))]] }),
      picture: winmail({
        props: [html("<p>MARKPIC before <img src=\"cid:pic@x\" width=\"5\" height=\"5\"> after</p>")],
        attachments: [file("pic.png", PNG, [[0x3712, PT.unicode, "pic@x"]])],
      }),
      invitation: winmail({
        messageClass: "IPM.Microsoft Schedule.MtgReq", subject: "Site review",
        props: [
          [0x1000, PT.unicode, "MARKMEET Bring the drawings."],
          [0x0042, PT.unicode, "Olga Organiser"], [0x5d02, PT.unicode, "olga@example.com"],
          meet(0x820d, PT.sysTime, Date.UTC(2026, 0, 12, 8, 0)), meet(0x820e, PT.sysTime, Date.UTC(2026, 0, 12, 9, 30)),
          meet(0x8208, PT.unicode, "Room 2, ground floor"), meet(0x8201, PT.long, 3),
        ],
        recipients: [[[0x3001, PT.unicode, "Rex Required"], [0x39fe, PT.unicode, "rex@example.com"], [0x0c15, PT.long, 1]]],
      }),
      greek: winmail({
        codepage: 1253,
        props: [[0x1000, PT.string8, greek("MARKGREEK Καλημέρα, ο Ηρακλής έστειλε τα σχέδια.")]],
        attachments: [{ data: utf8("x"), props: [[0x3707, PT.string8, greek("Σχέδια ορόφου.txt")]] }],
      }),
      care: winmail({
        props: [html("<style>.moz-header-part1 { color: #1f4e79 }</style><p id=\"csReading\" class=\"moz-header-part1\">MARKCARE <a href=\"#end\">down</a></p>"
          + "<div style=\"border: 1px solid #888\">Attached files <a href=\"https://evil.example.test/invoice.pdf.exe\" title=\"https://example.test/\" "
          + "style=\"border: 1px solid #888; background-color: #eee\"><span title=\"safe\">Save</span></a></div><p><a name=\"end\" id=\"end\">end</a></p>")],
        attachments: ["desk.rdp", "query.iqy", "note.one", "box.wsb", "data.xyz", "list.txt", "go.lnk"].map((name) => file(name, utf8("x"))),
      }),
      broken: concat(u32(0x223e9f78), u16(1), Uint8Array.from({ length: 200 }, (_, i) => (i * 37) % 251)),
      empty: winmail(),
      hostile: winmail({
        props: [html(`<html><head><meta http-equiv="refresh" content="0;url=${host}/meta"><link rel="stylesheet" href="${host}/css">`
          + `<style>@import url(${host}/import); body { background: url(${host}/body) } .box { display:none }</style>`
          + `<script>fetch("${host}/script")</script></head><body onload="fetch('${host}/onload')">`
          + `<p>MARKHOSTILE</p><script src="${host}/s.js"></script><img src="x" onerror="fetch('${host}/onerror')">`
          + `<a href="javascript:alert(1)">run me</a><img src="${host}/remote.png"><table background="${host}/bg.png"><tr><td style="background:url(${host}/td)">cell</td></tr></table>`
          + `<iframe src="${host}/frame"></iframe><object data="${host}/object"></object><video src="${host}/video" autoplay></video>`
          + `<form action="${host}/form"><button>Save all</button><input type="submit" value="Open"></form>`
          + `<div style="position:fixed;top:0;left:0;width:100%;height:100%">overlay</div></body></html>`)],
        attachments: [
          file("..\\..\\evil\u202efdp.exe", utf8("MZ not a program")), file("invoice.pdf.exe", utf8("MZ also not")),
          file("notes.txt", utf8("harmless notes")),
        ],
      }),
      large: winmail({ props: [html(`<p>MARKLARGE</p>${"<b>x</b>".repeat(30000)}`)] }),
      twenty: winmail({
        props: [html("<p>MARKTWENTY</p>")],
        attachments: [1, 2].map((n) => file(`model-${n}.dwg`, new Uint8Array(10 * 1024 * 1024).fill(n))),
      }),
      embedded: winmail({
        props: [html("<p>MARKEMBED</p>")],
        attachments: [{ props: [[0x3705, PT.long, 5], [0x3001, PT.unicode, "inner minutes"], [0x3701, PT.object, concat(IID_MESSAGE, inner)]] }],
      }),
    };
    return Object.fromEntries(Object.entries(cases).map(([name, bytes]) => [name, b64(bytes)]));
  }

  // ---- a server on this computer that counts what is asked of it ----
  let hits = 0;
  const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(Ci.nsIServerSocket);
  server.init(-1, true, -1);
  server.asyncListen({ onSocketAccepted: (s, transport) => { hits += 1; transport.close(Cr.NS_OK); }, onStopListening() {} });

  const writer = (await IOUtils.readUTF8(PathUtils.join(ENV.fixtures, "reading", "tnef-writer.js"))).replace(/^export /gm, "");
  const sandbox = Cu.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), { wantGlobalProperties: ["atob", "btoa", "TextEncoder", "TextDecoder"] });
  Cu.evalInSandbox(`${writer}\nglobalThis.out = JSON.stringify((${buildCases.toString()})(${server.port}));`, sandbox);
  const winmails = JSON.parse(Cu.evalInSandbox("out", sandbox));
  // 65 MB, over the limit of the decoder: only the signature is real
  winmails.huge = "eJ8+IgEA" + "A".repeat(Math.ceil((65 * 1024 * 1024) / 3) * 4 - 8);

  const hash = (text) => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += Math.max(1, text.length >> 16)) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36) + text.length.toString(36);
  };
  async function message(name) {
    const data = winmails[name];
    const head = `From: Some One <someone@example.test>\nTo: other@example.test\nDate: Wed, 23 Dec 2026 10:00:00 +0200\nMIME-Version: 1.0\n`;
    const text = `ORIGINAL-${name}-END`;
    const subject = `reading ${name} ${hash(data ?? text)}`;
    const id = `Message-ID: <${subject.replace(/ /g, "-")}@example.test>\nSubject: ${subject}\n`;
    const raw = data === undefined
      ? `${head}${id}Content-Type: text/plain; charset=UTF-8\n\n${text}\n`
      : `${head}${id}Content-Type: multipart/mixed; boundary="BB"\n\n--BB\nContent-Type: text/plain; charset=UTF-8\n\n${text}\n`
        + `--BB\nContent-Type: application/ms-tnef; name="winmail.dat"\nContent-Disposition: attachment; filename="winmail.dat"\n`
        + `Content-Transfer-Encoding: base64\n\n${data.replace(/.{76}/g, "$&\n")}\n--BB--\n`;
    return storedMessage("TestReading", subject, raw);
  }

  // ---- the hidden desktop has no system alerts: without one a shown message never counts as loaded ----
  const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
  const mockId = Components.ID(Services.uuid.generateUUID().toString());
  const mockAlerts = { QueryInterface: ChromeUtils.generateQI(["nsIAlertsService"]), closeAlert() {}, showAlert() {}, showAlertNotification() {} };
  const mockFactory = { createInstance: (iid) => mockAlerts.QueryInterface(iid) };
  registrar.registerFactory(mockId, "mock alerts", "@mozilla.org/system-alerts-service;1", mockFactory);

  // ---- nothing leaves the program: links and opened files are recorded ----
  const links = [], launched = [];
  const oldWarn = PhishingDetector.warnOnSuspiciousLinkClick;
  PhishingDetector.warnOnSuspiciousLinkClick = (w, href) => { links.push(href); return 1; };
  const oldLaunch = DownloadIntegration.launchDownload, oldLaunchFile = DownloadIntegration.launchFile;
  DownloadIntegration.launchDownload = async (d) => { launched.push(d.target.path); };
  DownloadIntegration.launchFile = async (f) => { launched.push(f.path); };
  const downloads = PathUtils.join(ENV.outDir, "downloads", Date.now().toString(36));
  await IOUtils.makeDirectory(downloads, { ignoreExisting: true });
  Services.prefs.setIntPref("browser.download.folderList", 2);
  Services.prefs.setBoolPref("browser.download.useDownloadDir", true);
  Services.prefs.setStringPref("browser.download.dir", downloads);
  const saved = async () => (await IOUtils.getChildren(downloads)).map((p) => PathUtils.filename(p)).sort();
  const savedText = (name) => IOUtils.readUTF8(PathUtils.join(downloads, name));

  // ---- the displayed message ----
  const main = mainWindow();
  const tabmail = main.document.getElementById("tabmail");
  tabmail.switchToTab(0);
  const about3 = tabmail.currentAbout3Pane;
  const folder = localFolder("TestReading");
  const paneDoc = (about) => about.document.getElementById("messagepane")?.contentDocument;
  const bar = (doc) => doc.querySelector('[data-cs-reading="bar"]');
  const parts = (doc) => [...doc.querySelectorAll('[data-cs-reading="part"]')];
  const bodies = (doc) => [...doc.querySelectorAll('[data-cs-reading="body"]')];
  const inBar = (doc, selector) => bar(doc)?.openOrClosedShadowRoot.querySelector(selector);
  const inPart = (doc, selector) => parts(doc).flatMap((p) => [...p.openOrClosedShadowRoot.querySelectorAll(selector)]);
  const textOfParts = (doc) => parts(doc).map((p) => [...p.openOrClosedShadowRoot.querySelectorAll(".box")].map((b) => b.textContent).join(" | ")).join(" | ");
  const shownNode = (node) => !!node && node.getClientRects().length > 0;
  const originalShown = (doc) => [...doc.querySelectorAll(".moz-text-plain, .moz-text-flowed, .moz-text-html")]
    .filter((n) => !n.closest("[data-cs-reading]")).some(shownNode);

  async function select(name) {
    const hdr = await message(name);
    about3.displayFolder(folder.URI);
    await waitFor(() => about3.gDBView?.findIndexOfMsgHdr(hdr, true) >= 0 && about3.threadTree.view?.rowCount > 0, "the folder", 30000, 50);
    await sleep(100);
    about3.threadTree.selectedIndex = -1;
    await sleep(300);
    const from = Date.now();
    about3.threadTree.selectedIndex = about3.gDBView.findIndexOfMsgHdr(hdr, true);
    const doc = await waitFor(() => {
      const d = paneDoc(about3.messageBrowser.contentWindow);
      return d?.readyState === "complete" && d.body.textContent.includes(`ORIGINAL-${name}-END`) && d;
    }, `message ${name}`, 60000, 20);
    return { doc, from, loaded: Date.now() - from, hdr };
  }
  async function show(name, state = "done", ms = 60000) {
    const shown = await select(name);
    await waitFor(() => bar(shown.doc)?.dataset.state === state || (!bar(shown.doc) && parts(shown.doc).some((p) => p.dataset.problem)),
      `${name}: ${state}`, ms, 20);
    return { ...shown, done: Date.now() - shown.from };
  }
  function mouse(view, type, x, y) {
    if (view.windowUtils.sendMouseEvent) view.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
    else view.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1 }, {});
  }
  async function click(element, settle = 700) {
    if (!element) throw new Error("nothing to click");
    const view = element.ownerDocument.defaultView;
    element.scrollIntoView({ block: "center" });
    await sleep(100);
    const box = element.getBoundingClientRect();
    for (const type of ["mousedown", "mouseup"]) mouse(view, type, box.left + 4, box.top + box.height / 2);
    await sleep(settle);
  }
  // A click that saves: waits for the sentence and until no file is half written.
  async function save(doc, element) {
    const box = inPart(doc, ".state")[0];
    const before = box?.textContent;
    await click(element, 50);
    await waitFor(async () => {
      if (!box?.textContent || box.textContent === before || box.querySelector("button")) return false;
      return !(await saved()).some((name) => name.endsWith(".part"));
    }, "the file to be saved", 60000, 50);
  }
  const labelled = (nodes, text) => nodes.find((n) => n.textContent === text);
  const item = (doc, name) => inPart(doc, "li").find((li) => li.querySelector(".name").textContent === name);
  const state = (doc) => inPart(doc, ".state")[0]?.textContent ?? "";

  // ---- the add-on's own pages ----
  // Runs `code` (an async function body; b = browser, clone, d = document) in the page whose
  // view matches, and gives its value.
  async function inPage(match, code) {
    const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId);
    const view = await waitFor(() => [...extension.views].find((v) => v.xulBrowser?.messageManager && match(v)), "a page of the add-on", 15000, 100);
    const mm = view.xulBrowser.messageManager;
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
  async function background(code) {
    await ExtensionParent.GlobalManager.getExtension(ENV.addonId).wakeupBackground();
    return inPage((v) => v.viewType === "background", code);
  }
  const setting = async (value) => {
    await background(`await b.storage.local.set(clone({reading: ${JSON.stringify(value)}}))`);
    await sleep(800);
  };

  const source = async () => readBinary(folder.filePath.path).replace(/^X-Mozilla-.*\r?\n/gm, "");

  try {
    await background("await b.storage.local.clear()");
    await sleep(800);
    for (const name of Object.keys(winmails)) await message(name);
    await message("plain");
    const before = await source();

    await step("html and two files", async () => {
      const { doc, done } = await show("html");
      const body = bodies(doc)[0];
      t.ok("html: the restored body is shown", shownNode(body) && body.textContent.includes("MARKHTML") && !!body.querySelector("td"), body?.innerHTML);
      t.ok("html: the original is hidden", !originalShown(doc));
      const frame = body.parentNode;
      const look = doc.defaultView.getComputedStyle(frame);
      const caption = frame.querySelector('[data-cs-reading="caption"]');
      t.ok("frame: a visible edge and the line that says where it comes from", look.borderTopStyle === "solid" && parseFloat(look.borderTopWidth) >= 1
        && caption.openOrClosedShadowRoot.textContent === "Content restored from winmail.dat" && caption.getBoundingClientRect().height > 10
        && caption.getBoundingClientRect().bottom <= body.getBoundingClientRect().top + 1, [look.borderTopStyle, look.borderTopWidth, caption.openOrClosedShadowRoot.textContent, caption.getBoundingClientRect().height, caption.getBoundingClientRect().bottom, body.getBoundingClientRect().top]);
      t.ok("frame: the add-on's file list is outside it", parts(doc).length === 1 && !frame.contains(parts(doc)[0]) && inPart(doc, "li").length === 2);
      t.ok("frame: a link shows its address", body.querySelector("a").title === "https://example.test/plan", body.querySelector("a").outerHTML);
      const names = inPart(doc, "li .name").map((n) => n.textContent);
      t.ok("html: two files listed", names.join() === "plan.pdf,figures.xlsx", names);
      const line = item(doc, "plan.pdf")?.textContent ?? "";
      t.ok("html: size and kind", line.includes("22 bytes") && line.includes("PDF") && item(doc, "figures.xlsx").textContent.includes("spreadsheet"), line);
      t.note(`html: restored ${done} ms after the message was selected`);
      await click(inBar(doc, "button.original"));
      t.ok("switch: Original shows the message as it came", originalShown(doc) && !shownNode(body));
      await click(inBar(doc, "button.restored"));
      t.ok("switch: Restored again", !originalShown(doc) && shownNode(body));
      await click(body.querySelector("a"));
      t.ok("link: goes to the mail program's own link handling", links.includes("https://example.test/plan"), links);
      await save(doc, item(doc, "plan.pdf").querySelector("button.save"));
      t.ok("save: the file is in the download folder", (await saved()).includes("plan.pdf") && await savedText("plan.pdf") === "%PDF-1.4 invented plan", await saved());
      t.ok("save: says so", state(doc) === "Saved: plan.pdf", state(doc));
      await save(doc, inPart(doc, "button.all")[0]);
      const now = await saved();
      t.ok("save all: both files", now.includes("figures.xlsx") && now.length === 3 && await savedText("figures.xlsx") === "PK invented figures", now);
      // open: the file is saved, a small window of the add-on opens it
      await click(item(doc, "plan.pdf").querySelector("button.open"), 300);
      const popup = await waitFor(() => [...Services.wm.getEnumerator("mail:extensionPopup")][0], "the window for Open", 20000);
      await sleep(1500);
      const browser = popup.document.querySelector("browser");
      const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId);
      const view = await waitFor(() => [...extension.views].find((v) => v.xulBrowser?.currentURI?.spec.includes("/ui/reading/open.html")), "its page");
      const mm = view.xulBrowser.messageManager;
      const rect = await new Promise((resolve) => {
        mm.addMessageListener("cs-open-rect", function got(m) { mm.removeMessageListener("cs-open-rect", got); resolve(m.data); });
        mm.loadFrameScript("data:,(" + encodeURIComponent("function f() { if (content.document.body.dataset.ready !== '1') return content.setTimeout(f, 100);"
          + " const r = content.document.getElementById('open').getBoundingClientRect(); sendAsyncMessage('cs-open-rect', {x: r.left, y: r.top, w: r.width, h: r.height,"
          + " text: content.document.getElementById('text').textContent}); }") + ")()", false);
      });
      t.ok("open: the window names the saved file", /plan.*\.pdf is saved in the download folder\./.test(rect.text), rect.text);
      const at = browser.getBoundingClientRect();
      for (const type of ["mousemove", "mousedown", "mouseup"]) {
        mouse(popup, type, at.left + rect.x + rect.w / 2, at.top + rect.y + rect.h / 2);
      }
      await waitFor(() => launched.length > 0, "the file to be opened", 10000).catch(() => null);
      t.ok("open: the mail program is asked to open the saved file", launched.length === 1 && launched[0].startsWith(downloads) && /plan.*\.pdf$/.test(launched[0]), launched);
      if (!popup.closed) popup.close();
    });

    await step("names, addresses and files that need care", async () => {
      const { doc } = await show("care");
      const body = bodies(doc)[0];
      const link = [...body.querySelectorAll("a")].find((a) => a.textContent === "Save");
      t.ok("care: a link that looks like a button shows where it goes", link?.title === "https://evil.example.test/invoice.pdf.exe"
        && !link.querySelector("[title]"), link?.outerHTML);
      t.ok("care: no class, and no id of the message's", !body.querySelector("[class]") && !doc.getElementById("csReading")
        && !!doc.getElementById("winmail-csReading"), body.innerHTML);
      const inside = [...body.querySelectorAll("a")].find((a) => a.textContent === "down");
      t.ok("care: a link within the body still has its place", inside?.getAttribute("href") === "#winmail-end" && !!doc.getElementById("winmail-end"), inside?.outerHTML);
      const buttons = (name) => [...item(doc, name).querySelectorAll("button")].map((b) => b.className).join();
      t.ok("care: files that connect, fetch or unpack have no Open and a question", ["desk.rdp", "query.iqy", "note.one", "box.wsb"]
        .every((name) => buttons(name) === "save" && item(doc, name).textContent.includes("can run programs")), textOfParts(doc));
      t.ok("care: a file of an unknown kind has no Open", buttons("data.xyz") === "save" && buttons("list.txt") === "save,open", textOfParts(doc));
      // one file cannot be saved: the sentence says how many were, and which not
      await click(inPart(doc, "button.all")[0]);
      await save(doc, labelled(inPart(doc, ".state button"), "Save"));
      t.ok("care: Save all with one failure", /^6 of 7 files were saved in the download folder\. Not saved: go\.lnk$/.test(state(doc)), state(doc));
      const look = (node) => doc.defaultView.getComputedStyle(node).display;
      const context = doc.defaultView.browsingContext.top;
      context.mediumOverride = "print";
      await sleep(300);
      t.ok("care: on paper no bar and no button", look(bar(doc)) === "none" && inPart(doc, "button").every((b) => look(b) === "none")
        && look(inPart(doc, "li")[0]) !== "none" && shownNode(body), inPart(doc, "button").map(look));
      context.mediumOverride = "";
      await sleep(300);
    });

    await step("rtf only", async () => {
      const { doc } = await show("rtf");
      const body = bodies(doc)[0];
      const bold = [...body.querySelectorAll("*")].find((n) => n.textContent === "MARKBOLD");
      t.ok("rtf: the text is restored", body.textContent.includes("MARKRTF") && body.textContent.includes("second line"), body.innerHTML);
      t.ok("rtf: bold stays", !!bold && Number(doc.defaultView.getComputedStyle(bold).fontWeight) >= 700, body.innerHTML);
      const plain = await show("plainrtf");
      const words = bodies(plain.doc)[0].textContent;
      t.ok("rtf without HTML: shown as text", words.includes("MARKPLAIN words") && words.includes("second line"), words);
    });

    await step("picture in the body", async () => {
      const { doc } = await show("picture");
      const image = bodies(doc)[0].querySelector("img");
      await waitFor(() => image?.complete, "the picture", 5000).catch(() => null);
      t.ok("picture: shown inside the body", image?.naturalWidth === 5 && image.src.startsWith("data:image/png"), image?.outerHTML);
      t.ok("picture: not listed as a file", inPart(doc, "li").length === 0, textOfParts(doc));
    });

    await step("invitation", async () => {
      const { doc } = await show("invitation");
      const card = inPart(doc, ".card")[0]?.textContent ?? "";
      t.ok("invitation: card with place, organiser and attendee", card.includes("Meeting") && card.includes("Room 2, ground floor")
        && card.includes("Olga Organiser") && card.includes("Rex Required") && card.includes("Site review"), card);
      t.ok("invitation: the .ics is a file", !!item(doc, "meeting.ics"), textOfParts(doc));
      await click(item(doc, "meeting.ics").querySelector("button.save"), 2000);
      const ics = await savedText("meeting.ics");
      t.ok("invitation: the saved .ics is a calendar file", ics.startsWith("BEGIN:VCALENDAR") && ics.includes("DTSTART:20260112T080000Z"), ics.slice(0, 300));
    });

    await step("contact", async () => {
      const { doc } = await show("contact");
      const card = inPart(doc, ".card")[0]?.textContent ?? "";
      t.ok("contact: card", card.includes("Contact") && card.includes("Kim Sample") && card.includes("Example Works") && card.includes("kim@example.com"), card);
      await click(item(doc, "contact.vcf").querySelector("button.save"), 2000);
      const vcf = await savedText("contact.vcf");
      t.ok("contact: the saved .vcf is a contact file", vcf.startsWith("BEGIN:VCARD") && vcf.includes("FN:Kim Sample"), vcf.slice(0, 200));
    });

    await step("greek", async () => {
      const { doc } = await show("greek");
      const text = bodies(doc)[0].textContent;
      t.ok("greek: text of code page 1253", text.includes("Καλημέρα, ο Ηρακλής έστειλε τα σχέδια."), text);
      t.ok("greek: file name", !!item(doc, "Σχέδια ορόφου.txt"), textOfParts(doc));
      await click(item(doc, "Σχέδια ορόφου.txt").querySelector("button.save"), 2000);
      t.ok("greek: saved under that name", (await saved()).includes("Σχέδια ορόφου.txt"), await saved());
    });

    for (const [name, sentence] of [["broken", "It is damaged and cannot be read."], ["empty", "There is nothing in it to show."], ["huge", "It is too large to be read."]]) {
      await step(name, async () => {
        const { doc, loaded, done } = await show(name, "done", 180000);
        await waitFor(() => parts(doc).length === 1 && !bar(doc), "the sentence", 20000);
        await sleep(200);
        t.ok(`${name}: one sentence`, textOfParts(doc) === `winmail.dat: ${sentence}`, textOfParts(doc));
        t.ok(`${name}: the message stays as it came`, originalShown(doc) && bodies(doc).length === 0);
        t.note(`${name}: message shown after ${loaded} ms, sentence after ${done} ms`);
      });
    }

    await step("hostile", async () => {
      const count = hits;
      const { doc } = await show("hostile");
      await sleep(2000);
      const body = bodies(doc)[0];
      t.ok("hostile: text is shown", body.textContent.includes("MARKHOSTILE"), body.innerHTML);
      const bad = [...body.querySelectorAll("*")].filter((n) => ["script", "style", "iframe", "object", "video", "form", "button", "input", "link", "meta"].includes(n.localName)
        || [...n.attributes].some((a) => a.name.startsWith("on") || /javascript:|127\.0\.0\.1/i.test(a.value)));
      t.ok("hostile: no script, no event attribute, no frame, no form, no address to load", bad.length === 0, bad.map((n) => n.outerHTML));
      t.ok("hostile: nothing asked from the server", hits === count, hits - count);
      const overlay = [...body.querySelectorAll("div")].find((n) => n.textContent === "overlay");
      t.ok("hostile: nothing fixed over the message", !overlay || doc.defaultView.getComputedStyle(overlay).position === "static", overlay?.outerHTML);
      const names = inPart(doc, "li .name").map((n) => n.textContent);
      t.ok("hostile: names without path and direction marks, extensions whole", names.length === 3 && names[0].endsWith("evilfdp.exe")
        && !names.some((n) => /[\\/\u202e]/.test(n)) && names[1] === "invoice.pdf.exe" && names[2] === "notes.txt", names);
      const evil = names[0];
      t.ok("hostile: no Open for a file that can run programs", !item(doc, "invoice.pdf.exe").querySelector("button.open") && !!item(doc, "notes.txt").querySelector("button.open")
        && item(doc, "invoice.pdf.exe").textContent.includes("can run programs"), textOfParts(doc));
      const had = await saved();
      await click(item(doc, "invoice.pdf.exe").querySelector("button.save"));
      const question = state(doc);
      await click(labelled(inPart(doc, ".state button"), "Cancel"), 1500);
      t.ok("hostile: a question before such a file is saved; Cancel saves nothing", question.includes("can run programs") && (await saved()).length === had.length, question);
      await click(inPart(doc, "button.all")[0]);
      await click(labelled(inPart(doc, ".state button"), "Save the others only"), 2500);
      let now = await saved();
      t.ok("hostile: Save all, others only", now.length === had.length + 1 && now.includes("notes.txt"), now);
      await click(item(doc, evil).querySelector("button.save"));
      await click(labelled(inPart(doc, ".state button"), "Save"), 2500);
      now = await saved();
      t.ok("hostile: saved after the question, in the download folder, under the cleaned name", now.includes(evil), [now, state(doc)]);
    });

    await step("body over the limit", async () => {
      const { doc, done } = await show("large");
      const notes = inPart(doc, ".note").map((n) => n.textContent);
      const body = bodies(doc)[0];
      t.ok("large body: said in one sentence", notes.length === 1 && notes[0].includes("too large to show"), notes);
      t.ok("large body: text shown, HTML offered as a file", body.textContent.includes("MARKLARGE") && !body.querySelector("b") && !!item(doc, "body.html"), textOfParts(doc).slice(0, 300));
      t.note(`large body: restored ${done} ms after the message was selected`);
    });

    await step("20 MB of files", async () => {
      const memory = async () => {
        const info = await ChromeUtils.requestProcInfo();
        return Math.round((info.memory + info.children.reduce((sum, c) => sum + c.memory, 0)) / 1048576);
      };
      const start = await memory();
      const { doc, loaded, done } = await show("twenty", "done", 120000);
      const after = await memory();
      t.ok("20 MB: both files listed with their size", inPart(doc, "li").length === 2 && item(doc, "model-1.dwg").textContent.includes("10.0 MB"), textOfParts(doc));
      t.note(`20 MB: message shown after ${loaded} ms, files after ${done} ms; memory of all processes ${start} MB before, ${after} MB after`);
      await click(item(doc, "model-2.dwg").querySelector("button.save"), 300);
      await waitFor(() => state(doc).startsWith("Saved"), "the file", 60000);
      const info = await IOUtils.stat(PathUtils.join(downloads, "model-2.dwg"));
      t.ok("20 MB: saved whole", info.size === 10 * 1024 * 1024, info.size);
    });

    await step("message inside a message", async () => {
      const { doc } = await show("embedded");
      t.ok("embedded: listed as .eml", !!item(doc, "inner minutes.eml"), textOfParts(doc));
      await click(item(doc, "inner minutes.eml").querySelector("button.save"), 2000);
      const eml = await savedText("inner minutes.eml");
      t.ok("embedded: saved .eml holds the message", /^Subject: inner minutes\r\nMIME-Version: 1\.0\r\n/.test(eml), eml.slice(0, 200));
      const windows = () => [...Services.wm.getEnumerator("mail:messageWindow")];
      const tabs = tabmail.tabInfo.length;
      await click(item(doc, "inner minutes.eml").querySelector("button.open"), 300);
      const opened = await waitFor(() => windows()[0] || (tabmail.tabInfo.length > tabs && tabmail.tabInfo.at(-1)), "the opened message", 20000).catch(() => null);
      let text = "";
      if (opened) {
        const about = () => opened.document
          ? opened.document.getElementById("messageBrowser").contentWindow : opened.chromeBrowser.contentWindow;
        await waitFor(() => (text = paneDoc(about()).body.textContent).includes("INNERMARK"), "its text", 20000).catch(() => null);
        if (opened.document) opened.close();
        else tabmail.closeTab(opened);
      }
      t.ok("embedded: Open shows it as a message", text.includes("INNERMARK"), [!!opened, text.slice(0, 200)]);
    });

    await step("reply and forward", async () => {
      const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
      const type = { reply: Ci.nsIMsgCompType.ReplyToSender, forward: Ci.nsIMsgCompType.ForwardInline };
      // the restored content comes after the window; where none is expected this is the time it had
      const open = async (name, kind, comes = true) => {
        const win = await openFromHdr(type[kind], await message(name), "id2");
        const quoteOf = () => editorDoc(win).querySelector(kind === "reply" ? "blockquote[type=cite]" : ".moz-forward-container");
        if (comes) await waitFor(() => quoteOf()?.textContent.includes("MARK"), `the restored body in the ${kind}`, 15000).catch(() => null);
        await sleep(comes ? 1000 : 2500);
        const files = [...win.document.getElementById("attachmentBucket").itemChildren].map((i) => i.attachment.name).join();
        return { win, quote: quoteOf(), files, changed: win.gContentChanged || win.gMsgCompose.bodyModified };
      };
      let one = await open("html", "reply");
      t.ok("reply: the restored body is quoted in place of the message's own text", one.quote.textContent.includes("MARKHTML") && !!one.quote.querySelector("td")
        && !one.quote.textContent.includes("ORIGINAL") && one.quote.getAttribute("cite").includes("reading-html"), one.quote.outerHTML);
      t.ok("reply: header above it, nothing counts as written", !!editorDoc(one.win).querySelector(".moz-cite-prefix > table") && !one.changed, one.changed);
      const before_ = editorDoc(one.win).body.innerHTML;
      cmd(one.win, "cmd_undo");
      await sleep(200);
      const text = editorDoc(one.win).body.textContent;
      cmd(one.win, "cmd_redo");
      await sleep(200);
      t.ok("reply: one undo brings the message's own text back, redo the restored body", text.includes("ORIGINAL-html-END") && !text.includes("MARKHTML")
        && editorDoc(one.win).body.innerHTML === before_, text);
      closeNoSave(one.win);
      one = await open("picture", "reply");
      typeText(one.win, "MYWORDS");
      const sent = await IOUtils.readUTF8(await sendLaterTo(one.win, "winmail-reply"));
      t.ok("reply, stored: words, quote, and the picture as a part", sent.includes("MYWORDS") && sent.includes("MARKPIC") && /src=(?:3D)?"cid:/.test(sent)
        && /Content-Type: image\/png/.test(sent) && !sent.includes("ORIGINAL-picture") && !sent.includes("src=3D\"data:"), sent.slice(0, 3000));
      one = await open("html", "forward");
      t.ok("forward: the restored body and files, no winmail.dat", one.quote.textContent.includes("MARKHTML") && !one.quote.textContent.includes("ORIGINAL")
        && one.files === "plan.pdf,figures.xlsx" && !one.changed, [one.files, one.changed, one.quote.outerHTML]);
      one.win.addressRowAddRecipientsArray(one.win.document.getElementById("addressRowTo"), ["pat@example.test"]);
      const passed = await IOUtils.readUTF8(await sendLaterTo(one.win, "winmail-forward"));
      t.ok("forward, stored: both files whole", passed.includes("plan.pdf") && passed.includes(btoa("PK invented figures")) && !/winmail\.dat/.test(passed)
        && passed.includes("MARKHTML"), passed.slice(0, 3000));
      one = await open("care", "forward");
      t.ok("forward: files that can run programs stay in the winmail.dat, the others stand beside it", one.files === "winmail.dat,data.xyz,list.txt", one.files);
      closeNoSave(one.win);
      one = await open("invitation", "forward");
      t.ok("forward: an invitation with its .ics", one.files === "meeting.ics" && one.quote.textContent.includes("MARKMEET"), [one.files, one.quote.outerHTML]);
      closeNoSave(one.win);
      one = await open("broken", "forward", false);
      t.ok("forward: a damaged winmail.dat stays", one.files === "winmail.dat" && one.quote.textContent.includes("ORIGINAL-broken-END"), one.files);
      closeNoSave(one.win);
      // a reply to a selected part of the text keeps that part
      const hdr = await message("html");
      const { doc } = await show("html");
      const range = doc.createRange();
      range.selectNodeContents(bodies(doc)[0].querySelector("p")); // one word alone the mail program does not take
      const selection = doc.defaultView.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const known = new Set(composeWindows());
      MailServices.compose.OpenComposeWindow(null, hdr, folder.getUriForMsg(hdr), type.reply, Ci.nsIMsgCompFormat.HTML,
        MailServices.accounts.getIdentity("id2"), null, null, selection);
      const win = await waitComposeReady(known);
      await sleep(2500);
      const part = editorDoc(win).querySelector("blockquote[type=cite]");
      t.ok("reply to a selection: only that is quoted", part.textContent.trim() === "MARKHTML restored bold", part.outerHTML);
      closeNoSave(win);
      await setting({ enabled: false, show: "now" });
      one = await open("html", "forward", false);
      t.ok("switched off: a forward carries the message as it came", one.files === "winmail.dat" && one.quote.textContent.includes("ORIGINAL-html-END"), one.files);
      closeNoSave(one.win);
      await setting({ enabled: true, show: "now" });
    });

    await step("message tab and window", async () => {
      const hdr = await message("html");
      tabmail.openTab("mailMessageTab", { messageURI: folder.getUriForMsg(hdr) });
      await sleep(500);
      const tab = tabmail.currentTabInfo;
      const inTab = await waitFor(() => {
        const d = paneDoc(tab.chromeBrowser.contentWindow);
        return bar(d)?.dataset.state === "done" && d;
      }, "the tab", 30000).catch(() => null);
      t.ok("message tab: restored", !!inTab && bodies(inTab)[0].textContent.includes("MARKHTML"));
      tabmail.closeTab(tab);
      const before = new Set(Services.wm.getEnumerator("mail:messageWindow"));
      MailUtils.openMessageInNewWindow(hdr);
      const win = await waitFor(() => [...Services.wm.getEnumerator("mail:messageWindow")].find((w) => !before.has(w)), "a message window");
      const inWindow = await waitFor(() => {
        const d = paneDoc(win.document.getElementById("messageBrowser").contentWindow);
        return bar(d)?.dataset.state === "done" && d;
      }, "the window", 30000).catch(() => null);
      t.ok("message window: restored", !!inWindow && bodies(inWindow)[0].textContent.includes("MARKHTML"));
      win.close();
    });

    // ---- the settings ----
    const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const loads = async () => {
      const times = [];
      for (let i = 0; i < 7; i += 1) {
        await select("html");
        times.push((await select("plain")).loaded);
      }
      return times;
    };
    let on = [];
    await step("message without winmail.dat", async () => {
      const { doc } = await select("plain");
      await sleep(2000);
      t.ok("no winmail.dat: nothing added", !doc.querySelector("[data-cs-reading]") && originalShown(doc), doc.body.innerHTML.slice(0, 600));
      on = await loads();
    });
    await step("module off", async () => {
      await setting({ enabled: false, show: "now" });
      const { doc } = await select("html");
      await sleep(2000);
      t.ok("switched off: nothing added", !doc.querySelector("[data-cs-reading]") && originalShown(doc), doc.body.innerHTML.slice(0, 600));
      const off = await loads();
      t.note(`display of a message without winmail.dat, median of 7: ${median(on)} ms with the module, ${median(off)} ms without`);
    });
    await step("switched on while a message is shown", async () => {
      const { doc } = await select("html");
      await sleep(500);
      await setting({ enabled: true, show: "now" });
      await waitFor(() => bar(doc)?.dataset.state === "done", "the shown message", 15000).catch(() => null);
      t.ok("switched on: the message on screen is restored", bar(doc)?.dataset.state === "done" && !originalShown(doc), doc.body.innerHTML.slice(0, 600));
    });
    await step("options", async () => {
      await background("await b.windows.create(clone({type: 'popup', url: b.runtime.getURL('ui/options/options.html'), width: 600, height: 700}))");
      const options = (v) => v.xulBrowser.currentURI?.spec.includes("/ui/options/options.html");
      const read = "for (let i = 0; i < 50 && !d.getElementById('readingEnabled').labels[0].textContent.trim(); i++) await new Promise((r) => content.setTimeout(r, 100)); "
        + "await new Promise((r) => content.setTimeout(r, 500)); ";
      const texts = await inPage(options, read + "const box = d.getElementById('readingEnabled').closest('section'); "
        + "return {text: box.textContent.replace(/\\s+/g, ' ').trim(), on: d.getElementById('readingEnabled').checked, mode: d.getElementById('readingMode').value};");
      t.ok("options: the two choices with their texts", texts.on === true && texts.mode === "now" && texts.text.includes("Reading winmail.dat")
        && texts.text.includes("show a line with a button"), texts);
      const stored = await inPage(options, "const m = d.getElementById('readingMode'), e = d.getElementById('readingEnabled'); "
        + "m.value = 'ask'; m.dispatchEvent(new content.Event('change', {bubbles: true})); e.click(); "
        + "await new Promise((r) => content.setTimeout(r, 500)); return JSON.stringify((await b.storage.local.get(clone('reading'))).reading);");
      t.ok("options: stored", stored === '{"enabled":false,"show":"ask"}', stored);
      await background("await b.storage.local.set(clone({settings: {language: 'el'}, reading: {enabled: true, show: 'now'}}))");
      await sleep(800);
      const greek = await show("rtf");
      t.ok("Greek texts in the message", inBar(greek.doc, ".title").textContent === "Ανακτήθηκε από winmail.dat", inBar(greek.doc, ".title")?.textContent);
      for (const w of Services.wm.getEnumerator("mail:extensionPopup")) w.close();
      await background("await b.storage.local.clear()");
    });
    await step("ask first", async () => {
      await setting({ enabled: true, show: "ask" });
      const { doc } = await show("html", "asked");
      t.ok("ask: a line with a button, the message as it came", originalShown(doc) && parts(doc).length === 0 && !!inBar(doc, "button.show"));
      await click(inBar(doc, "button.show"), 2000);
      t.ok("ask: the button restores", bar(doc).dataset.state === "done" && bodies(doc)[0]?.textContent.includes("MARKHTML") && !originalShown(doc));
      await setting({ enabled: true, show: "now" });
      const again = await show("rtf");
      t.ok("switched on again: restored at once", bodies(again.doc)[0].textContent.includes("MARKRTF"));
    });

    t.ok("no stored message was changed", (await source()) === before);
  } finally {
    await background("await b.storage.local.clear()").catch(() => null);
    registrar.unregisterFactory(mockId, mockFactory);
    PhishingDetector.warnOnSuspiciousLinkClick = oldWarn;
    DownloadIntegration.launchDownload = oldLaunch;
    DownloadIntegration.launchFile = oldLaunchFile;
    for (const name of ["browser.download.dir", "browser.download.folderList", "browser.download.useDownloadDir"]) {
      Services.prefs.clearUserPref(name);
    }
    server.close();
    about3.threadTree.selectedIndex = -1;
  }
  return t.result();
}
