// The hosted page's stand-in for server.js: the same /api/* answers, computed in the page by the same lib/*.js, on the
// workspace folder the owner connected (vfs.js). What needs the owner's machine itself (opening windows, the file
// manager, the agent's browser, starting a stopped agent) answers that it is not available here.
// Kept close to server.js on purpose, route by route, so the two can later share one handler.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { ROOT as BASE, onChange, fileBlob, mount, unmount, setHot } from './vfs.js'
import { buildIndex, feed, numbers, library, search, readNote, resolveName, statFile, isHidden, allPaths, getIndex } from '../lib/project.js'
import { board, backlog, setStage, deleteCard, logChange, createCard, placeCard, topOfColumn, restoreRanks, ranksOf, ORDER_NAMES } from '../lib/board.js'
import { desktop, setFields, dayKey, withFiles, routinesOn, overviewState, resolveWaiting } from '../lib/desktop.js'
import { initInbox, readInbox, addRequest, listening, lastHeard, promptFor } from '../lib/inbox.js'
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
  await mount(ROOT, true)
  setHot(['ideas', '.maybee/replies', '.maybee/requests'].map(d => path.join(ROOT, d)), ['STATE.md', 'logs/CHANGELOG.md', '.maybee/listening'].map(f => path.join(ROOT, f)))
  SEEN_FILE = path.join(ROOT, '.maybee', 'seen.json')
  await buildIndex(ROOT)
  loadSeen()
  initInbox(ROOT)
  await initSnapshots(ROOT, APP_DIR, allPaths('.md'))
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
    await mount(WORKSPACES, false)
    await mount(path.join(BASE, '.maybee'), false)
    await mount(path.join(BASE, '.maybee', 'data'), false)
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
  onChange(async abs => {
    const paths = abs.filter(p => p.startsWith(ROOT + '/')).map(p => p.slice(ROOT.length + 1))
    for (const fn of relListeners) try { fn(paths) } catch {}
    const visible = paths.filter(p => !IGNORED.test(p))
    if (visible.includes('logs/CHANGELOG.md')) await stampChangelog(ROOT).catch(() => {})
    for (const p of visible) await statFile(ROOT, p)
    if (visible.length) broadcast('change', { paths: visible, at: Date.now() })
  })
}

// ---------- helpers ----------
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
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
    if (pathname === '/api/reveal') return notHere('Show in folder')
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
      if (b.projectName) return notHere('Creating a workspace from the first-run chat')
      const name = validName(slugify(b.name))
      if (!name || name === 'default') return json({ error: 'Choose a workspace name.' }, 400)
      if (fs.existsSync(workspaceRoot(name))) return json({ error: 'That workspace already exists.' }, 409)
      copyTemplate(workspaceRoot(name), String(b.name || name).trim().slice(0, 80))
      await switchWorkspace(name)
      return json({ root: ROOT, initialized: true, needsOnboarding: false, workspace: WORKSPACE, workspaces: workspaceList() })
    }
    if (pathname === '/api/setup' && method === 'GET') {
      const has = rel => fs.existsSync(path.join(ROOT, rel))
      return json({ root: ROOT, initialized: has('PROJECT.md') && has('STATE.md'), needsOnboarding: false, onboarded: has('.maybee/onboarded.json'), skipped: true, hasProject: has('PROJECT.md'), hasState: has('STATE.md'), directories: [] })
    }
    if (pathname === '/api/setup/skip' || pathname === '/api/setup') return notHere('The first-run chat')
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
    if (pathname === '/api/autorun') return json({ ok: true, sent: [] })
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
      const all = readInbox()
      const items = q.path ? all.filter(r => r.path === String(q.path)).slice(-30) : all.slice(-20)
      return json({ listening: listening(), heardAt: lastHeard(), bridge: null, items: items.reverse() })
    }
    if (pathname === '/api/ask' && method === 'POST') {
      const b = await body()
      const r = addRequest({ ...b, workspace: WORKSPACE })
      return json({ ok: true, listening: listening(), request: r, prompt: promptFor(r) })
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
