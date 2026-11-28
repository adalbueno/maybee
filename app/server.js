// Maybee app server: reads the project folder, serves the Vue page, pushes live changes.
// The .md files are the only source of truth. This server never deletes, moves or renames files, except for a card in Not that you delete: that note moves to _to_delete/.
import { importZip } from './lib/playbooks.js'
import http from 'node:http'
import { startInstance, stopInstance, moveInstance } from './lib/instance.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildIndex, feed, numbers, library, search, readNote, resolveName, statFile, isHidden, allPaths, getIndex } from './lib/project.js'
import { board, backlog, setStage, deleteCard, logChange, createCard, placeCard, topOfColumn, restoreRanks, ranksOf, ORDER_NAMES } from './lib/board.js'
import { desktop, setFields, dayKey, nowCards, withFiles, routinesOn, overviewState, resolveWaiting } from './lib/desktop.js'
import { initInbox, readInbox, addRequest, listening, lastHeard, promptFor } from './lib/inbox.js'
import { migrateInbox } from './lib/requests.js'
import { readBridge } from './lib/bridge.js'
import { ready } from './lib/ready.js'
import { movePath, renamePath, trashPath, restorePath, saveAttachment } from './lib/files.js'
import { initSnapshots, snapshot, diffFor } from './lib/snapshots.js'
import { verifySkool } from './local-skool-verifier.js'
import { ensureBrowser, holdBrowser, defaultChromiumBrowser } from './lib/browser.js'
import { watchChangelog, stampChangelog } from './lib/changelog-stamp.js'
import { dataPath, DATA_DIR } from './lib/paths.js'
import { apply as applyMigrations } from './lib/migrations.js'
import { missingFromTemplate, addMissing, fillStatus } from './lib/foundations.js'
import { detachSelf } from './lib/detach.js'

// --detach: run in a session of our own and return once the app is up, so the app (and the browser it opens) outlives the
// command that started it. See lib/detach.js.
if (process.argv.includes('--detach') && !process.env.MAYBEE_DETACHED) {
  const r = await detachSelf({ script: process.argv[1], args: process.argv.slice(2).filter(a => a !== '--detach'), logFile: dataPath('app.log'), ready: /Maybee is open at (\S+)/, timeoutMs: 90000 })
  if (r.ok) { console.log(`Maybee is running in the background at ${r.match[1]} (pid ${r.pid}). Stop it with maybee.sh stop.`); process.exit(0) }
  console.error(`Maybee did not start (${r.reason}). Its log:\n${r.text.trim().split('\n').slice(-8).join('\n')}`); process.exit(1)
}

const APP_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(APP_DIR, '..')
// Changes on every start. The page compares it on reconnect: a different one means the server restarted, so the page reloads itself.
const BOOT_ID = crypto.randomUUID()
let PORT = Number(process.env.PORT || argValue('--port') || 8780)
let instance
const HOST = '127.0.0.1'
// A packaged Maybee can be started from any directory. The project is explicit
// when provided; every project workspace lives below its workspaces/ folder.
const BASE_ROOT = path.resolve(process.env.MAYBEE_PROJECT_ROOT || argValue('--project') || DEFAULT_ROOT)
const WORKSPACES_ROOT = path.join(BASE_ROOT, 'workspaces')
let ROOT = BASE_ROOT
let activeWorkspace = 'default'
function workspaceRoot(name) {
  return path.join(WORKSPACES_ROOT, name)
}
try {
  const saved = JSON.parse(fs.readFileSync(path.join(BASE_ROOT, '.maybee', 'active-workspace.json'), 'utf8'))
  if (saved.name && /^[a-z0-9][a-z0-9-]{0,48}$/.test(saved.name)) {
    const candidate = workspaceRoot(saved.name)
    if (fs.existsSync(candidate)) { activeWorkspace = saved.name; ROOT = candidate }
  }
} catch {}
// A fresh install has no saved choice yet: open the default workspace the package seeded, and remember it.
// (Without this the app would read the project root, which has no board, and the starter cards would never show.)
if (ROOT === BASE_ROOT && fs.existsSync(workspaceRoot('default'))) {
  activeWorkspace = 'default'
  ROOT = workspaceRoot('default')
  try {
    fs.mkdirSync(path.join(BASE_ROOT, '.maybee'), { recursive: true })
    fs.writeFileSync(path.join(BASE_ROOT, '.maybee', 'active-workspace.json'), JSON.stringify({ name: 'default' }, null, 2))
  } catch {}
}
// `skool` (default): Maybee opens its own Chromium-based browser and reads the Skool page (local-skool-verifier.js).
// `agent-browser`: an agent confirms from its own browser. Any other value runs the real check:
// there is no mode that skips the membership check.
const ACCESS_MODE = process.env.MAYBEE_ACCESS_MODE === 'agent-browser' ? 'agent-browser' : 'skool'
const lastEditLog = new Map() // path -> when its last 'edited in the app' line was written
let accessVerifying = null // { phase } while the local browser check is running
let accessChallenge = crypto.randomBytes(24).toString('hex')
const SKOOL_TARGET = process.env.MAYBEE_SKOOL_URL || 'https://www.skool.com/how-i-9301'
const ACCESS_RECHECK_MS = Number(process.env.MAYBEE_ACCESS_RECHECK_HOURS || 6) * 3600000
const ACCESS_IDLE_MS = Number(process.env.MAYBEE_ACCESS_IDLE_HOURS || 2) * 3600000
const ACCESS_SWEEP_MS = 60 * 1000
const ACCESS_SESSION_FILE = dataPath('access-session.json')
let accessSession = {
  valid: false,
  checkedAt: 0,
  lastSkoolCheckAt: 0,
  lastAppActivityAt: 0,
  sessionStartedAt: Date.now(),
  expiresAt: 0,
  method: null,
  details: 'Access has not been verified for this session.',
}
let lastServerActivityAt = Date.now()
const accessClients = new Set()

