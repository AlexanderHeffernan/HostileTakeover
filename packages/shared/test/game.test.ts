import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, at, BAILOUT, caffeinated, canBuild, COFFEE, deskRate, GROWTH, HR_CAP, income, INSURANCE, KINDS, notRecruiting, OPEN_AT, price, RECRUIT, newGame, rect, step, type Game, type Kind } from '../src/game.ts'

// A match past the opening bell with cash to burn and every tier unlocked.
const rich = () => { const g = newGame(7); g.t = OPEN_AT; for (const t of ['blue', 'red'] as const) { g.sides[t].cash = 1e6; g.sides[t].unlocked = ['copycenter', 'mailroom', 'serverfarm', 'jammer'] } return g }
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
  const first = price(g, 'blue', 'cubicles')
  build(g, 'frame', 0, 1); build(g, 'frame', 1, 1)
  build(g, 'cubicles', 0, 2)
  assert.equal(s.cash, 1e6 - 2 * KINDS.frame.cost - first)
  assert.equal(price(g, 'blue', 'cubicles'), Math.round(KINDS.cubicles.cost * GROWTH.cubicles))
  assert.equal(price(g, 'blue', 'frame'), KINDS.frame.cost)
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
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 5 })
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
  g.shots.push({ id: 999, kind: 'lob', team: 'blue', x: r.x + 5, y: r.y + 30, vx: 0, vy: 0, row: 0 })
  step(g)
  assert.equal(g.winner, 'blue')
  assert.match(canBuild(g, 'red', 'frame', 0, 1)!, /over/)
})

test('each attack is stopped by its own wall fixture, and only that one', () => {
  // Blue fires one kind at a time at a red tower whose floor 1 wears one fixture; count what gets through.
  const through = (attack: Kind, fixture: Kind | null) => {
    const g = rich()
    build(g, 'frame', 0, 1); build(g, 'frame', 1, 1); build(g, attack, 2, 1)
    for (const r of [1, 2]) for (const c of [0, 1, 2]) build(g, 'frame', c, r, 'red')
    if (fixture) for (const r of [0, 1, 2]) assert.equal(act(g, 'red', { k: 'build', what: fixture, c: 0, r }), null)
    g.t = OPEN_AT
    run(g, 30)
    return { hits: g.ev.filter(e => e.e === 'hit' && e.team === 'red').length, blocks: g.ev.filter(e => e.e === 'block').length }
  }
  for (const [attack, counter] of [['printroom', 'firewall'], ['copycenter', 'serverfarm'], ['breakroom', 'washer'], ['mailroom', 'jammer'], ['breakroom', 'jammer']] as [Kind, Kind][]) {
    const paper = attack === 'printroom' || attack === 'copycenter'
    const open = through(attack, null), wrong = through(attack, paper ? 'washer' : 'firewall'), right = through(attack, counter)
    assert.ok(open.hits > 0, `${attack} lands with no defence`)
    assert.equal(wrong.blocks, 0, `${attack} ignores the wrong fixture`)
    assert.ok(right.blocks > 0 && right.hits < open.hits / 2, `${counter} stops most ${attack} fire (${right.hits} vs ${open.hits})`)
  }
})

test('wall fixtures bolt to the facing side of a floor you own, one per floor, and fall with it', () => {
  const g = rich(), s = g.sides.blue
  assert.match(canBuild(g, 'blue', 'firewall', 2, 1)!, /facing wall/)
  build(g, 'frame', 2, 1)
  assert.equal(act(g, 'blue', { k: 'build', what: 'firewall', c: 2, r: 1 }), null)
  assert.match(canBuild(g, 'blue', 'washer', 2, 1)!, /already/)
  const rm = at(s, 2, 1)!
  rm.hp = 1
  const r = rect('blue', rm)
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 1 })
  step(g)
  assert.equal(s.walls.length, 0)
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

test('attack rooms can only be built once the opening bell rings, which rings once', () => {
  const g = newGame(7); g.sides.blue.cash = 1e6
  build(g, 'frame', 2, 1)
  assert.match(canBuild(g, 'blue', 'breakroom', 1, 1)!, /market opens/)
  assert.equal(canBuild(g, 'blue', 'firewall', 2, 1), null, 'defences are fine before the bell')
  run(g, OPEN_AT + 1)
  assert.equal(g.ev.filter(e => e.e === 'open').length, 1)
  assert.equal(canBuild(g, 'blue', 'breakroom', 1, 1), null)
})

