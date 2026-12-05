// Downloads match logs from the live server into logs/, skipping ones already here, so pnpm report covers real games.
//   pnpm logs     needs LOGS_TOKEN (or HOSTILE_TAKEOVER_LOGS_TOKEN); LOGS_URL defaults to https://hostiletakeover.alexheffernan.dev
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = process.env.LOG_DIR ?? new URL('../../../logs/', import.meta.url).pathname
const URL_ = (process.env.LOGS_URL ?? 'https://hostiletakeover.alexheffernan.dev').replace(/\/$/, '')
const TOKEN = process.env.LOGS_TOKEN ?? process.env.HOSTILE_TAKEOVER_LOGS_TOKEN // the latter is the Amp secret orbs get
if (!TOKEN) { console.error('Set LOGS_TOKEN to the key the server was started with.'); process.exit(1) }
const get = async (path: string) => {
  const res = await fetch(URL_ + path, { headers: { authorization: `Bearer ${TOKEN}` } })
  if (!res.ok) throw new Error(`${path}: ${res.status}${res.status === 404 ? ' (wrong key, or LOGS_TOKEN not set on the server)' : ''}`)
  return res
}
mkdirSync(DIR, { recursive: true })
const { files } = (await (await get('/api/logs')).json()) as { files: string[] }
// The newest match may still be running: always fetch it again.
const fresh = files.filter((f, i) => i === files.length - 1 || !existsSync(join(DIR, f)))
for (const f of fresh) writeFileSync(join(DIR, f), await (await get(`/api/logs/${f}`)).text())
console.log(`${files.length} matches on the server, ${fresh.length} downloaded to ${DIR}`)
