import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { watchForFreeze } from '../src/main/frozen-page'

const WAIT = 30
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Past the moment before a page is asked and both its waits. */
const settled = () => sleep(WAIT * 5)

/** A page that answers after `delay`, or never. */
function page(delay = 0) {
  const state = { delay, pid: 1, loading: false, devTools: false, asked: 0 }
  const log: string[] = []
  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isLoadingMainFrame: () => state.loading,
    isDevToolsOpened: () => state.devTools,
    getOSProcessId: () => state.pid,
    mainFrame: {
      executeJavaScript: () => {
        state.asked++
        return state.delay === Infinity ? new Promise(() => undefined) : sleep(state.delay)
      },
    },
  })
  watchForFreeze(
    wc as unknown as WebContents,
    {
      trace: async (pid) => {
        log.push(`trace ${pid}`)
        await sleep(WAIT / 3)
      },
      revive: () => {
        log.push('revive')
        state.pid++
        state.delay = 0
      },
    },
    WAIT,
  )
  return { wc, state, log }
}

test('a page that answers is left alone', async () => {
  const { wc, state, log } = page()
  wc.emit('focus')
  await settled()
  expect(state.asked).toBe(1)
  expect(log).toEqual([])
})

test.each([
  ['the keyboard', 'focus', undefined],
  ['a key', 'before-input-event', { type: 'keyDown' }],
  ['a click', 'before-mouse-event', { type: 'mouseDown' }],
])('a frozen page is traced and revived once it gets %s', async (_what, event, input) => {
  const { wc, state, log } = page(Infinity)
  wc.emit(event, {}, input)
  // Turned to again meanwhile, it isn't asked twice.
  wc.emit('focus')
  await settled()
  expect(log).toEqual(['trace 1', 'revive'])
  expect(state.asked).toBe(1)
  // In its new process it answers, and it's still watched.
  wc.emit('focus')
  await settled()
  expect(state.asked).toBe(2)
  expect(log).toEqual(['trace 1', 'revive'])
})

test('the pointer moving over a page asks nothing', async () => {
  const { wc, state } = page(Infinity)
  wc.emit('before-mouse-event', {}, { type: 'mouseMove' })
  await settled()
  expect(state.asked).toBe(0)
})

test('a page that is only slow is left alone', async () => {
  // It answers in the second wait, or as it is traced.
  for (const delay of [WAIT * 1.5, WAIT * 2.15]) {
    const { wc, log } = page(delay)
    wc.emit('focus')
    await settled()
    expect(log).not.toContain('revive')
  }
})

test('a page that is loading or being debugged is not asked', async () => {
  for (const busy of ['loading', 'devTools'] as const) {
    const { wc, state } = page(Infinity)
    state[busy] = true
    wc.emit('focus')
    await settled()
    expect(state.asked).toBe(0)
  }
})

test('a page that crashed and loaded again meanwhile is not ended', async () => {
  const { wc, state, log } = page(Infinity)
  wc.emit('focus')
  await sleep(WAIT)
  state.pid = 2
  await settled()
  expect(log).not.toContain('revive')
})
