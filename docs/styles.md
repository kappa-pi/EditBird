# Styles and paragraph boxes

Two parts of the engine: `CS.style` (`engine/style.js`), the styles gallery, and `CS.box`
(`engine/box.js`), borders and shading of paragraphs. Both work on the elements they are handed,
normally a detached copy of a part of the message. No function throws: what cannot be done is refused
with a reason, and then nothing is changed.

## Style definitions

A definition is plain data:

`{id, name, kind, basedOn, next, font, sizePt, bold, italic, underline, color, highlight, align,
lineSpacing, spaceBeforePt, spaceAfterPt, indentLeftPt, indentRightPt, firstLinePt, keepTag}`

| Field | Values |
|---|---|
| `id` | a letter, then letters, digits, `-`, `_`; at most 64. `table-header` and `box` are taken |
| `name` | up to 100 characters, no control characters, line separators or marks that turn the direction of text. It may hold `<` or `&`: show it with `textContent`. Two styles may have the same name |
| `kind` | `paragraph` or `character` |
| `basedOn` | id of a style of the same kind; a field that is not set comes from it |
| `next` | the style of the paragraph after Enter; not inherited. Not set: Normal for headings, else the style itself |
| `font` | one family name; written with the fallback stack of `CS.out.fontStack`. Not `inherit`, `initial` and the like |
| `sizePt` | 1 to 400 |
| `color`, `highlight` | a colour, or `auto`: none, also when the style based on has one |
| `highlight` | character styles only. A filled paragraph is a box (below) |
| `align` | `left`, `center`, `right`, `justify` |
| `lineSpacing` | a multiple from 0.5 to 10, or `{exactPt}` |
| `spaceBeforePt`, `spaceAfterPt`, `indentLeftPt`, `indentRightPt` | 0 or more |
| `firstLinePt` | negative for a hanging first line |
| `keepTag` | `true`: applying the style leaves the element as it is |

`next`, `align`, the spacing and indent fields and `keepTag` belong to paragraph styles only.

`validate(def)` checks one definition from storage: unknown keys, wrong types, values out of range and
unsafe names are refused.

`validateSet(set, {font, sizePt})` checks a whole set and returns `{ok, set, errors}`. The set it
returns can always be used, also when `ok` is `false`:

- Every built-in style is in it, with its id and kind. A missing one is added, a wrong one replaced,
  from `builtins({font, sizePt})`. A missing one is no error.
- A definition that is not good is left out.
- A `basedOn` that names no style of the same kind, or leads back to the style itself, becomes
  Normal (for a character style: none). A `next` that names no paragraph style becomes Normal.
- At most 200 styles beside the built-in ones; with more, the built-in set comes back.

The functions below run it on the set they are given. `resolve(set, id)` gives a definition with
everything it inherits, or `null` for an unknown id.

## Built-in set

`builtins({font, sizePt})` returns new objects; the argument is the message default, used by Normal
and by every style that sets no font or size of its own.

| Style | Font, size | Look | Space before / after | Source |
|---|---|---|---|---|
| Normal | Aptos 12 (see "Normal in the compose window") | | 0 / 0 | Outlook's `MsoNormal` of new mail, from memory |
| No Spacing | as Normal | line spacing 1 | 0 / 0 | Word's "No Spacing", from memory |
| Title | Aptos Display 28 | | 0 / 4 | Word's default styles, Office theme of 2023, from memory |
| Subtitle | Normal's font, 14 | `#595959` | 0 / 8 | same |
| Heading 1 | Aptos Display 20 | `#0f4761` | 18 / 4 | same |
| Heading 2 | Aptos Display 16 | `#0f4761` | 8 / 4 | same |
| Heading 3 | Aptos 14 | `#0f4761` | 8 / 4 | same |
| Quote | as Normal | italic, `#404040`, centred | 8 / 8 | same |
| Intense Quote | as Normal | italic, `#0f4761`, centred, 43.2 pt indent on both sides | 18 / 18 | same; Word's two border lines are left out |
| Code | Consolas 10 | | 0 / 0 | size as Word's "HTML Preformatted", font our choice |
| Emphasis | | italic | | Word, from memory |
| Strong | | bold | | Word, from memory |

