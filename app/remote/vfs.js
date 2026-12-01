// The connected folder, mirrored in memory so the server's own code (lib/*.js, written for Node's fs) can run in the page.
// The browser's File System Access API is async only, while lib/ also reads synchronously, so:
//  - only what is mounted is read into memory: the active workspace in full (images and videos only when shown), and a
//    few files of the project's own folders; nothing else of the folder (never .maybee/package or its backups);
//  - reads come from memory; writes change memory at once and go to disk right after, one at a time, in order;
//  - mounted places are checked for changes made outside (the agent): the busy ones every 1.5 s (setHot), all of them
//    every 20 s and when the tab comes back.
// The folder is either a Maybee project (workspaces/ and .maybee/ inside) or a single workspace.
export const ROOT = '/p'

const TEXT = /\.(md|markdown|json|txt|ya?ml|csv|tsv|html?|css|m?js|cjs|ts|sh|py|toml|xml|svg|log|gitignore)$|(^|\/)[^./]+$/i
const SKIP = new Set(['node_modules', '.git', '.obsidian', '__pycache__'])
// What only this page needs and may lose: never written to disk.
const VOLATILE = [ROOT + '/.maybee/data/snapshots/', ROOT + '/.maybee/data/tmp/']

let rootHandle = null
const files = new Map() // abs -> { text?, bytes?, handle?, mtime, size, disk }   disk = lastModified seen on disk
const dirs = new Map()  // abs -> Set(child names)
const listeners = new Set()
export const onChange = fn => listeners.add(fn)

// ---------- paths ----------
const clean = p => {
  const out = []
  for (const seg of String(p).split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop(); else out.push(seg)
  }
  return '/' + out.join('/')
}
// Only the connected folder exists here: anything outside it is refused, never mapped into it.
const norm = p => {
  const a = clean(p)
  if (a !== ROOT && !a.startsWith(ROOT + '/') && a !== '/') throw err('EACCES', 'outside the connected folder', p)
  return a
}
const parent = p => p.slice(0, p.lastIndexOf('/')) || '/'
const base = p => p.slice(p.lastIndexOf('/') + 1)
const rel = abs => abs === ROOT ? '' : abs.slice(ROOT.length + 1)
const volatile = abs => VOLATILE.some(v => abs.startsWith(v))

function err(code, op, p) {
  const e = new Error(`${code}: ${code === 'ENOENT' ? 'no such file or directory' : code === 'EEXIST' ? 'file already exists' : code === 'EISDIR' ? 'illegal operation on a directory' : 'operation failed'}, ${op} '${p}'`)
  e.code = code
  return e
}

function addDir(abs) {
  abs = clean(abs)
  if (dirs.has(abs)) return
  dirs.set(abs, new Set())
  if (abs !== '/') { addDir(parent(abs)); dirs.get(parent(abs)).add(base(abs)) }
}
function linkFile(abs) { addDir(parent(abs)); dirs.get(parent(abs)).add(base(abs)) }
function unlink(abs) { dirs.get(parent(abs))?.delete(base(abs)) }

// ---------- loading ----------
// The slowest files of a first read, to tell a slow disk or a synced folder (iCloud, Google Drive, Dropbox) apart.
export const slow = {
  list: [], dirs: 0, files: 0, titles: [], // files read so far and the ideas' titles (for the game while a first opening is slow)
  note(p, ms, size) { this.list.push([p, Math.round(ms), size]); this.list.sort((a, b) => b[1] - a[1]); this.list.length = Math.min(this.list.length, 5) },
}
// quiet: a first read (nothing "changed" then). checking: a copy from the browser is being checked against the disk; a file
// that changed on disk since that copy wins over an edit made meanwhile (still held, not written yet).
async function walk(handle, abs, recursive, seen, quiet = false, checking = false) {
  slow.dirs++
  addDir(abs)
  const tasks = []
  for await (const [name, child] of handle.entries()) {
    if (name.endsWith('.crswap') || name.endsWith('.tmp')) continue // Chrome's own temporary file while saving; our renames
    const p = abs + '/' + name
    if (p === CACHE_DIR) continue // the page's own copy of the folder (below): never read as part of the workspace
    if (child.kind === 'directory') {
      if (SKIP.has(name) || volatile(p + '/')) continue
      addDir(p)
      if (recursive) tasks.push(walk(child, p, true, seen, quiet, checking))
      continue
    }
    seen?.add(p)
    const known = files.get(p)
    tasks.push((async () => {
      try {
        const t0 = performance.now()
        const f = await child.getFile()
        if (known && (known.disk === f.lastModified && known.size === f.size)) { known.handle ||= child; return }
        if (pendingPaths.has(p)) {
          if (!(checking && known)) return // our own write is on its way
          dropPending(p) // changed on disk since the copy: the disk wins over the held edit
        }
        const entry = { handle: child, mtime: f.lastModified, size: f.size, disk: f.lastModified }
        if (TEXT.test(p) && f.size < 5 * 1024 * 1024) entry.text = await f.text()
        slow.note(rel(p), performance.now() - t0, f.size)
        slow.files++
        if (entry.text && p.includes('/ideas/') && slow.titles.length < 200) { const m = /^title:\s*"?(.+?)"?\s*$/m.exec(entry.text); if (m) slow.titles.push(m[1]) }
        files.set(p, entry)
        linkFile(p)
        if (known || !quiet) changed.add(p)
      } catch {}
    })())
  }
  await Promise.all(tasks)
}

