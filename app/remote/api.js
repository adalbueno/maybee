// The hosted page's stand-in for server.js: the same /api/* answers, computed in the page by the same lib/*.js, on the
// workspace folder the owner connected (vfs.js). What needs the owner's machine itself (opening windows, the file
// manager, the agent's browser, starting a stopped agent) answers that it is not available here.
// Kept close to server.js on purpose, route by route, so the two can later share one handler.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { ROOT as BASE, onChange, fileBlob, mount, unmount, setHot, setPace } from './vfs.js'
import { buildIndex, feed, numbers, library, search, readNote, resolveName, statFile, isHidden, allPaths, getIndex } from '../lib/project.js'
import { board, backlog, setStage, deleteCard, logChange, createCard, placeCard, topOfColumn, restoreRanks, ranksOf, ORDER_NAMES } from '../lib/board.js'
import { desktop, setFields, dayKey, withFiles, routinesOn, overviewState, resolveWaiting } from '../lib/desktop.js'
import { initInbox, readInbox, addRequest, listening, lastHeard, promptFor } from '../lib/inbox.js'
import { listenerInfo, rewriteRequest, updateRequest, getRequest, addRequest as addChannelRequest } from '../lib/requests.js'
import { MEMBERSHIP_ACTION, MEMBERSHIP_SCOPE, VERIFY_TIMEOUT_MS, MEMBERS_ONLY, couldNotVerify, readMembership, writeMembership, decide } from '../lib/membership.js'
import { ready } from '../lib/ready.js'
import { movePath, renamePath, trashPath, restorePath } from '../lib/files.js'
import { importZip } from '../lib/playbooks.js'
import { copyTemplate } from './install.js'
import { initSnapshots, snapshot, diffFor } from '../lib/snapshots.js'
import { watchChangelog, stampChangelog } from '../lib/changelog-stamp.js'

const APP_DIR = '/app'
const BOOT_ID = crypto.randomUUID()
const lastEditLog = new Map()

// ---------- workspaces ----------
// A project folder holds workspaces/<name>/ and remembers the open one in .maybee/active-workspace.json (the same file the
// local app and the agent's scripts read, so a listener follows a switch made here). A folder that is one workspace is
// shown alone, under its own name.
let KIND = 'workspace'
let ROOT = BASE
let WORKSPACE = 'workspace'
let LABEL = 'Workspace'
const WORKSPACES = path.join(BASE, 'workspaces')
const ACTIVE_FILE = path.join(BASE, '.maybee', 'active-workspace.json')
const workspaceRoot = name => path.join(WORKSPACES, name)
const validName = name => /^[a-z0-9][a-z0-9-]{0,48}$/.test(String(name || '')) ? String(name) : null
const slugify = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
const labelOf = name => name.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

function workspaceList() {
  if (KIND !== 'project') return [{ name: WORKSPACE, label: LABEL, root: ROOT, active: true }]
  let names = []
  try { names = fs.readdirSync(WORKSPACES, { withFileTypes: true }).filter(e => e.isDirectory() && validName(e.name)).map(e => e.name) } catch {}
  return names.map(name => ({ name, label: name === 'default' ? 'Default' : labelOf(name), root: workspaceRoot(name), active: name === WORKSPACE }))
}

// Opens a workspace: reads it into memory, points lib/ at it, and checks its busy places often.
async function openWorkspace(name) {
  const previous = ROOT
  if (KIND === 'project') {
    ROOT = workspaceRoot(name)
    WORKSPACE = name
    LABEL = labelOf(name)
  }
  if (previous !== ROOT && previous !== BASE) unmount(previous)
  const t = performance.now(), times = (globalThis.__maybeeTimes = globalThis.__maybeeTimes || {})
  await mount(ROOT, true, { cache: true })
  times.readWorkspace = Math.round(performance.now() - t)
  setHot(['ideas', '.maybee/replies', '.maybee/requests'].map(d => path.join(ROOT, d)), ['STATE.md', 'logs/CHANGELOG.md', '.maybee/listening'].map(f => path.join(ROOT, f)))
  SEEN_FILE = path.join(ROOT, '.maybee', 'seen.json')
  let t2 = performance.now()
  await buildIndex(ROOT)
  times.index = Math.round(performance.now() - t2)
  loadSeen()
  initInbox(ROOT)
  t2 = performance.now()
  await initSnapshots(ROOT, APP_DIR, allPaths('.md'))
  times.snapshots = Math.round(performance.now() - t2)
  watchChangelog(ROOT)
  if (KIND === 'project') {
    fs.mkdirSync(path.dirname(ACTIVE_FILE), { recursive: true })
    fs.writeFileSync(ACTIVE_FILE, JSON.stringify({ name: WORKSPACE }, null, 2))
  }
}

async function switchWorkspace(name) {
  if (KIND !== 'project') throw new Error('This folder is a single workspace. Connect the Maybee folder (the one with workspaces/) to switch between workspaces.')
  const valid = validName(name)
  if (!valid || !fs.existsSync(workspaceRoot(valid))) throw new Error('Workspace not found.')
  if (valid !== WORKSPACE) await openWorkspace(valid)
  const out = { workspace: WORKSPACE, root: ROOT, workspaces: workspaceList() }
  broadcast('workspace', out)
  return out
}

// ---------- the How I membership, checked by the agent (lib/membership.js) ----------
// Every request waits (`hold`) until the agent listening now is known to be a member's: then it goes to the agent; for
// anyone else it gets a fixed answer. A new agent session is checked as soon as it connects.
let verifying = null // { id, root, session, agent }

