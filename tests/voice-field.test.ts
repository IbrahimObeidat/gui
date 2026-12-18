import { afterAll, expect, test } from 'bun:test'

// The renderer's modules reach for `window.gui` as they load; provide a minimal stand-in.
const realWindow = globalThis.window
globalThis.window = {
  gui: { getSymbols: () => Promise.resolve({}) },
} as unknown as Window & typeof globalThis
afterAll(() => {
  globalThis.window = realWindow
})

// Voice mode in a pick's comment field (pick/note-field.tsx): what it shows while a comment is
// said into it, and what it is for.
const { voiceFieldView } = await import('../src/renderer/src/pick/note-field')

test('listening: the words as heard so far, not to be typed over, as a comment', () => {
  const view = voiceFieldView(
    { state: 'listening', settled: 'Make this', guess: 'bigger', level: 0.4 },
    '',
    'comment',
  )
  expect(view).toEqual({ saying: true, held: false, mode: 'comment', text: 'Make this bigger' })
})

test('waiting to go: the words that go', () => {
  const view = voiceFieldView({ state: 'sending', text: 'Make this bigger.' }, '', 'comment')
  expect(view).toEqual({ saying: true, held: false, mode: 'comment', text: 'Make this bigger.' })
})

test('held: the words are the field’s to fix, still a comment for the chat', () => {
  const view = voiceFieldView({ state: 'held', text: 'Make it red' }, 'Make it blue', 'feedback')
  expect(view).toEqual({ saying: false, held: true, mode: 'comment', text: 'Make it blue' })
})

test('words said aloud go into the chat, even where the field is otherwise for an outside agent', () => {
  const listening = { state: 'listening', settled: '', guess: 'Hi', level: 0 } as const
  expect(voiceFieldView(listening, '', 'feedback').mode).toBe('comment')
  expect(voiceFieldView(listening, '', 'note').mode).toBe('comment')
})

test('a note about the comment, or none: the field as it is, for typing', () => {
  const note = { state: 'note', message: 'Gui can’t use the microphone.' } as const
  expect(voiceFieldView(note, 'typed', 'comment')).toEqual({
    saying: false,
    held: false,
    mode: 'comment',
    text: 'typed',
  })
  expect(voiceFieldView(null, 'typed', 'remote')).toEqual({
    saying: false,
    held: false,
    mode: 'remote',
    text: 'typed',
  })
})
