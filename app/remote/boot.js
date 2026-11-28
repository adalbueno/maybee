// Starts the hosted Maybee: asks for the workspace folder (remembered in IndexedDB), mirrors it (vfs.js), and answers the
// page's /api/* calls, its live updates and its /raw files from api.js instead of a local server. The Vue app is unchanged.
globalThis.process = globalThis.process || { env: { MAYBEE_DATA_DIR: '/p/.maybee/data' }, platform: 'browser', pid: 0, cwd: () => '/', argv: [] }

const DB = 'maybee-hosted', STORE = 'handles', KEY = 'workspace'
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req && req.result)
      tx.onerror = () => reject(tx.error)
    }
  })
}
const savedHandle = () => idb('readonly', s => s.get(KEY)).catch(() => null)
const saveHandle = h => idb('readwrite', s => s.put(h, KEY)).catch(() => {})

// ---------- the connect screen ----------
function screen(html) {
  let el = document.getElementById('maybee-connect')
  if (!el) {
    el = document.createElement('div')
    el.id = 'maybee-connect'
    el.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;background:#f6f3ea;font:15px/1.5 "Plus Jakarta Sans",system-ui,sans-serif;color:#1d1b16;z-index:99999;padding:16px'
    document.body.appendChild(el)
  }
  el.innerHTML = `<div style="max-width:440px;width:100%;background:#fff;border-radius:20px;padding:28px;box-shadow:0 10px 40px rgba(0,0,0,.08)">${html}</div>`
  return el
}
const button = (id, text, primary = true) => `<button id="${id}" style="display:block;width:100%;margin-top:12px;border:0;border-radius:99px;padding:12px 18px;font:600 14px inherit;font-family:inherit;cursor:pointer;background:${primary ? '#1d1b16' : '#eee9dc'};color:${primary ? '#fff' : '#1d1b16'}">${text}</button>`

async function chooseFolder() {
  if (!window.showDirectoryPicker) {
    screen('<h2 style="margin:0 0 8px">Open Maybee in Chrome or Edge</h2><p style="margin:0;color:#6b6556">The hosted Maybee reads your workspace folder straight from your computer, and only Chrome and Edge let a page do that.</p>')
    return new Promise(() => {})
  }
  const saved = await savedHandle()
  return new Promise(resolve => {
    screen(`<h2 style="margin:0 0 8px">Connect your workspace</h2>
      <p style="margin:0 0 6px;color:#6b6556">Pick your Maybee folder (the one with <b>workspaces</b> inside), or a single workspace folder. Maybee reads and writes the files there; nothing is uploaded.</p>
      ${saved ? button('reopen', `Open ${saved.name} again`) : ''}
      ${button('pick', saved ? 'Choose another folder' : 'Choose the folder', !saved)}
      <p id="why" style="margin:12px 0 0;color:#a33;font-size:13px"></p>`)
    const why = t => { document.getElementById('why').textContent = t }
    document.getElementById('reopen')?.addEventListener('click', async () => {
      try {
        if (await saved.requestPermission({ mode: 'readwrite' }) === 'granted') resolve(saved)
        else why('Maybee needs permission to read and write that folder.')
      } catch (e) { why(e.message) }
    })
    document.getElementById('pick').addEventListener('click', async () => {
      try {
        const h = await window.showDirectoryPicker({ id: 'maybee-workspace', mode: 'readwrite' })
        await saveHandle(h)
        resolve(h)
      } catch (e) { if (e.name !== 'AbortError') why(e.message) }
    })
  })
}

// ---------- answering the page ----------
function patchFetch(api) {
  const real = window.fetch.bind(window)
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href)
    if (url.origin !== location.origin || !(url.pathname.startsWith('/api/') || url.pathname === '/raw')) return real(input, init)
    const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase()
    const readBody = async kind => {
      const b = init.body
      if (b == null) return kind === 'bytes' ? new ArrayBuffer(0) : ''
      if (typeof b === 'string') return kind === 'bytes' ? new TextEncoder().encode(b).buffer : b
      if (b instanceof Blob) return kind === 'bytes' ? b.arrayBuffer() : b.text()
      if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return kind === 'bytes' ? b : new TextDecoder().decode(b)
      return String(b)
    }
    return api.handle(method, url.pathname, Object.fromEntries(url.searchParams), readBody)
  }
}

function patchEventSource(api) {
  const Real = window.EventSource
  class HostedEventSource extends EventTarget {
    constructor(url) {
      super()
      const u = new URL(url, location.href)
      if (!u.pathname.startsWith('/api/')) return new Real(url)
      this.url = u.href; this.readyState = 1; this.onmessage = null; this.onerror = null; this.onopen = null
      const send = (event, data) => {
        const e = new MessageEvent(event, { data: JSON.stringify(data) })
        this.dispatchEvent(e)
        if (event === 'message' && this.onmessage) this.onmessage(e)
      }
      setTimeout(() => {
        if (this.readyState === 2) return
        this.onopen?.(new Event('open'))
        if (u.pathname === '/api/access/events') send('message', { valid: true })
        else this.stop = api.subscribe(send)
      })
    }
    close() { this.readyState = 2; this.stop?.() }
  }
  window.EventSource = HostedEventSource
}

