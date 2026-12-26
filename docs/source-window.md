# The HTML source window: the page

The window shows the HTML of the message being written as text, and puts an edited text back into
the message. `docs/source-view.md` describes the engine (`CS.source`); this file describes the page
in `src/ui/source/` and the two messages it exchanges with the compose side. The page never changes
the message itself.

## Files

| File | Content |
|---|---|
| `source.html`, `source.css` | the window: static controls, light and dark |
| `source.js` | connects the controls to the parts below |
| `flow.js` | read, check, apply, close; takes the editor, the sender, the questions and the display as arguments, so it runs under Node |
| `model.js` | pure functions: lines and columns, indenting, find and replace, stored values, the check of an answer, the text keys for what the engine says, the place of an entry of the lists |
| `editor.js` | the adapter around the `textarea` |

The page loads DOMPurify and the engine (`css-text.js`, `sanitize.js`, `output-rules.js`,
`island.js`, `source.js`) as classic scripts and its own files as modules. It loads nothing from
the network and shows no rendered view of the message: all text of the message is put into the page
with `textContent` or into the field.

## What the window does

- **Editor.** Line numbers, wrapping on or off, text size from 10 to 28 (usual 14), Tab and Shift+Tab indent by two spaces, Escape followed by Tab leaves the field, caret line and
  column, find and replace (Ctrl+F, Ctrl+H, F3 and Shift+F3 for the next and the previous one) and go to
  line (Ctrl+G) inside the page. A text that is the field's already is not set again, so the field's own
  undo goes on after Apply when the message took the text as it was typed; else it starts anew.
- **Long texts.** A key does nothing that reads the whole text. Lines, counts and line numbers are
  worked out again 300 ms after the last key; only the numbers in view are drawn. Up to 100,000
  characters the text is also checked 700 ms after that; beyond, only when "Check" is pressed or on
  Apply. Work on more than 20,000 characters is announced before it starts.
- **Two scopes.** "Own text only" (the usual one) shows one part the writer wrote; the other parts
  appear as read-only lines above and below. It opens with the part that holds the caret; to edit another
  one, put the caret there and press "Read again". "Whole message" shows everything, with a warning. A
  message without own text opens with it. A change of scope asks first when there are changes not applied.
  An own part with nothing in it is not listed. The first line says which message the window is about; it
  follows the subject when the window gets the focus.
- **Apply.** An unchanged text sends nothing. Otherwise the text is prepared in the page; when
  something will be removed from what was edited, a part that is not the writer's was changed, or the
  edit brings in errors of the output check, the window asks, lists each entry and offers "go to". What
  the output check finds in a block from before the edit is only in the list under the field. The output
  check never blocks. When all that is new would be removed again, nothing is sent.
- **Parts that others wrote.** Only the smallest run of elements that was changed is written anew: the text
  of one cell, one paragraph, one list, a table when its rows or cells were changed. Everything else in the
  quote, header or signature stays byte for byte, in the stored message too. The part that is written anew
  gets the form of the mail program: an empty cell in it gets a `<br>`, and what HTML text cannot say, such as a
  paragraph inside a paragraph, is split. The question before Apply says so. What the mail program
  does not take is named with its place, and the message stays as it was.
- **A tag left open.** An inline tag such as `<b>` without its end tag is closed at the end of the block it
  was typed in, not at the end of the message; the list under the field says which one, also after Apply.
- **Marks of other parts.** What makes a quote, a reply line, a forwarded message or a signature
  (`type="cite"`, the classes `moz-signature`, `moz-cite-prefix`, `moz-forward-container`) is taken away from
  text that is new in an own part, and listed. The element and its content stay. A part that has its mark
  keeps it. A block from the library is treated the same way.
- **Apply, OK, Cancel, Read again.** OK applies and closes. Cancel, Escape and "Read again" ask first
  when there are changes not applied. While the window waits for an answer, Cancel and Escape end the wait
  and nothing else. The wait ends by itself after 2 minutes.
- **No edit is lost without a word.** An edited text that cannot be applied stays in the field, or goes to
  a read-only field below it, to copy from, when the message is read again. Its folded values get
  stand-ins with numbers from 1000001 on, so a piece copied from it brings the value it had. When the
  compose window is closed or the message is sent, a window without edits closes; one with edits stays,
  says that they were not applied, and only lets the text be copied.
- **Keys.** Each row of buttons and each list is one tab stop with the arrow keys inside. Enter runs OK,
  except in the text field, on a button, a check box or a list, and in the search and line fields, where it
  does what they say. A question keeps the keyboard inside it, starts on the choice that loses nothing, and Escape
  takes that choice.

## Where the engine runs

| Step | Runs in | Calls | Why |
|---|---|---|---|
| reading | compose side | `parts`, `startRun`, `toText`, `snapshot`, `hold`, `heldRun`, `known` | only it has the nodes of the message |
| reports while typing and the question before Apply | page | `fromText`, `prepare` on a copy | a list to read before anything is touched; no message round trip |
| applying | compose side | `target`, `heldRun`, `prepare`, then the steps of the change | the authority: it inserts only what it cleaned itself, and compares with the real nodes |

