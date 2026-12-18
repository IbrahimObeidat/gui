import { afterAll, expect, test } from 'bun:test'

// The renderer's modules reach for `window.gui` as they load; provide a minimal stand-in.
const realWindow = globalThis.window
globalThis.window = {
  gui: { getSymbols: () => Promise.resolve({}) },
} as unknown as Window & typeof globalThis
afterAll(() => {
  globalThis.window = realWindow
})

// Voice mode in a pick's field (pick/note-field.tsx): what it shows while a comment is said
// into it. What the field is for stays its mode's (`noteFieldMode`), and the words go where
// Return would send them typed there (`sendSpoken`, main/voice.ts).
const { voiceFieldView } = await import('../src/renderer/src/pick/note-field')

test('listening: the words as heard so far, not to be typed over', () => {
  const view = voiceFieldView(
    { state: 'listening', settled: 'Make this', guess: 'bigger', level: 0.4 },
    '',
  )
  expect(view).toEqual({ saying: true, held: false, text: 'Make this bigger' })
})

test('waiting to go: the words that go', () => {
  const view = voiceFieldView({ state: 'sending', text: 'Make this bigger.' }, '')
  expect(view).toEqual({ saying: true, held: false, text: 'Make this bigger.' })
})

test('held: the words are the field’s to fix, as if typed', () => {
  const view = voiceFieldView({ state: 'held', text: 'Make it red' }, 'Make it blue')
  expect(view).toEqual({ saying: false, held: true, text: 'Make it blue' })
})

test('a note about the comment, or none: the field as it is, for typing', () => {
  const note = { state: 'note', message: 'Gui can’t use the microphone.' } as const
  expect(voiceFieldView(note, 'typed')).toEqual({ saying: false, held: false, text: 'typed' })
  expect(voiceFieldView(null, 'typed')).toEqual({ saying: false, held: false, text: 'typed' })
})
