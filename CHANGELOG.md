# Changelog

## Unreleased (0.1.0)

- Project layout, manifest, English and Greek message files, icon.
- CSS text handling that keeps unknown and `mso-*` properties.
- Sanitiser for foreign HTML, based on DOMPurify.
- Output rules for HTML that other mail programs show correctly, and a checker for stored messages.
- Reproducible build of two packages.
- Command layer: replaces a table, list or run of paragraphs in one undo step, and leaves quotes and
  signatures alone.
- A selection over a quote or signature changes the own text on every side of it. A change that the
  editor does not take is undone and cannot come back by redo.
- A change of a word, a link or a picture in text without a paragraph leaves the spaces beside it as they are.
- First commands: strikethrough, font size in points, space before and after paragraphs.
- Character commands: font, size steps, text colour, highlight, bold, italic, underline, subscript,
  superscript, clear formatting, letter case (Greek capitals without accent marks).
- Paragraph commands: alignment, line spacing, indents, horizontal line.
- Font, size and line spacing for the whole message, quotes and signature left as they are.
- Bold, italic, underline, strikethrough, subscript and superscript on text that has the format in part
  change all of it in one undo step.
- Character commands work on several selected ranges, letter case on the word at the caret.
- After a deletion the caret goes to the text that follows.
- End-to-end suites that run in Thunderbird.
- The panel has its tabs and groups in the order of an office ribbon: "Format text" with a "Clipboard" group, "Styles",
  "Lists", "Insert", "Picture". The context menu has the same order.
- One set of colours for the panel and every window, light and dark; under a theme with colours of its own the colours
  of the system are used.
- Escape closes every window. Every control and scroll area has a name for a screen reader. `docs/keys.md` lists every key.
- Guides in English and Greek, and a README with every permission and where it is used.
- The permission `clipboardRead` is no longer asked for: the add-on sees only what is pasted.
- A line that holds a hidden style element of another mail can be changed and undone; where undo could not work, the
  change is refused with the reason.
- HTML source window: an item, a row or a paragraph that is taken out within a list, a table or a cell goes.
- Engine for pasting from Word, Excel and PowerPoint: mail-safe HTML in the modes keep, merge and text.
- Table engine: grid model with spans, structure operations, borders, shading, widths, presets.
- List engine: bulleted and numbered lists with styles, levels and start numbers in one mail-safe form.
- Lists pasted from Word become real lists; a list that no real list can show stays typed text.
- Table styles: eleven built-in looks with header, total, edge columns and banding, laid out anew after rows or columns
  change. A style owns what is written on the cells; formats on the text inside stay, except text colours where the style
  sets one.
- Clearing a table style leaves thin lines and the header row. A table keeps its style through copy and paste.
- Saved tables: a table kept as checked plain data and inserted again, with the pictures whose data is in it, up to 300 kB.
- Check for Outlook: lists what a recipient would lose, with the place in the message.
- Table engine: borders and fills of other programs are rewritten in pt and hex colours; header row off judges bold and
  centring separately; a new column leaves narrow spacer columns as they are.
- Clearing formatting at the caret takes the inline formats away also in a paragraph that carries a format of its own.
- Removing the highlight also removes a `<mark>` element.
- Panel under the "Format" button and as a window of its own: font, size, styles, colours, highlight, case, alignment,
  indents, line and paragraph spacing, horizontal line, and the format of the whole message.
- Context menu entries in the message and keyboard shortcuts.
- Paste and drop from Word, Excel, web pages and mail in the compose window: keep source formatting, merge formatting
  or text only; one undo step; pictures of local files are embedded where the clip offers them.
- "Paste" group in the panel and the context menu: the mode of the next paste, the last paste again in another mode.
  Options: the mode for Word, Excel and other sources.
- Ctrl+B, Ctrl+I, Ctrl+U and the mail program's own buttons and Format menu entries for these run the add-on's
  command when text is selected; inside a quote or a signature they stay the mail program's own.
- Greek texts show numbers with a comma and points as "στ.".
- Works in compose windows that were open before the add-on was installed, updated or switched on.
- Line spacing can be taken away again ("Default"). An alignment that is there already writes nothing.
- Options: language of the add-on (English, Greek or that of the mail program) and what the button opens.
- Outdent keeps text behind a sub-list in its place; text and line breaks between list items join the item before.
- Text inside style, script and form elements is never counted as message text.
- Styles engine: Normal, headings, quote, code, character and custom styles, "apply again to all", repairs after Enter
  and delete.
- Paragraph borders and shading as one-cell tables; a pasted bordered paragraph becomes such a box.
- Decoder for winmail.dat (TNEF): body as HTML and text, attachments with a mark on files that can run code, embedded
  messages, meeting (.ics) and contact (.vcf) data; limits against hostile input. Not yet used by the add-on.
- Reply header engine: Outlook's From / Sent / To / Cc / Subject block in six languages, and the replacement of
  Thunderbird's reply line or forward table on a copy of the message.
- Mentions engine: finding the "@" being typed, ordering contacts, the mail link and its short form, and which
  recipients a deleted mention had added.
- Quick Parts engine: blocks with pictures, short names and keys; stored and imported data is checked and limited;
  export and import as JSON, an import replaces a block only when asked to.
