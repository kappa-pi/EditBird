/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Mentions: the list at the caret, its keys, the link, the recipient, Backspace, undo and redo, the
// places with no list, plain text, what drafts and sent messages hold, and the time a large address
// book takes. Makes the address books "MentionsTest" and "MentionsBig" (invented contacts) in the
// test profile and needs CS_E2E_OUT.
/* eslint-disable no-undef, no-unused-vars */

const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");

const PEOPLE = [
  ["Quentin Testwell", "Quentin", "Testwell", "quentin@example.com"],
  ["Quincy Testwood", "Quincy", "Testwood", "quincy@example.com"],
  ["Quiller, Quanta", "Quanta", "Quiller", "quanta@example.net"],
  ["Qadir Sample, Architect", "Qadir", "Sample", "qadir@example.org"],
  ["Ξένια Δοκιμάκη", "Ξένια", "Δοκιμάκη", "xenia@example.com"],
  ["Qarl <b>&\"Quote\"", "Qarl", "Markup", "qarl@example.test"],
];
// Names that could make a second recipient or hide who somebody is; and two people of one long name.
const LONG = "Vexlong Person With A Rather Long Name Of The Department And Its Branch Office (North)";
const ODD = [
  ["Vexa\" <second@example.org>, \"y", "Vexa", "One", "vexa@example.com"],
  ["Vexb, second@example.org, Boss", "Vexb", "Two", "vexb@example.com"],
  ["=?UTF-8?Q?Vexc=40example.org=2C?= z", "Vexc", "Three", "vexc@example.com"],
  ["Vexd; Semi \\", "Vexd", "Four", "vexd@example.com"],
  [LONG, "Vexlong", "Person", "vexlong.first@example.com"],
  [LONG, "Vexlong", "Person", "vexlong.second@example.com"],
  ["Vexwide", "Vexwide", "Person", `vexwide.${"w".repeat(50)}@${"m".repeat(60)}.example.com`],
];
const BULK = 5000;
// The limit of the large book in calibrations: a free machine takes 100 ms for this many.
const ROUNDS = 9;
const Q = "<a href=\"mailto:quentin@example.com\">@Quentin Testwell</a>";

function book(name, fill) {
  const found = MailServices.ab.directories.find((d) => d.dirName === name);
  if (found) return found;
  const made = MailServices.ab.getDirectoryFromId(MailServices.ab.newAddressBook(name, "", 101));
  fill(made);
  return made;
}
function addCard(to, [name, first, last, email]) {
  const card = Cc["@mozilla.org/addressbook/cardproperty;1"].createInstance(Ci.nsIAbCard);
  card.displayName = name;
  card.firstName = first;
  card.lastName = last;
  card.primaryEmail = email;
  to.addCard(card);
}

// ---- what a window shows ----
// The list is generated content of the root element: its lines, box and marked line are read from
// the computed style.
const drawn = (win) => editorDoc(win).defaultView.getComputedStyle(editorDoc(win).documentElement, "::after");
const open_ = (win) => !["none", "normal"].includes(drawn(win).content);
const rows = (win) => (open_(win) ? drawn(win).content.slice(1, -1).split(/\\a ?/).map((line) => line.replace(/\\(.)/g, "$1")) : []);
const shown = (win) => rows(win).map((line) => line.slice(line.lastIndexOf("\u2003") + 1));
const chosen = (win) => Number(/(\d+(?:\.\d+)?)px/.exec(drawn(win).backgroundImage)?.[1] ?? 0) / 22;
const boxOf = (win) => {
  const [left, top, width, height] = ["left", "top", "width", "height"].map((name) => parseFloat(drawn(win)[name]));
  return { left, top, width, height, right: left + width, bottom: top + height };
};
// a press and release at a point of the message window
function pressAt(d, x, y, types = ["mousemove", "mousedown", "mouseup"]) {
  const W = d.defaultView;
  for (const kind of types) {
    const count = kind === "mousemove" ? 0 : 1;
    if (W.windowUtils.sendMouseEvent) W.windowUtils.sendMouseEvent(kind, x, y, 0, count, 0);
    else W.synthesizeMouseEvent(kind, x, y, { button: 0, clickCount: count }, {});
  }
}
const html = (win) => editorDoc(win).body.innerHTML;
const recipients = (win) => Object.fromEntries(["to", "cc"].map((field) => [field,
  [...win.document.querySelectorAll(`#${field}AddrContainer mail-address-pill`)].map((pill) => pill.fullAddress)]));
const has = (win, field, email) => recipients(win)[field].some((entry) => entry.includes(email));

const listOpens = (win, count) => waitFor(() => rows(win).length && (count === undefined || rows(win).length === count),
  "the list", 5000, 30);
const listCloses = (win) => waitFor(() => !rows(win).length, "the list to close", 3000, 30);
// long enough for the pause, the search and the recipient
const settle = () => sleep(500);

async function press(win, key, mods) {
  pressKey(win, key, mods);
  await sleep(150);
}
async function type(win, text) {
  typeText(win, text);
  await sleep(60);
}
async function undo(win) {
  cmd(win, "cmd_undo");
  await settle();
}
async function redo(win) {
  cmd(win, "cmd_redo");
  await settle();
}
async function mention(win, text) {
  await type(win, text);
  await listOpens(win);
  await press(win, "Enter");
  await settle();
}