function membershipState() { return decide(readMembership(BASE), listenerInfo(ROOT)) }
// Premium for the parts that need it (the Inbox, the Brain): the agent listening now is a confirmed member's, or the last
// check confirmed a member less than 7 days ago, so a member who opens Maybee without an agent keeps them.
const PREMIUM_DAYS = 7
function premiumNow() {
  if (membershipState() === 'member') return true
  const rec = readMembership(BASE)
  return !!(rec && rec.result === 'member' && Date.now() - Date.parse(rec.checkedAt) < PREMIUM_DAYS * 86400000)
}
// What the page shows about it: none (no agent), checking, login (the owner has to log in to Skool in the window that
// opened), member, denied, or failed (the check could not tell; the next request tries again).
function membershipStatus() {
  if (!listening()) return 'none'
  if (verifying) { const r = getRequest(verifying.root, verifying.id); return r && ['login', 'login-ready', 'switching'].includes(r.progress) ? r.progress : 'checking' }
  const st = membershipState()
  if (st === 'member' || st === 'denied') return st
  const rec = readMembership(BASE), info = listenerInfo(ROOT)
  return rec && rec.session === (info.session || null) && rec.result !== 'member' ? 'failed' : 'checking'
}

function settleVerification() {
  const v = verifying
  const r = getRequest(v.root, v.id)
  const late = !r || (r.status !== 'done' && Date.now() - Date.parse(r.at) > VERIFY_TIMEOUT_MS)
  if (r && r.status !== 'done' && !late) {
    // the listener opened a window for the owner to log in to Skool: the waiting chats say so
    const want = r.progress === 'login' ? 'login' : 'membership'
    for (const h of readInbox()) if (h.hold && h.status === 'pending' && h.hold !== want) rewriteRequest(ROOT, h.id, { hold: want })
    return null
  }
  const res = (r && r.status === 'done' && r.membership) || { result: 'unreadable', details: late ? 'the agent did not answer in time' : 'the agent gave no result' }
  if (late && r) updateRequest(v.root, v.id, { status: 'done', membership: res, reply: res.details, doneAt: new Date().toISOString() })
  writeMembership(BASE, { result: res.result, tier: res.tier || null, role: res.role || null, details: res.details || '', session: v.session, agent: v.agent, checkedAt: new Date().toISOString() })
  verifying = null
  return res
}

function checkMembership() {
  let settled = null
  // after a reload the page forgets the check it started: pick up the one that is still running
  if (!verifying) {
    const open = readInbox().filter(r => r.action === MEMBERSHIP_ACTION && r.status !== 'done' && Date.now() - Date.parse(r.at) < VERIFY_TIMEOUT_MS).pop()
    if (open) { const info = listenerInfo(ROOT); verifying = { id: open.id, root: ROOT, session: info.session || null, agent: info.agent || null } }
  }
  if (verifying && !(settled = settleVerification())) return
  const held = readInbox().filter(r => r.hold && r.status === 'pending')
  const now = () => new Date().toISOString()
  const state = membershipState()
  if (state === 'member') {
    for (const r of held) rewriteRequest(ROOT, r.id, { hold: undefined })
    // a member's agent session that just connected: its session routines run now (the local app does it from the hook)
    const session = listenerInfo(ROOT).session || null
    if (listening() && session !== autoSession) { autoSession = session; autoTick('session').catch(() => {}) }
    return
  }
  if (state === 'denied') { for (const r of held) updateRequest(ROOT, r.id, { status: 'done', reply: MEMBERS_ONLY, doneAt: now() }); return }
  // A check that could not tell (no browser tool, logged out of Skool) answers what waited; the next request tries again.
  if (settled) { for (const r of held) updateRequest(ROOT, r.id, { status: 'done', reply: couldNotVerify(settled.details), doneAt: now() }); return }
  if (!listening()) return
  // A new session is checked as soon as it connects; after a check that could not tell, only when a request asks for the agent.
  const rec = readMembership(BASE), info = listenerInfo(ROOT)
  const triedThisSession = rec && rec.session === (info.session || null) && rec.result !== 'member'
  if (triedThisSession && !held.length) return
  // anything already waiting for the agent is held until the check is done
  for (const r of readInbox()) if (r.status === 'pending' && !r.hold && r.action !== MEMBERSHIP_ACTION && r.action !== REVEAL_ACTION) rewriteRequest(ROOT, r.id, { hold: 'membership' })
  const req = addRequest({ action: MEMBERSHIP_ACTION, text: '', path: MEMBERSHIP_SCOPE, workspace: WORKSPACE })
  verifying = { id: req.id, root: ROOT, session: info.session || null, agent: info.agent || null }
}
// Routines that run by themselves, in priority order: the same as server.js's autoTick, run while the page is open and a
// member's agent listens. 'session': when an agent session connects; 'timer': every 5 minutes.
let autoSession
async function autoTick(trigger) {
  if (!listening() || membershipState() !== 'member') return []
  const d = await desktop(ROOT, getIndex(), APP_DIR, seen)
  const inbox = readInbox().filter(r => r.action === 'Run routine')
  const lastAsk = p => inbox.filter(r => r.path === p).reduce((m, r) => Math.max(m, Date.parse(r.at) || 0), 0)
  const askedToday = p => inbox.some(r => r.path === p && String(r.at).slice(0, 10) === new Date().toISOString().slice(0, 10))
  const open = p => inbox.some(r => r.path === p && (r.status === 'pending' || r.status === 'queued' || r.status === 'working') && Date.now() - Date.parse(r.at) < 6 * 3600000)
  const sent = []
  for (const r of d.rhythm.due) {
    if (r.skipped || r.later || open(r.path)) continue
    let go = false
    if (r.autoMode === 'session') go = trigger === 'session' && !r.done && !askedToday(r.path)
    else if (r.autoMode === 'hours') go = Date.now() - lastAsk(r.path) >= r.autoEvery * 3600000
    else if (r.autoMode === 'days' || r.autoMode === 'weeks' || r.autoMode === 'months') go = !r.done && !askedToday(r.path)
    if (!go) continue
    const why = r.autoMode === 'session' ? 'session start' : `every ${r.autoEvery} ${r.autoMode}${r.autoMode === 'weeks' && r.autoDays.length ? ' on ' + r.autoDays.join(', ') : ''}${r.autoMode === 'months' ? ' on day ' + r.autoMday : ''}`
    addRequest({ action: 'Run routine', text: `automatic (${why}), ${new Date().toLocaleString('sv-SE')}`, path: r.path, title: r.full || r.title, workspace: WORKSPACE })
    sent.push(r.full || r.title)
  }
  return sent
}

