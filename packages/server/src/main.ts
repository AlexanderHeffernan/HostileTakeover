// The game server: serves the built client and runs every match. The server owns all game state;
// browsers only send requests and draw what they are told.
import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { readdir, readFile } from 'node:fs/promises'
import { createWriteStream, mkdirSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { parseClient, TICK_HZ, type ServerMsg } from '../../shared/src/protocol.ts'
import { Lobby, type Conn, type Log } from './lobby.ts'
import { Changelog, lastUpdate, Stats, Visitors } from './meta.ts'

const PORT = Number(process.env.PORT ?? 8090)
const STATIC = process.env.STATIC_DIR ?? new URL('../../client/dist/', import.meta.url).pathname

// Every match is written to LOG_DIR (default: logs/ at the repository root) as JSON lines, for playtest reports (pnpm report).
const LOG_DIR = process.env.LOG_DIR ?? new URL('../../../logs/', import.meta.url).pathname
function record(id: string): Log | null {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    const out = createWriteStream(join(LOG_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${id}.jsonl`))
    out.on('error', e => console.error('match log:', e.message))
    return { line: o => out.write(JSON.stringify(o) + '\n'), close: () => out.end() }
  } catch (e) {
    console.error('match log:', (e as Error).message)
    return null
  }
}
const LOGS_TOKEN = process.env.LOGS_TOKEN ?? ''
function allowed(auth: string | undefined) {
  if (LOGS_TOKEN.length < 32 || !auth?.startsWith('Bearer ')) return false
  const a = createHash('sha256').update(auth.slice(7)).digest(), b = createHash('sha256').update(LOGS_TOKEN).digest()
  return timingSafeEqual(a, b)
}
const stats = new Stats(), changelog = new Changelog(), visitors = new Visitors(), updated = lastUpdate()
const lobby = new Lobby(Date.now, record, winner => { if (winner) stats.bankrupt() })
// Everyone connected to play, by visitor id (or by socket when a client sends none), with how many tabs each has open.
const players = new Map<string | WebSocket, number>()
const online = () => new Set<string | WebSocket>([...visitors.ids(), ...players.keys()]).size
let tick = 0
setInterval(() => {
  lobby.step()
  // Snapshots go out at half the simulation rate.
  if (++tick % 2 === 0) for (const m of lobby.playing()) lobby.broadcast(m.id)
}, 1000 / TICK_HZ)

// ---------- HTTP: the built client, read once, kept in memory, text compressed ahead of time ----------
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.json': 'application/json', '.mp3': 'audio/mpeg' }
const files = new Map<string, Promise<{ data: Buffer; gz?: Buffer; etag: string } | undefined>>()
function asset(file: string) {
  let hit = files.get(file)
  if (!hit) {
    hit = readFile(file).then(data => ({
      data,
      gz: /\.(js|css|html|svg|json)$/.test(file) ? gzipSync(data, { level: 9 }) : undefined,
      etag: `"${createHash('sha1').update(data).digest('base64url').slice(0, 16)}"`,
    }), () => undefined)
    files.set(file, hit)
  }
  return hit
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  try {
    if (url.pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
    const api = (o: object) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o))
    if (url.pathname === '/api/status') {
      // Online: people on the title screen (they ping with an id) and everyone connected to play, each counted once.
      const id = url.searchParams.get('id')
      if (id) visitors.ping(id)
      return api({ online: online(), ...lobby.status(), bankrupted: stats.bankrupted, lastUpdate: updated })
    }
    if (url.pathname === '/api/changelog') return api({ entries: changelog.entries })
    // Match logs, for playtest reports from anywhere (pnpm logs). Off unless LOGS_TOKEN is set; every request needs it as a bearer token.
    if (url.pathname === '/api/logs' || url.pathname.startsWith('/api/logs/')) {
      if (!allowed(req.headers.authorization)) return res.writeHead(404).end()
      const name = url.pathname.slice('/api/logs/'.length)
      if (url.pathname === '/api/logs') return api({ files: (await readdir(LOG_DIR).catch(() => [])).filter(f => f.endsWith('.jsonl')).sort() })
      if (!/^[\w.-]+\.jsonl$/.test(name)) return res.writeHead(404).end()
      const body = await readFile(join(LOG_DIR, name)).catch(() => null)
      return body ? res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' }).end(body) : res.writeHead(404).end()
    }
    let file = normalize(join(STATIC, url.pathname === '/' ? 'index.html' : url.pathname))
    if (!file.startsWith(STATIC)) return res.writeHead(404).end()
    let f = await asset(file)
    if (!f) f = await asset((file = join(STATIC, 'index.html')))
    if (!f) return res.writeHead(503).end('Client not built.')
    // Hashed bundles and versioned art (?v=) never change; everything else is revalidated.
    const forever = file.includes('/assets/') || url.searchParams.has('v')
    const head: Record<string, string> = { 'content-type': TYPES[extname(file)] ?? 'text/html', etag: f.etag, 'cache-control': forever ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding' }
    if (req.headers['if-none-match'] === f.etag) return res.writeHead(304, head).end()
    const gz = f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
    if (gz) head['content-encoding'] = 'gzip'
    res.writeHead(200, head).end(gz ? f.gz : f.data)
  } catch (e) {
    console.error(e)
    res.writeHead(500).end()
  }
})

// ---------- WebSocket: one per browser tab ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 })
wss.on('connection', (ws: WebSocket, req) => {
  const id = new URL(req.url ?? '', 'http://x').searchParams.get('id')?.slice(0, 40) || ws
  players.set(id, (players.get(id) ?? 0) + 1)
  ws.on('close', () => { const n = players.get(id)! - 1; if (n) players.set(id, n); else players.delete(id) })
  const conn: Conn = { send: (m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)) } }
  ws.on('message', raw => {
    const m = parseClient(String(raw))
    if (m?.t === 'hello') lobby.hello(conn, m.token, m.mode)
    else if (m?.t === 'requeue') lobby.requeue(conn, m.mode)
    else if (m?.t === 'pause') lobby.pause(conn, m.on)
    else if (m?.t === 'quit') lobby.quit(conn)
    else if (m?.t === 'act') { const err = lobby.act(conn, m.a); if (err) conn.send({ t: 'err', msg: err }) }
  })
  ws.on('close', () => lobby.leave(conn))
  // Dead connections (a phone that slept) are found by ping and dropped, which starts the reconnect grace period.
  let alive = true
  ws.on('pong', () => { alive = true })
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 10_000)
  ws.on('close', () => clearInterval(ping))
})

server.listen(PORT, () => console.log(`takeover server on :${PORT}`))
