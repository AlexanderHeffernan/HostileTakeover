import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, at, cost, BAILOUT, LOB, mount, wallRect, colX, caffeinated, canBuild, COFFEE, deskRate, GROWTH, HR_CAP, income, INSURANCE, KINDS, notRecruiting, OPEN_AT, price, RECRUIT, newGame, rect, step, type Game, type Kind } from '../src/game.ts'

// A match past the opening bell with cash to burn and every tier unlocked.
const rich = () => { const g = newGame(7); g.t = OPEN_AT; for (const t of ['blue', 'red'] as const) { g.sides[t].cash = 1e6; g.sides[t].unlocked = ['copycenter', 'mailroom', 'serverfarm', 'controlroom'] } return g }
const build = (g: Game, what: Kind, c: number, r: number, team: 'blue' | 'red' = 'blue') => assert.equal(act(g, team, { k: 'build', what, c, r }), null)
/** Enough staff on both sides to run every attack and defence room. */
const crew = (g: Game) => { g.sides.blue.staff = g.sides.red.staff = 20 }
const run = (g: Game, s: number) => { for (let i = 0; i < s * 20; i++) step(g) }

test('a room needs more than half its width supported: 2 wide needs both cells, 1 wide its one', () => {
  const g = rich()
  build(g, 'frame', 0, 1)
  build(g, 'frame', 1, 1)
  assert.equal(canBuild(g, 'blue', 'cubicles', 1, 2), 'Needs support under it.') // cells 1,2: only 1 held
  assert.equal(canBuild(g, 'blue', 'frame', 2, 2), 'Needs support under it.')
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
  // Staff fill from the bottom up: the lobby desk, then the floor-2 cubicles.
  assert.equal(income(s), deskRate(0) + 2 * deskRate(2))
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

test('a destroyed room brings down what it held up, and its staff escape to work again once there are desks', () => {
  const g = rich()
  const s = g.sides.blue
  build(g, 'frame', 0, 1); build(g, 'recruiting', 2, 1)
  build(g, 'frame', 1, 1)
  build(g, 'cubicles', 0, 2) // held up by two frames: losing either brings it down
  build(g, 'frame', 0, 3)
  s.staff = 3
  const base = at(s, 0, 1)!
  base.hp = 1
  // Drop a snack straight onto it from red.
  const r = rect('blue', base)
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 5 })
  step(g)
  assert.equal(at(s, 0, 1), undefined)
  assert.equal(at(s, 0, 2), undefined, 'cubicles lost their only support, so they fell')
  assert.equal(at(s, 0, 3), undefined, 'and the frame on them fell too')
  assert.equal(at(s, 2, 1)!.k, 'recruiting')
  assert.equal(s.staff, 3, 'the two at the cubicle desks escaped')
  assert.equal(income(s), deskRate(0), 'but only the lobby desk is left to work at')
  build(g, 'frame', 0, 1); build(g, 'cubicles', 0, 2)
  assert.equal(income(s), deskRate(0) + 2 * deskRate(2), 'rebuilt desks fill straight away')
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

test('each attack is stopped by its counter', () => {
  // Blue fires one kind at a time at a two-floor red tower with one kind of defence; count what gets through.
  const through = (attack: Kind, defence: Kind | null) => {
    const g = rich()
    const w = KINDS[attack].w
    for (let c = 0; c < 3 - w; c++) build(g, 'frame', c, 1)
    build(g, attack, 3 - w, 1)
    for (const r of [1, 2]) for (const c of [0, 1, 2]) build(g, 'frame', c, r, 'red')
    if (defence && KINDS[defence].wall) for (const r of [0, 1, 2]) build(g, defence, 0, r, 'red')
    else if (defence) build(g, defence, 0, 3, 'red')
    for (const o of g.sides.red.rooms) o.hp = 1e9
    crew(g)
    run(g, 30)
    return { hits: g.ev.filter(e => e.e === 'hit' && e.team === 'red').length, blocks: g.ev.filter(e => e.e === 'block').length }
  }
  for (const [attack, counter] of [['printroom', 'firewall'], ['copycenter', 'serverfarm'], ['breakroom', 'security'], ['mailroom', 'security'], ['breakroom', 'controlroom'], ['mailroom', 'controlroom']] as [Kind, Kind][]) {
    const open = through(attack, null), right = through(attack, counter)
    assert.ok(open.hits > 0, `${attack} lands with no defence`)
    assert.ok(right.blocks > 0 && right.hits < open.hits / 2, `${counter} stops most ${attack} fire (${right.hits} vs ${open.hits})`)
  }
  assert.equal(through('printroom', 'security').blocks, 0, 'security leaves paper to the firewalls')
})

test('a firewall burns up a snack that flies into it, not only paper', () => {
  const g = rich()
  build(g, 'frame', 2, 1); build(g, 'firewall', 2, 1)
  const q = wallRect('blue', 1)
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: q.x + q.w / 2, y: q.y + 20, vx: 0, vy: 0, row: 1 })
  step(g)
  assert.ok(g.ev.some(e => e.e === 'block' && e.k === 'firewall' && e.shot === 'lob'))
})

