import { afterAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentHealth } from '../src/shared/types'

// The renderer's modules reach for `window.gui` as they load; provide a minimal stand-in.
const realWindow = globalThis.window
globalThis.window = {
  gui: { getSymbols: () => Promise.resolve({}) },
} as unknown as Window & typeof globalThis
afterAll(() => {
  globalThis.window = realWindow
})

const { AgentNextStep } = await import('../src/renderer/src/agents/agent-card')

function claude(overrides: Partial<AgentHealth>): AgentHealth {
  return {
    id: 'claude',
    name: 'Claude Code',
    command: null,
    installUrl: null,
    enabled: true,
    status: 'not-installed',
    message: null,
    detail: null,
    signIn: null,
    install: 'install',
    progress: null,
    binary: null,
    models: null,
    ...overrides,
  }
}

const render = (health: AgentHealth) =>
  renderToStaticMarkup(
    <AgentNextStep name={health.name} health={health} onSetUp={async () => undefined} />,
  )

// Someone whose own Claude Code is too old for Gui already has it: the button installs a copy
// for Gui and leaves theirs alone, as Settings has long said. Check again looks for theirs again.

test('with their own Claude Code too old, the button installs it for Gui, beside Check again', () => {
  const html = render(
    claude({
      install: 'update',
      message:
        'Gui needs Claude Code 2.1.296 or newer (yours is 2.1.200). Run `claude update` in a terminal, then check again, or let Gui install its own copy.',
    }),
  )
  expect(html).toContain('Install Claude Code for Gui')
  expect(html).toContain('Check again')
})

test('without one, it installs Claude Code, with nothing to check again', () => {
  const html = render(claude({ install: 'install' }))
  expect(html).toContain('Install Claude Code<')
  expect(html).not.toContain('for Gui')
  expect(html).not.toContain('Check again')
})