function saveAccessSession(event = null) {
  try {
    fs.mkdirSync(path.dirname(ACCESS_SESSION_FILE), { recursive: true })
    // a broken file (two servers from the same folder wrote it at once) starts a fresh history instead of blocking every save
    let previous = {}
    try { previous = JSON.parse(fs.readFileSync(ACCESS_SESSION_FILE, 'utf8')) } catch {}
    const history = Array.isArray(previous.history) ? previous.history.slice(-49) : []
    if (event) history.push({ at: new Date().toISOString(), ...event })
    // written to a temporary file and renamed, so a reader never sees half a file
    const tmp = `${ACCESS_SESSION_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({
      sessionStartedAt: new Date(accessSession.sessionStartedAt).toISOString(),
      lastAppActivityAt: accessSession.lastAppActivityAt ? new Date(accessSession.lastAppActivityAt).toISOString() : null,
      lastSkoolCheckAt: accessSession.lastSkoolCheckAt ? new Date(accessSession.lastSkoolCheckAt).toISOString() : null,
      accessExpiresAt: accessSession.expiresAt ? new Date(accessSession.expiresAt).toISOString() : null,
      valid: accessSession.valid,
      community: accessSession.community || 'How I',
      method: accessSession.method,
      history,
      note: 'Local Maybee access/session audit. No password or browser cookie is stored.',
    }, null, 2))
    fs.renameSync(tmp, ACCESS_SESSION_FILE)
  } catch (error) {
    console.warn(`Could not write access session audit: ${error.message}`)
  }
}

function touchAppActivity(source = 'request') {
  if (!accessSession.valid) return
  accessSession.lastAppActivityAt = Date.now()
  saveAccessSession({ type: 'activity', source })
}

function touchServerActivity() {
  lastServerActivityAt = Date.now()
}

function expireAccess(reason) {
  if (!accessSession.valid) return false
  accessSession.valid = false
  accessSession.member = false
  accessSession.expiresAt = Date.now()
  accessSession.details = reason
  saveAccessSession({ type: 'access-expired', reason })
  return true
}

function enforceIdleExpiry() {
  if (!accessSession.valid || !accessSession.lastAppActivityAt) return false
  if (Date.now() - accessSession.lastAppActivityAt <= ACCESS_IDLE_MS) return false
  return expireAccess('The Maybee session expired after being inactive.')
}

// What Adal has seen: { baseline: ms, items: { key: ms } }. Agents can read it too.
let SEEN_FILE = path.join(ROOT, '.maybee', 'seen.json')
let seen = { baseline: 0, items: {} }
function loadSeen() {
  try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) } catch {
    const d = new Date(); d.setHours(0, 0, 0, 0)
    seen = { baseline: d.getTime(), items: {}, note: 'Written by the Maybee app: what the owner has opened. baseline = everything older counts as read.' }
    saveSeen()
  }
}
function saveSeen() {
  fs.mkdirSync(path.dirname(SEEN_FILE), { recursive: true })
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 1))
}
const seenKey = it => it.type === 'decision' ? 'decision:' + it.id : it.type === 'media' ? 'media:' + it.id : it.path
function markRead(items) {
  for (const it of items) {
    const at = Math.max(seen.baseline, seen.items[seenKey(it)] || 0)
    it.read = it.time <= at
  }
  return items
}
function readBody(req) {
  return new Promise(resolve => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { try { resolve(JSON.parse(b || '{}')) } catch { resolve({}) } }) })
}

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : null
}

function workspaceName(name) {
  return name === 'default' ? 'default' : /^[a-z0-9][a-z0-9-]{0,48}$/.test(String(name || '')) ? String(name) : null
}

function workspaceList() {
  // the default workspace is listed only when its folder exists (a project that never had one would show a dead entry)
  const out = fs.existsSync(workspaceRoot('default')) || activeWorkspace === 'default'
    ? [{ name: 'default', label: 'Default', root: workspaceRoot('default'), active: activeWorkspace === 'default' }]
    : []
  let entries = []
  try { entries = fs.readdirSync(path.join(BASE_ROOT, 'workspaces'), { withFileTypes: true }) } catch {}
  for (const e of entries) {
    // a symbolic link to a folder counts too (a workspace kept elsewhere, linked in for development)
    const isDir = e.isDirectory() || (e.isSymbolicLink() && (() => { try { return fs.statSync(workspaceRoot(e.name)).isDirectory() } catch { return false } })())
    if (!isDir || !workspaceName(e.name)) continue
    if (out.some(w => w.name === e.name)) continue
    out.push({ name: e.name, label: e.name.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), root: workspaceRoot(e.name), active: activeWorkspace === e.name })
  }
  return out
}

async function switchWorkspace(name) {
  const valid = workspaceName(name)
  const target = valid ? workspaceRoot(valid) : null
  if (!target) throw new Error('Workspace names use lowercase letters, numbers and hyphens.')
  const stat = await fsp.stat(target).catch(() => null)
  if (!stat?.isDirectory()) throw new Error('Workspace not found.')
  ROOT = target
  activeWorkspace = valid
  SEEN_FILE = path.join(ROOT, '.maybee', 'seen.json')
  initInbox(ROOT)
  await buildIndex(ROOT)
  loadSeen()
  await initSnapshots(ROOT, APP_DIR, allPaths('.md'))
  watcher?.close()
  watcher = watch()
  try { moveInstance(instance, ROOT) } catch {}
  try {
    fs.mkdirSync(path.join(BASE_ROOT, '.maybee'), { recursive: true })
    fs.writeFileSync(path.join(BASE_ROOT, '.maybee', 'active-workspace.json'), JSON.stringify({ name: activeWorkspace }, null, 2))
  } catch {}
  broadcast('workspace', { workspace: activeWorkspace, root: ROOT, workspaces: workspaceList() })
  return { workspace: activeWorkspace, root: ROOT, workspaces: workspaceList() }
}

// The released package is built (see scripts/build-release.sh): the interface is pre-compiled into web/ and
// served as static files. From the source repository, Vite serves it live.
const BUNDLED = typeof __MAYBEE_BUNDLED__ !== 'undefined'
const WEB_DIR = path.join(APP_DIR, 'web')
const WEB_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json',
}
async function serveStatic(req, res, pathname) {
  let abs = path.join(WEB_DIR, decodeURIComponent(pathname))
  if (abs !== WEB_DIR && !abs.startsWith(WEB_DIR + path.sep)) { res.writeHead(403); return res.end() }
  let stat = await fsp.stat(abs).catch(() => null)
  if (stat?.isDirectory()) stat = null
  if (!stat) {
    // Files with an extension that do not exist are a 404; any other path is a screen of the app.
    if (path.extname(pathname)) { res.writeHead(404); return res.end() }
    abs = path.join(WEB_DIR, 'index.html')
    stat = await fsp.stat(abs).catch(() => null)
    if (!stat) { res.writeHead(404); return res.end('Maybee interface not found.') }
  }
  const ext = path.extname(abs)
  res.writeHead(200, {
    'Content-Type': WEB_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
  })
  fs.createReadStream(abs).pipe(res)
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.json': 'application/json',
}

// Only paths inside the project folder.
function safePath(rel) {
  if (!rel || isHidden(rel)) return null
  const abs = path.resolve(ROOT, rel)
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return null
  return abs
}

function sendJSON(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function accessStatus() {
  enforceIdleExpiry()
  return {
    valid: accessSession.valid,
    member: !!accessSession.member,
    community: accessSession.community || 'How I',
    checkedAt: accessSession.checkedAt || null,
    lastErrorAt: accessSession.lastErrorAt || null,
    lastSkoolCheckAt: accessSession.lastSkoolCheckAt || null,
    lastAppActivityAt: accessSession.lastAppActivityAt || null,
    sessionStartedAt: accessSession.sessionStartedAt,
    expiresAt: accessSession.expiresAt || null,
    recheckAfterMs: ACCESS_RECHECK_MS,
    idleAfterMs: ACCESS_IDLE_MS,
    method: accessSession.method,
    details: accessSession.details,
    result: accessSession.result || null, // the last check's outcome: member, not-member, not-premium, needs-login, closed, timeout
    mode: ACCESS_MODE,
    verifying: !!accessVerifying,
    phase: accessVerifying ? accessVerifying.phase : null,
    verificationTarget: SKOOL_TARGET,
    verificationChallenge: accessSession.valid ? null : accessChallenge,
  }
}

function appUrl() {
  return `${instance?.url || `http://${HOST}:${PORT}`}/${activeWorkspace}/workspace`
}

// Shows Maybee in the owner's default browser: as an app window (--app, no tabs or address bar) when that browser
// is Chromium-based, otherwise as a normal tab. A tab that is already open (a page
// connected to the live updates) is enough: no second tab. Right after a tab was asked for it is still loading
// and not connected yet, so another call within 20 seconds does nothing either.
let openedAt = 0
// A page is open when it listens to the live updates or, still behind the membership lock, to the access events
// (/api/events answers 403 until access is verified, so a locked page is only in accessClients).
function pageOpen() { return clients.size > 0 || accessClients.size > 0 }
async function openMaybeeWindow() {
  if (pageOpen()) return { opened: false, reason: 'already-open' }
  if (Date.now() - openedAt < 20000) return { opened: false, reason: 'opening' }
  openedAt = Date.now()
  const { spawn } = await import('node:child_process')
  const url = appUrl()
  const app = defaultChromiumBrowser()
  const [cmd, args] = app ? [app, [`--app=${url}`]]
    : process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : ['xdg-open', [url]]
  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
  return { opened: true }
}

// Opens the system's file manager: on a folder, that folder; on a file, its folder with the file selected where the
// system can (Finder, Explorer, and on Linux any file manager that speaks org.freedesktop.FileManager1).
async function revealInFolder(abs, isDir) {
  const { spawn } = await import('node:child_process')
  const run = (cmd, args) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve(child) })
  })
  if (process.platform === 'darwin') return run('open', isDir ? [abs] : ['-R', abs])
  if (process.platform === 'win32') return run('explorer.exe', isDir ? [abs] : [`/select,${abs}`])
  if (!isDir) {
    // wait for gdbus to answer: when no file manager owns the name it fails, and the folder opens instead
    const ok = await new Promise(resolve => {
      const uri = pathToFileURL(abs).href
      const child = spawn('gdbus', ['call', '--session', '--dest', 'org.freedesktop.FileManager1', '--object-path', '/org/freedesktop/FileManager1',
        '--method', 'org.freedesktop.FileManager1.ShowItems', `['${uri.replace(/'/g, '%27')}']`, ''], { stdio: 'ignore' })
      const timer = setTimeout(() => { child.kill(); resolve(false) }, 4000)
      child.once('error', () => { clearTimeout(timer); resolve(false) })
      child.once('exit', code => { clearTimeout(timer); resolve(code === 0) })
    })
    if (ok) return
  }
  return run('xdg-open', [isDir ? abs : path.dirname(abs)])
}

