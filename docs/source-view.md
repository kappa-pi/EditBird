# HTML source view: the pure part

`CS.source` (`src/engine/source.js`) turns a run of blocks of the message into editable text, turns
edited text back into nodes, and works out what an Apply would change. It reads the message and never
changes it. It needs `vendor/purify.min.js` and `engine/{css-text,sanitize,output-rules,island}.js`
loaded first.

## Calls

`root` is the body of the message. A run is `{first, last}`, two siblings.

| Call | Returns |
|---|---|
| `toText(nodes, opts)` | `{text, folds, problems}`; `text` is null when the message is over a limit |
| `fromText(text, folds, doc)` | `{nodes, problems, closed?}`; `nodes` is null when there is a problem; `closed` lists the tags that were left open: `{tag, line, column}` |
| `same(a, b)` | whether two lists of siblings are the same (see below) |
| `parts(root)` | `[{kind, first, last, readOnly, holds}]`, every top-level node in exactly one |
| `ownRun(root, block)` | the own part around `block`; without a block, the first one that shows something; null for a block in a fenced part |
| `startRun(root, caret)` | the run to open with: the own part around the node `caret`; with the caret in a fenced part the own part nearest above it, else the first one; null when there is none |
| `change(root, run, editedNodes)` | a list of entries (see "The change"), or null when nothing differs |
| `snapshot(root, run)` | plain data that stands for the run as it is now; `run` is made of top-level nodes |
| `target(rootNow, snapshot)` | the run again, or null when it has changed; `{first: null, last: null}` for an empty message |
| `stale(rootNow, snapshot)` | `!target(...)` |
| `hold(root, run)` | what stands for the *part* the run is, whatever its text: its nodes and the fenced parts before and after it. It holds nodes, so it stays in the window of the message |
| `heldRun(rootNow, held)` | the run that part is now, or null when that is not certain (see "The same part") |
| `known(root)` | the set of all addresses in the message |
| `prepare(text, folds, ctx)` | `{nodes, removed, lint, problems, change}`; `change` as above, with cleaned nodes |
| `prepareSteps(text, folds, ctx)` | the same work as a generator: it yields between pieces of work, so that the caller can pause; the value at the end is that of `prepare` |
| `countOf(nodes)` | how many elements are in the nodes, themselves counted |
| `limits()` | a copy of the limits (see below) |

`kind` is `own`, `quote`, `prefix`, `forward` or `signature`. A fenced part is what `CS.island.FENCE`
matches. An element that only *holds* a fenced part is read-only as well and has `holds: true`.

No call throws. Bad arguments give an empty result, `null` or a refusal with a reason.

Nodes returned by `fromText` and `prepare` belong to a document of their own; import them before
they go into the message. The `nodes` of an entry of `change` are those of `editedNodes`, plus clones of
an own neighbour that goes with something new.

## The text

- One block per line. The children of lists and tables are indented. The inline content of a
  paragraph is on one line.
- No white space is added or removed where it shows: inside text, in `pre`, between inline elements.
  A line break inside text that collapses is written as one space, except between two characters
  from U+2E80 up.
- A non-breaking space is written `&nbsp;`, invisible characters as `&#x…;`. Attributes whose names
  start with `_moz` are left out; they are the editor's own and do not come back after an edit of their
  block.
- Long values are **folded**: a `data:` address longer than 64 characters, and any other attribute
  value, comment or style sheet longer than 1000 (`opts.dataLimit`, `opts.foldLimit`). The text then
  holds a stand-in such as `data:image/png;base64,…[fold 3, 48 kB]`, and `folds` holds the value.
  Equal values share one stand-in. A comment or style sheet that HTML cannot write as it is (one that
  holds `-->` or `</style>`) is folded at any length.

A stand-in can be copied, moved or removed with its attribute. It must stay unchanged and be a whole
attribute value, comment or style sheet. A stand-in that is unknown, changed or cut is a problem with
`line`, `column` and `message`; nothing is guessed. After 50 problems one more entry gives the number of
the rest. Text of the message that only looks like a stand-in is written with `&#102;` for its `f`. In a
text or a name such letters are no problem; in a value the writer has to type `&#102;old` as well, and
the message says so.

## "The same"

`fromText(toText(x))` gives the DOM of `x` again, except for white space that never shows. Two lists
of siblings are **the same** when they agree node by node in this form:

