# Changelog

## 1.0.0

The first full release. It gathers the parts of 0.1 to 0.5 below and adds what follows.

- English and Greek throughout, with guides in both languages and a README that lists every permission and where
  it is used.
- The panel has its tabs and groups in the order of an office ribbon: "Format text" (with a "Clipboard" group),
  "Styles", "Lists", "Insert", "Picture". The context menu has the same order.
- When a window of the add-on closes, the keyboard is in the message again, where it was. Windows
  opened from the panel have the keyboard at once.
- In the popup of the "Format" button Tab goes from control to control from the first press, and after Escape the
  message has the keyboard again when it had it before.
- An update of the add-on waits until its windows are closed, so that nothing typed in them is lost.
- One set of colours for the panel and every window, light and dark; under a theme with colours of its own the
  colours of the system are used.
- Every control and scroll area has a name for a screen reader, Escape closes every window (a typed value is put
  back or emptied first), and `docs/keys.md` lists every key. A key pressed while an input method composes is left
  to it.
- Large text and small windows: the windows scroll instead of hiding controls, a field or handle that has the
  keyboard comes into view with a ring that is seen, and the recent colours stay in one row.
- Classic Outlook shows more of what is written as it was written: a line spacing such as 1.5 is written
  in a second form for it (`mso-line-height-alt`), a table or caption on the right stands on the right there too,
  and tables, boxes and captions no longer name a font of their own when the message names none.
- A table in a right-aligned line that another program wrote stays on the right when it is changed in the table window,
  and the window shows it there. A picture in such a line that gets a caption stays on the right too.
  Words behind the picture after a line break follow the caption without an empty line. A table on the right in
  your own text that is selected and deleted with Delete or Backspace leaves no empty right-aligned line behind, also
  when it stands there with other tables, or when its line has an id of its own: then no line is left at all where a
  paragraph of yours stands before or behind it.
- Pasted text keeps a line spacing of this add-on in both forms, so classic Outlook shows it too.
- "Check for Outlook" names nine more things that show in another way, most of them in classic Outlook, in old and
  pasted text too: a line spacing without that second form, one in per cent with larger letters in it, a table placed
  by margins alone, one on the left of a right-aligned or centred block, also in a header cell, which classic Outlook
  centres, a table row without text (classic Outlook shows it lower than a line), table cells with a font of their own, a picture border, list marks such as dashes and
  Greek letters, and the style sheet of a quoted message. The first six have **Fix**, and so has the picture border:
  it is drawn into the picture. The **Fix** of a quoted message writes its fonts, colours and spacing into its text,
  for every quote at once, and its list marks show again in place of numbers. It also writes the direction of
  right-to-left text. Text that the style sheet of the quote hides stays hidden there, and its rules for the screen
  count as well. It asks first, and "Fix all" leaves quoted text alone.
- The **Fix** of a table row without text counts all its empty lines and the space of their paragraphs, and that of a
  line spacing also holds for one marked `!important`. A picture border whose sides differ is not offered to be drawn
  in, because it would be drawn alike on all sides. The style sheet in your own signature is not called that of a quoted
  message.
- A notice of the add-on is no longer lost when the background page goes to rest at that moment.
- Tables pasted from Word have the line widths that Word shows (a thin line is 0.5 pt, no longer 1 pt), also when the
  copied text does not name Word.
- In text copied from a displayed Outlook mail, only the tables that Word or Outlook wrote are read as theirs; another
  table in the same mail keeps its width. Such a table is also recognised when it has no lines, or when a web mail has
  renamed its classes or written its colours or padding in another way; its columns get the widths that Outlook wrote.
- A list copied from Word by itself has no gaps between its items where Word shows none.
- A list that Outlook wrote directly inside another list, such as a bullet below a number without a text of its own, keeps
  its marks and its level when pasted, and becomes a true second level of the list before it where there is one. Before,
  the bullet became a number one level up.
- A pasted list item keeps its margin when the copied text gives it in em, rem or per cent (per cent not inside a
  table or a quote).
- A pasted list below a coloured item does not take the colour of that item. Where no colour is set around the list, the
  number or bullet of the coloured item then has the colour of the message; its text keeps its own.
