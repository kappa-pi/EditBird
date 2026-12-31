# The table window

`src/ui/table/table.html` is an extension page that changes the layout and the format of one table
of a message, or makes a new one. It is opened as `table.html?tab=<id of the compose tab>`, with
`&new=1` for a new table. It works on its own copy of the table. It never touches the message: it
asks the compose tab by the messages below. The text of the cells is not edited in it.

The compose side of these messages is `compose/table-window.js`; `ui/table-window-host.js` opens the
window from the background page.

## The page

With a table: the table on white, as wide as a line of the message, with a head for every column and
row outside it, and the controls in five tabs (Layout, Cells, Borders, Size, Styles). `Undo` and
`Redo` step through the changes of the copy: 100 steps back, on very large tables at least 50. `OK`
sends the table and closes, `Apply` sends it and stays, `Cancel` closes and asks first when there is
something the message does not have; during a send it waits for the answer. A table inside a cell has
the button `Outer table`.

Without a table: a grid picker of 10 columns and 8 rows, typed numbers (up to 1000 rows, 63
columns and 5000 cells), the width (whole line, fit the columns, or a given length) and what the
table starts from (a preset, a table style or a saved table). `Insert` puts it into the message.

| Keys | |
|---|---|
| arrows, Home, End; with Ctrl: first and last cell | move; with Shift: extend the selection |
| Tab, Shift+Tab on the table | next and previous cell; past the last or first one the keyboard leaves the table |
| Ctrl+A on the table | select all cells |
| Ctrl+Z; Ctrl+Y or Ctrl+Shift+Z | undo and redo in the window (not while typing in a field); with a Greek layout the same keys |
| Enter | the default action (`OK` or `Insert`), also on the grid picker; in a field it takes what was typed, on another button it presses it |
| Escape | puts back a field or list that is being changed, else `Cancel` |

A row of buttons is one Tab stop with arrow keys inside. The window's own close button asks through
`beforeunload` while there are changes. The mail program shows its own question then ("Leave page"
or "Stay on page"), once the user has clicked or typed in the window; before that it asks nothing. One closing
brings one question: Escape and `Cancel` the window's own, the close button of the window the program's
(the same in Betterbird 153 and Thunderbird 161). Only who presses the close button while the window's own question
stands gets the program's too.

Row heights are given in cm or pt. Rows are sorted with `Sort…` in the tab Layout, see "Sort".

## What an action changes

The window works on the table as it is in the message and changes only what the writer acts on.

- A table that was not changed is not sent. A copy that was undone to the start is byte for byte
  what came in.
- The engine brings the whole table into one form before every operation (`docs/tables.md`).
  `keep.js` takes that back wherever the action itself changed nothing: attributes, styles, classes,
  Office properties, `<col>` elements, short rows and empty cells stay as they were. A table that is
  already in that form gets the engine's result as it is.
- A line belongs to the cells on both its sides, and the widths of the columns to all their cells:
  an action on one of them can change the neighbour in that one thing. An Office property that
  says the same as a changed value goes with it, or Outlook would show the old one.
- New rows, columns and cells have the look of their neighbour in a form that travels (`safe.js`):
  inline, no classes, no Office properties, sizes in pt, colours as `#rrggbb`, font names with
  spaces in quotes and a generic family last.
- Hidden rows, columns and cells stay in the table and stay hidden. The page shows them hatched,
  they can be selected, and a sentence says that the message does not show them. Hidden and visible
  cells are not merged with each other.
- Cells chosen apart in the message (Ctrl and click) stay apart: shading, borders, alignment, cell
  margins and header cells go on these cells only; every other action takes the whole rectangle around
  them, and the window says so before the first action. A selection made in the window is a rectangle.
- Shading acts on the selected cells only. "No colour" also takes away a fill that a row or the
  table gives to them; the other cells of that row or table keep it.

For tables of Word, Excel, LibreOffice and Gmail no rule of `CS.out` finds more after an action than
before it.

