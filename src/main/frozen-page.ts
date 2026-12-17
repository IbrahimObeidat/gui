import type { WebContents } from 'electron'

/** How long a page has to answer, in each of its two waits (`watchForFreeze`). */
const ANSWER_MS = 2000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface Frozen {
  /** Takes down where the page's process stands, before it's ended */
  trace(pid: number): Promise<void>
  /** Ends the process and loads the page again */
  revive(): void
}

/**
 * Notices when one of Gui's own pages freezes. A page can lock up for good inside Chromium with
 * nothing running in it: it shows its last frame and ignores every click and key, and another
 * tab and back doesn't help. (The chat has, as a pick handed it the keyboard.) Chromium says so
 * only 15 seconds after a click or key went unanswered, so the page is asked itself, a moment
 * after the user turns to it: it got the keyboard, a key, or a click.
 */
export function watchForFreeze(wc: WebContents, { trace, revive }: Frozen, wait = ANSWER_MS) {
  let asking = false

  const ask = async () => {
    // What was just asked of it may be what freezes it.
    await sleep(wait / 4)
    // Loading, it can't answer yet; with its DevTools open, it may be stopped at a breakpoint.
    if (wc.isDestroyed() || wc.isLoadingMainFrame() || wc.isDevToolsOpened()) return
    const pid = wc.getOSProcessId()
    let answered = false
    const answer = wc.mainFrame
      .executeJavaScript('0')
      // Gone (it crashed, or loads again) isn't frozen either.
      .catch(() => undefined)
      .then(() => {
        answered = true
      })
    // Twice: the first wait can run out because the Mac slept, or main itself was held up.
    for (let waits = 0; waits < 2 && !answered; waits++) await Promise.race([answer, sleep(wait)])
    if (!answered) await trace(pid)
    if (!answered && !wc.isDestroyed() && wc.getOSProcessId() === pid) revive()
  }

  const turnedTo = () => {
    if (asking) return
    asking = true
    ask()
      .catch((error) => console.error('[gui] couldn’t ask a page whether it answers', error))
      .finally(() => {
        asking = false
      })
  }
  wc.on('focus', turnedTo)
  wc.on('before-input-event', turnedTo)
  wc.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type === 'mouseDown') turnedTo()
  })
}
