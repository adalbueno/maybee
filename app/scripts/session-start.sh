#!/usr/bin/env bash
# SessionStart hook: Maybee is the hosted app (my.heymaybee.com), open in the browser on this folder, so a session starts no
# server and opens no window: it only tells the agent to start listening for the app's requests.
# (The local app, 0.x, ships its own copy of this hook inside its package; this one is the repository's.)
APP="$(cd "$(dirname "$0")/.." && pwd)"
LISTENER="$APP/scripts/listen.js"
# The work folder (the one the owner opens in the page) can live outside this repository: name it in MAYBEE_HOME or in
# ~/.config/maybee/home (one line, the folder's path), and the listener follows that folder instead of the repository's.
HOME_DIR="${MAYBEE_HOME:-}"
[ -z "$HOME_DIR" ] && [ -f "$HOME/.config/maybee/home" ] && HOME_DIR="$(head -n1 "$HOME/.config/maybee/home")"
PROJECT=""
if [ -n "$HOME_DIR" ] && [ -d "$HOME_DIR/workspaces" ]; then PROJECT=" --project \"$HOME_DIR\""; fi
ctx="Maybee: the app is the hosted one at https://my.heymaybee.com, open in the owner's browser on ${HOME_DIR:-this folder}. Start the Maybee listener now. If you have the Monitor tool, run node \"$LISTENER\"$PROJECT --watch 29 with it (timeout_ms 1800000, one notification per output line): it stays alive and prints one MAYBEE REQUEST line per request. Monitor stops after 30 minutes, so the listener ends itself at 29 with a MAYBEE LISTENER ENDED line: when you see that line, or Monitor reports that it expired, run the same command again right away, or the app shows Not listening. Otherwise run node \"$LISTENER\"$PROJECT 55 with the shell tool's own background mode (run_in_background): it exits when a request arrives and that exit wakes you, so start it again after each request. Never use nohup, & or a subshell for either: a detached listener makes the app say it is listening, but the requests never reach you. For a task that needs a web browser, use a browser extension such as Claude in Chrome, and anything that goes outside waits for Adal's OK. Do not ask the owner to run a terminal command. For each request, do it (\"Do the next step\" = the note's next_step, D239) and answer with the reply command the request gives you. Do not execute old queued requests without reviewing them. When a routine produced a file to look at, run node \"$APP/scripts/deliverable.js\" \"<note path>\" \"<file path>\" before replying, so its card links to it (D263). Anything that goes outside (publishing, messages) still needs Adal's OK in the chat."
jq -n --arg c "$ctx" --arg m "Maybee: connecting to the app (my.heymaybee.com)" '{systemMessage: $m, hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $c}}'