The page shows a cleaned copy (`CS.sanitize.clean`): a picture that is not written into the message
is a box with its size and address, links go nowhere, nothing folds or moves, and nothing is loaded
from the network. This cleaning is for the display only.

An action that leaves more than 500 cells, or works on more than 300,000 characters, says
"Working" before it starts.

## Sort

`Sort…` opens a form over the window; a table of one row has nothing to sort and the button is off.
The form has up to three keys, each with a column, a type (automatic, text, number, date) and
ascending or descending; the number format (automatic, 1.234,56, 1,234.56), which a refusal of the
engine can ask for; and "The first row is a header", on every time the form opens. With a table style
that has a header row it is on and cannot be switched off: the style would make a header of whatever
row came first, and cells of the old header and of the new one would change. Enter is `OK`, Escape is
`Cancel`, Tab goes round the form. The first key starts with the leftmost selected column.

A column is named by the text of its cell in the first row, when that row is a header by the choice,
stands in `thead` or is made of `th` cells; else it is `Column n`. So is a column whose cell there is
empty. A text that two columns share is followed by `(Column n)`, a long one is cut.

- **Which rows.** A selection that reaches over more than one row, and is more than one merged
  cell, sorts those rows only (the form says so); any other selection sorts the body. The rows that
  `docs/table-sort.md` keeps in place stay: `thead`, `tfoot`, the total row of a table style and,
  with the header choice, the first row and the rows of `th` cells. Without the choice the first
  row and rows of `th` cells move like the others.
- **What changes.** The order of the rows and nothing in them. In a table with a table style the
  fill would move with its row, so the style is laid out again (`CS.table.style.applyAgain`) when a
  row has moved; bands stay where they were. A fill, a text colour, a bold or a line of the writer,
  one that the style does not give to that place, goes with its cell; so does "No colour" on a cell
  of a banded row. A line goes with both cells it lies between. A band colour in a row where the
  style has none, and a row without its band, come from rows put in or deleted since: they get the
  band of their new place. Widths stay.
- **Merged cells.** A cell that is merged over rows that would move refuses the sort, also one that
  only reaches into the selected rows from above. The table stays as it was.
- **Hidden rows** are not told apart, as the engine has it: they are read and sorted by their text
  like the others, take their new place and stay hidden. A hidden first row is the header when
  "The first row is a header" is on.
- **Undo.** A sort is one step; an order that the table already has is no step. The message gets it
  only with `Apply` or `OK`, by `tableWin.apply` like every other change.
- **After it** the first sorted row is selected. The notice line says how many rows were sorted, or
  that they were in this order already; for a column of numbers which decimal mark was read and what
  decided it; for a column of text or dates that it was read so, when its type was automatic; and how
  many cells could not be read like the rest of their column. A refusal shows the sentence of the
  engine.
- **Language.** Text is ordered, and a number such as "1.500" read, in the language chosen in the
  options, else in that of the system (`navigator.language` of the window; when that names no
  language, in English). `tableWin.read` says no language of the message.
- **The form again.** It starts with the last choice while the table has the same number of columns.
  After a refusal it opens again at once, with the reason in it.

When the message changed meanwhile, changes that hold a sort are not applied to the new table: with
other texts the rows would stand elsewhere, and what was done after the sort would act on rows the
writer did not choose. The window says so and offers reading the table again, or `Cancel`. A sort
that was undone, or that the message already has, does not count.

## Small windows and large text

Below 44 rem width and 30 rem height, which is also the usual window with text at 200 % and more, header, table and
controls scroll together. The table keeps 40 % of the window at its top while the controls pass below it, and
the buttons stay at the foot.

## Files

| File | Job | Needs the page |
|---|---|---|
| `copy.js` | the copy of the table with undo, redo and replay | no |
| `ops.js` | the actions, made of calls of the table engine | no |
| `keep.js` | an action changes only what it is about | no |
| `safe.js` | the form of new cells | no |
| `selection.js` | the cell selection | no |
| `sorting.js` | which rows a sort takes, the names of the columns, what is said afterwards | no |
| `state.js` | what the controls show for a selection; which cells are hidden | no |
| `session.js` | the messages, and what happens when the message changed | no |
| `newtable.js` | a new table from rows, columns, width and style | no |
| `models.js` | the list of saved tables | no |
| `values.js` | units, limits, colours | no |
| `display.js` | the cleaned copy that is shown | no |
| `page.js`, `preview.js`, `controls.js`, `sortform.js`, `newpanel.js`, `modelpanel.js`, `dom.js` | the page | yes |