const changed = new Set()
const mounts = new Map() // abs dir -> recursive?
let hot = { dirs: [], files: [] }

// ---------- a copy of each place in the browser (IndexedDB), to open at once ----------
// A place opened with { cache: true } shows its last copy right away, then is checked against the disk in the background:
// what changed there is announced like any change, and the page's own writes wait until the check is done, so an old copy
// never overwrites a file the agent changed while Maybee was closed.
const CACHE_DB = 'maybee-cache'
const cached = new Set() // places kept in the browser
const checks = new Set() // checks of a copy still running
function cacheStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(CACHE_DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('places')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('places', mode)
      const req = fn(tx.objectStore('places'))
      tx.oncomplete = () => { db.close(); resolve(req && req.result) }
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}
const cacheKey = (abs, recursive) => rootHandle.name + '|' + abs + (recursive ? '|all' : '|top')
async function readCache(abs, recursive) {
  try {
    const c = await cacheStore('readonly', s => s.get(cacheKey(abs, recursive)))
    if (c && c.v === 1 && c.recursive === recursive && await c.root.isSameEntry(rootHandle)) return c
  } catch {}
  // no copy in this browser (another browser or computer, or Chrome's data cleared): the folder's own copy
  const own = await folderCopy()
  const c = own && own.places && own.places[placeKey(abs, recursive)]
  return c && c.recursive === recursive ? c : null
}

