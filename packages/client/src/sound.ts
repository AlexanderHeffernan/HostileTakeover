// Sound effects are synthesised on the spot with Web Audio: short, soft and toy-like. The downloads are the three music loops.
// Browsers only allow audio after the first click or tap, so the context starts then.
let ctx: AudioContext | null = null
let out: GainNode | null = null
let noise: AudioBuffer | null = null
let music: GainNode | null = null
let muted = localStorage.getItem('muted') === '1'
declare const __V__: string

export const isMuted = () => muted
export function setMuted(m: boolean) {
  muted = m
  localStorage.setItem('muted', m ? '1' : '0')
  if (out) out.gain.value = m ? 0 : 0.5
  if (music && ctx) music.gain.setTargetAtTime(m ? 0 : MUSIC_VOL, ctx.currentTime, 0.2)
}
const MUSIC_VOL = 0.28
// Three loops that build with the match: calm, fun, then intense. Each streams in when first needed and they crossfade.
let phase = 1
const tracks: (GainNode | null)[] = [null, null, null]
async function loadTrack(n: number) {
  if (!ctx || !music || tracks[n - 1]) return
  const g = ctx.createGain()
  g.gain.value = 0
  g.connect(music)
  tracks[n - 1] = g
  try {
    const buf = await ctx.decodeAudioData(await (await fetch(`/audio/phase${n}.mp3?v=${__V__}`)).arrayBuffer())
    const src = ctx.createBufferSource()
    src.buffer = buf; src.loop = true
    src.connect(g); src.start()
    mix()
  } catch { /* no music is fine */ }
}
function mix() {
  if (!ctx) return
  tracks.forEach((g, i) => g?.gain.setTargetAtTime(i + 1 === phase ? 1 : 0, ctx!.currentTime, 1.2))
}
/** Move the music to phase 1, 2 or 3. */
export function musicPhase(n: number) {
  if (n === phase) return
  phase = n
  void loadTrack(n)
  mix()
}
function playMusic() {
  if (!ctx) return
  music = ctx.createGain()
  music.gain.value = muted ? 0 : MUSIC_VOL
  music.connect(ctx.destination)
  void loadTrack(phase)
}
function start() {
  if (ctx) { if (ctx.state === 'suspended') void ctx.resume(); return }
  ctx = new AudioContext()
  out = ctx.createGain()
  out.gain.value = muted ? 0 : 0.5
  // A gentle limiter so a big collapse never clips.
  const comp = ctx.createDynamicsCompressor()
  out.connect(comp).connect(ctx.destination)
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const d = noise.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  void playMusic()
}
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, start, { capture: true })

type Wave = OscillatorType
/** One note: a pitch that slides from f0 to f1 and fades out. */
function tone(f0: number, f1: number, dur: number, vol: number, wave: Wave = 'square', delay = 0) {
  if (!ctx || !out) return
  const t = ctx.currentTime + delay
  const o = ctx.createOscillator(), g = ctx.createGain()
  o.type = wave
  o.frequency.setValueAtTime(f0, t)
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + dur + 0.02)
}
/** A burst of filtered noise: thuds, whooshes, crunches. */
function hiss(dur: number, vol: number, freq: number, q = 1, sweep = 1, delay = 0, type: BiquadFilterType = 'lowpass') {
  if (!ctx || !out || !noise) return
  const t = ctx.currentTime + delay
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
  s.buffer = noise
  s.playbackRate.value = 0.5 + Math.random()
  f.type = type
  f.Q.value = q
  f.frequency.setValueAtTime(freq, t)
  f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t + dur)
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  s.connect(f).connect(g).connect(out)
  s.start(t, Math.random() * 0.5)
  s.stop(t + dur + 0.02)
}
const jitter = (f: number) => f * (0.94 + Math.random() * 0.12)

