// The rules of a match, as a pure simulation. The server steps it; browsers use the same functions to
// preview what a click would do. World positions are art pixels: x grows right, y grows down, the grass is y = 0.
import { CELL, TEAMS, type Team } from './protocol.ts'

export const COLS = 14 // columns of world, edge to edge
export const TOWER_W = 3 // every tower is three columns wide, for its whole height
export const TOWER_COL: Record<Team, number> = { blue: 2, red: 9 } // each tower's leftmost column
export const TICK = 1 / 20
export const GRAVITY = 420

export type Kind = 'lobby' | 'frame' | 'cubicles' | 'coffee' | 'recruiting' | 'printroom' | 'copycenter' | 'breakroom' | 'mailroom' | 'firewall' | 'serverfarm' | 'security' | 'controlroom'
// A wall fixture bolts onto the outside of a floor's outermost room on the rival's side, one per floor, instead of filling cells.
/** desks: staff who earn cash there. crew: staff it needs to run at all (attack and defence rooms stand idle without them). */
export interface KindInfo { name: string; w: number; cost: number; hp: number; desks: number; crew?: number; blurb: string; wall?: true }
export const KINDS: Record<Kind, KindInfo> = {
  lobby: { name: 'Lobby', w: 3, cost: 0, hp: 600, desks: 1, blurb: 'Your HQ. Lose it and you lose.' },
  frame: { name: 'Steel Frame', w: 1, cost: 15, hp: 60, desks: 0, blurb: 'Cheap. Holds up the floors above.' },
  cubicles: { name: 'Cubicles', w: 2, cost: 60, hp: 120, desks: 2, blurb: '2 desks. Staff here earn cash, more on higher floors.' },
  coffee: { name: 'Coffee Room', w: 1, cost: 70, hp: 80, desks: 0, blurb: 'Desks next to it earn 50% more.' },
  recruiting: { name: 'Recruiting', w: 1, cost: 80, hp: 100, desks: 0, blurb: 'Brings in free staff, up to 6 per room.' },
  copycenter: { name: 'Copy Center', w: 2, cost: 160, hp: 160, desks: 0, crew: 2, blurb: 'Fires paper across 3 floors at once.' },
  printroom: { name: 'Print Room', w: 1, cost: 90, hp: 100, desks: 0, crew: 1, blurb: 'Fires paper straight across its floor.' },
  breakroom: { name: 'Break Room', w: 1, cost: 100, hp: 100, desks: 0, crew: 1, blurb: 'Lobs snacks at the rival tower.' },
  mailroom: { name: 'Mailroom', w: 2, cost: 130, hp: 160, desks: 0, crew: 2, blurb: 'Sends drones that dive onto any room.' },
  firewall: { name: 'Firewall', w: 1, cost: 50, hp: 1000, desks: 0, wall: true, blurb: 'Burns up anything fired into this floor, until it burns out.' },
  serverfarm: { name: 'Server Farm', w: 1, cost: 110, hp: 2500, desks: 0, wall: true, blurb: 'Burns up anything fired into 3 floors.' },
  security: { name: 'Security', w: 1, cost: 90, hp: 100, desks: 0, crew: 1, blurb: 'A foam turret sprays snacks and drones out of the air nearby.' },
  controlroom: { name: 'Control Room', w: 2, cost: 170, hp: 160, desks: 0, crew: 2, blurb: 'A foam cannon that sprays snacks and drones from twice as far.' },
}
export const ATTACKS: Kind[] = ['printroom', 'copycenter', 'breakroom', 'mailroom']
export const DEFENCES: Kind[] = ['firewall', 'serverfarm', 'security', 'controlroom']
/** Rooms that wait for the opening bell, so the first 90 seconds are only about building up. */
export const AFTER_BELL: Kind[] = [...ATTACKS, ...DEFENCES]
export const BUILDABLE: Kind[] = ['frame', 'cubicles', 'recruiting', 'coffee', ...AFTER_BELL]
/** Next-tier rooms: build this many of the tier below and the next one is yours for the rest of the match. */
export const TIER_UP = 6
export const UNLOCK: Partial<Record<Kind, { after: Kind; n: number }>> = {
  copycenter: { after: 'printroom', n: TIER_UP }, mailroom: { after: 'breakroom', n: TIER_UP }, serverfarm: { after: 'firewall', n: TIER_UP }, controlroom: { after: 'security', n: TIER_UP },
}

