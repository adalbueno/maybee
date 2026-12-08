# Maybee changelog

What changed in each version of Maybee, for the people who use it. Newest first. Work that is not in a version yet sits
under **Unreleased**; when a version is tagged, that section becomes the version's notes (and its GitHub release).

## Unreleased

- **Just Premium.** The app, the website and the first card now call it Premium; you still subscribe on Skool.
- **A calmer Inbox.** Each line is the card and its stage, then the latest thing only when there is room, and when.
- **Search filters what you are looking at.** On the Overview it shows everything that matches as cards,
  logs, archive and pictures too; in Files, the folders and files.
- **The Brain keeps going.** Scroll the Overview and everything it remembers follows, month by month.
- **Colour tells what it is.** In the Brain a card wears its stage's colour, as on the board; knowledge, decisions,
  people, finished work and pictures have their own.
- **Pictures in the Brain.** A note with an image shows it on its card, in the Overview and in Files. Videos show a
  frame of themselves again.
- **Change folder, or take a break, from the menu.** The workspace menu now has "Open another folder" and the bee game.
- **A Brain you can take in at a glance.** The Brain opens on an Overview: the project, where it stands and what it
  learned most recently. The folders are one click away, under Files.
- **File links that read like names.** In the chats, a file shows its folder and title, and the Brain's chat opens wider.
- **The Inbox is an inbox.** One list, one line per card: what your agent changed and the files it made. What you
  changed yourself, or asked for in that card's chat, stays out. The item you open keeps its place.
- **"Needs you" is on the card.** When your agent waits for you, the card says so on the board, in the note and in the
  Inbox. The separate Needs you box is gone.
- **Counting visits, privately.** my.heymaybee.com counts how many times the app is opened and where visitors come
  from (Vercel Web Analytics, no cookies). Your workspace and note names are never sent.
- **Selection you can see in code and quotes.** Selecting text inside a code block or a quote in a note now shows
  the highlight, like everywhere else in the note.
- **Your agent's door, in modals.** When your agent connects, Maybee checks your Premium membership and says so. If it
  needs you to log in to Skool, one button opens it, and only when you press it. Without Premium, you see what your agent
  would do for you and how to get it.
- **Nothing reaches your agent before your membership is confirmed.** Your requests wait, and are answered for you when
  the check says no.
- **Welcome back, by name.** When Chrome keeps your folder's permission, Maybee greets you and opens your folder by
  itself in a couple of seconds. You can still choose another folder while it opens.
- **Simpler screens.** The folder screens and the connect panel use plain words, in the same look as the first-run chat.
  Claude connects by itself when you open it in your folder: no message to paste.
- **The Maybee skill** for Claude and Codex: download it at [heymaybee.com/skill](https://heymaybee.com/skill).
- **The board is free; the agent, the Inbox and the Brain are Premium.** Without Premium, the Inbox and the Brain show
  what Premium brings; a member keeps them for 7 days after the last confirmed check, even with no agent connected. The
  connect panel says so up front, and [heymaybee.com](https://heymaybee.com) now opens Maybee for free, explains why it
  isn't a to-do list, and shows what Premium adds.

- **Faster to set up and to open.** Files are written several at a time, and the first workspace's pictures download
  together.
- **Opens at once.** Maybee keeps a copy of your workspace in the browser and shows it right away, while it checks your
  folder in the background ("Syncing with your folder…"). What your agent changed while Maybee was closed shows up by
  itself, and wins over an edit made in those first seconds.
- **Opens from a few files, in any browser.** Maybee keeps a copy of your workspace in the folder itself, in
  `.maybee/data/cache/` (the board, the Brain and the Inbox apart), so a browser that has never opened it reads three
  files instead of every card. Your Markdown files stay the truth: only what changed since is read again. The folder can
  be deleted any time; Maybee makes it again.
- **A little game while a first opening takes long.** When Maybee needs more than a few seconds to read a folder for the
  first time, your bee flies over the board: catch the ideas and take them to Done, dodge the distractions. The board
  opens by itself if you never played; if you are playing, it says it is ready and opens when you choose.
- **The game, better and any time.** It fits smaller screens, says plainly what the wait is ("grab a coffee"), and has
  streaks, a honey jar for focus mode, levels and your best score. Three clicks on the bee at the top of the board open
  it for a break; Esc takes you back.
- **On a phone, the game.** Maybee opens on a computer, in Chrome or Edge; on a phone the page is the game, with the link
  to copy for later. Safari and Firefox on a computer offer it too.
- **Your agent's answers show at once,** where Chrome tells the page that a file changed; elsewhere Maybee checks less
  often while no agent is connected, and not at all while its tab is hidden.

## 1.0.0 (29 Nov 2026)

**Maybee moves to the browser:** [my.heymaybee.com](https://my.heymaybee.com). There is nothing to install.

- **Pick a folder, and you're in.** Maybee works in a folder on your computer, in Chrome or Edge. Your files stay with
  you: nothing is uploaded. An empty folder gets a first workspace with a short tour.
- **Your agent works in the same folder.** Open Claude or Codex in it, and Maybee's requests reach it there. The first
  time, a short chat sets up your project.
- **Everything the app did, in the browser:** the board, the cards and their chats, the Brain, the Inbox, more than one
  workspace, importing a playbook, opening a file in your file manager, and routines that run by themselves while your
  agent is connected.
- **For How I Premium and VIP members:** working with your agent in Maybee checks your membership on Skool, in your own
  Chrome.
- **The local app (0.x) stays as it is,** and your folder works in the browser as it is.