- Fields in blocks and templates: date, time, recipient and sender names, subject.
- Legal numbering engine: 1.1.1 schemes with renumber, promote, demote, and taking over typed numbers.
- Picture arithmetic and the mail-safe form of a picture.
- Styles and borders in the compose window: a "Styles" page in the panel, context menu entries, Ctrl+Shift+N and
  Alt+Shift+1, 2, 3; new styles from the selection; a Normal paragraph after a heading, a list and a deleted message.
- Lists in the compose window: bullets and numbering with their kinds (also dash and Greek letters), level in
  and out, start number, restart and continue, multi-level schemes, and legal numbering with renumber: a
  "Lists" page in the panel and context menu entries inside a list.
- Keys in lists: Tab and Shift+Tab change the level, Enter does not copy an item's number, Backspace at the
  start of an item makes it a further paragraph of the item above.
- Enter at the end of an item that has a sub-list opens an item of the same level, not one in the sub-list.
- The list commands also work in windows that were open when the add-on was updated.
- The mail program's own indent and outdent commands change the level of a list item without damage to the list.
- Bullets and numbering on paragraphs with legal numbers take the typed numbers away first.
- A style on a paragraph with a legal number leaves the indent of the number as it is.
- The tabs of the panel stay on one line each, also in Greek.
- Enter on an empty item in the middle of a list keeps the numbers of the items behind it.
- Normal is the plain paragraph in the mail program's own font until the writer changes it. Then it is a style like the
  others, and a new message starts with it.
- Typing over "select all", and Enter with the end of a heading selected, leave a Normal paragraph.
- A paste is in the message at once. A picture file that comes with it follows within a second; sending waits for it.
- Pasted content holds only elements that the editor can undo and mail programs show.
- A clip with an address on the computer, in any form, is cleaned in every paste mode.
- Text copied and pasted inside one message keeps its formatting.
- The panel shows the mode chosen for the next paste; a second click takes it back.
- Bold, italic, underline, strikethrough, subscript and superscript inside quotes and signatures are left to the mail program.
- The mark on the button appears only when something failed or is missing.

- Format painter: "Copy formatting" and "Paste formatting" (Alt+Shift+G, Alt+Shift+B, context menu) and a button in
  the panel: a click paints the next selection, a double click every selection until Escape. Character and
  paragraph formatting, one undo step, also into another compose window.
- Clear all formatting: character and paragraph formatting of the selection in one undo step.
- Pictures: border (width, style, colour, saved borders), shadow, rounded corners and size (px, cm, mm, in, pt, %), on the
  picture that was right-clicked or selected. "Picture" tab in the panel and entries in the context menu.
- Before sending: a message with pictures that are only on this computer, did not load or have no size is stopped
  and they are listed; the sizes can be written there. The message is never changed without a click. Option to
  switch the stop off.
- `srcset`, `action`, `formaction` and the `background` attribute are always removed from foreign HTML.
- The mode chosen for the next paste is used up by the next paste of any kind.
- Pictures copied from a received message keep their address, as with the mail program's own paste.
- A reply to a message with `winmail.dat` quotes the restored text, and a forward carries the restored files.
- A message with `winmail.dat` shows its content: body, pictures, files to save and open, meeting and
  contact cards, with a switch back to the original.
- Replies and forwards open with Outlook's header block (From, Sent, To, Cc, Subject) where Thunderbird
  writes its "wrote:" line or header table: in the language of the original or a chosen one, with three
  date forms, switched off per kind on the options page. Ctrl+Z brings back Thunderbird's text.
- Mentions: `@` and letters list address book matches at the caret; the chosen name is written as a mail link and the
  person is added to To or Cc, and taken off again with the mention. Backspace cuts a name to the first name. The
  options page switches them off. New permission: `addressBooks`.
- Picture window: crop, turn and mirror, size and compression, alignment and wrap, border, shadow and rounded corners,
  alternative text, caption and link.
- Table window: selection over merged cells, insert and delete rows and columns, merge and split, borders,
  shading, alignment, sizes, table styles, saved tables, new tables, undo and redo. Only what is acted on is
  changed; hidden rows and cells are kept and shown marked.
- A table style keeps the alignment of the cells of the header row. A saved table needs widths and a generic
  family at the end of every font stack; font names with spaces are quoted when a table is saved.
- The table window opens from the menu of the message and from the panel; one window for each compose window.
  Applying is one undo step; tables in quoted text and signatures are refused.
- Quick Parts window: saved blocks with categories, search and preview, inserting with fields, export and import.
- The window "Check for Outlook", opened from the panel and from the check before sending: the findings by weight, "Show",
  "Fix" and "Fix all", each fix one undo step; quoted and signature text is never changed.
- Export and import of options, styles, saved tables, picture borders and Quick Parts on the options
  page, with a preview and the entries that are left out named with the reason.
- HTML source window: edit the message's HTML with line numbers, find and replace and go to line. Only what you edit is cleaned, with what is removed listed first; the rest of the message, quotes included, stays as it was. The window does not close over edits that are not applied.
- HTML source window: a change in a quote, header or signature writes anew only the smallest part that you changed; that
  part gets the form of the mail program, and the question before Apply says so. Large tables and long quotes are applied
  without the mail program's warning about a script; what is too large for that is refused before it starts, with its size.
- HTML source window: an inline tag left open ends with its block and is listed. The window names the message it is about.
- Text typed or inserted as your own cannot pose as a quote, reply line, forwarded message or signature: the mark is taken
  away, the text stays.
