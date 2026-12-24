# Tables

`src/engine/table-model.js` (`CS.tableModel`) reads a table as a grid; `src/engine/table.js`
(`CS.table`) holds every operation. Both are pure: they get a `<table>` element, normally a
detached copy, and change it in place. Load order: `css-text.js`, `output-rules.js`,
`table-model.js`, `table.js`.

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
  neighbour, then all are scaled back; a column under 20 px is refused (`too-narrow`; in a
  table in % only with `measured`). Without a table width the table grows.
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
  off removes them only when the cell has both exactly so.
- `position(table, "left" | "center" | "right")`: CSS margins, and `align` for the centre only.
  With `align="left"` or `"right"` the following text would flow beside the table.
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
  the last row bold under a 1 pt line), `none` (no borders, no shading, nothing else changed).
- All except `none` also turn the first row back into data cells, as header off does, before
  they apply. Other bold, alignment and header cells stay, also those another preset wrote.