// Pictures and links to /raw?path=... (in notes, cards, the Brain) point at the files in the folder.
function patchRaw(api) {
  const urls = new Map() // path inside the open workspace -> blob URL
  const drop = p => { const u = urls.get(p); if (u) { URL.revokeObjectURL(u); urls.delete(p) } }
  api.onWorkspaceChange(paths => paths.forEach(drop))
  api.subscribe(event => { if (event === 'workspace') [...urls.keys()].forEach(drop) }) // the same path is another file there
  const fix = async (el, attr) => {
    const v = el.getAttribute(attr)
    if (!v || !v.startsWith('/raw?')) return
    const p = new URLSearchParams(v.slice(5)).get('path')
    if (!p) return
    if (!urls.has(p)) {
      const blob = await api.rawBlob(p).catch(() => null)
      if (!blob) return
      urls.set(p, URL.createObjectURL(blob))
    }
    if (el.getAttribute(attr) === v) el.setAttribute(attr, urls.get(p))
  }
  const sweep = root => {
    if (root.nodeType !== 1) return
    for (const attr of ['src', 'href', 'poster', 'data']) {
      if (root.hasAttribute?.(attr)) fix(root, attr)
      for (const el of root.querySelectorAll(`[${attr}^="/raw?"]`)) fix(el, attr)
    }
  }
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'attributes') sweep(m.target)
      else for (const n of m.addedNodes) sweep(n)
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'poster', 'data'] })
}

const forgetHandle = () => idb('readwrite', s => s.delete(KEY)).catch(() => {})
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// An empty folder, or one without Maybee: offer to install it there. A folder with other files asks first.
const hookOption = `<label style="display:flex;gap:10px;align-items:flex-start;margin:12px 0 0;font-size:13px;color:#6b6556;cursor:pointer">
  <input id="hook" type="checkbox" checked style="margin-top:3px">
  <span><b style="color:#1d1b16">Connect Claude Code by itself</b><br>Every Claude session opened in this folder starts listening to Maybee. Adds <b>.claude/settings.json</b> (a session-start hook), only if the folder has none.</span></label>`
function askInstall(name, kind) {
  return new Promise(resolve => {
    screen(kind === 'empty'
      ? `<h2 style="margin:0 0 8px">Install Maybee in ${esc(name)}?</h2>
         <p style="margin:0 0 6px;color:#6b6556">The folder is empty. Maybee will add a first workspace, the scripts your agent (Claude Code or Codex) uses to listen to the app, and an <b>AGENTS.md</b> that tells it how.</p>
         ${hookOption}${button('install', 'Install Maybee here')}${button('other', 'Choose another folder', false)}`
      : `<h2 style="margin:0 0 8px">${esc(name)} has other files</h2>
         <p style="margin:0 0 6px;color:#6b6556">It is not a Maybee folder. Installing adds <b>workspaces/</b>, <b>.maybee/</b>, and AGENTS.md and CLAUDE.md if they are not there. Nothing that is there now is changed.</p>
         ${hookOption}${button('install', 'Install Maybee here anyway', false)}${button('other', 'Choose another folder')}`)
    document.getElementById('install').addEventListener('click', () => resolve({ claudeHook: document.getElementById('hook').checked }))
    document.getElementById('other').addEventListener('click', async () => { await forgetHandle(); location.reload() })
  })
}

export async function boot() {
  const handle = await chooseFolder()
  screen(`<h2 style="margin:0 0 8px">Reading ${esc(handle.name)}…</h2><p style="margin:0;color:#6b6556">Maybee reads the open workspace once; after that it only looks for what changed.</p>`)
  const t0 = performance.now()
  const vfs = await import('./vfs.js')
  await vfs.connect(handle)
  const setup = await import('./install.js')
  let kind = setup.folderKind(vfs.ROOT)
  let installed = null
  if (kind === 'empty' || kind === 'other') {
    const choice = await askInstall(handle.name, kind)
    installed = await setup.install(vfs.ROOT, { ...choice, mount: vfs.mount })
    await vfs.settled()
    kind = 'project'
  } else if (kind === 'project') {
    // a folder installed from here keeps its agent scripts as new as the page
    await vfs.mount(vfs.ROOT + '/.maybee/agent', false)
    if (vfs.existsSync(vfs.ROOT + '/.maybee/agent')) setup.updateAgent(vfs.ROOT)
  }
  const api = await import('./api.js')
  try { await api.start({ kind, name: handle.name }) } catch (e) {
    screen(`<h2 style="margin:0 0 8px">That folder has no workspace yet</h2><p style="margin:0;color:#6b6556">${esc(e.message)}</p>`)
    return new Promise(() => {})
  }
  const files = vfs.fileCount()
  const ms = Math.round(performance.now() - t0)
  console.log(`[maybee remote] ${handle.name} (${kind}): ${files} files read in ${ms} ms${installed ? `, installed (agent ${installed.agentVersion})` : ''}`)
  window.__maybeeHosted = { name: handle.name, kind, files, loadMs: ms, installed, vfs, api }
  patchFetch(api)
  patchEventSource(api)
  patchRaw(api)
  // the app reads the workspace from the URL: a name that is not in this folder becomes the open one
  const { active, items } = await (await window.fetch('/api/workspaces')).json()
  const parts = location.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  const named = parts.length > 1 ? parts[0] : null
  if (!named || !items.some(w => w.name === named)) history.replaceState(null, '', `/${active}/${parts.length > 1 ? parts[1] : parts[0] || 'workspace'}${location.search}`)
  document.getElementById('maybee-connect')?.remove()
}
