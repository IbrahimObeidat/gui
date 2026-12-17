/**
 * Gui's UI chimes: synthesized directly into click-free PCM buffers modeled after classic
 * international airport terminal & aircraft cabin PA chimes — electric PA chime-box tones,
 * overhead ceiling-speaker horn voicing, and a soaring terminal concourse reverb tail. Pure
 * TypeScript so they work identically on macOS, Windows and Linux with no bundled audio assets.
 */

export const GUI_SOUNDS = ['done', 'waiting', 'error'] as const
export type GuiSound = (typeof GUI_SOUNDS)[number]

export function isGuiSound(value: unknown): value is GuiSound {
  return typeof value === 'string' && (GUI_SOUNDS as readonly string[]).includes(value)
}

interface ChimeHit {
  /** Onset in seconds from the start of the chime. */
  at: number
  /** PA chime bar pitch in Hz. */
  freq: number
  /** Fundamental ring-out decay constant (seconds). */
  decay: number
  /** Total bar duration before reverb tail (seconds). */
  duration: number
  /** Relative strike loudness before master normalization. */
  gain: number
  /** Brightness multiplier for upper chime partials (0.5..1.2). */
  brightness?: number
}

interface ChimeSpec {
  hits: readonly ChimeHit[]
  /** Extra room after the last chime ends for the concourse reverb tail (seconds). */
  tailSec: number
  /** Wet concourse reverb mix (0..1). */
  reverbMix: number
  /** Comb feedback (controls concourse hall decay length, 0..0.9). */
  reverbDecay: number
  /** Overhead PA low-pass rolloff (Hz). */
  paHighHz: number
  /** Midrange ceiling-speaker horn boost in linear gain delta (0..0.8). */
  paHornBoost: number
}

/** Cozy peak level (~-11.5 dBFS) so chimes sit gently over music or calls without startling. */
export const SOUND_PEAK = 0.26

const ATTACK_SEC = 0.004
const RELEASE_SEC = 0.05
const PA_LOW_HZ = 340
const PA_HORN_HZ = 1480
const PA_HORN_Q = 1.1

const CHIMES: Record<GuiSound, ChimeSpec> = {
  // Classic 4-note ascending international airport terminal boarding PA chime (G4 -> C5 -> E5 -> G5).
  done: {
    hits: [
      { at: 0.0, freq: 392.0, decay: 0.62, duration: 1.25, gain: 0.88, brightness: 0.9 },
      { at: 0.29, freq: 523.25, decay: 0.65, duration: 1.28, gain: 0.92, brightness: 0.95 },
      { at: 0.58, freq: 659.25, decay: 0.68, duration: 1.32, gain: 0.95, brightness: 1.0 },
      { at: 0.87, freq: 783.99, decay: 0.92, duration: 1.45, gain: 1.0, brightness: 0.95 },
    ],
    tailSec: 0.65,
    reverbMix: 0.56,
    reverbDecay: 0.82,
    paHighHz: 3500,
    paHornBoost: 0.55,
  },
  // Classic 2-note aircraft cabin / boarding gate PA attention chime (B5 -> G5: crisp "bing-bong").
  waiting: {
    hits: [
      { at: 0.0, freq: 987.77, decay: 0.52, duration: 1.05, gain: 0.96, brightness: 1.0 },
      { at: 0.33, freq: 783.99, decay: 0.78, duration: 1.28, gain: 1.0, brightness: 0.92 },
    ],
    tailSec: 0.55,
    reverbMix: 0.52,
    reverbDecay: 0.8,
    paHighHz: 3700,
    paHornBoost: 0.6,
  },
  // Calm 2-note low terminal announcement chime (F5 -> C5) for errors, warmer and gentler.
  error: {
    hits: [
      { at: 0.0, freq: 698.46, decay: 0.48, duration: 1.0, gain: 0.9, brightness: 0.65 },
      { at: 0.35, freq: 523.25, decay: 0.72, duration: 1.22, gain: 0.96, brightness: 0.58 },
    ],
    tailSec: 0.52,
    reverbMix: 0.48,
    reverbDecay: 0.78,
    paHighHz: 3000,
    paHornBoost: 0.42,
  },
}

