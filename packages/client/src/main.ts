import '@fontsource/press-start-2p/400.css'
import '@fontsource/vt323/400.css'
import './style.css'
import { TEAMS, type Level, type MatchState, type Mode, type ServerMsg, type Team } from '../../shared/src/protocol.ts'
import {
  act, at, BAILOUT, bailedOut, BUILDABLE, caffeinated, canBuild, COFFEE, deskRate, desks, FLOOR_BONUS, GROWTH, HELD, HR_CAP, hrRoom, income, INSURANCE, jobs, manned, OPEN_AT, open, KINDS, ATTACKS, AFTER_BELL, locked, DRONE, LOB, PRINT, notRecruiting, other, price, range, RECRUIT, recruiters, roomRate, working,
  step, type Action, type Game, type Kind, type Room,
} from '../../shared/src/game.ts'
import { createView, type Hover, type View } from './view.ts'
import { isMuted, musicPhase, setMuted, sfx, street } from './sound.ts'
import { CELL } from '../../shared/src/protocol.ts'

// Who this tab is, so the server counts it once whether it is on the title screen, waiting, or playing.
const visitor = Math.random().toString(36).slice(2, 12)

declare const __V__: string
const $ = (id: string) => document.getElementById(id)!
const NAME: Record<Team, string> = { blue: 'Blue', red: 'Red' }
const money = (n: number) => `$${Math.floor(n).toLocaleString()}`
const rate = (n: number) => `$${n.toFixed(n < 10 ? 2 : 1)}/s`
const cells = (px: number) => (px / CELL).toFixed(1)
const touch = matchMedia('(pointer: coarse)').matches
// The build bar is two columns of four slots: the company on 1-4, the fight on Q W A S. A tier 2 room shares its tier 1's slot,
// and a slot only appears once something in it can be built.
const SLOTS: Kind[][] = [['frame'], ['cubicles'], ['recruiting'], ['coffee'], ['printroom', 'copycenter'], ['breakroom', 'mailroom'], ['firewall', 'serverfarm'], ['security', 'controlroom']]
const SLOT_KEYS = '1234qwer'
const KEY = Object.fromEntries(SLOTS.flatMap((ks, i) => ks.map(k => [k, SLOT_KEYS[i]]))) as Record<Kind, string>
const COUNTER: Partial<Record<Kind, string>> = {
  printroom: 'Stopped by a Firewall', copycenter: 'Stopped by a Server Farm (a Firewall saves 1 floor)', breakroom: 'Hits 3 floors below to 2 above. Stopped by Security',
  mailroom: 'Stopped by Security', firewall: 'Stops paper best. Bolts to the floor\'s outer room', serverfarm: 'Covers its floor and the floors either side',
  security: 'Stops Break Rooms and Mailrooms', controlroom: 'Stops Break Rooms and Mailrooms',
}

let view: View | undefined
let match: MatchState | undefined
let me: Team | undefined
let ws: WebSocket | undefined
let retry = 0
let placing: Kind | null = null
let snapAt = performance.now()

