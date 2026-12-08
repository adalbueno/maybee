<script setup>
// The Inbox, like mail: one line per card. First the card, behind its column's badge; then the latest thing
// that arrived from it, only when there is room; then when. Unread lines are bold and on top. A card that waits for the
// owner carries a "Needs you" label: what it waits for lives on the card, not here. A line opens the card, where
// everything that arrived is, and counts it as seen. Every file change is in the Brain.
import { ref, computed } from 'vue'
import NoteChat from './NoteChat.vue'
const props = defineProps({ data: Object, activePath: String })
const emit = defineEmits(['open', 'seen', 'all-seen'])

// the chat at the bottom: typing filters both boxes, Enter asks Maybee (answer what needs you, act on what arrived)
const q = ref('')
const words = computed(() => q.value.toLowerCase().split(/\s+/).filter(Boolean))
const hit = (...texts) => { const t = texts.join(' ').toLowerCase(); return words.value.every(w => t.includes(w)) }
const items = computed(() => props.data?.items || [])
// one thread per card: unread threads first, then the rest, newest first in each. A thread that was unread keeps its
// place while the Inbox is open, so opening it does not make it jump away; the order settles on the next visit.
const wasUnread = new Set()
const threads = computed(() => {
  const by = new Map()
  for (const it of items.value) {
    const k = it.card || 'none'
    if (!by.has(k)) by.set(k, { key: k, card: it.card, title: it.cardTitle || 'Not on a card', stage: it.cardStage, waiting: it.waiting, items: [], time: 0, unread: 0 })
    const t = by.get(k)
    t.items.push(it); t.time = Math.max(t.time, it.time); if (!it.read) t.unread++
  }
  for (const t of by.values()) t.items.sort((a, b) => b.time - a.time)
  for (const t of by.values()) if (t.unread) wasUnread.add(t.key)
  const top = t => wasUnread.has(t.key) ? 1 : 0
  return [...by.values()].filter(t => hit(t.title, ...t.items.map(i => i.title || ''))).sort((a, b) => top(b) - top(a) || b.time - a.time)
})
const unread = computed(() => items.value.filter(i => !i.read).length)