async function setField(value) {
  const win = await openCompose();
  await commandsReady(win);
  await csEval(win, "await browser.storage.local.set({ mention: { field: arg } }); return true;", value);
  closeNoSave(win);
  await sleep(200);
}

async function compose(opts) {
  const win = await freshWin(opts);
  win.document.getElementById("messageEditor").focus();
  return win;
}
// An empty paragraph, or the HTML given, with the caret at `at` (a text) or at its start.
function put(win, content, at_) {
  const d = editorDoc(win);
  d.body.innerHTML = content;
  clearUndo(win);
  if (at_) caretAt(d, at_[0], at_[1]);
  else d.defaultView.getSelection().collapse(d.body.firstChild, 0);
}

// ---- stored drafts ----
function draftsOf(identity) {
  const account = MailServices.accounts.getIdentity(identity);
  return MailUtils.getOrCreateFolder(account.draftsFolderURI || account.draftFolder);
}
const sizeOf = (folder) => (folder.filePath.exists() ? folder.filePath.fileSize : 0);
// Runs a save and returns {raw, html} of the message it stored.
async function saved(identity, save) {
  const folder = draftsOf(identity), before = sizeOf(folder);
  await save();
  await waitFor(() => sizeOf(folder) > before, "the stored draft", 30000);
  await sleep(1500);
  const mbox = readBinary(folder.filePath.path);
  const raw = mbox.slice(mbox.lastIndexOf("\nFrom - ") + 1);
  return { raw, html: htmlOf(raw) };
}
function htmlOf(raw) {
  const at_ = raw.search(/Content-Type: text\/html/i);
  const [head, ...rest] = raw.slice(at_).split(/\r?\n\r?\n/);
  let body = rest.join("\n\n").split(/\r?\n--[-\w]+/)[0];
  if (/quoted-printable/i.test(head)) {
    body = body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  } else if (/base64/i.test(head)) body = atob(body.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(body, (c) => c.charCodeAt(0)));
}
// Nothing of the list: no element after the body, no row, no name that was only listed.
const LIST_TRACE = /listbox|role=|aria-|<slot|shadow|Testwell|Testwood|Quiller|quincy@|qarl@/i;
const afterBody = (text) => text.slice(text.lastIndexOf("</body>") + 7).replace(/\s|<\/html>/g, "");

// ---- cases ----
async function listAndKeys(t) {
  const win = await compose();
  put(win, "<p><br></p>");
  const d = editorDoc(win);
  await type(win, "@");
  await settle();
  t.ok("\"@\" alone opens no list", !rows(win).length, shown(win));
  await type(win, "qu");
  await listOpens(win);
  t.ok("the matches of \"@qu\", the first one chosen", shown(win)[0] === "quentin@example.com"
    && shown(win).includes("quanta@example.net") && shown(win).includes("quincy@example.com") && chosen(win) === 0, shown(win));
  t.ok("the list is not in the message", html(win) === "<p>@qu</p>" && d.documentElement.children.length === 2
    && d.body.childElementCount === 1, d.documentElement.outerHTML.slice(0, 400));
  const caret = d.defaultView.getSelection().getRangeAt(0).getBoundingClientRect();
  const box = boxOf(win);
  t.ok("the list stands at the caret", box.top >= caret.bottom - 1 && box.top <= caret.bottom + 6
    && box.left <= caret.left && box.right <= d.defaultView.innerWidth, { box, caret });
  const count = rows(win).length;
  await press(win, "ArrowDown");
  t.ok("Arrow down chooses the next", chosen(win) === 1, chosen(win));
  await press(win, "ArrowUp");
  await press(win, "ArrowUp");
  t.ok("Arrow up goes round to the last", chosen(win) === count - 1, [chosen(win), count]);
  await press(win, "ArrowDown");
  t.ok("the arrows leave the caret and the text", html(win) === "<p>@qu</p>" && selStr(d) === "0.0:3", [html(win), selStr(d)]);
  await type(win, "e");
  await listOpens(win, 1);
  t.ok("another letter narrows the list", shown(win)[0] === "quentin@example.com", shown(win));
  await type(win, "xx");
  await listCloses(win);
  t.ok("no match closes the list", !rows(win).length, shown(win));
  await press(win, "Backspace");
  await press(win, "Backspace");
  await listOpens(win, 1).catch(() => {});
  await press(win, "Escape");
  t.ok("Escape closes and leaves the text", !rows(win).length && html(win) === "<p>@que</p>", [shown(win), html(win)]);
  await type(win, "n");
  await settle();
  t.ok("after Escape the same \"@\" opens no list", !rows(win).length, shown(win));
  await type(win, " @qu");
  await listOpens(win).catch(() => {});
  t.ok("another \"@\" does", rows(win).length > 1, shown(win));
  await press(win, "Enter", { Shift: true });
  t.ok("Shift+Enter is the editor's", !rows(win).length && !!d.querySelector("br") && !d.querySelector("a"), html(win));

  put(win, "<p><br></p>");
  await type(win, "@quen");
  await listOpens(win);
  await press(win, "Tab");
  await settle();
  t.ok("Tab takes the chosen name", html(win) === `<p>${Q}</p>`, html(win));

  put(win, "<p><br></p>");
  await type(win, "@qu");
  await listOpens(win);
  const index = shown(win).indexOf("quincy@example.com");
  const spot = boxOf(win);
  pressAt(d, spot.left + 20, spot.top + 1 + index * 22 + 11);
  await settle();
  t.ok("a click takes the name clicked", html(win) === "<p><a href=\"mailto:quincy@example.com\">@Quincy Testwood</a></p>"
    && !rows(win).length, html(win));
  t.ok("the keyboard stays in the message", d.hasFocus() && win.document.activeElement?.id === "messageEditor",
    win.document.activeElement?.id);

  put(win, "<p><br></p>");
  await type(win, "@qu");
  await listOpens(win);
  win.document.getElementById("msgSubject").focus();
  await listCloses(win).catch(() => {});
  t.ok("the list closes when the keyboard leaves the message", !rows(win).length, shown(win));
  win.document.getElementById("messageEditor").focus();

  put(win, "<p>a</p>".repeat(60), ["a", 0]);
  d.defaultView.getSelection().collapse(d.body.lastChild.firstChild, 1);
  d.body.lastChild.scrollIntoView({ block: "end" });
  await type(win, " @qu");
  await listOpens(win);
  const low = boxOf(win);
  const line = d.body.lastChild.getBoundingClientRect();
  t.ok("at the lower edge the list stands above the line", low.bottom <= line.bottom && low.top >= 0, { low, line });
  await press(win, "Escape");
}