// ---------- connection ----------
// The seat token lives per tab, so a refresh keeps your side but a second tab is a second player.
let auto = false // joined by itself after a refresh mid-match, not by pressing Play
let mode: Mode | undefined // what the player picked on the title card
let joining = false // waiting to hear whether a join code was good
function connect() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?id=${visitor}`)
  ws = sock
  sock.onopen = () => { retry = 0; sock.send(JSON.stringify({ t: 'hello', token: sessionStorage.getItem('seat') ?? undefined, mode })) }
  sock.onmessage = e => {
    if (ws !== sock) return
    const m = JSON.parse(e.data) as ServerMsg
    if (m.t === 'err') { toast(m.msg); sfx.error(); if (joining) { joining = false; leave() } return }
    joining = false
    if (m.t === 'welcome') { sessionStorage.setItem('seat', m.token); me = m.team }
    // A refresh brought us back, but the match we were in is over: go back to the title instead of queueing for a new one.
    if (auto && m.match.phase !== 'playing') { auto = false; leave(); return }
    auto = false
    const was = match?.phase
    match = m.match
    // Remember whether this tab is mid-match: only then does a refresh skip the intro.
    if (match.phase === 'playing') sessionStorage.setItem('live', '1'); else sessionStorage.removeItem('live')
    if (match.game && me) match.game = predict(match.game)
    snapAt = performance.now()
    if (was !== 'playing' && match.phase === 'playing' && (match.game?.t ?? 0) < 3) { sfx.start(); welcome() }
    if (was === 'playing' && match.phase === 'ended') { if (match.game?.winner === me) sfx.win(); else sfx.lose() }
    if (match.game && me) { sounds(match.game); view?.update(match.game, me) }
    if (match.phase === 'playing' && match.game) musicPhase(intensity(match.game))
    else if (match.phase !== 'ended') musicPhase(1)
    render()
  }
  sock.onclose = () => {
    if (ws !== sock) return
    $('banner').textContent = 'Reconnecting…'
    $('banner').hidden = false
    setTimeout(connect, Math.min(5000, 400 * 2 ** retry++))
  }
}
/** Back to the title card: drop the connection and everything on screen about the match. */
function leave() {
  const sock = ws
  ws = undefined
  sock?.close()
  sessionStorage.removeItem('seat'); sessionStorage.removeItem('live')
  match = undefined; pauseOpen = false; tutor = 0
  view?.clear()
  if (placing) { placing = null; view?.placing(null) }
  for (const id of ['top', 'build', 'rival', 'card', 'pause', 'tutor', 'bell', 'hint', 'banner']) $(id).hidden = true
  $('title').classList.remove('out')
  $('title').hidden = false
  musicPhase(1)
}
const send = (a: Action) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'act', a }))

// Your own builds show the moment you make them: the same rules run here on a copy of the game, and
// until the server's snapshot includes them (or a second and a half passes) they are replayed on each snapshot.
let pending: { a: Action; at: number }[] = []
function play(a: Action) {
  const g = match?.game
  if (!g || !me || ws?.readyState !== WebSocket.OPEN) return
  const c = structuredClone(g)
  c.ev = []
  if (act(c, me, a)) return
  send(a)
  pending.push({ a, at: performance.now() })
  if (a.k === 'build') sfx.build(); else sfx.select()
  match = { ...match!, game: c }
  view?.update(c, me)
  render()
}
function predict(g: Game): Game {
  const s = g.sides[me!]
  pending = pending.filter(p => p.a.k === 'build' && performance.now() - p.at < 1500 && at(s, p.a.c, p.a.r)?.k !== p.a.what)
  if (!pending.length) return g
  const c = structuredClone(g)
  for (const p of pending) act(c, me!, p.a)
  c.ev = g.ev // only the server's events; yours already played
  return c
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  view?.wake()
  // Only reconnect a game you joined; before Play there is nothing to reconnect.
  if (ws && ws.readyState > 1) connect()
})

// The music builds with the match: calm while both sides just build, fun once the market opens and the shooting starts, and
// intense once it could go either way: a lobby down to 80%, 20 rooms shot down between the two, or 4 minutes after the bell.
// It never calms back down.
let peak = 1, wrecked = 0
function intensity(g: Game) {
  if (g.t < 1) { peak = 1; wrecked = 0 }
  wrecked += g.ev.filter(e => e.e === 'destroy' && !e.fell).length
  const lobbies = TEAMS.map(t => g.sides[t].rooms.find(r => r.k === 'lobby'))
  const hurt = lobbies.some(l => !l || l.hp < KINDS.lobby.hp * 0.8) || wrecked >= 20 || (open(g) && g.t > g.bell + 240)
  const fired = open(g) && (TEAMS.some(t => g.sides[t].rooms.some(r => ATTACKS.includes(r.k))) || g.t > g.bell + 30)
  peak = Math.max(peak, hurt ? 3 : fired ? 2 : 1)
  return peak
}

function sounds(g: Game) {
  for (const e of g.ev) {
    if (e.e === 'fire') sfx.fire(e.team === me)
    else if (e.e === 'hit') sfx.hit(e.team === me)
    else if (e.e === 'block') sfx.block(e.team === me)
    else if (e.e === 'miss') sfx.miss()
    else if (e.e === 'destroy' && !e.fell) sfx.destroy(e.k === 'lobby')
    else if (e.e === 'hire' && e.team === me) sfx.hire()
    if (e.e === 'unbolt' && e.burnt) toast(e.team === me ? `Your ${KINDS[e.k].name} on floor ${e.r} burnt out.` : `Their ${KINDS[e.k].name} on floor ${e.r} burnt out.`)
    if (e.e === 'destroy' && e.team === me && e.k !== 'lobby') toast(`${KINDS[e.k].name} ${e.fell ? 'collapsed' : 'destroyed'}.${e.fled ? ` ${e.fled} staff fled to the lobby.` : ''}${e.payout ? ` Insurance paid ${money(e.payout)}.` : ''}`)
    if (e.e === 'open') { sfx.bell(); announce('Market open', 'Attacks and defences are in your build bar') }
    if (e.e === 'unlock' && e.team === me) { sfx.unlock(); announce(`New: ${KINDS[e.k].name}`, KINDS[e.k].blurb) }
  }
}

let greet = false
function welcome() {
  if (!view) { greet = true; return } // say hello once the game is on screen, not under the loading screen
  greet = false
  const w = $('welcome')
  w.innerHTML = `<p class="who ${me}">You are ${NAME[me!]}</p><p>Your tower is on the left. Build up and take ${NAME[other(me!)]} down.</p>`
  w.hidden = false
  w.style.animation = 'none'; void w.offsetWidth; w.style.animation = ''
  setTimeout(() => { w.hidden = true }, 3000)
}

// A big stamp across the middle for the moments that change what you can build.
function announce(title: string, sub: string) {
  const a = $('announce')
  a.innerHTML = `<b>${title}</b><span>${sub}</span>`
  a.hidden = false
  a.style.animation = 'none'; void a.offsetWidth; a.style.animation = ''
  clearTimeout(Number(a.dataset.t))
  a.dataset.t = String(setTimeout(() => { a.hidden = true }, 2600))
}

function toast(text: string) {
  const t = document.createElement('div')
  t.className = 'toast'
  t.textContent = text
  $('toasts').append(t)
  setTimeout(() => t.remove(), 2600)
  while ($('toasts').children.length > 3) $('toasts').firstElementChild!.remove()
}

// ---------- tooltips: anything with a tip function shows it on hover, kept live while it is open ----------
const tips = new Map<Element, () => string>()
let tipFor: Element | null = null
let tipAt: [number, number] | null = null // world-room tips follow the pointer instead
let roomTip: Hover | null = null
function showTip(el: Element) { tipFor = el; tipAt = null; roomTip = null; drawTip() }
function hideTip() { tipFor = null; roomTip = null; $('tip').hidden = true; clearTimeout(tipTimer) }
// Touch has no hover: tapping one of your rooms opens its tip for a few seconds instead.
let tipTimer = 0
function tapTip(show: () => void) { show(); clearTimeout(tipTimer); tipTimer = window.setTimeout(hideTip, 3500) }
function drawTip() {
  const tip = $('tip')
  const html = tipFor ? tips.get(tipFor)?.() : roomTip ? roomHtml(roomTip.team, roomTip.room) : ''
  if (!html) { tip.hidden = true; return }
  if (tip.dataset.html !== html) { tip.innerHTML = html; tip.dataset.html = html }
  tip.hidden = false
  const w = tip.offsetWidth, h = tip.offsetHeight
  let x: number, y: number
  if (tipFor) {
    const r = tipFor.getBoundingClientRect()
    if (tipFor.closest('#build')) {
      // Build cards run down the left, so their tip opens to their right.
      x = r.right + 10
      y = Math.min(window.innerHeight - h - 8, r.top + r.height / 2 - h / 2)
    } else {
      const below = r.top < window.innerHeight / 2
      x = r.left + r.width / 2 - w / 2
      y = below ? r.bottom + 10 : r.top - h - 10
    }
  } else {
    [x, y] = tipAt!
    x += 16; y += 16
    if (x + w > window.innerWidth - 8) x -= w + 32
    if (y + h > window.innerHeight - 8) y -= h + 32
  }
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x))}px`
  tip.style.top = `${Math.max(8, y)}px`
}
function tipOn(el: Element, html: () => string) {
  tips.set(el, html)
  el.addEventListener('pointerenter', e => { if ((e as PointerEvent).pointerType === 'mouse') showTip(el) })
  el.addEventListener('pointerleave', e => { if ((e as PointerEvent).pointerType === 'mouse' && tipFor === el) hideTip() })
  // Touch: hold to read it, let go to close it. A hold doesn't also count as a tap.
  let hold = 0, held = false
  el.addEventListener('pointerdown', e => {
    if ((e as PointerEvent).pointerType === 'mouse') return
    held = false
    clearTimeout(hold)
    hold = window.setTimeout(() => { held = true; showTip(el) }, 350)
  })
  const release = () => { clearTimeout(hold); if (held && tipFor === el) hideTip() }
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, e => { if ((e as PointerEvent).pointerType !== 'mouse') release() })
  el.addEventListener('click', e => { if (held) { held = false; e.stopImmediatePropagation(); e.preventDefault() } }, true)
  el.addEventListener('contextmenu', e => e.preventDefault())
}

