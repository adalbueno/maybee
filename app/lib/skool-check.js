// The How I membership check, done by the listener itself with the owner's own Chrome (or Edge, Brave, Chromium):
// hidden (--headless) with a profile of Maybee's own in .maybee/data/skool-profile, so nothing shows. When that profile
// is not logged in to Skool (the first time, or when the login expired), a visible window opens on Skool so the owner can
// log in; it closes by itself once the login shows, or when the owner closes it. No agent turn, no Playwright.
// The owner's everyday profile is never touched: Chrome locks it while it runs, and its cookies are not ours to read.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { defaultChromiumBrowser, findBrowser } from './browser.js'
import { dataPath } from './paths.js'
import { SKOOL_PAGE, SNIPPET, classify } from './membership.js'

export const SKOOL_PROFILE = dataPath('skool-profile')
const HIDDEN_TIMEOUT_MS = 45000
const LOGIN_TIMEOUT_MS = 10 * 60000
// The window opens on the How I page itself: logged in, the membership is read there at once; logged out, the page offers the
// login, and Skool comes back to the community after it.
const LOGIN_PAGE = SKOOL_PAGE

export function chromeFor() {
  try { return defaultChromiumBrowser() || findBrowser() } catch { return null }
}

// The same flags for the hidden and the visible runs, so both read the cookies the other wrote: a fixed password store
// instead of the system keyring, which a hidden Chrome may not reach.
function baseArgs(profile) {
  const args = [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--password-store=basic']
  if (process.platform === 'darwin') args.push('--use-mock-keychain')
  // on a Wayland desktop, let Chromium pick Wayland itself (the owner's own flags, which usually say so, are kept out)
  if (process.platform === 'linux' && process.env.WAYLAND_DISPLAY) args.push('--ozone-platform-hint=auto')
  return args
}

// On Linux, Chromium's launcher adds the owner's own flags from ~/.config/chromium-flags.conf (restoring the last session,
// a keyring password store, extensions); a config folder of the profile's own keeps them out of these runs.
function childEnv(profile) {
  if (process.platform !== 'linux') return process.env
  const xdg = path.join(profile, '.config')
  try { fs.mkdirSync(xdg, { recursive: true }) } catch {}
  return { ...process.env, XDG_CONFIG_HOME: xdg }
}

function ensureProfile(profile) {
  fs.mkdirSync(profile, { recursive: true })
  // the data folder never travels with a synced or versioned project
  const ignore = path.join(path.dirname(profile), '.gitignore')
  if (!fs.existsSync(ignore)) try { fs.writeFileSync(ignore, '# Written by Maybee: data that stays on this machine.\n*\n') } catch {}
}

// The page's __NEXT_DATA__, read the way SNIPPET reads it in a browser.
export function stateFromHtml(html) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || '')
  if (!m) return { error: 'the Skool page did not load' }
  try {
    const p = JSON.parse(m[1]).props.pageProps
    const s = p.self, mem = s && s.member
    let tier = null
    try { tier = (mem && mem.metadata && mem.metadata.mmbp && JSON.parse(mem.metadata.mmbp).tier) || null } catch {}
    return { host: 'www.skool.com', loggedIn: !!s, groupId: (p.currentGroup && p.currentGroup.id) || null, member: mem ? { groupId: mem.groupId || null, role: mem.role || null, approvedAt: mem.approvedAt || null, tier: tier ? String(tier).toLowerCase() : null } : null }
  } catch (e) { return { error: 'the Skool page could not be read' } }
}

// Hidden: loads the page and prints its DOM. Resolves the state, or { error } (the profile is in use by a window, no network).
function readHidden(exe, profile) {
  return new Promise(resolve => {
    const child = spawn(exe, [...baseArgs(profile), '--headless=new', '--disable-gpu', '--virtual-time-budget=8000', '--dump-dom', SKOOL_PAGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: childEnv(profile) })
    let out = ''
    child.stdout.on('data', d => { out += d; if (out.length > 8e6) child.kill() })
    const timer = setTimeout(() => { child.kill(); resolve({ error: 'the hidden browser took too long' }) }, HIDDEN_TIMEOUT_MS)
    child.once('error', e => { clearTimeout(timer); resolve({ error: `the browser did not start (${e.message})` }) })
    child.once('exit', () => { clearTimeout(timer); resolve(stateFromHtml(out)) })
  })
}

// A tiny DevTools client: one WebSocket to a target, and send(method, params) that resolves with the result.
function devtools(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    const giveUp = setTimeout(() => { try { ws.close() } catch {}; reject(new Error('DevTools did not answer')) }, 5000)
    let n = 0
    const waiting = new Map()
    ws.onmessage = ev => { try { const m = JSON.parse(ev.data); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result) } } catch {} }
    ws.onerror = () => { clearTimeout(giveUp); reject(new Error('DevTools connection failed')) }
    ws.onopen = () => clearTimeout(giveUp) || resolve({
      send: (method, params = {}) => new Promise((res, rej) => { const id = ++n; waiting.set(id, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (waiting.delete(id)) rej(new Error('DevTools timeout')) }, 15000) }),
      close: () => { try { ws.close() } catch {} },
    })
  })
}
async function pageState(client) {
  const r = await client.send('Runtime.evaluate', { expression: SNIPPET, returnByValue: true })
  try { return JSON.parse(r.result.value) } catch { return null }
}