// ---------- the folder's own copy: .maybee/data/cache/ ----------
// The same copy, kept in the folder by the page, so any browser opens the board by reading a few files instead of every
// card. The Markdown files stay the truth: the copy is checked by each file's date and size, and only what changed is read.
// It is split by how often things change, so a change rewrites only its part:
//   board.json  the cards, the workspace's top files and the project's own folders
//   brain.json  knowledge, people, decisions, outputs, logs: they change rarely
//   inbox.json  the agent's requests and answers: they change while the agent works, and are small
// The agent's heartbeat (.maybee/listening) is never kept: it changes every 2 s and is always read fresh.
const CACHE_DIR = ROOT + '/.maybee/data/cache'
const PARTS = ['board', 'brain', 'inbox']
const BRAIN = new Set(['knowledge', 'people', 'decisions', 'outputs', 'logs'])
const heartbeat = p => p.endsWith('/.maybee/listening')
// a file's part; a folder's part when given with a trailing slash ('…/knowledge/')
function partOf(p, placeAbs) {
  if (/\/\.maybee\/(requests|replies)\//.test(p)) return 'inbox'
  const inside = p.slice(placeAbs.length + 1).split('/')
  return mounts.get(placeAbs) && inside.length > 1 && BRAIN.has(inside[0]) ? 'brain' : 'board'
}
const placeKey = (abs, recursive) => rel(abs) + (recursive ? '|all' : '|top')
let copyLoad = null
const copyWritten = {}
function folderCopy() {
  copyLoad ||= (async () => {
    const t = performance.now()
    let dir
    try { dir = await dirHandle(CACHE_DIR) } catch { return null }
    const read = async part => { try { return JSON.parse(await (await (await dir.getFileHandle(part + '.json')).getFile()).text()) } catch { return null } }
    const [board, ...rest] = await Promise.all(PARTS.map(read))
    if (!board || board.v !== 1) return null // the board's part holds the folders: without it, read the folder as usual
    // paths are kept relative to the folder: they still fit if the folder was moved or opened elsewhere
    const abs = p => ROOT + (p ? '/' + p : '')
    const places = {}
    for (const part of [board, ...rest]) {
      if (!part || part.v !== 1) continue
      for (const [key, c] of Object.entries(part.places || {})) {
        const place = places[key] ||= { recursive: c.recursive, files: [], dirs: [] }
        for (const [p, e] of c.files || []) place.files.push([abs(p), e])
        for (const [d, names] of c.dirs || []) place.dirs.push([abs(d), names])
      }
    }
    console.log(`[maybee remote] opened from the folder's copy (${Math.round(performance.now() - t)} ms)`)
    return { places }
  })()
  return copyLoad
}
async function writeFolderCopy(snaps) {
  const parts = Object.fromEntries(PARTS.map(p => [p, {}]))
  for (const [abs, snap] of snaps) {
    const key = placeKey(abs, snap.recursive)
    for (const part of PARTS) parts[part][key] = { recursive: snap.recursive, files: [], dirs: [] }
    // each folder's list of names goes with its part too (a new request changes the list of .maybee/requests)
    for (const [d, names] of snap.dirs) parts[d === abs ? 'board' : partOf(d + '/', abs)][key].dirs.push([rel(d), names])
    for (const [p, e] of snap.files) parts[partOf(p, abs)][key].files.push([rel(p), { mtime: e.mtime, size: e.size, disk: e.disk, ...(e.text !== undefined ? { text: e.text } : {}) }])
  }
  let dir = null
  for (const part of PARTS) {
    const json = JSON.stringify({ v: 1, note: 'Written by Maybee to open quickly. Do not edit: the Markdown files are the truth. This folder can be deleted.', places: parts[part] })
    if (json === copyWritten[part]) continue // only the parts that changed are written
    try {
      dir ||= await dirHandle(CACHE_DIR, true)
      const w = await (await dir.getFileHandle(part + '.json', { create: true })).createWritable()
      await w.write(json)
      await w.close()
      copyWritten[part] = json
    } catch (e) { console.warn('[maybee remote] could not keep the folder copy', part, e) }
  }
}
function snapshot(abs, recursive) {
  const inside = p => recursive ? p.startsWith(abs + '/') : parent(p) === abs
  const list = [], folders = []
  for (const [p, e] of files) if (inside(p) && e.disk !== undefined && !volatile(p) && !pendingPaths.has(p) && !heartbeat(p)) list.push([p, { ...(e.handle ? { handle: e.handle } : {}), mtime: e.disk, size: e.size, disk: e.disk, text: e.text }])
  for (const [d, names] of dirs) if (d === abs || (recursive ? d.startsWith(abs + '/') : parent(d) === abs)) if (!volatile(d + '/') && d !== CACHE_DIR) folders.push([d, [...names].filter(n => d + '/' + n !== CACHE_DIR)])
  return { v: 1, root: rootHandle, recursive, files: list, dirs: folders, at: Date.now() }
}
let saveTimer = null
function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    if (checks.size || flushing) return saveSoon()
    const snaps = []
    for (const abs of cached) if (mounts.has(abs)) {
      const snap = snapshot(abs, mounts.get(abs))
      snaps.push([abs, snap])
      try { await cacheStore('readwrite', s => s.put(snap, cacheKey(abs, snap.recursive))) } catch (e) { console.warn('[maybee remote] could not keep a copy of', abs, e) }
    }
    if (snaps.length) await writeFolderCopy(snaps)
  }, 3000)
}
// true while a copy is being checked against the disk (the page shows "Syncing with your folder…")
export const checking = () => checks.size > 0
export async function whenChecked() { while (checks.size) await Promise.allSettled([...checks]) }