test('a break room only aims a few floors either side of its own, so from high up it cannot reach a lobby', () => {
  const g = rich()
  for (let r = 1; r < 8; r++) build(g, 'frame', 2, r)
  build(g, 'breakroom', 2, 8)
  crew(g)
  run(g, 10)
  assert.equal(g.ev.filter(e => e.e === 'fire').length, 0, 'nothing within reach: red is one floor tall')
  for (let r = 1; r <= 6; r++) build(g, 'frame', 0, r, 'red')
  for (const o of g.sides.red.rooms) o.hp = 1e9
  run(g, 30)
  const hit = g.ev.flatMap(e => (e.e === 'hit' ? [g.sides.red.rooms.find(o => o.id === e.room)!.r] : []))
  assert.ok(hit.length > 3)
  assert.ok(hit.every(r => r >= 8 - LOB.below - 1), `hits stay near its floor: ${hit}`)
})

test('a firewall bolts to the room on its floor closest to the rival, one per floor, and falls with that room', () => {
  const g = rich(), s = g.sides.blue
  assert.match(canBuild(g, 'blue', 'firewall', 2, 1)!, /one of your floors/)
  build(g, 'frame', 0, 1)
  assert.equal(act(g, 'blue', { k: 'build', what: 'firewall', c: 2, r: 1 }), null)
  assert.equal(wallRect('blue', 1, mount(s, 'blue', 1)).x, colX('blue', 1), 'outside column 0, with columns 1 and 2 still free to build')
  build(g, 'frame', 2, 1)
  assert.equal(wallRect('blue', 1, mount(s, 'blue', 1)).x, colX('blue', 3), 'and it moves out as the floor grows')
  assert.match(canBuild(g, 'blue', 'firewall', 2, 1)!, /full strength/) // one per floor: a second is only a top-up
  const rm = at(s, 2, 1)!
  rm.hp = 1
  const r = rect('blue', rm)
  g.shots.push({ id: 999, kind: 'lob', team: 'red', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 1 })
  step(g)
  assert.ok(at(s, 0, 1), 'the floor still has a room')
  assert.equal(s.walls.length, 0, 'but the firewall went down with the room it was on, rather than moving inwards')
})

test('towers have no height limit', () => {
  const g = rich()
  for (let r = 1; r <= 40; r++) build(g, 'frame', 1, r)
  assert.equal(canBuild(g, 'blue', 'frame', 1, 41), null)
})

test('a coffee room speeds up desk rooms in the 3x3 block around it, once, and staff move to those desks', () => {
  const g = rich(), s = g.sides.blue
  build(g, 'recruiting', 0, 1); build(g, 'frame', 1, 1); build(g, 'frame', 2, 1)
  build(g, 'cubicles', 1, 2) // cells 1-2 on floor 2
  build(g, 'frame', 0, 2)
  run(g, 0.1) // a desk is free, so recruiting brings someone in at once
  s.staff = 3 // the lobby desk and both cubicle desks
  assert.equal(income(s), deskRate(0) + 2 * deskRate(2))
  build(g, 'frame', 0, 3)
  build(g, 'coffee', 0, 4) // two floors above: out of reach
  assert.equal(caffeinated(s, s.rooms.find(o => o.k === 'cubicles')!), false)
  assert.equal(income(s), deskRate(0) + 2 * deskRate(2))
  const g2 = rich(), s2 = g2.sides.blue
  for (const c of [0, 1, 2]) build(g2, 'frame', c, 1)
  build(g2, 'cubicles', 0, 2) // cells 0-1 on floor 2
  build(g2, 'coffee', 2, 2) // beside the right end: touching
  build(g2, 'coffee', 2, 3) // a second one, diagonally above, does not stack
  s2.staff = 2
  assert.equal(income(s2), deskRate(0) + deskRate(2) * (1 + COFFEE)) // boosted once, not twice
  assert.equal(caffeinated(s2, s2.rooms[0]), false) // the lobby is out of reach
})

test('attack and defence rooms can only be built once the opening bell rings, which rings once', () => {
  const g = newGame(7); g.sides.blue.cash = 1e6
  build(g, 'frame', 2, 1)
  assert.match(canBuild(g, 'blue', 'breakroom', 1, 1)!, /market/)
  assert.match(canBuild(g, 'blue', 'firewall', 2, 1)!, /market/)
  assert.match(canBuild(g, 'blue', 'security', 1, 1)!, /market/)
  run(g, OPEN_AT + 1)
  assert.equal(g.ev.filter(e => e.e === 'open').length, 1)
  assert.equal(canBuild(g, 'blue', 'breakroom', 1, 1), null)
})