// Visible: a window on Skool for the owner to log in, watched through the DevTools port (needs WebSocket, Node 22+).
// Once the login shows, the window itself goes to the How I page and the membership is read there (Skool sends a fresh login
// to whatever community it likes, and a Chrome that is stopped right after a login may not have saved its cookies yet), then
// the window is closed the normal way, so the login is kept for the next, hidden, check.
// `autoClose` false (switching accounts): the window stays open until it shows a How I membership, or the owner closes it.
// Resolves { how: 'logged-in' | 'closed' | 'timeout' | 'error', state }.
function loginVisible(exe, profile, { autoClose = true } = {}) {
  return new Promise(resolve => {
    try { fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true }) } catch {}
    const child = spawn(exe, [...baseArgs(profile), '--new-window', '--remote-debugging-port=0', LOGIN_PAGE], { stdio: 'ignore', windowsHide: false, env: childEnv(profile) })
    let finished = false, port = 0
    const finish = (how, state = null) => { if (finished) return; finished = true; clearInterval(poll); clearTimeout(timer); resolve({ how, state }) }
    const timer = setTimeout(() => { try { child.kill() } catch {}; finish('timeout') }, LOGIN_TIMEOUT_MS)
    child.once('error', () => finish('error'))
    child.once('exit', code => finish(code ? 'crashed' : 'closed'))
    // closes the browser the way a person would, so it saves the login; stops it after 8 seconds if it does not go
    const closeNicely = async () => {
      try { const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); const b = await devtools(v.webSocketDebuggerUrl); b.send('Browser.close').catch(() => {}); setTimeout(() => b.close(), 1000) } catch {}
      await new Promise(r => { const t = setTimeout(() => { try { child.kill() } catch {}; r() }, 8000); child.once('exit', () => { clearTimeout(t); r() }) })
    }
    let busy = false
    const poll = setInterval(async () => {
      if (busy || finished || typeof WebSocket !== 'function') return
      busy = true
      try {
        port = port || Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
        const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
        const page = pages.find(t => t.type === 'page' && /skool\.com/.test(t.url))
        if (page) {
          const client = await devtools(page.webSocketDebuggerUrl)
          try {
            let state = await pageState(client)
            if (state && state.loggedIn) {
              const onHowI = () => state && state.member && state.groupId && classify(state).result === 'member'
              if (autoClose || onHowI()) {
                // read the membership on the How I page itself
                if (!/\/how-i-9301(\/|$)/.test(new URL(page.url).pathname)) {
                  await client.send('Page.navigate', { url: SKOOL_PAGE })
                  for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 750)); const s2 = await pageState(client).catch(() => null); if (s2 && s2.groupId && s2.loggedIn) { state = s2; break } }
                }
                client.close()
                await new Promise(r => setTimeout(r, 1200)) // a moment for Chrome to keep the login
                await closeNicely()
                return finish('logged-in', state)
              }
            }
          } finally { client.close() }
        }
      } catch {}
      busy = false
    }, 2500)
  })
}

// The whole check. `onLogin` is called when the visible window opens, so the app can tell the owner to log in.
// Resolves a classify() result, or null when no Chromium browser is installed (the agent does it then).
// `waitForGo`: when a login is needed, the window opens only after the owner presses the button in the app's modal; it
// resolves true then, or false when nobody did in time. `onWindow` is called when the window opens.
// `switchAccount`: the owner asked to log in (from the app's members-only modal): the window opens first, stays until they
// close it, then the membership is read.
export async function checkMembership({ exe = chromeFor(), profile = SKOOL_PROFILE, onLogin = () => {}, waitForGo = null, onWindow = () => {}, switchAccount = false } = {}) {
  if (!exe) return null
  ensureProfile(profile)
  if (switchAccount) {
    onWindow()
    const { how, state } = await loginVisible(exe, profile, { autoClose: false })
    if (how === 'error') return { result: 'unreadable', details: 'the browser window did not open' }
    if (state) return classify(state)
    await new Promise(r => setTimeout(r, 1500))
    const after = await readHidden(exe, profile)
    return after.error ? { result: 'unreadable', details: after.error } : classify(after)
  }
  let state = await readHidden(exe, profile)
  if (state.error) return { result: 'unreadable', details: state.error }
  if (!state.loggedIn) {
    onLogin()
    if (waitForGo && !(await waitForGo())) return { result: 'logged-out', details: 'the Skool login was not started' }
    onWindow()
    const visible = await loginVisible(exe, profile)
    if (visible.how === 'timeout') return { result: 'logged-out', details: 'The Skool login was not finished in 10 minutes.' }
    if (visible.how === 'error') return { result: 'unreadable', details: 'the browser window did not open' }
    if (visible.how === 'crashed') return { result: 'unreadable', details: 'the Skool window closed unexpectedly' }
    if (visible.state && visible.state.groupId) return classify(visible.state)
    await new Promise(r => setTimeout(r, 1500)) // the window's profile lock is let go
    state = await readHidden(exe, profile)
    if (state.error) return { result: 'unreadable', details: state.error }
    if (!state.loggedIn) return { result: 'logged-out', details: 'the Skool window was closed before the login' }
  }
  return classify(state)
}
