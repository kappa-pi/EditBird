# Privacy

EditBird collects no data.

- Nothing leaves your machine. The add-on sends nothing to its authors or to anyone else: no
  statistics, no error reports, no remote code, no remote resources of its own.
- Clipboard content is held in memory only, for the paste that is being done. It is never stored,
  logged or sent. The add-on has no permission to read the clipboard by itself: it sees what you
  paste, when you paste it.
- For "Last paste again", what you pasted last stays in the memory of that compose window until the
  message is changed next (by typing, a command or an undo), another paste takes its place, or the
  window is closed.

## What is stored

All of it is in the add-on's local storage inside your mail profile:

- your options, and small things that the windows remember: their size and place, the recent colours,
  the text size of the source window, the unit in the picture window;
- your own text styles, table styles, saved tables and picture borders;
- your Quick Parts, with their text and pictures, and when each was last used;
- what you last typed into the fields of a Quick Part, up to 200 fields, to offer it again;
- a copy of a Quick Parts library that could not be read in full, so that nothing of it is lost.

A saved table and a Quick Part hold what you selected in a message when you saved them. "Export"
writes a file with your settings or your Quick Parts to your computer when you press it. The formatting that
the format painter copied is held in memory only.

## What is read

- **The message you are writing**: its text, recipients, subject and attachments, for the commands,
  the fields of Quick Parts and the check before sending.
- **The message you display**: its list of attachments is looked at for a winmail.dat. A winmail.dat
  is read and shown on your machine, and the last three stay in memory. Its files are saved only when you
  press "Save", "Save all" or "Open"; a file that is opened is saved first. The stored message is not
  changed. Pictures on the web that a winmail.dat names are not loaded. The option "Show what a
  winmail.dat holds" switches this off.
- **The message you answer or forward**: its sender, date, recipients and subject for the header block, and a
  winmail.dat in it for the quote and the files of a forward.
- **The address books**: while you type an @mention, the matching names and addresses are listed, and the
  one you take is written into the message and, if you chose so, into the recipients. A copy of names
  and addresses is held in memory until the mail program closes or the add-on's background page
  rests; nothing of it is stored. A Quick Part with a field for a recipient's name reads the card
  of that recipient.

## What others can see

- What you write is sent by Thunderbird or Betterbird as usual. The add-on adds no tracking to it.
- A picture that lies on the web stays a link when you paste it or keep it in a Quick Part. The add-on does
  not load it. The mail program may load it while you write, and the program of the recipient may load it
  when the message is read; the web site then sees that request. The Quick Parts window and the import of
  settings name such addresses.
- The package from GitHub Releases is updated by the mail program itself, which asks an address at
  GitHub for new versions. A package installed from another source is updated by that source, not by this
  address.
