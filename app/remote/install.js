// Installing Maybee into the folder the owner picked, from the hosted page: a first workspace from the default playbook, the
// agent's scripts in .maybee/agent/ (Node only, no npm install), and AGENTS.md / CLAUDE.md telling Claude Code or Codex
// how to listen to the app. Opening the page again updates the scripts when they are older than the page.
// It never overwrites a file the owner has: AGENTS.md and CLAUDE.md are only written when they do not exist.
import fs from 'node:fs'
import path from 'node:path'
import { version as SCRIPTS_VERSION, files as AGENT_FILES } from 'virtual:maybee-agent'

const TEMPLATE = import.meta.glob('../../playbooks/template/workspace/**/*', { query: '?raw', import: 'default', eager: true })
// The default playbook a new install starts with (the tour cards and their pictures), the same one the local installer copies
// from the package (release/workspaces/default, seed_default_workspace in install-release.sh). Text comes inside the page;
// pictures are files of the page, fetched when installing.
const DEFAULT_TEXT = import.meta.glob(['../../release/workspaces/default/**/*', '!**/*.{webp,png,jpg,jpeg,gif}'], { query: '?raw', import: 'default', eager: true })
const DEFAULT_BINARY = import.meta.glob('../../release/workspaces/default/**/*.{webp,png,jpg,jpeg,gif}', { query: '?url', import: 'default', eager: true })
const relOf = (key, marker) => key.split(marker)[1]

// Copies the default playbook into a workspace, leaving every file that is already there alone.
async function seedDefault(target) {
  const marker = '/release/workspaces/default/'
  for (const [key, text] of Object.entries(DEFAULT_TEXT)) {
    const rel = relOf(key, marker)
    if (!rel || fs.existsSync(path.join(target, rel))) continue
    fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true })
    fs.writeFileSync(path.join(target, rel), String(text))
  }
  // the pictures download together, not one after another
  await Promise.all(Object.entries(DEFAULT_BINARY).map(async ([key, url]) => {
    const rel = relOf(key, marker)
    if (!rel || fs.existsSync(path.join(target, rel))) return
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
    fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true })
    fs.writeFileSync(path.join(target, rel), bytes)
  }))
}

export function copyTemplate(target, title) {
  const now = new Date().toISOString().slice(0, 10)
  for (const [key, text] of Object.entries(TEMPLATE)) {
    const rel = key.split('/template/workspace/')[1]
    if (!rel) continue
    const abs = path.join(target, rel)
    if (fs.existsSync(abs)) continue
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, String(text).replaceAll('{{TITLE}}', title).replaceAll('{{DATE}}', now))
  }
}

const AGENTS_MD = `# Maybee

This folder is a Maybee project: \`workspaces/<name>/\` holds each workspace (cards in \`ideas/\`, plus \`knowledge/\`, \`decisions/\`, \`outputs/\`, \`logs/\`). The owner works in the Maybee app in the browser, which reads and writes these files directly. You, the agent, work in the same files.

## Listen to the app

The app sends requests (Do the next step, Start, Run routine, the chats) as files in \`workspaces/<name>/.maybee/requests/\`. Start the listener at the start of every session, from this folder:

- **Claude Code:** run \`node .maybee/agent/listen.js --watch 29\` with the Monitor tool (timeout 1800000 ms). It prints one MAYBEE REQUEST line per request, with what to do and the commands to answer. It ends itself after 29 minutes with a MAYBEE LISTENER ENDED line: start it again right away. Without the Monitor tool, run \`node .maybee/agent/listen.js 55\` in the background; it exits when a request arrives, so start it again after each one.
- **Codex:** run \`node .maybee/agent/listen.js --agent codex --resume\` outside the sandbox. Each request then resumes this session.

Never start the listener with nohup, & or a subshell: the app would show it as listening while the requests never reach you.

The listener follows the workspace open in the app (\`.maybee/active-workspace.json\`). Answer each request with the reply command it gives you; the app shows the answer in the card's chat.

## The first request: Verify membership

Connecting an agent to Maybee is for Premium members. When a session connects, the listener checks the membership itself, with the owner's Chrome hidden (a window opens only when the owner has to log in to Skool). The owner's requests wait until it is done. Only on a machine without Chrome, Edge or Chromium does a **Verify membership** request reach you: open the Skool page on Skool with your browser tool, run the short script the request gives you, and pass what it returns to \`.maybee/agent/membership.js\`. The script reads only the membership (plan and role), never the owner's name or e-mail. Do not decide the result yourself.

## Rules

- Anything that goes outside the project (publishing, sending messages, buying) waits for the owner's explicit OK in the chat.
- Moving a card to Next or Now is the owner's call. Moving it to Done after finishing what was asked is fine.
- Every change gets a line in the workspace's \`logs/CHANGELOG.md\`: \`- YYYY-MM-DD HH:MM: what changed (path)\`.

## A browser for a task

Use a browser extension the owner already has, such as Claude in Chrome for Claude Code. If none is available, or a routine has to use a browser with nobody watching, say so to the owner and suggest installing one; do not install browser automation on your own.

## Updates

\`.maybee/agent/\` is written by the Maybee app and replaced when the app updates. Do not edit it.
`