- text nodes in a row count as one, empty ones as none;
- elements have the same name and the same attributes with the same values, in any order (in a
  `style` attribute a line break counts as a space; `_moz` attributes do not count); comments hold
  the same data;
- outside preserved white space (`pre`, `textarea`, `listing`, style sheets and the like, or a
  `white-space` style that keeps it):
  - a run of white space with a line break counts as one space, except between two characters from
    U+2E80 up;
  - white space at the start or end of a line does not count (next to a block or `br`, or at the
    start or end of a block; comments and elements that show nothing are looked past);
  - a text of white space only, directly inside a list or table element, does not count.

All other white space is compared exactly.

A DOM that HTML cannot express (a `div` inside a `p`, a link inside a link, anything after `<plaintext>`)
comes back as the parser reads it. `change` allows for this: an unedited text never counts as a change.

## The same part

`target` says whether the text at a place is still the one that was read. It does not say that it is the
same part: two paragraphs that read the same are one to it. `heldRun` goes by the nodes and by what stands
around them, never by text:

- the whole message is always itself;
- a fenced part that stood before or after the part is gone: null, since two own parts may have become one;
- nodes of the part that are still there: the own part they are in, when it is one and stands between the
  same two;
- none is there any more: what now stands between the same two parts, if it is one own part or white space;
- else null.

An edit is applied only when `target` and `heldRun` give the same run.

## The change

`change` returns null when nothing differs, else a list of entries in the order they are applied. Each is
for one place that differs; blocks that are the same are in no entry.

| Entry | Meaning |
|---|---|
| `{kind: "own", first, last, nodes}` | a run of own blocks and what takes its place. It never holds a fenced part. No `nodes`: the run goes |
| `{kind: "insert", anchor, where, nodes}` | something new with no own block beside it: `where` is `before` or `after` the fenced part `anchor`. In an empty message `anchor` is null and `where` is `inside` |
| `{kind: "fence", part, first, last, nodes}` | a fenced part that was edited, or removed (no `nodes`); `part` is its kind. The window has to ask before it applies this |
| `{kind: "refused", message, nodes: []}` | the only entry: nothing can be applied, and why |

- Something new beside an own block goes with this block: the entry replaces the block, and `nodes` hold a
  clone of it as well.
- A fenced part that was not edited is in no entry and is not touched.
- A fenced part that was only moved counts as not edited, but moving it would take it out of the message
  and put it in again. The text is refused and the message says to move the own text instead. A copy of a
  fenced part is new text.
- In `prepare` a refusal is in `problems`, and `change` is null.
- With `ctx.door` the entries `own` and `fence` also have `spots`: `[{first, last, nodes}]`, the smallest runs
  that give the same result. A run lies in an element that the editor lets hold it (a cell, a quote, a
  `div`; not a row, a list or a paragraph). In a part of others two places are two spots when what stands
  between them would not come out of the editor as it is, else one; in the own text they are one, unless
  that is over the limit.

## Cleaning

`ctx` for `prepare`:

| Field | Meaning |
|---|---|
| `window` | needed |
| `root`, `run` | the message and the run the text came from; only the edited stretches are cleaned, and `change` is filled in. Without them the whole text is cleaned |
| `known` | addresses that may stay as they are; default `known(root)` |
| `limits` | replaces single limits |
| `door` | `{solid, survives, limit}` for `spots`: whether an element may hold a run, whether nodes come out of the editor as they went in, how many elements one run may have |

Only what was edited is cleaned, at the deepest level that can be told: in an entry of `change` the edited
blocks are laid beside the ones of the message, level by level. An element, a text or a piece of a text that
is as it was goes back as it is in the message, byte for byte, and is not cleaned or listed: a word edited in
a quote leaves the style sheet of the quote, its `<o:p>` and the cells of its tables alone. An element of
which only the attributes were edited is cleaned without its content. What cannot be told apart is
cleaned whole: an element that was edited in most of its parts, a style sheet, a `style` value as one
attribute, and stretches that are too large to compare (3,000,000 steps). Whatever comes out has to say
what the edited text says, less what is in `removed`; if it did not, the whole entry would be cleaned.

In own text the cleaning also takes away the marks of parts of others (`own: true` of `CS.sanitize.clean`,
kind `mark` in `removed`): `type="cite"` of a quote and the classes `moz-signature`, `moz-cite-prefix` and
`moz-forward-container`. Marks that the message has already stay.

An inline tag that is still open where the block around it ends is closed there (`<p>one <b>two</p>`), before
the text is read. HTML would keep it open for all blocks that follow. Each is in `lint` with the rule
`closed-tag`. Tags of blocks that are left open are read as HTML reads them.

