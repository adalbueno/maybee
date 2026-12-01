// "Busy bee", the board version: the same game as game.js, drawn as the Maybee board itself. The whole page looks like the
// app (the header, the four columns, the idea bar at the bottom) and the bee flies over the board. Each idea caught lands
// in Maybe and pushes the others along, Maybe → Next → Now → Done, where they pile up as small cards. A golden card goes
// straight to Done; distractions (notifications) knock a card back to Maybe. No game over.
//
// playWhileLoading(host, { logo, titles, progress }) → { ready, stop }, like game.js.

const CSS = `
#maybee-connect.mc-g2-host { padding: 0; display: block; }
.g2 { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--page); color: var(--ink); font-family: var(--sans); transition: opacity .35s ease; }
.g2.out, .g2-stage.out { opacity: 0; }
.g2-stage { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; padding: 24px 16px; background: var(--page); transition: opacity .35s ease; overflow: hidden; }
.g2-glow { position: absolute; width: 900px; height: 600px; border-radius: 50%; background: radial-gradient(closest-side, var(--accent-soft), transparent); top: 50%; left: 50%; transform: translate(-50%, -55%); pointer-events: none; }
.g2.g2-mock { position: relative; inset: auto; width: min(920px, 100%); height: min(540px, calc(100vh - 230px)); border-radius: 28px; border: 1px solid var(--line); box-shadow: 0 24px 70px #16151320, 0 2px 8px #1615130d; overflow: hidden; animation: g2-in .5s cubic-bezier(.2,.9,.3,1.1) .1s both; }
.g2-mock .g2-head { padding-top: 14px; }
.g2-intro { position: relative; text-align: center; max-width: 620px; animation: g2-in .5s ease both; }
.g2-intro h1 { margin: 0 0 6px; font-size: clamp(24px, 3.4vw, 34px); letter-spacing: -.035em; line-height: 1.15; color: var(--ink); }
.g2-intro p { margin: 0; font-size: 16px; line-height: 1.5; color: var(--ink-2, #55524a); }
@keyframes g2-in { from { opacity: 0; transform: translateY(14px) scale(.98); } }
/* shorter screens: the title gets smaller, then its line goes, then the title, so the game keeps its room */
@media (max-height: 760px) { .g2-stage { gap: 12px; padding-top: 16px; } .g2-intro h1 { font-size: 24px; margin-bottom: 4px; } .g2-intro p { font-size: 14px; } .g2.g2-mock { height: calc(100dvh - 150px); } }
@media (max-height: 600px) { .g2-intro p { display: none; } .g2.g2-mock { height: calc(100dvh - 84px); } .g2-head { padding: 8px 16px 6px; } .g2-head img { height: 24px; } .g2-head b { font-size: 16px; } .g2-foot { padding: 4px 12px 10px; } .g2-input { min-height: 42px; padding-top: 4px; padding-bottom: 4px; } }
@media (max-height: 460px) { .g2-intro { display: none; } .g2-stage { padding: 10px; } .g2.g2-mock { height: calc(100dvh - 20px); } }
@media (max-width: 560px) { .g2-stage { padding: 14px 10px 10px; gap: 12px; } .g2-intro h1 { font-size: 22px; } .g2-intro p { font-size: 14px; } .g2.g2-mock { height: calc(100dvh - 130px); border-radius: 22px; } .g2-input { font-size: 13px; padding-left: 14px; } .g2-open { padding: 10px 14px; font-size: 13px; } }
.g2-head { display: flex; align-items: center; gap: 10px; padding: 16px 24px 10px; }
.g2-head img { height: 30px; width: auto; }
.g2-head b { font-size: 19px; letter-spacing: -.03em; margin-right: 10px; }
.g2-status { flex: 1; min-width: 0; font-size: 14px; color: var(--ink-2, #55524a); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.g2-status em { font-style: normal; color: var(--ink-3, #8b877c); margin-left: 6px; }
.g2-best { font-size: 12.5px; font-weight: 600; color: var(--ink-3, #8b877c); white-space: nowrap; }
.g2-bar { height: 3px; margin: 0 24px; border-radius: 99px; background: var(--line); overflow: hidden; }
.g2-bar i { display: block; height: 100%; width: 35%; border-radius: inherit; background: var(--accent); animation: g2-slide 1.5s ease-in-out infinite; }
.g2-bar.full i { width: 100%; animation: none; }
@keyframes g2-slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(290%); } }
.g2 canvas { flex: 1; min-height: 0; width: 100%; display: block; touch-action: none; outline: none; cursor: pointer; }
.g2-foot { padding: 6px 16px 16px; }
.g2-input { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 8px 8px 8px 18px; border-radius: 26px; background: var(--card-hi); border: 1px solid var(--line); box-shadow: 0 6px 24px #1615130f; font-size: 14.5px; color: var(--ink-3, #8b877c); }
.g2-input .g2-msg { flex: 1; min-width: 0; }
.g2-input kbd { font: 700 11.5px var(--sans); background: var(--card); color: var(--ink); border-radius: 6px; padding: 2px 7px; }
.g2-input.ready { border-color: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft), 0 6px 24px #1615130f; color: var(--ink); }
.g2-input.ready .g2-msg { font-weight: 700; }
.g2-open { border: 0; border-radius: 99px; padding: 11px 20px; background: var(--ink); color: #fff; font: 700 14px var(--sans); cursor: pointer; }
.g2-open:hover { transform: scale(1.02); }
@media (max-width: 560px) { .g2-head b, .g2-best { display: none; } .g2-head { padding: 14px 16px 8px; } .g2-bar { margin: 0 16px; } }
`

