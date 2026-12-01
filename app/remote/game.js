// "Busy bee": a small game for a first opening of a folder that takes long (a slow disk, a big folder).
// The bee flies on by itself; ↑ ↓ (or W S, or holding the top or bottom half of the game) move it up and down.
// Idea cards come along: each one caught goes into Maybe and pushes the others on, Maybe → Next → Now → Done. A golden
// card goes straight to Done. Distractions (a ping, a meeting, an email) knock a card back to Maybe. No game over: it is a
// wait, not a test. The score is the ideas taken to Done; the best one stays in this browser.
//
// playWhileLoading(host, { logo, titles, progress }) draws it into `host` and returns { ready, stop }:
// ready() says the board is ready (and resolves when the owner chooses to open it: at once if they never played),
// stop() ends it.

const CSS = `
.mc-game { position: relative; overflow: hidden; background: var(--dark); color: #fff; padding: 22px 22px 16px; width: min(640px, 100%); }
.mc-game-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 0 2px 8px; }
.mc-game-top b { font-size: 17px; letter-spacing: -.02em; }
.mc-game-top span { font-size: 12.5px; color: #ffffff8c; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mc-game-bar { height: 4px; border-radius: 99px; background: #ffffff1a; overflow: hidden; margin: 0 2px 14px; }
.mc-game-bar i { display: block; height: 100%; width: 40%; border-radius: inherit; background: var(--accent); animation: mc-game-slide 1.4s ease-in-out infinite; }
.mc-game-bar.full i { width: 100%; animation: none; transform: none; transition: width .3s; }
@keyframes mc-game-slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
.mc-game canvas { display: block; width: 100%; border-radius: 18px; background: #ffffff08; touch-action: none; cursor: pointer; outline: none; }
.mc-game-hint { margin: 10px 2px 0; font-size: 12.5px; color: #ffffff80; text-align: center; }
.mc-game-hint kbd { font: 600 11px var(--sans); background: #ffffff1f; border-radius: 5px; padding: 1px 6px; color: #fff; }
.mc-game-ready { position: absolute; left: 22px; right: 22px; top: 18px; display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 16px; border-radius: 16px; background: var(--accent); color: var(--ink); box-shadow: 0 10px 30px #0006; animation: mc-in .3s ease both; z-index: 2; }
.mc-game-ready b { flex: 1; font-size: 15px; }
.mc-game-ready .mc-btn { padding: 9px 16px; font-size: 14px; }
.mc-game-ready .mc-btn.plain { color: var(--ink); opacity: .7; }
.mc-game-pill { position: absolute; right: 30px; top: 22px; z-index: 2; border: 0; border-radius: 99px; padding: 7px 13px; background: var(--accent); color: var(--ink); font: 700 12.5px var(--sans); cursor: pointer; }
`

const IDEAS = ['Write the newsletter', 'Call the accountant', 'Plan the launch', 'Draft the proposal', 'Fix the website', 'Record a video',
  'Book the trip', 'Reply to Ana', 'Update the deck', 'Read that book', 'Clean the inbox', 'Post on LinkedIn', 'Sketch the logo', 'Price the course']
