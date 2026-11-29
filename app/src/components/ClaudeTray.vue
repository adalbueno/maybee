<script setup>
import { ref, computed, watch } from 'vue'
import { claude, agentLabel, agentName, beeState, refreshInbox } from '../ask.js'
import Bee from './Bee.vue'
import logo from '../assets/logo.png'
const props = defineProps({ live: Boolean })
const emit = defineEmits(['open'])
// one bee: green = a session is listening, yellow = it is working on a request, red = the last request failed, grey = nobody listens (faded when the app is unreachable)
const state = computed(() => beeState(props.live))
const title = computed(() => ({ off: 'Offline: the app is not reachable', ok: 'Listening: ' + (agentLabel(claude.bridge) || 'a session') + ' answers your requests', busy: 'Working: ' + (agentLabel(claude.bridge) || 'a session') + ' is on a request', error: 'The last request failed: open the list to read why', idle: 'No session is listening' }[state.value]))
const open = ref(false)
const active = computed(() => claude.items.filter(i => i.status !== 'done').length)
const heard = computed(() => {
  if (!claude.heardAt) return ''
  const m = Math.round((Date.now() - claude.heardAt) / 60000)
  return 'Last connected ' + (m < 1 ? 'a moment' : m < 60 ? m + ' min' : Math.round(m / 60) + ' h') + ' ago.'
})
// When a request finishes and left something to look at (its card reached Done, or today's deliverable is set on it), the bee
// celebrates; the finished request is at the top of the list behind it. No label beside the bee: the celebration is the signal. Any other finish keeps the bee's plain pulse, so the burst stays rare.
const party = ref(0)
const lastStatus = new Map()
watch(() => claude.items.map(i => i.id + ':' + i.status).join(), async () => {
  const finished = claude.items.filter(i => i.status === 'done' && lastStatus.has(i.id) && lastStatus.get(i.id) !== 'done' && i.path && !i.path.startsWith('@'))
  claude.items.forEach(i => lastStatus.set(i.id, i.status))
  if (!finished.length) return
  const b = await fetch('/api/board').then(r => r.json()).catch(() => null)
  if (!b) return
  const isReady = p => (b.columns.done?.cards || []).some(c => c.path === p) || (b.routinesToday || []).some(r => r.path === p && r.deliverable)
  const hit = finished.find(i => isReady(i.path))
  if (!hit) return
  party.value++
})
// Requests grouped by card, newest first. A group is running while any of its requests is, so a busy card never hides behind a done one.
const groups = computed(() => {
  const map = new Map()
  for (const r of claude.items) { // newest first already
    if (r.path === '@membership') continue // the membership check is Maybee's own errand, not a request of the owner's
    const key = r.path || r.id
    let g = map.get(key)
    if (!g) { g = { key, path: r.path, title: r.path === '@about' ? 'About' : r.path === '@brain' ? 'Brain' : r.path === '@inbox' ? 'Inbox' : r.title || r.path || 'Request', at: r.at, last: r, count: 0, status: 'done' }; map.set(key, g) }
    g.count++
    if (r.status !== 'done' && g.status === 'done') g.status = r.status
  }
  return [...map.values()]
})
function openGroup(g) {
  if (!g.path) return
  open.value = false
  emit('open', g.path.startsWith('@') ? { path: g.path } : { path: g.path, chat: Date.now() })
}
const statusText = r => r.status === 'done' ? 'Done' : r.status === 'working' ? 'Running now' : r.status === 'queued' ? 'In line' : r.hold ? 'Checking membership' : 'Waiting'
// what was asked, without the word Request: the text when there is one, otherwise the button that was pressed
const what = r => r.action === 'Request' ? r.text : r.action === 'Run routine' && /started by/i.test(r.text || '') ? 'Run routine' : r.action + (r.text ? ': ' + r.text : '')
// "Connect your agent": what to do when nobody listens. The agent runs on the owner's computer (the Claude app, Codex in the
// ChatGPT app, or either in a terminal), opened in the Maybee folder; the message below tells it to start listening.
const hosted = import.meta.env.MODE === 'remote'
const folder = hosted && window.__maybeeHosted ? window.__maybeeHosted.name : null
const agentTab = ref('claude')
// hosted: the folder's AGENTS.md says how (remote/install.js); local: the maybee skill does it (/maybee listen)
const CONNECT_MESSAGE = hosted
  ? 'Connect to Maybee: start listening for my requests and keep it running.' // the agent finds how in AGENTS.md, which Claude (through CLAUDE.md) and Codex read when the folder opens
  : 'Start the Maybee listener now (/maybee listen) and keep it running.'
