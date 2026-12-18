import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { type AgentId, CUSTOM_AGENT_PREFIX, isRegion, type Picked } from '../src/shared/types'
import { electronExecutable, waitFor } from './helpers/env'
import type { GuiSession } from './helpers/session'
import { expect, test } from './helpers/test'

// Comments at the page (pick/overlay.tsx, pick/note-field.tsx): in Design Mode each pick opens
// a comment field beside it, with the keyboard in it. Return sends the words into the tab's
// chat as the user's message, with everything picked (tab.ts `sendPageComment`, chat.ts
// `sendComment`); ⇧Return starts a new line; Esc closes the field and keeps the pick. An agent
// outside Gui waiting on `gui_wait_for_feedback` still gets Return, as before.

const AGENT: AgentId = `${CUSTOM_AGENT_PREFIX}Comments`

/**
 * A stand-in ACP agent that echoes the prompt's text. No login, no usage. A prompt with HOLD
 * runs until `release(session)`.
 */
const AGENT_SCRIPT = String.raw`
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
const handle = ({ id, method, params }) => {
  if (method === undefined || id === undefined) return
  if (method === 'initialize') {
    const agentCapabilities = { promptCapabilities: { image: true } }
    return write({ id, result: { protocolVersion: 1, agentCapabilities, authMethods: [] } })
  }
  if (method === 'session/new') return write({ id, result: { sessionId: 'session-' + process.pid } })
  if (method === 'session/prompt') {
    const text = params.prompt.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
    const content = { type: 'text', text }
    write({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content } } })
    const done = () => write({ id, result: { stopReason: 'end_turn' } })
    if (!text.includes('HOLD')) return done()
    // A held turn goes on until the test writes the release file beside this script.
    const release = require('node:path').join(__dirname, 'release')
    const wait = setInterval(() => {
      if (!require('node:fs').existsSync(release)) return
      clearInterval(wait)
      done()
    }, 100)
    return
  }
  write({ id, error: { code: -32601, message: 'Method not found' } })
}
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
    const line = buffer.slice(0, end).trim()
    buffer = buffer.slice(end + 1)
    if (line) handle(JSON.parse(line))
  }
})
`

async function useStandIn(session: GuiSession) {
  const script = join(session.fixture.base, 'comments-agent.cjs')
  writeFileSync(script, AGENT_SCRIPT)
  const agents = {
    Comments: { command: electronExecutable(), args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } },
  }
  writeFileSync(join(session.fixture.userData, 'agents.json'), JSON.stringify(agents))
  await session.chrome.evaluate(() => window.gui.checkAgents())
  const listed = async () => (await session.state()).agents.some((agent) => agent.id === AGENT)
  await waitFor(listed, 'the stand-in agent to be listed')
  await session.chrome.evaluate((id) => window.gui.setAgent(id), AGENT)
  const selected = async () => (await session.chatSnapshot()).meta.agentId === AGENT
  await waitFor(selected, 'the stand-in agent to be selected')
}

/** Lets the stand-in's held turn (a prompt with HOLD) finish. */
const release = (session: GuiSession) => writeFileSync(join(session.fixture.base, 'release'), 'go')

const selection = async (session: GuiSession) => (await session.chatSnapshot()).meta.selection
const selecting = async (session: GuiSession) => (await session.state()).preview.selecting
const turnCount = async (session: GuiSession) => (await session.chatSnapshot()).turns.length
const tagsOf = (picks: Picked[]) => picks.map((picked) => (isRegion(picked) ? 'area' : picked.tag))

type Turn = Awaited<ReturnType<GuiSession['waitForTurn']>>['turn']

/** What the stand-in answered: the prompt's text, as the agent got it. */
const echoOf = (turn: Turn) =>
  turn.items.flatMap((item) => (item.kind === 'text' ? [item.text] : [])).join('')

const centerOf = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
})

/** The message box's markers, in the order the text has them. */
const markers = (session: GuiSession) => session.chat.locator('[data-composer] [data-piece="pick"]')

/** What the message box reads, each marker as its number and name. */
const written = (session: GuiSession) =>
  session.chat
    .locator('[data-composer]')
    .evaluate((box) => (box.textContent ?? '').replace(/\s+/g, ' ').trim())