async function takeAndUndo(t) {
  const win = await compose();
  put(win, "<p><br></p>");
  const d = editorDoc(win);
  await type(win, "hello @quen");
  await listOpens(win);
  await press(win, "Escape");
  t.ok("opening and closing the list adds no undo step", countUndo(win).n === typedSteps, [countUndo(win).n, typedSteps]);
  put(win, "<p><br></p>");
  await type(win, "hello @quen");
  await listOpens(win);
  await press(win, "Enter");
  await settle();
  const taken = `<p>hello&nbsp;${Q}</p>`;
  t.ok("Enter writes the link with the full name", html(win) === taken, html(win));
  t.ok("the person is added to To", has(win, "to", "Quentin Testwell <quentin@example.com>") && !recipients(win).cc.length,
    recipients(win));
  await undo(win);
  t.ok("one undo brings back the typed letters", html(win) === "<p>hello @quen</p>", html(win));
  t.ok("and takes the person off again", !has(win, "to", "quentin@") && has(win, "to", "someone@example.test"), recipients(win));
  await redo(win);
  t.ok("redo brings back the link and the person", html(win) === taken && has(win, "to", "quentin@"), [html(win), recipients(win)]);
  await type(win, " and");
  await settle();
  t.ok("typing after redo stays outside the link", html(win) === `<p>hello&nbsp;${Q}&nbsp;and</p>`, html(win));

  put(win, "<p><br></p>");
  await mention(win, "@quen");
  await type(win, "x y");
  t.ok("typing after a mention stays outside the link", html(win) === `<p>${Q}x y</p>`, html(win));

  put(win, "<p><span style=\"font-size:14pt\">one TWO</span></p>", ["TWO", 0]);
  await mention(win, "@quen");
  await type(win, "q");
  const link = d.querySelector("a");
  t.ok("in formatted text the mention and what follows keep the format", link && d.defaultView.getComputedStyle(link).fontSize
    === d.defaultView.getComputedStyle(link.parentNode).fontSize && link.parentNode.style.fontSize === "14pt"
    && link.nextSibling?.textContent === "q", html(win));

  for (const [name, content, selector] of [["a list item", "<ul><li>one TWO</li></ul>", "li > a"],
    ["a table cell", "<table border=\"1\"><tbody><tr><td>one TWO</td><td>b</td></tr></tbody></table>", "td > a"]]) {
    put(win, content, ["TWO", 0]);
    await mention(win, "@quen");
    t.ok(`a mention in ${name}`, !!d.querySelector(selector) && d.querySelector("a").textContent === "@Quentin Testwell", html(win));
  }

  put(win, "<p><br></p>");
  await mention(win, "@ξενια δοκ");
  t.ok("Greek without accents finds the name with accents", html(win)
    === "<p><a href=\"mailto:xenia@example.com\">@Ξένια Δοκιμάκη</a></p>", html(win));
  put(win, "<p><br></p>");
  await mention(win, "@qarl");
  t.ok("markup in a name stays text", d.querySelectorAll("p *").length === 1
    && d.querySelector("a").textContent === "@Qarl <b>&\"Quote\"", html(win));
}
// the number of undo steps the typing alone made: the same text typed into a window with no list
let typedSteps = null;

async function undoStepsOfTyping() {
  const win = await compose();
  put(win, "<p><br></p>");
  await type(win, "hello #quen");
  typedSteps = countUndo(win).n;
}

