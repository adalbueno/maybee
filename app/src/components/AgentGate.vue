<script>
// dev server only: read when the page loads, before the app rewrites its own address
const FORCED_AT_LOAD = import.meta.env.DEV ? new URLSearchParams(location.search).get('agent') : null
</script>

<script setup>
// The hosted app's door to the agent, in the onboarding's look: when an agent connects, a modal follows its How I membership
// check (remote/api.js, lib/membership.js). A member gets a short welcome; someone who has to log in gets one button that
// opens Skool; anyone else sees what the agent brings and how to get it (the members-only "sales" step). Closing it ("Not
// now") leaves a small notice at the top to come back. The local app never shows it: its membership is always 'member'.
import { ref, computed, watch } from 'vue'
import logo from '../assets/logo.png'
import { claude, agentName, refreshInbox } from '../ask.js'

const props = defineProps({
  onboardingNext: Boolean, // the first-run chat opens right after: it is the welcome then
  feature: { type: String, default: null }, // 'inbox', 'brain' or 'chat'
})
const emit = defineEmits(['close'])
const JOIN = 'https://www.skool.com/how-i-9301/about'
const dismissed = ref(false)
const welcome = ref(false)
const starting = ref(false)
const name = computed(() => agentName(claude.bridge) === 'An assistant' ? 'Your agent' : agentName(claude.bridge))

watch(() => claude.membership, (m, old) => {
  if (m === 'member' && old && !['member', 'none'].includes(old)) welcome.value = !props.onboardingNext
  if (m !== old && m !== 'member') dismissed.value = false
})
watch(() => claude.listening, on => { if (!on) { welcome.value = false; dismissed.value = false } })

// dev server only: ?agent=checking|login-ready|login|switching|denied|failed|welcome shows that modal, to look at it
const FORCED = FORCED_AT_LOAD
const mode = computed(() => {
  if (FORCED) return FORCED
  if (props.feature) return 'feature'
  if (!claude.listening) return null
  if (welcome.value) return 'welcome'
  if (['member', 'none'].includes(claude.membership)) return null
  return claude.membership // checking, login-ready, login, switching, denied, failed
})
const busy = computed(() => ['checking', 'login', 'switching'].includes(mode.value))

// "I have Premium": with an agent connected, check now; without one, the connect panel (the agent is what checks)
async function havePremium() {
  if (claude.listening) return logIn()
  emit('close')
  window.dispatchEvent(new CustomEvent('maybee:connect'))
}
const FEATURE = {
  inbox: { title: 'Your Inbox is Premium', text: 'The Inbox gathers what your agent made for you and what needs your OK, one line per card, like mail.' },
  brain: { title: 'Your Brain is Premium', text: 'The Brain keeps everything your project knows, your audience, your voice, your decisions, and lets you browse it, search it and ask it.' },
  chat: { title: 'Card chat is Premium', text: 'Chat with your agent from any card to ask questions, explore an idea or work on the next step.' },
}
async function logIn() {
  starting.value = true
  try { await fetch('/api/membership/login', { method: 'POST' }); await refreshInbox() } catch {}
  starting.value = false
}
const BRINGS = [
  ['Explores your ideas', 'Turns a rough thought into a clear idea: who it’s for, why now, and the first step.'],
  ['Gets it ready to start', 'Finds what could hold you back and leaves a plan you can start in one sitting.'],
  ['Gets it done', 'Press Do the next step and it does the work, while you watch the card move to Done.'],
]
const NOTICE = {
  checking: 'Checking your Premium membership…', 'login-ready': 'Your agent is waiting for a quick Premium check.',
  login: 'Log in to Skool in the window that opened.', switching: 'Log in to Skool with your member account, then close the window.',
  denied: 'Working with your agent is a Premium feature.', failed: 'I couldn’t check your Premium membership.',
}
</script>

