# Lists

`src/engine/list.js` (`CS.list`) holds every operation on `<ul>` and `<ol>`. It is pure: it gets
elements of a detached copy and changes them in place. Load order: `css-text.js`, `list.js`.

## Output form

- A nested list sits inside the `<li>` it belongs to, never directly in a list.
- Every list the engine creates, and every list that names one of these styles, has
  `list-style-type` inline and the matching `type` attribute (classic Outlook reads `type`):
  bullets `disc`, `circle`, `square`; numbers `1`, `a`, `A`, `i`, `I` for `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman`, `upper-roman`.
- Two further styles have no `type` of their own: `dash` (`list-style-type: '– '`, `type="disc"`) and
  `lower-greek` (no `type`). A program that reads `type` only shows a disc, or the numbers `1`, `2`, `3`;
  so does Word 16, which classic Outlook shows mail with. No form was found that both show, so the choice
  stays as it is and "Check for Outlook" names it (`list-marker`).
- A list that does not start at 1 has `start`, and `value` on its first item, because Outlook for
  Windows keeps no `start`. Another item has a `value` only where the list skips to a number.
- Every item has a top and a bottom margin in `pt`; margins are never negative. A list has
  `margin-top: 0pt; margin-bottom: 0pt`, so that no program adds space around it: that space is
  the margin of its first and last item. It has no other margin, padding or indent; the indent of
  a level is that of the reading program.
- A list written from right to left has `dir="rtl"`.

## Calls

Every operation returns `{ ok, caret, selection, reason }`. Done: `caret` is the element for the
caret, `selection` the elements to select. Refused: `ok` is false, both are `null`, and the tree
is untouched. An operation that is not refused first brings the whole trees it touches into the
form of `normalize`. `opts` may be passed last; none is read yet.

`read(root)` changes nothing and returns `{ lists, valid }`, the tree of the lists under `root`: each
list `{ el, kind, style, level, start, items }`, each item `{ el, level, value, lists }`. `kind` is
`bullet` or `number`; `value` is the number the item shows. `valid` is false when a list stands
directly in a list (the tree leaves it out) or a list has a style of the other kind, such as
`<ul type="a">`.

| Call | Does |
|---|---|
| `create(doc, { kind, style, start })` | an empty list in the output form (returns the element) |
| `setType(list, { kind, style })` | changes kind and style; without `style` the default of the level |
| `setStart(list, n)` | the list starts at `n` (0 only for `decimal`) |
| `restart(item, n = 1)` | splits the list at the item; the part from there starts at `n` |
| `continuePrevious(list)` | joins the list with the one right before it; with text between them a numbered list counts on |
| `indent(items, { typeOf })` | each item goes into a list at the end of the item before it. `typeOf(item)` may give the `{ kind, style }` of a list that has to be made for the item; without it, or when the two do not fit, the list takes the look of its level |
| `outdent(items)` | one level up; an item of the first level becomes a `<p>`, and the numbers after it go on. What stands behind a nested list in the item that holds it goes with the item that moves out, its text as a paragraph of its own: nothing changes its place |
| `scheme(list, name)` | `numbers` (`1.`, `a.`, `i.`, repeating) or `bullets` (disc, circle, square) on every level of the tree |
| `toParagraphs(items)` | the items become paragraphs, whatever their level; the items of the first level after them keep their number. Nested items after them keep their level, as a left margin, but their numbers start again: `b.` and `c.` become `a.` and `b.` |
| `fromParagraphs(blocks, { kind, style })` | paragraphs and headings that follow each other become one list |
| `repair(root)` | moves a list that stands directly in a list into the item before (the editor's Tab makes such a tree); text, a paragraph or anything else that is no item joins the item before it (text as a paragraph of its own, a lone `<br>` as it is), before the first item that one, so no number changes; only a list without items gets one |
| `normalize(root)` | `repair`, then completes `type` and `list-style-type` (the shorthand `list-style` too), drops copied `value` attributes (Enter copies them) and `reversed`, lets letters and roman numbers begin at 1, and writes margins in the output form |

`items` is one `<li>` or an array of them. An item inside another chosen item moves with it.

A level made by `indent` takes the style the list already uses for that level, else the next one
of the scheme.

Reasons: `selection` (no list or item), `value`, `not-numbered`, `invalid-tree` (call `repair` or
`normalize` first), `no-parent` (the list has to be split or replaced and stands alone),
`no-previous`, `first-item` (nothing to go under), `too-deep` (more than 9 levels),
`not-a-paragraph`.

## Lists pasted from Word

Word writes list items as paragraphs with a typed number and the rule `mso-list: lN levelM lfoK`;
the `@list` rules of the style block describe each level. `engine/paste/word-lists.js` makes real
lists of them in the output form above:

- the levels of one list (`lfo`) become nested lists;
- the number comes from what Word typed, so a list that a paragraph interrupts goes on with
  `start` and `value`; a number that does not follow starts a list of its own;
- a level without an item above it, and an item set further in than its neighbours, keep their
  indent as a left margin of the item (a right margin when it is written from right to left);
- a round dot, a ring or a square of any symbol font becomes `disc`, `circle` or `square`, a picture
  bullet becomes `disc`;
- without an `@list` rule all typed markers of a level say which numbering it is. Where letters and
  roman numbers both fit, the one counts in which more markers follow each other; when that says
  nothing, a list with an `i` is roman and every other one has letters.

A whole list stays typed text when one of its levels cannot be shown: a level text with several
numbers (`1.1.`) or with words (`Article 1`), a numbering that has no safe `list-style-type`
(Greek letters, leading zeros, ordinals), letters behind `aa` (Word goes on with `bb`, a list with
`ab`), a bullet of another shape (check mark, arrow, dash, diamond), or a single marker that does not
match the others or its rule. So a reader never sees another number than Word showed. Numbered
headings and list paragraphs that are already inside a list stay as they are.
`CS.paste.run(clip, { lists: "typed" })` keeps every list as text.

## Limits

- Punctuation around a number is the reading program's: `a)` and `(a)` become `a.`.
- The indent of a whole list and the distance of the number from the text are those of the
  reading program, not those of Word.
- The number of a list item has the font and size of the item; a colour set on the marker alone is
  lost.
- A border on a list paragraph is dropped, with the warning `border-removed`.
- Multi-level numbering that shows all levels (`1.1.1.`) has no list form yet.
