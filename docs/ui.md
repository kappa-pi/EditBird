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

Five tabs, in this order: the Home tabs, then Insert, then the tab of the picture at the caret.
`ui/panel/layout.js` puts the groups that the pages build into these places; a control keeps its id and what
it does. A move whose control is missing is left out, and a tab the order does not name goes last.

| Tab | Groups, from top to bottom |
|---|---|
| **Format text** | **Clipboard** (the format painter; next paste; last paste again, `docs/paste.md`), **Font**, **Paragraph**, and one row without a heading: **Check for Outlook**, **Edit HTML source** |
| **Styles** | the gallery, the style menu, a new style, **Borders and shading**, **Whole message** |
| **Lists** | bullets and numbering, **Multi-level scheme**, **Legal numbering** |
| **Insert** | **Table**, **Quick Parts**, what the mail program does itself (link, symbols, plain underline, page colour) |
| **Picture** | **Border** and saved borders, **Effects**, **Size** (px or cm), "Edit picture" (`docs/pictures.md`) |

**Picture** is active when a picture is meant. **Font** holds font, size (typed or from the list), grow,
shrink, bold, italic, underline, strikethrough, subscript, superscript, clear, clear all, change case, font
colour, the recent colours (up to eight, in one row) and highlight. **Paragraph** holds alignment, indents,
line spacing (multiple or exact), space before and after and the horizontal line. Mentions have no control:
`@` in the text of the message lists names (`docs/mentions.md`).

The popup is at most 600 px high. Below its button the popup takes the room there is and scrolls
(`ui/panel/room.js`); the mail program itself would cut it at the edge of the screen. Where there is clearly more room
above the button (20 px), the mail program puts it at the top of the screen and over the button: there it has the whole
height of the screen. Where the two rooms are nearly the same it takes the room below, as the page cannot know the
height of the button and so not the side the mail program chooses. While it scrolls, a control that gets the keyboard
stops below the tabs and the notice, whatever the height of the notice. The line for what an answer has to say has a height limit of its own and
scrolls inside itself. With the longest sentence shown and eight recent colours the Format text tab is 567 px
in English and 570 px in Greek, the Styles tab 540 px and 567 px. A new row on either tab, and a longer
sentence, has to be measured in Greek.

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
- A notice stands in the place of what is said about a quote, until the next command or the next such
  place.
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

Escape in the popup is taken by the mail program, which closes it and tells no page of the key. The popup holds a
port to the compose script (`popup:<time its page began>`). When it closes, the message takes the keyboard if it had it when
the popup opened, or was given it since (`compose/main.js`). It does so with `document.documentElement.focus()`, which
takes the keyboard from nothing that belongs to the mail program: a click on the subject that closes the popup
keeps the keyboard there. When the popup was opened from the subject and a field in it was entered, nothing has
the keyboard after Escape.

A fresh popup has the keyboard, but its keys do not reach the page, and Tab alone would go to the first control again and
again. An empty frame before the first control and one behind the last (`gates()` in `panel.js`) take the first Tab
and hand it on; they go at the first use.

A window that a button of the panel opens has the keyboard. When a window of the add-on closes, whatever opened it,
the message has the keyboard at its old place, also when the subject or an address field had it before
(`ui/shared/give-back.js`): whoever opens a window stores which message it belongs to, and the background page focuses the compose window and sends its tab `{cs: "focus"}`.

The check, table, source and Quick Parts windows are opened by `openOnce` in `ui/shared/open-once.js`. The
background page can be put to rest while its window opens; the compose script then asks again, and `openOnce` takes
the window with the same address, or waits for the one that is written down as on its way (`opening:<address>` in
`storage.session`), instead of opening a second one. The note means "on its way and not loaded yet": the page of the
window takes it back as its first step (`pageLoaded` in the same file; a new window that `openOnce` opens has to call
it too). While it is there, a request waits up to 5 s for the window. Only a window that was closed before it loaded
leaves its note behind; after two minutes that counts for nothing. A window that is found is brought to the front; if
it was closed in that moment, a new one opens.

## Updates

An update closes the windows of the add-on, and what is not applied in them is lost. So an update that the mail
program finds while a page of the add-on is open (a window, the panel, the options) waits until the last one closes
(`ui/update-host.js`). The closing of the panel's popup gives no event: after it the update goes in when the next window
or tab of the mail program closes. At the next start of the mail program it goes in anyway.

## Pinned window

"Pin" in the popup, the context menu entry or Alt+Shift+W opens the panel as a small window. There is
one at most. It follows the compose window that had the focus last and closes with the last compose
window. Its size and place are stored (`toolBounds`).

## Context menu

