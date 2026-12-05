import '@fontsource/press-start-2p/400.css'
import '@fontsource/vt323/400.css'
import './style.css'
import { TEAMS, type MatchState, type ServerMsg, type Team } from '../../shared/src/protocol.ts'
import {
  act, at, BAILOUT, bailedOut, BUILDABLE, caffeinated, canBuild, COFFEE, deskRate, desks, FLOOR_BONUS, GROWTH, HR_CAP, hrRoom, income, INSURANCE, OPEN_AT, open, KINDS, ATTACKS, AFTER_BELL, locked, DRONE, LOB, PRINT, notRecruiting, other, price, range, RECRUIT, recruiters, roomRate, working,
  step, type Action, type Game, type Kind, type Room,
} from '../../shared/src/game.ts'
import { createView, type Hover, type View } from './view.ts'
import { isMuted, musicPhase, setMuted, sfx, street } from './sound.ts'
import { CELL } from '../../shared/src/protocol.ts'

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
function connect() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  ws = sock
  sock.onopen = () => { retry = 0; sock.send(JSON.stringify({ t: 'hello', token: sessionStorage.getItem('seat') ?? undefined })) }
  sock.onmessage = e => {
    const m = JSON.parse(e.data) as ServerMsg
    if (m.t === 'err') { toast(m.msg); sfx.error(); return }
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
function leave() {
  const sock = ws
  ws = undefined
  sock?.close()
  sessionStorage.removeItem('seat'); sessionStorage.removeItem('live')
  $('title').hidden = false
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

// The music builds with the match: calm while both sides just build, fun once the market opens with an attack room built (or after
// 2 minutes), and intense once the fight is properly on: the first room shot down, a lobby hit, or 4 minutes in. It never calms back down.
let peak = 1
function intensity(g: Game) {
  if (g.t < 1) peak = 1
  const lobbies = TEAMS.map(t => g.sides[t].rooms.find(r => r.k === 'lobby'))
  const hurt = lobbies.some(l => l && l.hp < KINDS.lobby.hp) || g.ev.some(e => e.e === 'destroy' && !e.fell)
  const fired = open(g) && TEAMS.some(t => g.sides[t].rooms.some(r => ATTACKS.includes(r.k)))
  peak = Math.max(peak, hurt || g.t > 240 ? 3 : fired || g.t > 120 ? 2 : 1)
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
    if (e.e === 'open') { sfx.bell(); announce('Market open', 'Attack rooms are in your build bar') }
    if (e.e === 'unlock' && e.team === me) { sfx.unlock(); announce(`New: ${KINDS[e.k].name}`, KINDS[e.k].blurb) }
  }
}

let greet = false
function welcome() {
  if (!view) { greet = true; return } // say hello once the game is on screen, not under the loading screen
  greet = false
  const w = $('welcome')
  w.innerHTML = `<p class="who ${me}">You are ${NAME[me!]}</p><p>Your tower is on the ${me === 'blue' ? 'left' : 'right'}. Build up and take ${NAME[other(me!)]} down.</p>`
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
function hideTip() { tipFor = null; roomTip = null; $('tip').hidden = true }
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
      // Build cards run down the side, so their tip opens beside them, toward the middle of the screen.
      x = me === 'red' ? r.left - w - 10 : r.right + 10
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
  el.addEventListener('pointerleave', () => { if (tipFor === el) hideTip() })
}

// ---------- the top bar ----------
const game = () => match?.game
const side = () => game()!.sides[me!]
// Cash ticks up smoothly between the server's updates.
const cashNow = () => side().cash + income(side()) * Math.min(0.3, (performance.now() - snapAt) / 1000)

tipOn($('cash'), () => `<h3>Cash</h3>
  <p>Earning <b class="good">${rate(income(side()))}</b>.</p>
  <p class="dim">Staff at desks earn it. Higher floors and coffee pay more.</p>`)
tipOn($('staff'), () => {
  const s = side(), d = desks(s), why = notRecruiting(s)
  return `<h3>Staff</h3>
    <p>${Math.min(s.staff, d)} of ${d} desks filled.</p>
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
  <p>Drag to pan · scroll to zoom · <kbd>F</kbd> find your tower</p>
  <p>Click a rival room to target it</p>`)

// ---------- the build bar ----------
function buildHtml(k: Kind) {
  const info = KINDS[k], g = game()!, cost = price(g, me!, k)
  const tiers = SLOTS.find(ks => ks.includes(k))!
  const other_ = tiers.find(o => o !== k && available(o))
  return `<h3>${info.name} <kbd>${KEY[k].toUpperCase()}</kbd></h3>
    <p class="meta"><span class="${side().cash < cost ? 'bad' : 'good'}">${money(cost)}</span>${info.wall ? ' · on your outer wall' : info.w > 1 ? ` · ${info.w} cells` : ''}${bailedOut(g, me!) ? ' · <span class="good">20% off</span>' : ''}</p>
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
    card.innerHTML = `<p class="you ${me}">You are ${NAME[me]}</p><p>Waiting for another player<span class="dots"></span></p><p class="dim">Send a friend this link.</p>`
  } else if (match.phase === 'ended') {
    const won = g?.winner === me
    card.hidden = false
    card.innerHTML = `<p class="big ${won ? 'good' : 'bad'}">${g?.winner ? (won ? 'Hostile takeover complete!' : 'Your company went under.') : 'Match over'}</p><p>${match.ended ?? ''}</p><button id="again">Find a new match</button>`
    $('again').onclick = () => { sessionStorage.removeItem('seat'); sfx.click(); ws?.send(JSON.stringify({ t: 'requeue' })) }
    if (placing) { placing = null; view?.placing(null) }
  } else {
    const theirs = match.seats.find(s => s.team !== me)
    card.hidden = !(theirs && !theirs.connected)
    if (!card.hidden) card.innerHTML = `<p>${NAME[other(me)]} lost connection<span class="dots"></span></p>`
  }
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
  if (placing) $('hint').innerHTML = `Place <b>${KINDS[placing].name}</b> on a highlighted spot · <span class="dim">${touch ? 'tap the card again to stop' : 'right-click or Esc to stop'}</span>`
}

// Numbers that move every frame: cash and the open tooltip.
function frame() {
  if (match?.game && me) {
    const s = side()
    $('cash-n').textContent = money(cashNow())
    $('cash-r').textContent = `+${rate(income(s))}`
    $('staff-n').textContent = String(s.staff)
    const hrFull = recruiters(s) > 0 && s.staff >= hrRoom(s) && s.staff < desks(s)
    $('staff-d').textContent = s.staff > desks(s) ? `${s.staff - desks(s)} need desks` : hrFull ? 'HR full!' : `${Math.min(s.staff, desks(s))}/${desks(s)} desks`
    $('staff').classList.toggle('alert', hrFull)
    // Before the opening bell, a countdown; it goes once the market opens.
    const g = game()!, left = Math.ceil(OPEN_AT - g.t)
    $('bell').hidden = open(g) || match!.phase !== 'playing'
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
  else if (live.k !== 'frame') lines.push(`<p>${info.blurb}</p>`)
  if (team !== me && match?.phase === 'playing') lines.push(g.sides[me!].target === live.id
    ? `<p class="bad">Targeted. Click again to stop.</p>` : `<p class="dim">Click to target it.</p>`)
  return lines.join('')
}

// ---------- keys ----------
window.addEventListener('keydown', e => {
  if (!match?.game || match.phase !== 'playing') return
  const k = e.key.toLowerCase()
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  if (k === 'escape') pick(null)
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
  v.onTap = (wx, wy) => {
    const g = game()
    if (!g || !me || match?.phase !== 'playing') return
    if (!placing) {
      // Tap a rival room to point every mailroom that can reach it there; tap it again to go back to random fire.
      const h = v.roomAt(wx, wy)
      if (h && h.team !== me) {
        const room = g.sides[me].target === h.room.id ? null : h.room.id
        play({ k: 'target', room })
        toast(room ? `Attacks focused on their ${KINDS[h.room.k].name}.` : 'Attacks back to firing at will.')
      }
      return
    }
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
  if (sessionStorage.getItem('live') || new URLSearchParams(location.search).has('play')) { auto = !!sessionStorage.getItem('live'); connect(); return }
  v.intro().then(() => {
    $('title').hidden = false
    $('play').focus()
  })
})
// The logo may have failed before this script ran, so check as well as listen.
const noLogo = () => { $('logo').hidden = true; $('logo-text').hidden = false }
const logo = $('logo') as HTMLImageElement
if (logo.complete && !logo.naturalWidth) noLogo(); else logo.addEventListener('error', noLogo)
$('play').addEventListener('click', () => {
  sfx.click()
  $('title').classList.add('out')
  setTimeout(() => { $('title').hidden = true }, 300)
  connect()
})
void __V__
void TEAMS
if (location.search.includes('debug')) Object.assign(window, { __g: { get match() { return match }, get me() { return me }, get view() { return view }, get ws() { return ws }, send, act, step, render } })
