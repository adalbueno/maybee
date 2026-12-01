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
.g2.g2-mock { position: relative; inset: auto; width: min(940px, 100%, (100vh - 150px) * 1.6); height: min(590px, calc(100vh - 150px)); border-radius: 20px; border: 1px solid var(--line); box-shadow: 0 30px 90px #1615132e, 0 4px 14px #16151314; overflow: hidden; animation: g2-in .5s cubic-bezier(.2,.9,.3,1.1) both; }
.g2-chrome { display: flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; background: var(--card); border-bottom: 1px solid var(--line); flex: none; }
.g2-chrome i { width: 11px; height: 11px; border-radius: 50%; background: #dcd8cd; }
.g2-chrome i:nth-child(1) { background: #ff5f57; } .g2-chrome i:nth-child(2) { background: #febc2e; } .g2-chrome i:nth-child(3) { background: #28c840; }
.g2-chrome span { margin: 0 auto; transform: translateX(-24px); padding: 4px 16px; border-radius: 8px; background: var(--card-hi); font-size: 12px; color: var(--ink-3, #8b877c); }
.g2-caption { position: relative; margin: 0; max-width: 560px; text-align: center; font-size: 14px; line-height: 1.5; color: var(--ink-3, #8b877c); }
@keyframes g2-in { from { opacity: 0; transform: translateY(14px) scale(.98); } }
@media (max-width: 560px) { .g2-chrome { display: none; } .g2-caption { display: none; } .g2-stage { padding: 10px; } .g2.g2-mock { height: calc(100dvh - 20px); border-radius: 18px; } .g2-input { font-size: 13px; padding-left: 14px; } .g2-open { padding: 10px 14px; font-size: 13px; } }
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
  const board = `<section class="g2${mockup ? ' g2-mock' : ''}" aria-label="Maybee is getting your board ready">${mockup ? '<div class="g2-chrome"><i></i><i></i><i></i><span>my.heymaybee.com</span></div>' : ''}
    <header class="g2-head"><img src="${logo}" alt="" /><b>Maybee</b><span class="g2-status">Getting your board ready…<em></em></span><span class="g2-best"></span></header>
    <div class="g2-bar"><i></i></div>
    <canvas tabindex="0" aria-label="A small game while Maybee reads your folder: use the up and down arrows to fly"></canvas>
    <footer class="g2-foot"><div class="g2-input"><span class="g2-msg"><kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>&nbsp; to fly · catch the ideas, dodge the distractions</span></div></footer>
  </section>`
  host.innerHTML = mockup ? `<div class="g2-stage"><div class="g2-glow" aria-hidden="true"></div>${board}<p class="g2-caption">Maybee is reading your folder for the first time. Play a little while it gets your board ready.</p></div>` : board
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
    const cap = host.querySelector('.g2-caption')
    if (cap) cap.textContent = visit.caption || ''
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
  let W = 0, H = 0
  const PAD = 14, GAP = 10, HEAD = 54, TOP = HEAD + 6
  let PLAY_BOTTOM = 0 // the bee flies between TOP and here; the piles sit below
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = canvas.clientWidth; H = canvas.clientHeight
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    PLAY_BOTTOM = H - pileHeight() - 16
    me.y = Math.min(Math.max(me.y || (TOP + PLAY_BOTTOM) / 2, TOP + 30), PLAY_BOTTOM - 30)
  }
  const pileHeight = () => Math.min(180, Math.max(90, H * 0.24))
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
  const keys = { up: false, down: false, left: false, right: false }
  let touchDir = 0, touchDirX = 0

  const pick = list => list[Math.floor(Math.random() * list.length)]
  const ideaTitle = () => { const real = titles(); return real.length && Math.random() < 0.75 ? pick(real) : pick(IDEAS) }
  const CARD_W = () => Math.min(170, Math.max(120, W * 0.15)), CARD_H = 42

  function spawn() {
    const speedUp = Math.min(playedFor / 60, 1)
    const r = Math.random()
    const y = TOP + 34 + Math.random() * (PLAY_BOTTOM - TOP - 68)
    if (r < 0.07 + speedUp * 0.03) things.push({ kind: 'gold', x: W + 100, y, w: CARD_W(), h: CARD_H, text: ideaTitle() })
    else if (r < 0.32 + speedUp * 0.12) { const p = pick(PESTS); things.push({ kind: 'pest', x: W + 40, y, w: 44, h: 44, icon: p.icon, text: p.label, wob: Math.random() * 6 }) }
    else things.push({ kind: 'idea', x: W + 100, y, w: CARD_W(), h: CARD_H, text: ideaTitle() })
  }
  function moveOn() {
    if (cols[2]) { cols[2]--; cols[3]++; pulse[3] = 1 }
    if (cols[1]) { cols[1]--; cols[2]++; pulse[2] = 1 }
    if (cols[0]) { cols[0]--; cols[1]++; pulse[1] = 1 }
    cols[0]++; pulse[0] = 1
  }
  function knockBack() { for (const i of [2, 1]) if (cols[i]) { cols[i]--; cols[0]++; pulse[0] = 1; pulse[i] = 1; return } }
  function saveBest() { if (cols[3] > best) { best = cols[3]; try { localStorage.setItem(BEST_KEY, String(best)) } catch {} } }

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
      rr(x, 0, w, H, 22); ctx.fillStyle = c.fill; ctx.fill()
      // header: the dot, the name, the count (as on the board)
      const p = pulse[i]
      ctx.fillStyle = c.dot
      const narrow = w < 130, inset = narrow ? 12 : 20
      ctx.beginPath(); ctx.arc(x + inset, 27, i === 3 ? (narrow ? 6 : 8) : 4.5, 0, Math.PI * 2); ctx.fill()
      if (i === 3) { const k = narrow ? 0.75 : 1; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + inset - 3.5 * k, 27); ctx.lineTo(x + inset - 0.7 * k, 29.8 * k + 27 * (1 - k)); ctx.lineTo(x + inset + 4 * k, 27 - 2.5 * k); ctx.stroke() }
      ctx.fillStyle = C.ink; font(800, narrow ? 12.5 : 17); ctx.textBaseline = 'middle'
      ctx.fillText(c.name, x + inset + (narrow ? 10 : 14), 27.5)
      const nameW = ctx.measureText(c.name).width
      font(700, 12)
      const label = String(cols[i]), lw = Math.max(22, ctx.measureText(label).width + 12)
      const scale = 1 + p * 0.35
      // the count beside the name; in a narrow column (a phone), under it
      const px = narrow ? x + inset - 4 + lw / 2 : x + 42 + nameW + lw / 2, py = narrow ? 52 : 27.5
      ctx.save(); ctx.translate(px, py); ctx.scale(scale, scale)
      rr(-lw / 2, -11, lw, 22, 11); ctx.fillStyle = p > 0.05 ? C.accent : C.hi; ctx.fill()
      ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.fillText(label, 0, 0.5)
      ctx.restore()
      // the pile: the ideas in this column, as small cards
      const n = cols[i], shown = Math.min(n, 8)
      const base = H - 16, mh = 16, mg = 5
      for (let k = 0; k < shown; k++) {
        const y = base - (k + 1) * (mh + mg)
        rr(x + 14, y, w - 28, mh, 6)
        ctx.fillStyle = C.hi; ctx.fill()
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke()
        ctx.fillStyle = i === 3 ? C.good : '#dcd8cd' // a line of "text" on each small card
        rr(x + 24, y + 6, Math.min(w - 60, 40 + ((k * 37) % 50)), 4, 2); ctx.fill()
      }
      if (n > shown) { font(700, 11); ctx.fillStyle = '#8b877c'; ctx.textAlign = 'center'; ctx.fillText(`+${n - shown}`, x + w / 2, base - shown * (mh + mg) - 12); ctx.textAlign = 'left' }
    }
  }
  function drawCard(x, y, w, h, text, gold, alpha = 1, scale = 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(x, y); ctx.scale(scale, scale)
    ctx.shadowColor = '#16151324'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5
    rr(-w / 2, -h / 2, w, h, 13); ctx.fillStyle = gold ? C.accent : C.hi; ctx.fill()
    ctx.shadowColor = 'transparent'
    if (!gold) { ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke() }
    ctx.fillStyle = gold ? C.ink : '#d9d5ca'
    rr(-w / 2 + 10, -h / 2 + 11, 3, h - 22, 2); ctx.fill()
    ctx.fillStyle = C.ink; font(700, 13); ctx.textBaseline = 'middle'
    ctx.fillText(fit((gold ? '★ ' : '') + text, w - 32), -w / 2 + 20, 0.5)
    ctx.restore()
  }
  function drawPest(o) {
    ctx.save()
    ctx.shadowColor = '#e0503a40'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4
    ctx.beginPath(); ctx.arc(o.x, o.y, 21, 0, Math.PI * 2); ctx.fillStyle = C.hi; ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = '#f3c4bb'; ctx.lineWidth = 1.5; ctx.stroke()
    ctx.font = '19px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = C.ink
    ctx.fillText(o.icon, o.x, o.y + 1)
    // the red badge of a notification
    ctx.beginPath(); ctx.arc(o.x + 15, o.y - 15, 7.5, 0, Math.PI * 2); ctx.fillStyle = C.bad; ctx.fill()
    ctx.fillStyle = '#fff'; font(800, 10); ctx.fillText('1', o.x + 15, o.y - 14.5)
    ctx.restore()
  }
  function drawBee(now) {
    const s = W < 600 ? 44 : 54
    const tilt = Math.max(-0.35, Math.min(0.35, me.vy / 900))
    const shake = me.shake > 0 ? Math.sin(now / 18) * 5 * me.shake : 0
    const bob = started ? 0 : Math.sin(now / 380) * 6
    ctx.save()
    ctx.translate(me.x + shake, me.y + bob)
    ctx.rotate(tilt)
    // a soft shadow on the board below
    ctx.save(); ctx.globalAlpha = 0.12; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.ellipse(0, s * 0.62, s * 0.35, 5, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    const flap = reduce ? 0.8 : 0.45 + Math.abs(Math.sin(now / 40)) * 0.55
    ctx.fillStyle = '#ffffffd9'; ctx.strokeStyle = '#16151322'; ctx.lineWidth = 1
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * s * 0.52, s * 0.02, 15, 9 * flap + 2, side * -0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke() }
    if (now < me.hitUntil && Math.floor(now / 90) % 2) ctx.globalAlpha = 0.4
    if (bee.complete && bee.naturalWidth) { const w = s * bee.naturalWidth / bee.naturalHeight; ctx.drawImage(bee, -w / 2, -s / 2, w, s) }
    else { ctx.fillStyle = C.accent; rr(-s / 2, -s / 2, s, s, 14); ctx.fill() }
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
    me.vy += dir * 2800 * dt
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
    const top = TOP + 30, bottom = PLAY_BOTTOM - 30
    if (me.y < top) { me.y = top; me.vy = 0 }
    if (me.y > bottom) { me.y = bottom; me.vy = 0 }
    me.shake = Math.max(0, me.shake - dt * 3)

    if (started) {
      playedFor += dt
      const speed = (190 + Math.min(playedFor * 4, 190)) * Math.max(1, W / 1000)
      spawnIn -= dt
      if (spawnIn <= 0) { spawn(); spawnIn = Math.max(0.5, 1.1 - playedFor / 90) * (0.75 + Math.random() * 0.5) }
      for (const o of things) { o.x -= speed * dt * (o.kind === 'pest' ? 1.12 : 1); if (o.kind === 'pest') o.y += Math.sin(t * 4 + o.wob) * 34 * dt }
      for (const o of things) {
        if (o.done) continue
        if (Math.abs(o.x - me.x) < o.w / 2 + 18 && Math.abs(o.y - me.y) < o.h / 2 + 18) {
          o.done = true
          if (o.kind === 'pest') {
            if (now < me.hitUntil) continue
            me.hitUntil = now + 900; me.shake = 1
            knockBack()
            floats.push({ x: me.x + 34, y: me.y - 34, text: o.text, color: C.bad, life: 1 })
          } else {
            const gold = o.kind === 'gold'
            const col = gold ? 3 : 0
            flying.push({ x: o.x, y: o.y, tx: colMid(col), ty: H - 16 - (Math.min(cols[col], 7) + 1) * 21, p: 0, text: o.text, gold, w: o.w })
            if (gold) { cols[3]++; pulse[3] = 1; for (let i = 0; i < (reduce ? 6 : 22); i++) sparks.push({ x: o.x, y: o.y, vx: (Math.random() - 0.5) * 300, vy: (Math.random() - 0.8) * 260, life: 1 }) }
            else moveOn()
            saveBest()
            floats.push({ x: me.x + 34, y: me.y - 32, text: gold ? 'Straight to Done!' : '+1 idea', color: gold ? '#a07c00' : C.ink, life: 1 })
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
    for (const o of things) o.kind === 'pest' ? drawPest(o) : drawCard(o.x, o.y, o.w, o.h, o.text, o.kind === 'gold')
    for (const f of flying) {
      const e = 1 - Math.pow(1 - f.p, 3)
      const x = f.x + (f.tx - f.x) * e, y = f.y + (f.ty - f.y) * e - Math.sin(e * Math.PI) * 60
      drawCard(x, y, f.w, CARD_H, f.text, f.gold, 1 - e * 0.4, 1 - e * 0.7)
    }
    for (const s of sparks) { ctx.globalAlpha = Math.max(0, s.life); ctx.fillStyle = C.accent; ctx.fillRect(s.x - 2.5, s.y - 2.5, 5, 5); ctx.globalAlpha = 1 }
    drawBee(now)
    for (const f of floats) {
      ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5))
      ctx.fillStyle = f.color; font(800, 15); ctx.textBaseline = 'middle'
      ctx.fillText(f.text, f.x, f.y); ctx.restore()
    }
    if (!started) {
      ctx.save()
      const cx = W / 2, cy = (TOP + PLAY_BOTTOM) / 2
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      const small = W < 600
      font(800, small ? 20 : Math.min(30, W / 22)); ctx.fillStyle = C.ink
      ctx.fillText(visit || small ? 'Fly your ideas to Done' : 'While you wait: fly your ideas to Done', cx, cy - 14)
      font(500, small ? 13.5 : 15); ctx.fillStyle = '#6f6b61'
      ctx.fillText(touch ? 'Touch where the bee should go' : 'Use the arrow keys, or click where the bee should go', cx, cy + 20)
      ctx.restore()
    }
    ctx.restore()

    if (!visit) statusEl.textContent = progress()
    bestEl.textContent = best ? `Best: ${best} done` : ''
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
    keys[k] = down
    if (down) { started = true; if (k === 'up' || k === 'down') me.vy += k === 'up' ? -280 : 280; else me.vx += k === 'left' ? -220 : 220 }
  }
  const keyDown = onKey(true), keyUp = onKey(false)
  window.addEventListener('keydown', keyDown)
  window.addEventListener('keyup', keyUp)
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
    window.removeEventListener('keydown', keyDown)
    window.removeEventListener('keyup', keyUp)
    window.removeEventListener('resize', onResize)
    host.classList.remove('mc-g2-host')
  }
  return { ready, stop, get started() { return started } }
}
