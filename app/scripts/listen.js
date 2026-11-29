#!/usr/bin/env node
// Run by a Claude Code session in the background: waits for "Ask Claude" requests from the Maybee app,
// prints them and exits (which wakes the session). Keeps a heartbeat so the app shows "Claude is listening".
// Usage: node system/app/scripts/listen.js [maxMinutes=55]
//        node system/app/scripts/listen.js --watch [maxMinutes=29]
// Default (one shot): exits when requests arrive; that exit wakes the session, which restarts it after handling them.
// --watch: stays alive and prints one line per request, for a client that wakes the session on each line of output
// (Claude Code's Monitor tool). No gap between requests. Monitor stops anything after 30 minutes, so watch mode ends
// itself at 29 and says so: that last line wakes the session, which starts it again.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR } from '../lib/paths.js'
import { requestLine, batchInstructions, setWorkspaceFlag } from '../lib/prompt.js'
import { activeRoot, takeWorkspaceFlag, takeProjectFlag } from '../lib/active-root.js'
import { listRequests, updateRequest, touchHeartbeat } from '../lib/requests.js'
import { registerBridge } from '../lib/bridge.js'
import { runPending, preflight } from '../lib/resume.js'
import { detachSelf } from '../lib/detach.js'
import { revealInFolder } from '../lib/reveal-folder.js'
import { checkMembership, chromeFor } from '../lib/skool-check.js'
import { MEMBERSHIP_ACTION, readMembership, decide } from '../lib/membership.js'
const data = DATA_DIR
const here = path.dirname(fileURLToPath(import.meta.url))
// The requests live in the workspace (lib/requests.js). --workspace <folder> names it (a hosted page's folder); without it,
// the active workspace, read again on every tick so a switch in the app is followed.
takeWorkspaceFlag()
takeProjectFlag()
const rootNow = () => activeRoot()
const beat = path.join(data, 'listening')
const args = process.argv.slice(2)
// --agent claude|codex says which agent started this listener (see lib/bridge.js); it is not the minutes
const at = args.indexOf('--agent')
const agentFlag = at < 0 ? null : args.splice(at, 2)[1]
const watch = args.includes('--watch')
// --resume: instead of printing requests for a session to pick up, resume the registered agent's session for each one
const resume = args.includes('--resume')
// The minutes it listens. In resume mode nothing wakes the session, so there is no tool time limit to stay under: it runs until stopped.
const given = args.find(a => !a.startsWith('--'))
const until = given ? Date.now() + Number(given) * 60000 : resume ? Infinity : Date.now() + (watch ? 29 : 55) * 60000
fs.mkdirSync(data, { recursive: true })
// --detach: run in a session of our own and return once it is listening, so it outlives the command that started it (lib/detach.js)
if (process.argv.includes('--detach') && !process.env.MAYBEE_DETACHED) {
  const r = await detachSelf({ script: process.argv[1], args: process.argv.slice(2).filter(a => a !== '--detach'), logFile: path.join(data, 'listener.log'), ready: /MAYBEE LISTENER STARTED/, timeoutMs: 20000 })
  if (r.ok) { console.log(`Listener running in the background (pid ${r.pid}). Stop it with maybee.sh stop.`); process.exit(0) }
  console.error(`The listener did not start (${r.reason}):\n${r.text.trim().split('\n').slice(-6).join('\n')}`); process.exit(1)
}
// `listener.pid` says that a listener is running, for maybee.sh status and stop. Two resume listeners would answer a request twice.
const pidFile = path.join(data, 'listener.pid')
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
// A PID alone can lie: on Windows a dead listener's PID is soon given to another program, so "alive" says yes for a stranger.
// A running listener writes the heartbeat every 2 seconds, so a heartbeat older than 10 seconds means the old one is gone.
const beating = () => { try { return Date.now() - Number(fs.readFileSync(beat, 'utf8')) < 10000 } catch { return false } }
// The app reads the heartbeat in the workspace; the copy in the data folder is for maybee.sh status and stop.
const heartbeat = () => { fs.writeFileSync(beat, String(Date.now())); try { touchHeartbeat(rootNow(), { agent: bridge ? bridge.agent : null, session: bridge ? bridge.sessionId : null }) } catch {} }
if (resume) {
  try {
    const old = JSON.parse(fs.readFileSync(pidFile, 'utf8'))
    if (old.pid !== process.pid && old.mode === 'resume' && alive(old.pid) && beating()) { console.error(`A resume listener is already running (pid ${old.pid}, ${old.agent}). Stop it first: maybee.sh stop`); process.exit(1) }
  } catch {}
}
// Record which agent and session this is. Asked for with --agent, a failure stops the listener; otherwise it is best effort.
let bridge = null
try { bridge = registerBridge({ agent: agentFlag }) } catch (e) { if (agentFlag || resume) { console.error(e.message); process.exit(1) } }
function writePid() { fs.writeFileSync(pidFile, JSON.stringify({ pid: process.pid, mode: resume ? 'resume' : watch ? 'watch' : 'once', agent: bridge && bridge.agent, startedAt: new Date().toISOString() })) }
process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(pidFile, 'utf8')).pid === process.pid) fs.unlinkSync(pidFile) } catch {} })
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0))
// "Show in folder" from the hosted app: the page cannot know where the folder is on disk, the listener does. It opens
// the file manager itself and answers at once, with no agent turn.
export const REVEAL_ACTION = 'Show in folder'
const revealing = new Set()
// "Verify membership" from the hosted app: the listener checks it itself with the owner's Chrome, hidden (lib/skool-check.js).
// Without a Chromium browser on this machine it is left to the agent, which uses its browser tool.
const chrome = process.env.MAYBEE_SKOOL_CHECK === 'agent' ? null : chromeFor() // MAYBEE_SKOOL_CHECK=agent leaves it to the agent
const checking = new Set()
let activeChecks = 0 // one at a time: two Chromes cannot share the profile
function verifyOwn(root, r) {
  checking.add(r.id)
  activeChecks++
  const startedAt = new Date().toISOString()
  updateRequest(root, r.id, { status: 'working', startedAt })
  // a login is needed: the app shows a modal and the window opens when the owner presses its button (loginNow on the request)
  const waitForGo = async () => {
    const end = Date.now() + 30 * 60000
    while (Date.now() < end) {
      const now = listRequests(root).find(x => x.id === r.id)
      if (now && now.loginNow) return true
      await new Promise(res => setTimeout(res, 1000))
    }
    return false
  }
  const mark = progress => { try { updateRequest(root, r.id, { progress }) } catch {} }
  checkMembership({ exe: chrome, onLogin: () => mark('login-ready'), waitForGo, onWindow: () => mark(r.switchAccount ? 'switching' : 'login'), switchAccount: !!r.switchAccount })
    .catch(e => ({ result: 'unreadable', details: String(e && e.message || e) }))
    .then(res => { try { updateRequest(root, r.id, { status: 'done', progress: null, membership: res, reply: res.details, doneAt: new Date().toISOString() }) } catch {} })
    .finally(() => { activeChecks-- })
}
// The hosted app's rule, kept here too: no request reaches the agent before its How I membership is confirmed for this very
// session (.maybee/membership.json, written by the page). Only the Verify membership request (and Show in folder, which the
// listener does itself) passes before that. Installs of the hosted app run from .maybee/agent; the local app has no such check.
const HOSTED = here.split(path.sep).slice(-2).join('/') === '.maybee/agent'
const projectOf = root => path.basename(path.dirname(root)) === 'workspaces' ? path.dirname(path.dirname(root)) : root
function memberNow(root) {
  if (!HOSTED) return true
  return decide(readMembership(projectOf(root)), { session: bridge ? bridge.sessionId : null }) === 'member'
}
export const allowed = (root, r) => r.action === MEMBERSHIP_ACTION || memberNow(root)
function handleOwn(root) {
  for (const r of listRequests(root)) {
    if (chrome && r.action === MEMBERSHIP_ACTION && r.status === 'pending' && !checking.has(r.id)) { if (activeChecks === 0) verifyOwn(root, r); continue }
    if (r.action !== REVEAL_ACTION || r.status !== 'pending' || revealing.has(r.id)) continue
    revealing.add(r.id)
    const abs = path.resolve(root, String(r.text || '.'))
    const inside = abs === root || abs.startsWith(root + path.sep)
    let st = null
    try { st = inside && fs.statSync(abs) } catch {}
    const done = reply => { try { updateRequest(root, r.id, { status: 'done', reply, doneAt: new Date().toISOString() }) } catch {} }
    if (!st) { done(inside ? 'not found' : 'outside the workspace'); continue }
    revealInFolder(abs, st.isDirectory()).then(() => done('opened'), () => done('could not open the folder'))
  }
}
function tick() {
  heartbeat()
  const root = rootNow()
  try { handleOwn(root) } catch {}
  // a held request waits for the app (the membership check, lib/membership.js)
  const pending = listRequests(root).filter(r => r.status === 'pending' && !r.hold && r.action !== REVEAL_ACTION && allowed(root, r))
  // the commands printed for these requests name their workspace, so they still find them after a switch
  setWorkspaceFlag(root)
  if (pending.length && watch) {
    for (const r of pending) { updateRequest(root, r.id, { status: 'queued' }); r.status = 'queued' }
    for (const r of pending) {
      // One line per request: each line is a wake-up. Everything needed to handle it is on that line.
      console.log(requestLine(r, here))
    }
  } else if (pending.length) {
    for (const r of pending) { updateRequest(root, r.id, { status: 'queued' }); r.status = 'queued' } // with Claude, in line; status.js start <id> marks the one running now
    console.log('MAYBEE REQUESTS (from the owner, via the app):')
    for (const r of pending) console.log(JSON.stringify(r))
    for (const line of batchInstructions(here)) console.log(line)
    process.exit(0)
  }
  if (Date.now() > until) { console.log(watch ? 'MAYBEE LISTENER ENDED (time limit). Run the same command again now to keep listening.' : 'No requests; listener timed out. Start it again to keep listening.'); process.exit(0) }
  setTimeout(tick, 2000)
}
let busy = false
writePid()
async function resumeTick() {
  try { handleOwn(rootNow()) } catch {}
  if (!busy) {
    busy = true
    try { await runPending({ root: rootNow(), bridge, dataDir: data, scriptsDir: here, allow: r => allowed(rootNow(), r), timeoutMs: Number(process.env.MAYBEE_RUN_TIMEOUT_MIN || 15) * 60000, log: m => console.log(m) }) }
    catch (e) { console.error(e.message) }
    busy = false
  }
  if (Date.now() > until) { console.log('Listener ended (time limit).'); process.exit(0) }
  setTimeout(resumeTick, 2000)
}
if (resume) {
  const bad = preflight(bridge)
  if (bad) { console.error(bad); process.exit(1) }
  setInterval(heartbeat, 2000) // the heartbeat goes on while a long run is waited for
  heartbeat()
  console.log(`MAYBEE LISTENER STARTED (resume mode: ${bridge.agent}, session ${bridge.sessionId})`); resumeTick() } else {
if (watch) console.log('MAYBEE LISTENER STARTED (watching for requests until the time limit)')
tick()
}