export const START_CASH = 250
export const DESK_RATE = 2 // cash per second for a staffed desk on the ground floor
export const FLOOR_BONUS = 0.1 // each floor up pays this much more, as a share of the ground rate
export const COFFEE = 0.5 // extra pay for desks in a room touching a coffee room's 3x3 block; several coffee rooms don't stack
export const RECRUIT = 10 // seconds per new hire for one recruiting room; n rooms bring someone in every RECRUIT / n
export const HR_CAP = 6 // staff each recruiting room looks after; past that, recruiting stops until you build another
export const OPEN_AT = 90 // seconds of calm before the opening bell: until then attack rooms can't be built
export const INSURANCE = 0.5 // share of what a room cost that comes back when it is destroyed
export const BAILOUT = { floors: 3, off: 0.2 } // rooms cost this much less while your tower is this many floors shorter
/** Each room of a kind costs this many times the last one you built. Staff are free, so compounding prices are the brake. */
export const GROWTH: Record<Kind, number> = { lobby: 1, frame: 1, cubicles: 1.3, coffee: 1.4, recruiting: 1.3, printroom: 1.15, copycenter: 1.15, breakroom: 1.15, mailroom: 1.15, firewall: 1.1, serverfarm: 1.1, security: 1.15, controlroom: 1.15 }
export const PRINT = { reload: 0.8, dmg: 10, speed: 260 }
// below/above: the floors a break room aims at, relative to its own. Lobbing from high up can't reach a lobby.
export const LOB = { reload: 3, dmg: 30, range: 330, perRow: 45, below: 3, above: 2 }
export const DRONE = { reload: 6, dmg: 55, speed: 95, cruise: 40 } // cruise: px above the rival's roof
/** Interceptor rooms: how often they spray and how far (px from the nozzle) they reach. */
export const GUARD: Partial<Record<Kind, { reload: number; radius: number }>> = { security: { reload: 1.4, radius: 170 }, controlroom: { reload: 0.9, radius: 340 } }
export const WALL_W = 24 // how far a wall fixture sticks out from the tower, in px
/** Where shots leave a weapon room, in px inside its unflipped art (it faces right). */
export const MUZZLE: Partial<Record<Kind, [number, number]>> = { printroom: [63, 35], copycenter: [127, 36], breakroom: [63, 15], mailroom: [127, 28], security: [63, 23], controlroom: [127, 19] }

export interface Room { id: number; k: Kind; c: number; r: number; hp: number; cd: number; paid: number } // c: column within the tower, r: floor (0 = lobby)
/** A fixture on the outside of floor r, bolted to that floor's outermost room on the rival's side. */
/** A fixture bolted to the outside of the room at column c of floor r; it goes down with that room. */
export interface Wall { id: number; k: Kind; r: number; c: number; hp: number }
// hire: seconds until recruiting brings in the next person; target: the rival room your attacks are focused on
export interface Side { cash: number; staff: number; hire: number; rooms: Room[]; walls: Wall[]; target: number | null; unlocked: Kind[] }
// lob: falls under gravity; paper: flies straight; drone: steers to its target room (tgt) and dives onto it.
export type ShotKind = 'lob' | 'paper' | 'drone'
export interface Shot { id: number; team: Team; kind: ShotKind; x: number; y: number; vx: number; vy: number; row: number; tgt?: number }
export type Ev =
  | { e: 'build'; team: Team; room: number }
  | { e: 'hire'; team: Team }
  | { e: 'fire'; team: Team; room: number; shot: number }
  | { e: 'hit'; team: Team; room: number; shot: ShotKind; x: number; y: number } // team: whose room was hit
  | { e: 'miss'; x: number; y: number }
  | { e: 'block'; team: Team; by: number; k: Kind; r: number; shot: ShotKind; x: number; y: number } // team: whose fixture or room stopped it
  | { e: 'unbolt'; team: Team; k: Kind; r: number; c: number; burnt: boolean } // a wall fixture burnt out, or fell with the room behind it
  | { e: 'destroy'; team: Team; room: number; k: Kind; c: number; r: number; fell: boolean; fled: number; payout: number }
  | { e: 'open' }
  | { e: 'unlock'; team: Team; k: Kind }