// The build bar sits centred down the left, but never up under your company's panel (short screens, landscape phones).
function placeBuild() {
  const b = $('build'), top = $('top').getBoundingClientRect().bottom + 8
  b.style.top = `${Math.max(top, (window.innerHeight - b.offsetHeight) / 2)}px`
}
const layout = new ResizeObserver(placeBuild)
layout.observe($('top')); layout.observe($('build'))
addEventListener('resize', placeBuild)

// ---------- the top bar ----------
const game = () => match?.game
const side = () => game()!.sides[me!]
// Cash ticks up smoothly between the server's updates.
const cashNow = () => side().cash + income(side()) * Math.min(0.3, (performance.now() - snapAt) / 1000)

tipOn($('cash'), () => `<h3>Cash</h3>
  <p>Earning <b class="good">${rate(income(side()))}</b>.</p>
  <p class="dim">Staff at desks earn it. Higher floors and coffee pay more.</p>`)
tipOn($('staff'), () => {
  const s = side(), d = jobs(s), why = notRecruiting(s), crew = d - desks(s)
  return `<h3>Staff</h3>
    <p>${Math.min(s.staff, d)} of ${d} jobs filled${crew ? ` (${crew} running machines)` : ''}.</p>
    ${s.staff > d ? `<p class="bad">${s.staff - d} waiting in the lobby. Build Cubicles.</p>` : ''}
    <p class="${why ? 'bad' : 'good'}">${why ?? `Next hire in ${Math.ceil(s.hire)}s.`}</p>`
})
tipOn($('rival'), () => `<h3>${NAME[other(me!)]} Corp</h3><p class="dim">Knock out their lobby to win.</p>`)
const floors = (rooms: Room[]) => Math.max(...rooms.map(r => r.r)) + 1