export async function connect(handle) {
  rootHandle = handle
  files.clear(); dirs.clear(); mounts.clear()
  addDir(ROOT)
  // the top of the folder only, to tell a project from a single workspace (from the copy, when there is one)
  await mount(ROOT, false, { cache: true })
  // the browser's change notices start in the background: on a Mac, setting them up on a big folder can take long, and
  // the board does not wait for it (until then, the folder is checked from time to time)
  const tObserve = performance.now()
  observe().then(ok => { observing = ok; if (ok) console.log(`[maybee remote] change notices ready in ${Math.round(performance.now() - tObserve)} ms`) })
  // Without the browser's change notices, the busy places are checked every 1.5 s while an agent is connected and every
  // 6 s otherwise; everything every 20 s. With them, only a check every minute, in case a notice was missed. Never while
  // the tab is hidden; at once when it comes back.
  let tick = 0
  setInterval(() => {
    tick++
    if (document.hidden) return
    if (!observing && (fast || tick % 4 === 0)) scan(false)
    if (tick % (observing ? 40 : 13) === 0) scan(true)
  }, 1500)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scan(true) })
  return { kind: dirs.get(ROOT).has('workspaces') && dirs.has(ROOT + '/workspaces') ? 'project' : 'workspace', name: handle.name }
}
let fast = false
// an agent is connected: its requests and answers come often
export function setPace(agentConnected) { fast = !!agentConnected }

// Reads a place into memory and keeps checking it. Recursive for a workspace; one level for the project's own folders.
// cache: show the place's last copy at once and check it in the background (see above).
export async function mount(abs, recursive, { cache = false } = {}) {
  abs = norm(abs)
  if (mounts.has(abs) && (mounts.get(abs) || !recursive)) { if (cache && !cached.has(abs)) { cached.add(abs); saveSoon() } return }
  if (cache) {
    cached.add(abs)
    const c = await readCache(abs, recursive)
    if (c) {
      for (const [d, names] of c.dirs) { addDir(d); for (const n of names) dirs.get(d).add(n) }
      for (const [p, e] of c.files) if (!files.has(p)) { files.set(p, e); linkFile(p) }
      mounts.set(abs, recursive)
      const check = (async () => {
        const t = performance.now()
        try { await syncPlace(abs, recursive, true) } catch (e) { console.warn('[maybee remote] could not check', abs, e) }
        console.log(`[maybee remote] ${rel(abs) || 'folder'} checked against the disk in ${Math.round(performance.now() - t)} ms`)
      })().finally(() => { checks.delete(check); emit(); if (!checks.size && queue.length && !flushing) flushing = flush().finally(() => { flushing = null; afterFlush() }); saveSoon() })
      checks.add(check)
      return
    }
  }
  let h
  try { h = await dirHandle(abs) } catch { mounts.set(abs, recursive); return } // not there yet; it may be made later
  await walk(h, abs, recursive, null, true)
  mounts.set(abs, recursive)
  if (cache) saveSoon()
}
export function unmount(abs) { mounts.delete(norm(abs)) }
// The busy places of the active workspace, checked often.
export function setHot(dirsAbs, filesAbs) { hot = { dirs: dirsAbs.map(norm), files: filesAbs.map(norm) } }
export const fileCount = () => files.size

async function dirHandle(abs, create = false) {
  let h = rootHandle
  for (const seg of rel(abs).split('/').filter(Boolean)) h = await h.getDirectoryHandle(seg, { create })
  return h
}

let scanning = false
// Reads a place again: new and changed files, and files gone from disk (not ones we are still writing).
async function syncPlace(abs, recursive, checkingCopy = false) {
  let h
  try { h = await dirHandle(abs) } catch (e) {
    // a folder removed from disk: what was read from it goes too (only when the disk says it is not there)
    if (e?.name === 'NotFoundError' && dirs.has(abs) && abs !== ROOT) {
      for (const p of [...files.keys()]) if (p.startsWith(abs + '/') && !pendingPaths.has(p)) { files.delete(p); changed.add(p) }
      for (const d of [...dirs.keys()]) if (d === abs || d.startsWith(abs + '/')) dirs.delete(d)
      unlink(abs)
    }
    return
  }
  const seen = new Set()
  await walk(h, abs, recursive, seen, false, checkingCopy)
  for (const p of [...files.keys()]) {
    const inside = recursive ? p.startsWith(abs + '/') : parent(p) === abs
    if (!inside || seen.has(p) || pendingPaths.has(p) || volatile(p)) continue
    if (recursive && [...SKIP].some(s => p.slice(abs.length).includes('/' + s + '/'))) continue
    if (recursive && [...mounts.keys()].some(m => m !== abs && m.startsWith(abs + '/') && p.startsWith(m + '/'))) continue
    files.delete(p); unlink(p); changed.add(p)
  }
}
function emit() {
  if (!changed.size) return
  const paths = [...changed]; changed.clear()
  for (const fn of listeners) try { fn(paths) } catch {}
  if (cached.size && !paths.every(heartbeat)) saveSoon() // the agent's heartbeat alone changes nothing worth keeping
}
async function scan(full) {
  if (scanning || !rootHandle || checks.size) return
  scanning = true
  try {
    const targets = full ? [...mounts.entries()] : hot.dirs.map(d => [d, false])
    for (const [abs, recursive] of targets) await syncPlace(abs, recursive)
    if (!full) for (const abs of hot.files) {
      try {
        const h = await (await dirHandle(parent(abs))).getFileHandle(base(abs))
        const file = await h.getFile()
        const known = files.get(abs)
        if (known && known.disk === file.lastModified) continue
        if (pendingPaths.has(abs)) continue
        files.set(abs, { handle: h, mtime: file.lastModified, size: file.size, disk: file.lastModified, text: TEXT.test(abs) ? await file.text() : undefined })
        linkFile(abs)
        changed.add(abs)
      } catch {}
    }
  } finally { scanning = false }
  emit()
}