Cleaning is `CS.sanitize.clean`, once for all edited stretches. Where nothing is removed, the nodes hold
the same text as the edited text, with a line break at the start of a `pre` and with a line break inside an
edited piece of text as a space. Each entry of `removed` is `{kind, name, where, value, why, count}`:
`where` is a path such as `block 2: p > b “text”` (blocks of the text, comments not counted), `value`
is set for addresses, `why` is a sentence for the writer. `where` is empty when no single element
accounts for a removal. After 200 entries the rest is one entry of kind `more`. Something new of which the
cleaning leaves nothing is in no entry of `change`. An edited block stays in `change` even when cleaning takes
back all that was new in it.

`where`, `value` and every `message` can hold text of the message. The window shows them with
`textContent`, never as HTML.

`lint` holds the findings of `CS.out.lintHtml` for the first 1,000 elements of the edited stretches, with an
entry `not-checked` when there are more: `{rule, severity, where, message, added}`. `where` is a path as in
`removed`, or `message`. `added` is true for a finding that the edit brought in, and false for one that the
element had before. It is shown and never blocks.

When the text has not changed, `prepare` returns `nodes: []` and `change: null`.

### Limits

`prepare` refuses, with `nodes: null` and one problem (`line` 0), a text with more than:

| Limit | Value |
|---|---|
| `chars`: characters, with the other values that its stand-ins stand for | 2,000,000 |
| `folded`: characters of the pictures that its stand-ins stand for | 60,000,000 |
| `tags`: elements and comments | 40,000 |
| `depth`: nesting | 300 |
| `attributes`: on one element | 400 |
| `space`: white space characters in a row | 2,000 |
| `work`: size times depth | 1,500,000 |

`work` adds up, for each element and each fifth word, how deep it stands, five for each attribute, and
more for many children in one `form`, `select` or other element that the cleaning takes away. A parser
needs time for exactly these.

The text is measured before it is parsed, the way a parser nests it, and the parsed tree once more. The
same limits hold for `fromText` (without `space`), for the message in `change` and `prepare`, and for
`toText`. A message over a limit cannot be edited as text, and the reason says why.

## Order of calls in the source window

`docs/source-window.md` has the messages. The values behind the stand-ins go to the window with the text
and come back with it, so a text always brings the values it was read with.

**Open** (the window asks, with "own text" or "whole message"):

1. Own text: `run = startRun(root, caret)`. Null: there is no own part, only the whole message can be
   shown. Whole message: `{first: root.firstChild, last: root.lastChild}`.
2. `made = toText(CS.island.run(run.first, run.last))`, `snap = snapshot(root, run)`,
   `held = hold(root, run)`, `addresses = known(root)`. Keep `snap` and `held`. `made.text === null`: show
   `made.problems`; there is nothing to edit.
3. Send `made.text` and `made.folds` to the window, with `parts(root)` for the read-only lines.

**Apply** (the window sends the text):

4. `run = target(root, snap)`, `part = heldRun(root, held)`. One of them is null or they are not the same
   run: the message has changed meanwhile; do not apply.
5. `r = prepare(text, folds, {window, root, run, known: known(root)})`.
6. `r.problems`: show them with line and column (`line` 0: about the whole text); nothing is applied. `r.change === null`: nothing to
   do, no undo step.
7. `r.removed` not empty, or an entry of kind `fence`: show them and ask. After the answer, do steps 4
   and 5 again.
8. Apply the entries through the door in the order of the list. (An `insert` comes before the entry that
   replaces its anchor.) For an `own` entry with `nodes`:

```js
CS.door.replace(CS.island.run(entry.first, entry.last), (view) => {
  view.replaceChildren(...entry.nodes.map((n) => view.ownerDocument.importNode(n, true)));
});
```

**Open points**, to be settled with the mail program when the window is built. None of these calls has
been run against the door.

- **Undo.** Each entry is one undo step, so a text with several entries takes several steps to undo. The
  window says how many there are.
- **`insert`.** The door replaces a run and has no call for a place beside a fenced part.
- **`fence`.** `CS.door.replace` refuses a run that holds a fenced part or lies in one. An edited quote
  needs an option of the door that the window sets only after the writer has agreed.
- **An entry without `nodes`** needs the call of the door that deletes.
- **Failure in the middle.** When one entry fails, the window has to undo those before it.