The page's copy is the DOM of the text as it was read, in an inert document. Its run is the whole
copy, so only edited stretches are cleaned and listed, as on the compose side. The compose side
may still find more to ask about; it then refuses and the window asks.

## The contract

Both messages go with `tabs.sendMessage` to the compose tab. Every answer is an object. A tab that
does not answer counts as `not-ready`. `test/fixtures/source-window/compose.js` is a compose side after
this contract, on a plain body.

The page checks an answer whole before it uses any of it (`readAnswer` of `model.js`): `ok` is `true` or
`false`, and every field has the type given here. A wrong answer changes nothing in the window: it says so
and can only read again.

### What the compose side keeps

For each token it gave: `{scope, snapshot: CS.source.snapshot(body, run), held: CS.source.hold(body, run)}`.
The token itself is `{id}`, opaque to the page: `held` has nodes in it and cannot be sent. The last 8
tokens that were given or used are enough, since a window uses only its newest one. A token that is not
there any more counts as a part that is gone. All of it goes when the page of the compose window goes.

### `source.read`

Arguments: `{cs: "source.read", scope: "own" | "whole", token?}`.

| | Run that is read | `part` |
|---|---|---|
| `whole` | the whole body | `same-part` with a token |
| `own`, no token | `CS.source.startRun(body, caret)`: the own part that holds the caret; with the caret in a fenced part the own part nearest above it, else the first own part | not given |
| `own`, a token, `CS.source.heldRun(body, held)` gives a run | that run, whatever its text is now | `same-part` |
| `own`, a token that is not kept or whose part is gone | as without a token | `other` |

`caret` is the node where the selection of the message starts. An empty body is the run
`{first: null, last: null}`.

Answer:

```
{ ok: true, scope, text, folds, parts, token, addresses, part? }
```

| Field | Content |
|---|---|
| `text`, `folds` | from `CS.source.toText` of the run. The folds come back with Apply, with those of a text that was kept added: the compose side keeps none |
| `parts` | one per entry of `CS.source.parts`: `{kind, readOnly, holds?, blocks, excerpt, edited, empty?}`; `empty: true` for a part without text, picture, line and table; `excerpt` is up to 80 characters of its text without style sheets, scripts and comments, `edited` is true for the part in `text` (scope `own`) |
| `token` | opaque to the page, never null here |
| `at` | only when no token was sent: the place in `text` where the caret of the message stands; the window puts the field's caret there |
| `part` | only when a token was sent: `same-part` or `other`. It is never found by comparing texts |
| `addresses` | `CS.source.known` of the body, without those already in `folds` |