const checkSoon = () => { try { checkMembership() } catch (e) { console.warn('[maybee] membership check:', e.message) } }

// A new workspace starts as a copy of the template playbook's workspace/ folder, bundled into the page (install.js).

// ---------- seen ----------
let SEEN_FILE = path.join(ROOT, '.maybee', 'seen.json')
let seen = { baseline: 0, items: {} }
function loadSeen() {
  try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) } catch {
    const d = new Date(); d.setHours(0, 0, 0, 0)
    seen = { baseline: d.getTime(), items: {}, note: 'Written by the Maybee app: what the owner has opened. baseline = everything older counts as read.' }
    saveSeen()
  }
}
function saveSeen() { fs.mkdirSync(path.dirname(SEEN_FILE), { recursive: true }); fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 1)) }
const seenKey = it => it.type === 'decision' ? 'decision:' + it.id : it.type === 'media' ? 'media:' + it.id : it.path
function markRead(items) {
  for (const it of items) { const at = Math.max(seen.baseline, seen.items[seenKey(it)] || 0); it.read = it.time <= at }
  return items
}

// ---------- live updates (what server.js sends over /api/events) ----------
const clients = new Set() // functions (event, data)
const broadcast = (event, data) => { for (const c of clients) c(event, data) }
export function subscribe(fn) { clients.add(fn); fn('hello', { boot: BOOT_ID }); return () => clients.delete(fn) }

const IGNORED = /(^|\/)(node_modules|\.git|\.obsidian|\.trash|__pycache__|\.maybee)(\/|$)|\.pyc$|~$|\.swp$/

const relListeners = new Set()
// Changes inside the open workspace, as paths inside it (for the page's pictures).
export const onWorkspaceChange = fn => relListeners.add(fn)

export async function start({ kind, name }) {
  KIND = kind
  if (kind === 'project') {
    await mount(WORKSPACES, false, { cache: true })
    await mount(path.join(BASE, '.maybee'), false, { cache: true })
    await mount(path.join(BASE, '.maybee', 'data'), false, { cache: true })
    let saved = null
    try { saved = validName(JSON.parse(fs.readFileSync(ACTIVE_FILE, 'utf8')).name) } catch {}
    const names = workspaceList().map(w => w.name)
    const first = names.includes(saved) ? saved : names.includes('default') ? 'default' : names[0]
    if (!first) throw new Error('This Maybee folder has no workspaces yet.')
    await openWorkspace(first)
  } else {
    LABEL = name
    WORKSPACE = slugify(name) || 'workspace'
    await openWorkspace(WORKSPACE)
  }
  setInterval(checkSoon, 2000)
  setInterval(() => { autoTick('timer').catch(() => {}) }, 5 * 60000)
  onChange(async abs => {
    // the agent's requests, answers and heartbeat: the page asks for the inbox again at once
    if (abs.some(p => p.includes('/.maybee/'))) window.dispatchEvent(new Event('maybee:inbox'))
    const paths = abs.filter(p => p.startsWith(ROOT + '/')).map(p => p.slice(ROOT.length + 1))
    for (const fn of relListeners) try { fn(paths) } catch {}
    const visible = paths.filter(p => !IGNORED.test(p))
    if (visible.includes('logs/CHANGELOG.md')) await stampChangelog(ROOT).catch(() => {})
    for (const p of visible) await statFile(ROOT, p)
    if (visible.length) broadcast('change', { paths: visible, at: Date.now() })
  })
}

// ---------- first run (the same as server.js, moved here as it is: the onboarding chat runs in the page) ----------
const ONBOARDING_DIRS = ['owner', 'knowledge', 'decisions', 'ideas', 'people', 'outputs', 'logs']
// What a workspace says before anyone has told Maybee what the project is: the packaged defaults. A workspace that still says
// so (a fresh install, a new workspace from the template) gets the Maybee chat; one that was personalized never does.
const GENERIC = {
  'PROJECT.md': /Choose one project and one useful next action|What this workspace is for\./,
  'STATE.md': /Choose one project to move forward|Write the focus of this workspace here\./,
  'owner/preferences.md': /No preferences recorded yet/,
}
// "Skip for now" holds until Maybee starts again: the next run asks again while PROJECT.md still has the packaged text,
// at most SKIP_LIMIT times, then the skip holds for good (the chat can still be opened with ?setup=1).
const SERVER_RUN = `page-${Date.now()}`
const SKIP_LIMIT = 3
const skipFile = () => path.join(ROOT, '.maybee', 'onboarding-skipped.json')
function readSkip() {
  try { const d = JSON.parse(fs.readFileSync(skipFile(), 'utf8')); return { count: Number(d.count) || 1, run: d.run || null } } catch { return null }
}
function setupStatus() {
  const has = rel => fs.existsSync(path.join(ROOT, rel))
  const skip = readSkip()
  const skipped = !!skip && (skip.run === SERVER_RUN || skip.count >= SKIP_LIMIT)
  const onboarded = has('.maybee/onboarded.json')
  let needsOnboarding = false
  try { needsOnboarding = !skipped && !onboarded && GENERIC['PROJECT.md'].test(fs.readFileSync(path.join(ROOT, 'PROJECT.md'), 'utf8')) } catch {}
  return {
    root: ROOT,
    initialized: has('PROJECT.md') && has('STATE.md'),
    needsOnboarding,
    onboarded,
    skipped,
    hasProject: has('PROJECT.md'),
    hasState: has('STATE.md'),
    directories: ONBOARDING_DIRS.map(name => ({ name, exists: has(name) })),
  }
}