// ---------- the browser's change notices (FileSystemObserver, where Chrome has it) ----------
// The system tells the page when something in the folder changes, so the agent's answers show at once with no polling.
let observing = false
const dirty = new Map() // path -> what happened (appeared, disappeared, modified, moved)
let dirtyTimer = null, missed = false
async function observe() {
  if (typeof FileSystemObserver !== 'function') return false
  try {
    const observer = new FileSystemObserver(records => {
      for (const r of records) {
        if (r.type === 'errored' || r.type === 'unknown') { missed = true; continue }
        const parts = r.relativePathComponents || []
        dirty.set(parts.length ? ROOT + '/' + parts.join('/') : ROOT, r.type)
        if (r.relativePathMovedFrom?.length) dirty.set(ROOT + '/' + r.relativePathMovedFrom.join('/'), 'disappeared')
      }
      clearTimeout(dirtyTimer); dirtyTimer = setTimeout(applyNotices, 150)
    })
    await observer.observe(rootHandle, { recursive: true })
    return true
  } catch (e) { console.log('[maybee remote] no change notices here; checking the folder from time to time', e?.message || ''); return false }
}
const ignored = p => p === CACHE_DIR || p.startsWith(CACHE_DIR + '/') || volatile(p) || /\.crswap$|\.tmp$/.test(p) || p.split('/').some(seg => SKIP.has(seg))
const inMount = d => mounts.has(d) || [...mounts].some(([m, rec]) => rec && d.startsWith(m + '/'))
async function applyNotices() {
  if (scanning || checks.size) { clearTimeout(dirtyTimer); dirtyTimer = setTimeout(applyNotices, 400); return }
  if (missed) { missed = false; dirty.clear(); return scan(true) }
  const notices = [...dirty].filter(([p]) => !ignored(p)); dirty.clear()
  const paths = notices.map(([p]) => p)
  const inWorkspace = p => [...mounts].some(([m, rec]) => rec && p.startsWith(m + '/'))
  // the folder of each changed path, one level: new, changed and removed files there
  const folders = [...new Set(paths.map(parent))].filter(inMount)
  if (!folders.length) return
  scanning = true
  try {
    for (const d of folders) try { await syncPlace(d, false) } catch {}
    // a folder that appeared (or moved) inside a workspace is read whole; one that went is dropped. A folder only "modified"
    // needs nothing more: its files have their own notices.
    for (const [p, type] of notices) if (type !== 'modified' && dirs.has(p) && inWorkspace(p)) try { await syncPlace(p, true) } catch {}
  } finally { scanning = false }
  emit()
}
export const rescan = () => scan(true)

