# End-to-end suites

These run inside a real Thunderbird or Betterbird, through its Marionette port. They load the add-on
from `src/` as a temporary add-on, open compose windows, type, run commands and read the message.
Nothing is sent: keep the test profile without a working SMTP server.

## A throw-away test profile

Make a folder for the profile once and reuse it. Put a `user.js` in it that sets
`marionette.port`, keeps the mail program from asking questions, and defines:

- a Local Folders account,
- two identities: `id1`, and `id2` with "compose in HTML" and an HTML signature,
- `offline.send.unsent_messages` = 2, so that "Send later" only stores the message.

Give both identities a name and an address: the suites read them from the compose window.

Start it with a separate instance, never your everyday profile:

```
thunderbird -marionette -remote-allow-system-access -no-remote -profile <folder>
```

Thunderbird 161 needs the environment variable `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` beside the flag, set in
the shell that starts it. Without it every suite ends with "System access is required".

The suites run on Betterbird 153 and Thunderbird 161. The first line of a suite names the program it ran in;
where the two rightly differ, a case asks for the version (`PROGRAM` in `lib.js`) and expects what is right there.

## Running a suite

```
python test/e2e/run.py <marionette port> test/e2e/<suite>.js
```

The runner needs only the Python standard library. It prints one line per check and
`<suite>: PASS n / FAIL m`, and ends with code 0 when nothing failed.

| Environment variable | Meaning |
|---|---|
| `CS_E2E_OUT` | folder for the results (`<suite>.json`) and the stored messages; `commands.js`, `text.js` and `para.js` need it |
| `CS_E2E_TIMEOUT` | seconds a suite may take (default 1800) |
| `CS_E2E_XPI` | a built package (`dist/*.xpi`) to install as the temporary add-on instead of `src/`; its add-on id must be the one in `src/manifest.json`, and `listcmds` still evaluates the compose scripts from `src/` |

Stored messages that a suite returns are checked with `node tools/lint-output.mjs`; each file counts
as one check.

A suite that works in a loop has to pause (`await sleep(10)`) at least every second. The program stops a
script of an add-on that runs for five seconds without a pause (`dom.max_ext_content_script_run_time`)
and asks in a dialog; on a hidden desktop nobody answers it, and the program hangs.

| Suite | What it checks |
|---|---|
| `smoke.js` | the add-on loads and typed text arrives |
| `door.js` | the door when an insert fails, when the engine leaves nothing or has nothing to do, and the text beside what it replaces |
| `tables.js` | the door on tables: nesting, spans, neighbours, cell selections |
| `big.js` | 1,000 cells, a picture of several MB, the scroll position |
| `reply.js` | the door in a reply, next to the quote |
| `chain.js` | several changes in a row, then undo and redo of all of them |
| `lists.js` | the door on lists and runs of paragraphs |
| `edges.js` | every kind of island against every neighbour and parent |
| `commands.js` | the commands: undo and redo, selection, stored message, reply, refusals, messages, state |
| `text.js` | the character commands, also in cells, across a quote and at a caret |
| `para.js` | the paragraph commands, the horizontal line and the format of the whole message |
| `paste.js` | paste and drop: clips of every source in every mode, whole selections of Word and Excel as the clipboard holds them, places, limits, "paste again", pictures, the panel, menu and options for it |
| `painter.js` | the format painter: commands, button, mouse, what ends it, quotes, a second window, dark and light |
| `pictures.js` | the picture commands on one of two identical pictures, stored message, a saved draft, a quote |
| `send.js` | the check before sending: stop, window, "send anyway", option, sizes, what did not load, a paste that is not finished, time |
| `ui.js` | the panel, the pinned window, the painter's button, the "Picture" tab, the context menu, the shortcuts, the options and the Greek texts |
| `reading.js` | `winmail.dat` in a shown message: body, pictures, files, Save and Open, cards, limits, hostile content, reply and forward, the settings. It builds its messages, stores them in Local Folders/TestReading and needs `CS_E2E_OUT` |
| `replyheader.js` | the reply header in compose windows: reply, reply all and forward, the header's HTML, original and signature byte-equal, caret, undo and redo, the options, windows left alone, the stored message. It stores its messages in Local Folders/TestHeader and needs `CS_E2E_OUT` |
| `mentions.js` | the list behind `@`: keys and click, the link, undo and redo, the recipient, Backspace, Greek names, places with no list, plain text, drafts and sent messages taken while it is open, hostile and long names, a low window, the option, 5,000 contacts. Makes the address books MentionsTest, MentionsOdd and MentionsBig in the test profile; needs `CS_E2E_OUT` |
| `styles.js` | styles and paragraph boxes: every built-in style, own styles, boxes, the keyboard repairs, the quote, the stored messages, their shortcuts, menu entries and the panel page; needs `CS_E2E_OUT` |
| `listcmds.js` | the `list.*` and `legal.*` commands, the keys in lists, the mail program's own list buttons, a list pasted from Word, the stored messages, the menu entries and the panel page; needs `CS_E2E_OUT` |
| `picturewin.js` | the picture window: how it opens, crop, turn, size, caption, link, placing, a remote and a quoted picture, a changed and a removed one, two compose windows, the stored message; needs `CS_E2E_OUT` for the last |
| `tablewin.js` | the table window: one action of each group with apply, undo and redo, the stored message, a saved and a new table, hidden rows, a hostile table, changes behind its back, a quoted table, undo in the message after an apply, a table deleted and undone, the caret after an apply, new tables in list items and with a window open, two compose windows, closing, the menu and panel entries; needs `CS_E2E_OUT` |
| `sourcewin.js` | the HTML source window: opening at the caret, Apply with exact HTML and undo, what is removed, a message that changed meanwhile, the whole message with a quote, the close button, sending with edits not applied, two compose windows; needs `CS_E2E_OUT` |
| `library.js` | the Quick Parts window: saving a selection (text, cells, list items, pictures), inserting with and without fields, undo and redo, F3 with a short name, hostile and imported blocks, quotes, two compose windows, plain text, the context menu, the stored message. The file picker is replaced by one that answers by itself; needs `CS_E2E_OUT` |
| `checkwin.js` | the window "Check for Outlook": a clean message, every kind of finding with "Show" and "Fix", one undo step each, "Fix all" in one run and in several runs between quotes, the text beside an inline fix, quoted and signature text, the answers about what has no fix, what came in since and what is too large, a message changed behind the window, two compose windows, closing, a saved draft, the stored message, plain text, a small window; needs `CS_E2E_OUT` |
| `settingsio.js` | export and import on the options page: into an empty state byte for byte, over a changed state, refused entries, broken, large and hostile files, the language; the page's buttons are clicked and the file is put into its field, so no file dialog opens |

The door selects its island in one fixed way. Other ways (from before to after the island, its
contents, from the first to the last text) were tried and break tables or lists; that evidence is not
part of this repository.
