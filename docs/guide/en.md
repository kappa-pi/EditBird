# EditBird: guide

For Thunderbird and Betterbird 153 or newer. Words in bold are the words on the screen. A way through
the panel is written as tab > group > button. The guide in Greek is [el.md](el.md).

## Getting started <!-- start -->

- Open a new message, a reply or a forward in HTML format. The add-on does not change plain-text messages.
- Press **Format** on the formatting toolbar, or Alt+Shift+A. The panel opens under the button and stays
  open while you work in it.
- The panel has the tabs **Format text**, **Styles**, **Lists**, **Insert** and **Picture**.
- **Pin**, or Alt+Shift+W, opens the panel in a window of its own beside the message.
- A right click in the message has many of the commands under **EditBird**.
- Ctrl+Z takes back one action of the add-on in one step. As a rule this also holds for several places selected
  with Ctrl; where quoted text lies between them, each side is a step of its own.
- Font, size, a step larger or smaller, subscript and superscript, letter case, colour, highlight, alignment,
  indents, line spacing and space before and after are under **Format text**. **Whole message** on the **Styles**
  tab sets font, size and spacing for all your own text at once. A horizontal line is on the **Insert** tab.
- Keys: Alt+Shift+L, Alt+Shift+M, Alt+Shift+R and Alt+Shift+J align left, centre, right and justify;
  Alt+Shift+Y highlights in yellow, Alt+Shift+N removes the highlight, Alt+Shift+S strikes through,
  Alt+Shift+X clears the formatting. Ctrl+B, Ctrl+I and Ctrl+U stay as they are.
- Quoted text, a forwarded message and your signature are not changed by a command.

## Paste from Word and Excel <!-- paste -->

- Copy in Word, Excel, PowerPoint, a web page or a mail, and paste into the message with Ctrl+V as usual.
- Text from Word and Excel keeps its own look. Everything else takes the font of your message. Text copied from a
  mail that Word or classic Outlook wrote is as a rule treated as text from Word.
- Change this on the options page under **Paste from Word**, **Paste from Excel** and
  **Paste from web pages and other mail**: **keep source formatting**, **merge formatting** or **text only**.
- For one paste only, press first **Format text** > **Clipboard** > **Keep source**, **Merge** or
  **Text only** in the row **Next paste**, then paste.
- Already pasted and not what you wanted? Use the row **Last paste again**, before you type anything else.
- Word lists arrive as real lists. Numbering such as 1.1. stays as typed text.
- Hidden rows and columns of Excel are left out.
- A picture or drawing that the clipboard does not give is replaced by a box, and a notice says so.
- A very large Excel range makes a large message; see Check for Outlook below.
- A very large paste is not cleaned: above about 8,000 table cells from Excel or a web page (about 3,000
  cells in a Word table), or about 50 to 200 pages of Word text (the more formatting, the fewer), the mail
  program pastes it as it is, and a notice says so. Paste it in smaller parts to have it cleaned.

## Pictures <!-- pictures -->

- Insert a picture with the mail program's Insert menu, or paste it.
- Select the picture and open the **Picture** tab: **Border**, **No border**, **Shadow**, **Corners (px)**,
  **Width**, **Height**, **Keep the ratio** and **Original size**.
- Under **Border**, keep a border you like with **Name** and **Save border**, and use it again from
  **Saved borders**.
- Classic Outlook does not show **Shadow** and rounded corners that are written as a style, nor a **Border** round
  a picture. A border shows there when it is drawn into the picture: together with a shadow or corners
  in the picture window, or alone, see Check for Outlook below.
- **Picture** > **Edit picture…** opens the picture window: crop, **Rotate left 90°**, **Flip horizontal**,
  **Scale (% of original)**, **Resolution**, **Format** and **JPEG quality (1 to 100)**.
- There you also set **Alignment**, **Wrap text around the picture**, **Alt text**, **Caption** and **Link**.
- To have shadow and corners in every mail program, choose **Drawn into the picture** under **Shadow and corners**.
- Press **Apply** or **OK**; **Reset picture** goes back. Escape closes without applying.
- A picture that did not load gets no size from any fix or command: put it in again.
- In the crop frame the arrows move it, Shift and the arrows resize it, Space takes the next handle.

## Tables <!-- tables -->

- **Insert** > **Table** > **New table…**: pick the size on the grid, or type **Rows** and **Columns**, choose
  **Width** and **Start from**, then press **Insert**.
