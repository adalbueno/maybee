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
// the owner's name, for the welcome back (read from owner/preferences.md once the folder is open, kept in this browser)
const savedOwner = () => idb('readonly', s => s.get('owner')).catch(() => null)
const saveOwner = name => idb('readwrite', s => s.put(name, 'owner')).catch(() => {})

// ---------- the connect screens ----------
// They show before the Vue app mounts, in the onboarding's look (Onboarding.vue): a dark welcome with the bee arriving, and
// light cards with the steps in tiles. style.css is already loaded (main.js imports it first), so its colours apply here.
import logo from '../src/assets/logo.png'

const CSS = `
#maybee-connect { position: fixed; inset: 0; z-index: 99999; display: grid; place-items: center; padding: 24px; background: var(--page); font-family: var(--sans); color: var(--ink); overflow-y: auto; }
.mc { width: min(560px, 100%); border-radius: 28px; background: var(--card-hi); box-shadow: 0 24px 80px #16151326; padding: 30px 30px 26px; animation: mc-in .35s ease both; }
.mc h2 { margin: 0; font-size: 26px; letter-spacing: -.03em; line-height: 1.15; }
.mc-head { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
.mc-head img { height: 44px; width: auto; }
.mc-lead { margin: 0 0 16px; color: var(--ink-2); font-size: 15px; line-height: 1.55; }
.mc-option { display: flex; gap: 12px; align-items: flex-start; padding: 13px 15px; border-radius: 18px; border: 1px solid var(--line); cursor: pointer; font-size: 13px; line-height: 1.45; color: var(--ink-2); }
.mc-option input { margin-top: 3px; width: 16px; height: 16px; accent-color: var(--ink); flex: none; }
.mc-option b { color: var(--ink); font-size: 14px; }
.mc-option code { font-size: 12px; background: var(--card); padding: 1px 5px; border-radius: 6px; }
.mc-actions { display: grid; gap: 8px; margin-top: 18px; }
.mc-btn { border: 0; border-radius: 99px; padding: 14px 22px; font: 700 15px var(--sans); cursor: pointer; transition: transform .12s ease, background .12s ease; }
.mc-btn.go { background: var(--accent); color: var(--ink); }
.mc-btn.go:hover { transform: scale(1.02); background: color-mix(in srgb, var(--accent), #000 6%); }
.mc-btn.dark { background: var(--ink); color: #fff; }
.mc-btn.plain { background: transparent; color: var(--ink-3); font-weight: 600; font-size: 14px; padding: 10px; }
.mc-btn.plain:hover { color: var(--ink-2); }
.mc-why { margin: 10px 0 0; min-height: 1em; color: #c0392b; font-size: 13px; text-align: center; }
.mc-splash { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: center; text-align: center; background: var(--dark); color: #fff; padding: 46px 32px 30px; }
.mc-glow { position: absolute; width: 380px; height: 380px; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--accent) 45%, transparent), transparent 70%); top: 0; left: 50%; transform: translate(-50%, -30%); animation: mc-pulse 4s ease-in-out infinite; pointer-events: none; }
.mc-bee { position: relative; height: 110px; width: auto; animation: mc-arrive 1s cubic-bezier(.2,.9,.3,1.3) both, mc-hover 3s ease-in-out 1s infinite; }
.mc-bee.busy { animation: mc-sway 1.6s ease-in-out infinite; transform-origin: 50% 85%; }
.mc-splash h1 { position: relative; margin: 18px 0 6px; font-size: 38px; letter-spacing: -.04em; line-height: 1.1; animation: mc-in .5s ease .3s both; }
.mc-splash .mc-tag { position: relative; margin: 0 0 22px; font-size: 18px; line-height: 1.45; color: #ffffffb3; animation: mc-in .5s ease .45s both; }
.mc-splash .mc-note { position: relative; width: 100%; margin: 0 0 4px; padding: 14px 16px; border-radius: 18px; background: #ffffff12; color: #ffffffcc; font-size: 14px; line-height: 1.5; text-align: left; animation: mc-in .5s ease .6s both; }
.mc-splash .mc-note b { color: #fff; }
.mc-splash .mc-steps { margin: 0 0 4px; padding: 14px 16px 14px 34px; display: grid; gap: 6px; }
.mc-splash .mc-steps b { word-break: break-all; }
.mc-splash .mc-actions { position: relative; width: 100%; animation: mc-in .5s ease .75s both; }
.mc-splash .mc-btn.plain { color: #ffffff99; }
.mc-splash .mc-btn.plain:hover { color: #fff; }
.mc-splash .mc-hint { position: relative; margin: 10px 0 0; font-size: 12.5px; color: #ffffff80; line-height: 1.45; animation: mc-in .5s ease .9s both; }
.mc-splash .mc-why { color: #ff8a7a; }
.mc-preview { display: block; place-items: initial; padding: 32px 24px 64px; }
.mc-preview-title { margin: 0 auto 24px; max-width: 1200px; font-size: 22px; letter-spacing: -.02em; }
.mc-preview figure { margin: 0 auto 36px; max-width: 1200px; }
.mc-preview figcaption { margin: 0 0 10px; font-size: 13px; font-weight: 700; color: var(--ink-3); text-transform: uppercase; letter-spacing: .05em; }
.mc-preview-stage { display: grid; place-items: center; padding: 40px 16px; border-radius: 24px; background: var(--card); }
.mc-splash .mc-progress { position: relative; width: 160px; height: 4px; margin: 4px 0 6px; border-radius: 99px; background: #ffffff1f; }
.mc-splash .mc-progress i { position: absolute; inset: 0; width: 0; border-radius: 99px; background: var(--accent); animation: mc-fill 2.5s cubic-bezier(.7, 0, .9, .4) forwards, mc-wait 3s cubic-bezier(.2, .6, .4, 1) 2.5s forwards; }
/* starts slowly and speeds up to 80%; creeps on to 95%, slower and slower, while the folder is still loading; then the
   page sends it to the end from wherever it is (boot) */
@keyframes mc-fill { from { width: 0; } to { width: 80%; } }
@keyframes mc-wait { from { width: 80%; } to { width: 95%; } }
.mc-splash h1 .mc-hey { display: block; margin-bottom: 2px; font-size: 2rem; }
@keyframes mc-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes mc-arrive { from { opacity: 0; transform: translate(-60px, 30px) rotate(-25deg) scale(.6); } to { opacity: 1; transform: none; } }
@keyframes mc-hover { 0%, 100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(-6px) rotate(3deg); } }
@keyframes mc-sway { 0%, 100% { transform: rotate(-6deg); } 50% { transform: rotate(6deg); } }
@keyframes mc-pulse { 0%, 100% { opacity: .7; transform: translate(-50%, -30%) scale(1); } 50% { opacity: 1; transform: translate(-50%, -30%) scale(1.1); } }
@media (max-width: 640px) { #maybee-connect { padding: 12px; } .mc { padding: 24px 20px 20px; border-radius: 22px; } .mc-splash { padding: 36px 20px 22px; } .mc-splash h1 { font-size: 30px; } .mc-bee { height: 84px; } }
@media (max-height: 700px) { .mc-splash { padding-top: 26px; } .mc-bee { height: 70px; } .mc-splash h1 { margin-top: 10px; font-size: 30px; } .mc-splash .mc-tag { margin-bottom: 14px; font-size: 16px; } }
@media (prefers-reduced-motion: reduce) { .mc, .mc-glow, .mc-bee, .mc-splash h1, .mc-splash .mc-tag, .mc-splash .mc-note, .mc-splash .mc-actions, .mc-splash .mc-hint { animation: none; } }
`
function screen(html) {
  let el = document.getElementById('maybee-connect')
  if (!el) {
    if (!document.getElementById('maybee-connect-css')) {
      const style = document.createElement('style')
      style.id = 'maybee-connect-css'
      style.textContent = CSS
      document.head.appendChild(style)
    }
    el = document.createElement('div')
    el.id = 'maybee-connect'
    document.body.appendChild(el)
  }
  el.innerHTML = html
  return el
}
const button = (id, text, kind = 'go') => `<button id="${id}" class="mc-btn ${kind}">${text}</button>`
// the dark welcome: the bee (arriving, or swaying while busy), a title, a line, then whatever comes below
const splash = ({ title, tag = '', body = '', busy = false }) => `<section class="mc mc-splash" role="dialog" aria-label="Maybee">
  <div class="mc-glow" aria-hidden="true"></div>
  <img class="mc-bee${busy ? ' busy' : ''}" src="${logo}" alt="" />
  <h1>${title}</h1>${tag ? `<p class="mc-tag">${tag}</p>` : ''}${body}</section>`