const DISTRACTIONS = [{ icon: '🔔', label: 'Ping!' }, { icon: '📅', label: 'Meeting!' }, { icon: '📧', label: 'Email!' }, { icon: '📱', label: 'Scroll…' }]
const COLUMNS = ['Maybe', 'Next', 'Now', 'Done']
const BEST_KEY = 'maybee-game-best'

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export function playWhileLoading(host, { logo, titles = () => [], progress = () => '' } = {}) {
  if (!document.getElementById('mc-game-css')) {
    const style = document.createElement('style')
    style.id = 'mc-game-css'
    style.textContent = CSS
    document.head.appendChild(style)
  }
  host.innerHTML = `<section class="mc mc-game" role="dialog" aria-label="Maybee is getting your board ready">
    <div class="mc-game-top"><b>Getting your board ready…</b><span class="mc-game-progress"></span></div>
    <div class="mc-game-bar"><i></i></div>
    <canvas tabindex="0" aria-label="A small game while Maybee reads your folder: use the up and down arrows to fly"></canvas>
    <p class="mc-game-hint"><kbd>↑</kbd> <kbd>↓</kbd> to fly · catch the ideas, dodge the distractions</p>
  </section>`
  const box = host.querySelector('.mc-game')
  const canvas = box.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const progressEl = box.querySelector('.mc-game-progress')
  const bee = new Image()
  bee.src = logo

  const ACCENT = css('--accent') || '#FFD60A'
  const INK = css('--ink') || '#161513'
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---- size ----
  let W = 0, H = 0, PLAY = 0 // PLAY: the height the bee flies in; the columns sit below it
  const STRIP = 54
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = canvas.clientWidth
    H = Math.round(Math.min(300, Math.max(230, W * 0.5)))
    PLAY = H - STRIP
    canvas.style.height = H + 'px'
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    me.y = Math.min(Math.max(me.y || PLAY / 2, 22), PLAY - 22)
  }

  // ---- state ----
  const me = { x: 0, y: 0, vy: 0, hitUntil: 0, shake: 0 }
  const cols = [0, 0, 0, 0]
  const pulse = [0, 0, 0, 0]
  let things = [] // { kind: 'idea'|'gold'|'pest', x, y, w, h, text, icon }
  let flying = [] // caught cards on their way to a column
  let floats = [] // "+1", "Ping!"
  let sparks = []
  let started = false, playedFor = 0, spawnIn = 0.6, t = 0
  let best = 0
  try { best = Number(localStorage.getItem(BEST_KEY)) || 0 } catch {}
  const keys = { up: false, down: false }
  let touchDir = 0

  const pick = list => list[Math.floor(Math.random() * list.length)]
  const ideaTitle = () => { const real = titles(); return real.length && Math.random() < 0.75 ? pick(real) : pick(IDEAS) }

  function spawn() {
    const speedUp = Math.min(playedFor / 60, 1)
    const r = Math.random()
    const y = 24 + Math.random() * (PLAY - 48)
    if (r < 0.07 + speedUp * 0.03) things.push({ kind: 'gold', x: W + 60, y, w: 104, h: 30, text: '★ ' + ideaTitle() })
    else if (r < 0.32 + speedUp * 0.12) { const d = pick(DISTRACTIONS); things.push({ kind: 'pest', x: W + 30, y, w: 34, h: 34, icon: d.icon, text: d.label, wob: Math.random() * 6 }) }
    else things.push({ kind: 'idea', x: W + 60, y, w: 104, h: 30, text: ideaTitle() })
  }

  const colX = i => (W / 4) * i + W / 8
  function moveOn() {
    // a new idea in Maybe pushes one card along each column, from Now to Done first
    if (cols[2]) { cols[2]--; cols[3]++; pulse[3] = 1 }
    if (cols[1]) { cols[1]--; cols[2]++; pulse[2] = 1 }
    if (cols[0]) { cols[0]--; cols[1]++; pulse[1] = 1 }
    cols[0]++; pulse[0] = 1
  }
  function knockBack() {
    for (const i of [2, 1]) if (cols[i]) { cols[i]--; cols[0]++; pulse[0] = 1; pulse[i] = 1; return }
  }
  function saveBest() {
    if (cols[3] > best) { best = cols[3]; try { localStorage.setItem(BEST_KEY, String(best)) } catch {} }
  }

  // ---- drawing helpers ----
  function round(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }
  function cardShape(x, y, w, h, text, gold, alpha = 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.shadowColor = '#0008'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3
    round(x - w / 2, y - h / 2, w, h, 9)
    ctx.fillStyle = gold ? ACCENT : '#f6f3ea'
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = gold ? INK : '#c9c3b2'
    ctx.fillRect(x - w / 2 + 8, y - h / 2 + 7, 3, h - 14) // the stage mark, like on the board
    ctx.fillStyle = INK
    ctx.font = `600 11px ${css('--sans') || 'system-ui'}`
    ctx.textBaseline = 'middle'
    let label = text
    while (ctx.measureText(label).width > w - 24 && label.length > 3) label = label.slice(0, -2)
    if (label !== text) label = label.trimEnd() + '…'
    ctx.fillText(label, x - w / 2 + 16, y + 0.5)
    ctx.restore()
  }
  function drawBee(now) {
    const s = 40
    const tilt = Math.max(-0.35, Math.min(0.35, me.vy / 900))
    const shake = me.shake > 0 ? Math.sin(now / 18) * 4 * me.shake : 0
    const bob = started ? 0 : Math.sin(now / 380) * 5
    ctx.save()
    ctx.translate(me.x + shake, me.y + bob)
    ctx.rotate(tilt)
    // wings, behind the body, out to the sides
    const flap = reduce ? 0.8 : 0.45 + Math.abs(Math.sin(now / 40)) * 0.55
    ctx.fillStyle = '#ffffff66'
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.ellipse(side * s * 0.52, s * 0.02, 12, 7 * flap + 2, side * -0.5, 0, Math.PI * 2)
      ctx.fill()
    }
    if (now < me.hitUntil && Math.floor(now / 90) % 2) ctx.globalAlpha = 0.45
    if (bee.complete && bee.naturalWidth) { const w = s * bee.naturalWidth / bee.naturalHeight; ctx.drawImage(bee, -w / 2, -s / 2, w, s) }
    else { ctx.fillStyle = ACCENT; round(-s / 2, -s / 2, s, s, 10); ctx.fill() }
    ctx.restore()
  }
  function drawStrip() {
    const y0 = PLAY
    ctx.fillStyle = '#ffffff0d'
    ctx.fillRect(0, y0, W, STRIP)
    for (let i = 0; i < 4; i++) {
      const x = colX(i)
      const p = pulse[i]
      ctx.save()
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillStyle = i === 3 ? ACCENT : '#ffffffb3'
      ctx.font = `700 10.5px ${css('--sans') || 'system-ui'}`
      ctx.fillText(COLUMNS[i].toUpperCase(), x, y0 + 16)
      ctx.font = `800 ${18 + p * 6}px ${css('--sans') || 'system-ui'}`
      ctx.fillStyle = i === 3 ? ACCENT : '#fff'
      ctx.fillText(String(cols[i]), x, y0 + 37)
      ctx.restore()
      if (i) { ctx.fillStyle = '#ffffff22'; ctx.fillRect((W / 4) * i, y0 + 10, 1, STRIP - 20) }
    }
  }

  // ---- the loop ----
  let last = performance.now(), raf = 0, stopped = false
  function frame(now) {
    if (stopped) return
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    t += dt
    me.x = Math.max(56, W * 0.16)

    // move
    const dir = (keys.down ? 1 : 0) - (keys.up ? 1 : 0) + touchDir
    if (dir) started = true
    me.vy += dir * 2600 * dt
    me.vy *= Math.pow(0.0025, dt) // smooth stop
    me.y += me.vy * dt
    if (me.y < 22) { me.y = 22; me.vy = 0 }
    if (me.y > PLAY - 22) { me.y = PLAY - 22; me.vy = 0 }
    me.shake = Math.max(0, me.shake - dt * 3)

    // the world moves only once the owner plays (before that, the bee waits for them)
    if (started) {
      playedFor += dt
      const speed = 170 + Math.min(playedFor * 4, 170)
      spawnIn -= dt
      if (spawnIn <= 0) { spawn(); spawnIn = Math.max(0.55, 1.15 - playedFor / 90) * (0.75 + Math.random() * 0.5) }
      for (const o of things) { o.x -= speed * dt * (o.kind === 'pest' ? 1.12 : 1); if (o.kind === 'pest') o.y += Math.sin(t * 4 + o.wob) * 30 * dt }
      // catch or bump
      for (const o of things) {
        if (o.done) continue
        const dx = Math.abs(o.x - me.x), dy = Math.abs(o.y - me.y)
        if (dx < o.w / 2 + 14 && dy < o.h / 2 + 14) {
          o.done = true
          if (o.kind === 'pest') {
            if (now < me.hitUntil) continue
            me.hitUntil = now + 900; me.shake = 1
            knockBack()
            floats.push({ x: me.x + 20, y: me.y - 26, text: o.text, color: '#ff8a7a', life: 1 })
          } else {
            const gold = o.kind === 'gold'
            flying.push({ x: o.x, y: o.y, tx: colX(gold ? 3 : 0), ty: PLAY + 26, p: 0, text: o.text, gold })
            if (gold) { cols[3]++; pulse[3] = 1; for (let i = 0; i < (reduce ? 6 : 18); i++) sparks.push({ x: o.x, y: o.y, vx: (Math.random() - 0.5) * 260, vy: (Math.random() - 0.8) * 220, life: 1 }) }
            else moveOn()
            saveBest()
            floats.push({ x: me.x + 24, y: me.y - 24, text: gold ? 'Straight to Done!' : '+1 idea', color: gold ? ACCENT : '#fff', life: 1 })
          }
        }
      }
      things = things.filter(o => !o.done && o.x > -80)
    }
    for (const f of flying) f.p += dt * 2.2
    flying = flying.filter(f => f.p < 1)
    for (const f of floats) { f.y -= 28 * dt; f.life -= dt * 1.1 }
    floats = floats.filter(f => f.life > 0)
    for (const s of sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 500 * dt; s.life -= dt * 1.4 }
    sparks = sparks.filter(s => s.life > 0)
    for (let i = 0; i < 4; i++) pulse[i] = Math.max(0, pulse[i] - dt * 3)

    // draw
    ctx.clearRect(0, 0, W, H)
    // a few slow dots for depth
    ctx.fillStyle = '#ffffff10'
    for (let i = 0; i < 14; i++) { const x = ((i * 97 - t * (started ? 30 : 8)) % (W + 20) + W + 20) % (W + 20) - 10; ctx.beginPath(); ctx.arc(x, 14 + ((i * 53) % (PLAY - 28)), 1.6 + (i % 3), 0, Math.PI * 2); ctx.fill() }
    for (const o of things) {
      if (o.kind === 'pest') {
        ctx.save()
        ctx.fillStyle = '#ff6b5a26'; ctx.strokeStyle = '#ff8a7a'; ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.arc(o.x, o.y, 17, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
        ctx.font = '17px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillStyle = '#fff' // where the emoji font has no colour, the icon still shows
        ctx.fillText(o.icon, o.x, o.y + 1)
        ctx.restore()
      } else cardShape(o.x, o.y, o.w, o.h, o.text, o.kind === 'gold')
    }
    for (const f of flying) {
      const e = 1 - Math.pow(1 - f.p, 3)
      const x = f.x + (f.tx - f.x) * e, y = f.y + (f.ty - f.y) * e - Math.sin(e * Math.PI) * 40
      ctx.save(); ctx.translate(x, y); ctx.scale(1 - e * 0.6, 1 - e * 0.6)
      cardShape(0, 0, 104, 30, f.text, f.gold, 1 - e * 0.5)
      ctx.restore()
    }
    for (const s of sparks) { ctx.globalAlpha = Math.max(0, s.life); ctx.fillStyle = ACCENT; ctx.fillRect(s.x - 2, s.y - 2, 4, 4); ctx.globalAlpha = 1 }
    drawBee(now)
    for (const f of floats) {
      ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5))
      ctx.fillStyle = f.color; ctx.font = `800 13px ${css('--sans') || 'system-ui'}`
      ctx.fillText(f.text, f.x, f.y); ctx.restore()
    }
    drawStrip()
    // the score and the best one
    ctx.save()
    ctx.textAlign = 'right'; ctx.textBaseline = 'top'
    ctx.font = `600 11.5px ${css('--sans') || 'system-ui'}`; ctx.fillStyle = '#ffffff80'
    if (best) ctx.fillText(`Best: ${best} done`, W - 12, 10)
    ctx.restore()
    if (!started) {
      ctx.save()
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillStyle = '#fff'; ctx.font = `800 20px ${css('--sans') || 'system-ui'}`
      ctx.fillText('While you wait: fly your ideas to Done', W / 2 + 20, PLAY / 2 - 12)
      ctx.fillStyle = '#ffffff99'; ctx.font = `500 13px ${css('--sans') || 'system-ui'}`
      ctx.fillText('Press ↑ or ↓ (or touch above or below the bee) to start', W / 2 + 20, PLAY / 2 + 16)
      ctx.restore()
    }
    progressEl.textContent = progress()
    const banner = box.querySelector('.mc-game-ready b')
    if (banner) banner.textContent = `Your board is ready${cols[3] ? ` · ${cols[3]} done` : ''}`
    raf = requestAnimationFrame(frame)
  }

  // ---- input ----
  const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' }
  const onKey = down => e => {
    const k = KEYS[e.code]
    if (!k) { if (down && e.code === 'Enter' && readyShown && openNow) openNow(); return }
    e.preventDefault()
    keys[k] = down
    if (down) { started = true; me.vy += k === 'up' ? -260 : 260 } // a quick tap still moves the bee
  }
  const keyDown = onKey(true), keyUp = onKey(false)
  window.addEventListener('keydown', keyDown)
  window.addEventListener('keyup', keyUp)
  const pointer = e => {
    if (e.type === 'pointerup' || e.type === 'pointercancel' || e.type === 'pointerleave') { touchDir = 0; return }
    if (e.type === 'pointermove' && !e.buttons && e.pointerType === 'mouse') return
    const r = canvas.getBoundingClientRect()
    const y = e.clientY - r.top
    touchDir = y < me.y - 8 ? -1 : y > me.y + 8 ? 1 : 0
    if (touchDir) started = true
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(type, pointer)
  const onResize = () => resize()
  window.addEventListener('resize', onResize)
  resize()
  me.y = PLAY / 2
  canvas.focus({ preventScroll: true })
  raf = requestAnimationFrame(frame)

  // ---- the board is ready ----
  let readyShown = false, openNow = null
  function ready() {
    box.querySelector('.mc-game-bar').classList.add('full')
    box.querySelector('.mc-game-top b').textContent = 'Your board is ready'
    if (!started) return Promise.resolve() // never played: open at once
    readyShown = true
    return new Promise(resolve => {
      openNow = () => { saveBest(); resolve() }
      const bar = document.createElement('div')
      bar.className = 'mc-game-ready'
      bar.innerHTML = `<b>Your board is ready${cols[3] ? ` · ${cols[3]} done` : ''}</b><button class="mc-btn dark" data-open>Open my board</button><button class="mc-btn plain" data-keep>Keep playing</button>`
      box.appendChild(bar)
      bar.querySelector('[data-open]').addEventListener('click', openNow)
      bar.querySelector('[data-keep]').addEventListener('click', () => {
        bar.remove()
        const pill = document.createElement('button')
        pill.className = 'mc-game-pill'
        pill.textContent = 'Open my board →'
        pill.addEventListener('click', openNow)
        box.appendChild(pill)
        canvas.focus({ preventScroll: true })
      })
    })
  }
  function stop() {
    stopped = true
    cancelAnimationFrame(raf)
    window.removeEventListener('keydown', keyDown)
    window.removeEventListener('keyup', keyUp)
    window.removeEventListener('resize', onResize)
  }
  return { ready, stop, get started() { return started } }
}