// bell: when the market opens. A tutorial holds it until the player is ready (a 'ring' order).
export interface Game { t: number; bell: number; tutorial?: boolean; seed: number; next: number; sides: Record<Team, Side>; shots: Shot[]; winner: Team | null; ev: Ev[] }

export const other = (t: Team): Team => (t === 'blue' ? 'red' : 'blue')

export function newGame(seed = 1, tutorial = false): Game {
  const g: Game = { t: 0, bell: tutorial ? HELD : OPEN_AT, ...(tutorial ? { tutorial } : {}), seed, next: 1, sides: {} as Record<Team, Side>, shots: [], winner: null, ev: [] }
  for (const t of TEAMS) g.sides[t] = { cash: START_CASH, staff: 1, hire: 0, target: null, walls: [], unlocked: [], rooms: [{ id: g.next++, k: 'lobby', c: 0, r: 0, hp: KINDS.lobby.hp, cd: 0, paid: 0 }] }
  return g
}

const rand = (g: Game) => {
  g.seed = (g.seed * 1664525 + 1013904223) | 0
  return ((g.seed >>> 8) & 0xffff) / 0x10000
}

// ---------- positions ----------
/** Left edge of a tower column, top edge of a floor. */
export const colX = (team: Team, c: number) => (TOWER_COL[team] + c) * CELL
export const rowY = (r: number) => -(r + 1) * CELL
export function rect(team: Team, rm: Room) { return { x: colX(team, rm.c), y: rowY(rm.r), w: KINDS[rm.k].w * CELL, h: CELL } }
/** Red's rooms are drawn mirrored, so its guns face left toward blue. */
export function muzzle(team: Team, rm: Room): [number, number] {
  const [mx, my] = MUZZLE[rm.k] ?? [CELL / 2, CELL / 2], r = rect(team, rm)
  return [team === 'blue' ? r.x + mx : r.x + r.w - mx, r.y + my]
}
/** The column that faces the rival, and the strip outside it where wall fixtures go. */
export const face = (team: Team) => (team === 'blue' ? TOWER_W - 1 : 0)
/** The column a fixture on floor r bolts to: the floor's room closest to the rival, or -1 when the floor is empty. */
export function mount(s: Side, team: Team, r: number) {
  return (team === 'blue' ? [2, 1, 0] : [0, 1, 2]).find(c => at(s, c, r)) ?? -1
}
/** Where a fixture bolted to column c of floor r sits: the strip just outside that cell, on the rival's side. */
export function wallRect(team: Team, r: number, c = face(team)) {
  return { x: team === 'blue' ? colX(team, c + 1) : colX(team, c) - WALL_W, y: rowY(r), w: WALL_W, h: CELL }
}
export const at = (s: Side, c: number, r: number) => s.rooms.find(o => o.r === r && c >= o.c && c < o.c + KINDS[o.k].w)
/** How many of the cells under a room of width w at (c, r) hold something up. */
export function support(s: Side, c: number, r: number, w: number) {
  let n = 0
  for (let i = 0; i < w; i++) if (at(s, c + i, r - 1)) n++
  return n
}
/** A room stands when more than half of its width has something under it: a 2-wide room needs both cells, a 3-wide two of three. */
export const stands = (s: Side, c: number, r: number, w: number) => r === 0 || support(s, c, r, w) * 2 > w