- Put the cursor in a table and press **Insert** > **Table** > **Table properties…**.
- The window has the tabs **Layout**, **Cells**, **Borders**, **Size** and **Styles**.
- **Layout**: **Insert above**, **Insert below**, **Insert left**, **Insert right**, **Delete rows**,
  **Delete columns**, **Merge cells**, **Split cell**, **Unmerge**, **Distribute rows**,
  **Distribute columns**, **Sort…**, **Header row**, **Header cell** and **Delete table**.
- **Cells** sets **Shading**, **Alignment**, **Vertical alignment** and **Cell margins**. **Borders** sets the
  **Borders of the selection**. **Size** sets **Column width**, **Table width** and **Row height**.
- **Styles** has ready looks under **Table style**, and **Saved tables** keeps your own to insert again.
- You can select single cells in the message, also apart from each other, with Ctrl and a click, before you open
  the window. Shading, borders, alignment, cell margins and header cells then apply to those cells only. A border
  on such a cell is also the border of its neighbour on that side.
- **Merge cells** and the other table actions take the whole block around single cells, and the window says so.
  After such an action the whole block is selected, no longer the single cells.
- **Apply** shows the result in the message, **OK** also closes. In the window Ctrl+Z and Ctrl+Y undo and redo.
- The text of the cells is typed in the message, not in this window.

## Styles <!-- styles -->

- Open the **Styles** tab and click **Normal**, **No Spacing**, **Title**, **Subtitle**, **Heading 1**,
  **Heading 2**, **Heading 3**, **Quote**, **Intense Quote**, **Code**, **Emphasis** or **Strong**.
- Keys: Ctrl+Shift+N for **Normal**, Alt+Shift+1, Alt+Shift+2 and Alt+Shift+3 for the headings.
- Enter at the end of a heading goes back to **Normal**.
- **Style options** (also a right click on a style, or Shift+F10) has **Change to match selection**,
  **Apply again to all**, **Rename** and **Delete**.
- Format a piece of text, type a name in the name field and press **New style from selection**.
- **Back to Normal** removes the style.
- **Borders and shading** puts a box around paragraphs: choose the sides, **Line**, **Width**, **Colour**,
  **Shading** and **Padding (pt)**, then **Apply box**. **Remove box** takes it away.

## Lists <!-- lists -->

- **Lists** > **Bullets** or **Numbering**, then choose the look under **Kind**.
- Tab goes a level in and Shift+Tab a level out, as do **Increase list level** and **Decrease list level**.
- Enter on an empty sub-item goes one level out; Backspace at the start of an item works as in Word.
- **Start at**, **Restart at 1** and **Continue numbering** control the numbers.
- **Multi-level scheme** sets the look of all levels together.
- For contract numbering such as 1.1.1. use **Legal numbering**: choose under **Scheme**, then press
  **Number paragraphs**. These numbers are typed text.
- After you add or delete numbered paragraphs, press **Renumber**. **Remove numbers** takes them away.

## Format painter <!-- painter -->

- Put the cursor in the text whose look you want.
- Click the brush button under **Format text** > **Clipboard**, then select the text that should get the look.
- Double-click the brush to paint several places. Escape, or the button again, ends it.
- Keys: Alt+Shift+G is **Copy formatting**, Alt+Shift+B is **Paste formatting**.
- A click with only the cursor gives the look to the word and its paragraph.
- It works from one compose window to another.
- A heading whose font, size and colour are written nowhere in the message gives only its bold: the rest comes
  from the program that shows it. A heading made with a style of the add-on gives all of it.

## Quick Parts <!-- quickparts -->

- Select text you use often, then **Insert** > **Quick Parts** > **Save selection to Quick Parts**.
  Give a name, a **Short name** without spaces and a **Category**.
- To insert: type the short name and press F3, or open **Insert** > **Quick Parts** > **Quick Parts…**.
- In the window use **Search**, then **Insert** or **Insert and close**.
- **Properties…** (F2), **Replace with selection**, **Duplicate** and **Delete** manage a part;
  **Undo delete** brings it back.
- A part can hold fields such as the date, the recipient's first name or the subject. Other fields are
  asked for when you insert.
- A part never keeps the address of a background picture; the window says when it left one out.
- **Export to file…** and **Import from file…** move the library to another computer.
- The library holds up to 500 parts and 25 MB.

## Mentions <!-- mentions -->