$('mute').addEventListener('click', () => { setMuted(!isMuted()); $('mute').classList.toggle('off', isMuted()); sfx.click() })
$('mute').classList.toggle('off', isMuted())
tipOn($('mute'), () => `<h3>Sound <kbd>M</kbd></h3><p>${isMuted() ? 'Off' : 'On'}.</p>`)
tipOn($('help'), () => `<h3>Controls</h3>
  <p><kbd>1</kbd>–<kbd>4</kbd> rooms · <kbd>Q</kbd> <kbd>W</kbd> attacks · <kbd>E</kbd> <kbd>R</kbd> defences</p>
  <p>Drag to pan · scroll to zoom · <kbd>F</kbd> find your tower · <kbd>Esc</kbd> menu</p>
  <p>Click a rival room to target it</p>`)

// ---------- the build bar ----------
function buildHtml(k: Kind) {
  const info = KINDS[k], g = game()!, cost = price(g, me!, k)
  const tiers = SLOTS.find(ks => ks.includes(k))!
  const other_ = tiers.find(o => o !== k && available(o))
  return `<h3>${info.name} <kbd>${KEY[k].toUpperCase()}</kbd></h3>
    <p class="meta"><span class="${side().cash < cost ? 'bad' : 'good'}">${money(cost)}</span>${info.wall ? ' · on your outer wall' : info.w > 1 ? ` · ${info.w} cells` : ''}${info.crew ? ` · needs ${info.crew} staff` : ''}${bailedOut(g, me!) ? ' · <span class="good">20% off</span>' : ''}</p>
    <p>${info.blurb}</p>
    ${COUNTER[k] ? `<p class="dim">${COUNTER[k]}</p>` : ''}
    ${nextUp(k)}
    ${other_ ? `<p class="dim">Press <kbd>${KEY[k].toUpperCase()}</kbd> again for the ${KINDS[other_].name}</p>` : ''}`
}
/** Whether a kind can be built right now, ignoring cash and room: attacks and defences wait for the bell, tier 2 for enough of tier 1. */
const available = (k: Kind) => !(AFTER_BELL.includes(k) && !open(game()!)) && !locked(side(), k)
/** The tier 2 a tier 1 room is working towards, if it's still locked: what it is and how far along. */
const upgrade = (k: Kind) => { const up = SLOTS.find(ks => ks[0] === k)?.[1]; const lock = up && locked(side(), up); return lock ? { up: up!, ...lock } : null }
const nextUp = (k: Kind) => { const u = upgrade(k); return u ? `<p class="dim">${KINDS[u.up].name} at ${u.need} built: <b>${u.have}/${u.need}</b></p>` : '' }
// Which tier each two-tier slot shows; it follows the last one you picked.
const shown: Kind[] = SLOTS.map(ks => ks[0])
const artUrl = new Map<Kind, string>()
const artOf = (k: Kind) => { let u = artUrl.get(k); if (!u) { u = view!.art(k, me!).toDataURL(); artUrl.set(k, u) } return u }
let seen: Set<Kind> | null = null // what was buildable last render, to spot new arrivals
function setupBuildBar() {
  const bar = $('build')
  bar.innerHTML = ''
  artUrl.clear()
  seen = null
  for (let c = 0; c < 2; c++) {
    const col = document.createElement('div')
    col.className = 'col'
    bar.append(col)
    for (let i = c * 4; i < c * 4 + 4; i++) {
      const b = document.createElement('button')
      b.className = 'card'
      b.dataset.slot = String(i)
      b.innerHTML = `<img alt="" /><span class="name"></span><span class="cost"></span><kbd>${SLOT_KEYS[i].toUpperCase()}</kbd>`
      if (SLOTS[i].length > 1) {
        const tabs = document.createElement('span')
        tabs.className = 'tabs'
        SLOTS[i].forEach((k, t) => {
          const tab = document.createElement('i')
          tab.textContent = t ? 'II' : 'I'
          tab.dataset.k = k
          tab.addEventListener('click', e => { e.stopPropagation(); shown[i] = k; pick(k) })
          tabs.append(tab)
        })
        b.append(tabs)
        const next = document.createElement('span')
        next.className = 'next'
        next.innerHTML = '<em></em><b><i></i></b>'
        b.append(next)
      }
      b.addEventListener('click', () => pick(placing === shown[i] ? null : shown[i]))
      tipOn(b, () => buildHtml(shown[i]))
      col.append(b)
    }
  }
}
/** A slot's key: picks its shown tier, then its other tier, then stops placing. */
function slotKey(i: number) {
  const order = [shown[i], ...SLOTS[i].filter(k => k !== shown[i])].filter(available)
  const at = order.indexOf(placing as Kind)
  const next = at < 0 ? order[0] : order[at + 1]
  if (next) shown[i] = next
  pick(next ?? null)
}
function pick(k: Kind | null) {
  // Locked cards say why instead of starting placement: attacks and defences wait for the bell, tier 2 for enough of tier 1.
  const g = game(), lock = k && g ? locked(side(), k) : null
  const why = !k || !g ? null : AFTER_BELL.includes(k) && !open(g) ? 'Attacks and defences open with the market.'
    : lock ? `Build ${lock.need} ${KINDS[lock.after].name}s to unlock this (${lock.have}/${lock.need}).` : null
  if (why) { toast(why); sfx.error(); return }
  placing = k
  if (!k && tipFor?.closest('#build')) hideTip()
  view?.placing(k)
  if (k) sfx.select()
  render()
}