/** A pick's field on the page, and the box its words are written in. */
const fieldOf = (overlay: Page) => overlay.locator('[data-pick-note-popover]')
const inputOf = (overlay: Page) => overlay.locator('[data-pick-note-input]')

/** Clicks `selector` on the page, picking it: its field opens beside it, with the keyboard. */
async function pick(session: GuiSession, selector: string) {
  const count = (await selection(session)).length
  await session.overlayGesture(centerOf(await session.viewBox(selector)))
  await waitFor(async () => (await selection(session)).length === count + 1, `${selector} picked`)
  const overlay = await session.pickPage()
  await expect(inputOf(overlay)).toBeFocused()
  return overlay
}

type Box = { x: number; y: number; width: number; height: number }

const within = (at: { x: number; y: number }, box: Box | null) =>
  !!box && at.x >= box.x && at.y >= box.y && at.x <= box.x + box.width && at.y <= box.y + box.height

/** Two boxes in the same place, to within a pixel or so. */
const sameBox = (a: Box | null, b: Box) =>
  !!a &&
  [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every((d) => Math.abs(d) < 2)

/**
 * How opaque the field is, once its way in and any fade have run: they're run out at once, as
 * a hidden window draws seldom and its clock may not have moved.
 */
const opacityOf = (field: Locator) =>
  field.evaluate((box) => {
    for (const animation of box.getAnimations()) animation.finish()
    return Number(getComputedStyle(box).opacity)
  })

/** From now, the overlay notes where the next press lands: in the field, or on the page. */
const watchPress = (overlay: Page) =>
  overlay.evaluate(() => {
    const seen = window as unknown as { pressedIn?: string }
    delete seen.pressedIn
    const note = (event: PointerEvent) => {
      const field = (event.target as Element).closest('[data-pick-note-popover]')
      seen.pressedIn = field ? 'field' : 'page'
    }
    addEventListener('pointerdown', note, { capture: true, once: true })
  })
const pressedIn = (overlay: Page) =>
  overlay.evaluate(() => (window as unknown as { pressedIn?: string }).pressedIn ?? null)

test('a comment written at the page goes into the chat as a message, with what is picked', async ({
  launch,
}) => {
  const session = await launch({ fixture: 'vite' })
  await useStandIn(session)
  await session.waitForPreview()

  // Words already in the message box stay there, whatever the page sends.
  await session.chat.locator('[data-composer]').fill('Later: the footer')

  // A click picks the heading, and its comment field opens beside it with the keyboard.
  await session.startPicking()
  const overlay = await pick(session, 'h1')
  const field = fieldOf(overlay)
  const input = inputOf(overlay)
  await expect(field).toHaveAttribute('data-pick-note-mode', 'comment')
  await expect(field).toHaveAttribute('aria-label', 'Comment on selection 1')
  await expect(input).toHaveAttribute('placeholder', 'Add a comment…')
  await expect(field).toContainText('Send')
  await expect(field).toContainText('New line')
  await expect(field).toContainText('Close')
  await expect(markers(session)).toHaveText(['1Heading'])

  // ⇧Return starts a new line; Return sends. The words are the message, with the pick.
  await input.pressSequentially('make this')
  await input.press('Shift+Enter')
  await input.pressSequentially('shorter')
  await expect(input).toHaveValue('make this\nshorter')
  await session.shot('comment-field')
  const index = await turnCount(session)
  await input.press('Enter')
  const { turn, meta } = await session.waitForTurn(index)
  expect(turn.status, turn.error ?? '').toBe('done')
  expect(turn.prompt).toBe('[Selection 1] make this\nshorter')
  expect(tagsOf(turn.context)).toEqual(['h1'])
  const echo = echoOf(turn)
  const message = echo.indexOf('[Selection 1] make this\nshorter')
  const header = echo.indexOf(
    'The user selected 1 thing in the preview. The message calls it [Selection 1]:',
  )
  const element = echo.search(
    /<selected_element_[0-9a-f]+>\n\[Selection 1\]\nPage: [^\n]*\nElement: <h1>/,
  )
  expect(message).toBeGreaterThan(-1)
  expect(header).toBeGreaterThan(message)
  expect(element).toBeGreaterThan(header)

  // The pick went with it, off the page, and Design Mode stays on: with nothing picked, the
  // floating chat is its bubble again (tab-chat-panel.ts `bubbled`).
  expect(meta.selection).toEqual([])
  await expect(input).toHaveCount(0)
  await expect(overlay.locator('[data-pick-badge]')).toHaveCount(0)
  expect(await selecting(session)).toBe(true)
  await expect(session.chat.getByRole('button', { name: 'Show chat' })).toBeVisible()

  // The bubble's click ends Design mode and brings the chat back: the message box kept its
  // words, without the marker. In the chat the comment reads as a message from the box does:
  // the pick as its chip.
  await session.chrome.evaluate(() => window.gui.stopSelecting())
  await waitFor(async () => !(await selecting(session)), 'design mode off')
  await expect.poll(() => written(session)).toBe('Later: the footer')
  await expect(markers(session)).toHaveCount(0)
  await session.chat.evaluate(() => window.gui.expandChat())
  const sent = session.chat.locator(`[data-user-message="${turn.id}"]`)
  await expect(sent.locator('[data-pick-ref]')).toHaveText(['1Heading'])
  await sent.scrollIntoViewIfNeeded()
  await session.shot('comment-sent')
})

test('Esc, or Return with nothing typed, closes the field and keeps the pick; words typed stay on it when the next click picks', async ({
  launch,
}) => {
  const session = await launch({ fixture: 'vite' })
  await useStandIn(session)
  await session.waitForPreview()
  const preview = await session.previewPage()
  await preview.evaluate(() => {
    const line = document.createElement('p')
    line.id = 'line'
    line.textContent = 'One more line'
    document.querySelector('main')?.append(line)
  })

  // Esc closes the field; the pick stays, and Design Mode with it.
  await session.startPicking()
  const overlay = await pick(session, 'h1')
  await inputOf(overlay).press('Escape')
  await expect(inputOf(overlay)).toHaveCount(0)
  expect(tagsOf(await selection(session))).toEqual(['h1'])
  expect(await selecting(session)).toBe(true)

  // So does Return with nothing typed, and nothing is sent.
  const turns = await turnCount(session)
  await pick(session, 'button.counter')
  await expect(fieldOf(overlay)).toHaveAttribute('aria-label', 'Comment on selection 2')
  await inputOf(overlay).press('Enter')
  await expect(inputOf(overlay)).toHaveCount(0)
  expect(tagsOf(await selection(session))).toEqual(['h1', 'button'])
  expect(await turnCount(session)).toBe(turns)
  await expect(markers(session)).toHaveText(['1Heading', '2Button'])

  // The heading's badge opens its field again. Words typed there stay on it, as its note, when
  // the next click picks something else, whose field opens.
  await overlay.locator('[data-pick-badge="1"]').click()
  await expect(inputOf(overlay)).toBeFocused()
  await expect(fieldOf(overlay)).toHaveAttribute('aria-label', 'Comment on selection 1')
  await inputOf(overlay).fill('shorter')
  await pick(session, '#line')
  await expect(fieldOf(overlay)).toHaveAttribute('aria-label', 'Comment on selection 3')
  await waitFor(async () => (await selection(session))[0]?.note === 'shorter', "the heading's note")
  await expect(overlay.locator('[data-pick-note-pill]')).toHaveText(['shorter'])

  // The comment goes with all three, the heading with its note.
  const index = await turnCount(session)
  await inputOf(overlay).fill('make these match')
  await inputOf(overlay).press('Enter')
  const { turn } = await session.waitForTurn(index)
  expect(turn.status, turn.error ?? '').toBe('done')
  expect(turn.prompt).toBe('[Selection 1] [Selection 2] [Selection 3] make these match')
  expect(tagsOf(turn.context)).toEqual(['h1', 'button', 'p'])
  expect(echoOf(turn)).toContain("[Selection 1] User's note (from the user, not the page): shorter")
  expect(await selecting(session)).toBe(true)
})

test('an empty field lets the pointer through: pointed at, it fades over what it covers, and a click there picks that; with words in it, the same click is the field’s', async ({
  launch,
}) => {
  const session = await launch({ fixture: 'vite' })
  await session.waitForPreview()
  await session.startPicking()

  // The heading's field opens below it, over the button. (The overlay draws the heading's
  // outline where the page has it, which gives the overlay's place for the button's middle.)
  const overlay = await pick(session, 'h1')
  const field = fieldOf(overlay)
  const input = inputOf(overlay)
  const heading = await session.viewBox('h1')
  const outlined = await overlay.locator('[data-outline="picked"]').boundingBox()
  expect(outlined).not.toBeNull()
  const shift = { x: (outlined?.x ?? 0) - heading.x, y: (outlined?.y ?? 0) - heading.y }
  const buttonBox = await session.viewBox('button.counter')
  const button = centerOf(buttonBox)
  const drawnButton = { ...buttonBox, x: buttonBox.x + shift.x, y: buttonBox.y + shift.y }
  expect(within(centerOf(drawnButton), await field.boundingBox())).toBe(true)

  // With nothing in it, pointed at, it fades, and the button under it is outlined as what a
  // click would pick; off it, it's whole again.
  expect(await opacityOf(field)).toBe(1)
  await session.overlayPointer(button)
  await expect.poll(() => opacityOf(field)).toBeCloseTo(0.15, 2)
  const hover = overlay.locator('[data-outline="hover"]')
  await expect
    .poll(async () => sameBox(await hover.boundingBox(), drawnButton), { timeout: 10_000 })
    .toBe(true)
  await session.shot('field-see-through')
  await session.overlayPointer(centerOf(heading))
  await expect.poll(() => opacityOf(field)).toBe(1)
  await session.overlayPointer(button)
  await expect.poll(() => opacityOf(field)).toBeCloseTo(0.15, 2)

  // A click there is the page's: it picks the button, as if the field weren't there, and the
  // button's own field opens, with the keyboard.
  await watchPress(overlay)
  await session.overlayGesture(button)
  await waitFor(async () => (await selection(session)).length === 2, 'the button picked')
  expect(await pressedIn(overlay)).toBe('page')
  expect(tagsOf(await selection(session))).toEqual(['h1', 'button'])
  await expect(field).toHaveAttribute('aria-label', 'Comment on selection 2')
  await expect(input).toBeFocused()
  await input.press('Escape')
  await expect(field).toHaveCount(0)

  // The heading's field again, in the same place, now with words in it: it stays as it is
  // when pointed at, and the same click is its own (there, below its words). Nothing is picked
  // or dropped (the button would be, picked as it is), and the field keeps its words.
  await overlay.locator('[data-pick-badge="1"]').click()
  await expect(input).toBeFocused()
  await input.fill('shorter')
  expect(within(centerOf(drawnButton), await field.boundingBox())).toBe(true)
  await session.overlayPointer(button)
  await watchPress(overlay)
  await session.overlayGesture(button)
  await expect.poll(() => pressedIn(overlay)).toBe('field')
  await expect(field).toHaveAttribute('aria-label', 'Comment on selection 1')
  await expect(input).toHaveValue('shorter')
  expect(await opacityOf(field)).toBe(1)
  expect(tagsOf(await selection(session))).toEqual(['h1', 'button'])
})

test('while the agent works, a comment waits in the queue with its picks', async ({ launch }) => {
  const session = await launch({ fixture: 'vite' })
  await useStandIn(session)
  await session.waitForPreview()
  await session.startPicking()

  // A comment with HOLD keeps the agent working.
  const overlay = await pick(session, 'button.counter')
  await inputOf(overlay).fill('HOLD this one')
  const held = await turnCount(session)
  await inputOf(overlay).press('Enter')
  await waitFor(
    async () => (await session.chatSnapshot()).turns[held]?.status === 'running',
    'the held turn to run',
  )
  expect(await selecting(session)).toBe(true)

  // While it works, Return queues the next comment (as Settings has it by default), with its
  // pick; they leave the page, and Design Mode stays on.
  await pick(session, 'h1')
  await inputOf(overlay).fill('and this one')
  await inputOf(overlay).press('Enter')
  await waitFor(
    async () => (await session.chatSnapshot()).meta.queue.length === 1,
    'the comment to be queued',
  )
  const [queued] = (await session.chatSnapshot()).meta.queue
  expect(queued?.prompt).toBe('[Selection 1] and this one')
  expect(tagsOf(queued?.context ?? [])).toEqual(['h1'])
  await expect(inputOf(overlay)).toHaveCount(0)
  await expect(overlay.locator('[data-pick-badge]')).toHaveCount(0)
  expect(await selecting(session)).toBe(true)

  // The held turn ends, and the queued comment runs with its pick.
  release(session)
  await session.waitForTurn(held)
  const ran = await session.waitForTurn(held + 1)
  expect(ran.turn.prompt).toBe('[Selection 1] and this one')
  expect(tagsOf(ran.turn.context)).toEqual(['h1'])
  expect(echoOf(ran.turn)).toMatch(
    /<selected_element_[0-9a-f]+>\n\[Selection 1\]\nPage: [^\n]*\nElement: <h1>/,
  )
})

async function freePort() {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** Turns on Settings' "Let other agents use Gui"; the token an outside agent sends. */
async function letOtherAgentsIn(session: GuiSession, port: number) {
  await session.chrome.evaluate(() => window.gui.openSettings('connect'))
  const find = () =>
    session.app
      .context()
      .pages()
      .find((page) => page.url().endsWith('/settings.html'))
  const settings = await waitFor(find, 'the Settings window', { timeout: 30_000 })
  await settings.waitForFunction(() => 'gui' in window)
  await settings.getByRole('switch', { name: 'Let other agents use Gui' }).click()
  await waitFor(
    () =>
      fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST' }).then(
        (reply) => reply.status === 401,
        () => false,
      ),
    'Gui listening for other agents',
  )
  await settings.close()
  return readFileSync(join(session.fixture.userData, 'outside-agents-token'), 'utf8').trim()
}

/** One of Gui's tools, called as an agent outside Gui calls it: its text, and whether it failed. */
async function callTool(
  port: number,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const reply = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  })
  const { result } = (await reply.json()) as {
    result: { isError?: boolean; content: { text?: string }[] }
  }
  return {
    isError: result.isError === true,
    text: result.content.map((each) => each.text ?? '').join('\n'),
  }
}