/** Early glass-and-marble terminal ceiling/floor reflections before the diffuse hall wash. */
const CONCOURSE_EARLY: readonly (readonly [number, number])[] = [
  [0.024, 0.28],
  [0.041, 0.22],
  [0.067, 0.17],
  [0.098, 0.13],
]
/** Mutually prime comb delays (seconds) sized for a soaring 15-26m airport concourse hall. */
const COMB_DELAYS_SEC = [0.0413, 0.0527, 0.0641, 0.0773] as const
/** Series all-pass diffuser delays (seconds) to smooth comb echoes into lush terminal air. */
const ALLPASS_DELAYS_SEC = [0.0073, 0.0179] as const

/** One damped feedback comb filter: rings out smoothly while high frequencies gently darken. */
function combFilter(
  input: Float32Array<ArrayBuffer>,
  delaySamples: number,
  feedback: number,
  damp: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(input.length * 4))
  const buf = new Float32Array(delaySamples)
  let idx = 0
  let store = 0
  for (let i = 0; i < input.length; i++) {
    const delayed = buf[idx] ?? 0
    store = delayed * (1 - damp) + store * damp
    out[i] = delayed
    buf[idx] = (input[i] ?? 0) + store * feedback
    idx = (idx + 1) % delaySamples
  }
  return out
}

/** One Schroeder all-pass diffuser: increases echo density without coloring pitch. */
function allpassFilter(
  input: Float32Array<ArrayBuffer>,
  delaySamples: number,
  gain: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(input.length * 4))
  const buf = new Float32Array(delaySamples)
  let idx = 0
  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0
    const delayed = buf[idx] ?? 0
    const v = x + delayed * gain
    out[i] = delayed - v * gain
    buf[idx] = v
    idx = (idx + 1) % delaySamples
  }
  return out
}

/**
 * Overhead PA ceiling-speaker voicing: trims lows below `PA_LOW_HZ`, adds a subtle midrange
 * PA-horn resonance around `PA_HORN_HZ`, and smoothly rolls off brittle highs above `highHz`.
 */
function applyPaSpeakerVoicing(
  input: Float32Array<ArrayBuffer>,
  sampleRate: number,
  highHz: number,
  hornBoost: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(input.length * 4))
  const twoPi = Math.PI * 2
  const dt = 1 / sampleRate

  // First-order high-pass to strip close-mic low-end warmth.
  const hpRc = 1 / (twoPi * PA_LOW_HZ)
  const hpAlpha = hpRc / (hpRc + dt)

  // Two cascaded first-order low-passes for a smooth 12 dB/oct ceiling-speaker rolloff.
  const lpRc = 1 / (twoPi * highHz)
  const lpAlpha = dt / (lpRc + dt)

  // Constant-skirt biquad band-pass centered on the PA horn presence band, blended softly.
  const w0 = (twoPi * PA_HORN_HZ) / sampleRate
  const alpha = Math.sin(w0) / (2 * PA_HORN_Q)
  const cosW0 = Math.cos(w0)
  const a0 = 1 + alpha
  const b0 = alpha / a0
  const b2 = -alpha / a0
  const a1 = (-2 * cosW0) / a0
  const a2 = (1 - alpha) / a0

  let hpOut = 0
  let hpPrevIn = 0
  let lp1 = 0
  let lp2 = 0
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0

  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0
    hpOut = hpAlpha * (hpOut + x - hpPrevIn)
    hpPrevIn = x

    const bp = b0 * hpOut + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = hpOut
    y2 = y1
    y1 = bp

    const horned = hpOut + bp * hornBoost
    lp1 += lpAlpha * (horned - lp1)
    lp2 += lpAlpha * (lp1 - lp2)
    // Gentle PA amplifier warmth.
    out[i] = Math.tanh(lp2 * 1.15)
  }

  return out
}

/**
 * Renders `kind` into a mono floating-point PCM buffer at `sampleRate` Hz: electric PA chime
 * bars -> overhead ceiling-speaker voicing -> soaring terminal concourse reverb, normalized
 * cleanly to `SOUND_PEAK`.
 */
