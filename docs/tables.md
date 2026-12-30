# Tables

`src/engine/table-model.js` (`CS.tableModel`) reads a table as a grid; `src/engine/table.js`
(`CS.table`) holds every operation, `src/engine/table-style.js` (`CS.table.style`) the table
styles and `src/engine/table-models.js` (`CS.table.model`) the saved tables. All are pure: they
get a `<table>` element, normally a detached copy, and change it in place. Load order:
`css-text.js`, `output-rules.js`, `table-model.js`, `table.js`, `table-style.js`,
`table-models.js`.

## Model

`read(table)` changes nothing and returns `{ table, trs, grid, cells, rowCount, colCount }`;
`grid[row][col]` is the cell `{ el, row, col, rowspan, colspan }` that covers the slot.

- Rows are those of the first `thead`, then bodies and direct rows, then the first `tfoot`.
  A nested table is content of its cell; `caption`, `col` and `colgroup` are not rows.
- A row span ends at the end of its row group; `rowspan="0"` runs to that end, `colspan="0"`
  counts as 1. A column span is cut at the first slot another cell already holds.
- In a malformed table browsers let such cells overlap; here the cut-off part becomes an empty
  cell with the first operation, so the look of that table can change.
- A column span that alone reaches past every row it does not cover, and past every `col`,
  is cut there. A slot no cell covers holds a cell with `el: null`.
- `cellAt`, `coords(model, node)` (the cell holding the node), `rect(model, cells)` (the
  bounding box, or null when the cells do not fill it), `validate(model)` (list of faults).

## Calls

A selection is `{ top, left, bottom, right }`, inclusive grid coordinates. Formatting calls
take `null` for the whole table; row, column, merge and split calls need a selection. One call
takes one rectangle: for several, call once for each on the same copy.

Every call returns `{ ok, caret, selection, reason }`. Done: `caret` is `{ row, col }`,
`selection` the rectangle to select afterwards (new cells, the merged cell, the pieces of a
split; for formatting the selection that came in, null included), `reason` null. Refused:
`ok` false, `caret` and `selection` null, the table untouched. Reasons: `selection`, `value`,
`all-rows`, `all-columns`, `single-cell`, `not-a-rectangle`, `row-groups`, `one-cell`,
`too-narrow`, `needs-measure`.

The last argument of every call is `opts`, which may be left out: `{ measured }` is a list with
the width of every column in px as the caller sees it on the screen. Pass it whenever it is
known: a table that does not say its widths then keeps the look it has.

## One form for every table

`normalize(table, opts)` runs at the start of every other call. A table made here, or one that
went through it before, is not changed. Nested tables are left alone.

- The table becomes rectangular: missing cells filled, spans written as they count. Every
  empty cell holds `<br>`.
- `cellspacing="0"` and `border-collapse: collapse`.
- `border` (with `bordercolor`) and CSS borders of the table go onto the cells: 0.75 pt lines,
  the frame as wide as the attribute says, up to 6 pt. `frame` and `rules` are dropped.
- `cellpadding`, or 1 px without it, becomes the padding of every cell that has none.
- The two cells on a line get the same border: the wider wins, then that of the right or lower
  cell. The side of a spanning cell is one line, so the widest border along it counts.
- A border or a fill written another way (px, a colour name, `bgcolor` alone) is rewritten in pt
  and `#rrggbb`, with `bgcolor` beside `background-color`. A fill that is no plain colour (a
  picture, transparency) stays as it is.
- Every cell gets a width, see below.

## Rows and columns

- `insertRow(table, sel, "above" | "below")`, `insertColumn(table, sel, "left" | "right")`:
  spans crossing the new line grow; new cells copy the neighbour's attributes, spans across
  and wrapping elements, not its text. A line every cell crosses moves on to the next one.