// ---------- economy ----------
/** Whether a room has a cell in the 3x3 block around one of this side's coffee rooms. */
export const caffeinated = (s: Side, rm: Room) => KINDS[rm.k].desks > 0 && s.rooms.some(o => o.k === 'coffee'
  && Math.abs(o.r - rm.r) <= 1 && o.c >= rm.c - 1 && o.c <= rm.c + KINDS[rm.k].w)
/** What one staffed desk in this room earns per second. */
export const roomRate = (s: Side, rm: Room) => deskRate(rm.r) * (caffeinated(s, rm) ? 1 + COFFEE : 1)
/** Staff working in each room, filling the tower from the bottom up: the lobby first, then each floor, left to right.
 *  Short of staff, the top floors go quiet, so where you build decides what keeps running. */
export function working(s: Side): Map<number, number> {
  const out = new Map<number, number>()
  let left = s.staff
  for (const rm of [...s.rooms].sort((a, b) => a.r - b.r || a.c - b.c)) {
    const n = Math.min(left, KINDS[rm.k].crew ?? KINDS[rm.k].desks)
    if (n > 0) { out.set(rm.id, n); left -= n }
  }
  return out
}
/** Whether a room that needs a crew has all of it. */
export const manned = (w: Map<number, number>, rm: Room) => (w.get(rm.id) ?? 0) >= (KINDS[rm.k].crew ?? 0)
export const deskRate = (r: number) => DESK_RATE * (1 + FLOOR_BONUS * r)
export const desks = (s: Side) => s.rooms.reduce((n, rm) => n + KINDS[rm.k].desks, 0)
/** Every place a staff member can work: desks plus crew stations. */
export const jobs = (s: Side) => s.rooms.reduce((n, rm) => n + KINDS[rm.k].desks + (KINDS[rm.k].crew ?? 0), 0)
export function income(s: Side) {
  let sum = 0
  const w = working(s)
  for (const rm of s.rooms) if (KINDS[rm.k].desks) sum += (w.get(rm.id) ?? 0) * roomRate(s, rm)
  return sum
}
export const recruiters = (s: Side) => s.rooms.filter(rm => rm.k === 'recruiting').length
export const height = (s: Side) => Math.max(-1, ...s.rooms.map(o => o.r)) + 1
/** Whether this side gets the bailout discount: its tower is well behind the rival's. */
export const bailedOut = (g: Game, team: Team) => height(g.sides[other(team)]) - height(g.sides[team]) >= BAILOUT.floors
/** What the next room of this kind costs this side: the base price, compounded for each one already standing, less any bailout. */
export function price(g: Game, team: Team, k: Kind) {
  const s = g.sides[team]
  return Math.round(KINDS[k].cost * GROWTH[k] ** [...s.rooms, ...s.walls].filter(o => o.k === k).length * (bailedOut(g, team) ? 1 - BAILOUT.off : 1))
}
/** What building k at (c, r) knocks out: the rooms under its footprint, and their cells outside it, which become steel frames
 * so whatever they held up keeps standing. A wall fixture replaces the fixture already on its floor. */
export function replaces(s: Side, k: Kind, c: number, r: number) {
  if (KINDS[k].wall) return { gone: [] as Room[], fill: [] as number[], wall: s.walls.find(o => o.r === r) }
  const w = KINDS[k].w, gone = s.rooms.filter(o => o.r === r && o.c < c + w && o.c + KINDS[o.k].w > c), fill: number[] = []
  for (const o of gone) for (let i = o.c; i < o.c + KINDS[o.k].w; i++) if (i < c || i >= c + w) fill.push(i)
  return { gone, fill, wall: undefined }
}
/** What building k at (c, r) costs: a fixture of the same kind is only topped up, paying for the damage it has taken. */
export function cost(g: Game, team: Team, k: Kind, c: number, r: number) {
  const old = replaces(g.sides[team], k, c, r).wall
  if (old?.k === k) return Math.max(1, Math.ceil((price(g, team, k) / GROWTH[k]) * (1 - old.hp / KINDS[k].hp)))
  return price(g, team, k)
}
/** How many staff your recruiting rooms can look after: the receptionist, plus HR_CAP per room. */
export const hrRoom = (s: Side) => 1 + HR_CAP * recruiters(s)
export const open = (g: Game) => g.t >= g.bell
/** A bell that waits for the tutorial to ring it. */
export const HELD = 1e9
/** How many of the tier below this side has built toward unlocking k (counting rooms since lost), or null when k is open. */
export function locked(s: Side, k: Kind): { have: number; need: number; after: Kind } | null {
  const u = UNLOCK[k]
  if (!u || s.unlocked.includes(k)) return null
  return { have: s.rooms.filter(o => o.k === u.after).length, need: u.n, after: u.after }
}
export const range = (r: number) => LOB.range + LOB.perRow * r

