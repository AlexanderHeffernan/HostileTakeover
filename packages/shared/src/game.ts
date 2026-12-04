// The rules of a match, as a pure simulation. The server steps it; browsers use the same functions to
// preview what a click would do. World positions are art pixels: x grows right, y grows down, the grass is y = 0.
import { CELL, TEAMS, type Team } from './protocol.ts'

export const COLS = 14 // columns of world, edge to edge
export const TOWER_W = 3 // every tower is three columns wide, for its whole height
export const TOWER_COL: Record<Team, number> = { blue: 2, red: 9 } // each tower's leftmost column
export const TICK = 1 / 20
export const GRAVITY = 420

export type Kind = 'lobby' | 'frame' | 'cubicles' | 'coffee' | 'recruiting' | 'mailroom' | 'security'
export interface KindInfo { name: string; w: number; cost: number; hp: number; desks: number; blurb: string }
export const KINDS: Record<Kind, KindInfo> = {
  lobby: { name: 'Lobby', w: 3, cost: 0, hp: 600, desks: 1, blurb: 'Your headquarters. Lose it and you lose the company.' },
  frame: { name: 'Steel Frame', w: 1, cost: 15, hp: 60, desks: 0, blurb: 'Cheap and empty. Holds up the floors above it.' },
  cubicles: { name: 'Cubicles', w: 2, cost: 60, hp: 120, desks: 2, blurb: 'Two desks. Staff at a desk earn cash, more the higher the floor.' },
  coffee: { name: 'Coffee Room', w: 1, cost: 70, hp: 80, desks: 0, blurb: 'Staff in the rooms around it work 50% harder.' },
  recruiting: { name: 'Recruiting', w: 1, cost: 80, hp: 100, desks: 0, blurb: 'Brings in a new member of staff whenever a desk is free. More rooms, faster.' },
  mailroom: { name: 'Mailroom', w: 1, cost: 100, hp: 100, desks: 0, blurb: 'Fires parcels at the rival tower. Higher floors reach further and hit harder.' },
  security: { name: 'Security', w: 1, cost: 90, hp: 100, desks: 0, blurb: 'Shoots down incoming parcels that come close.' },
}
export const BUILDABLE: Kind[] = ['frame', 'cubicles', 'coffee', 'recruiting', 'mailroom', 'security']

export const START_CASH = 250
export const DESK_RATE = 2 // cash per second for a staffed desk on the ground floor
export const FLOOR_BONUS = 0.1 // each floor up pays this much more, as a share of the ground rate
export const COFFEE = 0.5 // extra pay for desks in a room touching a coffee room's 3x3 block; several coffee rooms don't stack
export const RECRUIT = 10 // seconds per new hire for one recruiting room; n rooms bring someone in every RECRUIT / n
export const HR_CAP = 6 // staff each recruiting room looks after; past that, recruiting stops until you build another
export const OPEN_AT = 90 // seconds of calm before the opening bell: until then mailrooms and security hold fire
export const INSURANCE = 0.5 // share of what a room cost that comes back when it is destroyed
export const BAILOUT = { floors: 3, off: 0.2 } // rooms cost this much less while your tower is this many floors shorter
/** Each room of a kind costs this many times the last one you built. Staff are free, so compounding prices are the brake. */
export const GROWTH: Record<Kind, number> = { lobby: 1, frame: 1, cubicles: 1.3, coffee: 1.4, recruiting: 1.5, mailroom: 1.15, security: 1.15 }
export const MAIL = { reload: 3, dmg: 30, range: 330, perRow: 45, drop: 0.12 }
export const SECURITY = { reload: 1.4, radius: 170 }
/** Where shots leave a weapon room, in px inside its unflipped 64x64 art (it faces right). */
export const MUZZLE: Partial<Record<Kind, [number, number]>> = { mailroom: [61, 28], security: [63, 22] }

export interface Room { id: number; k: Kind; c: number; r: number; hp: number; cd: number; paid: number } // c: column within the tower, r: floor (0 = lobby)
// hire: seconds until recruiting brings in the next person; target: the rival room your mailrooms are focused on
export interface Side { cash: number; staff: number; hire: number; rooms: Room[]; target: number | null }
export interface Shot { id: number; team: Team; x: number; y: number; vx: number; vy: number; row: number }
export type Ev =
  | { e: 'build'; team: Team; room: number }
  | { e: 'hire'; team: Team }
  | { e: 'fire'; team: Team; room: number; shot: number }
  | { e: 'hit'; team: Team; room: number; x: number; y: number } // team: whose room was hit
  | { e: 'miss'; x: number; y: number }
  | { e: 'block'; team: Team; room: number; x: number; y: number } // team: whose security fired
  | { e: 'destroy'; team: Team; room: number; k: Kind; c: number; r: number; fell: boolean; lost: number; payout: number }
  | { e: 'open' }