- A list item that goes a level out and in again gets back the kind of list it had, such as the circles of a pasted
  list.
- A pasted picture is named after its bytes: a JPEG that Word calls PNG is stored as a JPEG.
- The automatic black of Word and Excel is no longer written as a fixed colour, so pasted text can be read in a
  dark editor. On a cell or text with a fill of its own the black stays.
- "Keep source formatting" in a table cell or list item with a text colour of its own: text without a colour takes
  the text colour of the message when the message sets one.
- Pasted Word and Excel tables keep the proportions of their columns in a narrow cell and with larger text, also in a
  message that names no text size. They grow with the text up to the width of the message, or of the cell or list item
  they are pasted into, and no further; an indent of the table counts too.
- In a dark theme, text without a colour of its own can be read on a pale highlight, box or cell while you write:
  it is shown in black there, as the reader sees it. This holds for a half-clear highlight inside a white box, for
  gradients and for fills from a style sheet in the message too. Links can be read on a pale page with a text colour of its
  own, and dark text on the dark page keeps its colour and gets a pale edge. The message itself is not changed.
- The context menu no longer shows "Lists" or "Table properties…" for a moment where there is no list or table, nor
  the entry of the add-on in a plain-text message when the add-on has been at rest.
- The table window keeps the table in view with text at 200 and 300 %, and the control that has the keyboard is not
  hidden by the buttons at the foot, in a narrow window either. A question about Quick Parts opens
  with the keyboard on the answer that changes nothing.
- A pasted Excel range makes a smaller message (a sheet of 1,200 cells: 192,000 characters instead of 277,000) and
  looks the same.
- Both packages hold the licence and the list of third-party code (`LICENSE`, `THIRD_PARTY.md`).
- English texts are British throughout ("Centre"); the border buttons of the picture tab say "Apply border".
- A very large paste (above about 8,000 table cells, or about 50 to 200 pages of Word text) is left to the mail
  program as it is, and a notice says so.
- A picture that points into the mail folders of this computer is named by "Check for Outlook" and holds the message
  back at sending.
- A compose window that does not answer no longer holds the menu, the windows or sending: after 10 seconds the
  add-on goes on without it.
- A command on several places selected with Ctrl is one undo step. Where a quote, a forwarded message or a signature lies
  between them, it is one step for each side; a character style on text outside paragraphs is one for each place.
- "Whole message" says how many undo steps it took when quoted text lies between your own.
- The sentence about a hidden element of another mail now says to take the element out in the window "HTML source".
  This was tried on two shapes of it: a style within the selection, and a meta at the start of the next line.
- "Table properties", chosen while the table window is open, takes the table at the caret. What was set up there
  or not yet applied is not thrown away: the window says so.
- In a dark theme a long message is as quick to write as before the fills were shown readable: a change looks at what
  changed and what stands round it, not at the whole message.
- Pasted lists: the fill of an item stays behind its own words also when it has no text colour, and no longer runs over the
  list below it. A margin in em is counted from the item's text size also when that size is itself in em, rem or %.