<template>
  <div v-if="mode && !dismissed" class="onboarding-backdrop">
    <section class="gate" :class="{ sales: mode === 'denied' || mode === 'feature' }" role="dialog" aria-label="Your agent">
      <div class="gate-glow" aria-hidden="true"></div>
      <img class="gate-bee" :class="{ busy }" :src="logo" alt="" />

      <template v-if="mode === 'checking'">
        <h2>{{ name }} is here!</h2>
        <p>Give me a second: I’m checking your Premium membership before it starts on your requests.</p>
        <span class="gate-dots" aria-label="Checking"><i></i><i></i><i></i></span>
      </template>

      <template v-else-if="mode === 'login-ready'">
        <h2>One quick check</h2>
        <p>Working with your agent in Maybee is a <b>Premium</b> feature. Log in to Skool once so I can see your Premium membership.</p>
        <p class="gate-note">I’ll open How I on Skool. Log in there if it asks, and the window closes by itself. Next time I check quietly, without asking.</p>
        <button class="gate-go" :disabled="starting" @click="logIn">{{ starting ? 'Opening Skool…' : 'Log in to Skool' }}</button>
        <button class="gate-later" @click="dismissed = true">Not now</button>
      </template>

      <template v-else-if="mode === 'login'">
        <h2>Log in to Skool</h2>
        <p>Use the How I window that just opened. If it asks, log in; it closes by itself as soon as I see your membership.</p>
        <span class="gate-dots"><i></i><i></i><i></i></span>
      </template>

      <template v-else-if="mode === 'switching'">
        <h2>Log in with your member account</h2>
        <p>In the Skool window, log in with the account that has <b>Premium</b> (How I Premium or VIP). If another account is open there, log out first. Then close the window.</p>
        <span class="gate-dots"><i></i><i></i><i></i></span>
      </template>

      <template v-else-if="mode === 'denied'">
        <span class="gate-eyebrow">Premium feature</span>
        <h2>Let your agent do the work</h2>
        <p>{{ name }} is connected. Working with it in Maybee is a <b>Premium</b> feature, included with How I Premium and VIP. With Premium, your agent:</p>
        <ul class="gate-brings">
          <li v-for="[title, text] in BRINGS" :key="title"><span>✓</span><div><b>{{ title }}</b><small>{{ text }}</small></div></li>
        </ul>
        <p class="gate-free">Your board stays free to use, with or without an agent.</p>
        <a class="gate-go" :href="JOIN" target="_blank" rel="noopener">Get Premium</a>
        <button class="gate-alt" :disabled="starting" @click="logIn">{{ starting ? 'Opening Skool…' : 'I have Premium: log in' }}</button>
        <button class="gate-later" @click="dismissed = true">Not now</button>
      </template>

      <template v-else-if="mode === 'feature'">
        <span class="gate-eyebrow">Premium feature</span>
        <h2>{{ (FEATURE[feature] || FEATURE.inbox).title }}</h2>
        <p>{{ (FEATURE[feature] || FEATURE.inbox).text }} It comes with <b>Premium</b>, included with How I Premium and VIP, together with your agent:</p>
        <ul class="gate-brings">
          <li v-for="[title, text] in BRINGS" :key="title"><span>✓</span><div><b>{{ title }}</b><small>{{ text }}</small></div></li>
        </ul>
        <p class="gate-free">Your board stays free to use.</p>
        <a class="gate-go" :href="JOIN" target="_blank" rel="noopener">Get Premium</a>
        <button class="gate-alt" :disabled="starting" @click="havePremium">{{ claude.listening ? (starting ? 'Opening Skool…' : 'I have Premium: log in') : 'I have Premium: connect your agent' }}</button>
        <button class="gate-later" @click="emit('close')">Not now</button>
      </template>

      <template v-else-if="mode === 'failed'">
        <h2>I couldn’t check your membership</h2>
        <p>Maybe the Skool window closed before you logged in. Let’s try once more.</p>
        <button class="gate-go" :disabled="starting" @click="logIn">{{ starting ? 'Opening Skool…' : 'Try again' }}</button>
        <button class="gate-later" @click="dismissed = true">Not now</button>
      </template>

      <template v-else-if="mode === 'welcome'">
        <h2>You’re connected</h2>
        <p>{{ name }} is ready. Ask on any card, or press <b>Do the next step</b>, and watch it happen.</p>
        <button class="gate-go" @click="welcome = false">Let’zzz go</button>
      </template>
    </section>
  </div>
  <!-- closed with "Not now": a small notice to come back to it -->
  <div v-else-if="mode && dismissed" class="member-notice" role="status">
    <img :src="logo" alt="" :class="{ busy }" />
    <span>{{ NOTICE[mode] }}</span>
    <button @click="dismissed = false">{{ mode === 'denied' ? 'See Premium' : 'Open' }}</button>
  </div>
</template>

