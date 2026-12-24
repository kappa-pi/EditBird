# The window "Check for Outlook"

`src/ui/check/check.html` lists, for one compose window, what `CS.checkReport` finds in the message,
takes the writer to the place and runs the offered fixes. The window holds no message and changes
none: the compose tab does, when it is asked. This page is the whole contract between the two, so
that the compose side can be written from it.

| file | holds |
|---|---|
| `ui/check/model.js` | what is decided: reading an answer, groups, sentences, the talk with the tab |
| `ui/check/check.js`, `check.html`, `check.css` | the page: controls, keyboard, focus |

## How the window is opened

The background page opens it, as a popup window:

```js
messenger.windows.create({
  type: "popup",
  url: messenger.runtime.getURL(`ui/check/check.html?tab=${composeTabId}`),
  width: 520,
  height: 640,
});
```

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
| `checkWin.show` | `token`, `index` | selects the place of an item and scrolls to it; changes nothing |
| `checkWin.fix` | `token`, `index`, `force?` | runs the fix of one item |
| `checkWin.fixAll` | `token`, `index?`, `force?` | with `index`: the fixes of every item with the `id` of that item. Without: every fix that needs no measurement |

`cs` holds the name, as in `{ cs: "checkWin.fix", token, index }`.

### The report

The answer to `checkWin.read`, and part of the answer to a fix that was made:

```js
{ ok: true, token, items, counts }
```

- `token`: a text that is not empty, or a finite number. New with every report. The tab keeps the
  items of the last report with their fixes and the elements they point at.
- `items`: those of `CS.checkReport.build`, as plain data and in its order. The page reads `id`,
  `weight`, `key`, `subs`, `fenced` and of `fix` only whether there is one and its `needs`. It never
  sends a fix back: `index` is the place of the item in this list.
- `counts`: those of `build`. The page reads `fenced`, `bytes` and `gmailClip`.

### Answer to `checkWin.show`

`{ ok: true }`, or `{ ok: false, error }`. `changed` here means that the element of the item is no
longer in the message.

### Answer to `checkWin.fix` and `checkWin.fixAll`

```js
{ ok: true, steps, fixed, left, token, items, counts }
```

`steps` is the number of undo steps the change made, `fixed` the number of fixes that were made,
`left` the number that were refused. The report is the new one. An answer without a report is
followed by `checkWin.read`.

The tab:

1. answers `changed` when `token` is not that of its last report, or the message is not the one the
   report was built from. Nothing is changed then;
2. with `force: true`, which the page sends only after the writer chose it, works on the message as
   it is now, and only on a fix that is still offered for the same element;
3. measures what `needs` asks for: `columns`, the widths of the columns of the table in px;
   `size`, `{ width, height }` of the picture;
4. runs `CS.checkReport.applyFix` on a copy of the body, never on the body itself;
5. for `fixAll`, builds the report of the copy again after every fix and goes on until none of the
   asked kind is left that was not tried. Findings in the signature have no fix;
6. puts the copy into the message in one undo step, and only when at least one fix was made.

`possible` of a `changed` answer is `true` when step 2 would do what was asked: the element is the
same and the same fix is offered. It decides whether the page offers to do it.

### Errors

Every answer that is not `ok: true` is `{ ok: false, error, ... }`. A report may leave out `ok`.

| `error` | from | the page says | and |
|---|---|---|---|
| `changed`, with `possible` | show, fix, fixAll | asks the writer | see below |
| `refused`, with `key` | fix, fixAll | the text of `key`: `checkReportFixStale`, `checkReportFixMeasure` or `checkReportFixRefused` (also for any other `key`) | nothing fixed; the list stays |
| `not-applied` | fix, fixAll | `checkWinNotApplied` | the editor did not take the change; the message is as before |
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

The page asks, and changes nothing before the answer:

| button | does |
|---|---|
| "Fix it in the message as it is now" (only with `possible`) | the same request with `force: true` |
| "Check again" (has the keyboard) | `checkWin.read` |
| "Cancel", or Escape | nothing |

## What the window shows

- A summary: the number of findings, the number for each weight, and the size of the message without
  pictures against the size above which Gmail cuts it.
- The findings by weight, the heaviest first (`lost`, `gmail`, `outlook`, `note`); those of the
  signature in a group of their own, last and without "Fix". At most 500 are listed and the rest is
  counted.
- How many findings are in quoted and forwarded text, in one line.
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

## What the add-on has to add

- The compose side that answers the four messages, with `engine/picture.js` and
  `engine/check-report.js` in `compose_scripts` after `engine/check.js`.
- The command that opens the window, and in the background page the one window per tab.
- The texts `checkReport…` and `checkWin…` in `_locales`.

## Tests

`test/unit/check-window.test.js` (decisions) and `test/unit/check-window-page.test.js` (the page in
jsdom) run against a compose tab that follows this page, `test/fixtures/check-window/page.js`, with
the real engines on a message. It is a model for the compose side, not the compose side: it has no
editor and no undo, and it measures nothing.
