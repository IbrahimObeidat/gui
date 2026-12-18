import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AgentId, CUSTOM_AGENT_PREFIX, isRegion } from '../src/shared/types'
import { electronExecutable, waitFor } from './helpers/env'
import type { GuiSession } from './helpers/session'
import { expect, test } from './helpers/test'

// Voice mode (main/voice.ts): with it on, a click on the page opens the comment field and the
// microphone, the words show there as they're heard, and a quiet spell sends them into the
// chat as said aloud. Neither the microphone nor the speech model is touched: Chromium's fake
// capture plays a recorded tone where the microphone would be (GUI_E2E_VOICE_AUDIO), nothing
// plays aloud, and a stub that prints scripted words stands in for the transcriber
// (GUI_E2E_VOICE_HELPER). Both doors work only under the e2e tests.

const AGENT: AgentId = `${CUSTOM_AGENT_PREFIX}Voice`

/** A stand-in ACP agent that echoes the prompt's text. No login, no usage. */
const AGENT_SCRIPT = String.raw`
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
const handle = ({ id, method, params }) => {
  if (method === undefined || id === undefined) return
  if (method === 'initialize')
    return write({ id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } }, authMethods: [] } })
  if (method === 'session/new') return write({ id, result: { sessionId: 'session-' + process.pid } })
  if (method === 'session/prompt') {
    const text = params.prompt.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
    const content = { type: 'text', text }
    write({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content } } })
    return write({ id, result: { stopReason: 'end_turn' } })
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

const SAID = 'Make this heading bigger and a little bolder.'

/**
 * The transcriber's stand-in: ready at once, then the words as a speaker's would come, then
 * nothing more, as if they'd gone quiet. Once Gui ends the audio it says the words settled,
 * counts what it heard (bytes, not the audio itself) beside itself, and exits 0.
 */
const STUB = `#!/bin/sh
echo '{"ready":true}'
sleep 0.4
echo '{"text":"Make this","final":false}'
sleep 0.4
echo '{"text":"Make this heading bigger","final":false}'
sleep 0.4
echo '{"text":"${SAID}","final":true}'
bytes=$(wc -c | tr -d ' ')
echo "$bytes" > "$(dirname "$0")/heard-bytes"
echo '{"text":"${SAID}","final":true}'
`

/** Three seconds of a quiet 220 Hz tone: 48 kHz mono 16-bit PCM, as Chromium's fake capture reads */
function toneWav(path: string) {
  const rate = 48_000
  const samples = rate * 3
  const out = Buffer.alloc(44 + samples * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(out.length - 8, 4)
  out.write('WAVE', 8)
  out.write('fmt ', 12)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++)
    out.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 220 * index) / rate) * 6000),
      44 + index * 2,
    )
  writeFileSync(path, out)
}

async function chooseStandIn(session: GuiSession) {
  const script = join(session.fixture.base, 'voice-agent.cjs')
  writeFileSync(script, AGENT_SCRIPT)
  const agents = {
    Voice: { command: electronExecutable(), args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } },
  }
  writeFileSync(join(session.fixture.userData, 'agents.json'), JSON.stringify(agents))
  await session.chrome.evaluate(() => window.gui.checkAgents())
  const listed = async () => (await session.state()).agents.some((agent) => agent.id === AGENT)
  await waitFor(listed, 'the stand-in agent to be listed')
  await session.chrome.evaluate((id) => window.gui.setAgent(id), AGENT)
  const selected = async () => (await session.chatSnapshot()).meta.agentId === AGENT
  await waitFor(selected, 'the stand-in agent to be selected')
}

const centerOf = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
})

test('a comment said at the page goes into the chat, as said aloud', async ({ launch }) => {
  const doors = mkdtempSync(join(tmpdir(), 'gui-voice-e2e-'))
  try {
    const stub = join(doors, 'gui-transcribe')
    writeFileSync(stub, STUB)
    chmodSync(stub, 0o755)
    const wav = join(doors, 'voice.wav')
    toneWav(wav)

    const session = await launch({
      fixture: 'vite',
      env: { GUI_E2E_VOICE_HELPER: stub, GUI_E2E_VOICE_AUDIO: wav },
    })
    await chooseStandIn(session)
    await session.waitForPreview()

    // The button beside Design mode turns Voice mode on, and Design mode with it.
    const button = session.chrome.getByRole('button', { name: 'Voice mode' })
    await expect(button).not.toHaveAttribute('aria-disabled', 'true')
    await button.click()
    await waitFor(async () => {
      const { preview } = await session.state()
      return preview.voice && preview.selecting
    }, 'Voice mode, and Design mode with it')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    const overlay = await session.pickPage()
    await overlay.getByRole('application', { name: 'Design mode' }).waitFor()

    // A click on the heading picks it and opens the microphone; the words show at the page
    // as they're heard.
    const index = (await session.chatSnapshot()).turns.length
    await session.overlayGesture(centerOf(await session.viewBox('h1')))
    await expect(overlay.getByText('Make this heading bigger', { exact: false })).toBeVisible()
    await session.shot('voice-listening')

    // Quiet for 2 s closes the microphone, and 1.5 s later the words go into the chat with
    // the heading, the agent told they were said aloud.
    const { turn } = await session.waitForTurn(index, 30_000)
    expect(turn.status, turn.error ?? '').toBe('done')
    expect(turn.prompt).toContain(SAID)
    expect(turn.context.map((picked) => (isRegion(picked) ? 'area' : picked.tag))).toEqual(['h1'])
    const answer = turn.items.flatMap((item) => (item.kind === 'text' ? [item.text] : [])).join('')
    expect(answer).toMatch(/said aloud/i)

    // The tone reached the transcriber, and the microphone closed with the comment.
    const heard = join(doors, 'heard-bytes')
    await waitFor(() => existsSync(heard), 'the stand-in transcriber to finish')
    expect(Number(readFileSync(heard, 'utf8').trim())).toBeGreaterThan(16_000)

    // Voice mode stays on for the next comment; Esc with nothing being said ends it, and
    // Design mode with it.
    expect((await session.state()).preview.voice).toBe(true)
    await overlay.keyboard.press('Escape')
    await waitFor(async () => {
      const { preview } = await session.state()
      return !preview.voice && !preview.selecting
    }, 'Voice mode to end')
  } finally {
    rmSync(doors, { recursive: true, force: true })
  }
})
