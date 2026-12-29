# The window "Check for Outlook"

`src/ui/check/check.html` lists, for one compose window, what `CS.checkReport` finds in the message,
takes the writer to the place and runs the offered fixes. The window holds no message and changes
none: the compose tab does, when it is asked. This page is the whole contract between the two, so
that the compose side can be written from it.

| file | holds |
|---|---|
| `compose/check-window.js` | the compose side: answers the five messages; the command `check.window` |
| `ui/check-window-host.js` | the background page: one window for each compose window |
| `ui/panel/check-group.js` | the button of the panel |
| `ui/check/model.js` | what is decided: reading an answer, groups, sentences, the talk with the tab |
| `ui/check/border.js` | draws the border of a picture round it, on the canvas of the picture window |
| `ui/check/check.js`, `check.html`, `check.css` | the page: controls, keyboard, focus |

## How the window is opened

The command `check.window` of the command list and the button "Check for Outlook" on the
Text tab of the panel and in the window of the check before sending (`ui/send/`) send `{ cs: "checkWin.open", tab? }` to the background page; without `tab` it
is the tab of the sender. The answer is the number of the window; for a tab that is not a compose tab
it is `null`, and nothing is opened. The command list refuses a message in plain text; the button opens the
window, which says so. The background page opens it, as a popup window:

```js
messenger.windows.create({
  type: "popup",
  url: messenger.runtime.getURL(`ui/check/check.html?tab=${composeTabId}`),
  width: 520,
  height: 640,
});
```

The background page closes the window when its compose tab is closed, which also happens when the
message is sent. It also answers `{ cs: "checkWin.focus" }` of a compose tab by giving that tab's
window the focus.

One window per compose window. When the writer asks again for a tab that has one, the background
page brings that window to the front and sends, with `messenger.runtime.sendMessage`,

| message | answer of the page |
|---|---|
| `{ cs: "checkWin.again", tab }` | `true`; the page reads the report again. `tab` is the number of the compose tab: a window for another tab, and every other message, gets no answer |

## Messages to the compose tab

The page sends them with `messenger.tabs.sendMessage(tab, message)`. One is out at a time.

| message | arguments | what the tab does |
|---|---|---|
| `checkWin.read` | none | builds the report of the message as it is now |
| `checkWin.show` | `token`, `index` | selects the place of an item, scrolls to it and takes the focus; changes nothing |
| `checkWin.picture` | `token`, `index` | gives the picture of an item whose fix needs `drawn`; changes nothing |
| `checkWin.fix` | `token`, `index`, `force?`, `drawn?` | runs the fix of one item; `drawn` for the one that needs it |
| `checkWin.fixAll` | `token`, `index?`, `force?` | with `index`: the fixes of every item with the `id` of that item. Without: every fix that needs no measurement |

`cs` holds the name, as in `{ cs: "checkWin.fix", token, index }`.

### The report

The answer to `checkWin.read`, and part of the answer to a fix that was made:

```js
{ ok: true, token, items, counts }
```

- `token`: a text that is not empty, or a finite number. New with every report, with a random part. The tab keeps the
  items of the last report with their fixes and the elements they point at.
- `items`: those of `CS.checkReport.build`, as plain data and in its order. The page reads `id`,
  `weight`, `key`, `subs`, `fenced`, `noFix` and of `fix` only whether there is one and its `needs`. It never
  sends a fix back: `index` is the place of the item in this list.
  An item whose fix cannot be made in the message has `fix: null` and `noFix`, the reason: `"body"`,
  it would replace the whole message; `"fenced"`, it would replace an element that holds quoted or
  forwarded text or the signature; `"stays"`, the finding would be there after it (set by `build`).
  The fix whose `needs` is `quote` is the one that may change quoted text.
- `counts`: those of `build`. The page reads `fenced`, `bytes` and `gmailClip`.

### Answer to `checkWin.show`

`{ ok: true }`, or `{ ok: false, error }`. `changed` here means that the token is not that of the last
report or that the element of the item is no longer in the message; `possible` is then `false`, and
`force` has no meaning. An `index` that is no whole number of an item is answered `failed`. Items of
the signature can be shown.