const AGENTS = [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'ChatGPT · Codex' }, { id: 'terminal', label: 'Terminal' }]
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const where = folder ? `the folder <b>${esc(folder)}</b>` : 'your Maybee folder'
const steps = computed(() => ({
  claude: ['Open the <b>Claude</b> desktop app and go to <b>Code</b>.', `Start a session in ${where}. It connects to Maybee by itself.`],
  codex: ['Open <b>Codex</b> in the ChatGPT desktop app.', `Choose ${where} as the project.`, 'Paste this message and send it. If Codex asks for permission to keep it running, say yes:'],
  terminal: [`Open a terminal in ${where} (right-click it → Open in Terminal).`, 'Run <code>claude</code>: it connects by itself. With <code>codex</code>, paste this message:'],
}[agentTab.value]))
const copied = ref(false)
async function copyMessage() {
  try { await navigator.clipboard.writeText(CONNECT_MESSAGE); copied.value = true; setTimeout(() => { copied.value = false }, 2000) } catch {}
}
// the label beside the bee: what to do, or what is going on
const checkingMember = computed(() => claude.listening && ['checking', 'login', 'login-ready'].includes(claude.membership))
const btnLabel = computed(() => state.value === 'off' ? '' : !claude.listening ? 'Connect your agent'
  : checkingMember.value ? 'Checking membership…' : claude.membership === 'denied' ? 'Premium feature' : claude.membership === 'failed' ? 'Membership not checked'
  : state.value === 'busy' ? 'Working…' : agentName(claude.bridge) === 'An assistant' ? 'Connected' : agentName(claude.bridge))
const name = computed(() => agentName(claude.bridge) === 'An assistant' ? 'Your agent' : agentName(claude.bridge))
const starting = ref(false)
async function startLogin() {
  starting.value = true
  try { await fetch('/api/membership/login', { method: 'POST' }); await refreshInbox() } catch {}
  starting.value = false
}
// "I have Premium: connect your agent" on the Premium page opens this panel
window.addEventListener('maybee:connect', () => { open.value = true })
const ago = iso => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min' : Math.round(m / 60) + ' h' }
</script>

