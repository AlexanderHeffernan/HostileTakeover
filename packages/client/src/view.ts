// Draws a match with PixiJS: sky, skyline, the road and its traffic, both towers, the staff at work, parcels in flight and everything breaking.
// Art is nearest-neighbour scaled; the camera settles on whole (or, on dense screens, half) zoom levels so pixels stay square.
import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture, TilingSprite } from 'pixi.js'
import { CELL, TEAMS, type Team } from '../../shared/src/protocol.ts'
import { caffeinated, canBuild, cost, replaces, manned, notRecruiting, roomRate, COLS, face, GRAVITY, KINDS, mount, muzzle, rect, TOWER_COL, TOWER_W, WALL_W, wallRect, working, type Game, type Kind, type Room, type Shot, type Wall } from '../../shared/src/game.ts'

declare const __V__: string

export const TEAM_TINT: Record<Team, number> = { blue: 0x3d7be0, red: 0xe0483d }
// Strictly side-on: the road is just its edge, level with the lobby floors, with the ground in cross-section below.
// Cars heading right pass behind the towers, cars heading left pass in front of reception; both roll on y = 0.
const ROAD = { asphalt: 0x46464a, edge: 0x262627, ground: 0x2e2e2f, depth: 3 }
const CITY_SCALE = 2 // the city behind is painted at 32 px a storey and drawn at twice that, like the sky
const SKY_SCALE = 2
const SLAB = 6 // floor thickness at the bottom of every room, where staff stand
const mix = (a: number, b: number, k: number) => [16, 8, 0].reduce((o, sh) => o | (Math.round(((a >> sh) & 255) * (1 - k) + ((b >> sh) & 255) * k) << sh), 0)
/** Where staff sit in each room with desks, in px inside its unflipped art. */
const DESK_X: Partial<Record<Kind, number[]>> = { cubicles: [37, 90], lobby: [146] }
/** Where a crew stands to run an attack or defence room, at its controls, in px inside the unflipped art (facing the rival). */
const CREW_X: Partial<Record<Kind, number[]>> = { printroom: [44], breakroom: [33], security: [9], copycenter: [32, 86], mailroom: [42, 92], controlroom: [26, 52] }
/** Where staff stand to get a drink of water, in px inside the unflipped art. */
const COOLER_X: Partial<Record<Kind, number>> = { cubicles: 112 } // just in front of the cooler
// The camera can always see a few floors above the taller tower, however high it gets.
const WORLD = { x0: -5 * CELL, x1: (COLS + 5) * CELL, y0: -16 * CELL, y1: 3 * CELL }
const MIN_ZOOM = 0.5, MAX_ZOOM = 8
const GROUND_PAD = 100 // CSS px of ground you can see below the road, at most
// Build high enough and you leave the sky: day blue, a deck of cloud around floor 25, deep blue, a violet edge of space
// with the first stars, then black space past about floor 90 with a moon and the odd satellite.
const SKY_STOPS: [floor: number, color: number][] = [[4, -1], [20, 0x1d5fd4], [34, 0x2443a8], [48, 0x2c2a7c], [62, 0x1d1550], [78, 0x0c0a26], [95, 0x040410]]
const CLOUD_DECK = 25 // the floor whose bottom the cloud tops sit on
const SPACE = { moon: 118, moonX: 0.62, satellite: 100 } // moonX: where the moon hangs, as a share of the screen width
export const INTRO_FLOOR = 130 // the opening shot starts up here, among the stars
const KIND_LIST = Object.keys(KINDS) as Kind[]

/** The street's sounds, played by the sound module; the view says what is happening where. */
export interface StreetAudio {
  road(level: number): void
  pass(pan: number, vol: number): void
  siren(): { set(pan: number, vol: number, pitch: number): void; stop(): void }
}

export interface Hover { team: Team; room: Room; screen: [number, number] }
export interface View {
  update(g: Game, me: Team): void
  /** The opening shot: start among the stars and sweep down to the street. Resolves when it lands. */
  intro(): Promise<void>
  placing(k: Kind | null): void
  wake(): void
  sound: StreetAudio
  /** The room under a world point, if any. */
  roomAt(wx: number, wy: number): Hover | null
  /** Jump the camera to your own tower, its top floors in view. */
  focus(): void
  /** Where a room of width w goes when the pointer is at this world point, in your tower's columns and floors. */
  spot(wx: number, wy: number, w: number): [c: number, r: number]
  /** Where a wall fixture goes for this world point: your facing column and the floor under the pointer. */
  wallSpot(wx: number, wy: number): [c: number, r: number]
  onTap: (wx: number, wy: number, sx: number, sy: number) => void
  onCancel: () => void
  onHover: (h: Hover | null, sx: number, sy: number) => void
  /** Forget the match: clear its towers, staff and shots, leaving just the street. */
  clear(): void
  /** Team-coloured art for a room, mirrored for red, as a canvas for the interface. */
  art(k: Kind, team: Team): HTMLCanvasElement
}

const loadImg = (src: string) => new Promise<HTMLImageElement | null>(ok => {
  const i = new Image()
  i.onload = () => ok(i)
  i.onerror = () => ok(null) // missing art is skipped, not fatal
  i.src = `${src}?v=${__V__}`
})
const texOf = (i: HTMLImageElement | HTMLCanvasElement) => { const t = Texture.from(i); t.source.scaleMode = 'nearest'; return t }
function pixel(i: HTMLImageElement, x: number, y: number) {
  const c = document.createElement('canvas')
  c.width = i.width; c.height = i.height
  const g = c.getContext('2d')!
  g.drawImage(i, 0, 0)
  const [r, gr, b] = g.getImageData(x, y, 1, 1).data
  return (r << 16) | (gr << 8) | b
}