## Messages

The window sends `{cs: <name>, ...}` with `browser.tabs.sendMessage(tabId, message)`, the form of all
messages of the add-on (`docs/ui.md`). Every answer is an object with the boolean `ok`. A refusal is
`{ok: false, error}`, `error` one of the texts below. An error the window does not know, an answer of
another form, or an exception count as `not-ready`.

The compose script reads and changes only for the window of its own compose tab
(`ui/table/table.html?tab=<that tab>`, `compose/own-window.js`); any other page of the add-on gets
`gone`.

The window waits 10 seconds for an answer. Then it says in a sentence that none came and that the
message should be looked at before trying again. An answer to `tableWin.apply` or `tableWin.insert`
that comes later is still taken: the window then knows that the message has the change.

Numbers are finite JavaScript numbers. Lengths on screen are CSS px of the message, without its zoom.

### `tableWin.read`

| Argument | |
|---|---|
| none | the table that was clicked (context menu) or that holds the caret; none there: a new table |
| `token` | the table of an earlier read, as it is now (asked after `changed`) |
| `token`, `outer: true` | the table that holds the table of this token in one of its cells |
| `fresh: true` | no table is wanted, only the surroundings of a new one |

Of nested tables the innermost one that holds the clicked element or the caret is meant.

Answer:

| Field | Type | |
|---|---|---|
| `ok` | `true` | |
| `token` | text, or `null` without a table | opaque; given back with the next message. Every answer gives a new one |
| `was` | text or left out | with `token` asked: the token of the state the table was found in, see below |
| `table` | text or `null` | `outerHTML` of the `<table>` as it stands in the message; `null`: there is none, or `fresh` |
| `outer` | boolean | `true` when this table stands in a cell of another one |
| `font` | `{family: text or null, sizePt: number or null, color?: text}` | the font the message names for the text where the table is or would go; `null`: it names none, and the cells of a new table name none either; `color` only when it is not that of the message |
| `lineWidthPx` | number above 0 | the width of a line of text there; inside a cell the inner width of the cell |
| `measured` | array of numbers above 0, or `null` | the width of every column of the grid on screen in px, from the left. Always given with a table: without it a table that says no widths cannot get new columns |
| `cell` | `{row, col}` or left out | the place in the grid, from 0, clicked or holding the caret; of a merged cell any of its places |
| `cellTo` | `{row, col}` or left out | with `cell`, when several cells are selected in the message: the far corner of the selection, so that the window opens with the same cells selected |
| `apart` | list of `{row, col}` or left out | the cells chosen one by one that do not fill the rectangle from `cell` to `cellTo` |

`font` and `lineWidthPx` are given in all four cases.

Errors: `not-ready`, `plain-text`, `fence` (the table is quoted text or part of a signature),
`gone` (with `token`: there is no such table any more; with `outer`: none around it), `too-large`
(more than 3,000,000 characters, 1000 rows, 63 columns or 5000 places), `too-deep` (nested deeper than
the command layer takes).

### `tableWin.other`

| Argument | |
|---|---|
| `token` | of the read, or of the last apply |

Answer: `{ok: true, other}`. `other` is `true` when the table clicked or holding the caret is not the table
of the token. It gives no token. "Table properties…", chosen while the window is open on a table, asks
this: a window with nothing to lose then reads the table at the caret; one with changes not applied
keeps its table and says so.

### `tableWin.apply`

| Argument | |
|---|---|
| `token` | of the read, or of the last apply |
| `html` | the whole table; `""` deletes it |

Answer: `{ok: true, token}`, the token for the table as it is now. A deleted table leaves one empty
paragraph, `<p><br></p>`, in its place with the caret in it; the answer is then `{ok: true, token: null}`
and the window goes on with a new table.

