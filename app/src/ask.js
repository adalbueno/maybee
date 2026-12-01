// Shared "Ask AI" state: the inbox, whether a session is listening, which agent it is, and sending a request.
import { reactive } from 'vue'

// premium: the Inbox and the Brain are open (always in the local app; in the hosted one, for a confirmed Premium member).
// premiumKnown: the first answer came, so the page does not close a view before it knows.
const HOSTED = import.meta.env.MODE === 'remote'
export const claude = reactive({ listening: false, heardAt: null, bridge: null, items: [], toast: '', failed: false, membership: 'member', premium: !HOSTED, premiumKnown: !HOSTED })
// The agent can take requests: it listens and, in the hosted app, its How I membership is confirmed (the local app has no such check).
export const agentReady = () => claude.listening && claude.membership === 'member'

// what the listener writes when a request could not be answered (see scripts/listen.js)
const FAILURE = /^(Could not start |The \w+ run (took longer than|ended without an answer))/
// the bee's state: grey nobody listens, green listening, yellow working, red when the latest answered request failed
// A request counts as work from the moment it is sent (pending or in line), not only once the assistant marks it as running: a quick answer
// would otherwise never be seen between two polls. Old requests nobody picked up (older than 30 minutes) do not keep the bee yellow.
const inFlight = i => i.status === 'working' || ((i.status === 'pending' || i.status === 'queued') && Date.now() - Date.parse(i.at) < 30 * 60000)
// an agent whose How I membership is not confirmed (hosted app) is not connected: the bee stays grey
export const beeState = (live = true) => !live ? 'off' : !agentReady() ? 'idle' : claude.items.some(inFlight) ? 'busy' : claude.failed ? 'error' : 'ok'

// "Codex · 01a1e4…": the agent that answers and the start of its session id (null when no listener ever recorded one)
const NAMES = { claude: 'Claude', codex: 'Codex' }
export const agentLabel = b => b && b.agent ? (NAMES[b.agent] || b.agent) + ' · ' + String(b.forkId || b.sessionId || '').slice(0, 6) + '…' + (b.forkId ? ' (fork)' : '') : ''
export const agentName = b => b && b.agent ? (NAMES[b.agent] || b.agent) : 'An assistant'

export async function refreshInbox() {
  try {
    const r = await fetch('/api/inbox').then(x => x.json())
    claude.listening = r.listening
    claude.heardAt = r.heardAt || null
    claude.bridge = r.bridge || null
    claude.membership = r.membership || 'member' // only the hosted app checks it (remote/api.js)
    claude.premium = r.premium !== false; claude.premiumKnown = true
    claude.items = r.items
    const last = r.items.find(i => i.status === 'done') // the list comes newest first
    claude.failed = !!(last && FAILURE.test(last.reply || ''))
  } catch {}
}
// The local app asks every 4 s. The hosted one asks every 4 s while an agent is connected and every 15 s otherwise, never
// while the tab is hidden, and at once when the agent's files change or the tab comes back (remote/api.js says so).
if (HOSTED) {
  let last = 0
  const tick = () => { if (!document.hidden && Date.now() - last >= (claude.listening ? 4000 : 15000) - 100) { last = Date.now(); refreshInbox() } }
  setInterval(tick, 1000)
  const now = () => { if (!document.hidden) { last = Date.now(); refreshInbox() } }
  window.addEventListener('maybee:inbox', now)
  document.addEventListener('visibilitychange', now)
} else setInterval(refreshInbox, 4000)
refreshInbox()

function say(m) { claude.toast = m; setTimeout(() => { if (claude.toast === m) claude.toast = '' }, 4200) }

// quiet: the caller shows the outcome itself (the chat bubble), so no toast over it
export async function ask({ action, text = '', path = null, title = null, about = null, files = [], quiet = false }) {
  const res = await fetch('/api/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, text, path, title, about, files }),
  }).then(r => r.json())
  if (res.listening) { if (!quiet) say('Sent to ' + (claude.bridge ? agentName(claude.bridge) : 'the assistant') + '. The answer shows up here and in the chat.') }
  else {
    try { await navigator.clipboard.writeText(res.prompt); if (!quiet) say('No session is listening. The request is saved and the prompt is copied: paste it in your assistant.') }
    catch { if (!quiet) say('No session is listening. The request is saved; ask your assistant to "listen to Maybee".') }
  }
  // the bee turns yellow at once, before the next poll brings the request back
  if (res.request && !claude.items.some(i => i.id === res.request.id)) claude.items.unshift(res.request)
  refreshInbox()
  return res
}
