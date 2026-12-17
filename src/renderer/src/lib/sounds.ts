import { type GuiSound, renderSoundPcm } from '../../../shared/sounds'

/** Suspend the audio context shortly after playback so laptops keep CoreAudio asleep at rest. */
const IDLE_SUSPEND_MS = 1500
/** Minimum spacing between identical sounds so simultaneous tabs never stack loudly. */
const COOLDOWN_MS = 250

let context: AudioContext | null = null
let suspendTimer: ReturnType<typeof setTimeout> | null = null
const buffers = new Map<string, AudioBuffer>()
const lastPlayed = new Map<GuiSound, number>()

function audioContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null
  if (!context || context.state === 'closed') {
    context = new AudioContext()
    buffers.clear()
  }
  return context
}

function bufferFor(ctx: AudioContext, kind: GuiSound): AudioBuffer {
  const key = `${kind}@${ctx.sampleRate}`
  const cached = buffers.get(key)
  if (cached) return cached
  const pcm = renderSoundPcm(kind, ctx.sampleRate)
  const buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate)
  buffer.copyToChannel(pcm, 0)
  buffers.set(key, buffer)
  return buffer
}

function scheduleSuspend(ctx: AudioContext, delayMs: number) {
  if (suspendTimer !== null) clearTimeout(suspendTimer)
  suspendTimer = setTimeout(() => {
    suspendTimer = null
    if (ctx === context && ctx.state === 'running') void ctx.suspend().catch(() => undefined)
  }, delayMs)
}

/**
 * Plays one of Gui's synthesized chimes (`done`, `waiting`, `error`). Safe to call from any
 * renderer (chrome or Settings preview); fails silently if the OS has no audio output.
 */
export function playGuiSound(kind: GuiSound, { force = false } = {}) {
  const now = performance.now()
  if (!force) {
    const prev = lastPlayed.get(kind) ?? -Infinity
    if (now - prev < COOLDOWN_MS) return
  }
  lastPlayed.set(kind, now)

  const ctx = audioContext()
  if (!ctx) return

  const start = () => {
    if (ctx.state === 'closed') return
    const buffer = bufferFor(ctx, kind)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start()
    scheduleSuspend(ctx, Math.ceil(buffer.duration * 1000) + IDLE_SUSPEND_MS)
  }

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(start)
      .catch(() => undefined)
  } else {
    start()
  }
}
