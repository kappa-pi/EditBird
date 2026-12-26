# User interface

Everything the user sees lives in extension pages, menus and shortcuts. Nothing is put into the message.
All of it changes a message only by `{cs: "run", id, args}` to the compose tab, which runs
`CS.commands.run` (`docs/architecture.md`).

| File | Job |
|---|---|
| `ui/panel/panel.html`, `panel.js`, `panel.css` | the panel: popup of the "Format" button, and the pinned window |
| `ui/options/` | the options page |
| `ui/shared/view.js`, `actions.js`, `settings.js` | pure parts: what is shown, the menu and the shortcuts, what is stored |
| `ui/shared/i18n.js` | the texts, in the language of the mail program or the chosen one |
| `background.js` | context menu, shortcuts, the pinned window, what the button opens |
| `ui/table/table.html` and its scripts | the table window, see `table-window.md` |
| `ui/table-window-host.js`, `ui/panel/table-group.js` | opens that window: one for each compose window |

## Panel

Five tabs: **Format text**, **Insert**, **Picture**, **Styles** and **Lists**; the last two have sections of their own
below. **Picture** (active when a picture is meant, see `docs/pictures.md`): border and saved
borders, shadow, corners, size in px or cm. **Format text**: font, size (typed or from the list), grow, shrink, bold, italic, underline,
strikethrough, subscript, superscript, clear, clear all, change case, font colour, highlight, alignment, indents,
line spacing (multiple or exact), space before and after, horizontal line, the format painter, and the format of the whole
message. **Insert**: says where the mail program's own features are (link, symbols, plain underline,
page colour). Above that the group **Paste**: the mode of the next paste, and the last paste again in another
mode (`docs/paste.md`).

- The panel asks for `{cs: "state"}` every 400 ms. A value that differs within the selection is shown
  empty; a toggle then has `aria-pressed="mixed"`.
- After a button, a choice in a list or Enter in a field the keyboard goes back to the message
  (`{cs: "focus"}`), unless the user went on in the panel meanwhile: what is typed in the panel never
  reaches the message. The popup stays open.
- After a refused value or command the fields show the message again. A colour becomes a recent colour
  only when it was applied.
- The pinned window shows the subject of the message it serves; it reads it when it changes to another
  message and when it gets the keyboard.
- Numbers are shown with the decimal mark of the language; both marks can be typed.
- What an answer has to say (`notice`, `error`) is one or two sentences above the controls.
- One sentence at a time: a notice stands in the place of what is said about a quote, until the next
  command or the next such place. So the popup stays within the 600 px it can have.
- In a plain-text message the controls are disabled. In a quote, a forwarded message or a signature a
  sentence says that these are not changed.
- Space before and after are one command and need both numbers. Each of the two that is filled in by
  itself is one undo step.

### Keyboard

Tab goes through the controls; each row of buttons is one stop, and the arrow keys, Home and End move
in it. The arrow keys also change the tab when a tab has the focus. In a list, arrow keys and letters on
the closed list only browse; Enter takes the value, Escape or leaving the list puts the old one back. A
value chosen in the open list is taken at once.
A field takes its value on Enter, or when it is left for another control of the panel; then the keyboard
stays in the panel. Escape puts back what was shown. When the keyboard leaves the panel altogether (a
click into the message), a value that was typed and not taken goes: the selection may be another one.

## Pinned window

"Pin" in the popup, the context menu entry or Alt+Shift+W opens the panel as a small window. There is
one at most. It follows the compose window that had the focus last and closes with the last compose
window. Its size and place are stored (`toolBounds`).

## Context menu

In the message, under the add-on's name: Font, Text highlight colour, Alignment, Line spacing, indent
more and less, clear formatting, clear all formatting, copy and paste formatting, horizontal line, on a picture a "Picture"
group (border, no border, shadow, corners, original size), Paste (next paste and last paste again, each in three
modes), Styles, Lists (inside a list only), and opening the pinned window. The entries act on the
selection, so they need no knowledge of what was clicked. In a plain-text message they are hidden
(`menus.onShown`). The entries do not show which formats are on.

## Shortcuts

The user changes them in the Add-ons Manager (gear menu, Manage Extension Shortcuts).

| Keys | Does |
|---|---|
| Alt+Shift+A | open the panel |
| Alt+Shift+W | open the panel in its own window |
| Alt+Shift+Y | highlight in yellow |
| Alt+Shift+N | remove the highlight |
| Alt+Shift+S | strikethrough |
| Alt+Shift+X | clear formatting |
| Alt+Shift+U | edit the HTML source |
| Alt+Shift+L, M, R, J | align left, center, right, justify |
| Alt+Shift+G, Alt+Shift+B | copy formatting, paste formatting |