- A message window that opens while the mail program or the add-on is starting has all commands of the add-on. Before,
  some of them (the table, Quick Parts, picture, source and "Check for Outlook" windows, the format painter, "Paste
  as") could be missing there until the window was closed, and lists, styles and "Check for Outlook" for a moment in
  every window that opened.
- "Check for Outlook", the table window, the source window and the Quick Parts window open once for a message, and one
  that is open behind the message comes to the front. Before, on a slow machine two of the same could open, and the
  older one then said that the message had changed.
- On a small screen or with a large display scale the windows of the add-on are no larger than the screen, so their
  title bar and their last row of buttons are in sight, and the popup of the "Format" button scrolls instead of being
  cut at the edge of the screen; its tabs and its notice stay in sight. A popup that clearly has the room is whole as
  before.
- The pinned window and the source window keep the size you gave them when they are opened on a smaller screen.
- The menu of the right mouse button no longer stays without the entries for a list, a table, a picture or selected
  text: that could happen when another message window closed in the moment in which the add-on woke up, and the
  menus after it stayed that way too. The same held back what a command had to say.

## 0.5: Quick Parts, numbering, replies and mail

- Quick Parts: saved blocks with pictures, categories, search and preview, short names with F3, fields (date, time,
  recipient and sender names, subject), export and import.
- Legal numbering (1.1.1): promote, demote, renumber, and taking over typed numbers.
- Replies and forwards open with Outlook's header block (From, Sent, To, Cc, Subject) where Thunderbird writes its
  "wrote:" line or header table: in the language of the original or a chosen one, with three date forms, switched
  off per kind on the options page. Ctrl+Z brings back Thunderbird's text.
- Mentions: `@` and letters list address book matches at the caret; the chosen name is written as a mail link and
  the person is added to To or Cc, and taken off again with the mention. Latin letters find a Greek name, and Greek
  letters a Latin name or an address. Backspace cuts a name to the first name. New permission: `addressBooks`.
- A message with `winmail.dat` shows its content: body, pictures, files to save and open, meeting and contact
  cards, with a switch back to the original. A reply quotes the restored text and a forward carries the restored
  files.
- Export and import of options, styles, saved tables, picture borders and Quick Parts on the options page, with a
  preview and the entries that are left out named with the reason.

## 0.4: Pictures

- Picture window: crop, turn and mirror, size and compression, alignment and wrap, border, shadow and rounded
  corners, alternative text, caption and link.

## 0.3: Structure

- Styles: a gallery with Normal, headings, quote, code, character and custom styles, "apply again to all", new
  styles from the selection, and the keys Ctrl+Shift+N and Alt+Shift+1, 2, 3. Normal is the mail program's own font
  until you change it.
- Paragraph borders and shading; a pasted bordered paragraph keeps its box.
- Real lists: bullets and numbering with their kinds (also dash and Greek letters), levels, start numbers, restart
  and continue, multi-level schemes. Tab and Shift+Tab change the level; Enter and Backspace keep the list in order.
  The mail program's own indent commands do the same on a list item.
- Lists pasted from Word become real lists; a list that no real list can show stays typed text.
- Table styles with header, total, edge columns and banding, laid out anew after rows or columns change, and saved
  tables that can be inserted again.
- "Check for Outlook": lists what a recipient would lose, by weight, with "Show", "Fix" and "Fix all", each fix one
  undo step; quoted and signature text is never changed. It opens from the panel and from the check before sending.

## 0.2: Tables and HTML source

- Table window: selection over merged cells and over cells chosen apart, insert and delete rows and columns, merge
  and split, borders, shading, alignment, sizes, table styles, new tables, undo and redo. Only what is acted on is
  changed; hidden rows and cells are kept and shown marked. Applying is one undo step; tables in quoted text and
  signatures are refused.
- HTML source window: edit the message's HTML with line numbers, find and replace and go to line. Only what you
  edit is cleaned, with what is removed listed first; the rest of the message, quotes included, stays as it was. A
  change in a quote, header or signature writes anew only the smallest part that you changed. The window does not
  close over edits that are not applied.

## 0.1: Text, paste and picture border

- Font, size in points, size steps, text colour, highlight, bold, italic, underline, strikethrough, subscript,
  superscript, clear formatting, clear all formatting, letter case (Greek capitals without accent marks).
- Alignment, line spacing, space before and after, indents, horizontal line, and font, size and spacing for the
  whole message.
- Each command is one undo step and leaves quotes, forwarded messages and signatures alone.
- Format painter: a click paints the next selection, a double click every selection until Escape, also into another
  compose window.
- Paste and drop from Word, Excel, PowerPoint, web pages and mail: keep source formatting, merge formatting or
  text only, chosen in the options or for one paste, and the last paste again in another mode. Foreign HTML is
  cleaned; the add-on sees only what is pasted.
- Picture border, shadow, rounded corners and size on the chosen picture.
- Before sending: a message with pictures that are only on this computer, did not load, or lack the width or height
  that classic Outlook needs is stopped and they are listed. A picture with no size at all is listed with them, but
  does not stop the message. The message is never changed without a click; the stop can be switched off.
- Panel under the "Format" button and as a window of its own, context menu entries and keyboard shortcuts.