test('the mailroom unlocks after six break rooms, and stays unlocked when they fall', () => {
  const g = newGame(7), s = g.sides.blue; s.cash = 1e6; g.t = OPEN_AT
  for (const c of [0, 1, 2]) build(g, 'breakroom', c, 1)
  for (const c of [0, 1]) build(g, 'breakroom', c, 2)
  assert.match(canBuild(g, 'blue', 'mailroom', 2, 3)!, /5\/6/)
  build(g, 'breakroom', 2, 2)
  assert.ok(g.ev.some(e => e.e === 'unlock' && e.k === 'mailroom'))
  s.rooms = s.rooms.filter(o => o.k !== 'breakroom')
  assert.equal(canBuild(g, 'blue', 'mailroom', 0, 1), null)
  assert.equal(canBuild(g, 'blue', 'breakroom', 0, 1), null, 'the lower tier stays buildable')
})

test('each recruiting room looks after a fixed number of staff, so growing needs more of them', () => {
  const g = rich(), s = g.sides.blue
  for (let r = 1; r <= 8; r++) build(g, 'cubicles', 0, r) // 16 desks
  build(g, 'recruiting', 0, 9)
  run(g, 200)
  assert.equal(s.staff, 1 + HR_CAP)
  assert.match(notRecruiting(s)!, /HR is full/)
  build(g, 'recruiting', 0, 10)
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
  build(g, 'mailroom', 1, 2); build(g, 'breakroom', 0, 2)
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1, 'red')
  const front = at(g.sides.red, 0, 1)! // the frame facing blue, open to the sky
  front.hp = 1e9
  assert.equal(act(g, 'blue', { k: 'target', room: front.id }), null)
  g.t = OPEN_AT
  crew(g)
  run(g, 20)
  const hits = g.ev.filter(e => e.e === 'hit')
  assert.ok(hits.length >= 6)
  assert.ok(hits.filter(e => e.e === 'hit' && e.room === front.id).length >= hits.length * 0.7, 'most hits land on the target')
})

test('a copy center fires at three floors, and a server farm covers all three where a firewall covers one', () => {
  const hits = (fixture: Kind | null) => {
    const g = rich()
    build(g, 'frame', 0, 1); build(g, 'frame', 1, 1); build(g, 'frame', 2, 1); build(g, 'frame', 0, 2); build(g, 'copycenter', 1, 2)
    for (const r of [1, 2, 3]) for (const c of [0, 1, 2]) build(g, 'frame', c, r, 'red')
    if (fixture) build(g, fixture, 0, 2, 'red')
    for (const o of g.sides.red.rooms) o.hp = 1e9
    crew(g)
    run(g, 10)
    return new Set(g.ev.flatMap(e => (e.e === 'hit' && e.team === 'red' ? [g.sides.red.rooms.find(o => o.id === e.room)!.r] : [])))
  }
  assert.deepEqual([...hits(null)].sort(), [1, 2, 3])
  assert.deepEqual([...hits('firewall')].sort(), [1, 3], 'a firewall only saves its own floor')
  assert.deepEqual([...hits('serverfarm')], [], 'a server farm saves all three')
})

test('a firewall burns out after 100 papers, and a server farm lasts two and a half times as long', () => {
  for (const [k, n] of [['firewall', 100], ['serverfarm', 250]] as [Kind, number][]) {
    const g = rich(), s = g.sides.blue
    build(g, 'frame', 2, 1); build(g, k, 2, 1)
    const q = wallRect('blue', 1, 2)
    const paper = () => { g.shots.push({ id: g.next++, kind: 'paper', team: 'red', x: q.x + 2, y: q.y + 10, vx: 0, vy: 0, row: 1 }); step(g) }
    for (let i = 0; i < n - 1; i++) paper()
    assert.equal(s.walls.length, 1, `${k} still up after ${n - 1}`)
    paper()
    assert.equal(s.walls.length, 0, `${k} gone after ${n}`)
    assert.ok(g.ev.some(e => e.e === 'unbolt' && e.burnt))
  }
})

