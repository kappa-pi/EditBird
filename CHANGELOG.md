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
- Ctrl+B, Ctrl+I, Ctrl+U and the mail program's own buttons and Format menu entries for these run the add-on's
  command when text is selected.
- Greek texts show numbers with a comma and points as "στ.".
- Works in compose windows that were open before the add-on was installed, updated or switched on.
- Line spacing can be taken away again ("Default"). An alignment that is there already writes nothing.
- Options: language of the add-on (English, Greek or that of the mail program) and what the button opens.
