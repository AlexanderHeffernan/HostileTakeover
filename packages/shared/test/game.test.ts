import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, at, caffeinated, canBuild, COFFEE, deskRate, GROWTH, income, KINDS, notRecruiting, price, RECRUIT, newGame, rect, step, type Game, type Kind } from '../src/game.ts'

const rich = () => { const g = newGame(7); g.sides.blue.cash = g.sides.red.cash = 1e6; return g }
const build = (g: Game, what: Kind, c: number, r: number, team: 'blue' | 'red' = 'blue') => assert.equal(act(g, team, { k: 'build', what, c, r }), null)
const run = (g: Game, s: number) => { for (let i = 0; i < s * 20; i++) step(g) }

test('a room needs more than half its width supported: 3 wide stands on 2, 2 wide needs both', () => {
  const g = rich()
  build(g, 'frame', 0, 1)
  build(g, 'frame', 1, 1)
  assert.equal(canBuild(g, 'blue', 'cubicles', 1, 2), 'Needs support under every cell.') // cells 1,2: only 1 held
  assert.equal(canBuild(g, 'blue', 'cubicles', 0, 2), null)
  assert.equal(canBuild(g, 'blue', 'lobby', 0, 2), 'You cannot build that.')
  const g2 = rich()
  build(g2, 'frame', 0, 1); build(g2, 'frame', 2, 1)
  assert.match(canBuild(g2, 'blue', 'frame', 1, 2)!, /support/) // nothing under the middle
  build(g2, 'frame', 1, 1)
  build(g2, 'cubicles', 0, 2)
  build(g2, 'frame', 2, 2)
  assert.equal(at(g2.sides.blue, 2, 2)!.k, 'frame')
})

test('nothing goes outside the three columns of your own tower', () => {
  const g = rich()
  assert.match(canBuild(g, 'blue', 'cubicles', 2, 1)!, /inside your tower/)
  assert.match(canBuild(g, 'blue', 'frame', 3, 1)!, /inside your tower/)
})

test('staff earn only at desks, higher floors pay more, and recruiting brings staff in free whenever a desk is free', () => {
  const g = rich()
  const s = g.sides.blue
  assert.equal(income(s), 2) // the receptionist on the ground floor
  run(g, 30)
  assert.equal(s.staff, 1)
  assert.match(notRecruiting(s)!, /Recruiting/)
  build(g, 'recruiting', 0, 1)
  run(g, 15)
  assert.equal(s.staff, 1) // every desk is taken
  assert.match(notRecruiting(s)!, /desk/)
  build(g, 'frame', 1, 1); build(g, 'frame', 2, 1)
  build(g, 'cubicles', 1, 2)
  // The clock waited at zero with the desks full, so the first new desk fills at once; the next takes RECRUIT seconds.
  run(g, 0.1)
  assert.equal(s.staff, 2)
  run(g, RECRUIT - 0.5)
  assert.equal(s.staff, 2)
  run(g, 1)
  assert.equal(s.staff, 3)
  // Staff fill the best desks first: two in the floor-2 cubicles, then the lobby.
  assert.equal(income(s), 2 * deskRate(2) + deskRate(0))
})

test('every room of a kind costs more than the last, so staff are free but space is not', () => {
  const g = newGame(1), s = g.sides.blue
  s.cash = 1e6
  const first = price(s, 'cubicles')
  build(g, 'frame', 0, 1); build(g, 'frame', 1, 1)
  build(g, 'cubicles', 0, 2)
  assert.equal(s.cash, 1e6 - 2 * KINDS.frame.cost - first)
  assert.equal(price(s, 'cubicles'), Math.round(KINDS.cubicles.cost * GROWTH.cubicles))
  assert.equal(price(s, 'frame'), KINDS.frame.cost)
})

test('a destroyed room brings down what it held up, and its staff with it', () => {
  const g = rich()
  const s = g.sides.blue
  build(g, 'frame', 0, 1); build(g, 'frame', 1, 1); build(g, 'recruiting', 2, 1)
  build(g, 'cubicles', 0, 2)
  build(g, 'frame', 0, 3)
  s.staff = 3
  const base = at(s, 0, 1)!
  base.hp = 1
  // Drop a parcel straight onto it from red.
  const r = rect('blue', base)
  g.shots.push({ id: 999, team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 5 })
  step(g)
  assert.equal(at(s, 0, 1), undefined)
  assert.equal(at(s, 0, 2), undefined, 'cubicles had only 1 of 2 cells held up, so they fell')
  assert.equal(at(s, 0, 3), undefined, 'and the frame on them fell too')
  assert.equal(at(s, 2, 1)!.k, 'recruiting')
  assert.equal(s.staff, 1, 'the two at the cubicle desks went down with it')
})

test('losing the lobby loses the match', () => {
  const g = rich()
  const lobby = g.sides.red.rooms[0]
  lobby.hp = 1
  const r = rect('red', lobby)
  g.shots.push({ id: 999, team: 'blue', x: r.x + 5, y: r.y + 30, vx: 0, vy: 0, row: 0 })
  step(g)
  assert.equal(g.winner, 'blue')
  assert.match(canBuild(g, 'red', 'frame', 0, 1)!, /over/)
})

test('a mailroom fires at the rival tower, and security nearby shoots the parcel down', () => {
  const g = rich()
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1)
  build(g, 'mailroom', 2, 2)
  run(g, 8)
  const hits = g.ev.filter(e => e.e === 'hit').length
  assert.ok(hits > 0, 'parcels reach red from floor 2')
  g.ev = []
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1, 'red')
  build(g, 'security', 0, 2, 'red')
  run(g, 8)
  assert.ok(g.ev.some(e => e.e === 'block' && e.team === 'red'), 'red security blocks some')
  assert.ok(KINDS.lobby.hp > 0)
})

test('towers have no height limit', () => {
  const g = rich()
  for (let r = 1; r <= 40; r++) build(g, 'frame', 1, r)
  assert.equal(canBuild(g, 'blue', 'frame', 1, 41), null)
})

test('a coffee room speeds up desk rooms in the 3x3 block around it, once, and staff move to those desks', () => {
  const g = rich(), s = g.sides.blue
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1)
  build(g, 'cubicles', 1, 2) // cells 1-2 on floor 2
  build(g, 'recruiting', 0, 2)
  run(g, 0.1) // a desk is free, so recruiting brings someone in at once
  // Two staff: the floor-2 cubicle desks outrank the lobby desk.
  assert.equal(income(s), 2 * deskRate(2))
  build(g, 'frame', 0, 3)
  build(g, 'coffee', 0, 4) // two floors above: out of reach
  assert.equal(caffeinated(s, s.rooms.find(o => o.k === 'cubicles')!), false)
  assert.equal(income(s), 2 * deskRate(2))
  const g2 = rich(), s2 = g2.sides.blue
  for (const c of [0, 1, 2]) build(g2, 'frame', c, 1)
  build(g2, 'cubicles', 0, 2) // cells 0-1 on floor 2
  build(g2, 'coffee', 2, 2) // beside the right end: touching
  build(g2, 'coffee', 2, 3) // a second one, diagonally above, does not stack
  assert.equal(income(s2), deskRate(2) * (1 + COFFEE)) // boosted once, not twice; the one staff member moves up from the lobby to a boosted desk
  assert.equal(caffeinated(s2, s2.rooms[0]), false) // the lobby is out of reach
})