function cleanAnswer(value, fallback = '') {
  return String(value ?? fallback).trim().replace(/\r/g, '').slice(0, 2000)
}


async function initializeProject(body) {
  const projectName = cleanAnswer(body.projectName, 'My Maybee project')
  const purpose = cleanAnswer(body.purpose, 'A project I want to move forward.')
  const audience = cleanAnswer(body.audience, 'The people this project serves.')
  const goal = cleanAnswer(body.goal, 'Make steady progress and keep the work visible.')
  const preferences = cleanAnswer(body.preferences, 'Keep the system simple, concrete and useful.')
  const voice = cleanAnswer(body.voice, 'Clear, direct and human.')
  const language = cleanAnswer(body.language, 'English')
  const ownerName = typeof body.ownerName === 'string' ? body.ownerName.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  const now = new Date().toISOString().slice(0, 10)
  for (const dir of ONBOARDING_DIRS) await fsp.mkdir(path.join(ROOT, dir), { recursive: true })
  const files = {
    'PROJECT.md': `---\ntitle: ${projectName}\nlanguage: ${language}\ncreated: ${now}\n---\n\n# ${projectName}\n\n## Purpose\n${purpose}\n\n## Who this is for\n${audience}\n\n## Current goal\n${goal}\n\nThis project is operated through Maybee. Project facts belong here and in the linked folders; the app reads this workspace locally.\n`,
    'STATE.md': `---\ntitle: ${projectName} — state\nupdated: ${now}\nby: Maybee onboarding\n---\n\n# State\n\n## Focus\n- ${goal}\n\n## Next\n- Decide the smallest useful next action.\n`,
    'DASHBOARD.md': `# ${projectName}\n\n- [Project](PROJECT.md)\n- [State](STATE.md)\n- [Decisions](decisions/README.md)\n- [Ideas](ideas/README.md)\n- [Changelog](logs/CHANGELOG.md)\n`,
    'owner/preferences.md': `---\ntitle: Preferences\nsource: Maybee onboarding\n---\n\n# Preferences\n\n${ownerName ? `Call the owner ${ownerName}.\n\n` : ''}${preferences}\n`,
    'knowledge/brand/voice.md': `---\ntitle: Voice\nsource: Maybee onboarding\n---\n\n# Voice\n\n${voice}\n`,
    'knowledge/README.md': '# Knowledge\n\nFacts, references and lessons that belong to this project.\n',
    'decisions/README.md': '# Decisions\n\nOne file per decision, named YYYY-MM-DD-short-title.md. No decisions have been recorded yet.\n',
    'ideas/README.md': '# Ideas\n\nIdeas and tasks begin here.\n',
    'people/README.md': '# People\n\nPeople connected to this project.\n',
    'outputs/README.md': '# Outputs\n\nThings this project produces.\n',
    'logs/CHANGELOG.md': `# Changelog\n\n- ${now} ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}: Maybee created the initial project structure through onboarding.\n`,
  }
  const created = []
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(ROOT, rel)
    if (fs.existsSync(abs)) {
      // a file that still has the packaged default is replaced by the answers; anything the owner wrote is kept
      const generic = GENERIC[rel]
      if (!generic || !generic.test(await fsp.readFile(abs, 'utf8').catch(() => ''))) continue
    }
    await fsp.mkdir(path.dirname(abs), { recursive: true })
    await fsp.writeFile(abs, text)
    created.push(rel)
  }
  await writeVoice(voice)
  await fsp.mkdir(path.join(ROOT, '.maybee'), { recursive: true })
  await fsp.writeFile(path.join(ROOT, '.maybee', 'onboarded.json'), JSON.stringify({ at: new Date().toISOString() }, null, 2))
  // the first card: the goal, as an idea in Maybe. In the default playbook the Maybe column already has a card that explains it
  // ("Capture an idea"): that card becomes the goal and keeps explaining the column, so it is the only card there.
  let firstCard = null
  if (body.firstCard) {
    try {
      const CAPTURE = 'ideas/Turn the work into a post.md'
      const abs = path.join(ROOT, CAPTURE)
      const old = fs.existsSync(abs) ? await fsp.readFile(abs, 'utf8') : ''
      const title = goal.replace(/\s+/g, ' ').trim().slice(0, 140)
      if (/^stage:\s*maybe\s*$/m.test(old) && /^title:\s*"?Capture an idea"?\s*$/m.test(old)) {
        const id = /^id:\s*(.+)$/m.exec(old)?.[1]?.trim()
        await fsp.writeFile(abs, goalCardText(title, id, now))
        firstCard = { path: CAPTURE, title }
      } else {
        const c = await createCard(ROOT, getIndex(), goal)
        firstCard = { path: c.path, title: c.title }
      }
      await statFile(ROOT, firstCard.path)
      seen.items[firstCard.path] = Date.now() + 2000; saveSeen(); await snapshot(firstCard.path)
    } catch {}
  }
  await logChange(ROOT, `Personalized the project in the Maybee chat: ${projectName}`)
  const WELCOME = 'ideas/Start here — how Maybee works.md'
  const welcome = fs.existsSync(path.join(ROOT, WELCOME)) ? { path: WELCOME, title: 'How Maybee works' } : null
  // "What is Maybee" comes before the tour, the same for everyone: it is the first card the chat opens
  const INTRO = 'ideas/What is Maybee.md'
  const intro = fs.existsSync(path.join(ROOT, INTRO)) ? { path: INTRO, title: 'What is Maybee' } : null
  return { ...setupStatus(), created, firstCard, welcome, intro, preserved: Object.keys(files).filter(rel => !created.includes(rel)) }
}

