import { afterAll, expect, test } from 'bun:test'
import type { VoiceField } from '../src/shared/voice'

// The renderer's modules reach for `window.gui` as they load; provide a minimal stand-in.
const realWindow = globalThis.window
globalThis.window = {
  gui: { getSymbols: () => Promise.resolve({}) },
} as unknown as Window & typeof globalThis
afterAll(() => {
  globalThis.window = realWindow
})

// A pick's field (pick/note-field.tsx) with no words in it lets the pointer through to the page
// under it, so it never stops the next pick; with words it takes the pointer, as it always did.
// e2e/comments.spec.ts points at it and clicks through it.
const { fieldHasWords } = await import('../src/renderer/src/pick/note-field')

const listening = (settled: string, guess: string): VoiceField => ({
  state: 'listening',
  settled,
  guess,
  level: 0.2,
})

test('words are what was typed, heard or held; spaces, and nothing heard yet, are none', () => {
  expect(fieldHasWords(null, '')).toBe(false)
  expect(fieldHasWords(null, '  \n ')).toBe(false)
  expect(fieldHasWords(null, 'shorter')).toBe(true)
  expect(fieldHasWords(listening('', ''), '')).toBe(false)
  expect(fieldHasWords(listening('', 'Make'), '')).toBe(true)
  expect(fieldHasWords(listening('Make this', ''), '')).toBe(true)
  expect(fieldHasWords({ state: 'sending', text: 'Make this bigger.' }, '')).toBe(true)
  expect(fieldHasWords({ state: 'held', text: 'Make it red' }, 'Make it red')).toBe(true)
  // Held words cut back to nothing are none, as typed ones are; so is a note about Voice mode.
  expect(fieldHasWords({ state: 'held', text: 'Make it red' }, '')).toBe(false)
  expect(fieldHasWords({ state: 'note', message: 'Gui can’t use the microphone.' }, '')).toBe(false)
})