<style scoped>
.gate { position: relative; overflow: hidden; width: min(480px, 100%); max-height: calc(100vh - 48px); overflow-y: auto; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 40px 30px 24px; border-radius: 28px; background: var(--dark); color: #fff; box-shadow: 0 24px 80px #16151366; animation: gate-pop .35s ease both; scrollbar-width: none; }
.gate.sales { width: min(540px, 100%); }
.gate-glow { position: absolute; width: 360px; height: 360px; border-radius: 50%; top: 0; left: 50%; transform: translate(-50%, -35%); background: radial-gradient(circle, color-mix(in srgb, var(--accent) 45%, transparent), transparent 70%); pointer-events: none; animation: gate-glow 4s ease-in-out infinite; }
.gate-bee { position: relative; height: 84px; width: auto; transform-origin: 50% 85%; animation: gate-arrive .9s cubic-bezier(.2,.9,.3,1.3) both, gate-hover 3s ease-in-out .9s infinite; }
.gate-bee.busy { animation: gate-sway 1.6s ease-in-out infinite; }
.gate-eyebrow { position: relative; margin-top: 12px; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); }
.gate-eyebrow + h2 { margin-top: 6px; }
.gate h2 { position: relative; margin: 16px 0 8px; font-size: 28px; letter-spacing: -.04em; line-height: 1.15; }
.gate p { position: relative; margin: 0 0 12px; font-size: 15px; line-height: 1.55; color: #ffffffcc; }
.gate p b { color: #fff; }
.gate .gate-note { padding: 12px 14px; border-radius: 16px; background: #ffffff12; font-size: 13.5px; color: #ffffffb3; text-align: left; }
.gate-dots { position: relative; display: flex; gap: 6px; margin: 4px 0 8px; }
.gate-dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); animation: gate-dot 1.1s ease-in-out infinite; }
.gate-dots i:nth-child(2) { animation-delay: .16s; }
.gate-dots i:nth-child(3) { animation-delay: .32s; }
.gate-brings { position: relative; list-style: none; width: 100%; margin: 4px 0 12px; padding: 0; display: grid; gap: 8px; text-align: left; }
.gate-brings li { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 16px; background: #ffffff10; }
.gate-brings span { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--accent); color: var(--ink); font-size: 13px; font-weight: 800; }
.gate-brings b { display: block; font-size: 14.5px; }
.gate-brings small { display: block; margin-top: 2px; font-size: 13px; line-height: 1.45; color: #ffffffb3; }
.gate .gate-free { font-size: 13px; color: #ffffff99; margin-bottom: 14px; }
.gate-go { position: relative; display: block; width: 100%; box-sizing: border-box; margin-top: 4px; border: 0; padding: 14px 22px; border-radius: 99px; background: var(--accent); color: var(--ink); font: 700 15px var(--sans); text-decoration: none; cursor: pointer; transition: transform .12s ease; }
.gate-go:hover:not(:disabled) { transform: scale(1.02); }
.gate-go:disabled { opacity: .7; cursor: default; }
.gate-alt { position: relative; width: 100%; margin-top: 8px; border: 1px solid #ffffff33; padding: 12px 22px; border-radius: 99px; background: transparent; color: #fff; font: 700 14px var(--sans); cursor: pointer; }
.gate-alt:hover:not(:disabled) { background: #ffffff12; }
.gate-later { position: relative; margin-top: 6px; border: 0; background: transparent; padding: 10px; color: #ffffff99; font: 600 14px var(--sans); cursor: pointer; }
.gate-later:hover { color: #fff; }
@keyframes gate-pop { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
@keyframes gate-glow { 0%, 100% { opacity: .7; } 50% { opacity: 1; } }
@keyframes gate-arrive { from { opacity: 0; transform: translate(-50px, 25px) rotate(-25deg) scale(.6); } to { opacity: 1; transform: none; } }
@keyframes gate-hover { 0%, 100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(-6px) rotate(3deg); } }
@keyframes gate-sway { 0%, 100% { transform: rotate(-6deg); } 50% { transform: rotate(6deg); } }
@keyframes gate-dot { 0%, 60%, 100% { opacity: .35; transform: none; } 30% { opacity: 1; transform: translateY(-3px); } }
.gate.sales { padding-top: 28px; }
.gate.sales .gate-bee { height: 60px; }
.gate.sales h2 { margin-top: 10px; font-size: 25px; }
.gate.sales .gate-brings li { padding: 9px 12px; }
.gate.sales .gate-brings small { font-size: 12.5px; }
@media (max-height: 760px) { .gate { padding-top: 24px; } .gate-bee { height: 60px; } .gate h2 { margin-top: 10px; } }
@media (max-width: 640px) { .gate { padding: 32px 20px 20px; border-radius: 22px; } .gate h2 { font-size: 24px; } }
@media (prefers-reduced-motion: reduce) { .gate, .gate-glow, .gate-bee, .gate-dots i { animation: none; } }
</style>
