// The computer opponent. Each think looks at the match like a player would and gives at most one order.
// It uses its own random numbers, never the match's, so its orders are logged and replayed like a person's.
import type { Level, Team } from './protocol.ts'
import { ATTACKS, canBuild, replaces, height, income, other, hrRoom, jobs, KINDS, locked, mount, open, price, TOWER_W, type Action, type Game, type Kind } from './game.ts'


/** How each level plays: seconds between orders, how much of its staff it puts on attack and defence, how high it builds, and whether it aims. */
// catchUp: when it earns well below the rival, it rebuilds desks and recruiting before anything else.
const STYLE: Record<Level, { every: number; fight: number; defend: number; maxFloors: number; aims: boolean; catchUp?: boolean }> = {
  tutorial: { every: 9, fight: 0.25, defend: 0, maxFloors: 4, aims: false },
  easy: { every: 5, fight: 0.3, defend: 0.3, maxFloors: 14, aims: false },
  normal: { every: 2.5, fight: 0.4, defend: 0.6, maxFloors: 40, aims: false },
  hard: { every: 1.2, fight: 0.45, defend: 1, maxFloors: 99, aims: true },
  expert: { every: 0.6, fight: 0.5, defend: 1.3, maxFloors: 99, aims: true, catchUp: true },
}

export interface Bot { team: Team; level: Level; wait: number; seed: number }
export const newBot = (team: Team, level: Level, seed = 1): Bot => ({ team, level, wait: STYLE[level].every, seed })

const rnd = (b: Bot) => { b.seed = (b.seed * 16807) % 2147483647 || 1; return b.seed / 2147483647 }
const count = (g: Game, team: Team, ks: Kind[]) => [...g.sides[team].rooms, ...g.sides[team].walls].filter(o => ks.includes(o.k)).length

/** Called every tick with the tick length; returns an order when it is time to act and it has one. */
export function think(g: Game, b: Bot, dt: number): Action | null {
  if ((b.wait -= dt) > 0 || g.winner) return null
  const st = STYLE[b.level]
  b.wait = st.every * (0.7 + rnd(b) * 0.6)
  const me = b.team, foe = other(me), s = g.sides[me], f = g.sides[foe]
  const free = jobs(s) - s.staff

  // Aim at the lobby once something can reach it, or at whatever is hurting most.
  if (st.aims && open(g) && rnd(b) < 0.2) {
    const lobby = f.rooms.find(o => o.k === 'lobby')
    const gun = f.rooms.find(o => ATTACKS.includes(o.k))
    // Expert clears the interceptors out of the way first, lowest first, so its drones can get through to the lobby.
    const guard = st.catchUp ? f.rooms.filter(o => o.k === 'security' || o.k === 'controlroom').sort((x, y) => x.r - y.r)[0] : undefined
    const want = (count(g, me, ['mailroom']) ? guard ?? lobby : gun)?.id ?? null
    if (want !== s.target) return { k: 'target', room: want }
  }

  const wants: Kind[] = []
  // Falling behind: get the money going again first.
  if (st.catchUp && open(g) && income(s) < income(f) * 0.75) wants.push(s.staff + 1 >= hrRoom(s) ? 'recruiting' : 'cubicles')
  // Keep staff coming and give them somewhere to work.
  // The tutorial computer stops rebuilding recruiting once the fighting starts, so a beginner's shots aren't wasted on it.
  if (s.staff + 1 >= hrRoom(s) && !(b.level === 'tutorial' && open(g))) wants.push('recruiting')
  if (free <= 1) wants.push('cubicles')
  if (open(g) && st.defend) {
    // Answer what the rival is firing.
    const lobs = count(g, foe, ['breakroom', 'mailroom']), paper = count(g, foe, ['printroom', 'copycenter'])
    if (lobs && count(g, me, ['security', 'controlroom']) * 2 < lobs * st.defend * 2) wants.push(tier(s, 'controlroom', 'security'))
    if (paper && s.walls.length < Math.min(height(s) - 1, paper * 2 * st.defend)) wants.push(tier(s, 'serverfarm', 'firewall'))
  }
  if (open(g)) {
    const guns = count(g, me, ATTACKS)
    if (guns < Math.max(1, s.staff * st.fight)) {
      const pick = rnd(b)
      wants.push(pick < 0.4 ? tier(s, 'copycenter', 'printroom') : pick < 0.8 ? 'breakroom' : tier(s, 'mailroom', 'breakroom'))
    }
  }
  if (rnd(b) < 0.15 && height(s) > 2) wants.push('coffee')
  wants.push('cubicles')

  for (const k of wants) {
    if (s.cash < price(g, me, k)) {
      // Save up for the first thing it wants when it is nearly there, rather than spending on something cheaper.
      if (k === wants[0] && s.cash * 1.5 >= price(g, me, k)) return null
      continue
    }
    const at = spot(g, me, k, st.maxFloors)
    if (at) return { k: 'build', what: k, c: at[0], r: at[1] }
    // No room for it: put up a frame to build on next time.
    if (!KINDS[k].wall && s.cash >= price(g, me, 'frame')) { const fr = spot(g, me, 'frame', st.maxFloors); if (fr) return { k: 'build', what: 'frame', c: fr[0], r: fr[1] } }
  }
  return null
}

const tier = (s: Game['sides'][Team], up: Kind, base: Kind) => (locked(s, up) ? base : up)

/** The lowest place a room fits. Attack rooms prefer the side facing the rival; walls go on the lowest floor without one. */
function spot(g: Game, team: Team, k: Kind, maxFloors: number): [number, number] | null {
  const s = g.sides[team]
  if (KINDS[k].wall) {
    for (let r = 0; r < height(s); r++) if (mount(s, team, r) >= 0 && !s.walls.some(o => o.r === r) && !canBuild(g, team, k, 0, r)) return [0, r]
    return null
  }
  const w = KINDS[k].w, facing = team === 'blue' ? TOWER_W - w : 0
  const cols = [...Array(TOWER_W - w + 1).keys()].sort((a, b) => (ATTACKS.includes(k) ? Math.abs(a - facing) - Math.abs(b - facing) : Math.abs(b - facing) - Math.abs(a - facing)))
  // Only empty spots: the computer never knocks down its own rooms.
  for (let r = 1; r <= Math.min(height(s), maxFloors); r++) for (const c of cols) if (!replaces(s, k, c, r).gone.length && !canBuild(g, team, k, c, r)) return [c, r]
  return null
}