async function backspace(t) {
  const win = await compose();
  put(win, "<p><br></p>");
  const d = editorDoc(win);
  await mention(win, "hi @quen");
  await press(win, "Backspace");
  await settle();
  const cut = "<p>hi&nbsp;<a href=\"mailto:quentin@example.com\">@Quentin</a></p>";
  t.ok("Backspace behind a mention cuts it to the first name", html(win) === cut, html(win));
  t.ok("the person stays", has(win, "to", "quentin@"), recipients(win));
  await press(win, "Backspace");
  await settle();
  t.ok("a second Backspace takes the mention out", html(win) === "<p>hi&nbsp;</p>" || html(win) === "<p>hi&nbsp;<br></p>", html(win));
  t.ok("and the person off the recipients", !has(win, "to", "quentin@"), recipients(win));
  await undo(win);
  t.ok("undo brings the mention and the person back", html(win) === cut && has(win, "to", "quentin@"), [html(win), recipients(win)]);
  await undo(win);
  t.ok("another undo the full name", html(win) === `<p>hi&nbsp;${Q}</p>`, html(win));
  await redo(win);
  await redo(win);
  t.ok("redo takes both out again", !d.querySelector("a") && !has(win, "to", "quentin@"), [html(win), recipients(win)]);

  put(win, "<p><br></p>");
  await mention(win, "@qadir");
  await press(win, "Backspace");
  t.ok("\"First Last, title\" is cut to the first name", d.querySelector("a")?.textContent === "@Qadir", html(win));
  put(win, "<p><br></p>");
  await mention(win, "@quiller");
  await press(win, "Backspace");
  t.ok("\"Last, First\" is cut to the first name", d.querySelector("a")?.textContent === "@Quanta", html(win));
  await type(win, " z");
  await press(win, "Backspace");
  await press(win, "Backspace");
  t.ok("Backspace away from the mention is the editor's", d.querySelector("a")?.textContent === "@Quanta", html(win));
  await press(win, "Backspace");
  t.ok("back at its end it takes the whole first name", !d.querySelector("a") && !d.body.textContent.includes("@"), html(win));

  put(win, `<p>x ${Q} y</p>`, [" y", 0]);
  await press(win, "Backspace");
  t.ok("a mention that was there already is cut too", d.querySelector("a")?.textContent === "@Quentin", html(win));
  put(win, "<p>x <a href=\"mailto:a@example.com\">write to us</a> y</p>", [" y", 0]);
  await press(win, "Backspace");
  t.ok("another mail link is left to the editor", d.querySelector("a")?.textContent === "write to u", html(win));
}

async function recipientRules(t) {
  let win = await compose({ to: "Quentin Testwell <quentin@example.com>" });
  put(win, "<p><br></p>");
  const d = editorDoc(win);
  await mention(win, "@quen");
  t.ok("a person the writer added is not added again", recipients(win).to.length === 1, recipients(win));
  await undo(win);
  t.ok("and never taken off", has(win, "to", "quentin@"), recipients(win));

  win = await compose();
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  await mention(win, " @quen");
  t.ok("two mentions of one person, one recipient", recipients(win).to.filter((x) => x.includes("quentin@")).length === 1,
    recipients(win));
  const links = () => editorDoc(win).querySelectorAll("a");
  await press(win, "Backspace");
  await press(win, "Backspace");
  await settle();
  t.ok("with one mention left the person stays", links().length === 1 && has(win, "to", "quentin@"), [html(win), recipients(win)]);
  editorDoc(win).defaultView.getSelection().selectAllChildren(editorDoc(win).body);
  await press(win, "Delete");
  // the recipient is taken off through the background page: the time it takes is not bounded
  await waitFor(() => !has(win, "to", "quentin@"), "the recipient to go", 5000, 30).catch(() => {});
  t.ok("with the last one he goes", !links().length && !has(win, "to", "quentin@"), [html(win), recipients(win)]);

  win = await compose();
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  [...win.document.querySelectorAll("#toAddrContainer mail-address-pill")].find((p) => p.fullAddress.includes("quentin@")).remove();
  await undo(win);
  await redo(win);
  t.ok("a person the writer took off is not put back", !!editorDoc(win).querySelector("a") && !has(win, "to", "quentin@"),
    recipients(win));

  await setField("cc");
  win = await compose();
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  t.ok("set to Cc, the person goes to Cc", has(win, "cc", "quentin@") && !has(win, "to", "quentin@"), recipients(win));
  await undo(win);
  t.ok("and is taken off Cc", !has(win, "cc", "quentin@"), recipients(win));
  await setField("none");
  win = await compose();
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  t.ok("set to none, no recipient is added", !!editorDoc(win).querySelector("a") && recipients(win).to.length === 1
    && !recipients(win).cc.length, recipients(win));
  await setField("to");
}