/** Why recruiting isn't bringing anyone in right now, or null when someone is on the way. */
export function notRecruiting(s: Side): string | null {
  if (!recruiters(s)) return 'Build a Recruiting room to bring in staff.'
  if (s.staff >= hrRoom(s)) return `HR is full: ${recruiters(s) > 1 ? 'these rooms look' : 'one room looks'} after ${hrRoom(s) - 1} staff. Build another Recruiting room.`
  if (s.staff >= jobs(s)) return 'No free desks. Build Cubicles.'
  return null
}

/** Why `k` can't go at column c, floor r of this side's tower, or null. */
export function canBuild(g: Game, team: Team, k: Kind, c: number, r: number): string | null {
  const s = g.sides[team], info = KINDS[k]
  if (g.winner) return 'The match is over.'
  if (!BUILDABLE.includes(k)) return 'You cannot build that.'
  if (AFTER_BELL.includes(k) && !open(g)) return 'Attacks and defences open with the market.'
  const lock = locked(s, k)
  if (lock) return `Build ${lock.need} ${KINDS[lock.after].name}s to unlock this (${lock.have}/${lock.need}).`
  if (info.wall) {
    if (!Number.isInteger(r) || r < 0 || mount(s, team, r) < 0) return 'Bolt it to one of your floors.'
    const old = s.walls.find(w => w.r === r)
    if (old?.k === k && old.hp >= info.hp) return `That ${info.name} is already at full strength.`
    if (s.cash < cost(g, team, k, c, r)) return 'Not enough cash.'
    return null
  }
  if (!Number.isInteger(c) || !Number.isInteger(r) || c < 0 || c + info.w > TOWER_W || r < 1) return 'Build inside your tower.'
  const { gone } = replaces(s, k, c, r)
  if (gone.length === 1 && gone[0].k === k && gone[0].c === c) return `That's already a ${info.name}.`
  if (!stands(s, c, r, info.w)) return info.w === 3 ? 'Needs support under at least 2 cells.' : 'Needs support under it.'
  if (s.cash < price(g, team, k)) return 'Not enough cash.'
  return null
}

// ---------- orders ----------
export type Action = { k: 'build'; what: Kind; c: number; r: number } | { k: 'target'; room: number | null } | { k: 'ring' }