// ---------- writing to disk, in order ----------
const queue = []
const pendingPaths = new Set()
let flushing = null
let inflight = null // the path a folder or removal is working on right now
const writing = new Set() // the files being written right now
function enqueue(op) {
  if (op.path && volatile(op.path)) return
  if (op.kind === 'write' && queue.some(q => q.kind === 'write' && q.path === op.path)) return // the queued one writes the newest text
  queue.push(op)
  if (op.path) pendingPaths.add(op.path)
  if (!flushing) flushing = flush().finally(() => { flushing = null; afterFlush() })
}
// Writes to different files go out several at a time: every write through the browser is a temporary file, a write and a
// swap (and on macOS a check of the closed file), so one by one an install of a hundred files took tens of seconds.
// Anything that is not a plain write (a folder, a removal) waits for the writes before it, so the order still holds.
const WRITE_AT_ONCE = 8
async function writeOne(op) {
  const entry = files.get(op.path)
  if (!entry) return
  const dir = await dirHandle(parent(op.path), true)
  const h = await dir.getFileHandle(base(op.path), { create: true })
  const w = await h.createWritable()
  await w.write(entry.text !== undefined ? entry.text : entry.bytes)
  await w.close()
  const f = await h.getFile()
  entry.handle = h; entry.disk = f.lastModified; entry.size = f.size
}
// a held edit whose file changed on disk while a copy was checked: the disk wins
function dropPending(p) {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].path === p) queue.splice(i, 1)
  pendingPaths.delete(p)
}
async function flush() {
  await whenChecked() // nothing is written while an old copy may still be on screen
  while (queue.length) {
    if (queue[0].kind === 'write') {
      // a batch of writes to different files, up to the next non-write
      const batch = []
      while (queue.length && queue[0].kind === 'write' && batch.length < WRITE_AT_ONCE && !batch.some(b => b.path === queue[0].path)) batch.push(queue.shift())
      await Promise.all(batch.map(async op => {
        writing.add(op.path)
        try { await writeOne(op) } catch (e) { console.warn('[maybee remote] could not write', op, e) }
        finally { writing.delete(op.path); if (!queue.some(q => q.path === op.path)) pendingPaths.delete(op.path) }
      }))
      continue
    }
    const op = queue.shift()
    inflight = op.path
    try {
      if (op.kind === 'mkdir') {
        await dirHandle(op.path, true)
      } else if (op.kind === 'remove') {
        const dir = await dirHandle(parent(op.path))
        await dir.removeEntry(base(op.path), { recursive: true }).catch(e => { if (e.name !== 'NotFoundError' && e.code !== 'ENOENT') throw e })
      }
    } catch (e) { console.warn('[maybee remote] could not write', op, e) }
    finally {
      inflight = null
      if (op.path && !queue.some(q => q.path === op.path)) pendingPaths.delete(op.path) }
  }
}
export const settled = () => flushing || Promise.resolve()
// after writing, the copy in the browser learns the new dates, so the next opening does not read those files again
function afterFlush() { if (cached.size) saveSoon() }

// ---------- the fs API lib/ uses ----------
const mkStat = (abs, entry) => {
  const isDir = !entry
  const mtimeMs = isDir ? Date.now() : entry.mtime
  return { mtimeMs, mtime: new Date(mtimeMs), size: isDir ? 0 : entry.size, isDirectory: () => isDir, isFile: () => !isDir, isSymbolicLink: () => false }
}
const dirent = (name, isDir) => ({ name, isDirectory: () => isDir, isFile: () => !isDir, isSymbolicLink: () => false })