// ---------- what's on screen ----------
let built = ''
function render() {
  if (!match || !me) return
  $('banner').hidden = true
  const g = match.game
  const card = $('card')
  const playing = match.phase === 'playing' && !!g
  for (const id of ['top', 'build', 'rival', 'you']) $(id).hidden = !g
  if (match.phase === 'waiting') {
    card.hidden = false
    const code = match.code
    card.innerHTML = code
      ? `<p class="you ${me}">Private match</p><p>Your code is <b class="code">${code}</b></p><p class="dim">Send your friend the link, or the code to type in.</p><button id="copy">Copy link</button> <button id="back">Cancel</button>`
      : `<p class="you ${me}">You are ${NAME[me]}</p><p>Waiting for a rival<span class="dots"></span></p><p class="dim" id="wait-online"></p><button id="back">Cancel</button>`
    $('back').onclick = () => { sfx.click(); leave() }
    const copy = document.getElementById('copy')
    if (copy && code) copy.onclick = () => {
      sfx.click()
      const url = `${location.origin}/?join=${code}`
      navigator.clipboard?.writeText(url).then(() => toast('Link copied. Send it to your friend.'), () => toast(url))
    }
  } else if (match.phase === 'ended') {
    const won = g?.winner === me
    card.hidden = false
    card.innerHTML = `<p class="big ${won ? 'good' : 'bad'}">${g?.winner ? (won ? 'Hostile takeover complete!' : 'Your company went under.') : 'Match over'}</p><p>${match.ended ?? ''}</p><button id="again">Play again</button> <button id="back">Menu</button>`
    // Again in the same mode; a private match hosts a new code.
    $('again').onclick = () => { sessionStorage.removeItem('seat'); sfx.click(); tutor = 0; ws?.send(JSON.stringify({ t: 'requeue', mode: mode?.k === 'join' ? { k: 'host' } : mode })) }
    $('back').onclick = () => { sfx.click(); leave() }
    pauseOpen = false
    if (placing) { placing = null; view?.placing(null) }
  } else {
    const theirs = match.seats.find(s => s.team !== me)
    card.hidden = !(theirs && !theirs.connected)
    if (!card.hidden) card.innerHTML = `<p>${NAME[other(me)]} lost connection<span class="dots"></span></p>`
  }
  $('pause').hidden = !pauseOpen || !playing
  if (pauseOpen) {
    const solo = match.mode.k === 'bot'
    $('pause-title').textContent = solo ? 'Paused' : 'Menu'
    $('pause-note').textContent = solo ? '' : 'The match keeps going while this is open.'
    $('p-sound').textContent = `Sound: ${isMuted() ? 'off' : 'on'}`
  }
  coach()
  if (!g) return
  if (built !== me && view) { setupBuildBar(); built = me }
  $('top').className = me
  $('corp').textContent = `${NAME[me]} Corp`
  $('build').className = `plate ${me}`
  const s = g.sides[me]
  // The bar under the staff count fills as recruiting brings the next person in.
  const busy = !notRecruiting(s) && recruiters(s) ? 1 - s.hire / (RECRUIT / recruiters(s)) : 0
  ;($('recruit-bar') as HTMLElement).style.width = `${Math.max(0, busy) * 100}%`
  const rs = g.sides[other(me)]
  $('rival').className = `plate rival ${other(me)}`
  $('rival').innerHTML = `<div class="band">${NAME[other(me)]} Corp</div><div class="stats"><span><img src="/icons/cash.png" alt="" />${rate(income(rs))}</span><span><img src="/icons/staff.png" alt="" />${rs.staff}</span><span>${floors(rs.rooms)}F</span></div>`
  // Slots appear as their rooms become buildable, with a flourish for anything new since the last render.
  const now = new Set(BUILDABLE.filter(available))
  for (const b of $('build').querySelectorAll<HTMLElement>('.card')) {
    const i = Number(b.dataset.slot), ks = SLOTS[i]
    const fresh = seen ? ks.filter(k => now.has(k) && !seen!.has(k)) : []
    if (fresh.length) { shown[i] = fresh[fresh.length - 1]; b.classList.remove('fresh'); void b.offsetWidth; b.classList.add('fresh'); setTimeout(() => b.classList.remove('fresh'), 4000) }
    if (!now.has(shown[i])) shown[i] = ks.find(k => now.has(k)) ?? ks[0]
    const k = shown[i]
    b.hidden = !ks.some(o => now.has(o))
    const img = b.querySelector('img')!
    if (img.dataset.k !== k) { img.src = artOf(k); img.dataset.k = k; b.querySelector('.name')!.textContent = KINDS[k].name }
    b.querySelector('.cost')!.textContent = money(price(g, me, k))
    b.classList.toggle('poor', s.cash < price(g, me, k))
    b.classList.toggle('on', ks.includes(placing as Kind))
    const next = b.querySelector<HTMLElement>('.next'), u = upgrade(ks[0])
    if (next) {
      next.hidden = !u
      if (u) { next.querySelector('em')!.textContent = `II ${u.have}/${u.need}`; next.querySelector<HTMLElement>('b i')!.style.width = `${(u.have / u.need) * 100}%` }
    }
    for (const t of b.querySelectorAll<HTMLElement>('.tabs i')) { t.hidden = !now.has(t.dataset.k as Kind) || ks.filter(o => now.has(o)).length < 2; t.classList.toggle('on', t.dataset.k === k) }
  }
  for (const col of $('build').querySelectorAll<HTMLElement>('.col')) col.hidden = ![...col.children].some(c => !(c as HTMLElement).hidden)
  if (placing && !now.has(placing)) pick(null)
  seen = now
  $('hint').hidden = !placing
  if (placing) $('hint').innerHTML = touch ? `Tap a highlighted spot for <b>${KINDS[placing].name}</b>`
    : `Place <b>${KINDS[placing].name}</b> on a highlighted spot · <span class="dim">right-click or Esc to stop</span>`
}