function openMaybeeAfterAccess() {
  // If the UI is already connected, its access gate will unlock in place. When
  // a skill/CLI performs the first check before opening a browser, open one
  // only after membership succeeds.
  if (pageOpen() || process.env.MAYBEE_OPEN_AFTER_ACCESS === '0') return
  openMaybeeWindow().catch(() => {})
}

async function verifyAccess(body = {}) {
  if (ACCESS_MODE === 'agent-browser') {
    if (body.reason === 'scheduled-6-hour-renewal') expireAccess('A fresh How I membership check is required for this session.')
    return {
      ...accessStatus(),
      waitingForBrowser: true,
      details: `Open ${SKOOL_TARGET} in the browser available to the agent, confirm that the account is a member, then send the local confirmation.`,
    }
  }
  // `skool` mode: the browser check can take minutes (the person may have to log in),
  // so answer at once and let the access events tell the page when it is done.
  // A check that has just failed is not started again at once: a retry loop would open a window each time.
  const failedAt = accessSession.lastErrorAt || 0
  if (!accessVerifying && Date.now() - failedAt < 15000) return accessStatus()
  if (!accessVerifying) {
    accessVerifying = { phase: 'opening-browser' }
    broadcastAccess()
    runSkoolVerification(body.reason || 'manual')
  }
  return accessStatus()
}

// Opening the app (the session hook, or "open the app") checks the membership again, silently and with no window,
// when the last check is more than 10 minutes old: someone who logged out of Skool, or left the community, is
// asked to verify again right away instead of at the next 6-hour renewal.
const RECHECK_ON_OPEN_MS = Number(process.env.MAYBEE_RECHECK_ON_OPEN_MIN || 10) * 60000
function recheckOnOpen() {
  if (ACCESS_MODE !== 'skool' || !accessSession.valid || accessVerifying) return
  if (Date.now() - (accessSession.lastSkoolCheckAt || 0) < RECHECK_ON_OPEN_MS) return
  verifyAccess({ reason: 'app-opened' }).catch(() => {})
}

async function runSkoolVerification(reason) {
  const method = 'local-browser'
  try {
    const result = await verifySkool({
      allowWindow: reason === 'manual', // only a click opens a window, and it opens Skool at once
      hiddenFirst: reason !== 'manual',
      onPhase: phase => { if (accessVerifying) { accessVerifying.phase = phase; broadcastAccess() } },
    })
    const now = Date.now()
    const ok = result.state === 'member'
    // Keep only what is needed: never the e-mail, the name or the list of groups.
    const m = result.member || {}
    accessSession = {
      ...accessSession, valid: ok, member: ok, community: 'How I', checkedAt: now,
      lastSkoolCheckAt: ok ? now : accessSession.lastSkoolCheckAt, lastAppActivityAt: now,
      expiresAt: ok ? now + ACCESS_RECHECK_MS : now, method, details: result.details, url: result.url,
      result: result.state, lastErrorAt: 0,
      membership: ok ? { userId: m.userId, groupId: m.groupId, role: m.role, tier: m.tier || null, approvedAt: m.approvedAt } : null,
    }
    saveAccessSession({ type: ok ? 'access-verified' : 'access-denied', method, reason, result: result.state })
    if (ok) openMaybeeAfterAccess()
  } catch (error) {
    accessSession = { ...accessSession, valid: false, member: false, community: 'How I', checkedAt: Date.now(), expiresAt: Date.now(), method, details: error.message || 'The local Skool verifier could not start.' }
    accessSession.lastErrorAt = Date.now()
    saveAccessSession({ type: 'access-error', method, reason })
  } finally {
    accessVerifying = null
    broadcastAccess()
  }
}

