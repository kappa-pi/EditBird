# Legal numbering

`CS.legal` (`src/engine/legal.js`) numbers paragraphs as typed text, because mail programs do not
show CSS counters. Every function changes a detached copy in place; the caller inserts the copy
with one command. No function throws: what cannot be done is refused with a reason.

## The form

```html
<p style="margin-top: 0pt; margin-bottom: 0pt; margin-left: 39.6pt; text-indent: -21.6pt">
  <span data-cs-num="l2 dot n1.1. t0pt b0pt">1.1.&nbsp; </span>Text</p>
```

A numbered paragraph is a `<p>`, `<div>` or heading without blocks inside. List items, quotes,
forwarded messages and signatures are never touched. The span holds the number and the space behind
it. Its attribute is a list of words:

| Word | Meaning |
|---|---|
| `l1` to `l9` | level |
| `dot`, `plain`, `art` | scheme |
| `ai` | (a), (i) from the third level on |
| `d` | the first level has a dot although the scheme is `plain` |
| `g` | the space behind the number is the one that was typed |
| `wArticle` | the word before the number |
| `r3`, `r2.1` | restart with this number |
| `n1.1.` | the number as last written |
| `m36pt`, `i-18pt` | left margin and `text-indent` before numbering, at most 400 pt, 40 em or 100 % |
| `t0pt`, `b0pt` | the margins above and below that numbering added |

Only a span with this attribute is a number. Numbers are never guessed from the text; `adopt()` marks
typed ones once.

## Schemes

| Scheme | Level 1 | Level 2 | Level 3 |
|---|---|---|---|
| `1.1.1.` (default) | 1. | 1.1. | 1.1.1. |
| `1.1.1` | 1 | 1.1 | 1.1.1 |
| `article` | Article 1 | 1.1 | 1.1.1 |

With `alpha`, level 3 is `(a)`, level 4 `(i)`, then `(A)`, `(I)`, `(a)`, `(i)`, `(A)`. The word of
`article` is taken from the numbers already there, else from `opts.word`, else it is "Article".

## Indents

Left margin and hanging indent in pt, per level: 18 and 18, 39.6 and 21.6, 61.2 and 25.2, 86.4 and
32.4, 111.6 and 39.6, 136.8 and 46.8, 162 and 54, 187.2 and 61.2, 216 and 72. These are the values
of Word's `1 / 1.1 / 1.1.1` list. "Article 1" has no indent. A right to left paragraph gets the
margin on the right. There are no tab stops in a mail, so the text after the number lines up only
roughly.

A margin in a mail needs a top and a bottom value too. A paragraph without its own gets those of the
option `spacing`: `{ before, after }` in pt, what the paragraph shows, or a `Map` from paragraph to
that. Without the option a `<div>` gets 0, which is what it has; a `<p>` or heading gets 0 and
`warnings` has `spacing`, because it moves closer to its neighbours. The commands of the compose window give
what the paragraph shows, to the half point. `remove()` takes the added margins
away unless they were changed, and puts the earlier indent back. An indent in a unit that cannot be
kept is lost, with the warning `indent`.

## Counting

- The paragraphs are counted in document order; unnumbered paragraphs between them do not matter.
- A heading without a number starts again, and so does a restart mark on the first level. A restart
  mark further down restarts that level.
- A table cell and a quote count by themselves; the numbering around them goes on.
- A level with no item above it is shown as 1 and does not count as an item: a second-level item at
  the start is 1.1., the next one 1.2., and the first first-level item after them is 1. In the same
  way 1.1.1. directly after 1. is followed by 1.1. on the second level.
- All items of one run have one scheme: that of most of its items, of two with the same count that of
  the first item. An item that was moved in takes it, also its indent.
- A number that stands further on in its paragraph moves to the start. A second number in one
  paragraph (two paragraphs joined) is removed.
- Text that was typed into the number span stays, behind the number. Only the number that numbering
  wrote is taken out: a date, a quantity or another number typed there is text.

## Functions

| Function | Does |
|---|---|
| `apply(blocks, { level, scheme, alpha, restart, word, spacing })` | numbers paragraphs; `scheme` and `alpha` count for the whole run; without `level` a new item takes that of the item before |
| `renumber(root)` | counts again after items were inserted, deleted or moved; answers `{ ok, reason, items, changed }`, the paragraphs that changed and their number |
| `promote(items, { spacing })`, `demote(items, { spacing })` | one level up or down, 1 to 9 |
| `restart(item, n)` | restart mark; `null` takes it away |
| `remove(items)` | numbers away, earlier indent back |
| `read(root)` | `{ ok, reason, runs: [{ scheme, alpha, items: [{ el, level, number, text, restart }] }] }` |
| `adopt(root)` or `adopt(paragraphs)` | marks numbers that are typed text |

All but `renumber` and `read` answer `{ ok, reason, items, touched, warnings }`: `items` are the
paragraphs that were asked for, `touched` also those that got another number. `reason` is
`selection`, `value`, `level`, `nothing` or `too-deep` (elements more than 500 deep). The paragraphs
given to one call have to be in one document.

## Typed numbers

`adopt()` is for text such as the paste of a Word list leaves it. It takes `1.1`, `1.1.1.`,
`(a)`, `(iv)` and "Article 3" (also the Greek word) at the start of a paragraph when the number is
set off like a list number: a tab or several spaces with a non-breaking one. In paragraphs that the
caller names, because the paste knows them as list items, one space is enough when they have a hanging
indent. Not taken: a number with a part above 999 (a date, a year), a number without a dot at its end
that a unit follows ("3.5 km"). "Article 3" is taken alone or with a title: a capital first, at most
100 characters, no full stop at the end. Text, indents and the space behind the number stay as they
are. Where a typed number
does not follow from the one before, the item gets a restart mark, so counting gives what was
typed. `(i)` directly after `(h)` is the letter, unless its left margin is
larger; else it is a roman number.
An adopted paragraph has no earlier indent stored: `remove()` takes its left margin and
`text-indent` away.

## Limits

- Paragraphs that are loose lines in the body have to be made `<p>` elements first.
- In the compose window Enter in a numbered paragraph is the editor's own: the new paragraph has the
  indent and no number, and is not counted. `legal.apply` gives it one and counts the ones behind again.
- `legal.remove` puts the earlier indent back, also under a style that was given meanwhile. The style is
  written again with "apply again to all".
- A custom word is lost when the only first-level item of its run is moved down.
