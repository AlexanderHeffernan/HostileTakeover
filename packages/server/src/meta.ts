// What the title screen shows about the game itself: who is around, how many companies have gone under, when it was
// last updated, and what changed.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../../../', import.meta.url).pathname
const REPO = process.env.CHANGELOG_REPOSITORY ?? 'AlexanderHeffernan/HostileTakeover'

/** The running total of decided matches, kept in DATA_DIR (default data/ at the repository root) across restarts. */
export class Stats {
  private file: string
  bankrupted = 0
  constructor(dir = process.env.DATA_DIR ?? join(ROOT, 'data')) {
    this.file = join(dir, 'stats.json')
    try { this.bankrupted = Number(JSON.parse(readFileSync(this.file, 'utf8')).bankrupted) || 0 } catch { /* first run */ }
    try { mkdirSync(dir, { recursive: true }) } catch (e) { console.error('stats:', (e as Error).message) }
  }
  bankrupt() {
    this.bankrupted++
    try { writeFileSync(this.file, JSON.stringify({ bankrupted: this.bankrupted })) } catch (e) { console.error('stats:', (e as Error).message) }
  }
}

const git = (...args: string[]) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim() } catch { return '' } }

/** When this version went out: LAST_UPDATE if the deploy sets it, otherwise the date of the commit it runs. */
export function lastUpdate(): string | null {
  const v = process.env.LAST_UPDATE ?? git('log', '-1', '--format=%cI')
  const d = v && new Date(/^\d+$/.test(v) ? Number(v) * 1000 : v)
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null
}

export interface Change { sha: string; message: string; url: string; date: string | null }
/** The latest commits, from GitHub when it answers and from the local checkout when it doesn't. Refreshed hourly. */
export class Changelog {
  entries: Change[] = []
  constructor() { void this.load(); setInterval(() => void this.load(), 3600_000).unref() }
  async load() {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/commits?per_page=12`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'HostileTakeover-server', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) } })
      if (!res.ok) throw new Error(`GitHub returned ${res.status}`)
      const list = (await res.json()) as { sha: string; html_url: string; commit: { message: string; committer?: { date?: string } } }[]
      this.entries = list.map(c => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], url: c.html_url, date: c.commit.committer?.date ?? null }))
    } catch (e) {
      console.warn('changelog:', (e as Error).message)
      if (this.entries.length) return
      this.entries = git('log', '-12', '--format=%H%x09%cI%x09%s').split('\n').filter(Boolean).map(l => {
        const [sha, date, message] = l.split('\t')
        return { sha: sha.slice(0, 7), message, url: `https://github.com/${REPO}/commit/${sha}`, date }
      })
    }
  }
}

/** People on the title screen ask for the status every few seconds; each counts as online for a little while after. */
export class Visitors {
  private seen = new Map<string, number>()
  ping(id: string) { if (id.length <= 40) this.seen.set(id, Date.now()) }
  ids() {
    const cut = Date.now() - 15_000
    for (const [id, t] of this.seen) if (t < cut) this.seen.delete(id)
    return [...this.seen.keys()]
  }
}
