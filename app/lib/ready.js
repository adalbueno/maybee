// The Inbox: what arrived for the owner, one thread per card, like mail.
// - output: a file put on a card by scripts/output.js (its "Ready on the card" line in logs/CHANGELOG.md);
// - change: what the agent changed on a card (its other lines in logs/CHANGELOG.md that name the card). The owner's own
//   changes, made in the app, are logged "(Maybee app)" and stay out, and so do the changes the owner asked for in that
//   card's own chat: the answer is already there.
// What waits for the owner is not a box of its own: it lives on the card (waiting_on_owner: in its frontmatter), and the
// thread carries it as a "Needs you" label. The raw history of every file stays in each card's Changes tab and in the Brain.
import fs from 'node:fs'
import path from 'node:path'
import { listRequests } from './requests.js'

const READY = /^- (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?: Ready on the card: (.+) \((ideas\/[^,]+\.md), ([^)]+)\)\s*$/
const DAYS = 30 // older items leave the list; they are still on their cards

// title and column of a card: a routine has its own column; a note outside ideas/ has none
function cardInfo(root, rel) {
  let head
  try { head = fs.readFileSync(path.join(root, rel), 'utf8').split(/\n---\s*\n/)[0] } catch { return null } // the card is gone
  const field = k => { const m = new RegExp('^' + k + ':\\s*"?(.+?)"?\\s*$', 'm').exec(head); return m ? m[1].replace(/\\"/g, '"') : null }
  const title = field('title') || path.basename(rel, '.md')
  const waiting = field('waiting_on_owner')
  if (!/^ideas\/[^/]+\.md$/.test(rel)) return { title, stage: null, waiting }
  const stage = field('type') === 'routine' && field('stage') !== 'not' ? 'routine' : (['maybe', 'next', 'now', 'done', 'not'].includes(field('stage')) ? field('stage') : 'maybe')
  return { title, stage, waiting }
}

// A changelog line: "- 2026-12-07 16:04: what changed (ideas/Card.md; app/x.css)". Its time, its text without the paths,
// and the cards it names.
const LINE = /^- (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?: (.+)$/
const CARD = /ideas\/[^/;,()]+?\.md/g
function parseLine(line) {
  const m = LINE.exec(line)
  if (!m) return null
  const time = new Date(`${m[1]}T${m[2] || '12:00'}:00`).getTime()
  const text = m[3].replace(/\s*\((?=[^()]*ideas\/)[^()]*\)\s*$/, '').trim()
  return { time, text, cards: [...new Set(m[3].match(CARD) || [])] }
}

// The windows in which the owner was talking with the agent in a card's chat: changes to that card then were asked for.
function askedWindows(root) {
  const by = new Map()
  let reqs = []
  try { reqs = listRequests(root) } catch {}
  for (const r of reqs) {
    if (!r.path || !/^ideas\//.test(r.path)) continue
    const from = Date.parse(r.at) - 60000
    const to = (Date.parse(r.doneAt) || Date.now()) + 120000
    if (!Number.isFinite(from)) continue
    if (!by.has(r.path)) by.set(r.path, [])
    by.get(r.path).push([from, to])
  }
  return by
}

export function ready(root, seen) {
  const since = Date.now() - DAYS * 86400000
  let log = ''
  try { log = fs.readFileSync(path.join(root, 'logs', 'CHANGELOG.md'), 'utf8') } catch {}
  const asked = askedWindows(root)
  const wasAsked = (card, t) => (asked.get(card) || []).some(([a, b]) => t >= a && t <= b)
  // outputs: the newest line wins for a file that was put on its card again
  const byFile = new Map()
  const changes = []
  for (const line of log.split('\n')) {
    const r = READY.exec(line)
    if (r) {
      const time = new Date(`${r[1]}T${r[2] || '12:00'}:00`).getTime()
      if (time < since) continue
      const [, , , what, card, file] = r
      byFile.set(file, { type: 'output', key: 'ready:out:' + file, time, title: what, file, card })
      continue
    }
    if (line.includes('(Maybee app)')) continue
    const c = parseLine(line)
    if (!c || c.time < since || !c.text) continue
    for (const card of c.cards) {
      if (wasAsked(card, c.time)) continue
      changes.push({ type: 'change', key: 'ready:chg:' + card, time: c.time, title: c.text, card })
    }
  }
  const items = [...byFile.values(), ...changes]
  for (const it of items) {
    const info = it.card ? cardInfo(root, it.card) : null
    it.cardTitle = info?.title || null
    it.cardStage = info?.stage || null
    it.waiting = info?.waiting || null
    // the line often starts with the card's title, which the thread already shows
    if (it.cardTitle && it.title.startsWith(it.cardTitle + ': ')) it.title = it.title.slice(it.cardTitle.length + 2).replace(/^./, c => c.toUpperCase())
    if (!it.cardTitle) it.card = null // a chat outside a note (the About page, the board) or a card that is gone
    // a change counts as seen once its card was opened after it
    const at = Math.max(seen.baseline || 0, seen.items[it.key] || 0, it.card ? seen.items[it.card] || 0 : 0)
    it.read = it.time <= at
  }
  // the thread already carries the "Needs you" label, so the line says only what is waited for
  for (const it of items) if (it.waiting) it.title = it.title.replace(/^Waiting on you: (.)/, (_, c) => c.toUpperCase())
  const out = items.filter(it => it.card || it.type === 'output')
  out.sort((a, b) => b.time - a.time)
  return { items: out, unread: out.filter(i => !i.read).length }
}