| `error` | Meaning; the message is unchanged unless said |
|---|---|
| `changed` | the table is not what it was when the token was given. Nothing is written |
| `gone` | there is no such table any more |
| `fence`, `plain-text`, `not-ready` | as above |
| `too-large`, `too-deep` | the compose side cannot take the HTML |
| `picture` | a picture has an address that is not kept; `detail` is its text or address |
| `content` | the table holds something that is seen and is not kept; `detail` is the name of the element |
| `unsettled` | the HTML is broken: it reads differently each time it is parsed, or loses rows or cells on the way, so it cannot be checked |
| `not-applied` | the editor did something else; it was undone |
| `hidden-style` | the line has a hidden element of another mail, so the change could not be undone |
| `not-restored` | as above, and undo did not bring the message back |

The caret stays in its cell, or where it is when it stands outside the table.

**How `changed` and `gone` are decided.** A token stands for one state of the table: the element, the
child indexes from the body down to it, and its HTML at that moment. A read with a token and an apply
add a state to the same table; the last 20 are kept. The compose side looks for the table in this order:

1. the element of the state, when it is in the document;
2. the element of another state of the same table: after an apply, an undo in the message brings back
   the element from before it, a redo the one after it;
3. the table at the child indexes of a state, when its HTML is that of the state. A table that was
   another one when the token was given is not taken, and two tables with this HTML count as none.

Nothing found is `gone`. A table found in another state, or with another HTML than the state has, also
when only a cell's text changed, is `changed`. A change elsewhere in the message is none. The answer of
a read with a token holds `was`, the token of the state that was found, so that the window knows which
of its changes the message has.

On `changed` the window reads the table again with the token and asks: apply its changes to the new
table (offered only when the grid has the same shape and every action succeeds there), read again,
or cancel. On `gone` it offers reading again or cancelling. It never sends without a new answer of
the writer. When reading again fails the window keeps its changes.

### `tableWin.insert`

| Argument | |
|---|---|
| `html` | a `<table>` followed by `<p><br></p>`; anything else is `not-applied` |
| `token` | `null` for a new table; the token of the open table when a saved table is inserted beside it |

The place: with `token: null` after the block that holds the caret; an empty paragraph with the caret
is replaced. In a list item the table goes into the item, after the line that holds the caret. Inside a
cell it goes into the cell, after the block there that holds the caret, as
long as the nesting is not `too-deep`. With a token: after that table; a paragraph is put between the two
when none follows it, or they would become one table in some programs.

Answer: `{ok: true}`. With `token: null` it should also hold `token`, `table` and the fields of a read, so
that the window can go on with the new table. With a token, that token stays valid.

Errors: `not-ready`, `plain-text`, `fence`, `gone` (with a token), `picture`, `content`, `unsettled`,
`not-applied`, `hidden-style`, `not-restored`, `too-large`, `too-deep`.

### `tableWin.gone`

Sent by the add-on to the window with `browser.runtime.sendMessage`, without an answer:
`{cs: "tableWin.gone", tab: <id of the compose tab>, what: "table" | "window"}`.

| `what` | When | The window |
|---|---|---|
| `"table"` | the table of the last token is no longer in the message | says so, keeps its copy, `OK` and `Apply` cannot be used until it is found again; `Try again` reads anew |
| `"window"` | the compose window was closed or the message was sent | closes when there is nothing that was not applied; else says so and keeps its copy to look at |

A message for another tab is ignored.

### `tableWin.found`

Sent like `tableWin.gone`: `{cs: "tableWin.found", tab, token}`. The table is in the message again, or
an undo or redo there put it into another state; `token` is that of the state. When the window has
changes that the message does not have, it says in a sentence that the table changed and that `Apply`
writes the version shown; the changes are all those since that state, also ones that were applied and
then undone in the message. A state the window does not know is read again when nothing would be lost,
else `Apply` asks as after `changed`.

## Storage

In `storage.local`:

