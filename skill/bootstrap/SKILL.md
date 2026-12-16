---
name: maybee
description: "Connect this session to Maybee and keep it connected, then work in a Maybee project. Use when the user writes /maybee (alone, or with listen or status), asks to connect, open, start or set up Maybee, or works with the cards, ideas, tasks or routines of a Maybee project."
---

# Maybee

Maybee is a web app, **https://my.heymaybee.com**, open in the owner's browser (Chrome, Edge or another built on Chrome) on a folder of their computer. The page reads and writes that folder's files; you, the agent, work in the same files. The app reaches you through files in the folder: it writes requests there, and a small script you run, the **listener**, hands them to you. Nothing runs on this computer but that listener: there is no server to start and nothing to install.

## 1. Find the Maybee folder and get it ready

Setting up the folder is your job: any folder can be a Maybee folder. Pick it this way:
- going up from the folder this session is open in, the first one with `workspaces/` in it;
- if there is none, the folder named in `MAYBEE_HOME` or in `~/.config/maybee/home` (one line, its path);
- if there is none either, the folder this session is open in. When that is the home folder itself or a system folder, ask the owner which folder to use first.

Then, always before listening, run `node <this skill's folder>/scripts/setup-folder.mjs "<Maybee folder>"` (outside the sandbox if you have one; it needs the network when something is missing). It creates only what is missing and never changes a file that is there: `workspaces/default` (the same starting workspace the page installs) when the folder has no workspace, `.maybee/` with the open workspace, and the listener's scripts in `.maybee/agent/`. It prints `READY <folder>` and what it created.
- If it also prints `HAD FILES`, the folder already had other things in it: tell the owner, in a sentence, that the folder already had their files and Maybee was set up next to them (`workspaces/`, `.maybee/`), without changing any of them.
- If it prints `FAILED`, say what it printed and offer the other way: open https://my.heymaybee.com in Chrome, Edge or another browser built on Chrome and choose the folder; the page sets it up too.

## 2. Make sure a listener is running (the main job)

Look at the heartbeat of the open workspace: read `.maybee/active-workspace.json` for its name, then `workspaces/<name>/.maybee/listening`. It holds `{ "at": <ms>, "agent", "session" }` and the listener rewrites it every 2 seconds.
- **`at` is less than 20 seconds old and `session` is this session's id** (`CLAUDE_CODE_SESSION_ID`, or Codex's `CODEX_THREAD_ID`): you are already connected. Say so and stop.
- **Fresh, but another session:** do not start a second listener: two would take the same requests and do the work twice. Tell the owner another session is connected to this folder, and offer to take over only if they close it.
- **Missing or older than 20 seconds:** start it, from the Maybee folder (or with the full path of its `.maybee/agent/listen.js` from anywhere: the listener finds its folder from where it lives).
  - **Claude Code:** `node .maybee/agent/listen.js --watch 29` with the Monitor tool (timeout 1800000 ms). It prints one MAYBEE REQUEST line per request. It ends itself after 29 minutes with a MAYBEE LISTENER ENDED line: start the same command again right away, and again whenever Monitor says it expired.
  - **Without a Monitor tool:** `node .maybee/agent/listen.js 55` in the shell's own background mode; it exits when a request arrives, so start it again after each one.
  - **Codex:** `node .maybee/agent/listen.js --agent codex --resume`, outside the sandbox (ask once). Each request then resumes this session.
  - Never start it with nohup, `&` or a subshell: the app would show it as listening while the requests never reach you.
  - It needs Node.js. If `node` is missing, say so and point to https://nodejs.org.

## 3. Point to the app

Once the listener runs, tell the owner, with the link: "Open https://my.heymaybee.com and choose the folder `<full path of the Maybee folder>`." Chrome remembers it afterwards.

## 4. While it runs

- **The Premium check comes first and by itself.** On a new session, the listener checks the owner's Premium membership with their Chrome (hidden; a window opens only if they have to log in to Skool, after they press the button in the app). Until it is confirmed no request reaches you: that is expected, nothing to do.
- **Each request says what to do.** Follow the instructions that come with it, mark it as running with the command it gives, and answer with its reply command; the app shows your answer in the card's chat.
- **The rules:** anything that goes outside the project (publishing, sending messages, buying) waits for the owner's explicit OK in the chat. Moving a card to Next or Now is the owner's call; to Done after finishing what was asked is fine. Every change gets a line in the workspace's `logs/CHANGELOG.md`: `- YYYY-MM-DD HH:MM: what changed (path)`.
- **A task that needs a browser:** use a browser extension the owner has, such as Claude in Chrome. Do not install browser automation on your own.
- **Do not edit anything under `.maybee/`.** The app writes and updates it. The only thing that may create files there is `setup-folder.mjs` (step 1), and only the ones that are missing.

## 5. Cards, when the owner asks you directly

A card is one Markdown file directly in `workspaces/<name>/ideas/`, named after its title. It starts with YAML front matter: `id` (follow the workspace's pattern), `title`, `type` (idea, task or routine), `stage` (maybe, next, now, done or not), `owner` (owner, agent or both), `description` (one line that starts with a verb), and often `next_step`. Read a card in full before changing it, change only the fields you need, keep its links, and log the change in `logs/CHANGELOG.md`. New ideas go to `stage: maybe`.

## `/maybee status`

Say whether a listener is connected (step 2), which workspace is open, and the link to the app with the folder to choose.