export function act(g: Game, team: Team, a: Action): string | null {
  const s = g.sides[team]
  if (a.k === 'ring') {
    if (!g.tutorial || open(g)) return 'The bell rings on its own.'
    g.bell = g.t + 3
    return null
  }
  if (a.k === 'target') {
    if (a.room !== null && !g.sides[other(team)].rooms.some(o => o.id === a.room)) return 'That room is already gone.'
    s.target = a.room
    return null
  }
  const no = canBuild(g, team, a.what, a.c, a.r)
  if (no) return no
  const paid = cost(g, team, a.what, a.c, a.r), { gone, fill, wall } = replaces(s, a.what, a.c, a.r)
  s.cash -= paid
  if (wall?.k === a.what) { wall.hp = KINDS[a.what].hp; g.ev.push({ e: 'build', team, room: wall.id }); return null }
  if (wall) s.walls.splice(s.walls.indexOf(wall), 1)
  // Replaced rooms just go: no insurance, no rubble. Their staff carry on wherever there's a desk.
  const foe = g.sides[other(team)]
  for (const o of gone) { s.rooms.splice(s.rooms.indexOf(o), 1); if (foe.target === o.id) foe.target = null }
  for (const i of fill) s.rooms.push({ id: g.next++, k: 'frame', c: i, r: a.r, hp: KINDS.frame.hp, cd: 0, paid: 0 })
  if (KINDS[a.what].wall) {
    const w: Wall = { id: g.next++, k: a.what, r: a.r, c: mount(s, team, a.r), hp: KINDS[a.what].hp }
    s.walls.push(w)
    g.ev.push({ e: 'build', team, room: w.id })
    return null
  }
  const rm: Room = { id: g.next++, k: a.what, c: a.c, r: a.r, hp: KINDS[a.what].hp, cd: 1, paid }
  s.rooms.push(rm)
  // A fixture on this floor moves out onto a new room built in front of it, so it stays on the outside.
  for (const w of s.walls) if (w.r === rm.r) w.c = mount(s, team, w.r)
  // Unlocks stick: losing the rooms later doesn't take the next tier away.
  for (const k of Object.keys(UNLOCK) as Kind[]) {
    const lock = locked(s, k)
    if (lock && lock.have >= lock.need) { s.unlocked.push(k); g.ev.push({ e: 'unlock', team, k }) }
  }
  g.ev.push({ e: 'build', team, room: rm.id })
  return null
}

// Staff in a lost room escape to the lobby and wait for a desk; anything it was holding up falls too. Insurance pays back part of its cost.
function destroy(g: Game, team: Team, rm: Room, fell: boolean) {
  const s = g.sides[team]
  const fled = working(s).get(rm.id) ?? 0
  const payout = Math.floor(rm.paid * INSURANCE)
  s.cash += payout
  s.rooms.splice(s.rooms.indexOf(rm), 1)
  const foe = g.sides[other(team)]
  if (foe.target === rm.id) foe.target = null
  g.ev.push({ e: 'destroy', team, room: rm.id, k: rm.k, c: rm.c, r: rm.r, fell, fled, payout })
  if (rm.k === 'lobby') {
    // The whole company goes under with it: every room comes down, fixtures with them, and nothing is left in the air.
    g.winner = other(team)
    for (const o of [...s.rooms]) { s.rooms.splice(s.rooms.indexOf(o), 1); g.ev.push({ e: 'destroy', team, room: o.id, k: o.k, c: o.c, r: o.r, fell: true, fled: 0, payout: 0 }) }
    for (const w of s.walls) g.ev.push({ e: 'unbolt', team, k: w.k, r: w.r, c: w.c, burnt: false })
    s.walls = []
    g.shots = []
    return
  }
  for (let again = true; again;) {
    again = false
    for (const o of [...s.rooms].sort((a, b) => a.r - b.r)) {
      if (!stands(s, o.c, o.r, KINDS[o.k].w)) { destroy(g, team, o, true); again = true; break }
    }
  }
  for (const w of [...s.walls]) if (!at(s, w.c, w.r)) {
    s.walls.splice(s.walls.indexOf(w), 1)
    g.ev.push({ e: 'unbolt', team, k: w.k, r: w.r, c: w.c, burnt: false })
  }
}

/** The fixture this shot flies into, if any: fire stops whatever hits it. A server farm's fire covers the floors either side too. */
function stopper(g: Game, foeTeam: Team, sh: Shot): Wall | undefined {
  const foe = g.sides[foeTeam]
  return foe.walls.find(w => {
    const q = wallRect(foeTeam, w.r, w.c), span = w.k === 'serverfarm' ? CELL : 0
    return sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y - span && sh.y < q.y + q.h + span
  })
}