In the message, under the add-on's name: Font, Text highlight colour, Alignment, Line spacing, indent
more and less, clear formatting, clear all formatting, copy and paste formatting, horizontal line, on a picture a "Picture"
group (border, no border, shadow, corners, original size), Paste (next paste and last paste again, each in three
modes), Styles, Lists (inside a list only), and opening the pinned window. The entries act on the
selection, so they need no knowledge of what was clicked. In a plain-text message they are hidden, from the moment
its window comes to the front. The background page remembers which windows write plain text, and the compose script of
such a window keeps it awake with a message every 20 s (asleep, it would come after the menu). Once in the tests
(Thunderbird 161, one menu) the entries still showed for a moment; the cause is not known. The entries do not show
which formats are on.

The entries that belong to a place (Picture, Lists, "Table properties…", saving a selection as a Quick Part) are
hidden, but for the moment in which they are put into an open menu, when the message has said what is there. The
menu is on the screen before that answer comes, so an entry may come in a moment late, but none stands where it does
not belong. An open menu keeps what was put into it, so nothing has to be done when it closes. The entries are made
once for each language, not at each waking of the background page.

The entries under the add-on's name stand in the order of the panel (`ui/shared/menu-order.js`): Paste, Copy formatting,
Paste formatting; Font, Text highlight colour, Clear formatting, Clear all formatting; Alignment,
Line spacing, Decrease indent, Increase indent, Lists; Styles; the table window (two entries), Horizontal line,
Quick Parts (three entries); Picture; "Open the panel in its own window".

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
a running mail program. The first line of a suite names the display scale at its start and whether the preference
`layout.css.devPixelsPerPx` is set. `ui` takes back the scale that a killed run of it left; a scale set on purpose
stays.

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

The second tab of the panel, the group "Styles" of the context menu and the shortcuts below run the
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
| `list.indent`, `list.outdent` | one level in or out, up to nine; out of the first level an item becomes a paragraph. When the first selected item has no item above it in its list, none moves in. An item that comes back in gets the kind of list it left, while the message window is open and no other list command has changed the item |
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
foot of the panel's **Format text** tab and by Alt+Shift+U, in a message written as HTML.

## Colours

The panel and every window take their colours from one set, `ui/shared/theme.css`; a new page links it and
`ui/shared/theme.js`. Light and dark follow the theme of the mail program. The themes it comes with give no
colours to add-ons; under a theme with colours of its own (`ui/shared/theme.js` asks `browser.theme`) the
system colours are used (`Canvas`, `CanvasText`, `Field`, `AccentColor`, `LinkText`), not those of the theme.

Every page of a window also links `ui/shared/fit.js`: a window larger than the screen is made as large as the
screen and moved into it when it opens. A window that fits is not touched. A window that was made as large as the
screen is stored with the size it was asked for (`keptBounds` in `ui/shared/settings.js`), so the pinned window and
the source window have that size again where there is room.

Text has a contrast of at least 4.5 : 1 in every state, also when disabled. What shows message content (the
table, the picture, a Quick Part) stays white, with an edge that is seen in dark.

### The message in a dark theme

In a dark theme the mail program shows the message being written on a dark page, with light text where the
message states no colour. On a pale highlight, box or cell that text had a contrast of 1.02 to 1.15 : 1.
`compose/ground.js` finds the fills (`style` and `bgcolor` attributes, those of the page included, and the rules of style
sheets in the message; those of a quote only inside quotes), and the background
page puts a style sheet of the origin "user" into the window (`scripting.insertCSS`): text that has the editor's own
colour is shown in black on a pale fill (17 : 1 and more), links in the colour they have on a light page. A window
has one such sheet; when the fills change the old one is taken back. The message is looked at once for each frame
drawn, however many changes it had. Only the new or changed elements, with what is in them and round them, are looked
at. The whole message is looked at when one of them brings a fill or colour that is not known yet, when more than 60
elements changed, when the page or its text colour changed, or when a style sheet in the message fills and the change
can let its rules reach other elements. A half-clear fill is judged with the fills it lies on, a gradient by its worst
place. A page with its own text colour keeps that; only its links take the colour for light pages.

- The sheet is not in the document. The message is stored and sent byte for byte as without it.
- A colour that the message states wins, also one that is inherited, with one exception: an inherited colour that is
  exactly the editor's own light text colour cannot be told from no colour and is shown black. `inherit` and
  `currentcolor` state none. The panel reads "Automatic" as before.
- What a background picture shows is not known, so it is not looked at.
- A colour the writer chose is not shown in another one. One with less than 3 : 1 on the dark page (`#c00000` has
  2.21 : 1) gets a pale edge round its letters (`text-shadow`), but not on a fill. The mail
  program's own button for the dark message mode shows the message on white.
- When a reply opens in a dark theme, the mail program itself takes fills of table cells and dark text
  colours out of the quoted message (its setting `mail.dark-reader.enabled`). It does so before any add-on sees the message, with EditBird switched off
  too, and they are missing in what is sent. With that setting off they stay.

Every key the add-on listens to is in `docs/keys.md`.