export interface Game { t: number; seed: number; next: number; sides: Record<Team, Side>; shots: Shot[]; winner: Team | null; ev: Ev[] }

export const other = (t: Team): Team => (t === 'blue' ? 'red' : 'blue')

export function newGame(seed = 1): Game {
  const g: Game = { t: 0, seed, next: 1, sides: {} as Record<Team, Side>, shots: [], winner: null, ev: [] }
  for (const t of TEAMS) g.sides[t] = { cash: START_CASH, staff: 1, hire: 0, target: null, rooms: [{ id: g.next++, k: 'lobby', c: 0, r: 0, hp: KINDS.lobby.hp, cd: 0, paid: 0 }] }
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
  return Math.round(KINDS[k].cost * GROWTH[k] ** s.rooms.filter(o => o.k === k).length * (bailedOut(g, team) ? 1 - BAILOUT.off : 1))
}
/** How many staff your recruiting rooms can look after: the receptionist, plus HR_CAP per room. */
export const hrRoom = (s: Side) => 1 + HR_CAP * recruiters(s)
export const open = (g: Game) => g.t >= OPEN_AT
export const range = (r: number) => MAIL.range + MAIL.perRow * r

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
  const rm: Room = { id: g.next++, k: a.what, c: a.c, r: a.r, hp: KINDS[a.what].hp, cd: 1, paid }
  s.rooms.push(rm)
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
    for (const rm of s.rooms) {
      if ((rm.k !== 'mailroom' && rm.k !== 'security') || !open(g)) continue
      rm.cd -= dt
      if (rm.cd > 0) continue
      const [mx, my] = muzzle(team, rm)
      if (rm.k === 'mailroom') {
        // Aim at a random rival room in reach; the arc decides what it actually hits.
        const reach = range(rm.r)
        const inReach = foe.rooms.filter(o => { const q = rect(other(team), o); return Math.abs(q.x + q.w / 2 - mx) <= reach })
        if (!inReach.length) { rm.cd = 0.5; continue }
        // A room you have targeted gets every mailroom that can reach it; otherwise pick at random.
        const focus = inReach.find(o => o.id === s.target)
        const tgt = rect(other(team), focus ?? inReach[Math.floor(rand(g) * inReach.length)])
        const tx = tgt.x + tgt.w / 2 + (rand(g) - 0.5) * 24, ty = tgt.y + tgt.h / 2 + (rand(g) - 0.5) * 16
        const T = 0.9 + Math.abs(tx - mx) / 500
        const shot: Shot = { id: g.next++, team, x: mx, y: my, vx: (tx - mx) / T, vy: (ty - my - 0.5 * GRAVITY * T * T) / T, row: rm.r }
        g.shots.push(shot)
        g.ev.push({ e: 'fire', team, room: rm.id, shot: shot.id })
        rm.cd = MAIL.reload
      } else {
        let best: Shot | undefined, bd = SECURITY.radius
        for (const sh of g.shots) {
          if (sh.team === team) continue
          const d = Math.hypot(sh.x - mx, sh.y - my)
          if (d < bd) { bd = d; best = sh }
        }
        if (!best) continue
        g.shots.splice(g.shots.indexOf(best), 1)
        g.ev.push({ e: 'block', team, room: rm.id, x: best.x, y: best.y })
        rm.cd = SECURITY.reload
      }
    }
  }
  // Parcels fly in an arc and burst on the first rival room they reach.
  for (const sh of [...g.shots]) {
    sh.x += sh.vx * dt
    sh.vy += GRAVITY * dt
    sh.y += sh.vy * dt
    const foeTeam = other(sh.team), foe = g.sides[foeTeam]
    const hit = foe.rooms.find(o => { const q = rect(foeTeam, o); return sh.x >= q.x && sh.x < q.x + q.w && sh.y >= q.y && sh.y < q.y + q.h })
    if (hit) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      hit.hp -= MAIL.dmg * (1 + MAIL.drop * Math.max(0, sh.row - hit.r))
      g.ev.push({ e: 'hit', team: foeTeam, room: hit.id, x: sh.x, y: sh.y })
      if (hit.hp <= 0) destroy(g, foeTeam, hit, false)
      if (g.winner) return
    } else if (sh.y >= 0 || sh.x < -CELL * 4 || sh.x > (COLS + 4) * CELL) {
      g.shots.splice(g.shots.indexOf(sh), 1)
      if (sh.y >= 0) g.ev.push({ e: 'miss', x: sh.x, y: 0 })
    }
  }
}