export async function createView(host: HTMLElement): Promise<View> {
  const [skyImg, farImg, midImg, paperImg, staplerImg, canImg, chipsImg, droneImg, droneTeam, fireImg, hotFireImg, guardImg, guardTeam, cannonImg, cannonTeam, foamImg, foamBurstImg, deckImg, lowImg, planeImg, planeLightsImg, moonImg, satImg, staffImg, staffTeam, ...rest] = await Promise.all([
    loadImg('/sky.png'), loadImg('/city_far.png'), loadImg('/city_mid.png'),
    loadImg('/sprites/paper.png'), loadImg('/sprites/stapler.png'), loadImg('/sprites/can.png'), loadImg('/sprites/chips.png'),
    loadImg('/sprites/drone_strip.png'), loadImg('/sprites/drone_strip_team.png'), loadImg('/walls/wall_firewall_fire.png'), loadImg('/walls/wall_serverfarm_fire.png'), loadImg('/rooms/security_fire.png'), loadImg('/rooms/security_fire_team.png'), loadImg('/rooms/controlroom_fire.png'), loadImg('/rooms/controlroom_fire_team.png'), loadImg('/sprites/foam_strip.png'), loadImg('/sprites/foam_burst_strip.png'), loadImg('/sky/cloud_deck.png'), loadImg('/sky/clouds_low.png'), loadImg('/sprites/plane.png'), loadImg('/sprites/plane_lights.png'), loadImg('/sky/moon.png'), loadImg('/sky/satellite.png'),
    loadImg('/sprites/staff_strip.png'), loadImg('/sprites/staff_strip_team.png'),
    ...[1, 2, 3, 4].map(n => loadImg(`/sprites/car_${n}.png`)), loadImg('/sprites/police.png'), loadImg('/sprites/police_lights.png'),
    ...KIND_LIST.flatMap(k => KINDS[k].wall ? [loadImg(`/walls/wall_${k}.png`), loadImg(`/walls/wall_${k}_team.png`)] : [loadImg(`/rooms/${k}.png`), loadImg(`/rooms/${k}_team.png`)]),
  ])
  const carTex = rest.splice(0, 4).filter(i => i).map(i => texOf(i!))
  const [policeImg, policeLightsImg] = rest.splice(0, 2), policeLights = strip(policeLightsImg, 2), roomImgs = rest
  const roomArt = Object.fromEntries(KIND_LIST.map((k, i) => [k, { base: roomImgs[i * 2], team: roomImgs[i * 2 + 1] }])) as Record<Kind, { base: HTMLImageElement | null; team: HTMLImageElement | null }>
  const roomTex = Object.fromEntries(KIND_LIST.map(k => [k, { base: roomArt[k].base && texOf(roomArt[k].base!), team: roomArt[k].team && texOf(roomArt[k].team!) }])) as Record<Kind, { base: Texture | null; team: Texture | null }>
  const skyTop = pixel(skyImg!, 0, 0), skyBottom = pixel(skyImg!, 0, skyImg!.height - 1)
  function strip(i: HTMLImageElement | null, n = 3) {
    if (!i) return null
    const t = texOf(i), w = Math.round(t.width / n)
    return Array.from({ length: n }, (_, k) => new Texture({ source: t.source, frame: new Rectangle(k * w, 0, w, t.height) }))
  }
  const staffFrames = strip(staffImg), staffTeamFrames = strip(staffTeam)
  const droneFrames = strip(droneImg, 2), droneTeamFrames = strip(droneTeam, 2), fireFrames = strip(fireImg, 4), hotFireFrames = strip(hotFireImg, 4)
  // Interceptor rooms recoil for a moment each time they spray: frame 0 idle, frame 1 firing.
  const sprayFrames: Partial<Record<Kind, { base: Texture[] | null; team: Texture[] | null }>> = {
    security: { base: strip(guardImg, 2), team: strip(guardTeam, 2) }, controlroom: { base: strip(cannonImg, 2), team: strip(cannonTeam, 2) },
  }
  const foamFrames = strip(foamImg, 4), foamBurstFrames = strip(foamBurstImg, 4)
  const shotTex = { paper: [paperImg, staplerImg], lob: [canImg, chipsImg] }

  const dpr = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)))
  const app = new Application()
  await app.init({ background: SKY_STOPS[SKY_STOPS.length - 1][1], antialias: false, resolution: 1, roundPixels: true, preference: 'webgl' })
  host.appendChild(app.canvas)
  Object.assign(app.canvas.style, { width: '100%', height: '100%', display: 'block', imageRendering: 'pixelated' })

  // ---------- scene ----------
  const world = app.stage.addChild(new Container())
  const WIDE = WORLD.x1 - WORLD.x0 + 12000, LEFT = WORLD.x0 - 6000
  const skyFill = world.addChild(new Graphics())
  const stars = world.addChild(new Graphics())
  const twinkles: { x: number; y: number; k: number; a: number }[] = []
  const sky = world.addChild(new TilingSprite({ texture: texOf(skyImg!), width: WIDE, height: skyImg!.height }))
  // The city behind, flat facades at the same storey height as the towers: a hazy downtown, then a street of ordinary blocks.
  // They slide a little slower than the towers as you pan, but stay put vertically so heights compare honestly.
  const skyline = (img: HTMLImageElement | null, scale = CITY_SCALE) => {
    if (!img) return null
    const t = world.addChild(new TilingSprite({ texture: texOf(img), width: WIDE, height: img.height * scale }))
    t.tileScale.set(scale)
    t.position.set(LEFT, -img.height * scale)
    return t
  }
  const cityFar = skyline(farImg), cityMid = skyline(midImg)
  // The city art carries its own haze, so the players' towers read first without fading it here.
  world.addChild(new Graphics()).rect(LEFT, 0, WIDE, ROAD.depth).fill(ROAD.asphalt).rect(LEFT, ROAD.depth, WIDE, 1).fill(ROAD.edge)
    .rect(LEFT, ROAD.depth + 1, WIDE, 4000).fill(ROAD.ground)
  const farTraffic = world.addChild(new Container()) // behind the towers
  const spots = world.addChild(new Graphics()) // where the chosen room can go
  const roomLayer = world.addChild(new Container())
  const wallLayer = world.addChild(new Container()) // fixtures bolted to the facing walls
  const staffLayer = world.addChild(new Container())
  const nearTraffic = world.addChild(new Container()) // in front of reception
  const ghost = world.addChild(new Container())
  const ghostBase = ghost.addChild(new Sprite()), ghostTeam = ghost.addChild(new Sprite())
  ghost.alpha = 0.75
  const marks = world.addChild(new Graphics()) // hp bars, ghost outline
  const shotLayer = world.addChild(new Container())
  const foamLayer = world.addChild(new Container()) // spray streams and splats
  const fx = world.addChild(new Graphics())
  // The sky art is small, so it is drawn twice its size; its top colour goes on forever upward.
  sky.tileScale.set(SKY_SCALE)
  sky.height = skyImg!.height * SKY_SCALE
  sky.position.set(LEFT, -sky.height + 8)
  skyFill.rect(LEFT, sky.y + sky.height - 1, WIDE, 20).fill(skyBottom)
  {
    // Bands of 8 art px blend from one stop to the next; above the last stop it stays night.
    const stops = SKY_STOPS.map(([f, c]) => [-f * CELL, c < 0 ? skyTop : c] as const)
    const top = stops[stops.length - 1][0]
    skyFill.rect(LEFT, top - 200000, WIDE, 200001).fill(stops[stops.length - 1][1])
    for (let y = top; y < sky.y + 8; y += 8) {
      const i = stops.findIndex(([sy]) => sy <= y + 4)
      const c = i <= 0 ? stops[0][1] : mix(stops[i][1], stops[i - 1][1], (y + 4 - stops[i][0]) / (stops[i - 1][0] - stops[i][0]))
      skyFill.rect(LEFT, y, WIDE, 8).fill(i < 0 ? stops[0][1] : c)
    }
    // Stars fade in from about floor 45 and are thick by the time the sky is black. Seeded, so both players see the same sky.
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    // A tile of stars repeated across the whole of space; a fainter copy covers the twilight below it.
    const tile = document.createElement('canvas')
    tile.width = tile.height = 256
    const tg = tile.getContext('2d')!
    const tints = ['255,255,255', '255,255,255', '255,255,255', '207,224,255', '255,233,196']
    for (let i = 0; i < 90; i++) {
      tg.fillStyle = `rgba(${tints[i % tints.length]},${(0.25 + rnd() * 0.75).toFixed(2)})`
      tg.fillRect(Math.floor(rnd() * 256), Math.floor(rnd() * 256), 1, 1)
    }
    const starTex = texOf(tile)
    for (const [from, to, alpha] of [[45, 62, 0.35], [62, 78, 0.7], [78, 600, 1]]) {
      const t = stars.parent!.addChildAt(new TilingSprite({ texture: starTex, width: WIDE, height: (to - from) * CELL }), stars.parent!.getChildIndex(stars))
      t.position.set(LEFT, -to * CELL)
      t.alpha = alpha
    }
    // A faint band of the galaxy across the black, made of dim dust.
    for (let i = 0; i < 5000; i++) {
      const u = rnd() * WIDE, band = -(150 + (u / WIDE) * 60) * CELL, y = band + (rnd() + rnd() + rnd() - 1.5) * 5 * CELL
      stars.rect(Math.round(LEFT + u), Math.round(y), 1, 1).fill({ color: rnd() < 0.5 ? 0x8f86c9 : 0xb8b0e8, alpha: 0.12 + rnd() * 0.18 })
    }
    // Brighter stars that twinkle, as little crosses.
    for (let i = 0; i < 4000; i++) {
      const f = 60 + Math.pow(rnd(), 0.8) * 260
      twinkles.push({ x: Math.round(LEFT + rnd() * WIDE), y: Math.round(-f * CELL), k: rnd() * 10, a: Math.min(1, (f - 60) / 30) })
    }
  }
  const twinkleFx = world.addChild(new Graphics())
  world.setChildIndex(twinkleFx, world.getChildIndex(stars) + 1)
  // The moon hangs far off and barely moves as you pan; a satellite drifts across now and then.
  const moon = moonImg ? world.addChildAt(new Sprite(texOf(moonImg)), world.getChildIndex(stars) + 1) : null
  if (moon) { moon.scale.set(2); moon.anchor.set(0.5) }
  const sat = satImg ? world.addChildAt(new Sprite(texOf(satImg)), world.getChildIndex(stars) + 1) : null
  let satX = 0
  if (sat) { sat.anchor.set(0.5); sat.y = -SPACE.satellite * CELL; satX = WORLD.x0 - 2000 }
  // The tops of a sea of cloud, which a tall enough tower punches up through.
  const deck = deckImg ? world.addChildAt(new TilingSprite({ texture: texOf(deckImg), width: WIDE, height: deckImg.height }), world.getChildIndex(stars) + 1) : null
  // A few separate clouds drift through the blue between floors 5 and 20, slower than the towers as you pan.
  const LOW: [number, number, number, number][] = [[0, 17, 47, 24], [51, 25, 84, 16], [139, 0, 37, 41], [180, 29, 25, 12]]
  const lowClouds: { s: Sprite; x: number; v: number }[] = []
  if (lowImg) {
    const src = texOf(lowImg).source
    for (let i = 0; i < 14; i++) {
      const [x, y, w, h] = LOW[i % LOW.length]
      const s = world.addChildAt(new Sprite(new Texture({ source: src, frame: new Rectangle(x, y, w, h) })), world.getChildIndex(sky) + 1)
      s.scale.set(2); s.anchor.set(0.5, 1); s.alpha = 0.92
      s.y = -(5 + ((i * 7) % 16)) * CELL
      lowClouds.push({ s, x: WORLD.x0 - 800 + ((i * 1237) % (WORLD.x1 - WORLD.x0 + 1600)), v: 3 + (i % 4) * 1.5 })
    }
  }
  // Now and then an airliner crosses far above the cloud deck, lights blinking, leaving a fading contrail.
  const planeLights = strip(planeLightsImg, 2)
  let plane: { box: Container; lights: Sprite; x: number; dir: number; trail: { x: number; t: number }[] } | undefined
  const trailFx = world.addChild(new Graphics())
  let planeWait = 8
  if (deck) {
    deck.tileScale.set(2); deck.height = deckImg!.height * 2; deck.position.set(LEFT, -(CLOUD_DECK + 1) * CELL - deck.height + 40)
    // Below the tops the cloud thins out into the sky over a couple of floors, in 8 px steps like the sky itself.
    const haze = world.addChildAt(new Graphics(), world.getChildIndex(deck))
    const base = pixel(deckImg!, 0, deckImg!.height - 1), y0 = deck.y + deck.height
    for (let i = 0, n = 20; i < n; i++) haze.rect(LEFT, y0 + i * 8, WIDE, 8).fill({ color: base, alpha: 1 - (i + 1) / (n + 1) })
  }

  // ---------- state mirrored from the server ----------
  interface RoomView { box: Container; base: Sprite; team: Sprite; badge: Container; rm: Room; t: Team; flash: number; pop: number; fire: number }
  // Foam puffs along a spray, and splats: each plays its frames once over its life, then goes.
  const foam: { s: Sprite; t0: number; life: number; frames: Texture[] | null; delay: number }[] = []
  // desk: where they sit; away: seconds left on a stretch of the legs before heading back; fast: coffee makes them type faster.
  interface Worker { box: Container; base: Sprite; team: Sprite; x: number; y: number; tx: number; x0: number; x1: number; desk: number; home: number; away: number; next: number; t: number; fade: number; gone: boolean; walkIn: number; frame: number; fast: boolean; face: number }
  interface Car { s: Container; x: number; v: number; pan?: number; lights?: Sprite; siren?: ReturnType<StreetAudio['siren']> }
  interface Bit { x: number; y: number; vx: number; vy: number; life: number; max: number; c: number; s: number; grav: number }
  const rooms = new Map<string, RoomView>()
  interface WallView { box: Container; base: Sprite; fire?: Sprite; fireFrames?: Texture[] | null; w: Wall; t: Team }
  const walls = new Map<string, WallView>()
  const workers = new Map<string, Worker>()
  const cars: Car[] = []
  const shots = new Map<number, { box: Container; kind: Shot['kind']; x: number; y: number; vx: number; vy: number; at: number; rotor?: [Sprite, Sprite | null] }>()
  const bits: Bit[] = []
  // Little numbers that float up off the rooms: cash earned at the desks, new hires at reception.
  const pops: { t: Text; life: number }[] = []
  const earnAt = new Map<string, number>() // room -> seconds until it next shows what it earned
  const popLayer = world.addChild(new Container())
  // Over the ghost when placing would replace something: what goes, or what a top-up costs.
  const ghostLabel = popLayer.addChild(new Text({ text: '', style: { fontFamily: 'Press Start 2P', fontSize: 8, fill: 0xffe48a, stroke: { color: 0x121019, width: 3 } }, textureStyle: { scaleMode: 'nearest' }, resolution: 2 }))
  ghostLabel.anchor.set(0.5, 1)
  ghostLabel.visible = false
  function label(text: string | null, x: number, y: number) {
    ghostLabel.visible = !!text
    if (!text) return
    ghostLabel.text = text
    ghostLabel.scale.x = flip ? -1 : 1
    ghostLabel.position.set(Math.round(x), Math.round(y - 3))
  }
  const tracers: { x0: number; y0: number; x1: number; y1: number; t: number }[] = []
  let last: Game | undefined, me: Team = 'blue', placingKind: Kind | null = null, hover: [number, number] | null = null
  let now = 0, shake = 0, first = true
  // Your tower is always on the left: playing red, the whole world is drawn mirrored about its middle.
  let flip = false
  const MID = (COLS * CELL) / 2
  const sgn = () => (flip ? -1 : 1)

  const sprite = (t: Texture | null) => { const s = new Sprite(t ?? Texture.EMPTY); return s }
  function roomBox(k: Kind, team: Team) {
    const box = new Container()
    const base = box.addChild(sprite(roomTex[k].base)), tm = box.addChild(sprite(roomTex[k].team))
    tm.tint = TEAM_TINT[team]
    // Red's rooms are mirrored so their guns face blue. Recruiting has a sign, so it is only mirrored to undo a mirrored world.
    if (k === 'recruiting' ? flip : team === 'red') { box.scale.x = -1; box.pivot.x = KINDS[k].w * CELL }
    return { box, base, team: tm }
  }

  /** A number that floats up from a world point and fades: drawn crisp, and turned the right way round in a mirrored world. */
  function pop(x: number, y: number, text: string, color: number) {
    const t = popLayer.addChild(new Text({ text, style: { fontFamily: 'Press Start 2P', fontSize: 8, fill: color, stroke: { color: 0x121019, width: 3 } }, textureStyle: { scaleMode: 'nearest' }, resolution: 2 }))
    t.anchor.set(0.5, 1)
    t.scale.x = flip ? -1 : 1
    t.position.set(Math.round(x), Math.round(y))
    pops.push({ t, life: 1.2 })
  }

  function burst(x: number, y: number, n: number, colours: number[], speed: number, up = 0.5, grav = 1, size = 2) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7)
      const max = 0.5 + Math.random() * 0.9
      bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * up, life: max, max, c: colours[i % colours.length], s: size + (Math.random() < 0.3 ? 1 : 0), grav })
    }
  }

  // What a room is doing right now. on: working (fast: next to coffee); empty: it needs staff and has none to run it;
  // null: nothing to show (frames, a full recruiting office, a coffee room with no one working beside it).
  let stateOf: { g: Game; w: Record<Team, Map<number, number>> } | undefined
  function roomState(g: Game, team: Team, rm: Room): 'on' | 'fast' | 'empty' | null {
    if (stateOf?.g !== g) stateOf = { g, w: { blue: working(g.sides.blue), red: working(g.sides.red) } }
    const s = g.sides[team], w = stateOf.w[team], info = KINDS[rm.k]
    if (info.crew) return manned(w, rm) ? 'on' : 'empty'
    if (info.desks) return !w.get(rm.id) ? 'empty' : caffeinated(s, rm) ? 'fast' : 'on'
    if (rm.k === 'recruiting') return notRecruiting(s) ? null : 'on'
    if (rm.k === 'coffee') return s.rooms.some(o => w.get(o.id) && KINDS[o.k].desks && Math.abs(o.r - rm.r) <= 1 && rm.c >= o.c - 1 && rm.c <= o.c + KINDS[o.k].w) ? 'fast' : null
    return null
  }

  // Rooms and staff are keyed by where they stand, not by id, so a room the client shows the moment you build it
  // is the same sprite when the server's copy (with its own id) arrives.
  const place = (team: Team, rm: Room) => `${team}:${rm.k}:${rm.c}:${rm.r}`
  function syncRooms(g: Game) {
    const seen = new Set<string>()
    for (const team of TEAMS) for (const rm of g.sides[team].rooms) {
      const key = place(team, rm)
      seen.add(key)
      let v = rooms.get(key)
      if (!v) {
        const { box, base, team: tm } = roomBox(rm.k, team)
        roomLayer.addChild(box)
        // badge: a staff figure on a dark tab, shown while a room has nobody to run it.
        const badge = box.addChild(new Container()), w = KINDS[rm.k].w * CELL
        badge.addChild(new Graphics().roundRect(-10, -11, 20, 22, 3).fill({ color: 0x121019, alpha: 0.85 })
          .rect(-3, -7, 6, 6).rect(-6, 0, 12, 7).rect(-5, -1, 10, 1).fill(0xf2efe6))
        badge.position.set(w / 2, (CELL - SLAB) / 2)
        badge.visible = false
        v = { box, base, team: tm, badge, rm, t: team, flash: 0, pop: first ? 0 : 1, fire: 0 }
        rooms.set(key, v)
        if (!first) {
          const r = rect(team, rm)
          burst(r.x + r.w / 2, r.y + r.h, 14, [0xd8d2c4, 0xb8b0a0, 0xffffff], 60, 0.6, 0.6)
        }
      }
      if (rm.hp < v.rm.hp) v.flash = 0.18
      v.rm = rm
      const r = rect(team, rm)
      v.box.position.set(r.x, r.y)
    }
    for (const [id, v] of rooms) if (!seen.has(id)) { v.box.destroy({ children: true }); rooms.delete(id) }
  }

  // Wall fixtures: art faces right (blue's facing side) and is mirrored for red. Keyed by floor and kind, like rooms.
  function syncWalls(g: Game) {
    const seen = new Set<string>()
    for (const team of TEAMS) for (const w of g.sides[team].walls) {
      const key = `${team}:${w.k}:${w.r}`
      seen.add(key)
      let v = walls.get(key)
      if (!v) {
        const { box, base } = roomBox(w.k, team)
        box.pivot.x = team === 'red' ? WALL_W : 0
        const flames = w.k === 'firewall' ? fireFrames : w.k === 'serverfarm' ? hotFireFrames : null
        const fire = flames ? box.addChildAt(new Sprite(flames[0]), 0) : undefined // flames behind the grate bars
        wallLayer.addChild(box)
        v = { box, base, fire, fireFrames: flames, w, t: team }
        walls.set(key, v)
        if (!first) { const q = wallRect(team, w.r, w.c); burst(q.x + q.w / 2, q.y + q.h / 2, 10, [0xd8d2c4, 0xffffff], 50, 0.4, 0.6) }
      }
      v.w = w
      const q = wallRect(team, w.r, w.c)
      v.box.position.set(q.x, q.y)
    }
    for (const [k, v] of walls) if (!seen.has(k)) { v.box.destroy({ children: true }); walls.delete(k) }
  }

  // One figure per staffed desk. They work at the desk, and now and then walk to the water cooler, or to a
  // coffee room on the same floor if the rooms in between join up, then come back. New hires walk in along the street.
  const roomX = (team: Team, rm: Room, dx: number) => { const r = rect(team, rm); return team === 'blue' ? r.x + dx : r.x + r.w - dx }
  function breakSpots(g: Game, team: Team, rm: Room) {
    const s = g.sides[team], out: number[] = []
    const cooler = COOLER_X[rm.k]
    if (cooler !== undefined) out.push(roomX(team, rm, cooler))
    for (const o of s.rooms) {
      if (o.k !== 'coffee' || o.r !== rm.r) continue
      const lo = Math.min(o.c, rm.c), hi = Math.max(o.c, rm.c + KINDS[rm.k].w - 1)
      let joined = true
      for (let c = lo; c <= hi; c++) if (!s.rooms.some(q => q.r === rm.r && c >= q.c && c < q.c + KINDS[q.k].w)) joined = false
      if (joined) out.push(roomX(team, o, 30), roomX(team, o, 30)) // coffee wins over water twice as often
    }
    return out
  }
  const breaks = new Map<string, number[]>()
  function syncWorkers(g: Game, hired: Set<Team>) {
    if (!staffFrames) return
    const want = new Map<string, { x0: number; x1: number; y: number; desk: number; team: Team; fast: boolean; face: number }>()
    breaks.clear()
    for (const team of TEAMS) {
      const s = g.sides[team], w = working(s)
      for (const rm of s.rooms) {
        const n = w.get(rm.id) ?? 0, r = rect(team, rm)
        if (!n) continue
        const fast = caffeinated(s, rm), spots = breakSpots(g, team, rm)
        for (let i = 0; i < n; i++) {
          const crew = CREW_X[rm.k], dx = crew?.[i] ?? DESK_X[rm.k]?.[i] ?? r.w / 2
          // Crews stand at the controls facing the machine, which faces the rival.
          want.set(`${place(team, rm)}:${i}`, { x0: r.x + 10, x1: r.x + r.w - 10, y: r.y + r.h - SLAB, desk: roomX(team, rm, dx), team, fast, face: crew ? (team === 'red' ? -1 : 1) : 1 })
          breaks.set(`${place(team, rm)}:${i}`, spots)
        }
      }
    }
    for (const [key, w] of want) {
      let v = workers.get(key)
      if (v?.gone) { v.box.destroy({ children: true }); v = undefined } // still fading out: replace it, don't leave it behind
      if (!v) {
        const box = staffLayer.addChild(new Container())
        const base = box.addChild(new Sprite(staffFrames[0])), team = box.addChild(new Sprite(staffTeamFrames?.[0] ?? Texture.EMPTY))
        base.anchor.set(0.5, 1); team.anchor.set(0.5, 1)
        team.tint = TEAM_TINT[w.team]
        v = { box, base, team, x: w.desk, y: w.y, tx: w.desk, x0: w.x0, x1: w.x1, desk: w.desk, home: w.y, away: 0, next: 4 + Math.random() * 16, t: Math.random() * 3, fade: 0, gone: false, walkIn: 0, frame: 0, fast: w.fast, face: w.face }
        if (!first && hired.has(w.team)) {
          // Arrive from your own edge of the screen and walk along the pavement to the lobby door.
          hired.delete(w.team)
          v.walkIn = 1
          v.x = w.team === 'blue' ? WORLD.x0 + 20 : WORLD.x1 - 20
          v.y = 0
          v.tx = (TOWER_COL[w.team] + TOWER_W / 2) * CELL
          v.fade = 1
        }
        workers.set(key, v)
      }
      // A desk that moved (its room rebuilt elsewhere) means walking back to the new one.
      if (v.desk !== w.desk && !v.walkIn) { v.x = w.desk; v.tx = w.desk; v.away = 0 }
      Object.assign(v, { x0: w.x0, x1: w.x1, desk: w.desk, home: w.y, fast: w.fast, face: w.face })
      if (!v.walkIn) v.y = w.y
    }
    for (const [key, v] of workers) if (!want.has(key)) { v.box.destroy({ children: true }); workers.delete(key) }
  }

  function stepWorkers(dt: number) {
    if (!staffFrames) return
    for (const [key, v] of workers) {
      v.fade = Math.max(0, Math.min(1, v.fade + (v.gone ? -dt : dt) * 3))
      v.box.alpha = v.fade
      if (v.gone && v.fade <= 0) { v.box.destroy({ children: true }); workers.delete(key); continue }
      v.t += dt
      const d = v.tx - v.x
      const walk = (speed: number) => {
        v.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt)
        v.frame = Math.floor(v.t * 8) % 2
        v.box.scale.x = d < 0 ? -1 : 1
      }
      if (v.walkIn === 1) {
        // At the door they go in and appear at their desk.
        walk(46)
        if (Math.abs(d) < 1) { v.walkIn = 2; v.fade = 0; v.x = v.desk; v.tx = v.desk; v.y = v.home }
      } else if (Math.abs(d) >= 1) {
        walk(v.fast ? 46 : 28) // coffee puts a spring in their step
      } else if (v.away > 0) {
        // On a break: stand at the cooler or the coffee machine, sipping.
        v.away -= dt
        v.frame = 0
        if (v.away <= 0) v.tx = v.desk
      } else if (Math.abs(v.x - v.desk) >= 1) {
        // Arrived somewhere that isn't the desk: that was the break spot.
        v.away = 2 + Math.random() * 3
      } else {
        // Working: typing, faster on coffee. Every so often, get up.
        v.frame = Math.floor(v.t * (v.fast ? 7 : 3.5)) % 3 === 0 ? 0 : 2
        v.box.scale.x = v.face
        v.next -= dt
        if (v.next <= 0) {
          v.next = 10 + Math.random() * 15
          const spots = breaks.get(key) ?? []
          v.tx = spots.length ? spots[Math.floor(Math.random() * spots.length)] : v.x0 + Math.random() * (v.x1 - v.x0)
          if (Math.abs(v.tx - v.x) < 1) v.tx = v.desk
        }
      }
      v.base.texture = staffFrames[v.frame]
      if (staffTeamFrames) v.team.texture = staffTeamFrames[v.frame]
      v.box.position.set(Math.round(v.x), Math.round(v.y) - (v.frame === 1 ? 1 : 0))
    }
  }

  // Traffic: a car now and then in each lane, left to right in the far lane and right to left in the near one.
  const carWait = [3 + Math.random() * 6, 3 + Math.random() * 6]
  let policeWait = 20 + Math.random() * 30
  function addCar(lane: number, x?: number) {
    const s = (lane === 0 ? farTraffic : nearTraffic).addChild(new Sprite(carTex[Math.floor(Math.random() * carTex.length)]))
    const dir = lane === 0 ? 1 : -1
    s.anchor.set(0.5, 1)
    s.scale.x = dir
    s.y = 0 // wheels on the road, level with the lobby floor
    cars.push({ s, x: x ?? (dir > 0 ? WORLD.x0 - 80 : WORLD.x1 + 80), v: dir * (55 + Math.random() * 30) })
  }
  // The street is already busy when you arrive.
  if (carTex.length) for (let i = 0; i < 4; i++) addCar(i % 2, WORLD.x0 + (i + Math.random()) * (WORLD.x1 - WORLD.x0) / 4)
  // Now and then a police car tears past, lights flashing and siren wailing.
  function addPolice() {
    const lane = Math.random() < 0.5 ? 0 : 1, dir = lane === 0 ? 1 : -1
    const box = (lane === 0 ? farTraffic : nearTraffic).addChild(new Container())
    const body = box.addChild(new Sprite(texOf(policeImg!))), lights = box.addChild(new Sprite(policeLights![0]))
    body.anchor.set(0.5, 1); lights.anchor.set(0.5, 1)
    box.scale.x = dir // the light strip flips with the car, so red stays at the back
    cars.push({ s: box, x: dir > 0 ? WORLD.x0 - 300 : WORLD.x1 + 300, v: dir * 190, lights, siren: view.sound.siren() })
  }
  function stepCars(dt: number) {
    if (!carTex.length) return
    for (let lane = 0; lane < 2; lane++) {
      carWait[lane] -= dt
      if (carWait[lane] > 0) continue
      carWait[lane] = 3 + Math.random() * 6
      addCar(lane)
    }
    if (policeImg && policeLights && (policeWait -= dt) <= 0) { policeWait = 35 + Math.random() * 50; addPolice() }
    // How much of the street you can hear: all of it while the road is on screen, fading over a screen's height above it.
    const sw = app.screen.width, sh = app.screen.height
    const hear = Math.max(0, Math.min(1, 1 - (cam.y - sh) / sh))
    view.sound.road(hear)
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i]
      c.x += c.v * dt
      c.s.x = Math.round(c.x)
      const pan = (toScreen(c.x) / sw) * 2 - 1
      if (c.pan !== undefined && Math.sign(c.pan) !== Math.sign(pan) && !c.siren) view.sound.pass(Math.sign(c.v), hear * (c.s.parent === nearTraffic ? 1 : 0.6))
      c.pan = pan
      if (c.lights) c.lights.texture = policeLights![Math.floor(now * 6) % 2]
      // Higher while it comes toward the middle of the screen, lower once it has gone by.
      c.siren?.set(pan, hear * Math.max(0, 1 - Math.abs(pan) / 2.5), Math.sign(c.v) !== Math.sign(pan) ? 1.04 : 0.95)
      if (c.x < WORLD.x0 - 400 || c.x > WORLD.x1 + 400) { c.siren?.stop(); c.s.destroy({ children: true }); cars.splice(i, 1) }
    }
  }

  function syncShots(g: Game) {
    const seen = new Set<number>()
    for (const sh of g.shots) {
      seen.add(sh.id)
      let v = shots.get(sh.id)
      if (!v) {
        const box = shotLayer.addChild(new Container())
        let rotor: [Sprite, Sprite | null] | undefined
        if (sh.kind === 'drone') {
          if (droneFrames) {
            const b = box.addChild(new Sprite(droneFrames[0])), t = droneTeamFrames ? box.addChild(new Sprite(droneTeamFrames[0])) : null
            b.anchor.set(0.5); if (t) { t.anchor.set(0.5); t.tint = TEAM_TINT[sh.team] }
            rotor = [b, t]
          }
        } else {
          // Every other sheet is a stapler; every other snack is a bag of chips.
          const img = shotTex[sh.kind][sh.id % 3 === 0 ? 1 : 0]
          if (img) box.addChild(new Sprite(texOf(img))).anchor.set(0.5)
        }
        v = { box, kind: sh.kind, x: sh.x, y: sh.y, vx: sh.vx, vy: sh.vy, at: now, rotor }
        shots.set(sh.id, v)
      }
      Object.assign(v, { x: sh.x, y: sh.y, vx: sh.vx, vy: sh.vy, at: now })
    }
    for (const [id, v] of shots) if (!seen.has(id)) { v.box.destroy({ children: true }); shots.delete(id) }
  }

  function events(g: Game) {
    for (const e of g.ev) {
      if (e.e === 'fire') {
        const rm = g.sides[e.team].rooms.find(o => o.id === e.room)
        if (rm) { const [x, y] = muzzle(e.team, rm); burst(x, y, 8, [0xffffff, 0xe8e4dc], 50, 0.2, 0.1) }
      } else if (e.e === 'hit') {
        burst(e.x, e.y, 18, [0xffffff, 0xf4efe2, 0xc9a26a, 0x8a8a8a], 110, 0.6, 1)
        if (e.team === me) shake = Math.max(shake, 2)
      } else if (e.e === 'miss') {
        burst(e.x, e.y, 10, [0xb8b4ac, 0x8f8b84, 0xc9a26a], 70, 0.9, 1)
      } else if (e.e === 'block') {
        if (e.k === 'firewall') burst(e.x, e.y, 16, [0xffb03a, 0xff6a2a, 0xffe48a, 0x4a4a4a], 60, 1.2, -0.3)
        else if (e.k === 'serverfarm') burst(e.x, e.y, 16, [0xbfe8ff, 0x7fc8ff, 0xffffff, 0x4a4a4a], 60, 1.2, -0.3)
        else {
          // Security: a stream of foam from the nozzle to the snack or drone, which vanishes in a splat; the room recoils.
          const v = [...rooms.values()].find(o => o.t === e.team && o.rm.id === e.by)
          if (v) {
            v.fire = 0.18
            const [x0, y0] = muzzle(e.team, v.rm), d = Math.hypot(e.x - x0, e.y - y0), n = Math.max(2, Math.round(d / 9))
            for (let i = 0; i <= n; i++) {
              const k = i / n, s = foamLayer.addChild(new Sprite(foamFrames?.[i % 4] ?? Texture.EMPTY))
              s.anchor.set(0.5)
              s.position.set(Math.round(x0 + (e.x - x0) * k), Math.round(y0 + (e.y - y0) * k + Math.sin(k * Math.PI) * -d * 0.06))
              foam.push({ s, t0: now, life: 0.35, frames: null, delay: k * 0.12 })
            }
          }
          const s = foamLayer.addChild(new Sprite(foamBurstFrames?.[0] ?? Texture.EMPTY))
          s.anchor.set(0.5); s.position.set(Math.round(e.x), Math.round(e.y))
          foam.push({ s, t0: now, life: 0.45, frames: foamBurstFrames, delay: 0.1 })
          burst(e.x, e.y, 8, [0xffffff, 0xdff3ff, e.shot === 'drone' ? 0x6e6e6e : 0xe0483d], 60, 0.2, 1)
        }
      } else if (e.e === 'unbolt') {
        const q = wallRect(e.team, e.r, e.c)
        burst(q.x + q.w / 2, q.y + q.h / 2, 14, [0x9a9a9a, 0x6e6e6e, TEAM_TINT[e.team]], 90, 0.4, 1.2, 3)
      } else if (e.e === 'hire') {
        // A new hire signs in at reception.
        const lobby = g.sides[e.team].rooms.find(o => o.k === 'lobby')
        if (lobby) { const r = rect(e.team, lobby); const x = r.x + (e.team === 'blue' ? 146 : r.w - 146); pop(x, r.y + 18, '+1 staff', e.team === 'blue' ? 0x9cc2ff : 0xffa49c); burst(x, r.y + 30, 10, [0xffd75e, 0xffffff], 40, 0.8, 0.4) }
      } else if (e.e === 'destroy') {
        const r = rect(e.team, { id: 0, k: e.k, c: e.c, r: e.r, hp: 0, cd: 0, paid: 0 })
        for (let i = 0; i < KINDS[e.k].w * 3; i++) burst(r.x + Math.random() * r.w, r.y + Math.random() * r.h, 12, [0x9a9a9a, 0x6e6e6e, 0xf2e8d5, TEAM_TINT[e.team], 0xffffff], 140, 0.5, 1.2, 3)
        shake = Math.max(shake, e.k === 'lobby' ? 10 : 5)
      }
    }
  }

  // ---------- per frame ----------
  function draw(dt: number) {
    // Shots carry on along their arc between snapshots.
    for (const v of shots.values()) {
      const t = Math.min(0.15, now - v.at)
      const x = v.x + v.vx * t, y = v.y + v.vy * t + (v.kind === 'lob' ? 0.5 * GRAVITY * t * t : 0)
      v.box.position.set(Math.round(x), Math.round(y))
      if (v.kind === 'lob') v.box.rotation = Math.round(((now * 7) % (Math.PI * 2)) / (Math.PI / 4)) * (Math.PI / 4)
      else if (v.kind === 'paper') v.box.rotation = Math.round(Math.sin(now * 20 + v.x) * 2) * (Math.PI / 8) // fluttering
      else if (v.rotor && droneFrames) {
        const f = Math.floor(now * 16) % 2
        v.rotor[0].texture = droneFrames[f]
        if (v.rotor[1] && droneTeamFrames) v.rotor[1].texture = droneTeamFrames[f]
        v.box.scale.x = v.vx < -8 ? -1 : v.vx > 8 ? 1 : v.box.scale.x
      }
    }
    for (const v of walls.values()) {
      if (v.fire && v.fireFrames) {
        v.fire.texture = v.fireFrames[Math.floor(now * 10 + v.w.r) % v.fireFrames.length]
        v.fire.alpha = 0.25 + 0.75 * Math.max(0, v.w.hp / KINDS[v.w.k].hp) // the flames die down as it wears out
      }
    }
    for (let i = foam.length - 1; i >= 0; i--) {
      const f = foam[i], k = (now - f.t0 - f.delay) / f.life
      f.s.visible = k >= 0
      if (k >= 1) { f.s.destroy(); foam.splice(i, 1); continue }
      if (k < 0) continue
      if (f.frames) f.s.texture = f.frames[Math.min(3, Math.floor(k * 4))]
      else f.s.alpha = 1 - k * k
    }
    // Rooms pop in when built and flash when hit.
    marks.clear()
    for (const v of rooms.values()) {
      v.flash = Math.max(0, v.flash - dt)
      const spray = sprayFrames[v.rm.k]
      if (spray?.base) {
        v.fire = Math.max(0, v.fire - dt)
        const f = v.fire > 0 ? 1 : 0
        v.base.texture = spray.base[f]
        if (spray.team) v.team.texture = spray.team[f]
      }
      // Lit rooms breathe; rooms with nobody to run them go dark and show who they're missing.
      const st = last ? roomState(last, v.t, v.rm) : null
      const dark = st === 'empty'
      // Working rooms dip a little and come back up to full light, twice as quick and warmer next to coffee.
      const k = st === 'on' || st === 'fast' ? 0.5 - 0.5 * Math.sin(now * (st === 'fast' ? 5.5 : 2.75) + v.rm.c + v.rm.r * 1.7) : 0
      v.base.tint = v.flash > 0 ? 0xffb0a0 : dark ? 0x5a586c : mix(0xffffff, st === 'fast' ? 0xf0d49c : 0xdcd6cc, k)
      v.team.alpha = dark ? 0.45 : 1
      v.badge.visible = dark
      if (dark) v.badge.alpha = 0.75 + 0.25 * Math.sin(now * 2.5)
      if (v.pop > 0) {
        v.pop = Math.max(0, v.pop - dt * 5)
        const k = 1 + 0.12 * Math.sin(v.pop * Math.PI)
        v.box.scale.y = k
        v.box.y = rect(v.t, v.rm).y - (k - 1) * CELL
      }
      const max = KINDS[v.rm.k].hp
      if (v.rm.hp < max) {
        const r = rect(v.t, v.rm), w = r.w - 16
        marks.rect(r.x + 8, r.y + 3, w, 3).fill(0x1d1b22).rect(r.x + 8, r.y + 3, Math.max(1, Math.round(w * v.rm.hp / max)), 3).fill(v.rm.hp < max * 0.35 ? 0xe0483d : 0x7ed957)
      }
    }
    // Every few seconds each working desk room shows what it has earned since.
    if (last) for (const team of TEAMS) {
      const s = last.sides[team], w = working(s)
      for (const rm of s.rooms) {
        const n = w.get(rm.id) ?? 0
        if (!n || !KINDS[rm.k].desks) continue
        const fast = caffeinated(s, rm), r = rect(team, rm), key = place(team, rm)
        const every = fast ? 2 : 3
        const left = (earnAt.get(key) ?? every * (0.3 + Math.random() * 0.7)) - dt
        if (left <= 0) { pop(r.x + r.w / 2, r.y + 14, `+$${Math.round(n * roomRate(s, rm) * every)}`, 0x7ee05a); earnAt.set(key, every) }
        else earnAt.set(key, left)
      }
    }
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i]
      p.life -= dt
      if (p.life <= 0) { p.t.destroy(); pops.splice(i, 1); continue }
      p.t.y -= dt * 14
      p.t.alpha = Math.min(1, p.life * 2)
    }
    // The rival room your mailrooms are focused on wears a pulsing crosshair.
    const tgt = last?.sides[TEAMS.find(t => t !== me)!].rooms.find(o => o.id === last!.sides[me].target)
    if (tgt) {
      const q = rect(TEAMS.find(t => t !== me)!, tgt), a = 0.6 + 0.4 * Math.sin(now * 8), cx = q.x + q.w / 2, cy = q.y + q.h / 2
      marks.rect(q.x + 1, q.y + 1, q.w - 2, q.h - 2).stroke({ width: 2, color: 0xffe48a, alpha: a })
        .moveTo(cx - 12, cy).lineTo(cx - 4, cy).moveTo(cx + 4, cy).lineTo(cx + 12, cy)
        .moveTo(cx, cy - 12).lineTo(cx, cy - 4).moveTo(cx, cy + 4).lineTo(cx, cy + 12).stroke({ width: 2, color: 0xffe48a, alpha: a })
    }
    // Placing: every free spot is outlined; the one under the pointer shows the room itself.
    spots.clear()
    ghost.visible = false
    ghostLabel.visible = false
    if (placingKind && last && KINDS[placingKind].wall) {
      const s = last.sides[me], top = Math.max(...s.rooms.map(o => o.r))
      for (let r = 0; r <= top; r++) {
        if (canBuild({ ...last, sides: { ...last.sides, [me]: { ...s, cash: 1e9 } } }, me, placingKind, face(me), r)) continue
        // Open floors in white; a worn fixture of this kind, ready to top up, in gold. Other fixtures can be replaced but aren't flagged.
        const old = s.walls.find(o => o.r === r)
        if (old && old.k !== placingKind) continue
        const q = wallRect(me, r, mount(s, me, r)), c = old ? 0xffe48a : 0xffffff
        spots.rect(q.x + 2, q.y + 2, q.w - 4, q.h - 4).fill({ color: c, alpha: 0.12 }).stroke({ width: 1, color: c, alpha: 0.7 })
      }
      if (hover) {
        const [c, r] = view.wallSpot(hover[0], hover[1])
        if (c >= 0 && r >= 0) {
          const ok = !canBuild(last, me, placingKind, c, r), q = wallRect(me, r, (m => (m < 0 ? face(me) : m))(mount(last.sides[me], me, r)))
          ghostBase.texture = roomTex[placingKind].base ?? Texture.EMPTY
          ghostTeam.texture = roomTex[placingKind].team ?? Texture.EMPTY
          ghostTeam.tint = TEAM_TINT[me]
          ghostBase.tint = ok ? 0xffffff : 0xff8070
          ghost.scale.x = me === 'red' ? -1 : 1
          ghost.pivot.x = me === 'red' ? WALL_W : 0
          ghost.position.set(q.x, q.y)
          ghost.visible = true
          marks.rect(q.x, q.y, q.w, q.h).stroke({ width: 2, color: ok ? 0x7ed957 : 0xe0483d })
          const old = ok ? replaces(last.sides[me], placingKind, c, r).wall : undefined
          label(!old ? null : old.k === placingKind ? `Refill $${cost(last, me, placingKind, c, r)}` : `Replace ${KINDS[old.k].name}`, q.x + q.w / 2, q.y)
        }
      }
    } else if (placingKind && last) {
      const w = KINDS[placingKind].w
      const top = Math.max(...last.sides[me].rooms.map(o => o.r)) + 1
      for (let r = 1; r <= top; r++) for (let c = 0; c + w <= TOWER_W; c++) {
        if (replaces(last.sides[me], placingKind, c, r).gone.length) continue // building over rooms works, but only open spots are lit
        if (canBuild({ ...last, sides: { ...last.sides, [me]: { ...last.sides[me], cash: 1e9 } } }, me, placingKind, c, r)) continue
        const x = (TOWER_COL[me] + c) * CELL, y = -(r + 1) * CELL
        spots.rect(x + 2, y + 2, w * CELL - 4, CELL - 4).fill({ color: 0xffffff, alpha: 0.12 }).stroke({ width: 1, color: 0xffffff, alpha: 0.7 })
      }
      if (hover) {
        const [c, r] = view.spot(hover[0], hover[1], w)
        if (r >= 1) {
          const ok = !canBuild(last, me, placingKind, c, r)
          ghostBase.texture = roomTex[placingKind].base ?? Texture.EMPTY
          ghostTeam.texture = roomTex[placingKind].team ?? Texture.EMPTY
          ghostTeam.tint = TEAM_TINT[me]
          ghostBase.tint = ok ? 0xffffff : 0xff8070
          const mirror = placingKind === 'recruiting' ? flip : me === 'red'
          ghost.scale.x = mirror ? -1 : 1
          ghost.pivot.x = mirror ? w * CELL : 0
          ghost.position.set((TOWER_COL[me] + c) * CELL, -(r + 1) * CELL)
          ghost.visible = true
          marks.rect((TOWER_COL[me] + c) * CELL, -(r + 1) * CELL, w * CELL, CELL).stroke({ width: 2, color: ok ? 0x7ed957 : 0xe0483d })
          // Over your own rooms it's a replacement: say what goes, and mark cells left over, which become steel frames.
          const { gone, fill } = ok ? replaces(last.sides[me], placingKind, c, r) : { gone: [], fill: [] }
          const names = [...new Set(gone.map(o => KINDS[o.k].name))]
          label(gone.length ? `Replace ${names.join(' + ')}` : null, (TOWER_COL[me] + c + w / 2) * CELL, -(r + 1) * CELL)
          for (const i of fill) marks.rect((TOWER_COL[me] + i) * CELL + 2, -(r + 1) * CELL + 2, CELL - 4, CELL - 4).stroke({ width: 1, color: 0xffe48a, alpha: 0.8 })
          // A coffee room perks up every desk room it touches: show that block, and which rooms it would reach.
          if (placingKind === 'coffee') {
            const x0 = Math.max(0, c - 1), x1 = Math.min(TOWER_W, c + 2)
            marks.rect((TOWER_COL[me] + x0) * CELL, -(r + 2) * CELL, (x1 - x0) * CELL, 3 * CELL).stroke({ width: 1, color: 0xffe48a, alpha: 0.9 })
            for (const o of last.sides[me].rooms) {
              if (!KINDS[o.k].desks || Math.abs(o.r - r) > 1 || o.c > c + 1 || o.c + KINDS[o.k].w < c) continue
              const q = rect(me, o)
              marks.rect(q.x, q.y, q.w, q.h).fill({ color: 0xffe48a, alpha: 0.22 })
            }
          }
        }
      }
    }
    // Debris, paper and smoke.
    fx.clear()
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i]
      b.life -= dt
      if (b.life <= 0) { bits.splice(i, 1); continue }
      b.vy += GRAVITY * 0.6 * b.grav * dt
      b.x += b.vx * dt; b.y += b.vy * dt
      if (b.y > 0 && b.grav > 0) { b.y = 0; b.vy *= -0.3; b.vx *= 0.6 }
      fx.rect(Math.round(b.x), Math.round(b.y), b.s, b.s).fill({ color: b.c, alpha: Math.min(1, (b.life / b.max) * 2) })
    }
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i], k = (now - t.t) / 0.15
      if (k >= 1) { tracers.splice(i, 1); continue }
      fx.moveTo(t.x0, t.y0).lineTo(t.x1, t.y1).stroke({ width: 2, color: 0xbfefff, alpha: 1 - k })
    }
  }

  // ---------- camera ----------
  function setZoom(z: number, fx0: number, fy0: number) {
    z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z))
    const wx = (fx0 - cam.x) / cam.z, wy = (fy0 - cam.y) / cam.z
    cam.z = z
    cam.x = fx0 - wx * z
    cam.y = fy0 - wy * z
    clampPan()
  }
  const STEP = dpr >= 2 ? 0.5 : 1
  const snapTarget = (z: number, dir: number) => {
    const q = z / STEP
    const t = dir > 0.12 ? Math.ceil(q - 0.1) : dir < -0.12 ? Math.floor(q + 0.1) : Math.round(q)
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, t * STEP))
  }
  const cam = { x: 0, y: 0, z: 1 }
  let flight: { t0: number; dur: number; from: number; to: number; done: () => void } | undefined
  let anim: { from: number; to: number; t0: number; fx: number; fy: number } | undefined
  const animateZoom = (to: number, fx0: number, fy0: number) => { anim = { from: cam.z, to, t0: now, fx: fx0, fy: fy0 } }
  function clampPan() {
    const z = cam.z, sw = app.screen.width, sh = app.screen.height
    cam.x = (WORLD.x1 - WORLD.x0) * z < sw ? (sw - (WORLD.x1 + WORLD.x0) * z) / 2 : Math.max(sw - WORLD.x1 * z, Math.min(-WORLD.x0 * z, cam.x))
    // Never more than GROUND_PAD of ground below the road; up to a few floors above the taller tower.
    cam.y = Math.max(sh - GROUND_PAD * dpr, Math.min(-WORLD.y0 * z, cam.y))
  }
  function resize() {
    app.renderer.resize(Math.round(host.clientWidth * dpr), Math.round(host.clientHeight * dpr))
    clampPan()
  }
  new ResizeObserver(resize).observe(host)
  window.visualViewport?.addEventListener('resize', resize)
  resize()
  // Start with both towers and the gap between them filling the width, the grass low on the screen.
  // Frame from one cell left of blue's tower to one cell right of red's.
  const span = (TOWER_COL.red + TOWER_W + 1 - (TOWER_COL.blue - 1)) * CELL
  // Your build bar runs down the left (your tower is always on the left), so frame the towers in the space beside it.
  const sideBar = (host.clientHeight <= 500 ? 166 : 236) * dpr
  cam.z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor((app.screen.width - sideBar) / span / STEP) * STEP))
  cam.x = sideBar + (app.screen.width - sideBar) / 2 - (COLS * CELL / 2) * cam.z
  // Grass sits just above the build bar (about 128 CSS px tall, 96 on landscape phones), so the lobby is never behind it.
  const groundY = () => app.screen.height - 40 * dpr
  cam.y = groundY()
  clampPan()

  app.ticker.add(t => {
    const dt = Math.min(0.1, t.deltaMS / 1000)
    now += dt
    if (flight) {
      // Quartic ease in and out: a slow drift among the stars, a plunge through the sky, then it settles on the street.
      const k = Math.min(1, (now - flight.t0) / flight.dur), e = k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2
      cam.y = flight.from + (flight.to - flight.from) * e
      if (k >= 1) { shake = 3; const done = flight.done; flight = undefined; clampPan(); done() }
    }
    if (anim) {
      const k = Math.min(1, (now - anim.t0) / 0.16)
      setZoom(anim.from + (anim.to - anim.from) * (1 - Math.pow(1 - k, 3)), anim.fx, anim.fy)
      if (k >= 1) anim = undefined
    }
    if (keys.size && !flight) {
      const v = 700 * dpr * dt, k = (a: string, b: string) => (keys.has(a) || keys.has(b) ? 1 : 0)
      cam.x += (k('arrowleft', 'a') - k('arrowright', 'd')) * v
      cam.y += (k('arrowup', 'w') - k('arrowdown', 's')) * v
      clampPan()
    }
    shake = Math.max(0, shake - dt * 20)
    const sx = shake ? (Math.random() - 0.5) * shake * dpr : 0, sy = shake ? (Math.random() - 0.5) * shake * dpr : 0
    world.scale.set(flip ? -cam.z : cam.z, cam.z)
    world.position.set(Math.round(cam.x + (flip ? 2 * MID * cam.z : 0) + sx), Math.round(cam.y + sy))
    // The sky drifts slowly and sits a little behind the towers as you pan (parallax). pan: the screen's left edge, in world px
    // as if unmirrored; offsets flip with the world so the parallax runs the right way on screen.
    const pan = -cam.x / cam.z, k = sgn()
    sky.tilePosition.x = Math.round(k * pan * 0.3 - now * 3) * SKY_SCALE
    if (cityFar) cityFar.tilePosition.x = Math.round(k * pan * 0.08 / CITY_SCALE) * CITY_SCALE
    if (deck) deck.tilePosition.x = Math.round(k * pan * 0.2 / 2 - now * 2) * 2
    const sw = app.screen.width
    if (moon) moon.position.set(Math.round(toWorld(sw * SPACE.moonX, 0)[0] - k * pan * 0.03), -SPACE.moon * CELL)
    if (sat) {
      satX += dt * 22
      if (satX > WORLD.x1 + 1500) satX = WORLD.x0 - 1500 - Math.random() * 3000
      sat.position.set(Math.round(satX), Math.round(-SPACE.satellite * CELL + Math.sin(now * 0.3) * 6))
    }
    for (const c of lowClouds) {
      c.x += c.v * dt
      if (c.x > WORLD.x1 + 900) c.x = WORLD.x0 - 900
      c.s.x = Math.round(c.x - k * pan * 0.15)
    }
    trailFx.clear()
    if (planeImg && planeLights) {
      if (!plane && (planeWait -= dt) <= 0) {
        const dir = Math.random() < 0.5 ? 1 : -1, box = world.addChildAt(new Container(), world.getChildIndex(trailFx) + 1)
        box.addChild(new Sprite(texOf(planeImg))).anchor.set(0.5)
        const lights = box.addChild(new Sprite(planeLights[0])); lights.anchor.set(0.5)
        box.scale.x = dir; box.y = -(34 + Math.random() * 18) * CELL
        plane = { box, lights, x: dir > 0 ? WORLD.x0 - 400 : WORLD.x1 + 400, dir, trail: [] }
      }
      if (plane) {
        plane.x += plane.dir * 70 * dt
        plane.box.x = Math.round(plane.x)
        plane.lights.texture = planeLights[Math.floor(now * 2) % 2]
        if (!plane.trail.length || Math.abs(plane.trail[plane.trail.length - 1].x - plane.x) >= 8) plane.trail.push({ x: plane.x - plane.dir * 20, t: now })
        plane.trail = plane.trail.filter(p => now - p.t < 9)
        for (const p of plane.trail) {
          const k = (now - p.t) / 9
          trailFx.rect(Math.round(p.x) - 4, Math.round(plane.box.y + 1 - k * 2), 8, 2 + Math.round(k * 2)).fill({ color: 0xffffff, alpha: 0.55 * (1 - k) })
        }
        if (plane.x < WORLD.x0 - 900 || plane.x > WORLD.x1 + 900) { plane.box.destroy({ children: true }); plane = undefined; planeWait = 20 + Math.random() * 25 }
      }
    }
    twinkleFx.clear()
    const top = -cam.y / cam.z, bottom = top + app.screen.height / cam.z
    if (top < -45 * CELL) for (const s of twinkles) {
      if (s.y < top - 4 || s.y > bottom + 4) continue
      const a = s.a * (0.45 + 0.55 * Math.abs(Math.sin(now * 1.3 + s.k)))
      twinkleFx.rect(s.x, s.y, 1, 1).fill({ color: 0xffffff, alpha: a })
      if (a > 0.7) twinkleFx.rect(s.x - 1, s.y, 3, 1).rect(s.x, s.y - 1, 1, 3).fill({ color: 0xdfe8ff, alpha: (a - 0.7) * 2 })
    }
    if (cityMid) cityMid.tilePosition.x = Math.round(k * pan * 0.16 / CITY_SCALE) * CITY_SCALE
    stepCars(dt)
    stepWorkers(dt)
    draw(dt)
  })

  // ---------- input: click or tap, drag to pan, pinch, wheel, keys ----------
  const el = app.canvas
  el.style.touchAction = 'none'
  const pts = new Map<number, { x: number; y: number }>()
  let moved = 0, pinch: { d: number; z0: number; mx: number; my: number } | undefined
  const local = (e: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect(), k = el.width / (r.width || 1)
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k] as const
  }
  const view_ = (wx: number) => (flip ? 2 * MID - wx : wx) // world x to on-screen (camera) x, and back: it is its own inverse
  const toWorld = (x: number, y: number) => [view_((x - cam.x) / cam.z), (y - cam.y) / cam.z] as const
  const toScreen = (wx: number) => cam.x + view_(wx) * cam.z
  const mid = () => { const [a, b] = [...pts.values()]; return [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y)] as const }
  function roomAt(wx: number, wy: number): Hover | null {
    if (!last) return null
    for (const team of TEAMS) for (const rm of last.sides[team].rooms) {
      const r = rect(team, rm)
      if (wx >= r.x && wx < r.x + r.w && wy >= r.y && wy < r.y + r.h) return { team, room: rm, screen: [0, 0] }
    }
    return null
  }
  function hoverAt(e: PointerEvent) {
    const [x, y] = local(e), [wx, wy] = toWorld(x, y)
    hover = [wx, wy]
    const h = placingKind ? null : roomAt(wx, wy)
    view.onHover(h, e.clientX, e.clientY)
  }

  el.addEventListener('contextmenu', e => e.preventDefault())
  el.addEventListener('pointerdown', e => {
    if (flight) { flight.t0 = now - flight.dur; return } // impatient: land now
    if (e.isPrimary) pts.clear() // a new first finger: anything still tracked is stale
    el.setPointerCapture(e.pointerId)
    const [x, y] = local(e)
    pts.set(e.pointerId, { x, y })
    moved = 0
    anim = undefined
    if (e.button === 2) { view.onCancel(); moved = 99 }
    if (pts.size === 2) { const [mx, my, d] = mid(); pinch = { d, z0: cam.z, mx, my } }
  })
  el.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') hoverAt(e)
    const p = pts.get(e.pointerId)
    if (!p) return
    const [x, y] = local(e)
    const dx = x - p.x, dy = y - p.y
    p.x = x; p.y = y
    if (pts.size === 1) {
      moved += (Math.abs(dx) + Math.abs(dy)) / dpr
      if (moved > 5) { cam.x += dx; cam.y += dy; clampPan(); view.onHover(null, 0, 0) }
    } else if (pts.size === 2 && pinch) {
      moved = 99
      const [mx, my, d] = mid()
      cam.x += mx - pinch.mx; cam.y += my - pinch.my
      pinch.mx = mx; pinch.my = my
      setZoom(pinch.z0 * d / pinch.d, mx, my)
    }
  })
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { hover = null; view.onHover(null, 0, 0) } })
  el.addEventListener('pointerup', e => {
    if (!pts.has(e.pointerId)) return
    if (pts.size === 1 && moved <= 5) {
      const [x, y] = local(e), [wx, wy] = toWorld(x, y)
      hover = [wx, wy]
      view.onTap(wx, wy, e.clientX, e.clientY)
    }
    pts.delete(e.pointerId)
    if (pinch && pts.size < 2) { animateZoom(snapTarget(cam.z, cam.z - pinch.z0), pinch.mx, pinch.my); pinch = undefined }
  })
  // A finger the browser stops reporting must not leave a ghost touch behind, or every later tap reads as a pinch.
  const forget = (e: PointerEvent) => { if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId); pinch = undefined }
  el.addEventListener('pointercancel', forget)
  el.addEventListener('lostpointercapture', forget)
  const reset = () => { pts.clear(); pinch = undefined; keys.clear() }
  document.addEventListener('visibilitychange', reset)
  window.addEventListener('blur', reset)

  // A mouse wheel always zooms toward the pointer, a level per notch (smooth-scrolling mice too); drag with the mouse to pan.
  // A trackpad pans with two fingers and zooms with a pinch (sent as ctrl+wheel). Mice and trackpads can send identical
  // vertical events, so a scroll only counts as a trackpad pan once its gesture has moved sideways, which a mouse
  // wheel never does and two fingers always do.
  let wheel: { z0: number; timer: number; fx: number; fy: number } | undefined
  let padGesture = false, lastWheel = 0
  el.addEventListener('wheel', e => {
    e.preventDefault()
    if (flight) return
    const [x, y] = local(e)
    const dy = e.deltaY || e.deltaX
    if (e.timeStamp - lastWheel > 250) padGesture = false
    lastWheel = e.timeStamp
    // A trackpad also gives itself away on its very first event in Chrome and Safari: wheelDeltaY is 3x deltaY there, not a
    // multiple of a mouse notch (120). So a scroll that starts straight up or down pans instead of nudging the zoom.
    const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
    if (!e.ctrlKey && !e.shiftKey && e.deltaMode === 0 && (e.deltaX !== 0 || (wd !== undefined && wd !== 0 && wd % 120 !== 0))) padGesture = true
    const pad = !e.ctrlKey && padGesture
    if (pad) { anim = undefined; cam.x -= e.deltaX * dpr; cam.y -= e.deltaY * dpr; clampPan(); return }
    const notch = !e.ctrlKey && (e.deltaMode !== 0 || Math.abs(dy) >= 50)
    if (notch) {
      const from = anim ? anim.to : cam.z
      animateZoom(snapTarget(from - Math.sign(dy) * STEP, -Math.sign(dy)), x, y)
      return
    }
    anim = undefined
    if (!wheel) wheel = { z0: cam.z, timer: 0, fx: x, fy: y }
    setZoom(cam.z * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.005)), x, y)
    clearTimeout(wheel.timer)
    wheel.fx = x; wheel.fy = y
    wheel.timer = window.setTimeout(() => { const w = wheel!; wheel = undefined; animateZoom(snapTarget(cam.z, cam.z - w.z0), w.fx, w.fy) }, 140)
  }, { passive: false })

  // Arrow keys pan (letters are build shortcuts).
  const keys = new Set<string>()
  window.addEventListener('keydown', e => { if (/^arrow/.test(e.key.toLowerCase())) keys.add(e.key.toLowerCase()) })
  window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()))

  const artCache = new Map<string, HTMLCanvasElement>()
  const view: View = {
    update(g, team) {
      if ((team === 'red') !== flip) {
        // Seen from the other side now: every sprite's mirroring changes, so start them again.
        flip = team === 'red'
        for (const r of rooms.values()) r.box.destroy({ children: true })
        for (const w of walls.values()) w.box.destroy({ children: true })
        rooms.clear(); walls.clear(); artCache.clear()
        first = true
      }
      me = team
      const hired = new Set(g.ev.flatMap(e => (e.e === 'hire' ? [e.team] : [])))
      const tall = Math.max(...TEAMS.flatMap(t => g.sides[t].rooms.map(o => o.r)))
      WORLD.y0 = -Math.max(16, tall + 7) * CELL
      syncRooms(g)
      syncWalls(g)
      syncWorkers(g, hired)
      syncShots(g)
      if (!first) events(g)
      last = g
      first = false
    },
    intro() {
      return new Promise(done => {
        const to = groundY()
        cam.y = app.screen.height / 2 + (INTRO_FLOOR * CELL) * cam.z
        flight = { t0: now, dur: 4.2, from: cam.y, to, done }
      })
    },
    placing(k) { placingKind = k; if (k) view.onHover(null, 0, 0) },
    wake() { reset(); resize() },
    clear() {
      for (const m of [rooms, walls, workers, shots] as Map<unknown, { box: Container }>[]) { for (const o of m.values()) o.box.destroy({ children: true }); m.clear() }
      for (const p of pops) p.t.destroy()
      pops.length = 0; bits.length = 0; earnAt.clear()
      last = undefined; first = true; placingKind = null
    },
    roomAt: (wx, wy) => roomAt(wx, wy),
    focus() {
      if (!last) return
      const top = Math.max(...last.sides[me].rooms.map(o => o.r))
      anim = undefined
      cam.x = app.screen.width / 2 - view_((TOWER_COL[me] + TOWER_W / 2) * CELL) * cam.z
      cam.y = Math.max(groundY(), app.screen.height * 0.3 + (top + 2) * CELL * cam.z)
      clampPan()
    },
    spot(wx, wy, w) {
      const local = wx / CELL - TOWER_COL[me]
      if (local < 0 || local >= TOWER_W) return [-1, -1] // only your own tower
      const c = Math.max(0, Math.min(TOWER_W - w, Math.round(local - w / 2)))
      return [c, Math.floor(-wy / CELL)]
    },
    wallSpot(wx, wy) {
      // Anywhere over your tower or the strip outside its facing wall picks that floor.
      const x0 = TOWER_COL[me] * CELL - (me === 'red' ? WALL_W : 0), x1 = (TOWER_COL[me] + TOWER_W) * CELL + (me === 'blue' ? WALL_W : 0)
      if (wx < x0 || wx >= x1) return [-1, -1]
      return [face(me), Math.floor(-wy / CELL)]
    },
    sound: { road() {}, pass() {}, siren: () => ({ set() {}, stop() {} }) },
    onTap: () => {},
    onCancel: () => {},
    onHover: () => {},
    art(k, team) {
      const key = `${k}:${team}:${flip}`
      let c = artCache.get(key)
      if (c) return c
      c = document.createElement('canvas')
      const { base, team: tm } = roomArt[k]
      c.width = base?.width ?? (KINDS[k].wall ? WALL_W : KINDS[k].w * CELL); c.height = base?.height ?? CELL
      const g = c.getContext('2d')!
      // As it looks on screen: red's rooms face left in a world drawn with blue on the left, and right when you are red.
      if (k !== 'recruiting' && (team === 'red') !== flip) { g.translate(c.width, 0); g.scale(-1, 1) }
      if (base) g.drawImage(base, 0, 0)
      if (tm) {
        // Multiply the grey mask by the team colour, the same as Pixi's tint.
        const m = document.createElement('canvas')
        m.width = tm.width; m.height = tm.height
        const mg = m.getContext('2d')!
        mg.drawImage(tm, 0, 0)
        mg.globalCompositeOperation = 'multiply'
        mg.fillStyle = `#${TEAM_TINT[team].toString(16).padStart(6, '0')}`
        mg.fillRect(0, 0, m.width, m.height)
        mg.globalCompositeOperation = 'destination-in'
        mg.drawImage(tm, 0, 0)
        g.drawImage(m, 0, 0)
      }
      artCache.set(key, c)
      return c
    },
  }
  if (location.search.includes('debug')) Object.assign(window, { __view: { app, world, cam, rooms, walls, workers, cars, addPolice } })
  return view
}
