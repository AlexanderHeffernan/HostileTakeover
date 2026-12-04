// Everything the server and the browser agree on about matches and the messages between them.
import { BUILDABLE, type Action, type Game, type Kind } from './game.ts'

/** One grid cell, in art pixels. Every room is a whole number of cells wide and one cell tall. */
export const CELL = 64
export const TEAMS = ['blue', 'red'] as const
export type Team = (typeof TEAMS)[number]

/** The server steps every match this often. */
export const TICK_HZ = 20
/** How long a player who drops out keeps their seat before the match is called off. */
export const RECONNECT_SECONDS = 30

export type Phase = 'waiting' | 'playing' | 'ended'
export interface Seat { team: Team; connected: boolean }
export interface MatchState {
  id: string
  phase: Phase
  tick: number
  seats: Seat[] // only the teams that have a player
  ended?: string // why the match ended
  game?: Game // from the moment the match starts
}

// ---------- messages ----------
/** Browser -> server. A token from an earlier welcome takes the same seat back after a refresh or a dropped connection. */
export type ClientMsg = { t: 'hello'; token?: string } | { t: 'requeue' } | { t: 'act'; a: Action }
/** Server -> browser. */
export type ServerMsg =
  | { t: 'welcome'; token: string; team: Team; match: MatchState }
  | { t: 'match'; match: MatchState }
  | { t: 'err'; msg: string }

/** Parses a client message, or returns null for anything malformed. The server never trusts the browser. */
export function parseClient(raw: string): ClientMsg | null {
  let m: unknown
  try { m = JSON.parse(raw) } catch { return null }
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  if (o.t === 'hello') return typeof o.token === 'string' && o.token.length <= 64 ? { t: 'hello', token: o.token } : { t: 'hello' }
  if (o.t === 'requeue') return { t: 'requeue' }
  if (o.t === 'act' && o.a && typeof o.a === 'object') {
    const a = o.a as Record<string, unknown>
    if (a.k === 'build' && BUILDABLE.includes(a.what as Kind) && Number.isInteger(a.c) && Number.isInteger(a.r))
      return { t: 'act', a: { k: 'build', what: a.what as Kind, c: a.c as number, r: a.r as number } }
    if (a.k === 'target' && (a.room === null || Number.isInteger(a.room))) return { t: 'act', a: { k: 'target', room: a.room as number | null } }
  }
  return null
}
