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

## Panel

Two tabs. **Format text**: font, size (typed or from the list), grow, shrink, bold, italic, underline,
strikethrough, subscript, superscript, clear, change case, font colour, highlight, alignment, indents,
line spacing (multiple or exact), space before and after, horizontal line, and the format of the whole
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
more and less, clear formatting, horizontal line, Paste (next paste and last paste again, each in three
modes), and opening the pinned window. The entries act on the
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
| `settings` | `{language: "auto" \| "en" \| "el", open: "popup" \| "window", pasteWord, pasteExcel, pasteOther}`; the last three `"keep" \| "merge" \| "text"` |
| `toolBounds` | `{left, top, width, height}` of the pinned window |
| `recentColors` | up to eight `#rrggbb`, the last used first |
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

## HTML source window

Described in [source-window.md](source-window.md). It is reached by the button **Edit HTML source** of the
panel's **Insert** tab and by Alt+Shift+U, in a message written as HTML.