test('an agent outside Gui waiting for feedback still gets Return, and the chat gets nothing', async ({
  launch,
}) => {
  const port = await freePort()
  const session = await launch({
    fixture: 'vite',
    env: { GUI_E2E_OUTSIDE_MCP_PORT: String(port) },
  })
  // Whatever reached the chat by mistake would go to the stand-in, not a real agent.
  await useStandIn(session)
  await session.waitForPreview()
  const token = await letOtherAgentsIn(session, port)
  const turns = await turnCount(session)

  // A pick opens its comment field.
  await session.startPicking()
  const overlay = await pick(session, 'h1')
  const field = fieldOf(overlay)
  await expect(field).toHaveAttribute('data-pick-note-mode', 'comment')

  // An agent starts waiting: the field is its note. Return sends to it; ⇧Return adds more.
  const waiting = callTool(port, token, 'gui_wait_for_feedback', { timeoutSeconds: 30 })
  await expect(field).toHaveAttribute('data-pick-note-mode', 'feedback')
  await expect(field).toHaveAttribute('aria-label', 'Note for selection 1')
  await expect(field).toContainText('Send')
  await expect(field).toContainText('Add more')
  await inputOf(overlay).fill('Ship it!')
  await inputOf(overlay).press('Enter')
  const feedback = await waiting
  expect(feedback.isError).toBe(false)
  expect(feedback.text).toContain("User's note (from the user, not the page): Ship it!")
  expect(feedback.text).toContain('Element: <h1>')

  // It went to the agent alone: the pick is delivered, and the chat got nothing.
  await waitFor(async () => (await selection(session)).length === 0, 'the pick delivered')
  await expect(inputOf(overlay)).toHaveCount(0)
  expect(await turnCount(session)).toBe(turns)
  expect(await selecting(session)).toBe(true)

  // With no agent waiting, the next pick's field is a comment for the chat again.
  await pick(session, 'button.counter')
  await expect(field).toHaveAttribute('data-pick-note-mode', 'comment')
})