Bold, italic, underline, indent and font size already have keys of the mail program. Its keys, toolbar
buttons and Format menu entries for bold, italic, underline, strikethrough, superscript and subscript
run the command of the add-on when text is selected: the compose script stops the editor's own at
`beforeinput`. The editor's leaves text that has the format in part half done, and its undo fails. At a
caret the editor keeps them, and it keeps all six when the whole selection lies in quotes, forwarded
messages, signatures or reply lines, where writers format their inline answers. Its other text styles (Emphasis, Strong, Code and so on) cannot be
stopped and stay as they are.

The shortcuts of an add-on reach every window of the mail program. One that changes the message acts
only while the message has the keyboard; pressed in the panel, it acts on the message the panel serves
and the keyboard stays there. Anywhere else, the subject field included, it does nothing.
What such a command cannot do is said by a mark on the button and in its tooltip; the label stays.

## Windows that are open already

The mail program puts the compose scripts into new compose windows only. When the add-on is installed,
updated or switched on, the background page puts them into the open ones (`scripting.executeScript`; the
session store tells that it has been done).

Checked against the compose window of the 153 series:

- Its `<key>` elements (`messengercompose.xhtml` and the key sets it includes) use Ctrl, Ctrl+Shift,
  function keys, and Alt only with the arrow keys, Home, End and Y. None uses Alt+Shift.
- Alt+Shift and the access letter of a menu opens that menu, and the shortcut of an add-on is not
  run. In the English program these are F, E, V, I, O, P, T, H, and C of the hidden Security menu.
  None of them is used. A program in another language has other access letters.
- Ctrl+Alt is left alone: it is AltGr on many keyboard layouts, the Greek one among them.

## Stored values (`storage.local`)

| Key | Value |
|---|---|
| `settings` | `{language: "auto" \| "en" \| "el", open: "popup" \| "window", pasteWord, pasteExcel, pasteOther, sendCheck}`; the paste modes `"keep" \| "merge" \| "text"`, `sendCheck` `"on" \| "off"` |
| `borderStyles` | the saved borders of pictures, see `docs/pictures.md` |
| `toolBounds` | `{left, top, width, height}` of the pinned window |
| `recentColors` | up to eight `#rrggbb`, the last used first |
| `pictureWindow` | `{unit: "px" \| "cm"}` of the picture window |
| `tableModels` | `[{id, name, model}]`, saved tables of the table window, at most 50 |
| `sourceView` | `{fontSize, wrap}` of the HTML source window |
| `sourceBounds` | `{left, top, width, height}` of the HTML source window |

Every value is checked when it is read; a wrong one is replaced by the default.

## Texts

`_locales/en` and `_locales/el` have the same names. The language chosen in the options holds for the
panel, the options page, the context menu and the notices. The names of the button and of the
shortcuts in the Add-ons Manager follow the language of the mail program.

## Tests

`test/unit/ui.test.js` covers the pure parts, the texts and the manifest's shortcuts.
`test/e2e/ui.js` drives the popup, the pinned window, the menu, the shortcuts and the options page in
a running mail program.

## winmail.dat in a shown message

See [reading.md](reading.md). Texts have the prefix `reading`; the options page has the section
"Reading winmail.dat"; the setting is `storage.local` `reading`.

## Reply header

A reply or forward opens with the header block (see [reply-header.md](reply-header.md)). Texts have
the prefix `replyHeader`; the options page has the section "Reply header"; the setting is
`storage.local` `replyHeader`.

## Mentions

`@` and letters in the writer's own text open a list of address book matches at the caret (Up, Down,
Enter, Tab, Escape, click; see [mentions.md](mentions.md)). Texts have the prefix `mention`; the
options page has the section "Mentions" (names after `@` on or off, and the field a person is added to); the
setting is `storage.local` `mention`. There is nothing in the panel.

## Styles

The third tab of the panel, the group "Styles" of the context menu and the shortcuts below run the
`style.*` and `box.*` commands (`compose/styles.js`; what a style is: `docs/styles.md`).

- The gallery shows every style with its own look; the styles at the selection are marked, none when
  the selection mixes them. Arrow keys, Home and End move in it, Enter applies.
