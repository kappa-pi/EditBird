# Keys

Every key the add-on listens to. A key that is not named here is the mail program's, and so is every
key named here outside the case written beside it. No handler acts while an input method is composing
a character (Greek accents, other scripts). In a plain-text message the add-on takes no typing key.

## Shortcuts of the compose window

These are shortcuts of the mail program, which hands them to the add-on. They can be changed or
removed in the Add-ons Manager (gear menu, Manage Extension Shortcuts). The formatting shortcuts act
only while the message has the keyboard.

| Keys | Does |
|---|---|
| Alt+Shift+A | Open the panel |
| Alt+Shift+W | Open the panel in its own window |
| Alt+Shift+Y | Highlight yellow |
| Alt+Shift+N | Remove highlight |
| Alt+Shift+S | Strikethrough |
| Alt+Shift+X | Clear formatting |
| Alt+Shift+L, M, R, J | Align left, centre, right, justify |
| Alt+Shift+G | Format painter: copy |
| Alt+Shift+B | Format painter: paint |
| Ctrl+Shift+N | Normal style |
| Alt+Shift+1, 2, 3 | Heading 1, 2, 3 |
| Alt+Shift+U | Edit HTML source |

Ctrl+Alt is left alone: it is AltGr on Greek and other keyboards.

## Keys in the message

| Key | What the add-on does | When the key passes to the editor |
|---|---|---|
| Up, Down | Move in the list of names after "@" | No list is open, or the list is not shown; with Shift, Ctrl, Alt |
| Enter, Tab | Take the marked name of that list | As above |
| Escape | Close that list | As above |
| Backspace | Shorten a mention behind the caret to the first name, or remove it | Mentions are off, plain text, a list is open, or no mention is behind the caret |
| F3 | Put in the Quick Part whose short name stands before the caret | No known short name is there (the mail program's Find Again); with any modifier |
| Tab, Shift+Tab | In a list item: a level in or out. At the start of a numbered paragraph, or with several selected: the level of the legal number | Anywhere else; quoted text and signature; with Ctrl or Alt |
| Enter | In a list item: what a word processor does with an empty sub-item and with an item that starts a number again | Every other place; with Shift, Ctrl, Alt; quoted text and signature |
| Enter | At the end of a heading (or a style that is followed by another one): the next paragraph takes that style. On an empty item of a first-level list: the list ends | Every other place; with Shift, Ctrl, Alt |
| Backspace | At the start of a list item: join with the item above, or leave the list | Elsewhere, with a selection, quoted text and signature; with Ctrl or Alt |
| A character, Enter, Backspace, Delete | Only when the selection covers the whole message: the new text keeps the style it replaces | Every other selection; Shift+Delete |
| The first character or Enter of a new message | Written in the changed Normal style | The message has text already, or Normal is unchanged |
| Escape | End the format painter | The painter is off |
| A character, Enter, Tab, Backspace, Delete | Ends a painter that was to paint once; the key itself passes | Always passes |

Commands of the mail program that the add-on answers itself (from a key, a menu or a toolbar):

| Command | What the add-on does | When the mail program's own command runs |
|---|---|---|
| Bold, italic, underline, strikethrough, subscript, superscript | The add-on's command, on a selection | Only a caret, plain text, or a selection wholly in quoted text or signature |
| Bulleted list, numbered list, indent, outdent | The add-on's list command | Quoted text or signature; indent and outdent outside a list |
| Redo | Refused after an insert that was taken back because it came out wrong | Every other time |

The add-on also watches for keys only to forget which cell or picture was right-clicked; it takes none
of them. Paste, drop, copy and cut are not taken by key: see [paste.md](paste.md).

## The panel and the windows

- Tab and Shift+Tab go through the controls in reading order. A row of buttons is one stop, and the
  arrow keys move inside it; so do the tabs, the lists and the grids.
- Enter and Space press the button that has the keyboard.
- Escape first does the nearest thing: puts back what was typed or browsed in a field or list, closes
  a menu, a question, or the find bar, ends the format painter. Otherwise it closes the panel or the
  window. The message does not change; a window with changes of its own asks before it drops them.
- In the HTML source field Tab indents. Escape, then Tab, leaves the field.
- In the frame of the picture window the arrows move it, Shift with the arrows resizes it, Ctrl takes
  10 px at a time and Space goes to the next handle.

## The list of names and screen readers

The list after "@" is drawn by a style sheet, so that nothing of it can ever be sent with the message.
It has the keys above and takes the mouse. A screen reader gets only its lines, as one piece of plain
text in the message: not a list, no word of which name is marked, and no announcement when it opens.