// The first card of a project made in the Maybee chat: the goal, with the explanation of the Maybee column kept.
function goalCardText(title, id, day) {
  return `---\n${id ? `id: ${id}\n` : ''}title: ${JSON.stringify(title)}\ntype: idea\nstage: maybe\nowner: both\nrank: 0\ndescription: "Your first idea: the goal you gave Maybee, kept here until you decide what it should become"\ncaptured: ${day}\nsource: "Maybee first-run chat"\nnext_step: "Press Explore this idea to see what this goal could become"\n---\n\n`
    + `> [Dashboard](../DASHBOARD.md) · [Start here](Start%20here%20—%20how%20Maybee%20works.md)\n\n# ${title}\n\n`
    + `This is your first idea: the goal you gave Maybee when you set up this project. Every idea starts here, in **Maybe**, with no promise attached. It can wait here while you look at it again and learn what it is worth.\n\n`
    + `When you are ready, give it one decision: **no** sends it to Not with the reason, **yes** makes it a plan in Next, **not yet** keeps it here. Not yet is a decision too.\n\n`
    + `**Done when:** you have given this goal its decision: no, yes or not yet.\n\n`
    + `**First step:** press **Explore this idea** on the chat bar below, and Maybee will show what this goal could become.\n`
}

// The voice goes where the workspace keeps it: the Tone list of the template's voice.md, or the whole file when it is the short default.
async function writeVoice(voice) {
  const abs = path.join(ROOT, 'knowledge', 'brand', 'voice.md')
  let text = null
  try { text = await fsp.readFile(abs, 'utf8') } catch {}
  await fsp.mkdir(path.dirname(abs), { recursive: true })
  if (text === null || /No voice profile recorded yet/.test(text)) {
    return fsp.writeFile(abs, `---\ntitle: Voice\nsource: Maybee onboarding\n---\n\n# Voice\n\n${voice}\n`)
  }
  const tone = /(## Tone\n\n_[^\n]*_\n\n)-[ \t]*\n/
  if (tone.test(text)) await fsp.writeFile(abs, text.replace(tone, (_m, head) => `${head}- ${voice.replace(/\n+/g, ' ')}\n`))
}


// ---------- helpers ----------
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
const REVEAL_ACTION = 'Show in folder' // handled by the listener itself (scripts/listen.js)
const notHere = what => json({ error: `${what} is not available in the hosted app.` }, 501)
function safePath(rel) {
  if (!rel || isHidden(rel)) return null
  const abs = path.resolve(ROOT, rel)
  if (abs !== ROOT && !abs.startsWith(ROOT + '/')) return null
  return abs
}
const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.json': 'application/json',
}
const ACCESS = () => ({ valid: true, member: true, community: 'How I', method: 'hosted-preview', details: 'Hosted preview: the membership check comes later.', mode: 'hosted', verifying: false, phase: null, sessionStartedAt: Date.now() })

