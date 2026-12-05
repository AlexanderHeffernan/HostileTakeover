// Matchmaking and match lifetimes, with no networking in it so it can be tested directly.
// Quick play puts you in the one open waiting match; the second player to arrive starts it. A private match waits for
// whoever has its code, and a match against the computer starts at once with the computer as red.
import { randomBytes } from 'node:crypto'
import { CODE_LEN, RECONNECT_SECONDS, TEAMS, type MatchState, type Mode, type ServerMsg, type Team } from '../../shared/src/protocol.ts'
import { act, desks, height, income, KINDS, newGame, step, TICK, type Action, type Game, type Kind } from '../../shared/src/game.ts'
import { newBot, think, type Bot } from '../../shared/src/bot.ts'

export interface Conn { send(msg: ServerMsg): void }
interface Player { token: string; team: Team; conn: Conn | null; leftAt: number }
interface Match { state: MatchState; players: Map<Team, Player>; log: Log | null; bot?: Bot }
/** Where a match's record goes: one JSON object per line. */
export interface Log { line(o: object): void; close(): void }
const SNAP_TICKS = 200 // a summary of both sides every 10 seconds

const id = (bytes: number) => randomBytes(bytes).toString('base64url')

export class Lobby {
  private matches = new Map<string, Match>()
  private seats = new Map<string, { match: Match; player: Player }>() // by token
  private at = new Map<Conn, string>() // conn -> token
  private waiting: Match | null = null
  private now: () => number
  private record: (id: string) => Log | null
  private onEnd: (winner: Team | null) => void
  constructor(now: () => number = Date.now, record: (id: string) => Log | null = () => null, onEnd: (winner: Team | null) => void = () => {}) { this.now = now; this.record = record; this.onEnd = onEnd }

  /** For the title screen: whether someone is waiting in quick play, and how many people are in a match right now. */
  status() {
    let playing = 0
    for (const m of this.matches.values()) if (m.state.phase === 'playing') for (const p of m.players.values()) if (p.conn) playing++
    return { waiting: this.waiting ? this.waiting.players.size : 0, playing }
  }

  /** A browser connects. With a token it gets its old seat back if the match is still on; otherwise it starts or joins one in its mode. */
  hello(conn: Conn, token?: string, mode: Mode = { k: 'quick' }) {
    this.leave(conn)
    const old = token ? this.seats.get(token) : undefined
    if (old && old.match.state.phase !== 'ended') {
      old.player.conn?.send({ t: 'match', match: old.match.state }) // a stale tab loses the seat quietly
      if (old.player.conn) this.at.delete(old.player.conn)
      old.player.conn = conn
      this.at.set(conn, token!)
      this.sync(old.match, old.player)
      conn.send({ t: 'welcome', token: token!, team: old.player.team, match: old.match.state })
      return
    }
    let m: Match | undefined
    if (mode.k === 'join') {
      m = [...this.matches.values()].find(o => o.state.code === mode.code && o.state.phase === 'waiting')
      if (!m) { conn.send({ t: 'err', msg: 'No game is waiting with that code.' }); return }
    } else if (mode.k === 'quick') {
      m = this.waiting ?? undefined
    }
    if (!m) {
      m = { state: { id: id(6), phase: 'waiting', tick: 0, seats: [], mode: mode.k === 'join' ? { k: 'host' } : mode }, players: new Map(), log: null }
      if (mode.k === 'host') m.state.code = this.code()
      if (mode.k === 'bot') m.bot = newBot('red', mode.level, randomBytes(4).readUInt32LE() % 2147483646 + 1)
      this.matches.set(m.state.id, m)
      if (mode.k === 'quick') this.waiting = m
    }
    const team = TEAMS.find(t => !m.players.has(t))!
    const player: Player = { token: id(18), team, conn, leftAt: 0 }
    m.players.set(team, player)
    this.seats.set(player.token, { match: m, player })
    this.at.set(conn, player.token)
    if (m.players.size + (m.bot ? 1 : 0) === TEAMS.length) {
      const tutorial = m.state.mode.k === 'bot' && m.state.mode.level === 'tutorial'
      m.state.phase = 'playing'
      m.state.game = newGame(randomBytes(4).readInt32LE(), tutorial)
      if (this.waiting === m) this.waiting = null
      // The rules are deterministic: the seed plus every order and the tick it landed on replays the match exactly.
      m.log = this.record(m.state.id)
      m.log?.line({ k: 'start', at: new Date(this.now()).toISOString(), id: m.state.id, seed: m.state.game.seed, tutorial, mode: m.state.mode })
    }
    this.sync(m, player)
    conn.send({ t: 'welcome', token: player.token, team, match: m.state })
  }

  /** A browser disconnects. While waiting the seat is freed; mid-match it is held for a while. */
  leave(conn: Conn) {
    const token = this.at.get(conn)
    if (!token) return
    this.at.delete(conn)
    const seat = this.seats.get(token)
    if (!seat) return
    const { match: m, player: p } = seat
    p.conn = null
    if (m.state.phase === 'waiting') {
      m.players.delete(p.team)
      this.seats.delete(token)
      if (!m.players.size) { this.matches.delete(m.state.id); if (this.waiting === m) this.waiting = null }
    } else if (m.state.phase === 'playing') {
      p.leftAt = this.now()
      if ([...m.players.values()].every(o => !o.conn)) return this.end(m, 'Everyone left.')
    }
    this.sync(m)
  }