test('the mailroom unlocks after three break rooms, and stays unlocked when they fall', () => {
  const g = newGame(7), s = g.sides.blue; s.cash = 1e6; g.t = OPEN_AT
  for (const c of [0, 1]) build(g, 'breakroom', c, 1)
  assert.match(canBuild(g, 'blue', 'mailroom', 2, 1)!, /2\/3/)
  build(g, 'breakroom', 2, 1)
  assert.ok(g.ev.some(e => e.e === 'unlock' && e.k === 'mailroom'))
  s.rooms = s.rooms.filter(o => o.k !== 'breakroom')
  assert.equal(canBuild(g, 'blue', 'mailroom', 0, 1), null)
  assert.equal(canBuild(g, 'blue', 'breakroom', 0, 1), null, 'the lower tier stays buildable')
})

test('each recruiting room looks after a fixed number of staff, so growing needs more of them', () => {
  const g = rich(), s = g.sides.blue
  for (let r = 1; r <= 8; r++) build(g, 'cubicles', 0, r) // 16 desks
  build(g, 'recruiting', 2, 1)
  run(g, 200)
  assert.equal(s.staff, 1 + HR_CAP)
  assert.match(notRecruiting(s)!, /HR is full/)
  build(g, 'frame', 2, 2); build(g, 'recruiting', 2, 3)
  run(g, 200)
  assert.equal(s.staff, 1 + 2 * HR_CAP)
})

test('a destroyed room pays out insurance on what it cost', () => {
  const g = rich(), s = g.sides.blue
  build(g, 'frame', 0, 1)
  const rm = at(s, 0, 1)!, cash = s.cash
  rm.hp = 1
  const r = rect('blue', rm)
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 1 })
  step(g)
  assert.equal(at(s, 0, 1), undefined)
  assert.ok(Math.abs(s.cash - income(s) / 20 - (cash + Math.floor(KINDS.frame.cost * INSURANCE))) < 1e-9)
})

test('rooms are cheaper while your tower is well behind', () => {
  const g = rich()
  const full = price(g, 'red', 'cubicles')
  for (let r = 1; r < BAILOUT.floors; r++) build(g, 'frame', 0, r)
  assert.equal(price(g, 'red', 'cubicles'), full)
  build(g, 'frame', 0, BAILOUT.floors)
  assert.equal(price(g, 'red', 'cubicles'), Math.round(full * (1 - BAILOUT.off)))
  assert.equal(price(g, 'blue', 'cubicles'), full, 'the leader pays full price')
})

test('a targeted rival room takes the fire of every mailroom that can reach it', () => {
  const g = rich()
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1)
  build(g, 'mailroom', 2, 2); build(g, 'mailroom', 1, 2)
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1, 'red')
  const front = at(g.sides.red, 0, 1)! // the frame facing blue, open to the sky
  front.hp = 1e9
  assert.equal(act(g, 'blue', { k: 'target', room: front.id }), null)
  g.t = OPEN_AT
  run(g, 20)
  const hits = g.ev.filter(e => e.e === 'hit')
  assert.ok(hits.length >= 6)
  assert.ok(hits.filter(e => e.e === 'hit' && e.room === front.id).length >= hits.length * 0.7, 'most hits land on the target')
})

test('a copy center fires at three floors, and a server farm covers all three where a firewall covers one', () => {
  const hits = (fixture: Kind | null) => {
    const g = rich()
    build(g, 'frame', 0, 1); build(g, 'frame', 1, 1); build(g, 'frame', 2, 1); build(g, 'frame', 0, 2); build(g, 'frame', 1, 2); build(g, 'copycenter', 2, 2)
    for (const r of [1, 2, 3]) for (const c of [0, 1, 2]) build(g, 'frame', c, r, 'red')
    if (fixture) build(g, fixture, 0, 2, 'red')
    for (const o of g.sides.red.rooms) o.hp = 1e9
    run(g, 10)
    return new Set(g.ev.flatMap(e => (e.e === 'hit' && e.team === 'red' ? [g.sides.red.rooms.find(o => o.id === e.room)!.r] : [])))
  }
  assert.deepEqual([...hits(null)].sort(), [1, 2, 3])
  assert.deepEqual([...hits('firewall')].sort(), [1, 3], 'a firewall only saves its own floor')
  assert.deepEqual([...hits('serverfarm')], [], 'a server farm saves all three')
})
