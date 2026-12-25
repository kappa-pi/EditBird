# Export and import of settings

`src/ui/shared/settings-io.js` (`CS.settingsIo`) writes what the writer set up into one file and
reads such a file back. It reads and writes no storage itself. It is a classic script and needs
the engine files `css-text.js`, `output-rules.js`, `style.js`, `table-model.js`, `table.js`,
`table-style.js`, `table-models.js`, `picture.js` and `blocks.js`. The check of the options is in
the module `ui/shared/settings.js`, so the caller hands it over as
`opts.validators.settings`; without it the options are neither written nor read.

## Parts

The parts of a file have the names of the keys of `storage.local`.

| part | holds | checked by |
|---|---|---|
| `settings` | the options | `validSettings` |
| `styles` | own paragraph and character styles, and changed built-in ones | `CS.style` |
| `tableStyles` | a list of table styles | `CS.table.style.validate` |
| `tables` | a list of saved tables | `CS.table.model.validate` |
| `borderStyles` | a list of `{ name, border: { width, style, color } }`, width in pt | `CS.picture`, the name as a style name |
| `blocks` | `{ version: 1, blocks: [...] }` | `CS.blocks.validateStore` |

Window places and recently used colours are not written.

## File

`{ "format": "compose-studio-settings", "version": 1, "parts": { ... } }`

A file with a higher version is refused. So is a part of blocks with a higher version than the
add-on has.

## Calls

`CS.settingsIo.exportAll(storageSnapshot, { parts, validators, defaults })` returns
`{ json, counts }`. `parts: { blocks: false }` leaves a part out. A part without an entry is not
written, so that a file never empties a list. `counts` has the entries of every part in the file
and `dropped`, the entries of storage that do not pass their check.

`CS.settingsIo.importAll(text, current, { mode, sameName, validators, defaults, window })` returns
`{ next, report }`. `next` holds the keys of storage that are to be written and no others.

- `mode`: `merge` (default), `replace` or `skip`; one for all parts or one for each. Anything
  else is `skip`.
- `sameName`: what happens when an entry of the file meets one of the writer's that says something
  else: `keep` (default), `replace`, `both`, or a function `(part, name, conflict)` that returns
  one of them. With `both` the entry of the file gets a new id and a name with a number.
- `window`: whose `DOMParser` reads the HTML of blocks; default the global one.

`report` has `ok`; `error` and `key` when the whole file is refused; `unknownParts`;
`unknownFields`; `conflicts`; and `parts`, each with:

| field | sentence | says |
|---|---|---|
| `added`, `replaced`, `kept`, `dropped` | `settingsIoPartResult` | entries of the file |
| `same` | `settingsIoSame` | entries that were there already |
| `removed` | `settingsIoRemoved` | with `replace`: stored entries the file does not have |
| `fields` | `settingsIoFields` | fields of entries that were left out |
| `changed`, `lost` | `settingsIoChanged`, `settingsIoLostShortName`, `settingsIoLostKey` | blocks of the file that came in without their short name or shortcut; `lost` lists `{ id, name, fields }` |
| `repaired` | `settingsIoRepaired` | styles of the file whose `basedOn` or `next` is now Normal |
| `unreadable` | `settingsIoUnreadable` | stored entries that do not pass their check |
| `remote` | `settingsIoRemote`, `settingsIoRemoteUnknown` | blocks only, see below |
| `error`, `key`, `subs` | `key` | why nothing of the part is written |

## Which entries meet

An entry of the file first meets a stored one of the same name that says the same: then there is
nothing to do. Else it meets the one with its id, else one with its name. Names are compared
without case; a style also meets a built-in style by its name. With `both` an entry whose copy
from an earlier import is there counts as `same`, so that a file read twice adds nothing.

Each entry that meets another one is a conflict:
`{ part, name, by, index, mine, theirs, choice }`. `by` is `id` or `name`, `index` the place in the
list of the file, `mine` and `theirs` are `{ id, name }`. The page shows both names
(`settingsIoConflict`): entries that met by id can be called differently.

The function for `sameName` is asked during the call, so a page that wants to ask the writer
first calls once with `keep`, reads `conflicts`, asks, and calls again with a function that
answers from what was chosen, told apart by `part` and `index`.

## What the writer has

- A stored entry that no answer names is never dropped or changed: it is written back as it was,
  at its place, also when it does not pass its check and however many there are.
- A short name or shortcut stays with the writer's block; the block of the file loses it.
- When the result does not fit, nothing of the part is written and the others are: `store-full`
  for blocks above the size of `CS.blocks` (`needed` and `limit` in characters, `subs` in MB),
  `too-many` for more entries than the engine takes.
- What is stored and cannot be read as a whole is not written over. With `replace` this holds for
  blocks of a newer version (`newer-part`); what is no list at all is replaced.

## Addresses on the internet

A block can hold pictures that a mail loads from the internet, which tells its owner when the mail
is read. `report.parts.blocks.remote` lists the blocks of the file that have any:
`{ index, name, count, addresses }`, at most 100 addresses of 300 characters each. `count` is null
for a block that was not searched, because the file has more than 3 million characters of HTML.
`remote` is null without a `DOMParser`. Links are not in it: nothing is loaded before a click.
The page shows this list before the writer confirms the import. Nothing is removed silently.

## What a file cannot do

- Entries and fields that the check of the part does not take are left out and counted.
- A part whose entries are all refused changes nothing, also with `replace`.
- Neither call throws, whatever the text or the storage is.
- The HTML of a block is checked for form and size only. It is made safe when the block is
  inserted (`CS.blocks`), as for any block in storage.

## Limits

An import adds entries only while a list has fewer than 200 of one's own (blocks: 500); the rest is
`dropped`. Of a list in a file 800 entries are read (blocks: 700). A file has at
most 90 million characters, 3 million texts, lists and objects, and a depth of 64.