export function renderSoundPcm(kind: GuiSound, sampleRate = 48_000): Float32Array<ArrayBuffer> {
  const spec = CHIMES[kind]
  const totalSec = Math.max(...spec.hits.map((h) => h.at + h.duration)) + spec.tailSec
  const length = Math.max(1, Math.ceil(totalSec * sampleRate))
  const dry = new Float32Array(new ArrayBuffer(length * 4))
  const twoPi = Math.PI * 2

  for (const hit of spec.hits) {
    const start = Math.max(0, Math.round(hit.at * sampleRate))
    const count = Math.min(length - start, Math.ceil(hit.duration * sampleRate))
    const bright = hit.brightness ?? 1.0
    for (let i = 0; i < count; i++) {
      const t = i / sampleRate
      const attack = t < ATTACK_SEC ? 0.5 * (1 - Math.cos((Math.PI * t) / ATTACK_SEC)) : 1
      const remain = hit.duration - t
      const release =
        remain < RELEASE_SEC
          ? 0.5 * (1 - Math.cos((Math.PI * Math.max(0, remain)) / RELEASE_SEC))
          : 1

      // Classic electric PA chime-box timbre: pure singing fundamental with slight resonant
      // shimmer (+0.7 Hz beating), warm octave, gentle 3rd harmonic, and a soft mallet onset.
      const env1 = Math.exp(-t / hit.decay)
      const env2 = Math.exp(-t / (hit.decay * 0.42))
      const env3 = Math.exp(-t / (hit.decay * 0.22))
      const envStrike = Math.exp(-t / 0.018)

      const phase = twoPi * hit.freq * t
      const wave =
        (Math.sin(phase) * 0.92 + Math.sin(twoPi * (hit.freq + 0.7) * t) * 0.08) * env1 +
        Math.sin(phase * 2) * 0.18 * bright * env2 +
        Math.sin(phase * 3) * 0.055 * bright * env3 +
        Math.sin(phase * 2.76) * 0.075 * bright * envStrike

      dry[start + i] = (dry[start + i] ?? 0) + wave * attack * release * hit.gain
    }
  }

  const voiced = applyPaSpeakerVoicing(dry, sampleRate, spec.paHighHz, spec.paHornBoost)

  // Soaring terminal concourse acoustics: early ceiling reflections + 4 large-hall damped combs
  // + 2 series all-pass diffusers.
  const early = new Float32Array(new ArrayBuffer(length * 4))
  for (const [delaySec, gain] of CONCOURSE_EARLY) {
    const offset = Math.round(delaySec * sampleRate)
    for (let i = offset; i < length; i++) {
      early[i] = (early[i] ?? 0) + (voiced[i - offset] ?? 0) * gain
    }
  }

  let hall = new Float32Array(new ArrayBuffer(length * 4))
  for (const delaySec of COMB_DELAYS_SEC) {
    const delaySamples = Math.max(1, Math.round(delaySec * sampleRate))
    const comb = combFilter(voiced, delaySamples, spec.reverbDecay, 0.46)
    for (let i = 0; i < length; i++) hall[i] = (hall[i] ?? 0) + (comb[i] ?? 0) * 0.25
  }
  for (const delaySec of ALLPASS_DELAYS_SEC) {
    hall = allpassFilter(hall, Math.max(1, Math.round(delaySec * sampleRate)), 0.52)
  }

  // Pre-delay the diffuse concourse bloom (~34ms) so the overhead chime stays clear while the
  // vast terminal echo blooms right behind it.
  const preDelay = Math.round(0.034 * sampleRate)
  const samples = new Float32Array(new ArrayBuffer(length * 4))
  let peak = 0
  for (let i = 0; i < length; i++) {
    const hallSample = i >= preDelay ? (hall[i - preDelay] ?? 0) : 0
    const wet = (early[i] ?? 0) * 0.45 + hallSample
    const mixed = (voiced[i] ?? 0) * (1 - spec.reverbMix * 0.42) + wet * spec.reverbMix
    samples[i] = mixed
    const mag = Math.abs(mixed)
    if (mag > peak) peak = mag
  }

  if (peak > 0) {
    const scale = SOUND_PEAK / peak
    for (let i = 0; i < length; i++) samples[i] = (samples[i] ?? 0) * scale
  }

  // Smooth tail fade so the concourse decay lands cleanly at zero with no end click.
  const tailFade = Math.min(length, Math.ceil(0.09 * sampleRate))
  for (let i = 0; i < tailFade; i++) {
    const idx = length - 1 - i
    samples[idx] = (samples[idx] ?? 0) * (i / tailFade)
  }

  return samples
}