- The menu of an entry (right click, the menu key, Shift+F10, or the button under the gallery): apply,
  change to match the selection, apply again to all, rename, delete. Built-in styles are not renamed
  or deleted. Deleting takes the mark off; the paragraphs keep their look.
- "New style from selection" takes the name in the field; the paragraph it was taken from gets the style.
- "Borders and shading": which sides, line, width, colour, fill and padding; apply and remove.
- The panel asks for `{cs: "styles"}` while the tab is shown. Own styles and changed built-in ones are
  stored in `storage.local` under `styles`. Undo takes the message back, not the stored definition. What
  Normal is before and after the writer changes it: `docs/styles.md`. The options of Normal have
  "Normal follows the mail program's font", which undoes that change of Normal for the whole message.
- Commands in a quote, a forwarded message or a signature are refused. Where the own text is split by a
  quote, a change of a style is one undo step for each part.

| Keys | Does |
|---|---|
| Ctrl+Shift+N | Normal (the key of Word) |
| Alt+Shift+1, 2, 3 | Heading 1, 2, 3 (Ctrl+Alt is left alone, see above) |

The keyboard repairs (`compose/style-keys.js`) act on these keys only:

- Enter at the end of a heading, or of any style that is followed by another one, starts a Normal
  paragraph; also with the end of the heading selected, which goes.
- Enter on an empty item of a list leaves the list into a Normal paragraph. The items behind it are a
  list of their own that numbers on.
- With the whole message selected, Backspace and Delete leave one empty Normal paragraph, Enter two, and
  a character is in a Normal paragraph.
- When the writer has changed Normal, the first key of a new message puts its paragraph into Normal. A
  reply or a forwarded message is left alone, and so is a text that is composed with an input method.

Each is one undo step together with its key. In plain-text messages they do nothing.

## Lists

The "Lists" tab of the panel and the group "Lists" of the context menu (shown inside a list only) run the
`list.*` and `legal.*` commands (`compose/lists.js`; the engines: `docs/lists.md`,
`docs/legal-numbering.md`). Each command is one undo step and is refused in a quote, a forwarded message or a
signature.

| Command | Does |
|---|---|
| `list.bullets`, `list.numbers` | the paragraphs become a list; a list of the other kind changes; off when all of the selection is such a list |
| `list.type {style}` | `disc`, `circle`, `square`, `dash`, `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman`, `upper-roman`, `lower-greek` for the lists of the selected items |
| `list.indent`, `list.outdent` | one level in or out, up to nine; out of the first level an item becomes a paragraph. When the first selected item has no item above it in its list, none moves in |
| `list.start {start}`, `list.restart {value}` | the number the list begins with; a new list from the item on |
| `list.continue` | joins the list right before, or numbers on from the one before in the same cell or quote |
| `list.scheme {scheme}` | `numbers` or `bullets` on every level of the list |
| `legal.apply {level, scheme}`, `legal.level {by}`, `legal.remove` | typed legal numbers on the selected paragraphs |
| `legal.renumber` | counts again: the selected numbered paragraphs, without a selection the whole message |

- A level of legal numbering without a level above it shows `1` for that level: a level 2 paragraph at the
  start is `1.1.`, and the first level 1 paragraph after it is `1.`.
- Where a quote stands between numbered paragraphs, the numbers on each side of it are one undo step each.
- `list.bullets`, `list.numbers` and `list.type` on paragraphs with legal numbers take the numbers away first
  and count the ones behind again, in the same undo step. Numbers behind a quote wait for `legal.renumber`.
- The mail program's own bulleted and numbered list buttons run `list.bullets` and `list.numbers`. Its indent
  and outdent commands (toolbar, Format menu, Ctrl+] and Ctrl+[) run `list.indent` and `list.outdent` when list
  items are selected; with items and paragraphs selected only the items move. Elsewhere they are the editor's.

Keys, each one undo step:

| Key | In | Does |
|---|---|---|
| Tab, Shift+Tab | a list item, or with items selected | level in or out |
| Tab, Shift+Tab | the start of a numbered paragraph, or with such paragraphs selected | legal level |
| Enter | an empty item of a sub-list | one level out |
| Enter | an item with a number of its own (`value`), also with a selection that ends in one of the next items or in its sub-list | splits it; the new item has none |
| Enter | the end of an item that has a sub-list | a new item of the same level before the sub-list, which goes with the new item |
| Backspace | the start of an item | a further paragraph of the item above |
| Backspace | the start of that paragraph, or of the first item of a list | leaves the list |