// the card's column, in the board's colours
const STAGES = { maybe: ['Maybe', '#c9c4b6'], next: ['Next', '#4a7dff'], now: ['Now', '#f2b705'], done: ['Done', '#2f9e5b'], not: ['Not', '#e0503a'], routine: ['Routine', '#a56bdb'] }
const stageColor = s => (STAGES[s] || [, '#c9c4b6'])[1]
function when(t) {
  const d = new Date(t)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const that = new Date(d); that.setHours(0, 0, 0, 0)
  const diff = Math.round((today - that) / 86400000)
  if (diff === 0) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
const subject = it => it.title

// a thread opens its card (everything that arrived is under Work there); without a card, the one file
function openThread(t) {
  for (const it of t.items) if (!it.read) emit('seen', it)
  if (t.card) emit('open', { path: t.card, key: t.card })
  else if (t.items[0]?.file) emit('open', { path: t.items[0].file })
}
const empty = computed(() => q.value.trim() ? 'Nothing matches. Press Enter to ask Maybee instead.'
  : 'Nothing yet. When Maybee changes a card, makes something or needs you, it shows here.')
</script>

<template>
  <div class="ibx-shell">
  <section class="ibx">
    <header class="ibx-head">
      <h3>Inbox</h3>
      <small>{{ unread ? unread + ' new' : threads.length }}</small>
      <span class="ibx-actions">
        <button v-if="unread" class="ibx-link" @click="emit('all-seen')">Mark all as seen</button>
      </span>
    </header>
    <div class="ibx-list">
      <div v-for="t in threads" :key="t.key" class="ibx-row" :class="{ unread: t.unread, active: activePath && activePath === t.card }" :style="{ '--c': stageColor(t.stage) }" role="button" tabindex="0" :title="t.card ? 'Open the card' : t.items[0].file" @click="openThread(t)" @keydown.enter.self="openThread(t)">
        <em v-if="t.stage" class="ibx-tag" :title="'The card is in ' + STAGES[t.stage][0]">{{ STAGES[t.stage][0] }}</em>
        <em v-if="t.waiting" class="ibx-needs" :title="t.waiting">Needs you</em>
        <span class="ibx-text">
          <b class="ibx-name">{{ t.title }}</b>
          <span class="ibx-latest">{{ subject(t.items[0]) }}</span>
        </span>
        <span class="ibx-time">{{ when(t.time) }}</span>
      </div>
    </div>
    <p v-if="!threads.length" class="ibx-empty">{{ empty }}</p>
  </section>
  <!-- the same chat bar as the board's and the Brain's; with a card open beside, the message is about that card -->
  <NoteChat path="@inbox" title="Inbox" inline link-files :quick="false" :about="activePath || null" heading="Answer and act from the Inbox"
    :placeholder="activePath ? 'Answer, approve or ask about the open card…' : 'Approve what arrived, answer a card that needs you, or ask…'"
    empty="Nothing asked yet. Answer what needs you (&quot;the contract allows side projects&quot;), act on what arrived (&quot;approve the three drafts&quot;), or ask. Typing also filters the Inbox."
    @typing="t => q = t" @open="p => emit('open', { path: p })" />
  </div>
</template>

<style scoped>
.ibx-shell { height: 100%; display: flex; flex-direction: column; gap: 10px; }
.ibx-shell > .ibx { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 20px 22px; border-radius: 28px; background: color-mix(in srgb, var(--card), #4a7dff 3.5%); }
.ibx-head { display: flex; align-items: baseline; gap: 12px; margin: 2px 4px 16px; }
.ibx-head h3 { margin: 0; font-size: 22px; letter-spacing: -.03em; }
.ibx-head small { font-size: 13px; font-weight: 600; color: var(--ink-3); }
.ibx-actions { margin-left: auto; display: flex; gap: 14px; }
.ibx-link { border: 0; background: none; padding: 0; font: 600 13px var(--sans); color: var(--ink-2); cursor: pointer; }
.ibx-link:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
/* a mail list: white lines on the big card */
.ibx-list { display: flex; flex-direction: column; gap: 6px; }
.ibx-row { display: flex; align-items: center; gap: 12px; min-width: 0; padding: 13px 18px 13px 14px; background: var(--card-hi); border-radius: 16px; cursor: pointer; box-shadow: 0 1px 2px rgba(0, 0, 0, .04); transition: box-shadow .15s, transform .15s; }
.ibx-row:hover { box-shadow: 0 6px 22px rgba(0, 0, 0, .08); transform: translateY(-1px); }
/* one line high: when what is left beside the card's name is too narrow, the second text wraps below and is cut off */
.ibx-text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 14px; height: 21px; line-height: 21px; overflow: hidden; }
.ibx-name, .ibx-latest { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ibx-name { flex: 0 1 auto; max-width: 100%; font-size: 14.5px; letter-spacing: -.01em; }
.ibx-latest { flex: 1 1 240px; min-width: 0; font-size: 13.5px; color: var(--ink-3); }
/* read and unread, like mail: read lines are lighter and sit back a little; unread ones are bold and dark */
.ibx-row:not(.unread) { background: color-mix(in srgb, var(--card-hi) 55%, transparent); box-shadow: none; }
.ibx-row:not(.unread) .ibx-name { font-weight: 500; color: var(--ink-2); }
.ibx-row.unread .ibx-name { color: var(--ink); font-weight: 750; }
.ibx-row.unread .ibx-latest { color: var(--ink-2); }
.ibx-row.unread .ibx-time { color: var(--ink); font-weight: 700; }
/* the open card's line stays marked, read or not */
.ibx-row.active, .ibx-row.active:not(.unread) { background: var(--card-hi); box-shadow: 0 0 0 2px var(--ink); }
.ibx-tag { flex: none; width: 74px; box-sizing: border-box; padding: 3px 0; border-radius: 99px; text-align: center; font-style: normal; font-size: 11px; font-weight: 750; letter-spacing: .03em; text-transform: uppercase; color: color-mix(in srgb, var(--c), #000 45%); background: color-mix(in srgb, var(--c) 18%, #fff); }
.ibx-needs { flex: none; padding: 3px 9px; border-radius: 99px; font-style: normal; font-size: 11px; font-weight: 750; letter-spacing: .03em; text-transform: uppercase; background: var(--accent); color: var(--ink); }
.ibx-time { flex: none; font-size: 12.5px; font-weight: 600; color: var(--ink-3); }
.ibx-empty { margin: 18px 6px 4px; font-size: 13.5px; color: var(--ink-3); }
</style>
