import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RECONNECT_SECONDS, TICK_HZ, type MatchState, type ServerMsg } from '../../shared/src/protocol.ts'
import { Lobby } from '../src/lobby.ts'

// A fake browser that remembers what the server told it.
function browser() {
  const got: ServerMsg[] = []
  const b = {
    got,
    send: (m: ServerMsg) => { got.push(structuredClone(m)) },
    get last() { return got.at(-1)! },
    get team() { return (got.findLast(m => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>).team },
    get token() { return (got.findLast(m => m.t === 'welcome') as Extract<ServerMsg, { t: 'welcome' }>).token },
    get match() { return (got.findLast(m => 'match' in m) as { match: MatchState }).match },
  }
  return b
}
const clock = () => { const c = { t: 0, now: () => c.t }; return c }

test('the first player waits as blue; the second joins as red and the match starts for both', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a)
  assert.equal(a.team, 'blue')
  assert.equal(a.match.phase, 'waiting')
  lobby.hello(b)
  assert.equal(b.team, 'red')
  assert.equal(a.match.phase, 'playing')
  assert.equal(b.match.phase, 'playing')
  assert.equal(a.match.id, b.match.id)
})

test('a third player waits in a new match instead of joining a full one', () => {
  const lobby = new Lobby()
  const [a, b, c] = [browser(), browser(), browser()]
  lobby.hello(a); lobby.hello(b); lobby.hello(c)
  assert.equal(c.team, 'blue')
  assert.equal(c.match.phase, 'waiting')
  assert.notEqual(c.match.id, a.match.id)
})

test('leaving while waiting frees the seat, so the next arrival is blue again', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a)
  lobby.leave(a)
  lobby.hello(b)
  assert.equal(b.team, 'blue')
  assert.equal(b.match.phase, 'waiting')
})

test('a refresh mid-match takes the same seat back with its token', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a); lobby.hello(b)
  lobby.leave(b)
  assert.deepEqual(a.match.seats.find(s => s.team === 'red'), { team: 'red', connected: false })
  const b2 = browser()
  lobby.hello(b2, b.token)
  assert.equal(b2.team, 'red')
  assert.equal(b2.match.phase, 'playing')
  assert.equal(b2.match.id, a.match.id)
  assert.deepEqual(a.match.seats.find(s => s.team === 'red'), { team: 'red', connected: true })
})

test('a player who does not come back ends the match after the grace period, and the other can find a new one', () => {
  const c = clock()
  const lobby = new Lobby(c.now)
  const a = browser(), b = browser()
  lobby.hello(a); lobby.hello(b)
  lobby.leave(b)
  c.t = RECONNECT_SECONDS * 1000 - 1
  lobby.step()
  assert.equal(a.match.phase, 'playing')
  c.t = RECONNECT_SECONDS * 1000
  lobby.step()
  assert.equal(a.match.phase, 'ended')
  assert.match(a.match.ended!, /Red left/)
  const late = browser()
  lobby.hello(late, b.token) // the match is gone: a stale token just queues
  assert.equal(late.match.phase, 'waiting')
  lobby.requeue(a)
  assert.equal(a.match.phase, 'playing') // matched with the late arrival
  assert.equal(a.match.id, late.match.id)
})

test('a match starts with a fresh game for both, and orders only work once it has started', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a)
  assert.match(lobby.act(a, { k: 'build', what: 'frame', c: 0, r: 1 })!, /not started/)
  lobby.hello(b)
  assert.equal(a.match.game!.sides.blue.rooms[0].k, 'lobby')
  assert.match(lobby.act(b, { k: 'build', what: 'frame', c: 0, r: 5 })!, /support/)
})

test('the match clock only runs while playing', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a)
  lobby.step()
  lobby.hello(b)
  for (let i = 0; i < TICK_HZ; i++) lobby.step()
  lobby.broadcast(a.match.id)
  assert.equal(a.match.tick, TICK_HZ)
})

test('against the computer the match starts at once, the computer builds, and only this kind of match pauses', () => {
  const lobby = new Lobby()
  const a = browser()
  lobby.hello(a, undefined, { k: 'bot', level: 'hard' })
  assert.equal(a.team, 'blue')
  assert.equal(a.match.phase, 'playing')
  assert.deepEqual(a.match.seats.find(s => s.team === 'red'), { team: 'red', connected: true })
  for (let i = 0; i < TICK_HZ * 30; i++) lobby.step()
  lobby.broadcast(a.match.id)
  assert.ok(a.match.game!.sides.red.rooms.length > 1, 'the computer has built something')
  lobby.pause(a, true)
  const t = a.match.tick
  for (let i = 0; i < TICK_HZ; i++) lobby.step()
  lobby.broadcast(a.match.id)
  assert.equal(a.match.tick, t, 'paused')
  lobby.pause(a, false)
  lobby.step(); lobby.broadcast(a.match.id)
  assert.equal(a.match.tick, t + 1)
  // Quick matches don't pause.
  const b = browser(), c = browser()
  lobby.hello(b); lobby.hello(c)
  lobby.pause(b, true)
  assert.ok(!b.match.paused)
})

test('a private match waits for its code, and quick play never lands in it', () => {
  const lobby = new Lobby()
  const host = browser(), stranger = browser(), friend = browser()
  lobby.hello(host, undefined, { k: 'host' })
  const code = host.match.code!
  assert.match(code, /^[A-Z]{4}$/)
  lobby.hello(stranger)
  assert.equal(stranger.match.phase, 'waiting')
  assert.notEqual(stranger.match.id, host.match.id)
  const wrong = browser()
  lobby.hello(wrong, undefined, { k: 'join', code: code === 'ABCD' ? 'ABCE' : 'ABCD' })
  assert.equal(wrong.last.t, 'err')
  lobby.hello(friend, undefined, { k: 'join', code })
  assert.equal(friend.match.id, host.match.id)
  assert.equal(host.match.phase, 'playing')
})

test('walking out ends the match at once, for the other player', () => {
  const lobby = new Lobby()
  const a = browser(), b = browser()
  lobby.hello(a); lobby.hello(b)
  lobby.quit(b)
  assert.equal(a.match.phase, 'ended')
  assert.equal(a.match.game!.winner, 'blue')
})