// Numbers that move every frame: cash and the open tooltip.
function frame() {
  if (match?.game && me) {
    const s = side()
    $('cash-n').textContent = money(cashNow())
    $('cash-r').textContent = `+${rate(income(s))}`
    $('staff-n').textContent = String(s.staff)
    const j = jobs(s), hrFull = recruiters(s) > 0 && s.staff >= hrRoom(s) && s.staff < j
    $('staff-d').textContent = s.staff > j ? `${s.staff - j} need desks` : hrFull ? 'HR full!' : `${Math.min(s.staff, j)}/${j} jobs`
    $('staff').classList.toggle('alert', hrFull)
    // Before the opening bell, a countdown; it goes once the market opens.
    const g = game()!, left = Math.ceil(g.bell - g.t)
    $('bell').hidden = open(g) || match!.phase !== 'playing' || g.bell >= HELD
    if (!$('bell').hidden) $('bell').innerHTML = `<small>Market opens in</small><b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>`
  }
  if (tipFor || roomTip) drawTip()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

function roomHtml(team: Team, rm: Room) {
  const g = game()
  if (!g) return ''
  const live = g.sides[team].rooms.find(o => o.id === rm.id)
  if (!live) return ''
  const info = KINDS[live.k], n = working(g.sides[team]).get(live.id) ?? 0
  const lines = [`<h3>${info.name} <span class="tag ${team}">${team === me ? 'You' : NAME[team]}</span></h3>`,
    `<p class="meta">${Math.ceil(live.hp)}/${info.hp} hp</p>`]
  if (info.desks) lines.push(`<p>${n}/${info.desks} staff · ${rate(n * roomRate(g.sides[team], live))}${caffeinated(g.sides[team], live) ? ' <span class="good">+coffee</span>' : ''}</p>`)
  else if (info.crew) {
    lines.push(`<p>${n}/${info.crew} crew</p>`)
    if (!manned(working(g.sides[team]), live)) lines.push(`<p class="bad">Idle: needs ${info.crew - n} more staff.</p>`)
  } else if (live.k !== 'frame') lines.push(`<p>${info.blurb}</p>`)
  if (team !== me && match?.phase === 'playing') lines.push(g.sides[me!].target === live.id
    ? `<p class="bad">Targeted. Click again to stop.</p>` : `<p class="dim">Click to target it.</p>`)
  return lines.join('')
}

// ---------- keys ----------
window.addEventListener('keydown', e => {
  if (!match?.game || match.phase !== 'playing') return
  const k = e.key.toLowerCase()
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  if (k === 'escape') { if (placing) pick(null); else setPause(!pauseOpen) }
  else if (k === 'm') $('mute').click()
  else if (k === 'f') view?.focus()
  else if (SLOT_KEYS.includes(k) && k.length === 1) slotKey(SLOT_KEYS.indexOf(k))
})

createView($('stage')).then(v => {
  view = v
  v.onCancel = () => pick(null)
  v.sound = street
  v.onHover = (h, x, y) => {
    if (tipFor) return
    roomTip = h
    tipAt = [x, y]
    if (!h) $('tip').hidden = true
  }
  v.onTap = (wx, wy, sx, sy) => {
    const g = game()
    if (!g || !me || match?.phase !== 'playing') return
    if (!placing) {
      // On touch, tapping one of your rooms says what it is doing, like hovering it does with a mouse.
      const mine = v.roomAt(wx, wy)
      if (touch && mine?.team === me) { tapTip(() => { tipFor = null; roomTip = mine; tipAt = [sx, sy]; drawTip() }); return }
      if (touch) hideTip()
      // Tap a rival room to point every mailroom that can reach it there; tap it again to go back to random fire.
      const h = v.roomAt(wx, wy)
      if (h && h.team !== me) {
        const room = g.sides[me].target === h.room.id ? null : h.room.id
        play({ k: 'target', room })
        toast(room ? `Attacks focused on their ${KINDS[h.room.k].name}.` : 'Attacks back to firing at will.')
      }
      return
    }
    if (tipFor) hideTip() // the card's tip has done its job once you start placing
    const [c, r] = KINDS[placing].wall ? v.wallSpot(wx, wy) : v.spot(wx, wy, KINDS[placing].w)
    if (c < 0) return // a click elsewhere just pans or does nothing
    const why = canBuild(g, me, placing, c, r)
    if (why) { toast(why); sfx.error(); return }
    play({ k: 'build', what: placing, c, r })
    // Keep placing while you can afford another; the bar shows when you can't.
    if (g.sides[me].cash - price(g, me, placing) < price(g, me, placing) * GROWTH[placing]) pick(null)
  }
  if (match?.game && me) v.update(match.game, me)
  if (greet) welcome()
  render()
  // Coming back to a match in progress (a refresh) goes straight in. Otherwise: the opening shot, then the title card.
  if (sessionStorage.getItem('live') || new URLSearchParams(location.search).has('play')) { auto = !!sessionStorage.getItem('live'); mode = { k: 'quick' }; connect(); return }
  v.intro().then(() => {
    // A friend's invite link goes straight into their game.
    const code = new URLSearchParams(location.search).get('join')?.toUpperCase()
    if (code && /^[A-Z]{4}$/.test(code)) { history.replaceState(null, '', location.pathname); start({ k: 'join', code }); return }
    $('title').hidden = false
    $('play').focus()
  })
})
// A link with ?join=CODE opens the private match row with the code filled in.
{
  const code = new URLSearchParams(location.search).get('join')
  if (code) { ($('code') as HTMLInputElement).value = code.toUpperCase().slice(0, 4); $('private').hidden = false }
}
// The logo may have failed before this script ran, so check as well as listen.
const noLogo = () => { $('logo').hidden = true; $('logo-text').hidden = false }
const logo = $('logo') as HTMLImageElement
if (logo.complete && !logo.naturalWidth) noLogo(); else logo.addEventListener('error', noLogo)
function start(m: Mode) {
  sfx.click()
  mode = m
  joining = m.k === 'join'
  tutor = m.k === 'bot' && m.level === 'tutorial' ? 1 : 0
  $('title').classList.add('out')
  setTimeout(() => { $('title').hidden = true }, 300)
  connect()
}
for (const b of document.querySelectorAll<HTMLElement>('#title [data-open]')) b.addEventListener('click', () => {
  sfx.click()
  const sub = $(b.dataset.open!), open_ = sub.hidden
  for (const o of document.querySelectorAll<HTMLElement>('#title .sub')) o.hidden = true
  for (const o of document.querySelectorAll<HTMLElement>('#title [data-open]')) o.classList.remove('on')
  sub.hidden = !open_
  b.classList.toggle('on', open_)
  if (open_ && b.dataset.open === 'private') ($('code') as HTMLInputElement).focus()
})
for (const b of document.querySelectorAll<HTMLElement>('#title [data-go]')) b.addEventListener('click', () => {
  const go = b.dataset.go!
  if (go === 'quick' || go === 'host') return start({ k: go })
  if (go === 'join') {
    const code = ($('code') as HTMLInputElement).value.trim().toUpperCase()
    if (!/^[A-Z]{4}$/.test(code)) { toast('Type the 4-letter code first.'); sfx.error(); return }
    return start({ k: 'join', code })
  }
  start({ k: 'bot', level: go as Level })
})
$('code').addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') document.querySelector<HTMLElement>('[data-go="join"]')!.click() })

// ---------- the title card's vital signs: who is online, whether someone is waiting, how many companies have gone under ----------
let status: { online: number; waiting: number; playing: number; bankrupted: number; lastUpdate: string | null } | undefined
async function poll() {
  if (!$('title').hidden || match?.phase === 'waiting') {
    try { status = await (await fetch(`/api/status?id=${visitor}`)).json() } catch { /* offline: keep the last numbers */ }
    showStatus()
  }
  setTimeout(poll, 4000)
}
function showStatus() {
  $('meta').hidden = $('title').hidden
  if (!status) return
  const d = status.lastUpdate ? new Date(status.lastUpdate) : null
  $('m-update').textContent = d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '--'
  $('m-bankrupt').textContent = status.bankrupted.toLocaleString()
  $('m-online').textContent = String(status.online)
  const wait = document.getElementById('wait-online')
  if (wait) wait.textContent = status.playing ? `${status.online} online · ${status.playing} in a match now` : `${status.online} online`
  // Someone already waiting: Quick match lights up, because pressing it starts a game straight away.
  const others = Math.max(0, status.online - 1)
  $('quick').classList.toggle('hot', status.waiting > 0)
  $('quick-sub').textContent = status.waiting > 0 ? `${status.waiting === 1 ? 'A rival is' : 'Rivals are'} waiting. Jump in!`
    : others ? `${others} other ${others === 1 ? 'player' : 'players'} online` : ''
}
new MutationObserver(() => { showStatus(); if (!$('title').hidden) void fetch(`/api/status?id=${visitor}`).then(r => r.json()).then(s => { status = s; showStatus() }, () => {}) })
  .observe($('title'), { attributes: true, attributeFilter: ['hidden'] })
void poll()
$('changelog-btn').addEventListener('click', async () => {
  sfx.click()
  $('changelog').hidden = false
  const list = $('changes')
  list.innerHTML = '<li class="dim">Loading…</li>'
  try {
    const { entries } = (await (await fetch('/api/changelog')).json()) as { entries: { message: string; url: string; date: string | null }[] }
    list.replaceChildren(...entries.map(c => {
      const li = document.createElement('li'), a = li.appendChild(document.createElement('a'))
      a.href = c.url; a.target = '_blank'; a.rel = 'noreferrer'
      a.append(c.message)
      const t = a.appendChild(document.createElement('time'))
      t.textContent = c.date ? new Date(c.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''
      return li
    }))
    if (!entries.length) list.innerHTML = '<li class="dim">No changes to show.</li>'
  } catch { list.innerHTML = '<li class="dim">Couldn\'t load the change log.</li>' }
})
const closeLog = () => { $('changelog').hidden = true }
$('changelog-close').addEventListener('click', () => { sfx.click(); closeLog() })
$('changelog').addEventListener('click', e => { if (e.target === $('changelog')) closeLog() })

// ---------- the pause menu: against the computer it stops the clock; online the match carries on ----------
let pauseOpen = false
function setPause(on: boolean) {
  if (!match || match.phase !== 'playing') return
  pauseOpen = on
  if (match.mode.k === 'bot') ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'pause', on }))
  if (on && placing) pick(null)
  sfx.click()
  render()
}
$('menu').addEventListener('click', () => setPause(true))
$('resume').addEventListener('click', () => setPause(false))
$('p-sound').addEventListener('click', () => { $('mute').click(); render() })
$('quit').addEventListener('click', () => {
  sfx.click()
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'quit' }))
  leave()
})
// Switching away from a game against the computer pauses it.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && match?.mode.k === 'bot' && !pauseOpen) setPause(true) })