The element is selected as one node, scrolled to the middle of the window, and the compose window
takes the focus. For a finding about the message as a whole (`gmail-clip`, `html-size`) the caret
goes to the start of the message and nothing is selected.

### Answer to `checkWin.picture`

`{ ok: true, data, shown, border }`: the picture as a `data:` address, `{ width, height }` in px as the message
shows it without its border, and `{ width, style, color }` of the border, `width` in pt. The page asks for it
before it sends the `fix` of an item whose `needs` is `drawn`, draws the border round the picture and sends the
result as `drawn`: `{ dataUrl, width, height }`, larger than `shown` by the border on every side. A JPEG
stays one, any other picture becomes a PNG; the pixels of the picture are kept where it has more than are shown.

`refused` with `checkReportFixRefused` is the answer for a picture whose bytes cannot be had without a request (a
remote one), one that did not load or is not shown, and for GIF and SVG: a GIF may move, and a canvas
keeps only its first image. Such fixes run one at a time: "Fix all" leaves them out, and there is no "Fix all of
this kind".

### Answer to `checkWin.fix` and `checkWin.fixAll`

```js
{ ok: true, steps, fixed, left, token, items, counts }
```

`steps` is the number of undo steps the change made, more than 1 only for a `fixAll` on several sides
of fenced text; `fixed` the number of fixes that were made, `left` the number that were refused. The
report is the new one. An answer without a report is followed by `checkWin.read`.

The tab:

1. answers `changed` with `possible: false` when `token` is missing or is not that of its last report.
   An `index` that is no whole number of an item of that report, that of an item without a fix (the
   signature has none), no `index` for `fix`, and nothing that could be fixed are answered `refused`
   with `checkReportFixStale`;
2. answers `changed` when the message is not the one the report was built from: the HTML of the body,
   without the editor's `_moz` attributes, is compared. Nothing is changed then. For `fixAll` the answer
   has `unseen`, the number of findings it would fix that are not in the list of the last report. With `force: true`,
   which the page sends only after the writer chose it, it works on the message as it is now: `fix`
   only on a fix that is still offered for the same element, `fixAll` on every finding of the asked
   sort that the message has now;
3. measures what `needs` asks for: `columns`, the widths of the columns of the table in px;
   `size`, `{ width, height }` of the picture. `drawn` comes with the message;
4. runs `CS.checkReport.applyFixes` on a copy of the body, never on the body itself;
5. for `fixAll`, builds the report of the copy again after every pass and goes on until none of the
   asked kind is left that was not tried. Findings in the signature have no fix;
6. puts the copy into the message, and only when at least one fix was made. When no fix was made it
   answers `refused` with the key of the last refusal, else `checkReportFixStale`.

A replacement cannot reach across a quote, a signature or a forwarded message. So "Fix all" makes one
replacement, which is one undo step, for each run of the writer's text between such parts that has
something to fix. A run the editor does not take stays as it was and its fixes count in `left`.
No fix is offered for the message body itself, nor for an element that holds fenced text, but for the one
whose `needs` is `quote`: it replaces all from the first to the last quote that loses something, so one question
and one undo step serve every quote, and `fixAll` never makes it.
A message of more than 3,000,000 bytes without its pictures is answered `too-large` to `read`, `fix`
and `fixAll`. When a fix makes the message that large, the answer has no report.

A report may leave out `ok` also as the answer to a fix; the tab sends `ok: true`. `fixAll` has to
answer within 30 s.

`possible` of a `changed` answer is `true` when step 2 would do what was asked: for `fix`, the element
is the same and the same fix is offered; for `fixAll`, the message has a finding of the asked sort. It decides whether the page offers to do it.

### Errors

Every answer that is not `ok: true` is `{ ok: false, error, ... }`. A report may leave out `ok`.
The messages are answered only for the Check for Outlook window of this compose tab
(`compose/own-window.js`); any other page of the add-on gets `gone`.