test('staff fill the tower from the bottom up, and attack and defence rooms only run with a full crew', () => {
  const g = rich(), s = g.sides.blue
  for (const c of [0, 1, 2]) build(g, 'frame', c, 1)
  build(g, 'cubicles', 0, 2); build(g, 'printroom', 2, 2)
  build(g, 'frame', 0, 1, 'red'); build(g, 'frame', 0, 2, 'red')
  s.staff = 1
  assert.equal(income(s), deskRate(0), 'the lobby desk always fills first, so there is always some income')
  run(g, 3)
  assert.ok(!g.ev.some(e => e.e === 'fire'), 'the print room above has nobody yet')
  s.staff = 4 // lobby, two cubicle desks, then the print room on the same floor
  run(g, 3)
  assert.ok(g.ev.some(e => e.e === 'fire' && e.team === 'blue'), 'one operator is enough for a print room')
  build(g, 'mailroom', 0, 3)
  s.staff = 5 // one short of the mailroom's two
  g.ev = []
  run(g, 15)
  assert.ok(!g.ev.some(e => e.e === 'fire' && e.team === 'blue' && at(s, 0, 3)?.id === e.room), 'a mailroom short a crew member stands idle')
  s.staff = 6
  run(g, 15)
  assert.ok(g.ev.some(e => e.e === 'fire' && e.team === 'blue' && at(s, 0, 3)?.id === e.room))
})

test('a tutorial holds the opening bell until it is rung', () => {
  const g = newGame(7, true)
  run(g, 200)
  assert.match(canBuild(g, 'blue', 'firewall', 0, 0)!, /market/)
  assert.equal(act(g, 'blue', { k: 'ring' }), null)
  run(g, 3.1)
  assert.equal(canBuild(g, 'blue', 'firewall', 0, 0), null)
  assert.match(act(newGame(7), 'blue', { k: 'ring' })!, /on its own/)
})

test('when a lobby falls its whole tower comes down with it, and nothing is left flying', () => {
  const g = rich(), s = g.sides.red
  build(g, 'frame', 2, 1, 'red'); build(g, 'recruiting', 0, 1, 'red'); build(g, 'firewall', 0, 1, 'red')
  g.shots.push({ id: 998, kind: 'drone', team: 'blue', x: 0, y: -500, vx: 0, vy: 0, row: 3 })
  const lobby = s.rooms.find(o => o.k === 'lobby')!
  lobby.hp = 1
  const r = rect('red', lobby)
  g.shots.push({ id: 999, kind: 'lob', team: 'blue', x: r.x + 10, y: r.y + 10, vx: 0, vy: 0, row: 0 })
  step(g)
  assert.equal(g.winner, 'blue')
  assert.equal(s.rooms.length, 0)
  assert.equal(s.walls.length, 0)
  assert.equal(g.shots.length, 0)
})

test('building over your own rooms replaces them, and frames fill any cells the new room leaves, so nothing above falls', () => {
  const g = rich(), s = g.sides.blue
  build(g, 'cubicles', 0, 1); build(g, 'recruiting', 2, 1)
  build(g, 'frame', 0, 2); build(g, 'frame', 1, 2); build(g, 'frame', 2, 2)
  const cash = s.cash, paid = price(g, 'blue', 'coffee')
  build(g, 'coffee', 1, 1) // over the right half of the cubicles
  assert.deepEqual(s.rooms.filter(o => o.r === 1).map(o => [o.k, o.c]).sort(), [['coffee', 1], ['frame', 0], ['recruiting', 2]])
  assert.equal(s.cash, cash - paid, "paid the coffee room's price, nothing back for what it replaced")
  assert.equal(s.rooms.filter(o => o.r === 2).length, 3, 'the floor above still stands')
  run(g, 1)
  assert.equal(s.rooms.filter(o => o.r === 2).length, 3)
  build(g, 'cubicles', 1, 1) // a clean swap over two 1-wide rooms
  assert.deepEqual(s.rooms.filter(o => o.r === 1).map(o => [o.k, o.c]).sort(), [['cubicles', 1], ['frame', 0]])
  assert.match(canBuild(g, 'blue', 'cubicles', 1, 1)!, /already a Cubicles/)
  assert.equal(canBuild(g, 'blue', 'cubicles', 0, 1), null, 'shifting it over is a replace too')
})

test('a damaged firewall is topped up for the damage only; another kind of fixture replaces it at full price', () => {
  const g = rich(), s = g.sides.blue
  build(g, 'frame', 2, 1)
  build(g, 'firewall', 2, 1)
  const w = s.walls[0], full = price(g, 'blue', 'firewall') / GROWTH.firewall // what that one firewall cost
  w.hp = KINDS.firewall.hp * 0.4
  assert.equal(cost(g, 'blue', 'firewall', 2, 1), Math.ceil(full * 0.6))
  const cash = s.cash
  build(g, 'firewall', 2, 1)
  assert.equal(s.cash, cash - Math.ceil(full * 0.6))
  assert.equal(s.walls.length, 1)
  assert.equal(s.walls[0].hp, KINDS.firewall.hp)
  build(g, 'serverfarm', 2, 1)
  assert.deepEqual(s.walls.map(o => o.k), ['serverfarm'])
})
