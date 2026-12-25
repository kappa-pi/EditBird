# Sorting a table

`src/engine/table-sort.js` (`CS.tableSort`) puts the body rows of a table in order. Only the
order changes: every row keeps its attributes and its content. Load order: `css-text.js`,
`output-rules.js`, `table-model.js`, `table.js`, `table-style.js`, `table-sort.js`.

## Call

`CS.tableSort.sort(table, { by, header, headerRows, numberFormat, language })`

- `by`: one to three keys `{ column, direction, type }`. `column` counts the columns of the grid
  from 0, `direction` is `asc` or `desc`, `type` is `auto` (default), `text`, `number` or `date`.
- `header`: `auto` (default) keeps rows made of `th` cells only, `true` keeps the first row as well,
  whatever its cells are, `false` keeps no row for its cells. The page shows the choice "The first
  row is a header", on by default: a table written with `td` only has no other sign of it.
- `headerRows`: a number of rows at the top that stay, instead of `header`.
- `numberFormat`: `auto` (default), `comma` (1.234,56) or `point` (1,234.56).
- `language`: order of text and the decimal mark for numbers that read both ways ("1.500").
  Default `en`. The caller passes the language in which the writer writes numbers (the language of
  the message or of the system), not the one of the user interface.

It works on the table it is given. A caller that wants one undo step hands it a copy and replaces
the table with the copy.

## Result

`{ ok: true, rows, moved, header, total, styled, columns }`, or `{ ok: false, reason, key }`
with the table unchanged. `key` is the id of the message for the i18n file.

| reason | key | when |
|---|---|---|
| `value` | `tableSortValue` | the options are not usable |
| `no-column` | `tableSortNoColumn` | the table has no such column (`column` says which) |
| `row-span` | `tableSortRowSpan` | a merged cell crosses rows that would move |
| `number-format` | `tableSortNumberFormat` | a column writes numbers in both formats |
| `date-order` | `tableSortDateOrder` | a date in the column has the month first |

`columns` says for each key how the column was read: `type`, `format`, `by` (`option`, `values`
or `language`: what decided the format), `unread` (cells that are not of the type) and `empty`.
The page says how many cells were not read (`tableSortUnread`) when `unread` is not 0.

## Which rows move

- The rows of `thead` and `tfoot` stay, whatever `header` says. So does the last row when the table style of the table
  marks it as the total row.
- A row of `th` cells inside the body stays, and so does the border of a row group. The rows
  between are sorted among themselves.
- A table inside a cell is content of the cell. Its rows are not touched.

## Reading the cells

- Text is compared in the order of the language; upper and lower case are alike, accents differ.
- Numbers may carry a currency sign or code, a percent sign, brackets or a minus for negative
  values, and spaces or apostrophes between thousands. A percentage counts as a hundredth, also
  beside plain numbers: 50% comes before 0.9. Amounts in different currencies are compared as plain numbers.
- Dates: `2026-03-05`, `5/3/2026`, `5.3.26`, `5 March 2026`, `March 5th, 2026`, `5-Mar-26`,
  English and Greek month names, with or without weekday and time. Day comes before month.
  Two-digit years 00 to 29 are 20xx, the others 19xx. "5.3" is a number, not 5 March. A time with a
  time zone (`2026-03-05T10:00Z`) is text.
- A text of more than 64 characters is no number and no date.
- With `auto` a column is of numbers, else of dates, when at least 80 % of its filled cells read
  as such (with `numberFormat` set, in that format); else it is text.
- Cells of the type come first, then cells that cannot be read (as text), then empty cells, in
  both directions. Rows that compare equal keep their order.

## Banding

A sort moves the fill of banded rows with the rows. When `styled` is true the table has a table
style: the caller then calls `CS.table.style.applyAgain(table)` on the same table, before it
puts the table back.
