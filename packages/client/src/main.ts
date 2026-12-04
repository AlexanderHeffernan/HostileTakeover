import '@fontsource/pixelify-sans/400.css'
import './style.css'
import { TEAMS, type MatchState, type ServerMsg, type Team } from '../../shared/src/protocol.ts'
import {
  act, at, BAILOUT, bailedOut, BUILDABLE, caffeinated, canBuild, COFFEE, deskRate, desks, FLOOR_BONUS, GROWTH, HR_CAP, hrRoom, income, INSURANCE, OPEN_AT, open, KINDS, ATTACKS, locked, DRONE, JAM, LOB, WASHER, PRINT, notRecruiting, other, price, range, RECRUIT, recruiters, roomRate, working,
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
// The build bar is three columns, one per keyboard row: building on 1-4, attacks on Q-R, defences on A-F. Each tier 2 sits under its tier 1.
const COLS: Kind[][] = [['frame', 'cubicles', 'recruiting', 'coffee'], ['printroom', 'copycenter', 'breakroom', 'mailroom'], ['firewall', 'serverfarm', 'washer', 'jammer']]
const KEY = Object.fromEntries(COLS.flatMap((ks, i) => ks.map((k, j) => [k, ['1234', 'qwer', 'asdf'][i][j]]))) as Record<Kind, string>

let view: View | undefined
let match: MatchState | undefined
let me: Team | undefined
let ws: WebSocket | undefined
let retry = 0
let placing: Kind | null = null
let snapAt = performance.now()

// ---------- connection ----------
// The seat token lives per tab, so a refresh keeps your side but a second tab is a second player.
function connect() {
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  ws = sock
  sock.onopen = () => { retry = 0; sock.send(JSON.stringify({ t: 'hello', token: sessionStorage.getItem('seat') ?? undefined })) }
  sock.onmessage = e => {
    const m = JSON.parse(e.data) as ServerMsg
    if (m.t === 'err') { toast(m.msg); sfx.error(); return }
    if (m.t === 'welcome') { sessionStorage.setItem('seat', m.token); me = m.team }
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
  if (!ws || ws.readyState > 1) connect()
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
    if (e.e === 'destroy' && e.team === me && e.k !== 'lobby') toast(`${KINDS[e.k].name} ${e.fell ? 'collapsed' : 'destroyed'}.${e.lost ? ` ${e.lost} staff lost.` : ''}${e.payout ? ` Insurance paid ${money(e.payout)}.` : ''}`)
    if (e.e === 'open') { sfx.bell(); toast('Ding ding! The market is open. You can build attack rooms now.') }
    if (e.e === 'unlock' && e.team === me) { sfx.hire(); toast(`${KINDS[e.k].name} unlocked!`) }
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

tipOn($('cash'), () => {
  const s = side(), w = working(s), n = [...w.values()].reduce((a, b) => a + b, 0)
  return `<h3>Cash <b>${money(cashNow())}</b></h3>
    <p>You earn <b class="good">${rate(income(s))}</b> from ${n} staff at desks.</p>
    <p>A desk pays ${rate(deskRate(0))} on the ground floor and ${Math.round(FLOOR_BONUS * 100)}% more for every floor up, +${Math.round(COFFEE * 100)}% next to a coffee room. Staff take the best-paying desks first.</p>
    <p class="dim">Spend it on rooms. Each room of a kind costs more than the last.</p>`
})
tipOn($('staff'), () => {
  const s = side(), d = desks(s)
  return `<h3>Staff <b>${s.staff}</b></h3>
    <p>${Math.min(s.staff, d)} working at ${d} desk${d === 1 ? '' : 's'}${d > s.staff ? `, <b class="good">${d - s.staff} free</b>` : ''}.</p>
    <p>Staff only earn at a desk. Cubicles hold 2; the lobby has 1.</p>
    ${notRecruiting(s) ? `<p class="bad">${notRecruiting(s)}</p>` : `<p class="good">Next hire in ${Math.ceil(s.hire)}s.</p>`}
    <p>HR: ${s.staff}/${hrRoom(s)} staff. Each Recruiting room looks after ${HR_CAP} more and brings someone in every ${RECRUIT}s, free, while a desk is free.</p>
    <p class="dim">When a room falls, the staff working in it go with it.</p>`
})
tipOn($('rival'), () => {
  const g = game()!, s = g.sides[other(me!)]
  return `<h3>${NAME[other(me!)]}</h3><p>${s.staff} staff earning ${rate(income(s))}, ${floors(s.rooms)} floors high.</p><p class="dim">Knock out their lobby to win.</p>`
})
const floors = (rooms: Room[]) => Math.max(...rooms.map(r => r.r)) + 1

$('mute').addEventListener('click', () => { setMuted(!isMuted()); $('mute').classList.toggle('off', isMuted()); sfx.click() })
$('mute').classList.toggle('off', isMuted())
tipOn($('mute'), () => `<h3>Sound <kbd>M</kbd></h3><p>Music and sound effects ${isMuted() ? 'off' : 'on'}.</p>`)
tipOn($('help'), () => `<h3>Controls</h3>
  <p><kbd>1</kbd>–<kbd>4</kbd> rooms · <kbd>Q</kbd>–<kbd>R</kbd> attacks · <kbd>A</kbd>–<kbd>F</kbd> defences</p>
  <p><kbd>F</kbd> jump to your tower · <kbd>M</kbd> sound</p>
  <p>Drag or arrow keys to pan · scroll to zoom</p>
  <p><kbd>Esc</kbd> or right-click stops placing</p>
  <p>Click a rival room to focus your attacks on it</p>`)

// ---------- the build bar ----------
function buildHtml(k: Kind) {
  const info = KINDS[k], s = side()
  const why = canBuild({ ...game()!, sides: { ...game()!.sides, [me!]: { ...s, cash: 1e9 } } }, me!, k, -1, -1) === 'You cannot build that.' ? 'x' : ''
  void why
  const extra =
    k === 'cubicles' ? `<p>2 desks. On floor 1 they pay ${rate(deskRate(1) * 2)}, on floor 5 ${rate(deskRate(5) * 2)} when staffed.</p>` :
    k === 'printroom' ? `<p>A sheet every ${PRINT.reload}s for ${PRINT.dmg} damage. Only fires while the rival has a room on the same floor. Stopped by a <b>Firewall</b>.</p>` :
    k === 'copycenter' ? `<p>A sheet at each of three floors every ${PRINT.reload}s, ${PRINT.dmg} damage each. A Firewall only covers one of them; a <b>Server Farm</b> covers all three.</p>` :
    k === 'breakroom' ? `<p>A snack every ${LOB.reload}s for ${LOB.dmg} damage, +${Math.round(LOB.drop * 100)}% per floor it drops. Reaches ${cells(range(1))} cells from floor 1, ${cells(range(6))} from floor 6. Blocked by a <b>Window Washer</b> or a <b>Signal Jammer</b>.</p>` :
    k === 'mailroom' ? `<p>A drone every ${DRONE.reload}s for ${DRONE.dmg} damage, anywhere in their tower. Goes for your target if you set one. Shot down by a <b>Signal Jammer</b>, or blocked by a <b>Window Washer</b> on the way in.</p>` :
    k === 'firewall' ? `<p>Goes on the outside of your facing wall, one fixture per floor. Stops <b>Print Room</b> paper on its floor.</p>` :
    k === 'serverfarm' ? `<p>Goes on the outside of your facing wall, one fixture per floor. Stops <b>Print Room</b> and <b>Copy Center</b> paper on its floor and the floors above and below.</p>` :
    k === 'washer' ? `<p>Goes on the outside of your facing wall, one fixture per floor. Blocks a snack or drone coming at his floor or the floors either side, then needs ${WASHER.reset}s to recover.</p>` :
    k === 'jammer' ? `<p>Goes on the outside of your facing wall, one fixture per floor. Every ${JAM.reload}s, knocks down a drone or snack anywhere near your tower, at any height.</p>` :
    k === 'recruiting' ? `<p>Each one looks after ${HR_CAP} staff and brings in a free hire every ${RECRUIT}s while you have a free desk. When HR is full, build another.</p>` :
    k === 'coffee' ? `<p>Reaches desk rooms that touch the 3×3 block around it. More coffee rooms don't stack.</p>` :
    k === 'frame' ? `<p>The cheapest way up. Rooms need more than half their width held up from below.</p>` : ''
  const lock = locked(s, k)
  return `<h3>${info.name} <kbd>${KEY[k].toUpperCase()}</kbd></h3>
    ${lock ? `<p class="bad">Locked: build ${lock.need} ${KINDS[lock.after].name}s to unlock (${lock.have}/${lock.need}). They can fall afterwards; it stays unlocked.</p>` : ''}
    <p class="meta"><span class="${s.cash < price(game()!, me!, k) ? 'bad' : ''}">${money(price(game()!, me!, k))}</span> · ${info.w} cell${info.w > 1 ? 's' : ''} wide · ${info.hp} hp</p>
    ${GROWTH[k] > 1 ? `<p class="dim">Each one you own makes the next ${Math.round((GROWTH[k] - 1) * 100)}% dearer.</p>` : ''}
    ${bailedOut(game()!, me!) ? `<p class="good">Bailout: ${Math.round(BAILOUT.off * 100)}% off while you're ${BAILOUT.floors}+ floors behind.</p>` : ''}
    ${ATTACKS.includes(k) && !open(game()!) ? `<p class="bad">Can be built once the market opens.</p>` : ''}
    <p>${info.blurb}</p>${extra}`
}
function setupBuildBar() {
  const bar = $('build')
  bar.innerHTML = ''
  for (const ks of COLS) {
  const col = document.createElement('div')
  col.className = 'col'
  bar.append(col)
  for (const k of ks) {
    const b = document.createElement('button')
    b.className = 'card'
    b.dataset.k = k
    const art = view!.art(k, me!)
    const img = document.createElement('img')
    img.src = art.toDataURL()
    img.alt = ''
    img.style.setProperty('--w', String(KINDS[k].w))
    b.append(img)
    b.insertAdjacentHTML('beforeend', `<span class="name">${KINDS[k].name}</span><span class="cost">${money(KINDS[k].cost)}</span><kbd>${KEY[k].toUpperCase()}</kbd>`)
    b.addEventListener('click', () => pick(placing === k ? null : k))
    tipOn(b, () => buildHtml(k))
    col.append(b)
  }
  }
}
function pick(k: Kind | null) {
  // Locked cards say why instead of starting placement: attacks wait for the bell, tier 2 waits for three of tier 1.
  const g = game(), lock = k && g ? locked(side(), k) : null
  const why = !k || !g ? null : ATTACKS.includes(k) && !open(g) ? 'Attack rooms can be built once the market opens.'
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
    pick(null)
  } else {
    const theirs = match.seats.find(s => s.team !== me)
    card.hidden = !(theirs && !theirs.connected)
    if (!card.hidden) card.innerHTML = `<p>${NAME[other(me)]} lost connection<span class="dots"></span></p>`
  }
  if (!g) return
  if (built !== me && view) { setupBuildBar(); built = me }
  $('you').className = `plate you-tag ${me}`
  $('top').className = me
  $('build').className = `plate ${me}`
  const s = g.sides[me]
  // The bar under the staff count fills as recruiting brings the next person in.
  const busy = !notRecruiting(s) && recruiters(s) ? 1 - s.hire / (RECRUIT / recruiters(s)) : 0
  ;($('recruit-bar') as HTMLElement).style.width = `${Math.max(0, busy) * 100}%`
  const rs = g.sides[other(me)]
  $('rival').className = `plate rival ${other(me)}`
  $('rival').innerHTML = `<b>${NAME[other(me)]}</b> <span>${rs.staff} staff · ${rate(income(rs))} · ${floors(rs.rooms)} floors</span>`
  for (const b of $('build').querySelectorAll<HTMLElement>('.card')) {
    const k = b.dataset.k as Kind
    const lock = locked(s, k), shut = ATTACKS.includes(k) && !open(g)
    b.classList.toggle('poor', s.cash < price(g, me, k))
    b.classList.toggle('locked', !!lock || shut)
    b.querySelector('.cost')!.textContent = lock ? `Locked ${lock.have}/${lock.need}` : shut ? 'At the bell' : money(price(g, me, k))
    if ((lock || shut) && placing === k) pick(null)
    b.classList.toggle('sale', bailedOut(g, me))
    b.classList.toggle('on', placing === k)
  }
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
    $('staff-d').textContent = hrFull ? 'HR full!' : `${Math.min(s.staff, desks(s))}/${desks(s)} desks`
    $('staff').classList.toggle('alert', hrFull)
    // Before the opening bell, a countdown; it goes once the market opens.
    const g = game()!, left = Math.ceil(OPEN_AT - g.t)
    $('bell').hidden = open(g) || match!.phase !== 'playing'
    if (!$('bell').hidden) $('bell').innerHTML = `Market opens in <b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>`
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
  const lines = [`<h3>${info.name} <span class="tag ${team}">${NAME[team]}${team === me ? ' (you)' : ''}</span></h3>`,
    `<p class="meta">Floor ${live.r} · ${Math.ceil(live.hp)}/${info.hp} hp</p>`]
  if (info.desks) lines.push(`<p>${n}/${info.desks} staff · earning ${rate(n * roomRate(g.sides[team], live))}</p>`)
  if (caffeinated(g.sides[team], live)) lines.push(`<p class="good">+${Math.round(COFFEE * 100)}% from coffee</p>`)
  if (live.k === 'coffee') lines.push(`<p>Desk rooms around it earn +${Math.round(COFFEE * 100)}%.</p>`)
  if (live.k === 'breakroom') lines.push(`<p>Lobs ${cells(range(live.r))} cells.</p>`)
  if (live.k === 'printroom') lines.push(`<p>Fires straight across floor ${live.r}.</p>`)
  if (live.k === 'mailroom') lines.push(`<p>Drones reach anywhere.</p>`)
  if (live.k === 'lobby') lines.push(`<p class="dim">Lose it and the company goes under.</p>`)
  if (team !== me && match?.phase === 'playing') lines.push(g.sides[me!].target === live.id
    ? `<p class="bad">Targeted: your snacks and drones go here. Click again to stop.</p>`
    : `<p class="dim">Click to focus your snacks and drones on it.</p>`)
  if (team === me && live.paid) lines.push(`<p class="dim">Insured for ${money(live.paid * INSURANCE)}.</p>`)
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
  else {
    const kind = BUILDABLE.find(b => KEY[b] === k)
    if (kind) pick(placing === kind ? null : kind)
  }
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
  if (sessionStorage.getItem('live') || new URLSearchParams(location.search).has('play')) { connect(); return }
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
if (location.search.includes('debug')) Object.assign(window, { __g: { get match() { return match }, get me() { return me }, get view() { return view }, get ws() { return ws }, send, act, step } })
