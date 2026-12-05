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
  mode: Mode
  code?: string // a private match's join code
  paused?: boolean // only a match against the computer can pause
}
/** How a player wants to play: the next open seat, against the computer, or a private match by code. */
export type Mode = { k: 'quick' } | { k: 'bot'; level: Level } | { k: 'host' } | { k: 'join'; code: string }
export const CODE_LEN = 4
export type Level = 'tutorial' | 'easy' | 'normal' | 'hard' | 'expert'
export const LEVELS: Level[] = ['tutorial', 'easy', 'normal', 'hard', 'expert']

// ---------- messages ----------
/** Browser -> server. A token from an earlier welcome takes the same seat back after a refresh or a dropped connection. */
export type ClientMsg = { t: 'hello'; token?: string; mode?: Mode } | { t: 'requeue'; mode?: Mode } | { t: 'act'; a: Action }
  | { t: 'pause'; on: boolean } | { t: 'quit' }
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
  const mode = parseMode(o.mode)
  if (o.t === 'hello') return { t: 'hello', ...(typeof o.token === 'string' && o.token.length <= 64 ? { token: o.token } : {}), ...(mode ? { mode } : {}) }
  if (o.t === 'requeue') return mode ? { t: 'requeue', mode } : { t: 'requeue' }
  if (o.t === 'pause' && typeof o.on === 'boolean') return { t: 'pause', on: o.on }
  if (o.t === 'quit') return { t: 'quit' }
  if (o.t === 'act' && o.a && typeof o.a === 'object') {
    const a = o.a as Record<string, unknown>
    if (a.k === 'build' && BUILDABLE.includes(a.what as Kind) && Number.isInteger(a.c) && Number.isInteger(a.r))
      return { t: 'act', a: { k: 'build', what: a.what as Kind, c: a.c as number, r: a.r as number } }
    if (a.k === 'target' && (a.room === null || Number.isInteger(a.room))) return { t: 'act', a: { k: 'target', room: a.room as number | null } }
    if (a.k === 'ring') return { t: 'act', a: { k: 'ring' } }
  }
  return null
}

function parseMode(m: unknown): Mode | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  if (o.k === 'quick' || o.k === 'host') return { k: o.k }
  if (o.k === 'bot' && LEVELS.includes(o.level as Level)) return { k: 'bot', level: o.level as Level }
  if (o.k === 'join' && typeof o.code === 'string' && /^[A-Z]{4}$/i.test(o.code)) return { k: 'join', code: o.code.toUpperCase() }
  return null
}