const IDEAS = ['Write the newsletter', 'Call the accountant', 'Plan the launch', 'Draft the proposal', 'Fix the website', 'Record a video',
  'Book the trip', 'Reply to Ana', 'Update the deck', 'Read that book', 'Clean the inbox', 'Post on LinkedIn', 'Sketch the logo', 'Price the course']
const PESTS = [{ icon: '🔔', label: 'Ping!' }, { icon: '📅', label: 'Meeting!' }, { icon: '📧', label: 'Email!' }, { icon: '📱', label: 'Just a scroll…' }]
const BEST_KEY = 'maybee-game-best'

const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

// mockup: the same board, inside a browser window centred on the page (game3), instead of the whole page.
// visit: no folder is loading (a phone, or a browser without folder access): just the game, with { status, note, action }
// in place of the progress ("Maybee opens on a computer…", a button to copy the link).
export function playWhileLoading(host, { logo, titles = () => [], progress = () => '', mockup = false, visit = null } = {}) {
  if (!document.getElementById('mc-g2-css')) {
    const style = document.createElement('style')
    style.id = 'mc-g2-css'
    style.textContent = CSS
    document.head.appendChild(style)
  }
  host.classList.add('mc-g2-host')
  const board = `<section class="g2${mockup ? ' g2-mock' : ''}" aria-label="Maybee is getting your board ready">
    <header class="g2-head"><img src="${logo}" alt="" /><b>Maybee</b><span class="g2-status">${mockup ? 'Reading your folder…' : 'Getting your board ready…'}<em></em></span><span class="g2-best"></span></header>
    <div class="g2-bar"><i></i></div>
    <canvas tabindex="0" aria-label="A small game while Maybee reads your folder: use the up and down arrows to fly"></canvas>
    <footer class="g2-foot"><div class="g2-input"><span class="g2-msg"><kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>&nbsp; to fly · catch the ideas, dodge the distractions</span></div></footer>
  </section>`
  // what the wait is, in plain words, above the game
  const intro = visit
    ? { title: visit.title || 'Maybee opens on a computer', text: visit.text || '' }
    : { title: 'Getting your board ready', text: 'The first time takes a few seconds. Grab a coffee ☕, or relax with a little game while you wait.' }
  host.innerHTML = mockup ? `<div class="g2-stage"><div class="g2-glow" aria-hidden="true"></div><div class="g2-intro"><h1>${intro.title}</h1><p>${intro.text}</p></div>${board}</div>` : board
  const root = host.querySelector('.g2')
  const canvas = root.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const statusEl = root.querySelector('.g2-status em')
  const bestEl = root.querySelector('.g2-best')
  const input = root.querySelector('.g2-input')
  const bee = new Image()
  bee.src = logo
  const touch = matchMedia('(pointer: coarse)').matches
  if (touch) root.querySelector('.g2-msg').textContent = 'Touch where the bee should go · catch the ideas, dodge the distractions'
  if (visit) {
    root.querySelector('.g2-status').textContent = visit.status || ''
    root.querySelector('.g2-bar').style.visibility = 'hidden'
    root.querySelector('.g2-msg').textContent = visit.note || ''
    if (visit.action) {
      const b = document.createElement('button')
      b.className = 'g2-open'
      b.textContent = visit.action.label
      b.addEventListener('click', () => visit.action.onClick(b))
      input.appendChild(b)
    }
  }

  const C = {
    ink: token('--ink', '#161513'), card: token('--card', '#f2f1ec'), hi: token('--card-hi', '#fff'), line: token('--line', '#ebe9e2'),
    accent: token('--accent', '#ffd60a'), soft: token('--accent-soft', '#fff6c2'), good: token('--good', '#2f9e5b'), bad: token('--bad', '#e0503a'),
    sans: token('--sans', 'system-ui'),
  }
  const COLS = [
    { name: 'Maybe', dot: '#b9b4a8', fill: C.card },
    { name: 'Next', dot: '#3b82f6', fill: C.card },
    { name: 'Now', dot: C.accent, fill: '#f6f1df' },
    { name: 'Done', dot: C.good, fill: '#eef3ea' },
  ]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---- size ----
  let W = 0, H = 0, k = 1 // k: how big everything is drawn, from the height the game has (1 at 520 px and more)
  const PAD = 14, GAP = 10
  let HEAD = 54, TOP = 60
  let PLAY_BOTTOM = 0 // the bee flies between TOP and here; the piles sit below
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = canvas.clientWidth; H = canvas.clientHeight
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    k = Math.max(0.6, Math.min(1, H / 520))
    HEAD = 54 * k; TOP = HEAD + 6 * k
    PLAY_BOTTOM = H - pileHeight() - 16 * k
    me.y = Math.min(Math.max(me.y || (TOP + PLAY_BOTTOM) / 2, TOP + 30 * k), PLAY_BOTTOM - 30 * k)
  }
  const pileHeight = () => Math.min(180, Math.max(70, H * 0.24))
  const colW = () => (W - PAD * 2 - GAP * 3) / 4
  const colLeft = i => PAD + i * (colW() + GAP)
  const colMid = i => colLeft(i) + colW() / 2

  // ---- state ----
  const me = { x: 0, y: 0, vx: 0, vy: 0, hitUntil: 0, shake: 0 }
  const cols = [0, 0, 0, 0]
  const pulse = [0, 0, 0, 0]
  let things = [], flying = [], floats = [], sparks = []
  let started = false, playedFor = 0, spawnIn = 0.5, t = 0
  let best = 0
  try { best = Number(localStorage.getItem(BEST_KEY)) || 0 } catch {}
  const bestBefore = best
  // a streak of ideas caught without a distraction; honey's focus mode; levels every 10 ideas done; a new best, once
  let combo = 0, focusUntil = 0, level = 1, cheered = false
  const LEVELS = ['Warming up', 'Buzzing', 'In the flow', 'On a roll', 'Unstoppable', 'Queen bee']
  let banner = null // { text, sub, life }: a level up or a new best, big in the middle
  const keys = { up: false, down: false, left: false, right: false }
  let touchDir = 0, touchDirX = 0

  const pick = list => list[Math.floor(Math.random() * list.length)]
  const ideaTitle = () => { const real = titles(); return real.length && Math.random() < 0.75 ? pick(real) : pick(IDEAS) }
  const CARD_W = () => Math.min(170, Math.max(120, W * 0.15)) * k, CARD_H = () => 42 * k

  function spawn() {
    const speedUp = Math.min(playedFor / 60, 1)
    const r = Math.random()
    const y = TOP + 34 * k + Math.random() * (PLAY_BOTTOM - TOP - 68 * k)
    if (playedFor > 8 && r < 0.035 && !things.some(o => o.kind === 'honey')) things.push({ kind: 'honey', x: W + 40, y, w: 44 * k, h: 44 * k, icon: '🍯', wob: Math.random() * 6 })
    else if (r < 0.1 + speedUp * 0.03) things.push({ kind: 'gold', x: W + 100, y, w: CARD_W(), h: CARD_H(), text: ideaTitle() })
    else if (r < 0.35 + speedUp * 0.12 + (level - 1) * 0.02) { const p = pick(PESTS); things.push({ kind: 'pest', x: W + 40, y, w: 44 * k, h: 44 * k, icon: p.icon, text: p.label, wob: Math.random() * 6 }) }
    else things.push({ kind: 'idea', x: W + 100, y, w: CARD_W(), h: CARD_H(), text: ideaTitle() })
  }
  function moveOn() {
    if (cols[2]) { cols[2]--; cols[3]++; pulse[3] = 1 }
    if (cols[1]) { cols[1]--; cols[2]++; pulse[2] = 1 }
    if (cols[0]) { cols[0]--; cols[1]++; pulse[1] = 1 }
    cols[0]++; pulse[0] = 1
  }
  function knockBack() { for (const i of [2, 1]) if (cols[i]) { cols[i]--; cols[0]++; pulse[0] = 1; pulse[i] = 1; return } }
  function saveBest() { if (cols[3] > best) { best = cols[3]; try { localStorage.setItem(BEST_KEY, String(best)) } catch {} } }
  function burst(x, y, n) { for (let i = 0; i < (reduce ? Math.ceil(n / 4) : n); i++) sparks.push({ x, y, vx: (Math.random() - 0.5) * 320, vy: (Math.random() - 0.8) * 280, life: 1 }) }
  function afterDone() {
    // a new level every 10 ideas done, a new best once
    const lv = 1 + Math.floor(cols[3] / 10)
    if (lv > level) { level = lv; banner = { text: `Level ${level}`, sub: LEVELS[Math.min(level - 1, LEVELS.length - 1)], life: 1.6 }; burst(W / 2, H / 2, 30) }
    if (!cheered && bestBefore > 0 && cols[3] > bestBefore) { cheered = true; banner = { text: 'New best! 🎉', sub: `${cols[3]} ideas done`, life: 1.8 }; burst(me.x, me.y, 30) }
    saveBest()
  }

  // ---- drawing ----
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }
  function font(weight, size) { ctx.font = `${weight} ${size}px ${C.sans}` }
  function fit(text, max) {
    let s = text
    while (ctx.measureText(s).width > max && s.length > 3) s = s.slice(0, -2)
    return s === text ? s : s.trimEnd() + '…'
  }
  function drawColumns() {
    const w = colW()
    for (let i = 0; i < 4; i++) {
      const x = colLeft(i), c = COLS[i]
      rr(x, 0, w, H, 22 * k); ctx.fillStyle = c.fill; ctx.fill()
      const hy = 27 * k
      // header: the dot, the name, the count (as on the board)
      const p = pulse[i]
      ctx.fillStyle = c.dot
      const narrow = w < 130, inset = narrow ? 12 : 20
      ctx.beginPath(); ctx.arc(x + inset, hy, (i === 3 ? (narrow ? 6 : 8) : 4.5) * k, 0, Math.PI * 2); ctx.fill()
      if (i === 3) { const m = (narrow ? 0.75 : 1) * k; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * k; ctx.beginPath(); ctx.moveTo(x + inset - 3.5 * m, hy); ctx.lineTo(x + inset - 0.7 * m, hy + 2.8 * m); ctx.lineTo(x + inset + 4 * m, hy - 2.5 * m); ctx.stroke() }
      ctx.fillStyle = C.ink; font(800, (narrow ? 12.5 : 17) * k); ctx.textBaseline = 'middle'
      ctx.fillText(c.name, x + inset + (narrow ? 10 : 14) * k, hy + 0.5)
      const nameW = ctx.measureText(c.name).width
      font(700, 12 * k)
      const label = String(cols[i]), lw = Math.max(22 * k, ctx.measureText(label).width + 12 * k)
      const scale = 1 + p * 0.35
      // the count beside the name; in a narrow column (a phone), under it
      const px = narrow ? x + inset - 4 + lw / 2 : x + inset + 22 * k + nameW + lw / 2, py = narrow ? 52 * k : hy + 0.5
      ctx.save(); ctx.translate(px, py); ctx.scale(scale, scale)
      rr(-lw / 2, -11 * k, lw, 22 * k, 11 * k); ctx.fillStyle = p > 0.05 ? C.accent : C.hi; ctx.fill()
      ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText(label, 0, 0.5)
      ctx.restore()
      // the pile: the ideas in this column, as small cards
      const n = cols[i], shown = Math.min(n, 8)
      const base = H - 16 * k, mh = 16 * k, mg = 5 * k
      for (let n2 = 0; n2 < shown; n2++) {
        const y = base - (n2 + 1) * (mh + mg)
        rr(x + 14, y, w - 28, mh, 6 * k)
        ctx.fillStyle = C.hi; ctx.fill()
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke()
        ctx.fillStyle = i === 3 ? C.good : '#dcd8cd' // a line of "text" on each small card
        rr(x + 24, y + 6 * k, Math.min(w - 60, 40 + ((n2 * 37) % 50)), 4 * k, 2); ctx.fill()
      }
      if (n > shown) { font(700, 11); ctx.fillStyle = '#8b877c'; ctx.textAlign = 'center'; ctx.fillText(`+${n - shown}`, x + w / 2, base - shown * (mh + mg) - 12); ctx.textAlign = 'left' }
    }
  }
  function drawCard(x, y, w, h, text, gold, alpha = 1, scale = 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(x, y); ctx.scale(scale, scale)
    ctx.shadowColor = '#16151324'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5
    rr(-w / 2, -h / 2, w, h, 13 * k); ctx.fillStyle = gold ? C.accent : C.hi; ctx.fill()
    ctx.shadowColor = 'transparent'
    if (!gold) { ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke() }
    ctx.fillStyle = gold ? C.ink : '#d9d5ca'
    rr(-w / 2 + 10 * k, -h / 2 + 11 * k, 3, h - 22 * k, 2); ctx.fill()
    ctx.fillStyle = C.ink; font(700, Math.max(11, 13 * k)); ctx.textBaseline = 'middle'
    ctx.fillText(fit((gold ? '★ ' : '') + text, w - 32 * k), -w / 2 + 20 * k, 0.5)
    ctx.restore()
  }
  function drawPest(o, now) {
    const r = 21 * k, calm = now < focusUntil // in focus mode the notifications are muted
    ctx.save()
    if (calm) ctx.globalAlpha = 0.35
    if (o.kind === 'honey') { ctx.shadowColor = '#ffd60a99'; ctx.shadowBlur = 22 } else { ctx.shadowColor = '#e0503a40'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4 }
    ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.fillStyle = o.kind === 'honey' ? C.soft : C.hi; ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = o.kind === 'honey' ? C.accent : '#f3c4bb'; ctx.lineWidth = 1.5; ctx.stroke()
    ctx.font = `${19 * k}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = C.ink
    ctx.fillText(o.icon, o.x, o.y + 1)
    if (o.kind === 'pest' && !calm) {
      // the red badge of a notification
      ctx.beginPath(); ctx.arc(o.x + r * 0.72, o.y - r * 0.72, 7.5 * k, 0, Math.PI * 2); ctx.fillStyle = C.bad; ctx.fill()
      ctx.fillStyle = '#fff'; font(800, 10 * k); ctx.fillText('1', o.x + r * 0.72, o.y - r * 0.72 + 0.5)
    }
    ctx.restore()
  }
  function drawBee(now) {
    const s = (W < 600 ? 44 : 54) * k
    const tilt = Math.max(-0.35, Math.min(0.35, me.vy / 900))
    const shake = me.shake > 0 ? Math.sin(now / 18) * 5 * me.shake : 0
    const bob = started ? 0 : Math.sin(now / 380) * 6
    ctx.save()
    ctx.translate(me.x + shake, me.y + bob)
    ctx.rotate(tilt)
    // a soft shadow on the board below
    ctx.save(); ctx.globalAlpha = 0.12; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.ellipse(0, s * 0.62, s * 0.35, 5 * k, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    // focus mode: a warm halo around the bee
    if (now < focusUntil) { const a = Math.min(1, (focusUntil - now) / 600); ctx.save(); ctx.globalAlpha = 0.5 * a; ctx.fillStyle = C.accent; ctx.beginPath(); ctx.arc(0, 0, s * (0.95 + Math.sin(now / 120) * 0.06), 0, Math.PI * 2); ctx.fill(); ctx.restore() }
    const flap = reduce ? 0.8 : 0.45 + Math.abs(Math.sin(now / 40)) * 0.55
    ctx.fillStyle = '#ffffffd9'; ctx.strokeStyle = '#16151322'; ctx.lineWidth = 1
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * s * 0.52, s * 0.02, 15 * k, (9 * flap + 2) * k, side * -0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke() }
    if (now < me.hitUntil && Math.floor(now / 90) % 2) ctx.globalAlpha = 0.4
    if (bee.complete && bee.naturalWidth) { const w = s * bee.naturalWidth / bee.naturalHeight; ctx.drawImage(bee, -w / 2, -s / 2, w, s) }
    else { ctx.fillStyle = C.accent; rr(-s / 2, -s / 2, s, s, 14); ctx.fill() }
    // the streak, beside the bee
    if (combo >= 2) { ctx.rotate(-tilt); font(800, 13 * k); ctx.fillStyle = '#a07c00'; ctx.textAlign = 'center'; ctx.fillText(`×${combo}`, 0, -s * 0.85) }
    ctx.restore()
  }

  // ---- the loop ----
  let last = performance.now(), raf = 0, stopped = false
  function frame(now) {
    if (stopped) return
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    t += dt
    if (!me.x) me.x = Math.max(70, colMid(0))

    const dir = (keys.down ? 1 : 0) - (keys.up ? 1 : 0) + touchDir
    me.vy += dir * 2800 * k * dt
    me.vy *= Math.pow(0.0025, dt)
    me.y += me.vy * dt
    // forwards and back too (← →), a little slower than up and down, over the first three columns
    const dirX = (keys.right ? 1 : 0) - (keys.left ? 1 : 0) + touchDirX
    me.vx += dirX * 2200 * dt
    me.vx *= Math.pow(0.0025, dt)
    me.x += me.vx * dt
    const left = 50, right = Math.max(left + 10, W * 0.72)
    if (me.x < left) { me.x = left; me.vx = 0 }
    if (me.x > right) { me.x = right; me.vx = 0 }
    const top = TOP + 30 * k, bottom = PLAY_BOTTOM - 30 * k
    if (me.y < top) { me.y = top; me.vy = 0 }
    if (me.y > bottom) { me.y = bottom; me.vy = 0 }
    me.shake = Math.max(0, me.shake - dt * 3)

    if (started) {
      playedFor += dt
      const speed = (190 + Math.min(playedFor * 4, 190)) * Math.max(1, W / 1000) * k * (1 + (level - 1) * 0.1)
      spawnIn -= dt
      if (spawnIn <= 0) { spawn(); spawnIn = Math.max(0.5, 1.1 - playedFor / 90) * (0.75 + Math.random() * 0.5) }
      for (const o of things) {
        o.x -= speed * dt * (o.kind === 'pest' ? 1.12 : 1)
        if (o.kind === 'pest' || o.kind === 'honey') o.y += Math.sin(t * 4 + o.wob) * 34 * k * dt
        // focus mode pulls the ideas near the bee towards it
        if (now < focusUntil && (o.kind === 'idea' || o.kind === 'gold') && Math.abs(o.x - me.x) < 260 * k) o.y += (me.y - o.y) * Math.min(1, dt * 5)
      }
      for (const o of things) {
        if (o.done) continue
        if (Math.abs(o.x - me.x) < o.w / 2 + 18 * k && Math.abs(o.y - me.y) < o.h / 2 + 18 * k) {
          o.done = true
          if (o.kind === 'honey') {
            focusUntil = now + 6000
            floats.push({ x: me.x + 34 * k, y: me.y - 34 * k, text: 'Focus mode!', color: '#a07c00', life: 1.4 })
            burst(o.x, o.y, 20)
          } else if (o.kind === 'pest') {
            if (now < focusUntil) { floats.push({ x: me.x + 34 * k, y: me.y - 34 * k, text: 'Ignored 😌', color: '#8b877c', life: 1 }); continue }
            if (now < me.hitUntil) continue
            me.hitUntil = now + 900; me.shake = 1
            if (combo >= 3) floats.push({ x: me.x + 34 * k, y: me.y - 52 * k, text: `Streak lost (×${combo})`, color: '#8b877c', life: 1 })
            combo = 0
            knockBack()
            floats.push({ x: me.x + 34 * k, y: me.y - 34 * k, text: o.text, color: C.bad, life: 1 })
          } else {
            const gold = o.kind === 'gold'
            const col = gold ? 3 : 0
            flying.push({ x: o.x, y: o.y, tx: colMid(col), ty: H - 16 * k - (Math.min(cols[col], 7) + 1) * 21 * k, p: 0, text: o.text, gold, w: o.w })
            if (gold) { cols[3]++; pulse[3] = 1; burst(o.x, o.y, 22) }
            else moveOn()
            combo++
            let text = gold ? 'Straight to Done!' : '+1 idea', color = gold ? '#a07c00' : C.ink
            // every 5 in a row: one more idea done
            if (combo % 5 === 0) { cols[3]++; pulse[3] = 1; text = `Focus streak ×${combo}! +1 done`; color = C.good; burst(me.x, me.y, 16) }
            floats.push({ x: me.x + 34 * k, y: me.y - 32 * k, text, color, life: 1.1 })
            afterDone()
          }
        }
      }
      things = things.filter(o => !o.done && o.x > -120)
    }
    for (const f of flying) f.p += dt * 2
    flying = flying.filter(f => f.p < 1)
    for (const f of floats) { f.y -= 30 * dt; f.life -= dt * 1.1 }
    floats = floats.filter(f => f.life > 0)
    for (const s of sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 520 * dt; s.life -= dt * 1.4 }
    sparks = sparks.filter(s => s.life > 0)
    for (let i = 0; i < 4; i++) pulse[i] = Math.max(0, pulse[i] - dt * 3)

    // draw
    ctx.save(); ctx.translate(0, 0)
    ctx.clearRect(0, 0, W, H)
    drawColumns()
    for (const o of things) o.kind === 'pest' || o.kind === 'honey' ? drawPest(o, now) : drawCard(o.x, o.y, o.w, o.h, o.text, o.kind === 'gold')
    for (const f of flying) {
      const e = 1 - Math.pow(1 - f.p, 3)
      const x = f.x + (f.tx - f.x) * e, y = f.y + (f.ty - f.y) * e - Math.sin(e * Math.PI) * 60
      drawCard(x, y, f.w, CARD_H(), f.text, f.gold, 1 - e * 0.4, 1 - e * 0.7)
    }
    for (const s of sparks) { ctx.globalAlpha = Math.max(0, s.life); ctx.fillStyle = C.accent; ctx.fillRect(s.x - 2.5, s.y - 2.5, 5, 5); ctx.globalAlpha = 1 }
    // a level up or a new best, big in the middle for a moment
    if (banner) {
      banner.life -= dt
      if (banner.life <= 0) banner = null
      else {
        const a = Math.min(1, banner.life * 2), pop = 1 + Math.max(0, banner.life - 1.3) * 0.6
        ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.translate(W / 2, (TOP + PLAY_BOTTOM) / 2 - 20 * k); ctx.scale(pop, pop)
        font(900, 34 * k); ctx.fillStyle = C.ink; ctx.fillText(banner.text, 0, 0)
        font(700, 15 * k); ctx.fillStyle = '#a07c00'; ctx.fillText(banner.sub, 0, 30 * k)
        ctx.restore()
      }
    }
    drawBee(now)
    for (const f of floats) {
      ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5))
      ctx.fillStyle = f.color; font(800, 15 * k); ctx.textBaseline = 'middle'
      ctx.fillText(f.text, f.x, f.y); ctx.restore()
    }
    if (!started) {
      ctx.save()
      const cx = W / 2, cy = (TOP + PLAY_BOTTOM) / 2
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      const small = W < 600
      font(800, (small ? 20 : Math.min(30, W / 22)) * k); ctx.fillStyle = C.ink
      ctx.fillText(visit || small ? 'Fly your ideas to Done' : 'While you wait: fly your ideas to Done', cx, cy - 14)
      font(500, (small ? 13.5 : 15) * k); ctx.fillStyle = '#6f6b61'
      ctx.fillText(touch ? 'Touch where the bee should go' : 'Use the arrow keys, or click where the bee should go', cx, cy + 20 * k)
      font(500, 13 * k); ctx.fillStyle = '#8b877c'
      ctx.fillText('5 in a row: a bonus · 🍯 honey: focus mode · every 10 done: a new level', cx, cy + 46 * k)
      ctx.restore()
    }
    ctx.restore()

    if (!visit) statusEl.textContent = progress()
    bestEl.textContent = [started ? `Level ${level} · ${LEVELS[Math.min(level - 1, LEVELS.length - 1)]}` : '', best ? `Best: ${best} done` : ''].filter(Boolean).join(' · ')
    const msg = input.querySelector('.g2-msg')
    if (readyShown && msg) msg.textContent = `Your board is ready${cols[3] ? ` · ${cols[3]} done` : ''}`
    raf = requestAnimationFrame(frame)
  }

  // ---- input ----
  const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' }
  const onKey = down => e => {
    const k = KEYS[e.code]
    if (!k) { if (down && e.code === 'Enter' && openNow) openNow(); return }
    e.preventDefault()
    e.stopImmediatePropagation() // the arrows are the game's: the board behind (a break) never gets them
    keys[k] = down
    if (down) { started = true; if (k === 'up' || k === 'down') me.vy += k === 'up' ? -280 : 280; else me.vx += k === 'left' ? -220 : 220 }
  }
  const keyDown = onKey(true), keyUp = onKey(false)
  window.addEventListener('keydown', keyDown, true)
  window.addEventListener('keyup', keyUp, true)
  const pointer = e => {
    if (e.type === 'pointerup' || e.type === 'pointercancel' || e.type === 'pointerleave') { touchDir = 0; touchDirX = 0; return }
    if (e.type === 'pointermove' && !e.buttons && e.pointerType === 'mouse') return
    const y = e.clientY - canvas.getBoundingClientRect().top
    const x = e.clientX - canvas.getBoundingClientRect().left
    touchDir = y < me.y - 10 ? -1 : y > me.y + 10 ? 1 : 0
    touchDirX = x < me.x - 14 ? -1 : x > me.x + 14 ? 1 : 0
    if (touchDir || touchDirX) started = true
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(type, pointer)
  const onResize = () => resize()
  window.addEventListener('resize', onResize)
  resize()
  canvas.focus({ preventScroll: true })
  raf = requestAnimationFrame(frame)

  // ---- the board is ready: the idea bar says so, with the button; the game goes on until it is pressed ----
  let readyShown = false, openNow = null
  function ready() {
    root.querySelector('.g2-bar').classList.add('full')
    root.querySelector('.g2-status').firstChild.textContent = 'Your board is ready'
    const h = host.querySelector('.g2-intro h1'), t = host.querySelector('.g2-intro p')
    if (h) h.textContent = 'Your board is ready ✨'
    if (t) t.textContent = started ? 'Finish your flight, or open it now.' : ''
    const fadeOut = () => new Promise(r => { (host.querySelector('.g2-stage') || root).classList.add('out'); setTimeout(r, 360) })
    if (!started) return fadeOut()
    readyShown = true
    return new Promise(resolve => {
      openNow = async () => { openNow = null; saveBest(); await fadeOut(); resolve() }
      input.classList.add('ready')
      const button = document.createElement('button')
      button.className = 'g2-open'
      button.textContent = 'Open my board →'
      button.addEventListener('click', () => openNow && openNow())
      input.appendChild(button)
    })
  }
  function stop() {
    stopped = true
    cancelAnimationFrame(raf)
    window.removeEventListener('keydown', keyDown, true)
    window.removeEventListener('keyup', keyUp, true)
    window.removeEventListener('resize', onResize)
    host.classList.remove('mc-g2-host')
  }
  return { ready, stop, get started() { return started } }
}