export async function rawBlob(rel) {
  const abs = safePath(rel)
  if (!abs) return null
  const blob = await fileBlob(abs)
  return new Blob([blob], { type: MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream' })
}

// ---------- routes ----------
export async function handle(method, pathname, q, readBody) {
  const body = async () => { try { return JSON.parse(await readBody() || '{}') } catch { return {} } }
  try {
    if (pathname === '/api/access') return json(ACCESS())
    if (pathname === '/api/access/verify' || pathname === '/api/session/heartbeat' || pathname === '/api/access/confirm') return json(ACCESS())
    if (pathname === '/api/instance') return json({ workspace: ROOT, hosted: true, kind: KIND })
    if (pathname === '/api/window/open' || pathname === '/api/instance/stop') return notHere('This')
    if (pathname === '/api/browser') return notHere("Maybee's own browser")
    // "Show in folder": the page cannot know where the folder is on disk; the listener does, and opens it (scripts/listen.js).
    if (pathname === '/api/reveal' && method === 'POST') {
      const b = await body()
      if (b.path && !safePath(b.path)) return json({ error: 'outside the project' }, 403)
      if (!listening()) return json({ error: 'Show in folder needs your agent connected.' }, 409)
      const r = addRequest({ action: REVEAL_ACTION, text: b.path || '.', path: null, workspace: WORKSPACE })
      for (let i = 0; i < 40; i++) {
        await new Promise(res => setTimeout(res, 250))
        const now = getRequest(ROOT, r.id)
        if (now && now.status === 'done') return now.reply === 'opened' ? json({ ok: true }) : json({ error: now.reply }, 500)
      }
      return json({ error: 'The listener did not open the folder.' }, 504)
    }
    if (pathname === '/api/playbooks/import-zip' && method === 'POST') {
      // the .zip the owner picked, read and applied in the page: its files go into the open workspace, nothing is overwritten
      const bytes = new Uint8Array(await readBody('bytes'))
      if (bytes.length > 60 * 1024 * 1024) return json({ error: 'The zip is too large.' }, 413)
      try {
        const r = await importZip(ROOT, bytes, { tmpRoot: path.join(BASE, '.maybee', 'data', 'tmp') })
        await buildIndex(ROOT)
        if (r.added && r.added.length) broadcast('change', { paths: r.added, at: Date.now() })
        return json(r)
      } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/board/preview') {
      const b = await board(ROOT, getIndex())
      const columns = {}
      for (const [stage, col] of Object.entries(b.columns)) columns[stage] = { count: col.count, cards: col.cards.slice(0, 30) }
      columns.routine = { count: 0, cards: [] }
      return json({ columns })
    }
    if (pathname === '/api/foundations') return json({ missing: [], status: {} })
    if (pathname === '/api/foundations/fill') return json({ created: [] })
    if (pathname === '/api/workspaces' && method === 'GET') return json({ active: WORKSPACE, items: workspaceList() })
    if (pathname === '/api/workspaces/switch') {
      const b = await body()
      try { return json(await switchWorkspace(b.name)) } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/workspaces' && method === 'POST') {
      const b = await body()
      if (KIND !== 'project') return json({ error: 'This folder is a single workspace. Connect the Maybee folder (the one with workspaces/) to add workspaces.' }, 400)
      const name = validName(b.projectName ? b.name : slugify(b.name))
      if (!name || name === 'default') return json({ error: 'Choose a workspace name.' }, 400)
      if (fs.existsSync(workspaceRoot(name))) return json({ error: 'That workspace already exists.' }, 409)
      fs.mkdirSync(workspaceRoot(name), { recursive: true })
      if (!b.projectName) copyTemplate(workspaceRoot(name), cleanAnswer(b.name, name).slice(0, 80))
      await switchWorkspace(name)
      const initialized = b.projectName ? await initializeProject(b) : setupStatus()
      return json({ ...initialized, workspace: WORKSPACE, workspaces: workspaceList() })
    }
    if (pathname === '/api/setup' && method === 'GET') return json(setupStatus())
    if (pathname === '/api/setup/skip' && method === 'POST') {
      fs.mkdirSync(path.join(ROOT, '.maybee'), { recursive: true })
      const prev = readSkip()
      fs.writeFileSync(skipFile(), JSON.stringify({ skippedAt: new Date().toISOString(), count: (prev?.count || 0) + 1, run: SERVER_RUN }, null, 2))
      return json(setupStatus())
    }
    if (pathname === '/api/setup' && method === 'POST') return json(await initializeProject(await body()))
    if (pathname === '/api/ready') return json(ready(ROOT, seen))
    if (pathname === '/api/feed') {
      const out = await feed(ROOT, { all: q.all === '1', before: q.before ? Number(q.before) : null })
      markRead(out.items)
      for (const it of out.items) if (!it.read && it.type === 'file' && it.ext === '.md') it.diff = await diffFor(it.path)
      const all = await feed(ROOT, { all: q.all === '1', limit: 100000, enrich: false })
      out.unread = markRead(all.items).filter(i => !i.read).length
      return json(out)
    }
    if (pathname === '/api/seen' && method === 'POST') {
      const b = await body()
      const now = Date.now()
      if (b.all) { seen.baseline = now; seen.items = {}; for (const rel of allPaths('.md')) await snapshot(rel) }
      for (const k of b.keys || []) { seen.items[k] = now; if (!k.includes(':')) await snapshot(k) }
      saveSeen()
      return json({ ok: true })
    }
    if (pathname === '/api/board') {
      const b = await board(ROOT, getIndex())
      for (const [key, col] of Object.entries(b.columns)) {
        if (!Array.isArray(col.cards) || !col.cards.length) continue
        await withFiles(ROOT, getIndex(), col.cards, key === 'now' ? 6 : 3, key !== 'now')
      }
      const d = await desktop(ROOT, getIndex(), APP_DIR, seen)
      b.routinesToday = d.rhythm.due.filter(r => !r.skipped).sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title))
      b.columns.routine = { count: b.routinesToday.length, cards: [] }
      return json(b)
    }
    if (pathname === '/api/backlog') return json(await backlog(ROOT, getIndex()))
    if (pathname === '/api/stage' && method === 'POST') {
      const b = await body()
      try {
        const r = await setStage(ROOT, b.path, b.stage, b.mtime)
        if (r.from !== r.to) await topOfColumn(ROOT, getIndex(), b.path, b.stage).catch(() => {})
        if (r.to === 'done' && r.from !== 'done') await setFields(ROOT, b.path, { done: new Date().toLocaleDateString('sv-SE') }).catch(() => {})
        await statFile(ROOT, b.path)
        seen.items[b.path] = Date.now() + 2000; saveSeen(); await snapshot(b.path)
        if (r.from !== r.to) await logChange(ROOT, `${b.title || b.path}: stage ${r.from || '—'} → ${r.to} (${b.path})`)
        return json({ ok: true, ...r })
      } catch (err) { return json({ error: err.message }, err.code === 409 ? 409 : 400) }
    }
    if (pathname === '/api/attach' && method === 'POST') {
      // the raw bytes of a file attached in a chat, saved in attachments/
      const bytes = new Uint8Array(await readBody('bytes'))
      if (bytes.length > 100 * 1024 * 1024) return json({ error: 'That file is over 100 MB.' }, 400)
      let n = String(q.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').slice(-120).trim() || 'file'
      const ext = path.extname(n), stem = n.slice(0, n.length - ext.length) || 'file'
      fs.mkdirSync(path.join(ROOT, 'attachments'), { recursive: true })
      let rel = `attachments/${stem}${ext}`, i = 2
      while (fs.existsSync(path.join(ROOT, rel))) rel = `attachments/${stem} ${i++}${ext}`
      fs.writeFileSync(path.join(ROOT, rel), bytes)
      await statFile(ROOT, rel)
      return json({ ok: true, path: rel, name: path.basename(rel), size: bytes.length })
    }
    if (pathname.startsWith('/api/files/') && method === 'POST') {
      const b = await body()
      const op = pathname.slice('/api/files/'.length)
      try {
        let r
        if (op === 'move') r = await movePath(ROOT, b.path, (b.dir ? String(b.dir).replace(/\/+$/, '') + '/' : '') + path.posix.basename(String(b.path || '')))
        else if (op === 'rename') r = await renamePath(ROOT, b.path, b.name)
        else if (op === 'delete') r = await trashPath(ROOT, b.path)
        else if (op === 'restore') r = await restorePath(ROOT, b.trash, b.path)
        else return json({ error: 'unknown' }, 404)
        if (r.map) {
          for (const k of Object.keys(seen.items)) {
            const m = k.match(/^(ready:(?:out|card):)?(.*)$/)
            const moved = r.map(m[2])
            if (moved !== m[2]) { seen.items[(m[1] || '') + moved] = seen.items[k]; delete seen.items[k] }
          }
          saveSeen()
        }
        await buildIndex(ROOT)
        const what = r.isDir ? 'folder' : 'file'
        if (op === 'move' || op === 'rename') await logChange(ROOT, `${op === 'move' ? 'Moved' : 'Renamed'} the ${what} ${r.from} → ${r.to} in the Brain; links fixed in ${r.updated.length} ${r.updated.length === 1 ? 'note' : 'notes'} (${r.to})`)
        else if (op === 'delete') await logChange(ROOT, `Deleted the ${what} ${r.from} in the Brain; it is in ${r.trash} until the trash is emptied`)
        else await logChange(ROOT, `Put back ${r.to} from the trash in the Brain (${r.to})`)
        delete r.map
        return json({ ok: true, ...r })
      } catch (err) { return json({ error: err.message }, err.code === 400 ? 400 : 500) }
    }
    if (pathname === '/api/card/delete' && method === 'POST') {
      const b = await body()
      try {
        const r = await deleteCard(ROOT, b.path, b.mtime)
        await statFile(ROOT, b.path); saveSeen()
        await logChange(ROOT, `${b.title || b.path}: deleted from Not, kept in ${r.moved}`)
        return json({ ok: true, ...r })
      } catch (err) { return json({ error: err.message }, err.code === 409 ? 409 : 400) }
    }
    if (pathname === '/api/card' && method === 'POST') {
      const b = await body()
      try {
        const c = await createCard(ROOT, getIndex(), b.title)
        const att = Array.isArray(b.files) ? b.files.filter(f => typeof f === 'string' && /^attachments\//.test(f) && !f.includes('..')).slice(0, 10) : []
        if (att.length) {
          const link = f => (/\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? '!' : '') + `[${path.posix.basename(f)}](<../${f}>)`
          await fsp.appendFile(path.join(ROOT, c.path), `\n## Files\n\n${att.map(f => '- ' + link(f)).join('\n')}\n`)
        }
        await statFile(ROOT, c.path)
        seen.items[c.path] = Date.now() + 2000; saveSeen(); await snapshot(c.path)
        await logChange(ROOT, `New idea in Maybe: ${c.title} (${c.path})`)
        return json({ ok: true, ...c })
      } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/rank' && method === 'POST') {
      const b = await body()
      const ok = p => typeof p === 'string' && /^ideas\/[^/]+\.md$/.test(p)
      if (Array.isArray(b.restore)) {
        try {
          const written = await restoreRanks(ROOT, b.restore.slice(0, 500))
          for (const p of written) { await statFile(ROOT, p); seen.items[p] = Date.now() + 2000 }
          saveSeen()
          await logChange(ROOT, 'Sort undone, the column is back in its earlier order')
          return json({ ok: true, written: written.length })
        } catch (err) { return json({ error: err.message }, 400) }
      }
      const order = b.byScore ? (typeof b.order === 'string' ? b.order : 'priority') : null
      if (!order && !ok(b.path)) return json({ error: 'unknown card' }, 400)
      try {
        const previous = order ? await ranksOf(ROOT, getIndex(), b.stage) : null
        const written = await placeCard(ROOT, getIndex(), { path: b.path, before: ok(b.before) ? b.before : null, after: ok(b.after) ? b.after : null, stage: b.stage, order })
        for (const p of written) { await statFile(ROOT, p); seen.items[p] = Date.now() + 2000 }
        saveSeen()
        if (order) await logChange(ROOT, `${b.stage} sorted by ${ORDER_NAMES[order] || order}`)
        return json({ ok: true, written: written.length, previous })
      } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/routines') {
      const t = new Date(); t.setDate(t.getDate() + 1)
      const day = /^\d{4}-\d{2}-\d{2}$/.test(q.day || '') ? q.day : dayKey(t)
      return json(await routinesOn(ROOT, getIndex(), day, seen))
    }
    if (pathname === '/api/desktop') return json(await desktop(ROOT, getIndex(), APP_DIR, seen))
    if (pathname === '/api/fields' && method === 'POST') {
      const b = await body()
      const allowed = ['value_members', 'value_money', 'want', 'hard', 'last_done', 'auto_run', 'importance', 'not_today', 'auto', 'auto_every', 'priority', 'auto_days', 'auto_since', 'auto_mday', 'type', 'kind', 'recurring', 'owner', 'needed_by', 'area', 'next_step', 'why_not', 'done', 'at', 'needs', 'deliverable', 'deliverable_on', 'where']
      const fields = Object.fromEntries(Object.entries(b.fields || {}).filter(([k, v]) => allowed.includes(k) && String(v).length <= 200 && !/[\r\n]/.test(String(v))))
      if (fields.type && !['idea', 'task', 'routine'].includes(fields.type)) delete fields.type
      if (fields.where && !['maybe', 'next', 'now', 'none'].includes(fields.where)) delete fields.where
      if (!Object.keys(fields).length) return json({ error: 'nothing to change' }, 400)
      try {
        const before = await setFields(ROOT, b.path, fields)
        await statFile(ROOT, b.path)
        seen.items[b.path] = Date.now() + 2000; saveSeen(); await snapshot(b.path)
        const what = Object.entries(fields).map(([k, v]) => `${k} ${before[k] ?? '—'} → ${v}`).join(', ')
        await logChange(ROOT, `${b.title || b.path}: ${what} (${b.path})`)
        return json({ ok: true })
      } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/autorun') return json({ ok: true, sent: await autoTick('session') })
    if (pathname === '/api/routines/order' && method === 'POST') {
      const b = await body()
      const paths = (b.paths || []).filter(p => /^ideas\/[^/]+\.md$/.test(p))
      for (let i = 0; i < paths.length; i++) { await setFields(ROOT, paths[i], { priority: i + 1 }); await statFile(ROOT, paths[i]); seen.items[paths[i]] = Date.now() + 2000 }
      saveSeen()
      await logChange(ROOT, `Routines reordered (priority = run order): ${paths.map(p => p.replace(/^ideas\/|\.md$/g, '')).join(' → ')}`)
      return json({ ok: true })
    }
    if (pathname === '/api/routine/keep' && method === 'POST') {
      const b = await body()
      const d = new Date(); d.setDate(d.getDate() + 14)
      seen.keepRoutines = { ...(seen.keepRoutines || {}), [b.path]: dayKey(d) }
      saveSeen()
      await logChange(ROOT, `${b.title || b.path}: kept as a routine (hidden from "forgotten" for 14 days)`)
      return json({ ok: true })
    }
    if (pathname === '/api/source') {
      const abs = safePath(q.path)
      if (!abs || !abs.endsWith('.md')) return json({ error: 'only .md files in the project' }, 403)
      const st = await fsp.stat(abs)
      return json({ path: q.path, text: await fsp.readFile(abs, 'utf8'), mtime: st.mtimeMs })
    }
    if (pathname === '/api/save' && method === 'POST') {
      const b = await body()
      const abs = safePath(b.path)
      if (!abs || !abs.endsWith('.md')) return json({ error: 'only .md files in the project' }, 403)
      let st
      try { st = await fsp.stat(abs) } catch { return json({ error: 'not found' }, 404) }
      if (Math.abs(st.mtimeMs - Number(b.mtime)) > 1) return json({ error: 'changed since you opened it' }, 409)
      if (typeof b.text !== 'string') return json({ error: 'no text' }, 400)
      const before = await fsp.readFile(abs, 'utf8')
      if (before === b.text) return json({ ok: true, unchanged: true, mtime: st.mtimeMs })
      await fsp.writeFile(abs, b.text)
      await statFile(ROOT, b.path)
      seen.items[b.path] = Date.now() + 2000; saveSeen(); await snapshot(b.path)
      const delta = b.text.split('\n').length - before.split('\n').length
      if (!b.auto || Date.now() - (lastEditLog.get(b.path) || 0) > 600000) {
        lastEditLog.set(b.path, Date.now())
        await logChange(ROOT, `edited ${b.path} in the app (${delta >= 0 ? '+' : ''}${delta} lines)`)
      }
      return json({ ok: true, mtime: (await fsp.stat(abs)).mtimeMs })
    }
    if (pathname === '/api/inbox') {
      const all = readInbox().filter(r => r.action !== REVEAL_ACTION) // the listener's own errands, not the agent's
      const items = q.path ? all.filter(r => r.path === String(q.path)).slice(-30) : all.slice(-20)
      const info = listenerInfo(ROOT) // which agent listens, from its heartbeat
      setPace(listening())
      return json({ listening: listening(), heardAt: lastHeard(), bridge: info.agent ? { agent: info.agent, sessionId: info.session || '' } : null, membership: membershipStatus(), premium: premiumNow(), items: items.reverse() })
    }
    // the owner pressed the button in the membership modal: the listener opens the Skool window now (scripts/listen.js)
    if (pathname === '/api/membership/login' && method === 'POST') {
      if (verifying) { rewriteRequest(verifying.root, verifying.id, { loginNow: true }); return json({ ok: true }) }
      // a second click, or the membership was just confirmed: no second check
      const last = readMembership(BASE)
      if (membershipState() === 'member' || (last && Date.now() - Date.parse(last.checkedAt) < 15000)) return json({ ok: true })
      // not a member, or the check could not tell: a new check that opens Skool so the owner can log in with their member account
      if (!listening()) return json({ error: 'Connect your agent first.' }, 409)
      const info = listenerInfo(ROOT)
      const req = addChannelRequest(ROOT, { action: MEMBERSHIP_ACTION, text: '', path: MEMBERSHIP_SCOPE, title: null, workspace: WORKSPACE, loginNow: true, switchAccount: true })
      verifying = { id: req.id, root: ROOT, session: info.session || null, agent: info.agent || null }
      return json({ ok: true })
    }
    if (pathname === '/api/ask' && method === 'POST') {
      const b = await body()
      // Sent to the agent only once it is known to be a How I member's (checkMembership).
      const r = addRequest({ ...b, workspace: WORKSPACE, hold: membershipState() === 'member' ? null : 'membership' })
      checkSoon()
      return json({ ok: true, listening: listening(), request: getRequest(ROOT, r.id) || r, prompt: promptFor(r) })
    }
    if (pathname === '/api/library') return json(await library())
    if (pathname === '/api/search') return json(await search(q.q))
    if (pathname === '/api/numbers') return json(await numbers(ROOT))
    if (pathname === '/api/state') return json(await overviewState(ROOT, getIndex()))
    if (pathname === '/api/waiting/resolve' && method === 'POST') {
      const b = await body()
      try {
        const result = await resolveWaiting(ROOT, String(b.title || ''), String(b.destination || ''))
        await statFile(ROOT, 'STATE.md'); await statFile(ROOT, result.path)
        seen.items[result.path] = Date.now() + 2000; saveSeen(); await snapshot(result.path)
        await logChange(ROOT, `${result.title}: resolved from Waiting for you → ${result.stage} (${result.path})`)
        return json({ ok: true, ...result })
      } catch (err) { return json({ error: err.message }, 400) }
    }
    if (pathname === '/api/note') {
      if (!safePath(q.path)) return json({ error: 'outside the project' }, 403)
      return json(await readNote(ROOT, q.path))
    }
    if (pathname === '/api/resolve') return json({ path: resolveName(q.name || '', q.from || '') })
    if (pathname === '/raw') {
      const blob = await rawBlob(q.path).catch(() => null)
      return blob ? new Response(blob, { headers: { 'Content-Type': blob.type } }) : json({ error: 'not found' }, 404)
    }
    return json({ error: 'not found' }, 404)
  } catch (err) {
    console.error('[maybee remote]', pathname, err)
    return json({ error: String(err.message || err) }, 500)
  }
}
