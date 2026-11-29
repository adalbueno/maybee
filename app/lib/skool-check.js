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

export function chromeFor() {
  try { return defaultChromiumBrowser() || findBrowser() } catch { return null }
}

// The same flags for the hidden and the visible runs, so both read the cookies the other wrote: a fixed password store
// instead of the system keyring, which a hidden Chrome may not reach.
function baseArgs(profile) {
  const args = [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--password-store=basic']
  if (process.platform === 'darwin') args.push('--use-mock-keychain')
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

// Visible: a window on Skool for the owner to log in. Watches the page through the DevTools port when this Node can
// (WebSocket, Node 22+), and closes the window once the login shows; otherwise waits for the owner to close it.
function loginVisible(exe, profile) {
  return new Promise(resolve => {
    try { fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true }) } catch {}
    const child = spawn(exe, [...baseArgs(profile), '--new-window', '--remote-debugging-port=0', SKOOL_PAGE], { stdio: 'ignore', windowsHide: false, env: childEnv(profile) })
    let finished = false
    const finish = v => { if (finished) return; finished = true; clearInterval(poll); clearTimeout(timer); resolve(v) }
    const timer = setTimeout(() => { try { child.kill() } catch {}; finish('timeout') }, LOGIN_TIMEOUT_MS)
    child.once('error', () => finish('error'))
    child.once('exit', () => finish('closed'))
    let busy = false
    const poll = setInterval(async () => {
      if (busy || typeof WebSocket !== 'function') return
      busy = true
      try {
        const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
        const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
        const page = pages.find(t => t.type === 'page' && /skool\.com/.test(t.url))
        if (page && await loggedIn(page.webSocketDebuggerUrl)) {
          // the owner logged in: close the window and read the membership hidden
          await new Promise(r => setTimeout(r, 1500))
          try { child.kill() } catch {}
          finish('logged-in')
        }
      } catch {}
      busy = false
    }, 2500)
  })
}

function loggedIn(wsUrl) {
  return new Promise(resolve => {
    let ws
    const done = v => { try { ws.close() } catch {}; resolve(v) }
    const t = setTimeout(() => done(false), 4000)
    try { ws = new WebSocket(wsUrl) } catch { clearTimeout(t); return resolve(false) }
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: SNIPPET, returnByValue: true } }))
    ws.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data)
        if (msg.id !== 1) return
        clearTimeout(t)
        const state = JSON.parse(msg.result.result.value)
        done(!!(state && state.loggedIn))
      } catch { clearTimeout(t); done(false) }
    }
    ws.onerror = () => { clearTimeout(t); done(false) }
  })
}

// The whole check. `onLogin` is called when the visible window opens, so the app can tell the owner to log in.
// Resolves a classify() result, or null when no Chromium browser is installed (the agent does it then).
export async function checkMembership({ exe = chromeFor(), profile = SKOOL_PROFILE, onLogin = () => {} } = {}) {
  if (!exe) return null
  ensureProfile(profile)
  let state = await readHidden(exe, profile)
  if (state.error) return { result: 'unreadable', details: state.error }
  if (!state.loggedIn) {
    onLogin()
    const how = await loginVisible(exe, profile)
    if (how === 'timeout') return { result: 'logged-out', details: 'The Skool login was not finished in 10 minutes.' }
    if (how === 'error') return { result: 'unreadable', details: 'the browser window did not open' }
    await new Promise(r => setTimeout(r, 1000)) // the window's profile lock is let go
    state = await readHidden(exe, profile)
    if (state.error) return { result: 'unreadable', details: state.error }
    if (!state.loggedIn) return { result: 'logged-out', details: 'the Skool window was closed before the login' }
  }
  return classify(state)
}