export function existsSync(p) { const a = norm(p); return files.has(a) || dirs.has(a) }
export function statSync(p) {
  const a = norm(p)
  if (files.has(a)) return mkStat(a, files.get(a))
  if (dirs.has(a)) return mkStat(a, null)
  throw err('ENOENT', 'stat', p)
}
export const lstatSync = statSync
export function readdirSync(p, opts) {
  const a = norm(p)
  if (!dirs.has(a)) throw err('ENOENT', 'scandir', p)
  const names = [...dirs.get(a)].sort()
  return opts && opts.withFileTypes ? names.map(n => dirent(n, dirs.has(a + '/' + n))) : names
}
export function readFileSync(p, enc) {
  const a = norm(p)
  const e = files.get(a)
  if (!e) throw err(dirs.has(a) ? 'EISDIR' : 'ENOENT', 'open', p)
  if (e.text === undefined && !e.bytes) throw err('EIO', 'read (not loaded; use the async read)', p)
  const encoding = typeof enc === 'string' ? enc : enc && enc.encoding
  if (encoding) return e.text !== undefined ? e.text : new TextDecoder().decode(e.bytes)
  return e.bytes || new TextEncoder().encode(e.text)
}
export function writeFileSync(p, data, opts) {
  const a = norm(p)
  if (dirs.has(a)) throw err('EISDIR', 'open', p)
  if (opts && opts.flag === 'wx' && files.has(a)) throw err('EEXIST', 'open', p)
  const text = typeof data === 'string' ? data : null
  const bytes = text === null ? (data instanceof Uint8Array ? data : new Uint8Array(data)) : null
  const now = Math.max(Date.now(), (files.get(a)?.mtime || 0) + 1)
  const entry = { ...(files.get(a) || {}), mtime: now, size: text !== null ? new Blob([text]).size : bytes.length }
  if (text !== null) { entry.text = text; delete entry.bytes } else { entry.bytes = bytes; delete entry.text }
  files.set(a, entry)
  linkFile(a)
  enqueue({ kind: 'write', path: a })
}
export function appendFileSync(p, data) {
  const a = norm(p)
  let before = ''
  try { before = readFileSync(a, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
  writeFileSync(a, before + String(data))
}
export function mkdirSync(p, opts) {
  const a = norm(p)
  if (dirs.has(a)) { if (opts && opts.recursive) return; throw err('EEXIST', 'mkdir', p) }
  if (!opts?.recursive && !dirs.has(parent(a))) throw err('ENOENT', 'mkdir', p)
  addDir(a)
  if (!volatile(a + '/')) enqueue({ kind: 'mkdir', path: a })
}
export function unlinkSync(p) {
  const a = norm(p)
  const e = files.get(a)
  if (!e) throw err('ENOENT', 'unlink', p)
  files.delete(a); unlink(a)
  // a file made and removed before it reached the disk (a temporary file renamed at once) never goes there
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].kind === 'write' && queue[i].path === a) queue.splice(i, 1)
  if (e.handle || e.disk !== undefined || inflight === a || writing.has(a)) enqueue({ kind: 'remove', path: a })
  else if (!queue.some(q => q.path === a)) pendingPaths.delete(a)
}
export function rmSync(p, opts) {
  const a = norm(p)
  if (files.has(a)) return unlinkSync(a)
  if (!dirs.has(a)) { if (opts && opts.force) return; throw err('ENOENT', 'rm', p) }
  for (const f of [...files.keys()]) if (f.startsWith(a + '/')) files.delete(f)
  for (const d of [...dirs.keys()]) if (d === a || d.startsWith(a + '/')) dirs.delete(d)
  unlink(a)
  enqueue({ kind: 'remove', path: a })
}
// A rename is a copy and a removal: the API has no rename for folders the owner picked.
export function renameSync(from, to) {
  const a = norm(from), b = norm(to)
  if (files.has(a)) {
    const e = files.get(a)
    if (e.text === undefined && !e.bytes) throw err('EIO', 'rename (not loaded)', from)
    writeFileSync(b, e.text !== undefined ? e.text : e.bytes)
    files.get(b).mtime = e.mtime
    if (a !== b) unlinkSync(a)
    return
  }
  if (!dirs.has(a)) throw err('ENOENT', 'rename', from)
  for (const f of [...files.keys()].filter(f => f.startsWith(a + '/'))) renameSync(f, b + f.slice(a.length))
  rmSync(a, { recursive: true })
}
export function copyFileSync(from, to) {
  const e = files.get(norm(from))
  if (!e) throw err('ENOENT', 'copyfile', from)
  writeFileSync(to, e.text !== undefined ? e.text : e.bytes)
}
export function accessSync(p) { if (!existsSync(p)) throw err('ENOENT', 'access', p) }

// Bytes of a file that was not loaded at connect (an image, a video), read from disk on demand.
export async function readBytes(p) {
  const a = norm(p)
  const e = files.get(a)
  if (!e) throw err('ENOENT', 'open', p)
  if (e.bytes) return e.bytes
  if (e.text !== undefined) return new TextEncoder().encode(e.text)
  return new Uint8Array(await (await handleOf(a, e)).getFile().then(f => f.arrayBuffer()))
}
async function handleOf(a, e) { return e.handle ||= await (await dirHandle(parent(a))).getFileHandle(base(a)) }
// Loads a file that was not read at connect into memory, so it can be renamed or copied (the Brain moving an image).
export async function loadIntoMemory(p) {
  const a = norm(p)
  const e = files.get(a)
  if (e && e.text === undefined && !e.bytes) e.bytes = await readBytes(a)
  if (dirs.has(a)) for (const f of [...files.keys()].filter(f => f.startsWith(a + '/'))) await loadIntoMemory(f)
}
export async function fileBlob(p) {
  const a = norm(p)
  const e = files.get(a)
  if (!e) throw err('ENOENT', 'open', p)
  if (!pendingPaths.has(a) && (e.handle || (e.text === undefined && !e.bytes))) return (await handleOf(a, e)).getFile()
  return new Blob([await readBytes(a)])
}