  /** After a match ends, a player asks for another, in the same mode or a new one. */
  requeue(conn: Conn, mode?: Mode) {
    const token = this.at.get(conn)
    const m = token && this.seats.get(token)?.match
    if (m && m.state.phase !== 'ended') return // still in a live match
    this.hello(conn, undefined, mode)
  }

  /** Only a match against the computer pauses: there is nobody else to keep waiting. */
  pause(conn: Conn, on: boolean) {
    const m = this.mine(conn)
    if (!m?.bot || m.state.phase !== 'playing') return
    m.state.paused = on
    this.sync(m)
  }

  /** A player gives up and leaves: the match ends now rather than after the reconnect wait. */
  quit(conn: Conn) {
    const token = this.at.get(conn), seat = token ? this.seats.get(token) : undefined
    if (seat?.match.state.phase === 'playing') {
      const g = seat.match.state.game!, them = seat.player.team === 'blue' ? 'red' : 'blue'
      g.winner = them
      this.end(seat.match, `${seat.player.team === 'blue' ? 'Blue' : 'Red'} walked out.`)
    }
    this.leave(conn)
  }

  private mine(conn: Conn) { const t = this.at.get(conn); return t ? this.seats.get(t)?.match : undefined }
  /** A join code no waiting match is using: four letters, without ones that are easy to misread. */
  private code() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
    for (;;) {
      const c = [...randomBytes(CODE_LEN)].map(b => A[b % A.length]).join('')
      if (![...this.matches.values()].some(m => m.state.code === c)) return c
    }
  }

  /** A player gives an order in their match. Returns why it was refused, or null. */
  act(conn: Conn, a: Action): string | null {
    const token = this.at.get(conn)
    const seat = token ? this.seats.get(token) : undefined
    const g = seat?.match.state.game
    if (!seat || !g || seat.match.state.phase !== 'playing') return 'The match has not started.'
    if (seat.match.state.paused) return 'The game is paused.'
    const n = g.ev.length, err = act(g, seat.player.team, a)
    seat.match.log?.line({ k: 'act', tick: seat.match.state.tick, t: g.t, team: seat.player.team, a, err, ev: g.ev.slice(n) })
    return err
  }

  /** Advances every live match by one server tick, ends decided matches, and calls off matches whose missing player never came back. */
  step() {
    for (const m of [...this.matches.values()]) {
      if (m.state.phase !== 'playing' || m.state.paused) continue
      m.state.tick++
      const g = m.state.game!
      // The computer orders like a player, through act, so its orders are logged and replay the same way.
      const order = m.bot && think(g, m.bot, TICK)
      if (order) {
        const n0 = g.ev.length, err = act(g, m.bot!.team, order)
        m.log?.line({ k: 'act', tick: m.state.tick - 1, t: g.t, team: m.bot!.team, a: order, err, ev: g.ev.slice(n0) })
      }
      const n = g.ev.length
      step(g)
      if (m.log) {
        for (const e of g.ev.slice(n)) m.log.line({ ...e, k: 'ev', tick: m.state.tick, kind: 'k' in e ? e.k : undefined })
        if (m.state.tick % SNAP_TICKS === 0) m.log.line({ k: 'snap', tick: m.state.tick, t: g.t, sides: summary(g) })
      }
      if (g.winner) { this.end(m, `${g.winner === 'blue' ? 'Blue' : 'Red'} took over the market.`); continue }
      for (const p of m.players.values()) {
        if (!p.conn && this.now() - p.leftAt >= RECONNECT_SECONDS * 1000) {
          this.end(m, `${p.team === 'blue' ? 'Blue' : 'Red'} left the match.`)
          break
        }
      }
    }
  }

  /** Live matches, for sending snapshots. */
  *playing() { for (const m of this.matches.values()) if (m.state.phase === 'playing') yield m.state }
  /** Sends a match's state to everyone connected to it. */
  broadcast(id: string) { const m = this.matches.get(id); if (m) this.sync(m) }

  private end(m: Match, why: string) {
    m.state.phase = 'ended'
    m.state.ended = why
    const g = m.state.game
    m.log?.line({ k: 'end', tick: m.state.tick, t: g?.t, winner: g?.winner ?? null, why, sides: g && summary(g) })
    if (g) this.onEnd(g.winner)
    m.log?.close()
    m.log = null
    this.sync(m)
    for (const p of m.players.values()) this.seats.delete(p.token) // conns stay mapped so requeue works
    this.matches.delete(m.state.id)
    if (this.waiting === m) this.waiting = null
  }

  private sync(m: Match, skip?: Player) {
    m.state.seats = TEAMS.filter(t => m.players.has(t) || m.bot?.team === t).map(t => ({ team: t, connected: m.bot?.team === t || !!m.players.get(t)!.conn }))
    for (const p of m.players.values()) if (p !== skip) p.conn?.send({ t: 'match', match: m.state })
    if (m.state.game) m.state.game.ev = [] // events go out once, with the next state everyone gets
  }
}

/** Each side at a glance, for the match log. */
function summary(g: Game) {
  return Object.fromEntries(TEAMS.map(t => {
    const s = g.sides[t], rooms: Partial<Record<Kind, number>> = {}
    for (const o of [...s.rooms, ...s.walls]) rooms[o.k] = (rooms[o.k] ?? 0) + 1
    const hp = s.rooms.find(o => o.k === 'lobby')?.hp ?? 0
    return [t, { cash: Math.round(s.cash), income: +income(s).toFixed(2), staff: s.staff, desks: desks(s), floors: height(s), lobby: Math.round(hp / KINDS.lobby.hp * 100), rooms }]
  }))
}
