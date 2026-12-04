// The rules of a match, as a pure simulation. The server steps it; browsers use the same functions to
// preview what a click would do. World positions are art pixels: x grows right, y grows down, the grass is y = 0.
import { CELL, TEAMS, type Team } from './protocol.ts'

export const COLS = 14 // columns of world, edge to edge
export const TOWER_W = 3 // every tower is three columns wide, for its whole height
export const TOWER_COL: Record<Team, number> = { blue: 2, red: 9 } // each tower's leftmost column
export const TICK = 1 / 20
export const GRAVITY = 420

export type Kind = 'lobby' | 'frame' | 'cubicles' | 'coffee' | 'recruiting' | 'printroom' | 'copycenter' | 'breakroom' | 'mailroom' | 'firewall' | 'serverfarm' | 'washer' | 'jammer'
// A wall fixture bolts onto the outside of the tower's facing wall, one per floor, instead of filling cells.
export interface KindInfo { name: string; w: number; cost: number; hp: number; desks: number; blurb: string; wall?: true }
export const KINDS: Record<Kind, KindInfo> = {
  lobby: { name: 'Lobby', w: 3, cost: 0, hp: 600, desks: 1, blurb: 'Your headquarters. Lose it and you lose the company.' },
  frame: { name: 'Steel Frame', w: 1, cost: 15, hp: 60, desks: 0, blurb: 'Cheap and empty. Holds up the floors above it.' },
  cubicles: { name: 'Cubicles', w: 2, cost: 60, hp: 120, desks: 2, blurb: 'Two desks. Staff at a desk earn cash, more the higher the floor.' },
  coffee: { name: 'Coffee Room', w: 1, cost: 70, hp: 80, desks: 0, blurb: 'Staff in the rooms around it work 50% harder.' },
  recruiting: { name: 'Recruiting', w: 1, cost: 80, hp: 100, desks: 0, blurb: 'Brings in a new member of staff whenever a desk is free. More rooms, faster.' },
  copycenter: { name: 'Copy Center', w: 1, cost: 160, hp: 120, desks: 0, blurb: 'Three copiers at once: paper straight across this floor and the floors above and below.' },
  printroom: { name: 'Print Room', w: 1, cost: 90, hp: 100, desks: 0, blurb: 'A jammed copier sprays paper straight across at the rival room on the same floor.' },
  breakroom: { name: 'Break Room', w: 1, cost: 100, hp: 100, desks: 0, blurb: 'A rigged vending machine lobs snacks in an arc at the facing side of the rival tower.' },
  mailroom: { name: 'Mailroom', w: 1, cost: 130, hp: 100, desks: 0, blurb: 'Sends parcel drones that fly over the rival tower and dive onto any room.' },
  firewall: { name: 'Firewall', w: 1, cost: 50, hp: 0, desks: 0, wall: true, blurb: 'A wall of fire on the outside of one floor. Burns up every sheet of paper fired at that floor.' },
  serverfarm: { name: 'Server Farm', w: 1, cost: 110, hp: 0, desks: 0, wall: true, blurb: 'A firewall that burns up paper on its floor and the floors above and below.' },
  washer: { name: 'Window Washer', w: 1, cost: 50, hp: 0, desks: 0, wall: true, blurb: 'Hangs off the facing wall and gets in the way of snacks and drones near his floor. Needs a moment to recover after each one.' },
  jammer: { name: 'Signal Jammer', w: 1, cost: 120, hp: 0, desks: 0, wall: true, blurb: 'Knocks drones and snacks out of the sky anywhere near your tower.' },
}
export const ATTACKS: Kind[] = ['printroom', 'copycenter', 'breakroom', 'mailroom']
export const BUILDABLE: Kind[] = ['frame', 'cubicles', 'recruiting', 'coffee', ...ATTACKS, 'firewall', 'serverfarm', 'washer', 'jammer']
/** Next-tier rooms: build this many of the tier below and the next one is yours for the rest of the match. */
export const UNLOCK: Partial<Record<Kind, { after: Kind; n: number }>> = {
  copycenter: { after: 'printroom', n: 3 }, mailroom: { after: 'breakroom', n: 3 }, serverfarm: { after: 'firewall', n: 3 }, jammer: { after: 'washer', n: 3 },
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
export const GROWTH: Record<Kind, number> = { lobby: 1, frame: 1, cubicles: 1.3, coffee: 1.4, recruiting: 1.5, printroom: 1.15, copycenter: 1.15, breakroom: 1.15, mailroom: 1.15, firewall: 1.1, serverfarm: 1.1, washer: 1.1, jammer: 1.1 }
export const PRINT = { reload: 0.8, dmg: 10, speed: 260 }
export const LOB = { reload: 3, dmg: 30, range: 330, perRow: 45, drop: 0.12 }
export const DRONE = { reload: 6, dmg: 55, speed: 95, cruise: 40 } // cruise: px above the rival's roof
export const WASHER = { reset: 2 }
export const JAM = { reload: 2, reach: 128 } // reach: px beyond the tower's sides (two cells) a jammer covers, at any height
export const WALL_W = 24 // how far a wall fixture sticks out from the tower, in px
/** Where shots leave a weapon room, in px inside its unflipped 64x64 art (it faces right). */
export const MUZZLE: Partial<Record<Kind, [number, number]>> = { printroom: [63, 35], copycenter: [63, 32], breakroom: [63, 15], mailroom: [60, 33] }

export interface Room { id: number; k: Kind; c: number; r: number; hp: number; cd: number; paid: number } // c: column within the tower, r: floor (0 = lobby)
/** A fixture on the outside of floor r's facing wall. cd: seconds until a washer is ready or a jammer can fire again. */
export interface Wall { id: number; k: Kind; r: number; cd: number }
// hire: seconds until recruiting brings in the next person; target: the rival room your attacks are focused on
export interface Side { cash: number; staff: number; hire: number; rooms: Room[]; walls: Wall[]; target: number | null; unlocked: Kind[] }
// lob: falls under gravity; paper: flies straight; drone: steers to its target room (tgt) and dives onto it.
export type ShotKind = 'lob' | 'paper' | 'drone'
export interface Shot { id: number; team: Team; kind: ShotKind; x: number; y: number; vx: number; vy: number; row: number; tgt?: number }
export type Ev =
  | { e: 'build'; team: Team; room: number }
  | { e: 'hire'; team: Team }
  | { e: 'fire'; team: Team; room: number; shot: number }
  | { e: 'hit'; team: Team; room: number; x: number; y: number } // team: whose room was hit
  | { e: 'miss'; x: number; y: number }
  | { e: 'block'; team: Team; wall: number; k: Kind; r: number; shot: ShotKind; x: number; y: number } // team: whose wall stopped it
  | { e: 'unbolt'; team: Team; k: Kind; r: number } // a wall fixture fell with the room behind it
  | { e: 'destroy'; team: Team; room: number; k: Kind; c: number; r: number; fell: boolean; lost: number; payout: number }
  | { e: 'open' }
  | { e: 'unlock'; team: Team; k: Kind }
export interface Game { t: number; seed: number; next: number; sides: Record<Team, Side>; shots: Shot[]; winner: Team | null; ev: Ev[] }

export const other = (t: Team): Team => (t === 'blue' ? 'red' : 'blue')

export function newGame(seed = 1): Game {
  const g: Game = { t: 0, seed, next: 1, sides: {} as Record<Team, Side>, shots: [], winner: null, ev: [] }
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
export function wallRect(team: Team, r: number) {
  return { x: team === 'blue' ? colX(team, TOWER_W) : colX(team, 0) - WALL_W, y: rowY(r), w: WALL_W, h: CELL }
}
export const at = (s: Side, c: number, r: number) => s.rooms.find(o => o.r === r && c >= o.c && c < o.c + KINDS[o.k].w)
/** How many of the cells under a room of width w at (c, r) hold something up. */
export function support(s: Side, c: number, r: number, w: number) {
  let n = 0
  for (let i = 0; i < w; i++) if (at(s, c + i, r - 1)) n++
  return n
}
/** A room stands when more than half of its width has something under it. */
export const stands = (s: Side, c: number, r: number, w: number) => r === 0 || support(s, c, r, w) * 2 > w

// ---------- economy ----------
/** Whether a room has a cell in the 3x3 block around one of this side's coffee rooms. */
export const caffeinated = (s: Side, rm: Room) => KINDS[rm.k].desks > 0 && s.rooms.some(o => o.k === 'coffee'
  && Math.abs(o.r - rm.r) <= 1 && o.c >= rm.c - 1 && o.c <= rm.c + KINDS[rm.k].w)
/** What one staffed desk in this room earns per second. */
export const roomRate = (s: Side, rm: Room) => deskRate(rm.r) * (caffeinated(s, rm) ? 1 + COFFEE : 1)
/** Staff working in each room, filling the best-paying desks first. */
export function working(s: Side): Map<number, number> {
  const out = new Map<number, number>()
  let left = s.staff
  for (const rm of [...s.rooms].sort((a, b) => roomRate(s, b) - roomRate(s, a) || b.r - a.r)) {
    const n = Math.min(left, KINDS[rm.k].desks)
    if (n > 0) { out.set(rm.id, n); left -= n }
  }
  return out
}
export const deskRate = (r: number) => DESK_RATE * (1 + FLOOR_BONUS * r)
export const desks = (s: Side) => s.rooms.reduce((n, rm) => n + KINDS[rm.k].desks, 0)
export function income(s: Side) {
  let sum = 0
  const w = working(s)
  for (const rm of s.rooms) sum += (w.get(rm.id) ?? 0) * roomRate(s, rm)
  return sum
}
export const recruiters = (s: Side) => s.rooms.filter(rm => rm.k === 'recruiting').length
export const height = (s: Side) => Math.max(...s.rooms.map(o => o.r)) + 1
/** Whether this side gets the bailout discount: its tower is well behind the rival's. */
export const bailedOut = (g: Game, team: Team) => height(g.sides[other(team)]) - height(g.sides[team]) >= BAILOUT.floors
/** What the next room of this kind costs this side: the base price, compounded for each one already standing, less any bailout. */
export function price(g: Game, team: Team, k: Kind) {
  const s = g.sides[team]
  return Math.round(KINDS[k].cost * GROWTH[k] ** [...s.rooms, ...s.walls].filter(o => o.k === k).length * (bailedOut(g, team) ? 1 - BAILOUT.off : 1))
}
/** How many staff your recruiting rooms can look after: the receptionist, plus HR_CAP per room. */
export const hrRoom = (s: Side) => 1 + HR_CAP * recruiters(s)
export const open = (g: Game) => g.t >= OPEN_AT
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
  if (s.staff >= desks(s)) return 'No free desks. Build Cubicles.'
  return null
}

/** Why `k` can't go at column c, floor r of this side's tower, or null. */
export function canBuild(g: Game, team: Team, k: Kind, c: number, r: number): string | null {
  const s = g.sides[team], info = KINDS[k]
  if (g.winner) return 'The match is over.'
  if (!BUILDABLE.includes(k)) return 'You cannot build that.'
  if (ATTACKS.includes(k) && !open(g)) return 'Attack rooms can be built once the market opens.'
  const lock = locked(s, k)
  if (lock) return `Build ${lock.need} ${KINDS[lock.after].name}s to unlock this (${lock.have}/${lock.need}).`
  if (info.wall) {
    if (!Number.isInteger(r) || r < 0 || !at(s, face(team), r)) return 'Bolt it to the facing wall of one of your floors.'
    if (s.walls.some(w => w.r === r)) return 'That floor already has a fixture.'
    if (s.cash < price(g, team, k)) return 'Not enough cash.'
    return null
  }
  if (!Number.isInteger(c) || !Number.isInteger(r) || c < 0 || c + info.w > TOWER_W || r < 1) return 'Build inside your tower.'
  for (let i = 0; i < info.w; i++) if (at(s, c + i, r)) return 'Something is already there.'
  if (!stands(s, c, r, info.w)) return info.w === 3 ? 'Needs support under at least 2 cells.' : 'Needs support under every cell.'
  if (s.cash < price(g, team, k)) return 'Not enough cash.'
  return null
}

// ---------- orders ----------
export type Action = { k: 'build'; what: Kind; c: number; r: number } | { k: 'target'; room: number | null }

export function act(g: Game, team: Team, a: Action): string | null {
  const s = g.sides[team]
  if (a.k === 'target') {
    if (a.room !== null && !g.sides[other(team)].rooms.some(o => o.id === a.room)) return 'That room is already gone.'
    s.target = a.room
    return null
  }
  const no = canBuild(g, team, a.what, a.c, a.r)
  if (no) return no
  const paid = price(g, team, a.what)
  s.cash -= paid
  if (KINDS[a.what].wall) {
    const w: Wall = { id: g.next++, k: a.what, r: a.r, cd: 0 }
    s.walls.push(w)
    g.ev.push({ e: 'build', team, room: w.id })
    return null
  }
  const rm: Room = { id: g.next++, k: a.what, c: a.c, r: a.r, hp: KINDS[a.what].hp, cd: 1, paid }
  s.rooms.push(rm)
  // Unlocks stick: losing the rooms later doesn't take the next tier away.
  for (const k of Object.keys(UNLOCK) as Kind[]) {
    const lock = locked(s, k)
    if (lock && lock.have >= lock.need) { s.unlocked.push(k); g.ev.push({ e: 'unlock', team, k }) }
  }
  g.ev.push({ e: 'build', team, room: rm.id })
  return null
}

// Losing a room loses the staff working in it, and anything it was holding up falls too. Insurance pays back part of its cost.
function destroy(g: Game, team: Team, rm: Room, fell: boolean) {
  const s = g.sides[team]
  const lost = working(s).get(rm.id) ?? 0
  const payout = Math.floor(rm.paid * INSURANCE)
  s.staff -= lost
  s.cash += payout
  s.rooms.splice(s.rooms.indexOf(rm), 1)
  const foe = g.sides[other(team)]
  if (foe.target === rm.id) foe.target = null
  g.ev.push({ e: 'destroy', team, room: rm.id, k: rm.k, c: rm.c, r: rm.r, fell, lost, payout })
  if (rm.k === 'lobby') { g.winner = other(team); return }
  for (let again = true; again;) {
    again = false
    for (const o of [...s.rooms].sort((a, b) => a.r - b.r)) {
      if (!stands(s, o.c, o.r, KINDS[o.k].w)) { destroy(g, team, o, true); again = true; break }
    }
  }
  for (const w of [...s.walls]) if (!at(s, face(team), w.r)) {
    s.walls.splice(s.walls.indexOf(w), 1)
    g.ev.push({ e: 'unbolt', team, k: w.k, r: w.r })
  }
}

/** The wall fixture that stops this shot where it is now, if any. Each kind stops one attack. */
function stopper(g: Game, foeTeam: Team, sh: Shot): Wall | undefined {
  const foe = g.sides[foeTeam]
  for (const w of foe.walls) {
    const q = wallRect(foeTeam, w.r)
    if (w.k === 'firewall' && sh.kind === 'paper') {
      if (sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y && sh.y < q.y + q.h) return w
    } else if (w.k === 'serverfarm' && sh.kind === 'paper') {
      if (sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y - CELL && sh.y < q.y + 2 * CELL) return w
    } else if (w.k === 'washer' && (sh.kind === 'lob' || sh.kind === 'drone') && w.cd <= 0) {
      // The washer's cradle covers its strip and the facing column, from the floor above to the floor below.
      const x0 = foeTeam === 'blue' ? q.x - CELL : q.x, x1 = x0 + CELL + WALL_W
      if (sh.x >= x0 && sh.x < x1 && sh.y >= q.y - CELL && sh.y < q.y + 2 * CELL) return w
    }
  }
  return undefined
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
    for (const rm of s.rooms) {
      if (!ATTACKS.includes(rm.k)) continue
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
        // Lob at a random room on the rival's facing side in reach (or the target, if it is in reach); the arc decides what it hits.
        const reach = range(rm.r), fc = face(foeTeam)
        const inReach = (o: Room) => { const q = rect(foeTeam, o); return Math.abs(q.x + q.w / 2 - mx) <= reach }
        const front = foe.rooms.filter(o => o.c <= fc && o.c + KINDS[o.k].w > fc && inReach(o))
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
  // Jammers knock down the nearest rival drone or snack near the tower, at any height; washers recover after a block.
  for (const team of TEAMS) for (const w of g.sides[team].walls) {
    w.cd = Math.max(0, w.cd - dt)
    if (w.k !== 'jammer' || w.cd > 0) continue
    const q = wallRect(team, w.r), cx = q.x + q.w / 2, cy = q.y + q.h / 2
    const x0 = colX(team, 0) - JAM.reach, x1 = colX(team, TOWER_W) + JAM.reach
    let best: Shot | undefined, bd = Infinity
    for (const sh of g.shots) {
      if (sh.team === team || sh.kind === 'paper' || sh.x < x0 || sh.x > x1) continue
      const d = Math.hypot(sh.x - cx, sh.y - cy)
      if (d < bd) { bd = d; best = sh }
    }
    if (!best) continue
    g.shots.splice(g.shots.indexOf(best), 1)
    g.ev.push({ e: 'block', team, wall: w.id, k: w.k, r: w.r, shot: best.kind, x: best.x, y: best.y })
    w.cd = JAM.reload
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
      if (stop.k === 'washer') stop.cd = WASHER.reset
      g.ev.push({ e: 'block', team: foeTeam, wall: stop.id, k: stop.k, r: stop.r, shot: sh.kind, x: sh.x, y: sh.y })
      continue
    }
    const hit = foe.rooms.find(o => { const q = rect(foeTeam, o); return sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y && sh.y < q.y + q.h })
    if (hit) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      hit.hp -= sh.kind === 'paper' ? PRINT.dmg : sh.kind === 'drone' ? DRONE.dmg : LOB.dmg * (1 + LOB.drop * Math.max(0, sh.row - hit.r))
      g.ev.push({ e: 'hit', team: foeTeam, room: hit.id, x: sh.x, y: sh.y })
      if (hit.hp <= 0) destroy(g, foeTeam, hit, false)
      if (g.winner) return
    } else if (sh.y >= 0 || sh.x < -CELL * 4 || sh.x > (COLS + 4) * CELL) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      if (sh.y >= 0) g.ev.push({ e: 'miss', x: sh.x, y: 0 })
    }
  }
}

/** Moves a drone one tick: up to cruising height over the rival's roof, across, then straight down onto its room. */
function steer(g: Game, sh: Shot, dt: number) {
  const foeTeam = other(sh.team), foe = g.sides[foeTeam]
  let tgt = foe.rooms.find(o => o.id === sh.tgt)
  if (!tgt) { tgt = foe.rooms.find(o => o.k === 'lobby') ?? foe.rooms[0]; sh.tgt = tgt?.id } // its room is gone: go for the lobby
  if (!tgt) return
  const q = rect(foeTeam, tgt), tx = q.x + q.w / 2
  const cruise = rowY(height(foe) - 1) - DRONE.cruise
  const v = DRONE.speed
  if (Math.abs(sh.x - tx) > 2) {
    // Climb first; cross once above the roof.
    const up = sh.y > cruise + 1
    sh.vx = Math.sign(tx - sh.x) * (up ? v * 0.35 : v)
    sh.vy = up ? -v : Math.min(v, Math.max(-v, (cruise - sh.y) / dt))
  } else { sh.vx = (tx - sh.x) / dt; sh.vy = v * 1.6 }
  sh.x += sh.vx * dt
  sh.y += sh.vy * dt
}
