<p align="center"><img src="docs/logo.png" alt="Maybee" height="96"></p>

<h3 align="center">From maybe to done.</h3>

<p align="center">
Your ideas, from a first thought to finished work.<br>
One board for every idea, a clear next step, and an AI agent that does the work with you.
</p>

<p align="center">
<a href="https://my.heymaybee.com"><b>Open Maybee</b></a> ·
<a href="https://heymaybee.com"><b>Website</b></a> ·
<a href="https://www.skool.com/how-i-9301/plans"><b>Get Premium</b></a>
</p>

<p align="center"><img src="docs/img/board-now.webp" alt="The Maybee board, with cards in Maybe, Next, Now and Done" width="900"></p>

> [!WARNING]
> **Maybee is in early access.** New versions come out often, things can change and you may run into bugs. Your ideas are safe either way: they are plain Markdown files in your folder. If something breaks, [open an issue](https://github.com/adalbueno/maybee/issues).

## What it is

Maybee turns ideas into things you actually finish. It opens in your browser and works on a folder on your computer. Every idea is a card on one board, every card in progress has one clear next step, and the AI assistant already on your computer (Claude Code or Codex) does that step with you, with one click.

It works for any idea you want to move from "maybe" to "done": a side project, a course, content, a product, a personal goal.

## How it works

**One board, four columns.** Catch the idea, choose it, work on it, finish it.

| | |
|---|---|
| **Maybe** | Type an idea in the bar and press Enter. Nothing here is a commitment yet. Rate ideas and the best rise to the top; the ones you drop go to **Not**, with the reason. |
| **Next** | Your short list: what you will work on once there's room. Drag cards to put them in order. |
| **Now** | Only a couple of things at a time, each with one clear next step. When it's done, Maybee helps you pick the one after. |
| **Done** | Everything you finished, so on a slow week you can see how far you came. The bee celebrates. |

### The agent does the next step

Click **Do the next step** on a card. With Premium, Maybee hands the card to the AI assistant running in your terminal, which does the work (a draft, research, an outline, a file), links the result on the card and sets the next step. Things you do every day or week can run on their own as **routines**.

<p align="center"><img src="docs/img/card-chat.webp" alt="A card open with its chat, where the agent reports what it did" width="900"></p>

### Inbox

The Inbox lists what the agent changed and made, one line per card, like mail. A card waiting for your OK says **Needs you**, on the board and in the Inbox. Answer and approve from the chat at the bottom. You can attach a PDF, a screenshot or a spreadsheet in any chat and the agent reads it.

<p align="center"><img src="docs/img/inbox.webp" alt="The Inbox, one line per card, two of them marked Needs you" width="900"></p>

### Brain

Next to the board, Maybee keeps what your project knows: your audience, your offer, your voice, the decisions you made and the people you work with. Its Overview shows what changed most recently as cards, in the colour of their stage or kind, with their pictures, month by month. Search it, browse the folders under Files, or ask it a question and it answers from your files, with links.

<p align="center"><img src="docs/img/brain.webp" alt="The Brain: the project and where it stands, then cards for what it learned most recently" width="900"></p>

## Private by design

- **Your browser, your folder.** There is no Maybee cloud and no Maybee account.
- **Plain files you own.** Every idea and note is a Markdown file in your folder, readable with or without Maybee.
- **Only your plan is checked.** For Premium, the one thing Maybee looks up online is whether your subscription includes it, on Skool. When the agent works on a card, your AI assistant reads it under its own terms.

## Get Maybee

**The board is free.** Open [my.heymaybee.com](https://my.heymaybee.com) in Chrome, Edge or another browser built on Chrome, on a computer, and choose a folder. Nothing to install.

**The agent, the Inbox and the Brain are Maybee Premium** ([subscribe on Skool](https://www.skool.com/how-i-9301/plans)). To connect your agent:

1. Have Node.js and an AI assistant that runs on your computer, such as [Claude Code](https://claude.com/claude-code) or Codex.
2. Open the assistant in the same folder you chose in Maybee.
3. Follow the connection steps in the app. The [Maybee skill](https://heymaybee.com/skill) can help.

## For developers

```
app/        the app: web interface, the hosted layer (remote/), agent scripts and the older local server
skill/      bootstrap/ is the small skill people install; maybee/ ships inside the package
release/    what goes into the package: manifest, start scripts, default workspace, migrations, what's new
playbooks/  importable playbooks, published as separate playbook-<name>.zip files
scripts/    build and test scripts
docs/       the website, heymaybee.com
```

**Run the tests**

```bash
for t in scripts/test-*.mjs; do node "$t"; done
```

**Publish**

Maybee at [my.heymaybee.com](https://my.heymaybee.com) and the website are deployed by Vercel from `main`: a push publishes. To record a version's notes (its section of `CHANGELOG.md`), push a `v1.x.y` tag.

**The older local package**

The `0.x` releases are a local app installed in a folder. `scripts/build-release.sh` builds it into `dist/`, and a `v0.x.y` tag matching `release/manifest.json` publishes it.

---

<p align="center">Made by <a href="https://github.com/adalbueno">Adal Bueno</a> · Maybee’s agent comes with <a href="https://www.skool.com/how-i-9301/plans">Maybee Premium</a></p>