- Type @ and at least one letter. A list of names from your address books opens at the cursor.
- Move with the arrows, take a name with Enter, Tab or a click. Escape closes the list.
- The person is added to the **To** line, unless you choose otherwise on the options page under
  **Add a mentioned person to**: **To**, **Cc** or **Do not add**.
- Backspace behind a mention first cuts it to the first name, then removes it.
- Removing the last mention of a person also removes the recipient that the mention added.
- Latin letters find Greek names and the other way round: x or h for χ, b for β, h for η, ou for ου, th for
  θ. So nikh and niki both find Νίκη, and t also finds Θανάσης.
- Digits for letters, such as 8 for θ, and oy for ου are not understood.
- If an address book could not be read, type the name again a second later.
- **List names from the address books after @** switches mentions off.

## Reply header <!-- replyheader -->

- A reply or forward in HTML starts with a header block as in Outlook: From, Sent, To, Cc and Subject,
  under a line. It takes the place of the line "On ... wrote:".
- On the options page, under **Reply header**: **Outlook header in replies** and
  **Outlook header in forwards**.
- **Language of the header** is **as the original message** or a language you choose.
- **Date of the header** is **long, as Outlook writes it**, **year-month-day and time** or
  **long, in the format of this computer**.
- The first Ctrl+Z brings back the line of the mail program.
- Drafts you open again, forwards as attachment and plain-text messages are left alone.

## winmail.dat <!-- winmail -->

- Some Outlook users send a message that arrives as one file, winmail.dat. The add-on shows what is in it
  under **Restored from winmail.dat**.
- **Files** lists the attachments, with **Save**, **Open** and **Save all**.
- A file that could run a program is saved only after a question and is not opened.
- On the options page: **Show what a winmail.dat holds**, and **In the message**: **show it at once** or
  **show a line with a button**.
- A reply quotes the restored text. A forward gets the files as attachments; the winmail.dat is taken off
  only when everything in it could be taken, otherwise it stays on the forward.
- The stored message is not changed.

## HTML source window <!-- source -->

- **Format text** > **Edit HTML source**, or Alt+Shift+U. The window **HTML source** opens at the place
  of your cursor.
- **Show** chooses **Own text only** (the part with the cursor) or **Whole message**.
- **Find** (Ctrl+F), **Replace…** (Ctrl+H), F3 for the next place, **Go to line** (Ctrl+G).
- Tab indents. To leave the text field press Escape, then Tab.
- **Check** lists problems, **Apply** writes the change into the message, **OK** also closes.
- You can take out an item, a row or a paragraph within a list, a table or a cell; one Ctrl+Z in the message
  brings it back.
- **Read again** reads the message anew.
- The window asks before it removes something or changes quoted text or the signature.
- A message is not sent while the window holds changes that are not applied.

## Check for Outlook before sending <!-- check -->

- Press **Format text** > **Check for Outlook**.
- The findings are grouped: **Will not arrive**, **May be cut by Gmail**,
  **Will look different in classic Outlook** and **For information**.
- **Show** takes you to the place. **Fix** repairs one finding,
  **Fix all that need no measuring** repairs many at once. **Check again** and **Close** end the round.
- **Fix** on a picture border draws the border into the picture. A GIF, and a picture that is only linked from the
  web, stay as they are.
- Gmail cuts a message above 102 kB; the window shows the size.
- Quoted and forwarded text is only counted, and the signature gets no **Fix**. One thing is named for a quote:
  a style sheet in it, which classic Outlook leaves out, so the quote loses its fonts and colours there.
  Its **Fix** writes them into the quoted text, and bullets that Outlook would show as numbers are bullets again. It
  asks once for all quotes, and the words stay the same.
- A table row without text is lower in classic Outlook than here. **Fix** gives it the height of its empty lines,
  with the space of their paragraphs.
- When you send, a message with pictures that would not arrive is held: **The message was not sent**, with
  **Go to the picture**, **Remove it**, **Add the sizes**, **Send anyway** and **Cancel**.
- The same window names pictures without a size. **Add the sizes** gives them one; when some are left, it
  says how many got a size and how many were left. A picture with no size at all does not stop the sending.
- A picture whose width is in percent is no finding before sending; **Check for Outlook** lists its missing
  height.
- A picture sized by its style only is listed by **Check for Outlook**, because classic Outlook needs width and
  height on the picture itself.
