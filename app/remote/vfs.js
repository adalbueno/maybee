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
  list: [], dirs: 0, nudges: 0,
  note(p, ms, size) { this.list.push([p, Math.round(ms), size]); this.list.sort((a, b) => b[1] - a[1]); this.list.length = Math.min(this.list.length, 5) },
}
async function walk(handle, abs, recursive, seen) {
  slow.dirs++
  addDir(abs)
  const tasks = []
  for await (const [name, child] of handle.entries()) {
    if (name.endsWith('.crswap') || name.endsWith('.tmp')) continue // Chrome's own temporary file while saving; our renames
    const p = abs + '/' + name
    if (child.kind === 'directory') {
      if (SKIP.has(name) || volatile(p + '/')) continue
      addDir(p)
      if (recursive) tasks.push(walk(child, p, true, seen))
      continue
    }
    seen?.add(p)
    const known = files.get(p)
    tasks.push((async () => {
      try {
        const t0 = performance.now()
        const f = await child.getFile()
        if (known && (known.disk === f.lastModified && known.size === f.size)) return
        if (pendingPaths.has(p)) return // our own write is on its way
        const entry = { handle: child, mtime: f.lastModified, size: f.size, disk: f.lastModified }
        if (TEXT.test(p) && f.size < 5 * 1024 * 1024) entry.text = await f.text()
        slow.note(rel(p), performance.now() - t0, f.size)
        files.set(p, entry)
        linkFile(p)
        if (known || announce) changed.add(p)
      } catch {}
    })())
  }
  await Promise.all(tasks)
}

let announce = false // false while a place is first read: nothing "changed" then
const changed = new Set()
const mounts = new Map() // abs dir -> recursive?
let hot = { dirs: [], files: [] }

export async function connect(handle) {
  rootHandle = handle
  files.clear(); dirs.clear(); mounts.clear()
  addDir(ROOT)
  await walk(handle, ROOT, false) // the top of the folder only, to tell a project from a single workspace
  setInterval(() => scan(false), 1500)
  setInterval(() => scan(true), 20000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scan(true) })
  return { kind: dirs.get(ROOT).has('workspaces') && dirs.has(ROOT + '/workspaces') ? 'project' : 'workspace', name: handle.name }
}

// Reads a place into memory and keeps checking it. Recursive for a workspace; one level for the project's own folders.
export async function mount(abs, recursive) {
  abs = norm(abs)
  if (mounts.has(abs) && (mounts.get(abs) || !recursive)) return
  let h
  try { h = await dirHandle(abs) } catch { mounts.set(abs, recursive); return } // not there yet; it may be made later
  const was = announce
  announce = false
  // On some Macs, Chrome holds the answers of a burst of file reads until the page touches the folder again (a first read
  // waited for the 20-second rescan). A light touch every 300 ms while reading lets them through.
  const nudge = setInterval(() => { slow.nudges++; rootHandle?.queryPermission?.({ mode: 'readwrite' }).catch(() => {}); h.getDirectoryHandle('.maybee').catch(() => {}) }, 300)
  try { await walk(h, abs, recursive) } finally { clearInterval(nudge); announce = was }
  mounts.set(abs, recursive)
}
export function unmount(abs) { mounts.delete(norm(abs)) }
// The busy places of the active workspace, checked every 1.5 s.
export function setHot(dirsAbs, filesAbs) { hot = { dirs: dirsAbs.map(norm), files: filesAbs.map(norm) } }
export const fileCount = () => files.size

async function dirHandle(abs, create = false) {
  let h = rootHandle
  for (const seg of rel(abs).split('/').filter(Boolean)) h = await h.getDirectoryHandle(seg, { create })
  return h
}

let scanning = false
async function scan(full) {
  if (scanning || !rootHandle) return
  scanning = true
  announce = true
  try {
    const targets = full ? [...mounts.entries()] : hot.dirs.map(d => [d, false])
    for (const [abs, recursive] of targets) {
      let h
      try { h = await dirHandle(abs) } catch { continue }
      const seen = new Set()
      await walk(h, abs, recursive, seen)
      // files gone from disk (not ones we are still writing)
      for (const p of [...files.keys()]) {
        const inside = recursive ? p.startsWith(abs + '/') : parent(p) === abs
        if (!inside || seen.has(p) || pendingPaths.has(p) || volatile(p)) continue
        if (recursive && [...SKIP].some(s => p.slice(abs.length).includes('/' + s + '/'))) continue
        if (recursive && [...mounts.keys()].some(m => m !== abs && m.startsWith(abs + '/') && p.startsWith(m + '/'))) continue
        files.delete(p); unlink(p); changed.add(p)
      }
    }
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
  if (changed.size) {
    const paths = [...changed]; changed.clear()
    for (const fn of listeners) try { fn(paths) } catch {}
  }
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
  if (!flushing) flushing = flush().finally(() => { flushing = null })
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
async function flush() {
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
  if (e.handle || inflight === a || writing.has(a)) enqueue({ kind: 'remove', path: a })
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
  return new Uint8Array(await (await e.handle.getFile()).arrayBuffer())
}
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
  if (e.handle && !pendingPaths.has(a)) return e.handle.getFile()
  return new Blob([await readBytes(a)])
}