// ---------- the tutorial: one instruction at a time, each done by doing it ----------
let tutor = 0 // the step on screen, from 1; 0 when there is no tutorial
interface Step { say: string; slot?: number; done?: (g: Game) => boolean; button?: string; ring?: true }
const has = (g: Game, k: Kind) => [...g.sides[me!].rooms, ...g.sides[me!].walls].some(o => o.k === k)
const STEPS: Step[] = [
  { say: 'This is your company. Your <b>lobby</b> is at the bottom left. The rival is on the right. Knock out their lobby to win.', button: 'Next' },
  { say: 'Staff earn cash at desks. Build <b>Cubicles</b> on the floor above your lobby: press <b>2</b> or tap the card, then tap a spot.', slot: 1, done: g => has(g, 'cubicles') },
  { say: 'Build a <b>Recruiting</b> room <b>(3)</b>. It brings in new staff for free, up to 6 per room.', slot: 2, done: g => has(g, 'recruiting') },
  { say: 'Watch them walk in and take the desks. Wait for <b>3 staff</b>.', done: g => g.sides[me!].staff >= 3 },
  { say: 'Rooms need support under them. A <b>Steel Frame (1)</b> is a cheap way to hold up the next floor. Build one.', slot: 0, done: g => has(g, 'frame') },
  { say: 'A <b>Coffee Room (4)</b> makes desks next to it earn 50% more. Build one beside your Cubicles.', slot: 3, done: g => has(g, 'coffee') },
  { say: 'In a real match the market opens after 1:30, and then the fighting starts. Ready?', button: 'Open the market', ring: true },
  { say: 'Build a <b>Print Room (Q)</b>. It fires paper straight across its floor. Like every attack room, it needs a staff member to run it.', slot: 4, done: g => has(g, 'printroom') },
  { say: 'Paper burns up in a <b>Firewall (E)</b>, bolted to the outside of a floor. Put one on a floor the rival can hit.', slot: 6, done: g => has(g, 'firewall') },
  { say: 'Snacks and drones fly over walls. <b>Security (R)</b> foams them out of the air. Build one.', slot: 7, done: g => has(g, 'security') },
  { say: 'Tap a rival room to <b>focus</b> your attacks on it. Tap it again to stop.', done: g => g.sides[me!].target !== null },
  { say: 'Build six of a room to unlock its bigger version. Keep growing, keep staff coming, and take their lobby. Good luck!', button: 'Got it' },
]
function coach() {
  const box = $('tutor'), g = game()
  for (const c of document.querySelectorAll('.card.pulse')) c.classList.remove('pulse')
  if (!tutor || !g || match?.phase !== 'playing' || tutor > STEPS.length) { box.hidden = true; return }
  let step = STEPS[tutor - 1]
  while (step.done?.(g)) { tutor++; sfx.unlock(); if (tutor > STEPS.length) { box.hidden = true; return } step = STEPS[tutor - 1] }
  if (box.dataset.step !== String(tutor)) {
    box.dataset.step = String(tutor)
    box.innerHTML = `<span class="n">${tutor} / ${STEPS.length}</span><p>${step.say}</p>${step.button ? `<button>${step.button}</button>` : ''}`
    box.querySelector('button')?.addEventListener('click', () => {
      sfx.click()
      if (step.ring) play({ k: 'ring' })
      tutor++
      render()
    })
    box.style.animation = 'none'; void box.offsetWidth; box.style.animation = ''
  }
  box.hidden = pauseOpen
  if (step.slot !== undefined) document.querySelector(`.card[data-slot="${step.slot}"]`)?.classList.add('pulse')
}
void __V__
void TEAMS
if (location.search.includes('debug')) Object.assign(window, { __g: { get match() { return match }, get me() { return me }, get view() { return view }, get ws() { return ws }, send, act, step, render } })