- Switch this off with **Hold back a message with pictures that will not arrive** on the options page.

## Export and import of settings <!-- settings -->

- Open the options page of the add-on and go to **Export and import settings** at the end.
- Under **What to export:** tick **Options**, **Text styles**, **Table styles**, **Saved tables**,
  **Picture borders** and **Quick Parts**, then press **Export**.
- On the other computer press **Choose a file…**. Look at the preview.
- For each part choose **Add to what I have**, **Replace what I have** or **Do not import**.
- Where a name is the same but the content differs, choose **Keep mine**,
  **Take the one from the file** or **Keep both**.
- Window positions and recent colours are not exported.
- Other choices on the page: **Language of the add-on** and **The Format button opens**.
- Shortcuts are changed in the Add-ons Manager of the mail program: gear menu, Manage Extension Shortcuts.

## What is different from Outlook <!-- different -->

- There is no ribbon fixed to the window. The panel is a popup under the **Format** button, or a window of
  its own that you place beside the message.
- A click outside the popup closes it. Use the pinned window when you format a lot.
- Table, picture, check, source and Quick Parts have their own windows.
- There is no button that appears next to a paste: choose with **Next paste** or **Last paste again**.
- A style is not live: after you change a style, press **Apply again to all**. Ctrl+Z does not take back
  the change to the stored style itself.
- A box around paragraphs is a table of one cell.
- Contract numbering is typed text; Enter does not number the new paragraph.
- Links, symbols and the page colour are done by the mail program's own menus.
- In a dark theme the message is written on a dark page. Text without a colour of its own is shown there in black
  on a pale highlight, box or cell, as the reader sees it. A colour you choose is shown as it is; a dark one gets
  a pale edge round its letters on the dark page. The edge is not sent. The mail program's button for the dark
  message mode, in the compose window, shows the message on white.

## Known limits <!-- limits -->

- No docked ribbon.
- Tables: no AutoFit, no dragging of borders with the mouse, no text direction, no repeated header row,
  no switch for banded columns or a last column (there is a ready look **Banded columns**).
- No paste as picture.
- A picture copied from a received message does not arrive. It keeps an address in your own mail folder, and
  that address shows the path of the folder. **Check for Outlook** names it, and when you send, the message is
  held and the picture is named: press **Remove it** and insert the picture again as a file.
- If the mail program says that a script of the add-on makes it unresponsive and you choose Stop script, the
  add-on no longer works in that compose window. The message can still be sent from it: after 10 seconds it
  goes without the check before sending. To have the add-on again, save it as a draft, close the window and
  open the draft.
- In Thunderbird 161 a very large paste (about 14,000 paragraphs) can bring the question "Unresponsive add-on
  script"; choose "Continue" and the paste is finished.
- **Recent colours** holds text colours and colours typed in the table window, not highlight colours.
- A double click on a picture opens the mail program's own dialog; the picture window opens from the panel
  or the right-click menu.
- Only pictures held inside the message can be cropped.
- A picture without a size is sent as it is, unless a command rewrites its part, or **Add the sizes** or
  **Fix** in **Check for Outlook** writes the size.
- Text copied from another mail can bring hidden style elements with it. Formatting works on such lines and can
  be undone. In a few places, such as letter case across such an element, the change is refused with the
  reason: take the element out in the window "HTML source", then make the change again.
- **Whole message** on the **Styles** tab takes one Ctrl+Z for each stretch of your own text between quotes;
  the panel says how many.
- **Fix all that need no measuring** takes one Ctrl+Z for each stretch of your own text between quotes.
- The source window refuses a change that takes out and puts in more than 40,000 elements together. In a
  quote, a forwarded message or a signature it also refuses a change in more than 50 places, and there each
  place needs its own Ctrl+Z.
- A very long change in the source window takes time: 8 to 18 seconds were measured for 8,000 paragraphs.
  The window shows that it is working.
- After a change in a quote the source can have one more line break behind the quote. The message looks the
  same.
- The source window is not in the right-click menu.
- An update of the add-on waits until its windows are closed, the pinned window among them. If the add-on is loaded again or switched off
  while a window of it is open, the window closes and changes not applied are lost.
- A forwarded message keeps its winmail.dat when not everything in it could be taken.
- No command changes anything inside quoted text, a forwarded message or a signature. Three things can:
  the reply header, the restored winmail.dat text in a reply, and the source window after it has asked.