<template>
  <div class="tray" @click.stop>
    <button class="tray-btn" :class="state" @click="open = !open" :title="title" aria-label="Assistant status">
      <Bee :state="state" :height="12" :party="party" /><span v-if="btnLabel" class="tray-connect">{{ btnLabel }}</span><small v-if="active">{{ active }}</small>
    </button>
    <div v-if="open" class="tray-pop">
      <p v-if="state === 'off'" class="tray-state"><i></i><b>Offline</b></p>
      <p v-if="state === 'off'" class="tray-help">Maybee lost the connection to the app, so nothing updates by itself. Reload the page, and if it stays offline, start Maybee again.</p>
      <!-- connected, but its How I membership is not confirmed yet: nothing goes to it until it is -->
      <div v-else-if="claude.listening && claude.membership !== 'member'" class="connected member">
        <img :src="logo" alt="" :class="{ sway: checkingMember }" />
        <div>
          <b>{{ claude.membership === 'denied' ? 'A Premium feature' : claude.membership === 'failed' ? 'Membership not checked' : 'Checking your membership' }}</b>
          <p v-if="claude.membership === 'denied'">Working with your agent in Maybee is a Premium feature, included with How I Premium and VIP. The board stays yours to use.</p>
          <p v-else-if="claude.membership === 'failed'">I couldn’t check your Premium membership. Ask me anything on a card to try again.</p>
          <p v-else-if="claude.membership === 'login-ready'">Log in to Skool once so I can see your Premium membership. Your requests wait until then.</p>
          <p v-else-if="claude.membership === 'login'">Log in to Skool in the window that opened. It closes by itself.</p>
          <p v-else>{{ name }} is here. I’m checking your Premium membership before it takes your requests.</p>
          <button v-if="claude.membership === 'login-ready'" class="connected-btn" :disabled="starting" @click="startLogin">{{ starting ? 'Opening Skool…' : 'Check my membership' }}</button>
          <a v-if="claude.membership === 'denied'" class="connected-btn" href="https://www.skool.com/how-i-9301/about" target="_blank" rel="noopener">Get Premium</a>
        </div>
      </div>
      <!-- connected and ready -->
      <div v-else-if="claude.listening" class="connected" :class="state">
        <span class="connected-dot" aria-hidden="true"></span>
        <img :src="logo" alt="" :class="{ sway: state === 'busy' }" />
        <div>
          <b>{{ state === 'busy' ? name + ' is working' : state === 'error' ? 'The last request didn’t go through' : name + ' is connected' }}</b>
          <p v-if="state === 'busy'">On it now. The answer comes back in the card’s chat.</p>
          <p v-else-if="state === 'error'">Open it below to see why, then ask again.</p>
          <p v-else>Ready for your requests. Ask on any card, or press <b>Do the next step</b>.</p>
        </div>
      </div>
      <div v-else class="connect">
        <div class="connect-hero">
          <div class="connect-glow" aria-hidden="true"></div>
          <img class="connect-bee" :src="logo" alt="" />
          <span class="connect-premium">Premium</span>
          <h4>Let’s connect your agent</h4>
          <p>I do the work with your AI assistant, right on your computer{{ folder ? ', in ' : '.' }}<b v-if="folder">{{ folder }}</b>{{ folder ? '.' : '' }} Your requests wait here until it’s on.</p>
          <p class="connect-premium-note">Working with your agent is part of Premium, included with How I Premium and VIP. Your board stays free. <a href="https://heymaybee.com/#premium" target="_blank" rel="noopener">What’s Premium?</a></p>
        </div>
        <p class="connect-label">Which assistant do you use?</p>
        <div class="connect-chips" role="tablist">
          <button v-for="t in AGENTS" :key="t.id" :class="{ on: agentTab === t.id }" role="tab" :aria-selected="agentTab === t.id" @click="agentTab = t.id">{{ t.label }}</button>
        </div>
        <ol class="connect-steps">
          <li v-for="(st, i) in steps" :key="agentTab + i" :style="{ animationDelay: (i * 80) + 'ms' }"><span class="connect-num">{{ i + 1 }}</span><span v-html="st"></span></li>
        </ol>
        <!-- Claude connects by itself (the folder's session hook); the message is for Codex, and a fallback for Claude -->
        <div v-if="agentTab !== 'claude'" class="connect-msg"><span>{{ CONNECT_MESSAGE }}</span><button @click="copyMessage">{{ copied ? 'Copied ✓' : 'Copy' }}</button></div>
        <p v-else class="connect-foot">Not connecting? Type <code>/maybee</code> in that session, or send: “{{ CONNECT_MESSAGE }}” <button class="connect-copy" @click="copyMessage">{{ copied ? 'Copied ✓' : 'Copy' }}</button></p>
        <p v-if="folder" class="connect-foot">Your agent has to be open in <b>{{ folder }}</b>, the folder Maybee has open. One open in another folder won’t show up here.</p>
        <div class="connect-wait" aria-live="polite"><span class="dots"><i></i><i></i><i></i></span><span>Waiting for your agent. I turn green the moment it’s here.</span></div>
        <p class="connect-foot">{{ heard }} It stays connected while you keep it open.</p>
      </div>
      <p v-if="groups.length" class="connect-label">Recent requests</p>
      <div v-else-if="claude.listening" class="tray-empty">No requests yet.</div>
      <!-- one row per card: the requests about the same card sit together. The row is a link: it opens the card with its chat showing,
           where the answers are. The list itself never shows the conversation. -->
      <button v-for="g in groups" :key="g.key" class="req" :class="g.status" @click="openGroup(g)" :title="g.path ? 'Open the card and its chat' : ''">
        <span class="st" :title="statusText(g)">{{ g.status === 'done' ? '✓' : '' }}</span>
        <span class="req-main">
          <span class="req-top"><b>{{ g.title }}</b><span class="when">{{ g.status === 'done' ? ago(g.at) : statusText(g) }}</span></span>
          <span class="ask">{{ what(g.last) }}<template v-if="g.count > 1"> · {{ g.count }} requests</template></span>
        </span>
      </button>
    </div>
  </div>
</template>