- `deleteRows`, `deleteColumns`: spans shrink; a cell that started in the removed part moves
  to the first slot left and keeps its content. The outer lines of the table stay; on the line
  where cells now meet the wider border wins, then that of the right or lower cell. Removing
  all rows or columns is refused (deleting the table is the caller's job).
- `merge(table, sel)`: the selection must hold whole cells of one row group. The filled
  cells follow each other as blocks in reading order; the top left cell gives the look,
  the outer lines of the rectangle give the borders, the columns the width.
- `split(table, sel, rows, cols)`: one cell into `rows` x `cols`; left out, a merged cell
  goes back to single cells. New grid lines cut the widest column into equal parts. Pieces of
  a cell that spanned rows, or that is cut into rows, lose its height.
- A row in which no cell starts any more is removed and the spans over it shrink.

## Widths

- A column's width comes from its one-column cells, then its `col`, then spanning cells. Every
  cell gets the sum of its columns as `width` attribute and CSS.
- All columns of a table have one unit. In % they add up to 100, in px to the width of the
  table if it has one in px. Columns in px in a table in % become shares of it.
- A column without a width comes from `measured`; without that it shares what is left of the
  table. When neither says enough (a table without any width, or px and % mixed in a table
  that is not in px), the cells stay as they are.
- `insertColumn`: a table with a width keeps it. The new column takes the width of its
  neighbour, then all are scaled back. Columns under 20 px already keep their width; when
  another one would get under 20 px the call is refused (`too-narrow`; in a table in % only
  with `measured`). Without a table width the table grows.
- `deleteColumns`: a table in px gets narrower, percentages add up to 100 again.

## Formatting

- `shading(table, sel, color | "none")`: `background-color` and `bgcolor` on the cells;
  shading of the table, a row group or a row is moved to the cells first.
- `borders(table, sel, { preset } | { sides }, width pt, color, style)`: presets `grid`,
  `outside`, `inside`, `none`, `top`, `bottom`, `left`, `right`; sides also `insideH`,
  `insideV`. A line is shared: both cells get it, along the whole side of a spanning cell.
  Widths stop at 6 pt.
- `columnWidth(table, sel, value, "px" | "%")`: each selected column. In % the other columns
  share the rest as before (all columns selected: they become even). In px the table width
  becomes the sum of the columns; a table in % turns into px as `measured` says, and without
  it the call is refused (`needs-measure`).
- `tableWidth(table, value, unit)` scales the columns; `distributeColumns(table, sel)` makes
  them even (all columns when a width is unknown).
- `rowHeight(table, sel, px | null)`: `height` on the cells of one row; spanning cells keep
  theirs, a row made of spanning cells only gets the attribute on `tr`.
- `headerRow(table, sel, on)` (no selection: first row), `headerCell(table, sel, on)`:
  `td` and `th`, attributes kept. On writes bold and centre inline where the cell says nothing;
  off removes each of the two on its own, and only when it is exactly what on writes.
- `position(table, "left" | "center" | "right")`: CSS margins, and `align` for the centre only.
  With `align="left"` or `"right"` the following text would flow beside the table.
- `seat(table)`: for a table that stands on the right by its margins, which Word does not read, puts a
  `<div align="right">` without any other attribute round it that holds only the table (the table gets `text-align: left`, so that its
  text does not move), and takes that block away when its margins put the table in the centre or on the left. A table
  without automatic margins stands where the block puts it, as in a right-aligned line of another program, and stays there;
  with `{ isMoved: true }` (the picture window, when the placing was changed) it is taken out. A table that
  margins put in the centre gets `align="center"`. `seatOf(table)` is that block, or the table: what the
  message replaces when the table changes. The table window works on the table alone; the compose side
  calls `seat`. Text that was typed beside the table stands in that block too: `clearSeat(table)`, which `seat`
  calls first, gives it a block of its own before or after. A `<div>` with more than that one attribute, or with
  other blocks in it, is the writer's own and stays; a table on the right gets no second block in it.
  A table that margins put on the left of a block or cell which is centred or right-aligned (`align`, `<center>` or
  `text-align`, whatever is nearest: `CS.out.sideAround(node)`), or of a header cell (`<th>`) that says no side
  itself, gets a `<div align="left">` in the same way.
  `{ around }` is what `sideAround` says of the place in the message, for a copy that does not show the blocks round
  it.
- `holdRows(table)`: gives each row that shows an empty line and holds no text the height of its empty lines, with the
  margins of their paragraphs, as `height` on its cells. Only "Check for Outlook" calls it.
- `place(table, where)`: the margins of `position` alone.
- `plainFont(table, pt)`: takes a font that is only a kind, as `sans-serif`, from the cells, also out of a `font`
  shorthand. The size goes with it when it is `pt`, that of the text round the table; another size, or any
  when `pt` is null, stays.
- `cellPadding(table, sel, pt | { top, right, bottom, left })`: CSS on the cells; for the
  whole table also the `cellpadding` attribute, from the left side in whole px.
- `align(table, sel, value)`, `valign(table, sel, value)`: attribute and CSS; `null` removes.

## New tables and presets

- `create(doc, { rows, cols, widthPx, preset, font: { family, sizePt, color } }, { font })`
  returns the HTML of the table and an empty paragraph after it; bad numbers throw a
  `TypeError`. The second `font` is the one at the caret, used when the first is left out;
  without either no font is written. Padding is 3 pt, the same as `cellpadding="4"`.
- `preset(table, name)` replaces the borders and the shading: `grid` (0.5 pt black), `plain`
  (lines off), `header` (grid, first row header and grey), `banded` (light lines, every second
  row shaded from the first), `price` (no lines, last column right, the cells that reach into
  the last row bold under a 1 pt line), `none` (no borders, no shading).
- Every preset, `none` too, takes the text colour off the cells: it was chosen for the shading
  that goes. A colour on the text inside a cell stays.
- All except `none` also turn the first row back into data cells, as header off does, before
  they apply. Other bold, alignment and header cells stay, also those another preset wrote.
- A preset on a table with a table style first takes the style off: its mark, and every line,
  fill, text colour and bold written on the cells.

## Table styles

A style is plain data:

```js
{ name, header, total, firstColumn, lastColumn,   // text (optional) and four true / false
  bandRows, bandCols,                             // 0 (off), 1 or 2 rows or columns per band
  parts: { whole, header, total, firstColumn, lastColumn, band1, band2, bandCol1, bandCol2 } }
```

Every part is optional and may have `fill` (`#rrggbb` or `none`), `color` (`#rrggbb`), `bold`
and `borders`: `top`, `bottom`, `left`, `right`, `insideH`, `insideV`, each
`{ width (pt, up to 6), color, style }` or `{ style: "none" }`. The sides are those of the part's
rectangle: `header.borders.bottom` is the line under the header row.

| Call | Does |
|---|---|
| `apply(table, style, opts)` | `style` is a built-in name or a style object; replaces the whole look of the cells |
| `applyAgain(table, opts)` | lays the parts of the table's own style out anew, after rows or columns changed |
| `read(table)` | the style the table carries, or null |
| `clear(table, opts)` | takes the style off and leaves thin black lines, like the preset `grid` |
| `validate(style)` | list of faults, empty when the style can be used |
| `names()`, `get(name)` | the built-in styles; `get` returns a copy |
| `toText(style)` | the text of the mark, or null when the style is too long to be kept |

`apply`, `applyAgain` and `clear` answer like the other calls; reasons `value` (not a style) and
`no-style`. Built in: `Plain`, `Grid`, `Header`, `Banded`, `Banded columns`, `List`, `Accent 1`,
`Accent 1 banded`, `Accent 1 list`, `Accent 2`, `Accent 3`. The names are identifiers.

Where things go:

- `data-cs-table-style` on the `<table>` holds the name of a built-in style, or the data of
  another style as JSON. It has no look, may stay in the sent message, and is checked when it is
  read; the paste engine keeps it when it can be read. The name of a style of the writer's own is
  not in it, so `read` gives such a style without a name.
- The mark is at most 1,500 characters. A longer style is written on the cells but not marked:
  `read` gives null and `applyAgain` and `clear` answer `no-style`.
- Header cells that a style made carry `data-cs-style="table-header"`.
- Everything else is inline on the cells: borders on both sides of a line, `bgcolor` beside
  `background-color`, `color`, `font-weight`. Nested tables are never touched.
- The header is the first row: its cells become `th` as with `headerRow`. The total row is made
  of the cells that reach into the last row. A table of one row is a header, not a total row.
- A cell belongs to the row and column it starts in: a merged cell takes the band of its first
  row and column, and the first column is made of the cells that start in it. The last column, like
  the total row, is made of the cells that reach into it.
- Row bands count the rows between header and total; column bands count between first and last
  column and leave header and total out.
- A later part wins over an earlier one: whole, column bands, row bands, first column, last
  column, header, total.

What belongs to the style and what to the writer: **a table style owns the look written on the
cells**, that is fill, text colour, bold, the lines, and for the first row whether it is a header
and its alignment. What the writer formats by hand on the text inside a cell belongs to the
writer and is never changed by a style, with one exception below.

| | `apply`, change of style | `applyAgain` | `clear` |
|---|---|---|---|
| Lines and fill of the cells | the style's; none where it sets none | the style's; another value stays where the style sets none | thin black lines, no fill |
| Text colour and bold of the cells | the style's; none where it sets none | as above | none; header cells bold |
| First row, style with a header | `th`, bold, centred | `th`, bold; an alignment set since stays | stays a header |
| First row, style without one | data cells | stays as it is | stays as it is |
| Alignment of the header cells | centred only where the cell has none; one the writer set stays | stays | stays |
| Alignment of other cells | stays | stays | stays |
| Formats inside the cells | stay, except text colours where the style sets one | the same | stay |

- The exception: where the style sets a text colour, colours on elements inside the cell are taken
  off, or the text could not be read on the new fill. Links and nested tables keep theirs.
- A cell without a text colour has the colour of the message.
- `applyAgain` tells the style's values from the writer's by comparing: a value that the style
  uses somewhere is taken to be the style's. This is how a header row that moved down loses its
  look, and why shading a cell by hand in one of the style's own colours does not last.
- A header cell with the mark that is not in the first row, as after a row was put above, becomes a
  data cell. Header cells the writer made below the first row stay.
- Applying the same style again without a change in between gives the same HTML, byte for byte.

## Saved tables

| Call | Does |
|---|---|
| `save(table, { text, name, measured })` | a model of plain data for `storage.local`; the table is not changed |
| `insert(doc, model, opts)` | a new `<table>` element of the model |
| `validate(model)` | list of faults, empty when the model can be inserted |

A model holds the attributes and inline styles of the table, its row groups, rows, cells and
`col` elements (so the structure, widths, cell formats and the table style). `text: true` keeps
what stands in the cells and the caption; without it (the default) the cells are empty but keep
the elements that only give a look. `save` works on a copy in the one form of `normalize`; a
model inserted again gives exactly that HTML. Lengths are kept in pt, widths and heights in px or
%, colours as `#rrggbb` and lines up to 6 pt; `save` converts other forms, `validate` refuses
them.

Two more rules make a model fit for every program: every cell has a width (a table without widths
needs `measured`), and every font stack ends in a generic family and has its names with spaces in
quotes. `save` writes the stacks so; `validate` refuses a model that breaks a rule.
`reason(errors)` names the first of them as `"font"`, `"width"` or `"other"`, and
`fontStack(text)` gives one stack in that form.

With `text: true` a picture is kept when its data is in the table itself (`data:` with PNG, JPEG
or GIF in base64) and it has `width` and `height`.

A stored model is not trusted. `validate` accepts known entries, a fixed list of elements and
attributes and checked CSS values only; `insert` builds node by node and never reads HTML.
Both `save` and `insert` throw a `TypeError` when the model is not acceptable. Limits: 1,000
rows, 63 columns, 5,000 grid slots (rows times columns), 20,000 content nodes, 200,000
characters of text, 2,000 characters in one attribute, and 300 kB for the whole model with its
pictures. A cell with font, lines and widths takes about 240 bytes, so the size is reached at
about 1,250 cells.

Not kept: other pictures (`cid:`, linked), rounded corners and shadows, control characters,
nested tables (their text stays, a line per row), `id`, `class`, `!important`
declarations, CSS outside the list, negative lengths (except `text-indent`), lengths in `em`,
`rem` or per cent, and addresses other than `http`, `https`
and `mailto`.

## Empty cells

When a command has to put a whole table back (letter case over two cells beside a hidden element is
one such case), a cell that was empty (`<td></td>`) comes back as `<td><br></td>`: an empty cell
without anything to stand on does not survive an insert. With `<br>` the cell shows an empty line; without it the
mail program shows only its padding, as low as Word does.

Word 16 shows a row whose cells hold no text, `<br>` or not, only as high as their padding (6.5 pt with 3 pt above
and below, against 20.3 pt with a line of text). New tables and new rows keep their empty cells; "Check for
Outlook" names a table with such a row once (`row-empty`; not a row with a picture or a height of its own), and its Fix
writes the height of the empty lines, with the margins of their paragraphs, on the cells of each such row (`holdRows`).
The table window then shows that row height.