async function oddNames(t) {
  let win = await compose();
  put(win, "<p><br></p>");
  for (const [name, first, , email] of ODD.slice(0, 4)) {
    const before = recipients(win).to;
    await mention(win, ` @${first}`);
    const after = recipients(win).to;
    t.ok(`${JSON.stringify(name)}: one recipient more, the others as they were`, after.length === before.length + 1
      && before.every((entry, i) => entry === after[i]) && after.at(-1).endsWith(`<${email}>`), after);
  }
  const raw = await IOUtils.readUTF8(await sendLaterTo(win, "mentions-odd"));
  const to = /^To: (.*(?:\r?\n[ \t].*)*)/m.exec(raw)[1];
  t.ok("the stored message goes to them and nobody else", MailServices.headerParser.parseEncodedHeader(to).map((x) => x.email).join() === ["someone@example.test",
    ...ODD.slice(0, 4).map((x) => x[3])].join(), to);

  win = await compose();
  const d = editorDoc(win), W = d.defaultView;
  put(win, "<p><br></p>");
  await type(win, "@vexlong");
  await listOpens(win, 2);
  // how wide a line is really drawn, in the font of the list
  const ruler = d.createElement("canvas").getContext("2d");
  ruler.font = `${drawn(win).fontWeight} ${drawn(win).fontSize} ${drawn(win).fontFamily}`;
  const fits = () => rows(win).every((line) => ruler.measureText(line).width <= boxOf(win).width - 21);
  t.ok("two people of one long name: both addresses can be read", shown(win).join() === "vexlong.first@example.com,vexlong.second@example.com"
    && rows(win)[0].startsWith("Vexlong Person With") && fits(), rows(win));
  await type(win, " ");
  await press(win, "Escape");
  put(win, "<p><br></p>");
  await type(win, "@vexwide");
  await listOpens(win, 1);
  t.ok("an address too long for the line keeps its beginning and end", /^vexwide\.w+\u2026m*\.example\.com$/.test(shown(win)[0]) && fits(), rows(win));
  await press(win, "Escape");
  put(win, "<p><br></p>");
  await type(win, "@example.net");
  await settle();
  t.ok("the domain finds nobody", !rows(win).length, shown(win));
  await press(win, "Enter");
  t.ok("and Enter ends the line", d.querySelectorAll("p").length === 2 && !d.querySelector("a"), html(win));
}

async function keysAndPlace(t) {
  const win = await compose();
  const d = editorDoc(win), W = d.defaultView;
  put(win, "<p><br></p>");
  await type(win, "@quen");
  await listOpens(win);
  await press(win, "ArrowLeft");
  await settle();
  t.ok("the caret moved inside the name closes the list", !rows(win).length, shown(win));
  await press(win, "Enter");
  await settle();
  t.ok("Enter there is the editor's", !d.querySelector("a") && d.querySelectorAll("p").length === 2, html(win));

  put(win, "<p><br></p>");
  await type(win, "@qu");
  await listOpens(win);
  typeText(win, "zz");
  pressKey(win, "Enter");
  await settle();
  t.ok("Enter before the answer, and nothing matches: the line ends", !rows(win).length && d.querySelectorAll("p").length === 2
    && d.body.firstChild.textContent === "@quzz", html(win));

  put(win, "<style>html:root:root::after { content: \"x\" !important; display: none !important; }</style><p><br></p>");
  W.getSelection().collapse(d.body.lastChild, 0);
  await type(win, "@quen");
  await settle();
  await press(win, "Enter");
  await settle();
  t.ok("a list the message hides takes no key", !d.querySelector("a") && d.querySelectorAll("p").length === 2, html(win));

  for (const [name, content, inner] of [["a block span", "<div><span style=\"display:block;margin-left:40px\">one</span></div>", "span"],
    ["main and aside", "<main><aside style=\"border:1px solid red\">one</aside></main>", "aside"]]) {
    put(win, content, ["one", 3]);
    await mention(win, " @quen");
    t.ok(`a mention in ${name} writes no second box`, d.querySelectorAll(inner).length === 1 && !!d.querySelector(`${inner} a`), html(win));
  }

  const size = [win.outerWidth, win.outerHeight];
  win.resizeTo(420, 430);
  await sleep(800);
  put(win, `${"<p>l</p>".repeat(Math.max(1, Math.floor(W.innerHeight / 40)))}<p>mid</p>${"<p>l</p>".repeat(3)}`, ["mid", 3]);
  W.scrollTo(0, 0);
  await type(win, " @e");
  await listOpens(win);
  const box = boxOf(win), count = rows(win).length;
  t.ok("in a low window every row is inside it", box.top >= 0 && box.bottom <= W.innerHeight && count >= 1, [box, W.innerHeight, count]);
  const seen = new Set(shown(win));
  const first = shown(win)[0];
  for (let i = 0; i < 8 && !(i && shown(win)[chosen(win)] === first); i++) {
    seen.add(shown(win)[chosen(win)]);
    await press(win, "ArrowDown");
  }
  t.ok("the arrows bring the other rows into it", chosen(win) >= 0 && chosen(win) < count && seen.size > count, [count, [...seen]]);
  t.note(`low window: pane ${W.innerWidth} x ${W.innerHeight} px, ${count} rows drawn, ${seen.size} reached`);
  await press(win, "Escape");
  win.resizeTo(...size);
  await sleep(500);

  put(win, "<p>l</p>".repeat(60), ["l", 1]);
  W.getSelection().collapse(d.body.childNodes[30].firstChild, 1);
  d.body.childNodes[30].scrollIntoView({ block: "center" });
  await type(win, " @qu");
  await listOpens(win);
  const top = boxOf(win).top;
  W.scrollBy(0, 20);
  await sleep(300);
  t.ok("the list follows the text", Math.abs(top - 20 - boxOf(win).top) <= 2, [top, boxOf(win).top]);
  W.scrollTo(0, 0);
  await sleep(300);
  t.ok("and closes when the name is out of sight", !rows(win).length, boxOf(win));
}