None of these numbers was compared with an installed Office.

## Normal in the compose window

Until the writer changes Normal, it is the paragraph as the mail program writes it: no mark, no look of
its own, the font of the mail program's options. Every command and repair that gives Normal then makes
such a paragraph, with `bare(blocks, set)`, and the gallery shows Normal for it.

From the first change on, Normal is a style like the others, also when its values are the built-in ones:
it is stored, commands and repairs write it with its mark, and a paragraph without a look and a mark has
no style. "Apply again to all" of that first change also takes the paragraphs that were Normal without
a mark, except in cells and list items. The first key in a new message puts its paragraph into Normal.
To let Normal match a paragraph that has no look changes nothing.

"Normal follows the mail program's font" (the options of Normal in the Styles tab, `style.followMail`)
goes back to the state before the first change, in one undo step (where a quote splits the writer's text,
one step for each part, as with every change of a style): the paragraphs that carry the style
lose their look and their mark, what is based on Normal is written with the built-in one, and the
stored Normal is deleted. Undo brings the look back; the stored style stays deleted.

Definitions are settings, not a part of the message. Undo takes back what a command did to the message;
a style that was made, changed, renamed or deleted stays so. A mark in the message whose style is gone
has no effect: the paragraph keeps its look and is shown without a style.

## Applying

`apply(blocks, def, {set})` returns `{ok, blocks, reason}`. A paragraph style writes its whole look
into the `style` of each paragraph, list item or loose line (which becomes a paragraph), and the
mark `data-cs-style="<id>"`. The mark has no look. Other declarations of the paragraph stay, and so
does everything inside it: spans, `<b>`, links.

Refused: a definition that is not good (`style`), no blocks or something else than elements and
lines (`selection`), `from` or `to` that is no whole number (`range`), nothing the style can be
written on (`nothing`).

Elements:

- Heading 1 to 3, and styles based on them, are `h1` to `h3`, so that other mail programs know
  them as headings. `font-weight: normal` is written, or they would be bold.
- Everything else is a `p`. A list item stays a list item. `keepTag` keeps any element.
- Code is a `p` with a monospace stack, not a `pre`: the editor handles Enter in a `p` like in
  other paragraphs, long lines wrap everywhere, and changing the style does not change how spaces
  and line breaks are shown. A `pre` that gets a style is turned into a `p` that shows the same:
  a line end becomes `<br>`, a tab four spaces, and a space that would not show in a `p` a no-break
  space (U+00A0). Text copied out of it has these no-break spaces.

List items:

- The indent (`margin-left`, `margin-right`, `text-indent`) belongs to the list: a style, `clear`
  and `applyAgain` leave it as it is. Everything else of the style is written.
- A style on an item does not show on the items of its sub-list. When there is one, font, size,
  weight, slant, underline and colour go on spans round the item's own content, with the mark of the
  item. Alignment and line spacing (with its value for Word, `mso-line-height-alt`) are written on the item, and
  the sub-list gets the value it had without them. What the item said itself before, without a style, is written on
  the sub-list.
- An item that was styled before it got a sub-list shows its style there until the style is written
  again.

A paragraph with a typed legal number (`docs/legal-numbering.md`) keeps its left margin, right margin and
`text-indent` in the same way: they hold the number in its place.

A character style goes on spans round the range `{from, to}` (units of `CS.char`; without them,
all of the blocks). An end inside a character of two units moves so that the character stays whole.
On a list item the sub-lists are left out: their items are blocks of their own. A part of one
character style that gets another one has only the new one, except inside a link, where one span lies
in the other.

What the writer sets on the span of a character style is the writer's. Another character style takes
away only what the old one wrote; when the new one sets the same property, the writer's value goes on
a span inside and shows as before.

`clear(blocks)` gives Normal and removes character styles; direct formatting stays, also what was on
the span of a character style. On a list item it works on the item's own content.

`bare(blocks, set)` takes away what a paragraph style owns, and the mark. What the style does not own,
such as the letter spacing, stays. It returns the blocks.