A key whose command is not there stays the editor's.

Test: `test/e2e/listcmds.js`.

## Picture window

One picture of a message: crop, size, placing and text. It opens from "Edit picture…" on the panel's picture page and in
the "Picture" group of the context menu (command `picture.window`), for the picture that is selected or stands at the
caret. See `docs/picture-window.md`.

## Quick Parts

The window of saved blocks is described in `docs/library-window.md`. It is reached in three places:

- the group **Quick Parts** of the panel's **Insert** tab: open the window, save the selection, insert by
  short name;
- the context menu, under the add-on's name: the same three; saving is offered on a selection only, and
  none of them in a plain-text message;
- F3 with a short name before the caret: the block takes the place of the short name, in one undo step.
  A block with a field to ask for opens the window instead. Without a short name before the caret F3 stays
  Find Again of the mail program.

In a plain-text message the window and the short name work and give the text of a block; saving a
selection does not.

Each compose window has a window of saved blocks of its own; F3 on a block with a field to ask for opens it
with that block chosen.

## Check for Outlook

The button "Check for Outlook" at the foot of the **Format text** tab and the command
`check.window` open the window of `docs/check-window.md`, one for each compose window.

## Export and import

The last section of the options page: export of the chosen parts to a JSON file, and import of such a
file with a preview before anything is written. See `docs/settings-io.md`.

## HTML source window

Described in [source-window.md](source-window.md). It is reached by the button **Edit HTML source** of the
panel's **Insert** tab and by Alt+Shift+U, in a message written as HTML.

## Layout: tabs and groups

This section says where everything is. Where a section above names another tab or group for a command, this
one holds. `ui/panel/layout.js` puts the groups that the pages build into these places; a control keeps its
id and what it does.

Tabs, in this order: the Home tabs, then Insert, then the tab of the picture at the caret.

| Tab | Groups, from top to bottom |
|---|---|
| **Format text** | **Clipboard** (the format painter; next paste; last paste again), **Font**, **Paragraph**, and one row without a heading: **Check for Outlook**, **Edit HTML source** |
| **Styles** | the gallery, the style menu, a new style, **Borders and shading**, **Whole message** |
| **Lists** | bullets and numbering, **Multi-level scheme**, **Legal numbering** |
| **Insert** | **Table**, **Quick Parts**, what the mail program does itself (link, symbols, plain underline, page colour) |
| **Picture** | **Border**, **Effects**, **Size**, "Edit picture" |

Mentions have no control: `@` in the text of the message lists names (`docs/mentions.md`).

The popup is at most 600 px high. With the longest sentence shown (`errorHiddenStyle`) the Format text tab, the
highest, is 582 px in English and 598 px in Greek; the Styles tab, whose gallery is then lower, is 554 px and
594 px. A new row on either tab, and a longer sentence, has to be measured in Greek.

The context menu, under the add-on's name, in the same order (`ui/shared/menu-order.js`): Paste, Copy formatting,
Paste formatting; Font, Text highlight colour, Clear formatting, Clear all formatting; Alignment,
Line spacing, Decrease indent, Increase indent, Lists; Styles; the table window (two entries), Horizontal line,
Quick Parts (three entries); Picture; "Open the panel in its own window".

Moved from where an earlier build had them:

| What | From | To |
|---|---|---|
| the two rows of paste | Insert, group "Paste" | Format text, group "Clipboard" |
| format painter | Format text, group "Font" | Format text, group "Clipboard" |
| Check for Outlook | Format text, a row at the foot | the same place, in one row with Edit HTML source |
| Edit HTML source | Insert, group "HTML source" | Format text, the row at the foot |
| group "Whole message" | Format text | Styles, at the foot |
| group "Table" | Insert, at the foot | Insert, at the top |
| tabs "Styles" and "Lists" | after Insert and Picture | after Format text |

## Colours

The panel and every window take their colours from one set, `ui/shared/theme.css`; a new page links it and
`ui/shared/theme.js`. Light and dark follow the theme of the mail program. The themes it comes with give no
colours to add-ons; under a theme with colours of its own (`ui/shared/theme.js` asks `browser.theme`) the
system colours are used (`Canvas`, `CanvasText`, `Field`, `AccentColor`, `LinkText`), not those of the theme.

Text has a contrast of at least 4.5 : 1 in every state, also when disabled. What shows message content (the
table, the picture, a Quick Part) stays white, with an edge that is seen in dark.

Every key the add-on listens to is in `docs/keys.md`.
