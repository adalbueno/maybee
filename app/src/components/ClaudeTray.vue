<script setup>
import { ref, computed, watch } from 'vue'
import { claude, agentLabel, beeState } from '../ask.js'
import Bee from './Bee.vue'
const props = defineProps({ live: Boolean })
const emit = defineEmits(['open'])
// one bee: green = a session is listening, yellow = it is working on a request, red = the last request failed, grey = nobody listens (faded when the app is unreachable)
const state = computed(() => beeState(props.live))
const title = computed(() => ({ off: 'Offline: the app is not reachable', ok: 'Listening: ' + (agentLabel(claude.bridge) || 'a session') + ' answers your requests', busy: 'Working: ' + (agentLabel(claude.bridge) || 'a session') + ' is on a request', error: 'The last request failed: open the list to read why', idle: 'No session is listening' }[state.value]))
const open = ref(false)
const active = computed(() => claude.items.filter(i => i.status !== 'done').length)
const heard = computed(() => {
  if (!claude.heardAt) return 'No session has listened yet.'
  const m = Math.round((Date.now() - claude.heardAt) / 60000)
  return 'The last one stopped ' + (m < 1 ? 'a moment' : m < 60 ? m + ' min' : Math.round(m / 60) + ' h') + ' ago.'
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
  ? 'This folder is a Maybee project. Read AGENTS.md and start the Maybee listener now, then keep it running.'
  : 'Start the Maybee listener now (/maybee listen) and keep it running.'
const copied = ref(false)
async function copyMessage() {
  try { await navigator.clipboard.writeText(CONNECT_MESSAGE); copied.value = true; setTimeout(() => { copied.value = false }, 2000) } catch {}
}
const ago = iso => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min' : Math.round(m / 60) + ' h' }
</script>

<template>
  <div class="tray" @click.stop>
    <button class="tray-btn" :class="state" @click="open = !open" :title="title" aria-label="Assistant status">
      <Bee :state="state" :height="12" :party="party" /><span v-if="state === 'idle'" class="tray-connect">Connect your agent</span><small v-if="active">{{ active }}</small>
    </button>
    <div v-if="open" class="tray-pop">
      <!-- one line when all is well; the long explanation only when something needs doing -->
      <p class="tray-state" :class="{ on: claude.listening && state !== 'off' }">
        <i></i><b>{{ state === 'off' ? 'Offline' : claude.listening ? 'Listening' : 'Not listening' }}</b>
        <span v-if="state !== 'off' && agentLabel(claude.bridge)" class="who">{{ claude.listening ? '' : 'last: ' }}{{ agentLabel(claude.bridge) }}</span>
      </p>
      <p v-if="state === 'off'" class="tray-help">Maybee lost the connection to the app, so nothing updates by itself. Reload the page, and if it stays offline, start Maybee again.</p>
      <div v-else-if="!claude.listening" class="connect">
        <h4>Connect your agent</h4>
        <p class="tray-help">Maybee's work is done by your agent, on your computer, in {{ folder ? 'the folder ' : 'this Maybee folder' }}<b v-if="folder">{{ folder }}</b>. Your requests are saved and wait until it connects. {{ heard }}</p>
        <div class="connect-tabs" role="tablist">
          <button :class="{ on: agentTab === 'claude' }" @click="agentTab = 'claude'">Claude</button>
          <button :class="{ on: agentTab === 'codex' }" @click="agentTab = 'codex'">Codex</button>
          <button :class="{ on: agentTab === 'terminal' }" @click="agentTab = 'terminal'">Terminal</button>
        </div>
        <ol v-if="agentTab === 'claude'" class="connect-steps">
          <li>Open the <b>Claude</b> desktop app and go to <b>Code</b>.</li>
          <li>Start a session in {{ folder ? 'the folder' : 'your Maybee folder' }} <b v-if="folder">{{ folder }}</b>.</li>
          <li>Paste this message and send it:</li>
        </ol>
        <ol v-else-if="agentTab === 'codex'" class="connect-steps">
          <li>Open <b>Codex</b> in the ChatGPT desktop app.</li>
          <li>Choose {{ folder ? 'the folder' : 'your Maybee folder' }} <b v-if="folder">{{ folder }}</b> as the project.</li>
          <li>Paste this message and send it. Codex asks to run the listener outside its sandbox: allow it.</li>
        </ol>
        <ol v-else class="connect-steps">
          <li>Open a terminal in {{ folder ? 'the folder' : 'your Maybee folder' }} <b v-if="folder">{{ folder }}</b> (right-click it → Open in Terminal).</li>
          <li>Run <code>claude</code> or <code>codex</code>, then paste this message:</li>
        </ol>
        <div class="connect-msg"><span>{{ CONNECT_MESSAGE }}</span><button @click="copyMessage">{{ copied ? 'Copied' : 'Copy' }}</button></div>
        <p class="connect-wait"><i></i>Waiting for your agent… this turns green by itself when it connects.</p>
        <p class="tray-help">The connection lasts about 30 minutes at a time; the agent starts it again by itself while its session stays open.</p>
      </div>
      <div v-if="!claude.items.length" class="tray-empty">No requests yet.</div>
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