// ---------- the clock ----------
export function step(g: Game, dt = TICK) {
  if (g.winner) return
  const wasOpen = open(g)
  g.t += dt
  if (!wasOpen && open(g)) g.ev.push({ e: 'open' })
  for (const team of TEAMS) {
    const s = g.sides[team], foe = g.sides[other(team)]
    s.cash += income(s) * dt
    // Recruiting brings people in on a clock. With every desk full the clock waits at zero, so the next desk fills at once.
    if (recruiters(s)) {
      s.hire = Math.max(0, s.hire - dt)
      if (s.hire === 0 && !notRecruiting(s)) {
        s.staff++
        s.hire = RECRUIT / recruiters(s)
        g.ev.push({ e: 'hire', team })
      }
    }
    if (!open(g)) continue
    const crews = working(s)
    for (const rm of s.rooms) {
      if (!ATTACKS.includes(rm.k) || !manned(crews, rm)) continue
      rm.cd -= dt
      if (rm.cd > 0) continue
      const [mx, my] = muzzle(team, rm), foeTeam = other(team), dir = team === 'blue' ? 1 : -1
      const focus = foe.rooms.find(o => o.id === s.target)
      let shot: Shot | undefined
      if (rm.k === 'printroom' || rm.k === 'copycenter') {
        // Straight across: only worth firing while the rival has a room on a floor it covers. A copy center covers three.
        const rows = rm.k === 'copycenter' ? [rm.r - 1, rm.r, rm.r + 1] : [rm.r]
        if (!foe.rooms.some(o => rows.includes(o.r))) { rm.cd = 0.5; continue }
        // The floor above is a cell higher up the screen (y grows down).
        for (const r of rows) if (r >= 0 && r !== rm.r) g.shots.push({ id: g.next++, team, kind: 'paper', x: mx, y: my - (r - rm.r) * CELL, vx: dir * PRINT.speed, vy: 0, row: r })
        shot = { id: g.next++, team, kind: 'paper', x: mx, y: my, vx: dir * PRINT.speed, vy: 0, row: rm.r }
        rm.cd = PRINT.reload
      } else if (rm.k === 'breakroom') {
        // Lob at a random room on the rival's near side, a few floors either side of this one and in reach (or the target, if it is);
        // the arc decides what it actually hits. From high up a lobby is out of range: that takes drones.
        const reach = range(rm.r)
        const inReach = (o: Room) => { const q = rect(foeTeam, o); return o.r >= rm.r - LOB.below && o.r <= rm.r + LOB.above && Math.abs(q.x + q.w / 2 - mx) <= reach }
        const front = foe.rooms.filter(o => { const m = mount(foe, foeTeam, o.r); return o.c <= m && o.c + KINDS[o.k].w > m && inReach(o) })
        const pickRoom = focus && inReach(focus) ? focus : front[Math.floor(rand(g) * front.length)]
        if (!pickRoom) { rm.cd = 0.5; continue }
        const tgt = rect(foeTeam, pickRoom)
        const tx = tgt.x + tgt.w / 2 + (rand(g) - 0.5) * 24, ty = tgt.y + tgt.h / 2 + (rand(g) - 0.5) * 16
        const T = 0.9 + Math.abs(tx - mx) / 500
        shot = { id: g.next++, team, kind: 'lob', x: mx, y: my, vx: (tx - mx) / T, vy: (ty - my - 0.5 * GRAVITY * T * T) / T, row: rm.r }
        rm.cd = LOB.reload
      } else {
        // A drone goes for the target, or any rival room at random.
        const pickRoom = focus ?? foe.rooms[Math.floor(rand(g) * foe.rooms.length)]
        shot = { id: g.next++, team, kind: 'drone', x: mx, y: my, vx: 0, vy: 0, row: rm.r, tgt: pickRoom.id }
        rm.cd = DRONE.reload
      }
      g.shots.push(shot)
      g.ev.push({ e: 'fire', team, room: rm.id, shot: shot.id })
    }
  }
  // Security rooms spray the nearest rival snack or drone in reach out of the air. Paper is for firewalls.
  for (const team of TEAMS) {
    const crews = working(g.sides[team])
    for (const rm of g.sides[team].rooms) {
    const gd = GUARD[rm.k]
    if (!gd || !manned(crews, rm) || (rm.cd -= dt) > 0) continue
    const [mx, my] = muzzle(team, rm)
    let best: Shot | undefined, bd = gd.radius
    for (const sh of g.shots) {
      if (sh.team === team || sh.kind === 'paper') continue
      const d = Math.hypot(sh.x - mx, sh.y - my)
      if (d < bd) { bd = d; best = sh }
    }
    if (!best) { rm.cd = 0; continue }
    g.shots.splice(g.shots.indexOf(best), 1)
    g.ev.push({ e: 'block', team, by: rm.id, k: rm.k, r: rm.r, shot: best.kind, x: best.x, y: best.y })
    rm.cd = gd.reload
  }
  }
  // Snacks fly in an arc, paper flies straight, drones climb over the rival's roof and dive. Each bursts on the first rival room it reaches.
  for (const sh of [...g.shots]) {
    if (sh.kind === 'drone') steer(g, sh, dt)
    else {
      sh.x += sh.vx * dt
      if (sh.kind === 'lob') sh.vy += GRAVITY * dt
      sh.y += sh.vy * dt
    }
    const foeTeam = other(sh.team), foe = g.sides[foeTeam]
    const stop = stopper(g, foeTeam, sh)
    if (stop) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      g.ev.push({ e: 'block', team: foeTeam, by: stop.id, k: stop.k, r: stop.r, shot: sh.kind, x: sh.x, y: sh.y })
      // Each shot it burns up wears it down: a Firewall takes 100 papers' worth, a Server Farm 250.
      stop.hp -= dmgOf(sh)
      if (stop.hp <= 0) { foe.walls.splice(foe.walls.indexOf(stop), 1); g.ev.push({ e: 'unbolt', team: foeTeam, k: stop.k, r: stop.r, c: stop.c, burnt: true }) }
      continue
    }
    const hit = foe.rooms.find(o => { const q = rect(foeTeam, o); return sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y && sh.y < q.y + q.h })
    if (hit) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      hit.hp -= dmgOf(sh)
      g.ev.push({ e: 'hit', team: foeTeam, room: hit.id, shot: sh.kind, x: sh.x, y: sh.y })
      if (hit.hp <= 0) destroy(g, foeTeam, hit, false)
      if (g.winner) return
    } else if (sh.y >= 0 || sh.x < -CELL * 4 || sh.x > (COLS + 4) * CELL) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      if (sh.y >= 0) g.ev.push({ e: 'miss', x: sh.x, y: 0 })
    }
  }
}