| `error` | from | the page says | and |
|---|---|---|---|
| `changed`, with `possible` (and `unseen`) | show, fix, fixAll | asks the writer | see below |
| `refused`, with `key` | fix, fixAll | the text of `key`: `checkReportFixStale`, `checkReportFixMeasure` or `checkReportFixRefused` (also for any other `key`) | nothing fixed; the list stays |
| `not-applied` | fix, fixAll | `checkWinNotApplied` | the editor did not take the change; the message is as before |
| `hidden-style` | fix, fixAll | `errorHiddenStyle` | the line has a hidden element of another mail; the change could not be undone and was not made |
| `not-restored` | fix, fixAll | `checkWinNotRestored` | the change failed and could not be undone; the page reads again |
| `plain-text` | read, show, fix, fixAll | `checkWinPlainText` | the list is taken away |
| `too-large` | read, fix, fixAll | `checkWinTooLarge` | after `read`, the list is taken away |
| `not-ready` | read, show, fix, fixAll | `checkWinNotReady` | after `read`, the list is taken away |
| `gone` | read, show, fix, fixAll | `checkWinGone` | the list is taken away, except after `show` |
| anything else, `failed` | all | `checkWinFailed` | |

What the page takes for an answer when there is none:

| case | as if |
|---|---|
| no listener answers (`undefined` or `null`) | `not-ready` |
| the sending fails, or the address of the page has no `tab` | `gone` |
| nothing within 10 s (`fixAll`: 30 s) | `no-answer`, said with `checkWinNoAnswer`; a later answer is dropped |
| an answer that is no object | `failed` |

After `no-answer` the tab may have made the change: its token is new then, so the next request of
the page gets `changed` and the writer reads again.

## When the message has changed

The page asks, and changes nothing before the answer. When `unseen` is above 0 the question says how
many findings would be fixed that are not in the list.

| button | does |
|---|---|
| "Fix it in the message as it is now" (only with `possible`) | the same request with `force: true` |
| "Check again" (has the keyboard) | `checkWin.read` |
| "Cancel", or Escape | nothing |

## Before quoted text is changed

The fix whose `needs` is `quote` writes into the quoted message, so the page asks before it sends anything:
"Fix" makes the change, "Cancel" (has the keyboard) or Escape does not. There is no "Fix all of this kind".
When the message has changed meanwhile, the question above follows.

## What the window shows

- A summary: the number of findings, the number for each weight, and the size of the message without
  pictures against the size above which Gmail cuts it.
- The findings by weight, the heaviest first (`lost`, `gmail`, `outlook`, `note`); those of the
  signature in a group of their own, last and without "Fix". At most 500 are listed and the rest is
  counted.
- How many findings are in quoted and forwarded text, in one line.
- After a "Fix all" that took more than one undo step, their number.
- With a finding that has a `noFix`, one sentence that says why.
- "Show" on every finding, "Fix" where there is a fix, "Fix all of this kind" where more than one
  finding of the kind has one, "Fix all that need no measuring", "Check again" and "Close".
- One sentence when nothing is found.

Every text of the message is set as text. The window loads nothing from the network.

## Keyboard

- Every row of buttons is one Tab stop; Left, Right, Home and End move in it. Up and Down go to the
  same button of the finding before or after.
- After a fix the keyboard is on "Show" of the finding that took the place of the fixed one.
- Enter presses the button that has the keyboard; elsewhere it checks again. A held key does
  nothing.
- Escape answers the question with "Cancel", else it closes the window. A fix is in the message as
  soon as it is made, so there is nothing to lose.

## In the add-on

- `compose_scripts` holds `engine/picture.js` and `engine/check-report.js` after `engine/check.js`,
  and `compose/check-window.js`.
- The texts `checkReport…` and `checkWin…` are in `_locales`.
- Nothing is checked while the writer types: a report is built only when the window asks.

## Tests

`test/unit/check-window.test.js` (decisions) and `test/unit/check-window-page.test.js` (the page in
jsdom) run against a compose tab that follows this page, `test/fixtures/check-window/page.js`, with
the real engines on a message. It is a model for the compose side, not the compose side: it has no
editor and no undo, and it measures nothing. `test/e2e/checkwin.js` checks the compose side and the
window in a running Thunderbird.
