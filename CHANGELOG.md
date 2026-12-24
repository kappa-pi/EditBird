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
