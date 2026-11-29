// Requests between the app and the agent, kept as files inside the workspace so any client that can reach the folder
// can use them: the local server, the hosted page (through the browser's File System Access API) and the agent's scripts.
//   .maybee/requests/<id>.json   written once by the app (the request)
//   .maybee/replies/<id>.json    written by the agent (queued, working, done, the reply, outputs)
//   .maybee/listening            touched by the listener every 2 seconds
// One writer per file, so the page and the agent never overwrite each other.
import fs from 'node:fs'
import path from 'node:path'

const KEEP = 200
export const channelDir = root => path.join(root, '.maybee')
const requestsDir = root => path.join(channelDir(root), 'requests')
const repliesDir = root => path.join(channelDir(root), 'replies')
export const heartbeatFile = root => path.join(channelDir(root), 'listening')

// The channel folder never travels with a synced or versioned workspace.
function ensure(root) {
  for (const d of [requestsDir(root), repliesDir(root)]) fs.mkdirSync(d, { recursive: true })
  const ignore = path.join(channelDir(root), '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# Written by Maybee: requests, replies and app state stay on this machine.\n*\n')
}

const readJSON = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
// Written to a temporary name and renamed, so a reader (the page polls the folder) never sees half a file.
function writeJSON(file, data) {
  const tmp = `${file}.${Date.now().toString(36)}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1))
  fs.renameSync(tmp, file)
}
const ids = dir => { try { return fs.readdirSync(dir).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)) } catch { return [] } }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 4)

// Every request with its reply merged in, oldest first.
export function listRequests(root) {
  const out = []
  for (const id of ids(requestsDir(root))) {
    const req = readJSON(path.join(requestsDir(root), id + '.json'))
    if (!req) continue
    const rep = readJSON(path.join(repliesDir(root), id + '.json'))
    out.push({ status: 'pending', reply: null, ...req, ...(rep || {}), id })
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-KEEP)
}

export function getRequest(root, id) {
  return listRequests(root).find(r => r.id === id) || null
}

// The app's side: a new request.
export function addRequest(root, fields) {
  ensure(root)
  const req = { id: fields.id || newId(), at: fields.at || new Date().toISOString(), ...fields }
  delete req.status; delete req.reply
  writeJSON(path.join(requestsDir(root), req.id + '.json'), req)
  if (fields.status && fields.status !== 'pending') updateRequest(root, req.id, { status: fields.status })
  return { status: 'pending', reply: null, ...req, ...(fields.status ? { status: fields.status } : {}) }
}

// The agent's side: status, reply, outputs. Fields are merged into what the reply file already says.
export function updateRequest(root, id, fields) {
  if (!fs.existsSync(path.join(requestsDir(root), id + '.json'))) return null
  ensure(root)
  const file = path.join(repliesDir(root), id + '.json')
  const next = { ...(readJSON(file) || {}), ...fields }
  writeJSON(file, next)
  return { ...getRequest(root, id) }
}

// The app's side: changes a request it wrote (a request held until the membership is checked, then let go).
// `undefined` removes a field.
export function rewriteRequest(root, id, fields) {
  const file = path.join(requestsDir(root), id + '.json')
  const req = readJSON(file)
  if (!req) return null
  const next = { ...req, ...fields }
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
  writeJSON(file, next)
  return next
}

// `info` says which agent and session is listening ({ agent, session }), for the membership check (lib/membership.js).
export function touchHeartbeat(root, info = null) {
  fs.mkdirSync(channelDir(root), { recursive: true })
  fs.writeFileSync(heartbeatFile(root), info ? JSON.stringify({ at: Date.now(), ...info }) : String(Date.now()))
}
// What the listener said about itself: { agent, session }, or {} (an older listener wrote only the time).
export function listenerInfo(root) {
  try { const v = JSON.parse(fs.readFileSync(heartbeatFile(root), 'utf8')); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
// A listener is there when it touched the heartbeat in the last 20 seconds.
export function lastHeard(root) { try { return fs.statSync(heartbeatFile(root)).mtimeMs } catch { return null } }
export function listening(root) { const t = lastHeard(root); return !!t && Date.now() - t < 20000 }

// Before this channel, requests lived in one inbox.json beside the app, for every workspace. Moves them (done ones too,
// so each card keeps its chat) into the workspace each belongs to, once, and renames the old file.
export function migrateInbox(oldFile, rootFor) {
  let list
  try { list = JSON.parse(fs.readFileSync(oldFile, 'utf8')) } catch { return 0 }
  let moved = 0
  for (const r of Array.isArray(list) ? list : []) {
    const root = rootFor(r.workspace)
    if (!root || !r.id) continue
    if (fs.existsSync(path.join(requestsDir(root), r.id + '.json'))) continue
    const { status, reply, doneAt, startedAt, changed, outputs, ...req } = r
    addRequest(root, req)
    const rep = Object.fromEntries(Object.entries({ status, reply, doneAt, startedAt, changed, outputs }).filter(([, v]) => v !== undefined && v !== null))
    if (Object.keys(rep).length) updateRequest(root, r.id, rep)
    moved++
  }
  fs.renameSync(oldFile, oldFile + '.migrated')
  return moved
}