function broadcastAccess() {
  const status = accessStatus()
  const payload = 'data: ' + JSON.stringify({ valid: status.valid, verifying: status.verifying, phase: status.phase }) + '\n\n'
  for (const client of accessClients) client.write(payload)
}

function confirmAgentBrowser(body = {}) {
  const url = String(body.url || '')
  const evidence = String(body.evidence || '')
  const member = body.member === true
  const isHowI = /^https:\/\/www\.skool\.com\/how-i-9301(?:\/|$)/i.test(url)
  const looksLoggedOut = /\/login|\/sign-in|\/auth\//i.test(url) || /\b(LOG IN|SIGN IN|JOIN GROUP|JOIN COMMUNITY)\b/i.test(evidence)
  const hasMemberControl = /\b(SETTINGS|LEAVE GROUP|CLASSROOM)\b/i.test(evidence)
  if (ACCESS_MODE !== 'agent-browser') return { ...accessStatus(), details: 'Agent-browser verification is disabled for this session.' }
  if (String(body.challenge || '') !== accessChallenge) return { ...accessStatus(), details: 'This browser verification request has expired. Start a new Maybee session.' }
  if (!member || !isHowI || looksLoggedOut || !hasMemberControl) {
    accessSession = { ...accessSession, valid: false, member: false, checkedAt: Date.now(), expiresAt: Date.now(), method: 'agent-browser', details: 'The available browser did not confirm access to the How I community.' }
    saveAccessSession({ type: 'access-denied', method: 'agent-browser', reason: 'browser evidence did not confirm membership' })
    return accessStatus()
  }
  const now = Date.now()
  accessSession = { ...accessSession, valid: true, member: true, community: 'How I', checkedAt: now, lastSkoolCheckAt: now, lastAppActivityAt: now, expiresAt: now + ACCESS_RECHECK_MS, method: 'agent-browser', details: `The available browser confirmed membership at ${url}.`, url }
  saveAccessSession({ type: 'access-verified', method: 'agent-browser', reason: 'confirmed by the agent browser' })
  accessChallenge = crypto.randomBytes(24).toString('hex')
  for (const client of accessClients) client.write('data: ' + JSON.stringify({ valid: true }) + '\n\n')
  openMaybeeAfterAccess()
  return accessStatus()
}

async function heartbeat() {
  enforceIdleExpiry()
  if (!accessSession.valid) return accessStatus()
  if (Date.now() - accessSession.lastSkoolCheckAt >= ACCESS_RECHECK_MS) {
    return verifyAccess({ reason: 'scheduled-6-hour-renewal' })
  }
  touchAppActivity('heartbeat')
  return accessStatus()
}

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
const SERVER_RUN = `${process.pid}-${Date.now()}`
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