const dmgOf = (sh: Shot) => (sh.kind === 'paper' ? PRINT.dmg : sh.kind === 'drone' ? DRONE.dmg : LOB.dmg)

/** Moves a drone one tick: up to cruising height over the rival's roof, across, then straight down onto its room. */
function steer(g: Game, sh: Shot, dt: number) {
  const foeTeam = other(sh.team), foe = g.sides[foeTeam]
  let tgt = foe.rooms.find(o => o.id === sh.tgt)
  if (!tgt) { tgt = foe.rooms.find(o => o.k === 'lobby') ?? foe.rooms[0]; sh.tgt = tgt?.id } // its room is gone: go for the lobby
  if (!tgt) return
  const q = rect(foeTeam, tgt), tx = q.x + q.w / 2
  const cruise = rowY(height(foe) - 1) - DRONE.cruise
  const v = DRONE.speed
  // Velocities stay smooth (no snapping a gap in one tick), so browsers drawing between updates don't overshoot and jitter.
  if (Math.abs(sh.x - tx) > 2) {
    // Climb first; cross once above the roof, easing onto cruising height.
    const up = sh.y > cruise + 4
    sh.vx = Math.sign(tx - sh.x) * Math.min(up ? v * 0.35 : v, Math.abs(tx - sh.x) / dt)
    sh.vy = up ? -v : Math.min(v, Math.max(-v, (cruise - sh.y) * 4))
  } else { sh.x = tx; sh.vx = 0; sh.vy = v * 1.6 }
  sh.x += sh.vx * dt
  sh.y += sh.vy * dt
}