async function switchedOff(t) {
  const win = await compose();
  const d = editorDoc(win);
  const set = async (value) => {
    await csEval(win, "await browser.storage.local.set({ mention: arg }); return true;", value);
    await sleep(300);
  };
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  await type(win, " @qu");
  await listOpens(win);
  await set({ enabled: false, field: "to" });
  t.ok("switched off: an open list closes", !rows(win).length, shown(win));
  await type(win, "e");
  await settle();
  await press(win, "Enter");
  t.ok("\"@\" is ordinary text", !rows(win).length && d.querySelectorAll("a").length === 1 && d.querySelectorAll("p").length === 2, html(win));
  put(win, `<p>x ${Q} y</p>`, [" y", 0]);
  await press(win, "Backspace");
  await settle();
  t.ok("Backspace takes one letter", d.querySelector("a")?.textContent === "@Quentin Testwel", html(win));
  put(win, "<p>none</p>", ["none", 4]);
  await type(win, "x");
  await settle();
  t.ok("no recipient changes", has(win, "to", "quentin@"), recipients(win));
  await set({ enabled: true, field: "to" });
  put(win, "<p><br></p>");
  await type(win, "@qu");
  await listOpens(win).catch(() => {});
  t.ok("switched on: the list is back in the same window", rows(win).length > 1, shown(win));
  await press(win, "Escape");
}

async function places(t) {
  const win = await compose();
  const d = editorDoc(win);
  const none = async (name, content, at_, typed) => {
    put(win, content, at_);
    await type(win, typed);
    await settle();
    t.ok(`no list ${name}`, !rows(win).length, shown(win));
  };
  await none("in an address or a word (a@b)", "<p><br></p>", null, "mail a@qu");
  await none("after a word of bold letters", "<p><b>ab</b>cd</p>", ["cd", 0], "@qu");
  await none("inside a link", "<p><a href=\"https://example.com\">see here</a></p>", ["see here", 3], " @qu");
  await none("in a link that starts the line", "<p>see https://example.com/?a=1,</p>", ["1,", 2], "@qu");

  const reply = await compose({ reply: true });
  const r = editorDoc(reply);
  await sleep(1500);
  const quiet = async (name, text, off) => {
    caretAt(r, text, off);
    await type(reply, " @qu");
    await settle();
    t.ok(`no list ${name}`, !rows(reply).length, shown(reply));
  };
  await quiet("in the quoted message", "Source para", 6);
  if (r.querySelector(".moz-signature")) {
    const walker = r.createTreeWalker(r.querySelector(".moz-signature"), 4);
    const node = walker.nextNode();
    r.defaultView.getSelection().collapse(node, node.length);
    await type(reply, " @qu");
    await settle();
    t.ok("no list in the signature", !rows(reply).length, shown(reply));
  } else t.ok("the reply has a signature", false, html(reply));
  // a line of the writer's own above the quoted message
  const own = r.createElement("p");
  own.append(r.createElement("br"));
  r.body.querySelector(".moz-cite-prefix").before(own);
  r.defaultView.getSelection().collapse(own, 0);
  await mention(reply, "@quen");
  t.ok("a mention above the quote of a reply", own.querySelector("a")?.textContent === "@Quentin Testwell"
    && has(reply, "to", "quentin@"), html(reply).slice(0, 600));
}

async function plainText(t) {
  const win = await compose({ plain: true });
  const d = editorDoc(win);
  await type(win, "hi @quen");
  await listOpens(win);
  await press(win, "Enter");
  await settle();
  const text = () => d.body.textContent.replace(/\u00a0/g, " ");
  t.ok("plain text: the name is written as text", text() === "hi @Quentin Testwell" && !d.querySelector("a"), html(win));
  t.ok("plain text: the person is added", has(win, "to", "quentin@"), recipients(win));
  await undo(win);
  t.ok("plain text: undo takes the name and the person", text() === "hi @quen" && !has(win, "to", "quentin@"), [text(), recipients(win)]);
}

async function twoWindows(t) {
  const first = await compose();
  put(first, "<p><br></p>");
  await type(first, "@qu");
  await listOpens(first);
  const second = await openCompose();
  await commandsReady(second);
  second.document.getElementById("messageEditor").focus();
  put(second, "<p><br></p>");
  await mention(second, "@quin");
  t.ok("a second window has its own list and recipients", editorDoc(second).querySelector("a")?.textContent === "@Quincy Testwood"
    && has(second, "to", "quincy@") && !has(first, "to", "quincy@") && !editorDoc(first).querySelector("a"), html(second));
}

