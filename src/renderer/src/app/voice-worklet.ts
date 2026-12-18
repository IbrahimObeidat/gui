import { Resampler, VOICE_CHUNK_SAMPLES } from '../../../shared/voice'

/**
 * Voice mode's microphone, on the audio thread (voice-capture.ts loads it): mono at the
 * context's rate in, 16 kHz mono 16-bit PCM out to the page, about a tenth of a second at a
 * time. The node has no outputs, so nothing reaches the speakers.
 */

// The audio worklet's scope, which the DOM's types don't describe.
declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor & { process(inputs: Float32Array[][]): boolean },
): void

class VoiceProcessor extends AudioWorkletProcessor {
  private readonly resampler = new Resampler(sampleRate)
  private chunk = new Int16Array(VOICE_CHUNK_SAMPLES)
  private filled = 0

  process(inputs: Float32Array[][]) {
    const mono = inputs[0]?.[0]
    if (mono) this.resampler.push(mono, (sample) => this.add(sample))
    // Kept running until the page closes the context.
    return true
  }

  private add(sample: number) {
    this.chunk[this.filled++] = sample
    if (this.filled < this.chunk.length) return
    this.port.postMessage(this.chunk, [this.chunk.buffer])
    this.chunk = new Int16Array(VOICE_CHUNK_SAMPLES)
    this.filled = 0
  }
}

registerProcessor('gui-voice', VoiceProcessor)
