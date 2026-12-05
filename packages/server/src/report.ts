// Playtest report: reads match logs and says what each side built, what did the damage, what stopped it and how the match went.
// Each match is also replayed from its seed and orders, to check that the log reproduces it exactly.
//   pnpm report              the 5 latest matches in logs/
//   pnpm report 20           the 20 latest
//   pnpm report a.jsonl ...  these files
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEAMS, type Team } from '../../shared/src/protocol.ts'
import { act, height, newGame, step, type Action } from '../../shared/src/game.ts'

const DIR = process.env.LOG_DIR ?? new URL('../../../logs/', import.meta.url).pathname
const args = process.argv.slice(2)
const files = args.length && !/^\d+$/.test(args[0])
  ? args
  : readdirSync(DIR).filter(f => f.endsWith('.jsonl')).sort().slice(-(Number(args[0]) || 5)).map(f => join(DIR, f))

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const tally = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || '-'

for (const file of files) {
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  const start = lines.find(l => l.k === 'start'), end = lines.find(l => l.k === 'end')
  const last = end ?? [...lines].reverse().find(l => l.k === 'snap')
  console.log(`\n=== ${file.split('/').pop()}  ${end ? `${clock(end.t)}, ${end.why}` : 'unfinished'}`)

  const acts = lines.filter(l => l.k === 'act')
  // Event lines; older logs let an event's own k (the room kind) overwrite the line's 'ev' marker.
  const evs = lines.filter(l => l.e && l.k !== 'act').map(l => (l.k === 'ev' && 'kind' in l ? { ...l, k: l.kind } : l))
  const kindOf = new Map<string, string>() // `${team}:${id}` -> room kind, from builds
  for (const a of acts) for (const e of a.ev ?? []) if (e.e === 'build' && a.a.k === 'build') kindOf.set(`${a.team}:${e.room}`, a.a.what)
  for (const team of TEAMS) {
    const foe: Team = team === 'blue' ? 'red' : 'blue'
    const mine = acts.filter(a => a.team === team)
    const built: Record<string, { n: number; first: number }> = {}
    for (const a of mine) if (!a.err && a.a.k === 'build') { const b = (built[a.a.what] ??= { n: 0, first: a.t }); b.n++ }
    const refused: Record<string, number> = {}
    for (const a of mine) if (a.err) refused[a.err] = (refused[a.err] ?? 0) + 1
    const dealt: Record<string, number> = {}, blocked: Record<string, number> = {}, lost: Record<string, number> = {}, fell: Record<string, number> = {}
    for (const e of evs) {
      if (e.e === 'hit' && e.team === foe) dealt[e.shot] = (dealt[e.shot] ?? 0) + 1
      if (e.e === 'block' && e.team === team) { const k = `${e.k}>${e.shot}`; blocked[k] = (blocked[k] ?? 0) + 1 }
      if (e.e === 'destroy' && e.team === team) (e.fell ? fell : lost)[e.k] = ((e.fell ? fell : lost)[e.k] ?? 0) + 1
    }
    const fin = last?.sides?.[team]
    console.log(`\n${team.toUpperCase()}${end?.winner === team ? '  (won)' : ''}`)
    if (fin) console.log(`  end: ${fin.floors} floors, ${fin.staff} staff, $${fin.income}/s, $${fin.cash} cash, lobby ${fin.lobby}%`)
    console.log(`  built: ${Object.entries(built).sort((a, b) => a[1].first - b[1].first).map(([k, b]) => `${k} x${b.n} (from ${clock(b.first)})`).join(', ') || '-'}`)
    console.log(`  orders: ${mine.length} (${(mine.length / Math.max(1, (end?.t ?? 60) / 60)).toFixed(1)}/min), targets set ${mine.filter(a => a.a.k === 'target' && a.a.room !== null).length}`)
    if (Object.keys(refused).length) console.log(`  refused: ${tally(refused)}`)
    console.log(`  hits landed: ${tally(dealt)}`)
    console.log(`  stopped: ${tally(blocked)}`)
    console.log(`  rooms lost: ${tally(lost)}; collapsed: ${tally(fell)}`)
    const snaps = lines.filter(l => l.k === 'snap' && l.tick % 600 === 0)
    console.log(`  every 30s, floors/income: ${snaps.map(s => `${s.sides[team].floors}/${Math.round(s.sides[team].income)}`).join(' ')}`)
  }

  // Replay: the seed, then each order after the number of ticks it landed on.
  if (start && end) {
    const g = newGame(start.seed, !!start.tutorial)
    let ticks = 0
    for (const a of acts) {
      while (ticks < a.tick) { step(g); ticks++ }
      act(g, a.team, a.a as Action)
      g.ev = []
    }
    while (ticks < end.tick && !g.winner) { step(g); ticks++; g.ev = [] }
    const same = TEAMS.every(t => height(g.sides[t]) === (end.sides[t].floors ?? 0) && g.sides[t].staff === end.sides[t].staff) && g.winner === end.winner
    console.log(`\n  replay ${same ? 'matches' : 'DIFFERS from'} the log`)
  }
}