async function editorAfterTheList(t) {
  const win = await compose();
  put(win, "<p>abc</p><p>def</p>", ["abc", 3]);
  const d = editorDoc(win);
  await type(win, " @qu");
  await listOpens(win);
  await press(win, "Escape");
  await press(win, "ArrowDown");
  await press(win, "End");
  await type(win, "g");
  await press(win, "ArrowUp");
  await press(win, "Home");
  await type(win, "0");
  await press(win, "Enter");
  t.ok("arrows, Home, End and Enter after a list", html(win) === "<p>0</p><p>abc @qu</p><p>defg</p>", html(win));
  cmd(win, "cmd_selectAll");
  await type(win, "new");
  t.ok("Ctrl+A and typing after a list", d.body.textContent === "new", html(win));
  put(win, "<p>one two</p>", ["one two", 0]);
  const range = d.createRange();
  range.setStart(d.body.firstChild.firstChild, 5);
  range.setEnd(d.body.firstChild.firstChild, 6);
  const at_ = range.getBoundingClientRect();
  pressAt(d, at_.left, at_.top + at_.height / 2, ["mousedown", "mouseup"]);
  await type(win, "X");
  t.ok("a click places the caret after a list", html(win) === "<p>one tXwo</p>", html(win));
}

// Drafts, the automatic save and Send Later, each while the list is open.
async function traces(t, eml) {
  for (const [name, save] of [["a draft", (win) => () => win.goDoCommand("cmd_saveAsDraft")],
    ["the automatic save", (win) => () => { win.gContentChanged = true; win.AutoSave(); }]]) {
    const win = await compose();
    put(win, "<p><br></p>");
    await type(win, "text @qu");
    await listOpens(win);
    const output = editorOf(win).outputToString("text/html", 0);
    t.ok(`${name}: the editor writes nothing of the open list`, !LIST_TRACE.test(output) && !afterBody(output)
      && /<p>text @qu<\/p>/.test(output), output);
    let open = 0;
    const stored = await saved("id1", async () => {
      open = rows(win).length;
      await save(win)();
    });
    t.ok(`${name} saved while the list is open holds nothing of it`, open > 0 && !LIST_TRACE.test(stored.html)
      && !afterBody(stored.html) && stored.html.includes("<p>text @qu</p>"), { open, html: stored.html });
    t.note(`${name}: rows open after the save ${rows(win).length}, stored tail ${JSON.stringify(stored.html.slice(-60))}`);
  }

  let win = await compose({ subject: "mentions sent" });
  put(win, "<p><br></p>");
  await mention(win, "@quen");
  await type(win, " and @qu");
  await listOpens(win);
  const path = await sendLaterTo(win, "mentions-sent");
  eml.push(path);
  const sent = htmlOf(readBinary(path));
  t.ok("a message sent while the list is open holds the link and nothing of the list", sent.includes(Q)
    && !/listbox|role=|<slot|shadow|Testwood|Quiller|quincy@|qarl@/i.test(sent) && !afterBody(sent), sent);
}

// The choice on the options page: shown, stored, and there again when the page is opened anew.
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
  const open = () => inPage(background, "await b.windows.create(clone("
    + "{type: 'popup', url: b.runtime.getURL('ui/options/options.html'), width: 600, height: 700}));");
  const box = await (async () => {
    await open();
    const seen = await inPage(options, "const e = d.getElementById('mentionEnabled'); await new Promise((r) => content.setTimeout(r, 1500)); "
      + "const was = e.checked, label = e.labels[0].textContent.trim(); e.click(); await new Promise((r) => content.setTimeout(r, 300)); "
      + "const off = (await b.storage.local.get('mention')).mention; e.click(); await new Promise((r) => content.setTimeout(r, 300)); "
      + "return {was, label, off, on: (await b.storage.local.get('mention')).mention};");
    await inPage(options, "content.setTimeout(() => content.close(), 0);");
    await sleep(1000);
    return seen;
  })();
  t.ok("the options page switches mentions off and on", box.was === true && box.label && box.off.enabled === false && box.off.field === "to"
    && box.on.enabled === true, box);
  const read = "const e = d.getElementById('mentionField'); "
    + "for (let i = 0; i < 50 && !e?.labels[0].textContent.trim(); i++) await new Promise((r) => content.setTimeout(r, 100)); "
    + "await new Promise((r) => content.setTimeout(r, 500)); "
    + "return {value: e.value, label: e.labels[0].textContent.trim(), choices: [...e.options].map((o) => o.value + ':' + o.text)};";
  await open();
  const first = await inPage(options, read);
  t.ok("the options page offers To, Cc and none, To chosen", first.value === "to" && first.label
    && first.choices.length === 3 && first.choices.every((c) => c.split(":")[1]), first);
  const stored = await inPage(options, "const e = d.getElementById('mentionField'); e.value = 'cc'; "
    + "e.dispatchEvent(new content.Event('change')); await new Promise((r) => content.setTimeout(r, 300)); "
    + "return (await b.storage.local.get('mention')).mention;");
  t.ok("a choice is stored", stored?.field === "cc", stored);
  await inPage(options, "content.setTimeout(() => content.close(), 0);");
  await sleep(1000);
  await open();
  const again = await inPage(options, read);
  t.ok("and shown when the page is opened anew", again.value === "cc", again);
  await inPage(options, "content.setTimeout(() => content.close(), 0);");
  await sleep(500);
}