const CLAUDE_MD = `@AGENTS.md\n`

// Claude Code's session-start hook: tells every session opened in this folder to start the listener, as the local app's
// hook does. Plain Node, written next to the agent's scripts; .claude/settings.json points at it.
const SESSION_START = `#!/usr/bin/env node
// Written by the Maybee app. Claude Code runs it when a session starts in this folder (.claude/settings.json).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const listen = path.join(here, 'listen.js')
const ctx = 'Maybee: start the Maybee listener now. If you have the Monitor tool, run node "' + listen + '" --watch 29 with it (timeout_ms 1800000, one notification per output line): it prints one MAYBEE REQUEST line per request. It ends itself at 29 minutes with a MAYBEE LISTENER ENDED line: when you see it, or Monitor reports that it expired, run the same command again right away. Otherwise run node "' + listen + '" 55 with the shell tool\\'s own background mode; it exits when a request arrives, so start it again after each one. Never use nohup, & or a subshell. If a Verify membership request reaches you, do what it says with your browser tool (Claude in Chrome). For each request, do it and answer with the reply command the request gives you. Anything that goes outside the project (publishing, messages) waits for the owner\\'s OK in the chat. See AGENTS.md.'
process.stdout.write(JSON.stringify({ systemMessage: 'Maybee: connecting to the app', hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: ctx } }))
`
const CLAUDE_SETTINGS = JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.maybee/agent/session-start.js"' }] }] } }, null, 2) + '\n'
// The version of what goes into .maybee/agent/: the bundled scripts and the hook script together.
const fnv = t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return (h >>> 0).toString(16) }
const AGENT_VERSION = SCRIPTS_VERSION + '-' + fnv(SESSION_START)

// What is in the folder: empty, a Maybee project, a single workspace, or something else.
export function folderKind(root) {
  let names = []
  try { names = fs.readdirSync(root).filter(n => !n.startsWith('.') || n === '.maybee') } catch {}
  if (!names.length) return 'empty'
  if (names.includes('workspaces')) return 'project'
  if (names.includes('ideas') || names.includes('PROJECT.md')) return 'workspace'
  return 'other'
}

// Writes the agent's scripts when they are missing or older than this page. Returns true when it wrote them.
export function updateAgent(root) {
  const dir = path.join(root, '.maybee', 'agent')
  let current = null
  try { current = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version } catch {}
  if (current === AGENT_VERSION) return false
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, code] of Object.entries(AGENT_FILES)) fs.writeFileSync(path.join(dir, name), code)
  fs.writeFileSync(path.join(dir, 'session-start.js'), SESSION_START)
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', private: true, description: 'Written by the Maybee app. Do not edit.' }, null, 2))
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version: AGENT_VERSION, at: new Date().toISOString() }, null, 2))
  return true
}

// A first install: workspaces/default from the default playbook, the agent's scripts, and the instructions for the agent.
// `claudeHook`: also set up Claude Code to start the listener in every session here (.claude/settings.json), only when the
// folder has no Claude settings yet.
// `mount` reads a folder of the connected folder into memory (vfs.mount): every place written here is read first, so a file
// that is there is seen and kept, never overwritten because it was not loaded yet.
export async function install(root, { claudeHook = true, mount } = {}) {
  if (mount) for (const dir of ['.claude', '.maybee', '.maybee/agent', 'workspaces', 'workspaces/default']) await mount(path.join(root, dir), dir === 'workspaces/default')
  const written = []
  await seedDefault(path.join(root, 'workspaces', 'default'))
  written.push('workspaces/default/')
  fs.mkdirSync(path.join(root, '.maybee'), { recursive: true })
  fs.writeFileSync(path.join(root, '.maybee', 'active-workspace.json'), JSON.stringify({ name: 'default' }, null, 2))
  written.push(...installAgent(root, { claudeHook }))
  return { written, agentVersion: AGENT_VERSION }
}

// The agent's part alone: its scripts, AGENTS.md / CLAUDE.md and the Claude Code hook, each only when missing. For a folder
// that already has workspaces/ but was never set up from here (workspaces copied or moved from another folder or another
// computer): without it no session there would start the listener. It leaves the workspaces and the open one alone.
export function installAgent(root, { claudeHook = true } = {}) {
  const written = []
  updateAgent(root)
  written.push('.maybee/agent/')
  for (const [name, text] of [['AGENTS.md', AGENTS_MD], ['CLAUDE.md', CLAUDE_MD]]) {
    if (fs.existsSync(path.join(root, name))) continue
    fs.writeFileSync(path.join(root, name), text)
    written.push(name)
  }
  if (claudeHook) {
    const settings = path.join(root, '.claude', 'settings.json')
    if (!fs.existsSync(settings)) {
      fs.mkdirSync(path.dirname(settings), { recursive: true })
      fs.writeFileSync(settings, CLAUDE_SETTINGS)
      written.push('.claude/settings.json')
    }
  }
  return written
}

export { AGENT_VERSION }