// Distant sounds (the rival's) are quieter, so your own tower always reads first.
export const sfx = {
  click() { tone(900, 700, 0.04, 0.08, 'square') },
  select() { tone(520, 780, 0.07, 0.1, 'triangle') },
  /** The opening bell: a stock-exchange ding-ding-ding. */
  bell() { for (let i = 0; i < 3; i++) { tone(1568, 1560, 0.9, 0.12, 'sine', i * 0.28); tone(3136, 3120, 0.5, 0.05, 'sine', i * 0.28) } },
  /** Something new to build: a quick rising arpeggio. */
  unlock() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, f, 0.18, 0.09, 'square', i * 0.07)); hiss(0.3, 0.06, 7000, 1, 1, 0.2, 'highpass') },
  error() { tone(180, 140, 0.12, 0.12, 'square'); tone(150, 120, 0.12, 0.1, 'square', 0.1) },
  build() { hiss(0.12, 0.35, 900, 1, 0.3); tone(220, 110, 0.12, 0.2, 'triangle'); tone(880, 880, 0.08, 0.08, 'square', 0.08); tone(1320, 1320, 0.1, 0.07, 'square', 0.14) },
  hire() { tone(1046, 1046, 0.08, 0.1, 'square'); tone(1568, 1568, 0.18, 0.1, 'square', 0.07); hiss(0.15, 0.08, 6000, 1, 1, 0.07, 'highpass') },
  fire(near: boolean) { const v = near ? 1 : 0.45; hiss(0.25, 0.5 * v, 1800, 0.7, 0.2); tone(jitter(160), 60, 0.18, 0.25 * v, 'sine') },
  hit(near: boolean) { const v = near ? 1 : 0.5; hiss(0.3, 0.55 * v, 2500, 0.8, 0.15); tone(jitter(120), 45, 0.22, 0.3 * v, 'square'); hiss(0.18, 0.12 * v, 5000, 2, 0.6, 0.05, 'bandpass') },
  miss() { hiss(0.2, 0.2, 500, 1, 0.4); tone(90, 50, 0.15, 0.12, 'sine') },
  block(near: boolean) { const v = near ? 1 : 0.5; hiss(0.12, 0.25 * v, 7000, 1, 0.5, 0, 'highpass'); tone(jitter(1400), 500, 0.1, 0.12 * v, 'sawtooth'); hiss(0.25, 0.2 * v, 3000, 3, 0.4, 0.03, 'bandpass') },
  destroy(big: boolean) {
    hiss(big ? 1.4 : 0.8, 0.8, 1200, 0.7, 0.05)
    tone(80, 30, big ? 1 : 0.6, 0.45, 'sine')
    for (let i = 0; i < 5; i++) hiss(0.08, 0.2, 3000, 2, 0.5, 0.1 + i * 0.09 + Math.random() * 0.05, 'bandpass') // rubble settling
  },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, f, 0.22, 0.12, 'square', i * 0.12)); tone(1318, 1318, 0.5, 0.1, 'triangle', 0.5) },
  lose() { [392, 349, 311, 262].forEach((f, i) => tone(f, f * 0.98, 0.3, 0.12, 'triangle', i * 0.22)) },
  start() { tone(392, 392, 0.1, 0.1, 'square'); tone(523, 523, 0.1, 0.1, 'square', 0.1); tone(784, 784, 0.25, 0.1, 'square', 0.2) },
}

// ---------- the street: a low traffic rumble, cars swishing past, and now and then a police siren ----------
// All of it is quiet and fades as the camera climbs away from the road. pan is -1 (left) to 1 (right).
let rumble: GainNode | null = null
export const street = {
  /** How much of the road you can hear, 0 to 1; called every frame. */
  road(level: number) {
    if (!ctx || !out || !noise) return
    if (!rumble) {
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter()
      s.buffer = noise; s.loop = true; s.playbackRate.value = 0.35
      f.type = 'lowpass'; f.frequency.value = 260; f.Q.value = 0.4
      rumble = ctx.createGain(); rumble.gain.value = 0
      s.connect(f).connect(rumble).connect(out)
      s.start()
    }
    rumble.gain.setTargetAtTime(0.05 * level, ctx.currentTime, 0.4)
  },
  /** A car passing the middle of the screen. */
  pass(pan: number, vol: number) {
    if (!ctx || !out || !noise || vol < 0.02) return
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner()
    s.buffer = noise; s.playbackRate.value = 0.6
    f.type = 'bandpass'; f.Q.value = 0.8
    f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(1400, t + 0.35); f.frequency.exponentialRampToValueAtTime(380, t + 0.9)
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07 * vol, t + 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
    p.pan.setValueAtTime(-pan, t); p.pan.linearRampToValueAtTime(pan, t + 0.9)
    s.connect(f).connect(g).connect(p).connect(out)
    s.start(t, Math.random() * 0.1); s.stop(t + 1)
  },
  /** A police siren that wails up and down; move it with set() every frame, stop() when the car has gone. */
  siren() {
    if (!ctx || !out) return { set() {}, stop() {} }
    const c = ctx, o = c.createOscillator(), lfo = c.createOscillator(), depth = c.createGain(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner()
    o.type = 'sawtooth'; o.frequency.value = 1000
    lfo.frequency.value = 0.45; depth.gain.value = 380 // the wail: 620 to 1380 Hz and back
    lfo.connect(depth).connect(o.frequency)
    f.type = 'lowpass'; f.frequency.value = 2200
    g.gain.value = 0
    o.connect(f).connect(g).connect(p).connect(out)
    o.start(); lfo.start()
    return {
      set(pan: number, vol: number, pitch: number) {
        p.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), c.currentTime, 0.05)
        g.gain.setTargetAtTime(0.035 * vol, c.currentTime, 0.08)
        o.detune.setTargetAtTime(1200 * Math.log2(pitch), c.currentTime, 0.1) // the Doppler drop as it goes by
      },
      stop() { g.gain.setTargetAtTime(0, c.currentTime, 0.1); o.stop(c.currentTime + 0.5); lfo.stop(c.currentTime + 0.5) },
    }
  },
}