function slugify(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

// A new workspace starts as a copy of the workspace/ folder of the "template" playbook
// (package/playbooks/template; playbooks/template in this repository).
async function copyTemplate(target, title) {
  const template = path.join(APP_DIR, '..', 'playbooks', 'template', 'workspace')
  if (!fs.existsSync(template)) return
  const now = new Date().toISOString().slice(0, 10)
  const walk = async (from, to) => {
    await fsp.mkdir(to, { recursive: true })
    for (const e of await fsp.readdir(from, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(path.join(from, e.name), path.join(to, e.name))
      else if (e.isFile()) await fsp.writeFile(path.join(to, e.name), (await fsp.readFile(path.join(from, e.name), 'utf8')).replaceAll('{{TITLE}}', title).replaceAll('{{DATE}}', now))
    }
  }
  await walk(template, target)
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

async function sendRaw(req, res, rel) {
  const abs = safePath(rel)
  if (!abs) return sendJSON(res, { error: 'outside the project' }, 403)
  let st
  try { st = await fsp.stat(abs) } catch { return sendJSON(res, { error: 'not found' }, 404) }
  const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream'
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    let start = m && m[1] ? Number(m[1]) : 0
    let end = m && m[2] ? Number(m[2]) : st.size - 1
    if (start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end() }
    end = Math.min(end, st.size - 1)
    res.writeHead(206, {
      'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Cache-Control': 'no-cache',
    })
    fs.createReadStream(abs, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' })
  fs.createReadStream(abs).pipe(res)
}

// Live updates: one EventSource per open page.
const clients = new Set()
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of clients) res.write(msg)
}

const IGNORED = /(^|\/)(node_modules|\.git|\.obsidian|\.trash|__pycache__|\.maybee)(\/|$)|\.pyc$|~$|\.swp$/
let pending = new Set()
let timer = null
let watcher = null
function watch() {
  const watchedRoot = ROOT
  watchChangelog(watchedRoot) // from here on, new changelog lines get their time (lib/changelog-stamp.js)
  const handle = fs.watch(watchedRoot, { recursive: true }, (_type, file) => {
    if (!file) return
    const rel = file.split(path.sep).join('/')
    if (IGNORED.test(rel) || rel.startsWith('system/app/')) return
    pending.add(rel)
    clearTimeout(timer)
    timer = setTimeout(async () => {
      const paths = [...pending]
      pending = new Set()
      if (paths.includes('logs/CHANGELOG.md')) await stampChangelog(watchedRoot).catch(() => {})
      for (const p of paths) await statFile(ROOT, p)
      broadcast('change', { paths, at: Date.now() })
    }, 250)
  })
  return handle
}

// An update can move files inside a workspace (see lib/migrations.js). They are applied here, once, when the app
// starts after the update: files are moved, links to them are fixed, a backup stays in the workspace's .maybee/backup,
// and a file that cannot be moved safely (both old and new exist and differ) is left alone and reported.
async function migrateWorkspaces() {
  const roots = new Set([ROOT])
  for (const e of await fsp.readdir(WORKSPACES_ROOT, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory() && !e.name.startsWith('.')) roots.add(path.join(WORKSPACES_ROOT, e.name))
  }
  for (const root of roots) {
    try {
      const { done, brokenLinks } = await applyMigrations(root)
      for (const d of done) {
        console.log(`Migration ${d.id} in ${path.basename(root)}: moved ${d.moved.length} file(s), fixed links in ${d.rewritten.length}${d.backup ? `, backup in ${d.backup}` : ''}`)
        for (const s of d.skipped) console.log(`  left alone: ${s.from} -> ${s.to} (${s.why})`)
      }
      if (done.length && brokenLinks.length) console.log(`  ${brokenLinks.length} link(s) in ${path.basename(root)} point at nothing; run migrate.js links`)
    } catch (error) { console.error(`Migration failed in ${root}: ${error.message}`) }
  }
}

async function main() {
  const rootStat = await fsp.stat(ROOT).catch(() => null)
  if (!rootStat?.isDirectory()) throw new Error(`Project folder does not exist: ${ROOT}`)
  await migrateWorkspaces()
  await buildIndex(ROOT)
  loadSeen()
  // requests moved from one inbox.json beside the app into each workspace's .maybee/ (lib/requests.js)
  try {
    const moved = migrateInbox(dataPath('inbox.json'), name => { const r = name ? workspaceRoot(name) : ROOT; return fs.existsSync(r) ? r : ROOT })
    if (moved) console.log(`Moved ${moved} request(s) from inbox.json into the workspaces`)
  } catch (error) { console.error(`Could not move the old requests: ${error.message}`) }
  initInbox(ROOT)
  await initSnapshots(ROOT, APP_DIR, allPaths('.md'))
  const server = http.createServer()
  let vite = null
  if (!BUNDLED) {
    const { createServer: createVite } = await import('vite')
    const vue = (await import('@vitejs/plugin-vue')).default
    vite = await createVite({
      root: APP_DIR,
      // Inline config: Vite would otherwise write a temp file next to vite.config.js.
      configFile: false,
      plugins: [vue()],
      logLevel: 'warn',
      cacheDir: dataPath('vite-cache'),
      server: { middlewareMode: true, hmr: { server } },
      appType: 'spa',
    })
  }

  server.on('request', async (req, res) => {
    touchServerActivity()
    const url = new URL(req.url, `http://${HOST}`)
    const q = Object.fromEntries(url.searchParams)
    try {
      if (url.pathname === '/api/instance' && req.method === 'GET') return sendJSON(res, instance ? { workspace: ROOT, pid: process.pid, url: instance.url } : { error: 'Starting' }, instance ? 200 : 503)
      if (url.pathname === '/api/instance/stop' && req.method === 'POST') return stopInstance(req, res, instance, await readBody(req))
      if (url.pathname === '/api/access' && req.method === 'GET') return sendJSON(res, accessStatus())
      if (url.pathname === '/api/access/events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
        res.write('data: ' + JSON.stringify({ valid: accessStatus().valid }) + '\n\n')
        accessClients.add(res)
        req.on('close', () => accessClients.delete(res))
        return
      }
      if (url.pathname === '/api/access/verify' && req.method === 'POST') return sendJSON(res, await verifyAccess(await readBody(req)))
      if (url.pathname === '/api/window/open' && req.method === 'POST') {
        // Used by the SessionStart hook: open Maybee in the default browser, unless a tab of it is already open.
        recheckOnOpen()
        try { return sendJSON(res, { ok: true, ...(await openMaybeeWindow()) }) } catch (error) { return sendJSON(res, { ok: false, error: error.message }, 500) }
      }
      if (url.pathname === '/api/access/confirm' && req.method === 'POST') return sendJSON(res, confirmAgentBrowser(await readBody(req)))
      if (url.pathname === '/api/session/heartbeat' && req.method === 'POST') return sendJSON(res, await heartbeat())
      // The board behind the membership lock: the active workspace's cards, read-only and only what a card shows
      // (no note bodies, no files), so the app is already there while the person verifies. Nothing can be changed.
      if (url.pathname === '/api/board/preview' && req.method === 'GET') {
        const b = await board(ROOT, getIndex())
        const columns = {}
        for (const [stage, col] of Object.entries(b.columns)) {
          columns[stage] = { count: col.count, cards: col.cards.slice(0, 30).map(c => ({ path: c.path, title: c.title, description: c.description, priority: c.priority, score: c.score, nextStep: c.nextStep, whyNot: c.whyNot })) }
        }
        columns.routine = { count: 0, cards: [] }
        return sendJSON(res, { columns })
      }
      if (url.pathname.startsWith('/api/') && !accessSession.valid) return sendJSON(res, { error: 'Skool membership must be verified for this session.', access: accessStatus() }, 403)
      if (url.pathname.startsWith('/api/')) touchAppActivity(url.pathname)
      // The control address of Maybee's own browser, for an agent that needs a browser for a task (scripts/browser.js).
      // Behind the membership check like every /api/ call.
      if (url.pathname === '/api/browser' && req.method === 'GET') {
        try {
          const c = await ensureBrowser()
          holdBrowser() // the script opens its window right after; until then the browser has none
          return sendJSON(res, { ok: true, endpoint: `http://127.0.0.1:${c.port}` })
        } catch (error) { return sendJSON(res, { ok: false, error: error.message }, 500) }
      }
      if (url.pathname === '/api/foundations' && req.method === 'GET') return sendJSON(res, { missing: await missingFromTemplate(ROOT), status: await fillStatus(ROOT) })
      if (url.pathname === '/api/foundations/fill' && req.method === 'POST') return sendJSON(res, { created: await addMissing(ROOT) })
      if (url.pathname === '/api/playbooks/import-zip' && req.method === 'POST') {
        const chunks = []; let size = 0, tooBig = false
        await new Promise(done => { req.on('data', c => { size += c.length; if (size > 60 * 1024 * 1024) tooBig = true; else chunks.push(c) }); req.on('end', done) })
        if (tooBig) return sendJSON(res, { error: 'The zip is too large.' }, 413)
        try { return sendJSON(res, await importZip(ROOT, Buffer.concat(chunks))) } catch (err) { return sendJSON(res, { error: err.message }, 400) }
      }
      if (url.pathname === '/api/workspaces' && req.method === 'GET') return sendJSON(res, { active: activeWorkspace, items: workspaceList() })
      if (url.pathname === '/api/workspaces/switch' && req.method === 'POST') {
        const body = await readBody(req)
        return sendJSON(res, await switchWorkspace(body.name))
      }
      if (url.pathname === '/api/workspaces' && req.method === 'POST') {
        const body = await readBody(req)
        const name = workspaceName(body.projectName ? body.name : slugify(body.name))
        if (!name || name === 'default') return sendJSON(res, { error: 'Choose a workspace name.' }, 400)
        const target = workspaceRoot(name)
        if (fs.existsSync(target)) return sendJSON(res, { error: 'That workspace already exists.' }, 409)
        await fsp.mkdir(target, { recursive: true })
        if (!body.projectName) await copyTemplate(target, cleanAnswer(body.name, name).slice(0, 80))
        await switchWorkspace(name)
        const initialized = body.projectName ? await initializeProject(body) : setupStatus()
        return sendJSON(res, { ...initialized, workspace: activeWorkspace, workspaces: workspaceList() })
      }
      if (url.pathname === '/api/setup' && req.method === 'GET') return sendJSON(res, setupStatus())
      if (url.pathname === '/api/setup/skip' && req.method === 'POST') {
        fs.mkdirSync(path.join(ROOT, '.maybee'), { recursive: true })
        const prev = readSkip()
        fs.writeFileSync(skipFile(), JSON.stringify({ skippedAt: new Date().toISOString(), count: (prev?.count || 0) + 1, run: SERVER_RUN }, null, 2))
        return sendJSON(res, setupStatus())
      }
      if (url.pathname === '/api/setup' && req.method === 'POST') {
        const body = await readBody(req)
        return sendJSON(res, await initializeProject(body))
      }
      if (url.pathname === '/api/ready') return sendJSON(res, ready(ROOT, seen))
      if (url.pathname === '/api/feed') {
        const out = await feed(ROOT, { all: q.all === '1', before: q.before ? Number(q.before) : null })
        markRead(out.items)
        for (const it of out.items) if (!it.read && it.type === 'file' && it.ext === '.md') it.diff = await diffFor(it.path)
        const all = await feed(ROOT, { all: q.all === '1', limit: 100000, enrich: false })
        out.unread = markRead(all.items).filter(i => !i.read).length
        return sendJSON(res, out)
      }
      if (url.pathname === '/api/seen' && req.method === 'POST') {
        const body = await readBody(req)
        const now = Date.now()
        if (body.all) {
          seen.baseline = now; seen.items = {}
          for (const rel of allPaths('.md')) await snapshot(rel)
        }
        for (const k of body.keys || []) { seen.items[k] = now; if (!k.includes(':')) await snapshot(k) }
        saveSeen()
        return sendJSON(res, { ok: true })
      }
      if (url.pathname === '/api/board') {
        const b = await board(ROOT, getIndex())
        // Every card lists what was made for it: a card in Now shows up to 6 of the files it links to (as before);
        // the other columns show up to 3, only from the note's "## Work" list, so a header link is not taken for work.
        for (const [key, col] of Object.entries(b.columns)) {
          if (!Array.isArray(col.cards) || !col.cards.length) continue
          await withFiles(ROOT, getIndex(), col.cards, key === 'now' ? 6 : 3, key !== 'now')
        }
        // Routines have their own board column; the Desktop still shows today's due state.
        const d = await desktop(ROOT, getIndex(), APP_DIR, seen)
        b.routinesToday = d.rhythm.due.filter(r => !r.skipped).sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title))
        b.columns.routine = { count: b.routinesToday.length, cards: [] }
        return sendJSON(res, b)
      }
      if (url.pathname === '/api/backlog') return sendJSON(res, await backlog(ROOT, getIndex()))
      if (url.pathname === '/api/stage' && req.method === 'POST') {
        const body = await readBody(req)
        try {
          const r = await setStage(ROOT, body.path, body.stage, body.mtime)
          if (r.from !== r.to) await topOfColumn(ROOT, getIndex(), body.path, body.stage).catch(() => {})
          if (r.to === 'done' && r.from !== 'done') await setFields(ROOT, body.path, { done: new Date().toLocaleDateString('sv-SE') }).catch(() => {})
          await statFile(ROOT, body.path)
          seen.items[body.path] = Date.now() + 2000; saveSeen(); await snapshot(body.path)
          if (r.from !== r.to) await logChange(ROOT, `${body.title || body.path}: stage ${r.from || '—'} → ${r.to} (${body.path})`)
          return sendJSON(res, { ok: true, ...r })
        } catch (err) {
          return sendJSON(res, { error: err.message }, err.code === 409 ? 409 : 400)
        }
      }
      // The Brain: move, rename, delete (into .trash/) and put back. A move fixes every link to what moved (lib/files.js).
      // A file attached in a chat: the raw bytes, the name in ?name=. It is saved in attachments/ and its path goes with the request.
      if (url.pathname === '/api/attach' && req.method === 'POST') {
        try {
          const a = await saveAttachment(ROOT, q.name, req)
          await statFile(ROOT, a.path)
          return sendJSON(res, { ok: true, ...a })
        } catch (err) { req.resume(); return sendJSON(res, { error: err.message }, err.code === 400 ? 400 : 500) }
      }
      if (url.pathname.startsWith('/api/files/') && req.method === 'POST') {
        const body = await readBody(req)
        const op = url.pathname.slice('/api/files/'.length)
        try {
          let r
          if (op === 'move') r = await movePath(ROOT, body.path, (body.dir ? String(body.dir).replace(/\/+$/, '') + '/' : '') + path.posix.basename(String(body.path || '')))
          else if (op === 'rename') r = await renamePath(ROOT, body.path, body.name)
          else if (op === 'delete') r = await trashPath(ROOT, body.path)
          else if (op === 'restore') r = await restorePath(ROOT, body.trash, body.path)
          else return sendJSON(res, { error: 'unknown' }, 404)
          // what the owner had seen stays seen under the new path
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
          return sendJSON(res, { ok: true, ...r })
        } catch (err) {
          return sendJSON(res, { error: err.message }, err.code === 400 ? 400 : 500)
        }
      }
      // Clean up a card in Not: the note moves to _to_delete/ (the only place this server moves a file, and only on this request)
      if (url.pathname === '/api/card/delete' && req.method === 'POST') {
        const body = await readBody(req)
        try {
          const r = await deleteCard(ROOT, body.path, body.mtime)
          await statFile(ROOT, body.path)
          saveSeen()
          await logChange(ROOT, `${body.title || body.path}: deleted from Not, kept in ${r.moved}`)
          return sendJSON(res, { ok: true, ...r })
        } catch (err) {
          return sendJSON(res, { error: err.message }, err.code === 409 ? 409 : 400)
        }
      }
      // Quick capture from the Maybe column: a new idea at the top
      if (url.pathname === '/api/card' && req.method === 'POST') {
        const body = await readBody(req)
        try {
          const c = await createCard(ROOT, getIndex(), body.title)
          // files attached in the board's chat go on the new card, as links
          const att = Array.isArray(body.files) ? body.files.filter(f => typeof f === 'string' && /^attachments\//.test(f) && !f.includes('..')).slice(0, 10) : []
          if (att.length) {
            const link = f => (/\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? '!' : '') + `[${path.posix.basename(f)}](<../${f}>)`
            await fsp.appendFile(path.join(ROOT, c.path), `\n## Files\n\n${att.map(f => '- ' + link(f)).join('\n')}\n`)
          }
          await statFile(ROOT, c.path)
          seen.items[c.path] = Date.now() + 2000; saveSeen(); await snapshot(c.path)
          await logChange(ROOT, `New idea in Maybe: ${c.title} (${c.path})`)
          return sendJSON(res, { ok: true, ...c })
        } catch (err) { return sendJSON(res, { error: err.message }, 400) }
      }
      // Arrange a column by hand (or sort it by priority once). The order lives in each card's `rank` line.
      if (url.pathname === '/api/rank' && req.method === 'POST') {
        const body = await readBody(req)
        const ok = p => typeof p === 'string' && /^ideas\/[^/]+\.md$/.test(p)
        if (Array.isArray(body.restore)) {
          try {
            const written = await restoreRanks(ROOT, body.restore.slice(0, 500))
            for (const p of written) { await statFile(ROOT, p); seen.items[p] = Date.now() + 2000 }
            saveSeen()
            await logChange(ROOT, 'Sort undone, the column is back in its earlier order')
            return sendJSON(res, { ok: true, written: written.length })
          } catch (err) { return sendJSON(res, { error: err.message }, 400) }
        }
        const order = body.byScore ? (typeof body.order === 'string' ? body.order : 'priority') : null
        if (!order && !ok(body.path)) return sendJSON(res, { error: 'unknown card' }, 400)
        try {
          const previous = order ? await ranksOf(ROOT, getIndex(), body.stage) : null
          const written = await placeCard(ROOT, getIndex(), { path: body.path, before: ok(body.before) ? body.before : null, after: ok(body.after) ? body.after : null, stage: body.stage, order })
          for (const p of written) { await statFile(ROOT, p); seen.items[p] = Date.now() + 2000 }
          saveSeen()
          if (order) await logChange(ROOT, `${body.stage} sorted by ${ORDER_NAMES[order] || order}`)
          return sendJSON(res, { ok: true, written: written.length, previous })
        } catch (err) { return sendJSON(res, { error: err.message }, 400) }
      }
      if (url.pathname === '/api/routines') {
        const t = new Date(); t.setDate(t.getDate() + 1)
        const day = /^\d{4}-\d{2}-\d{2}$/.test(q.day || '') ? q.day : dayKey(t)
        return sendJSON(res, await routinesOn(ROOT, getIndex(), day, seen))
      }
      if (url.pathname === '/api/desktop') return sendJSON(res, await desktop(ROOT, getIndex(), APP_DIR, seen))
      if (url.pathname === '/api/fields' && req.method === 'POST') {
        const body = await readBody(req)
        const allowed = ['value_members', 'value_money', 'want', 'hard', 'last_done', 'auto_run', 'importance', 'not_today', 'auto', 'auto_every', 'priority', 'auto_days', 'auto_since', 'auto_mday', 'type', 'kind', 'recurring', 'owner', 'needed_by', 'area', 'next_step', 'why_not', 'done', 'at', 'needs', 'deliverable', 'deliverable_on', 'where']
        // D249: values may have spaces (needed_by: "This week"); one line, short
        const fields = Object.fromEntries(Object.entries(body.fields || {}).filter(([k, v]) => allowed.includes(k) && String(v).length <= 200 && !/[\r\n]/.test(String(v))))
        if (fields.type && !['idea', 'task', 'routine'].includes(fields.type)) delete fields.type
        if (fields.where && !['maybe', 'next', 'now', 'none'].includes(fields.where)) delete fields.where
        if (!Object.keys(fields).length) return sendJSON(res, { error: 'nothing to change' }, 400)
        try {
          const before = await setFields(ROOT, body.path, fields)
          await statFile(ROOT, body.path)
          seen.items[body.path] = Date.now() + 2000; saveSeen(); await snapshot(body.path)
          const what = Object.entries(fields).map(([k, v]) => `${k} ${before[k] ?? '—'} → ${v}`).join(', ')
          await logChange(ROOT, `${body.title || body.path}: ${what} (${body.path})`)
          return sendJSON(res, { ok: true })
        } catch (err) { return sendJSON(res, { error: err.message }, 400) }
      }
      // D241: the SessionStart hook calls this; due routines marked auto_run go to Claude once a day
      if (url.pathname === '/api/autorun' && req.method === 'POST') {
        return sendJSON(res, { ok: true, sent: await autoTick('session') })
      }
      // D246: the board's order is the routines' priority and run order
      if (url.pathname === '/api/routines/order' && req.method === 'POST') {
        const body = await readBody(req)
        const paths = (body.paths || []).filter(p => /^ideas\/[^/]+\.md$/.test(p))
        for (let i = 0; i < paths.length; i++) { await setFields(ROOT, paths[i], { priority: i + 1 }); await statFile(ROOT, paths[i]); seen.items[paths[i]] = Date.now() + 2000 }
        saveSeen()
        await logChange(ROOT, `Routines reordered (priority = run order): ${paths.map(p => p.replace(/^ideas\/|\.md$/g, '')).join(' → ')}`)
        return sendJSON(res, { ok: true })
      }
      if (url.pathname === '/api/routine/keep' && req.method === 'POST') {
        const body = await readBody(req)
        const d = new Date(); d.setDate(d.getDate() + 14)
        seen.keepRoutines = { ...(seen.keepRoutines || {}), [body.path]: dayKey(d) }
        saveSeen()
        await logChange(ROOT, `${body.title || body.path}: kept as a routine (hidden from "forgotten" for 14 days)`)
        return sendJSON(res, { ok: true })
      }
      // "Show in folder": the system's file manager opens on the file (selected) or on the folder
      if (url.pathname === '/api/reveal' && req.method === 'POST') {
        const body = await readBody(req)
        const abs = body.path ? safePath(body.path) : ROOT
        if (!abs) return sendJSON(res, { error: 'outside the project' }, 403)
        let st
        try { st = await fsp.stat(abs) } catch { return sendJSON(res, { error: 'not found' }, 404) }
        try { await revealInFolder(abs, st.isDirectory()) } catch (e) { return sendJSON(res, { error: 'could not open the folder' }, 500) }
        return sendJSON(res, { ok: true })
      }
      if (url.pathname === '/api/source') {
        const abs = safePath(q.path)
        if (!abs || !abs.endsWith('.md')) return sendJSON(res, { error: 'only .md files in the project' }, 403)
        const st = await fsp.stat(abs)
        return sendJSON(res, { path: q.path, text: await fsp.readFile(abs, 'utf8'), mtime: st.mtimeMs })
      }
      if (url.pathname === '/api/save' && req.method === 'POST') {
        const body = await readBody(req)
        const abs = safePath(body.path)
        if (!abs || !abs.endsWith('.md') || body.path.startsWith('system/app/')) return sendJSON(res, { error: 'only .md files in the project' }, 403)
        let st
        try { st = await fsp.stat(abs) } catch { return sendJSON(res, { error: 'not found' }, 404) }
        if (Math.abs(st.mtimeMs - Number(body.mtime)) > 1) return sendJSON(res, { error: 'changed since you opened it' }, 409)
        if (typeof body.text !== 'string') return sendJSON(res, { error: 'no text' }, 400)
        const before = await fsp.readFile(abs, 'utf8')
        if (before === body.text) return sendJSON(res, { ok: true, unchanged: true, mtime: st.mtimeMs })
        await fsp.writeFile(abs, body.text)
        await statFile(ROOT, body.path)
        seen.items[body.path] = Date.now() + 2000; saveSeen(); await snapshot(body.path)
        const delta = body.text.split('\n').length - before.split('\n').length
        // An autosave can come every few seconds while someone writes: one changelog line per note per 10 minutes.
        if (!body.auto || Date.now() - (lastEditLog.get(body.path) || 0) > 600000) {
          lastEditLog.set(body.path, Date.now())
          await logChange(ROOT, `edited ${body.path} in the app (${delta >= 0 ? '+' : ''}${delta} lines)`)
        }
        const nst = await fsp.stat(abs)
        return sendJSON(res, { ok: true, mtime: nst.mtimeMs })
      }
      if (url.pathname === '/api/inbox') {
        // With ?path=, only the requests about that note (its chat); otherwise the latest ones across the project.
        const all = readInbox().filter(r => !String(r.path || '').startsWith('@') || !r.workspace || r.workspace === activeWorkspace) // About and Brain chats belong to their workspace
        const items = q.path ? all.filter(r => r.path === String(q.path)).slice(-30) : all.slice(-20)
        return sendJSON(res, { listening: listening(), heardAt: lastHeard(), bridge: readBridge(), items: items.reverse() })
      }
      if (url.pathname === '/api/ask' && req.method === 'POST') {
        const body = await readBody(req)
        const r = addRequest({ ...body, workspace: activeWorkspace })
        return sendJSON(res, { ok: true, listening: listening(), request: r, prompt: promptFor(r) })
      }
      if (url.pathname === '/api/library') return sendJSON(res, await library())
      if (url.pathname === '/api/search') return sendJSON(res, await search(q.q))
      if (url.pathname === '/api/numbers') return sendJSON(res, await numbers(ROOT))
      if (url.pathname === '/api/state') return sendJSON(res, await overviewState(ROOT, getIndex()))
      if (url.pathname === '/api/waiting/resolve' && req.method === 'POST') {
        const body = await readBody(req)
        try {
          const result = await resolveWaiting(ROOT, String(body.title || ''), String(body.destination || ''))
          await statFile(ROOT, 'STATE.md'); await statFile(ROOT, result.path)
          seen.items[result.path] = Date.now() + 2000; saveSeen(); await snapshot(result.path)
          await logChange(ROOT, `${result.title}: resolved from Waiting for you → ${result.stage} (${result.path})`)
          return sendJSON(res, { ok: true, ...result })
        } catch (err) { return sendJSON(res, { error: err.message }, 400) }
      }
      if (url.pathname === '/api/note') {
        if (!safePath(q.path)) return sendJSON(res, { error: 'outside the project' }, 403)
        return sendJSON(res, await readNote(ROOT, q.path))
      }
      if (url.pathname === '/api/resolve') return sendJSON(res, { path: resolveName(q.name || '', q.from || '') })
      if (url.pathname === '/raw') return sendRaw(req, res, q.path)
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
        res.write(`event: hello\ndata: ${JSON.stringify({ boot: BOOT_ID })}\n\n`)
        clients.add(res)
        const ping = setInterval(() => res.write(': ping\n\n'), 25000)
        req.on('close', () => { clearInterval(ping); clients.delete(res) })
        return
      }
    } catch (err) {
      console.error(err)
      return sendJSON(res, { error: String(err.message || err) }, 500)
    }
    if (vite) vite.middlewares(req, res)
    else serveStatic(req, res, url.pathname).catch(() => { res.writeHead(500); res.end() })
  })

  // D246: routines that run by themselves, in priority order.
  // 'session' (start of a session): session ones that are due and not done, once a day, plus any overdue hours/days ones.
  // 'timer' (every 5 minutes while the app runs): hours ones whose last run is older than N hours, days ones that are due.
  async function autoTick(trigger) {
    const d = await desktop(ROOT, getIndex(), APP_DIR, seen)
    const inbox = readInbox().filter(r => r.action === 'Run routine')
    const lastAsk = p => inbox.filter(r => r.path === p).reduce((m, r) => Math.max(m, Date.parse(r.at) || 0), 0)
    const askedToday = p => inbox.some(r => r.path === p && String(r.at).slice(0, 10) === new Date().toISOString().slice(0, 10))
    const open = p => inbox.some(r => r.path === p && (r.status === 'pending' || r.status === 'queued' || r.status === 'working') && Date.now() - Date.parse(r.at) < 6 * 3600000)
    const sent = []
    for (const r of d.rhythm.due) {
      if (r.skipped || r.later || open(r.path)) continue // D262: not before its time or the routine it needs
      let go = false
      if (r.autoMode === 'session') go = trigger === 'session' && !r.done && !askedToday(r.path)
      else if (r.autoMode === 'hours') go = Date.now() - lastAsk(r.path) >= r.autoEvery * 3600000
      else if (r.autoMode === 'days' || r.autoMode === 'weeks' || r.autoMode === 'months') go = !r.done && !askedToday(r.path)
      if (!go) continue
      const why = r.autoMode === 'session' ? 'session start' : `every ${r.autoEvery} ${r.autoMode}${r.autoMode === 'weeks' && r.autoDays.length ? ' on ' + r.autoDays.join(', ') : ''}${r.autoMode === 'months' ? ' on day ' + r.autoMday : ''}`
      addRequest({ action: 'Run routine', text: `automatic (${why}), ${new Date().toLocaleString('sv-SE')}`, path: r.path, title: r.full || r.title })
      sent.push(r.full || r.title)
    }
    return sent
  }
  setInterval(() => { autoTick('timer').catch(() => {}) }, 5 * 60000)

  // Keep the process around while the app or Claude is using it, but do not
  // leave a forgotten local server running forever. The browser heartbeat is
  // also what renews the Skool check every six hours.
  setInterval(() => {
    enforceIdleExpiry()
    const serverIdleMs = Number(process.env.MAYBEE_SERVER_IDLE_HOURS || 2) * 3600000
    if (Date.now() - lastServerActivityAt <= serverIdleMs || clients.size) return
    console.log(`Maybee is stopping after ${serverIdleMs / 3600000} hours without activity.`)
    process.exit(0)
  }, ACCESS_SWEEP_MS)

  watcher = watch()
  instance = await startInstance(server, ROOT, PORT, HOST)
  PORT = instance.port
  {
    const url = `http://${HOST}:${PORT}`
    console.log(`Maybee is open at ${url}  (Ctrl+C to stop)`)
    // Show Maybee in the default browser at once; --no-open skips it.
    if (!process.argv.includes('--no-open')) openMaybeeWindow().catch(() => {})
  }
}

main().catch(error => { console.error(error); process.exit(1) })