| Key | Content |
|---|---|
| `tableModels` | `[{id, name, model}]`, at most 50, unique names; `id` is a random text; `model` is what `CS.table.model.save` returns |
| `recentColors` | the recent colours, shared with the panel |

Every change of `tableModels` reads the stored list, changes one entry and stores it, under a lock
(`navigator.locks`), so that two windows never lose each other's tables; the windows follow
`storage.onChanged`. A name that is taken, also one taken by another window meanwhile, is asked about. A
replaced table gets a new `id`.

A saved table that `CS.table.model.validate` refuses stays in the list, marked, so that it can be
deleted; it cannot be inserted. An entry that cannot be read at all is not shown, is counted in a
sentence, and stays in the storage. The window opens also when the storage does not work.

## Ways in, and the compose side

- The context menu of the message has "Table properties…" on a table of the writer's own and "New
  table…" everywhere; the panel has both in the "Table" group of its Insert page. The command is
  `table.window`, `{fresh: true}` for a new table.
- One window for each compose window, `type: "popup"`, about 900 x 640; a second call brings it to
  the front. A call for a new table also sends it `{cs: "tableWin.fresh", tab}`: without unapplied
  changes it goes on with a new table at the caret, else it says that the changes come first. It is
  usable from 480 x 360.
- The table of a call from the menu is the one that was clicked, as long as no key or mouse button
  went to the message since; otherwise the one at the caret or selection.
- A table is changed through `CS.door`, so one apply is one undo step. What the window sends goes
  through `CS.sanitize.safe` first, which takes out what can act and nothing else:

| Content of the table | What an apply does with it |
|---|---|
| `script`, `iframe`, `frame`, `frameset`, `portal`, `template`, `noembed`, `noframes`, `base`, `meta`, `link`, `param`, `source`, `track` | removed |
| event attributes, `srcdoc`, `http-equiv`, `autofocus` | removed |
| the marks of a quote, a reply line, a forwarded message and a signature (`type="cite"` of a `blockquote`, the `moz-` class names) | the mark is removed, the element stays |
| `noscript`, `plaintext` | the element goes, its content stays |
| an address that runs or that nobody can follow (`javascript:`, `data:` in a link, a relative one that was not there) | the attribute is removed |
| a picture: `data:image/*` of any type, `cid:`, `http(s):`, and any other that was there | stays, also as the background of a cell |
| a picture with an address that is not kept (`javascript:`, `data:` that is no picture) | refused, `picture` |
| `form`, `input`, `button`, `select`, `option`, `textarea` without an address | stays |
| the same with `action`, `formaction` or `src`; `svg`, `object`, `embed`, `applet`, `audio`, `video` | refused, `content` |
| hidden rows and texts, classes, styles, Office properties, comments, `math`, the empty lines at the start of a `pre` | stays |

- `too-deep`: more than 200 elements inside each other below the body.
- A table that only a `<div align="right">` of another program puts on the right, and that says nothing of its
  place, is given to the window with the margins of a table on the right, so that the window shows it there. They
  are not written into the message unless the place is changed.
- A table on the right that is selected and deleted or typed over takes its block along. For Delete and Backspace
  `compose/commands.js` does the same where the block has an `id`, and takes one of several tables out of such a block
  without leaving a line. The caret then goes to the start of the paragraph behind the block, else to the end of the one
  before (`deleteBlock`); where no paragraph of the writer's own is beside it, the mail program's own line stays for the
  caret. Ctrl+Delete deletes the next word, not the table, as the mail program does. Both only in the writer's own text: in a quote, a forwarded message or a signature, and
  where a table of the block holds a quote, the editor does what it does by itself. "Delete Table" in
  the mail program's own menu leaves an empty right-aligned line: its event does not tell it from the deletion
  of a row.
- "Left" for a table in a centred or right-aligned block or cell, or in a header cell (`<th>`) that says no side
  itself, puts a `<div align="left">` round it, because Word reads no margins.
- The background page sends `tableWin.gone` when the compose tab closes (the message was sent or
  discarded); the compose script reports a table that left the document or came back to it.