The declarations of a marked paragraph belong to the style: applying a style, also "apply again",
replaces them, including an alignment or indent set by hand on the paragraph.

## Reading, new styles, changing

- `read(element, set)`: the mark, when the set has a style of that kind with this id; else the
  paragraph style of the set that writes the same look, or `null`. A bare `<p>` reads as Normal, a
  bare `<pre>` as nothing. The indent of a list item is not compared.
- `fromSelection(paragraph, {set, id, name})`: a new paragraph style from what the paragraph shows.
  Formatting that all of its text has counts. The indent of a list item is not taken, and the size
  of a bare `<h1>` is not known.
- `applyAgain(root, set, id, {was})`: every element with that mark gets the present definition.
  `root` is an element or a list of them; quotes, forwarded messages and signatures are skipped.
  Elements of styles based on this one carry their own mark: call it for each of them. `was` is the
  set before the change; pass it. With it, what the style no longer sets goes from the spans of a
  character style, and a value the writer changed there stays. Without it everything the style sets
  is written over, and what it no longer sets stays.
- `rename(set, id, name)` changes the name; the id stays.
- `remove(root, set, id)`: elements keep their look and lose the mark, styles based on it keep
  theirs. Built-in styles cannot be removed.

## Repairs after the editor

Both return what to change and change nothing.

- `afterEnter(previous, new, set)`: the new, empty paragraph after a heading (or after any style
  whose `next` is another one), and after leaving a list. Returns `{node, replacement}` or `null`.
- `wrapLoose(root, set)`: text without a paragraph, for instance after everything was deleted.
  Returns `{items: [{first, last, replacement}]}` or `null`: the siblings from `first` to `last`
  are replaced by the Normal paragraph. `first` is `null` for an empty root. Cells, quotes and
  signatures are left alone.

## Paragraph boxes

Outlook does not draw borders or fills on a paragraph, so a box is a table of one cell, marked
`data-cs-style="box"`.

Only that mark makes a box. A table of one cell without it is a table: `read` gives `null` for it,
`apply` never changes it, and a paragraph in it can get a box of its own. The paste engine marks the
tables it makes from bordered paragraphs.

`apply(paragraphs, spec, {font: {family, sizePt}})` returns `{ok, boxes, reason}`. The spec:

| Part | Values | New box, not named |
|---|---|---|
| `borders` | `{top, right, bottom, left}`, each `{widthPt, style, color}` or `null` (no line): 0.25 to 6 pt, `solid`, `dashed`, `dotted` or `double` | no line |
| `fill` | a colour, or `null`: none | none |
| `paddingPt` | one number for all sides (rounded to whole px), or `{top, right, bottom, left}`; at most 100 | 3 pt |
| `marginPt` | one number, or `{top, right, bottom, left}`: space round the box; at most 1000 | none |
| `widthPx` | 20 to 10000, or `null`: as wide as there is room | `null` |

- On a box that is there, `apply` changes only what the spec names. A box from another program keeps
  the rest of its form.
- Paragraphs that follow each other go into one box. A paragraph already in a box stands for the
  whole box; a box together with its neighbours becomes one box, the first one that was there.
- List items get one box each, round their own content; sub-lists stay outside. An item of a list
  that is in a box stands for that box.
- Refused, with nothing changed: a bad spec, or a new box without a line and a fill (`value`); a
  change that would leave neither (`empty`: use `remove`); no paragraphs (`selection`); a quote or
  signature (`fence`); paragraphs that do not follow each other (`not-together`).
- The cell always has a font and a size, as cells may not inherit: what all paragraphs in the box
  say, else what stands round the box, else `font` (what the message names there), else none. A later
  change of style does not change them.
- A box at the very end of a message needs an empty paragraph after it; the caller adds it.

`validate(spec)` gives the parts a spec names, or `null`. `read(element)` gives the spec of the box
with all parts and all sides, or `null`; `apply` with it changes nothing. `remove(element)` takes the
box away; what was in it stays as it is (an empty list item keeps the `<br>` the box gave it). Text
that stood in the cell without a paragraph becomes one.