- With the dark mode of Windows and the setting mail.dark-reader.enabled, the mail program removes fills of quoted
  table cells when the reply opens, and they are missing in the sent mail. White text of a header row stays
  white when its dark fill is lost, so it cannot be read on a white page. With the setting off the fills stay.
- Shapes, SmartArt, charts and equations do not come across as such. There is no text behind or in front
  of pictures, no tab stops and no double or dotted underline. Comments, formulas, conditional formats,
  tracked changes and text boxes are not kept.
- A list cannot show 1.1.1. numbering; a list marked a) is shown as a.
- A pasted list below a coloured list item does not take its colour. The number or bullet of that item can then have
  the colour of the message, while its text keeps its own.
- A screen reader gets no notice of the list of names after @. It reads the list as one text and does not say
  which name is marked.
- When a mention adds a person to **To**, letters typed there that are not yet a recipient are lost. With **Cc**
  chosen under **Add a mentioned person to** they stay.
- winmail.dat: the files are not in the attachment bar, there are no invitation buttons, a repeating
  meeting gives only its first date, and a body that is only rich text shows as plain text.

## Not tested <!-- nottested -->

- Versions other than Betterbird 153 and Thunderbird 161, in which the add-on was tested. Thunderbird 153 itself
  was not tried.
- The last changes in Thunderbird 161: the full tests were last run there on the add-on as it was before them.
- macOS and Linux: the tests in the mail program ran on Windows.
- The light mode and the display scaling of Windows itself, other than dark mode at 125 %. The panel and the windows
  were tested on Betterbird 153 in the light theme and at scales of 100 to 300 % as settings of the mail program, not
  of Windows, and not all of that again after the last changes.
- How Gmail, Apple Mail, Outlook on the web and the new Outlook for Windows show the messages. In classic Outlook
  a set of test messages was looked at.
- A winmail.dat written by Outlook itself. The files used in the tests were made for them, so a real one may show
  faults that are not known yet.
- The words and dates of the reply header beside those of an Outlook in each language.
- Sending through a real mail server. The tests sent to a test server on the same computer.
- A real paste from the system clipboard out of Word and Excel since the last changes to pasting; it was done with an
  earlier state of the add-on. A real paste out of PowerPoint, a browser or a screenshot was not tried.
- An automatic update from GitHub itself. It was tried with a local server in its place.
- A screen reader, and a Greek keyboard layout.
- A real mouse. The tests used simulated mouse events, also for the format painter.

## Which add-ons this replaces <!-- replaces -->

Keep an old add-on until you have seen that EditBird does what you used it for, but switch it off in the Add-ons
Manager while you use EditBird. Two add-ons that do the same work can clash. With Excel2Mail switched on, for example,
a simulated Ctrl+V in the compose window gave no paste event, and that event is what EditBird acts on.

- Font Size px/pt: covered are size in pt, line spacing and both for the whole message. Not covered: a size
  or a line spacing typed in px.
- Textmarker: covered are highlight and removing it. Not covered: highlight colours among the recent colours,
  leaving out a space at the end of the selection, sounds, and keys for colours other than Alt+Shift+Y.
- copia_formato_texto: covered by the format painter.
- Image Border Editor: covered are width, line, colour, removing a border, rounded corners, shadow and
  saved borders.
- ExcelHTML Fixer and Excel2Mail: covered are pasting with the look of Excel, three paste modes and undo.
  Not covered: single switches for sizes, fills, borders, column width, row spacing and no wrapping.
- Table Border and Table Formatter: covered are borders, ready looks and removing a look.
- Easy Table Editor: covered are new tables, rows and columns, merge and split, fill, alignment, padding,
  header cell and saved tables; rows, columns or the whole table are selected in the table window. Not
  covered: column width and row height by dragging, and its saved models are not read. Bold and text
  colour of cells are set in the message with **Format text**.
- HTML Source Editor and ThunderHTMLedit: covered by the source window, also for quoted text. Not covered:
  colours for tags in the source, and a source tab inside the compose window.
- Quicktext and Clippings: covered are snippets, categories and fields. Not covered: scripts, a key for one
  part, and reading their files.
- LookOut (fix version): covered is reading winmail.dat inside the message. Not covered: what Known limits
  says about winmail.dat.
- @Contact Mention: covered by Mentions.
- changeQuote: covered is the Outlook header in replies and forwards. Not covered: header lines of your own
  and plain-text messages.