// What a fixed piece of text work takes now, the middle of five: the limit of the large book grows
// with it where the machine is busy (test/unit/calibrate.js does the same for the unit tests).
function calibration() {
  const times = [0, 1, 2, 3, 4].map(() => {
    const t0 = performance.now();
    let length = 0;
    for (let i = 0; i < 20000; i++) length += `Πλήθος${i} Zelda`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().length;
    return performance.now() - t0 + (length ? 0 : 1);
  });
  return times.sort((a, b) => a - b)[2];
}

async function speed(t) {
  book("MentionsBig", (made) => {
    for (let i = 0; i < BULK; i++) {
      const n = String(i).padStart(4, "0");
      const greek = i % 4 === 0;
      addCard(made, [greek ? `Δοκιμή Πλήθος${n}` : `Zelda Bulk${n}`, greek ? "Δοκιμή" : "Zelda",
        greek ? `Πλήθος${n}` : `Bulk${n}`, `bulk${n}@example.test`]);
    }
  });
  // a changed contact: the address books are read again at the next name
  const big = MailServices.ab.directories.find((d) => d.dirName === "MentionsBig");
  const card = big.childCards.find((c) => c.primaryEmail === "bulk0003@example.test");
  const fresh = `fresh${Date.now() % 1000000}`;
  card.displayName = `Zelda Bulk0003 ${fresh}`;
  big.modifyCard(card);
  await sleep(500);
  const win = await compose();
  put(win, "<p><br></p>");
  const slowBefore = calibration();
  const times = await csEval(win, "const out = []; for (const query of arg) { const t0 = performance.now(); "
    + "const found = await browser.runtime.sendMessage({ cs: 'mention-search', query }); "
    + "out.push([query, found.length, Math.round(performance.now() - t0)]); } return out;",
  [fresh, "zel", "zelda b", "bulk49", "δοκ", "πληθοσ0", "quen", "example", "zzz", "z", "δοκιμη πληθος4996"]);
  t.note(`5,000 contacts, [query, found, ms], the first one with the first load: ${JSON.stringify(times)}`);
  const slowest = Math.max(...times.slice(1).map((x) => x[2]));
  const taken = [slowBefore, calibration()];
  const limit = Math.max(100, ROUNDS * Math.max(...taken));
  t.note(`calibration ${taken.map((x) => x.toFixed(1)).join(" and ")} ms, limit ${Math.round(limit)} ms`);
  t.ok("a book of 5,000 answers within a calibrated limit (100 ms on a free machine) after the first load", slowest <= limit
    && times[1][1] === 8 && times[4][1] === 8, times);
  t.ok("a changed contact is found at the next name", times[0][1] === 1, times[0]);
  // a read that fails is not kept: the name is found a second later
  const page = [...ExtensionParent.GlobalManager.getExtension(ENV.addonId).views].find((v) => v.viewType === "background");
  if (!page) throw new Error("no background page");
  const failing = (on) => new Promise((resolve) => {
    const mm = page.xulBrowser.messageManager, name = "cs-e2e-books-" + Math.random().toString(36).slice(2);
    mm.addMessageListener(name, function listener() { mm.removeMessageListener(name, listener); resolve(); });
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(on
      ? "{ const w = content.wrappedJSObject, c = w.browser.addressBooks.contacts; w.csList = c.list; "
        + "c.list = Cu.exportFunction(() => w.Promise.reject(new w.Error('no contacts')), w); sendAsyncMessage('" + name + "'); }"
      : "{ const w = content.wrappedJSObject; w.browser.addressBooks.contacts.list = w.csList; sendAsyncMessage('" + name + "'); }"), false);
  });
  const ask = (query) => csEval(win, "return (await browser.runtime.sendMessage({ cs: 'mention-search', query: arg })).length", query);
  await failing(true);
  card.displayName = `Zelda Bulk0003 again${fresh}`;
  big.modifyCard(card);
  await sleep(500);
  const during = await ask(`again${fresh}`);
  await failing(false);
  await sleep(1100);
  const later = await ask(`again${fresh}`);
  t.ok("after a read that failed the next name reads again", during === 0 && later === 1, [during, later]);
  typeText(win, "@zelda bulk4997");
  const t0 = Date.now();
  await listOpens(win, 1);
  t.note(`from the last letter to the list: ${Date.now() - t0} ms (with the pause of 80 ms)`);
  t.ok("the list of a large book", shown(win)[0] === "bulk4997@example.test", shown(win));
  await press(win, "Escape");
}

async function suite() {
  const t = checker();
  if (!ENV.outDir) throw new Error("set CS_E2E_OUT: stored messages must be written to files");
  const eml = [];
  book("MentionsTest", (made) => PEOPLE.forEach((person) => addCard(made, person)));
  book("MentionsOdd", (made) => ODD.forEach((person) => addCard(made, person)));
  try {
    await setField("to");
    await undoStepsOfTyping();
    for (const run of [listAndKeys, takeAndUndo, backspace, recipientRules, oddNames, keysAndPlace, switchedOff, places, plainText, twoWindows,
      editorAfterTheList, (x) => traces(x, eml), optionsPage, speed]) {
      // a case that stops short counts as one failure, and the others still run
      await run(t).catch((e) => t.ok(`case ${run.name} ran to its end`, false, `${e.message} ${e.stack}`));
    }
  } finally {
    await setField("to").catch(() => {});
    closeAll();
  }
  return t.result({ eml });
}