Errors, as `{ok: false, error}`: `too-large` (with `problems`; `toText` gave no text), `no-own` (scope
`own`, `startRun` gave null and the body is not empty), `plain-text`, `not-ready` (the message is not
ready to be changed yet), `bad-argument` (a wrong type, also of the token, or a scope that is not the token's),
`command-failed` (an exception).

Both messages are answered only for the source window of this compose tab (`compose/own-window.js`);
any other page of the add-on gets `{ok: false, error: "gone"}`.

### `source.apply`

Arguments: `{cs: "source.apply", scope, token, text, folds, agreed: {removed, fence}}`.

The compose side, in this order:

1. A token that is not kept gives `changed`; a scope that is not the token's gives `bad-argument`.
2. `run = CS.source.target(body, snapshot)` and `CS.source.heldRun(body, held)`: when one is null, or they
   are not the same run, `changed`. Both are needed: the first says that the text is as it was read, the
   second that it is the same part.
3. `CS.source.prepare(text, folds, {window, root: body, run, known: CS.source.known(body)})`. A problem
   with `line` 0 whose message starts with "the text is too large" or "the message is too large" gives
   `too-large`; every other problem gives `problems`.
4. A removal without `agreed.removed` gives `removed`; an entry of kind `fence` without `agreed.fence`
   gives `fence`.
5. No change: success with `steps: 0`.
6. Checks step 2 again, since the writer may have typed in a pause: `changed`.
7. Counts what the editor would take out and put in: more than 40,000 elements gives `part-too-large`, more
   than 50 places `too-many-places`, both with `size` and `limit`.
8. Applies the places of the entries (`own`, `fence`: its `spots`; `insert`: at `anchor`) from the last to
   the first, each as **one undo step** of the editor. One edit in the own text is one step; own text and
   quote edited together are two, since the editor has no way to join two changes. `steps` says how many,
   the question before Apply and the window tell the writer.

Steps 1 to 7 change nothing. `refused` is for a change that the door does not start.

The mail program warns about a script that runs for 5 seconds. Steps 3 and what follows step 8 are done in
slices of 100 ms with a pause between them (`prepareSteps`); step 6 to 8 are one piece, and step 7 keeps it
short. Calls are answered one after the other.

Answer: `{ok: true, steps, scope, text, folds, parts, token, addresses}` with the fields of a fresh
read of the same part. When the part has no nodes left and the body is not empty: `text: ""` and
`token: null`, and the window asks to read again.

| `error` | Meaning | With |
|---|---|---|
| `changed` | the message is not as it was read; nothing applied | |
| `problems` | the text cannot be applied | `problems` |
| `fence` | a change inside a part that is not the writer's, not agreed | `fence`: the kinds |
| `removed` | something would be removed, not agreed | `removed`: as from `prepare` |
| `refused` | the door does not start the change; nothing applied | |
| `too-large` | beyond the engine's limits | `problems` |
| `part-too-large`, `too-many-places` | more than one call of the editor may do; nothing applied | `size`, `limit` |
| `not-applied` | the editor did not take it; the message is as before | `where`: `{kind, excerpt}` of the place |
| `hidden-style` | the place has a hidden element beside what was edited (see the end of the next part); the message is as before | `where` |
| `not-restored` | the editor took part of it and it could not be taken back | `steps` |
| `plain-text`, `not-ready`, `bad-argument`, `command-failed` | as for `source.read` | `steps` when an exception came after a step |

An error with `steps` above 0 means part of the change is in the message; the window says so and
accepts no further Apply until it has read again.

**After `changed`** the window reads again with the old token. It offers "apply to the new state"
only when the answer says `part: "same-part"` and the text and the folded values are the ones it had
read. Otherwise there is "read again", which keeps the edited text below the field, or "cancel". An
answer without `part` counts as `other`. Nothing is overwritten without a choice.

**An answer that comes too late** is not used. The change may be in the message all the same: the token
then does not fit any more, so a second Apply gives `changed` and is not applied twice.

### What the door does for it

`src/compose/source-window.js` turns each entry into one call of the door, each one undo step with the
check of the result:

| Entry | Call |
|---|---|
| `own` | `CS.door.replace` of each of its `spots`; without `nodes` the run is taken away |
| `fence` | the same with the option `fence: true`, only after `agreed.fence`, with a check that what stands beside the place is as it was |
| `insert` | `CS.door.insert(parent, index, nodes)`: new nodes at a place where no block is replaced |

The places are read as paths before the first step. When one fails, the ones done before it are taken back
with `CS.door.undo`; if that is not possible the answer is `not-restored` with `steps`.

The editor does not take every place: not a paragraph right behind a comment, nor one that is alone in its
parent but for blanks. The same change is then tried with the element before it, with the one behind it, and
with the parent, as long as the editor leaves what is taken in as it is.

The editor cannot undo an insert with a `<meta>`, `<link>`, `<style>`, `<title>` or `<base>` at its top. The door
leaves such an element out when it stands at the start or the end of the run. One within the change, or a
`<meta>`, `<link>` or `<base>` right behind it, which the editor would drop, gives `hidden-style`. Taking the element
itself out in this window can be undone.

## The compose side and the background page

- `engine/source.js` is a compose script; the two messages are answered by `src/compose/source-window.js`.
  The command `source.window` (panel, foot of the Format text tab; Alt+Shift+U) asks the background page to open the window.
  In a plain-text message it answers `plain-text` and opens nothing.
- `src/ui/source/background.js` opens the window: `ui/source/source.html?tab=<compose tab id>`, type
  `popup`, at the stored `sourceBounds` (`validBounds` of `model.js`, usual size 760 x 560), one per
  compose window; a second call brings it to the front. Which window belongs to which tab is kept in
  `storage.session`, so it is not lost when the event page sleeps.
- **Before sending:** in `compose.onBeforeSend` it sends `{cs: "source?", tabId}` with
  `runtime.sendMessage`; the window of that tab answers `{windowId, dirty}`. With `dirty: true` the send is
  cancelled, the window comes to the front and `{cs: "source.held", tabId}` makes it say why. No answer:
  there is nothing to ask. The mail program fires `onBeforeSend` for Send, Send Later, Ctrl+Enter and
  sending in the background; saving a draft or a template and auto-save do not fire it and are not stopped.
- **Closing.** The close button of the window asks the page as a browser tab does: with edits that are
  not applied the mail program asks whether to leave the page, and only that answer drops them.
- **The keyboard.** After Apply it stays in the window. After OK and Cancel the window closes: the
  background page then focuses the compose window and sends its tab `{cs: "focus"}`, so that typing goes on
  in the message.
- **Permissions.** Nothing new: `compose` and `storage` are enough for the page, and the window is opened
  with `windows.create`, which needs none.

Stored by the page in `storage.local`: `sourceView` `{fontSize, wrap}` and `sourceBounds`
`{left, top, width, height}`. When its compose tab is closed the window closes itself, unless it holds edits.

## Another editor component

The rest of the page uses only the object of `createEditor`: `getText`, `setText`, `getSelection`,
`setSelection`, `replaceRange`, `goTo`, `markLine`, `marked`, `position`, `focus`, `setReadOnly`,
`release`, `setWrap`, `setFontSize`, `layout`, `flush`, `onUpdate`, `onCaret`. A component takes its
place by offering the same calls; its file, its licence and its entry in `VENDOR.md` come with it,
and it takes over the gutter, the mirror and the band of the page. Offsets are those of the text with
`\n` line ends; lines and columns start at 1.