// a light card with the bee beside the title
const card = (title, body) => `<section class="mc" role="dialog" aria-label="Maybee">
  <div class="mc-head"><img src="${logo}" alt="" /><h2>${title}</h2></div>${body}</section>`

let welcomeShownAt = 0 // the welcome back that opens the folder by itself: it stays at least WELCOME_MS, while the folder loads
const WELCOME_MS = 2500
// Where folders cannot be opened (a phone, Safari, Firefox): on a phone, just the bee game, with how to open Maybee on a
// computer; on a computer, the note, and the game a click away.
async function playVisit() {
  const { playWhileLoading } = await import('./game3.js')
  playWhileLoading(screen(''), {
    logo,
    visit: {
      title: 'Maybee opens on a computer',
      text: isPhone() ? 'In Chrome, Edge, Arc, Opera or Brave, where it can keep your work in a folder. Here on the go, relax with a little game 🐝' : 'In Chrome, Edge, Arc, Opera or Brave, where it can keep your work in a folder. Meanwhile, relax with a little game 🐝',
      status: 'Just the game, for now',
      note: 'Copy the link to open Maybee on your computer',
      action: { label: 'Copy the link', onClick: async b => { try { await navigator.clipboard.writeText(location.origin); b.textContent = 'Copied ✓' } catch { b.textContent = location.host } } },
    },
  })
}
// A break, any time: three clicks on the bee at the top of the board, or "Take a break" in the workspace menu, open the
// game over it, and Back to my board (or Esc) closes it. The best score is the same as while waiting.
function watchForBreak() {
  let clicks = [], open = false
  async function takeBreak() {
    if (open) return
    open = true
    const host = document.createElement('div')
    host.id = 'maybee-break'
    host.style.cssText = 'position:fixed;inset:0;z-index:99999'
    document.body.appendChild(host)
    const { playWhileLoading } = await import('./game3.js')
    let game = null
    const close = () => { game?.stop(); host.remove(); open = false; window.removeEventListener('keydown', esc) }
    const esc = ev => { if (ev.key === 'Escape') close() }
    window.addEventListener('keydown', esc)
    game = playWhileLoading(host, {
      logo,
      visit: { title: 'Take a break 🐝', text: 'Fly a few ideas to Done, then back to work.', status: 'Break time', note: 'Esc, or the button, takes you back', action: { label: 'Back to my board', onClick: close } },
    })
  }
  document.addEventListener('click', e => {
    if (open || !e.target.closest?.('img.mark')) return
    const now = Date.now()
    clicks = [...clicks.filter(t => now - t < 1200), now]
    if (clicks.length < 3) return
    clicks = []
    takeBreak()
  })
  window.addEventListener('maybee:break', takeBreak)
}
// "Open another folder" in the workspace menu: Chrome's picker, then the page starts over on the folder chosen. The
// address goes back to the root, since it names a workspace of the folder being left.
function watchForFolderChange() {
  window.addEventListener('maybee:pick-folder', async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'maybee-workspace', mode: 'readwrite' })
      await saveHandle(h)
      location.assign('/')
    } catch (e) { if (e.name !== 'AbortError') console.error('[maybee remote] folder', e) } // cancelled: stay here
  })
}
const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 820
async function chooseFolder() {
  const devPhone = import.meta.env.DEV && new URLSearchParams(location.search).has('phone') // dev: see the phone screen here
  const devBrave = import.meta.env.DEV && new URLSearchParams(location.search).has('brave') // dev: see Brave's screen here
  if (!window.showDirectoryPicker || devPhone || devBrave) {
    if (isPhone() || devPhone) { await playVisit(); return new Promise(() => {}) }
    if (navigator.brave || (import.meta.env.DEV && new URLSearchParams(location.search).has('brave'))) {
      screen(SCREENS.brave())
      const flag = 'brave://flags/#file-system-access-api'
      document.getElementById('copy-flag').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(flag); document.getElementById('copy-flag').textContent = 'Copied. Paste it in a new tab' } catch { document.getElementById('why').textContent = flag }
      })
      return new Promise(() => {})
    }
    screen(SCREENS.unsupported())
    document.getElementById('copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.origin); document.getElementById('copy').textContent = 'Copied. Paste it in Chrome or Edge' } catch { document.getElementById('why').textContent = location.origin }
    })
    document.getElementById('play')?.addEventListener('click', () => playVisit())
    return new Promise(() => {})
  }
  const saved = await savedHandle()
  const owner = saved ? await savedOwner() : null
  // Chrome keeps the permission when the owner chose "Allow on every visit": then the folder opens by itself after a short
  // welcome, which still lets them pick another folder
  let granted = false
  if (saved) { try { granted = await saved.queryPermission({ mode: 'readwrite' }) === 'granted' } catch {} }
  if (granted) {
    // the folder starts opening behind the welcome at once (boot); choosing another one starts over with it
    screen(SCREENS.backAuto(saved.name, owner))
    document.getElementById('pick').addEventListener('click', async () => {
      try {
        const h = await window.showDirectoryPicker({ id: 'maybee-workspace', mode: 'readwrite' })
        await saveHandle(h)
        location.reload()
      } catch {} // cancelled: the folder it had keeps opening
    })
    welcomeShownAt = performance.now()
    return saved
  }
  return new Promise(resolve => {
    screen(saved ? SCREENS.back(saved.name, owner) : SCREENS.first())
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
    // a video's #t=0.5 (the frame its thumbnail shows) is not part of the file's name: it goes back on the new address
    const [query, hash] = v.slice(5).split('#')
    const p = new URLSearchParams(query).get('path')
    if (!p) return
    if (!urls.has(p)) {
      const blob = await api.rawBlob(p).catch(() => null)
      if (!blob) return
      urls.set(p, URL.createObjectURL(blob))
    }
    if (el.getAttribute(attr) === v) el.setAttribute(attr, urls.get(p) + (hash ? '#' + hash : ''))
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
const hookOption = `<label class="mc-option">
  <input id="hook" type="checkbox" checked>
  <span><b>Connect Claude automatically</b><br>When you open Claude in this folder, it connects to Maybee by itself.</span></label>`
// The screens, as HTML. The flow below shows them one at a time; ?preview shows them all (dev server only).
const SCREENS = {
  // Brave is built on Chrome but turns folder access off: one setting turns it on
  brave: () => splash({
    title: 'One setting in Brave',
    tag: 'Brave turns off folder access for websites. Maybee needs it to work in your folder.',
    body: `<ol class="mc-note mc-steps"><li>Open a new tab and paste <b>brave://flags/#file-system-access-api</b></li><li>Set <b>File System Access API</b> to <b>Enabled</b></li><li>Press <b>Relaunch</b>, then come back here</li></ol>
      <div class="mc-actions">${button('copy-flag', 'Copy the address')}</div><p id="why" class="mc-why"></p>`,
  }),
  unsupported: () => splash({
    title: 'Maybee needs another browser',
    tag: 'Open this page in Chrome, Edge, Arc, Opera or Brave on your computer.',
    body: `<p class="mc-note">Maybee keeps your work in a folder on your computer, and only browsers built on Chrome let a website do that. Safari and Firefox don’t.</p>
      <div class="mc-actions">${button('copy', 'Copy the link')}${button('play', 'Or play the bee game 🐝', 'plain')}</div><p id="why" class="mc-why"></p>`,
  }),
  first: () => splash({
    title: 'Hi, I’m Maybee.',
    tag: 'Your ideas, from a first thought<br />to finished work.',
    body: `<p class="mc-note">Pick a folder on your computer for me. Your ideas and your work stay there, with you: <b>nothing is uploaded</b>. A new, empty folder is perfect.</p>
      <div class="mc-actions">${button('pick', 'Choose a folder')}</div>
      <p class="mc-hint">Chrome will ask if Maybee can use that folder: say yes.<br />Already using Maybee? Pick the same folder as before.</p>
      <p id="why" class="mc-why"></p>`,
  }),
  back: (name, owner) => splash({
    title: owner ? `<span class="mc-hey">Hey, ${esc(owner)}!</span>Welcome back!` : 'Welcome back!',
    tag: `Your work is in <b>${esc(name)}</b>.`,
    body: `<div class="mc-actions">${button('reopen', `Open ${esc(name)}`)}${button('pick', 'Choose another folder', 'plain')}</div>
      <p class="mc-hint">Tip: when Chrome asks, choose <b>Allow on every visit</b>, and Maybee opens your folder by itself next time.</p>
      <p id="why" class="mc-why"></p>`,
  }),
  backAuto: (name, owner) => splash({
    title: owner ? `<span class="mc-hey">Hey, ${esc(owner)}!</span>Welcome back!` : 'Welcome back!',
    tag: `Opening <b>${esc(name)}</b>…`,
    busy: true,
    body: `<div class="mc-progress" aria-hidden="true"><i></i></div><div class="mc-actions">${button('pick', 'Choose another folder', 'plain')}</div>`,
  }),
  opening: name => splash({ title: `Opening ${esc(name)}…`, tag: 'Getting your board ready.', busy: true }),
  installEmpty: name => card(`Set up Maybee in ${esc(name)}`,
    `<p class="mc-lead">The folder is empty, so I’ll make it my home: your board, with a short tour, and everything your assistant needs to help you.</p>${hookOption}
     <div class="mc-actions">${button('install', 'Set up Maybee here')}${button('other', 'Choose another folder', 'plain')}</div>`),
  installOther: name => card(`${esc(name)} already has files`,
    `<p class="mc-lead">This folder already has your things in it. I can set up next to them, and <b>nothing of yours changes</b>. Or choose an empty folder to start fresh.</p>${hookOption}
     <div class="mc-actions">${button('other', 'Choose another folder', 'dark')}${button('install', 'Set up Maybee here anyway', 'plain')}</div>`),
  noBoard: () => card('There’s no board in this folder yet', `<p class="mc-lead">Choose another folder, or a new, empty one to start fresh.</p><div class="mc-actions">${button('other', 'Choose another folder')}</div>`),
}

function askInstall(name, kind) {
  return new Promise(resolve => {
    screen(kind === 'empty' ? SCREENS.installEmpty(name) : SCREENS.installOther(name))
    document.getElementById('install').addEventListener('click', () => resolve({ claudeHook: document.getElementById('hook').checked }))
    document.getElementById('other').addEventListener('click', async () => { await forgetHandle(); location.reload() })
  })
}

// ?preview on the dev server: every screen on one page, to look at them side by side. Never in the published build.
function preview() {
  screen('')
  const el = document.getElementById('maybee-connect')
  el.classList.add('mc-preview')
  const shots = [
    ['1. First visit', SCREENS.first()], ['2. Coming back (Chrome asks again)', SCREENS.back('My Maybee', 'Adal')], ['2b. Coming back (allowed on every visit: opens by itself)', SCREENS.backAuto('My Maybee', 'Adal')], ['3. Opening the folder', SCREENS.opening('My Maybee')],
    ['4. An empty folder', SCREENS.installEmpty('My Maybee')], ['5. A folder with other files', SCREENS.installOther('Documents')],
    ['6. A Maybee folder with no board', SCREENS.noBoard()], ['7. A browser without folder access (Safari, Firefox)', SCREENS.unsupported()], ['8. Brave (folder access turned off)', SCREENS.brave()],
  ]
  el.innerHTML = `<h1 class="mc-preview-title">Maybee: the folder screens</h1>` + shots.map(([label, html]) => `<figure><figcaption>${label}</figcaption><div class="mc-preview-stage">${html}</div></figure>`).join('')
}

// The game for a slow first opening (remote/game3.js: the board in a window): it takes the place of the splash when opening takes more than 3 s,
// and steps aside for any question (the install screens).
let game = null, gameTimer = null
function gameSoon(info) {
  clearTimeout(gameTimer)
  gameTimer = setTimeout(async () => {
    const { playWhileLoading } = await import('./game3.js')
    if (!gameTimer) return // a question came first
    game = playWhileLoading(document.getElementById('maybee-connect') || screen(''), { logo, ...info })
  }, 3000)
}
function noGame() { clearTimeout(gameTimer); gameTimer = null; game?.stop(); game = null }

export async function boot() {
  // dev only: ?game (the dark card) or ?game2 (drawn as the board) or ?game3 (the board in a window) plays for 25 s of a pretend opening, then shows what happens when the board is ready
  const gameParam = ['game', 'game2', 'game3'].find(k => new URLSearchParams(location.search).has(k))
  if (import.meta.env.DEV && gameParam) {
    const { playWhileLoading } = gameParam === 'game3' ? await import('./game3.js') : gameParam === 'game2' ? await import('./game2.js') : await import('./game.js')
    let n = 0
    const g = playWhileLoading(screen(''), { logo, titles: () => [], progress: () => `${Math.min(n += 0.4, 999) | 0} files read` })
    setTimeout(async () => { await g.ready(); g.stop(); screen(splash({ title: 'Board opened', tag: 'Reload to play again.' })) }, 25000)
    return new Promise(() => {})
  }
  // dev only: ?slowdisk=3000 makes every file read wait that long, like the slow Mac (to try the copy and its check)
  const slowdisk = import.meta.env.DEV && Number(new URLSearchParams(location.search).get('slowdisk'))
  if (slowdisk) { const real = FileSystemFileHandle.prototype.getFile; FileSystemFileHandle.prototype.getFile = async function () { await new Promise(r => setTimeout(r, slowdisk)); return real.call(this) } }
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('preview')) { preview(); return new Promise(() => {}) }
  const handle = await chooseFolder()
  if (new URLSearchParams(location.search).has('diag')) { (await import('./diag.js')).diag(handle); return new Promise(() => {}) }
  if (!welcomeShownAt) screen(SCREENS.opening(handle.name))
  const t0 = performance.now()
  const times = (globalThis.__maybeeTimes = globalThis.__maybeeTimes || {})
  const vfs = await import('./vfs.js')
  gameSoon({ titles: () => vfs.slow.titles, progress: () => vfs.slow.files ? `${vfs.slow.files} files read` : 'Reading your folder' })
  let tStep = performance.now()
  await vfs.connect(handle)
  times.connect = Math.round(performance.now() - tStep)
  const setup = await import('./install.js')
  let kind = setup.folderKind(vfs.ROOT)
  let installed = null
  if (kind === 'empty' || kind === 'other') {
    noGame()
    const choice = await askInstall(handle.name, kind)
    gameSoon({ titles: () => vfs.slow.titles, progress: () => 'Setting up your folder' })
    tStep = performance.now()
    installed = await setup.install(vfs.ROOT, { ...choice, mount: vfs.mount })
    times.install = Math.round(performance.now() - tStep)
    tStep = performance.now()
    await vfs.settled()
    times.installWrites = Math.round(performance.now() - tStep)
    kind = 'project'
  } else if (kind === 'project') {
    // a folder installed from here keeps its agent scripts as new as the page; one that has workspaces/ but not the agent's
    // whole part (workspaces copied from elsewhere, or a folder the maybee skill set up, which writes only the scripts) gets
    // what is missing now: the scripts, AGENTS.md / CLAUDE.md and the Claude Code hook, each only when missing
    tStep = performance.now()
    await vfs.mount(vfs.ROOT + '/.maybee/agent', false, { cache: true })
    if (vfs.existsSync(vfs.ROOT + '/.maybee/agent/version.json') && vfs.existsSync(vfs.ROOT + '/AGENTS.md')) setup.updateAgent(vfs.ROOT)
    else {
      for (const dir of ['.claude', '.maybee']) await vfs.mount(vfs.ROOT + '/' + dir, false)
      const written = setup.installAgent(vfs.ROOT)
      if (written.length > 1) installed = { written, agentVersion: setup.AGENT_VERSION }
      await vfs.settled()
    }
    times.agent = Math.round(performance.now() - tStep)
  }
  const api = await import('./api.js')
  tStep = performance.now()
  try { await api.start({ kind, name: handle.name }); times.start = Math.round(performance.now() - tStep) } catch (e) {
    console.warn('[maybee] could not open the folder:', e.message)
    noGame()
    screen(SCREENS.noBoard())
    document.getElementById('other').addEventListener('click', async () => { await forgetHandle(); location.reload() })
    return new Promise(() => {})
  }
  const files = vfs.fileCount()
  const ms = Math.round(performance.now() - t0)
  console.log(`[maybee remote] ${handle.name} (${kind}): ${files} files read in ${ms} ms${installed ? `, installed (agent ${installed.agentVersion})` : ''}`)
  // where the time went, step by step (ms), to find what is slow on a given computer
  console.log('[maybee remote] timings', JSON.stringify(times))
  // opened from the copy kept in the browser: a small note while the folder itself is checked
  if (vfs.checking()) {
    const note = document.createElement('div')
    note.textContent = 'Syncing with your folder…'
    note.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:60;padding:7px 12px;border-radius:999px;background:#1c1b17;color:#f4f1e8;font:500 12px/1.2 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.18);transition:opacity .4s;pointer-events:none'
    document.body.appendChild(note)
    vfs.whenChecked().then(() => { note.style.opacity = '0'; setTimeout(() => note.remove(), 400) })
  }
  console.log('[maybee remote] slowest files', JSON.stringify({ folders: vfs.slow.dirs, slowest: vfs.slow.list }))
  window.__maybeeHosted = { name: handle.name, kind, files, loadMs: ms, installed, vfs, api }
  patchFetch(api)
  patchEventSource(api)
  patchRaw(api)
  // the app reads the workspace from the URL: a name that is not in this folder becomes the open one
  const { active, items } = await (await window.fetch('/api/workspaces')).json()
  const parts = location.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  const named = parts.length > 1 ? parts[0] : null
  if (!named || !items.some(w => w.name === named)) history.replaceState(null, '', `/${active}/${parts.length > 1 ? parts[1] : parts[0] || 'workspace'}${location.search}`)
  clearTimeout(gameTimer); gameTimer = null
  if (game) { await game.ready(); noGame() } // someone playing chooses when to open the board
  else if (welcomeShownAt && document.querySelector('.mc-progress')) {
    // the welcome stays long enough to be read, then its bar fills up and it goes
    const left = WELCOME_MS - (performance.now() - welcomeShownAt)
    if (left > 0) await new Promise(r => setTimeout(r, left))
    // from wherever the bar is now, it speeds to the end
    const bar = document.querySelector('.mc-progress i')
    if (bar) {
      const now = getComputedStyle(bar).width
      bar.style.animation = 'none'
      bar.style.width = now
      bar.getBoundingClientRect()
      bar.style.transition = 'width .35s cubic-bezier(.5, 0, .9, .5)'
      bar.style.width = '100%'
    }
    await new Promise(r => setTimeout(r, 400))
  }
  document.getElementById('maybee-connect')?.remove()
  watchForBreak()
  watchForFolderChange()
  // remember the owner's name for the next welcome back (the first-run chat writes it: "Call the owner Adal.")
  window.fetch('/api/source?path=' + encodeURIComponent('owner/preferences.md')).then(r => r.json()).then(n => {
    const m = /Call the owner ([^.\n]{1,60})\./.exec((n && n.text) || '')
    if (m) saveOwner(m[1].trim())
  }).catch(() => {})
}
