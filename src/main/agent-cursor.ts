import { app, type WebContents, WebContentsView } from 'electron'
import { CURSOR_HEIGHT, CURSOR_TIP, cursorWidth } from '../shared/cursor'
import { Events } from '../shared/ipc'
import type { SpringConfig } from '../shared/motion'
import type { CursorAction, CursorState, Point, Rect } from '../shared/types'
import { Flight, prefersReducedMotion } from './panel-flight'
import { guardAppContents, loadRenderer, PRELOAD } from './renderer'

/** After the agent's last action the cursor stays this long, then fades out. */
const IDLE_MS = 1500
/** The fade is over (--motion-fade is 150 ms) and the view goes, so it takes no more input. */
const FADE_OUT_MS = 200
/** A click waits for the cursor to arrive, but never longer than this. */
const ARRIVAL_MAX_MS = 200
/** Within this many pixels of its point the cursor counts as arrived: the rest can't be seen. */
const ARRIVED_PX = 2
/**
 * How the cursor glides: critically damped, so it never overshoots the point the agent
 * targets, and quick, because a click waits for it. It's within `ARRIVED_PX` of a point
 * anywhere on the page in under 200 ms.
 */
const GLIDE: SpringConfig = { damping: 1, response: 0.12 }

/**
 * How long the cursor stays after the last action. Unpackaged builds take
 * GUI_E2E_CURSOR_IDLE_MS over it, so the end-to-end tests have time to look at it.
 */
function idleDelay() {
  const forced = app.isPackaged ? undefined : Number(process.env.GUI_E2E_CURSOR_IDLE_MS)
  return forced !== undefined && Number.isFinite(forced) && forced >= 0 ? forced : IDLE_MS
}

/** The tab (tab.ts) whose preview the agent points at. */
export interface AgentCursorHost {
  /** The page whose display frames the glide steps on: the window's own (panel-flight.ts) */
  frames(): WebContents
  /**
   * Where the preview is in the window, or null while there's nothing on screen to point at:
   * it's hidden or covered, it's morphing into a new layout, or its tab is in the background.
   */
  placement(): Rect | null
  /** How large the page is drawn there: its CSS pixels times this are the window's */
  scale(): number
  /** The agent driving the preview, for the label */
  name(): string
}

/**
 * Shows the agent's pointer over the preview while it drives the page (preview-interactions.ts
 * says where it acts). A small transparent view of Gui's own (src/renderer/src/cursor) glides
 * to each point on the display's frames and carries the agent's name; it appears at the first
 * point rather than flying in, and fades out `IDLE_MS` after the last action.
 *
 * The view takes the pointer wherever it lies, transparent or not, and Electron can't make a
 * view click-through or unfocusable, so it's no larger than what it draws, it's out of sight
 * the moment it fades, and nothing here ever gives it the keyboard: the chat keeps it.
 * Positions are kept as the page's own (CSS pixels) and turned into the window's whenever the
 * view moves, so a layout change under a visible cursor moves it along with the page.
 */
export class AgentCursor {
  readonly view: WebContentsView
  /** Where the cursor is when it isn't gliding (page CSS pixels); null while it's out of sight */
  private at: Point | null = null
  /** Where the glide is going, which it follows if the goal changes mid-flight */
  private goal: Point = { x: 0, y: 0 }
  private flight: Flight | null = null
  /** The cursor is on, as the view draws it; false while it fades out and when it's gone */
  private shown = false
  /** The view is in sight, which takes a little longer to end than `shown` */
  private visible = false
  /** The label hangs to the arrow's left, where the page ends */
  private flipped = false
  private action: CursorState['action'] = null
  private seq = 0
  /** What the view was last sent, to skip sending the same again. */
  private lastSent: string | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private fadeTimer: NodeJS.Timeout | null = null
  /** Clicks waiting for the glide to end */
  private readonly arrivals = new Set<() => void>()
  private disposed = false

  constructor(private readonly host: AgentCursorHost) {
    this.view = new WebContentsView({
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
    })
    this.view.setBackgroundColor('#00000000')
    this.view.setVisible(false)
    guardAppContents(this.view.webContents)
    loadRenderer(this.view.webContents, 'cursor').catch((error) =>
      console.error('[gui] failed to load the agent cursor', error),
    )
    // A reloaded page draws from the next state; send it one now.
    this.view.webContents.on('did-finish-load', () => {
      this.lastSent = null
      this.send()
    })
  }

  owns(wc: WebContents) {
    return wc === this.view.webContents
  }

  /**
   * The agent is about to act at `target`, a point of the page in CSS pixels. The cursor glides
   * there (or, the first time in a while and with Reduce motion on, is simply there). A click,
   * and typing, which clicks the field first, wait for it to arrive, so the press lands on the
   * cursor: a few frames, at most `ARRIVAL_MAX_MS`. Moving, scrolling and pressing keys don't
   * wait: the page gets them at once. Never rejects; the cursor only decorates the action.
   */
  async pointTo(target: Point, action: CursorAction) {
    const placement = this.host.placement()
    if (this.disposed || !placement) return this.dismiss()
    this.cancelFade()
    this.goal = target
    if (!this.at || prefersReducedMotion()) {
      this.flight?.stop()
      this.flight = null
      this.at = target
    } else if (!this.flight) {
      this.glide(this.at)
    }
    this.shown = true
    this.place()
    this.armIdle()
    if ((action === 'click' || action === 'type') && this.flight) await this.arrival()
    // Gone meanwhile: the preview was covered, or the tab left.
    if (!this.shown) return
    this.action = { kind: action, seq: ++this.seq }
    this.send()
    this.armIdle()
  }

  /** The preview moved, resized or went: the cursor follows the page, or goes with it. */
  layout() {
    if (this.visible) this.place()
  }

  /** Out of sight at once, wherever it was; the next action brings it back where it points. */
  dismiss() {
    this.cancelFade()
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.flight?.stop()
    this.flight = null
    this.at = null
    this.shown = false
    // Sent before the view goes, so it fades in the next time it's shown.
    this.send()
    this.setVisible(false)
    this.arrive()
  }

  dispose() {
    this.disposed = true
    this.dismiss()
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close()
  }

  /** Starts gliding from `from` (where the cursor is) to the goal, unless it's there. */
  private glide(from: Point) {
    if (this.distance(from) <= ARRIVED_PX) {
      this.at = this.goal
      return
    }
    const flight: Flight = new Flight({
      frames: this.host.frames(),
      from,
      velocity: { x: 0, y: 0 },
      config: GLIDE,
      // Asked again before every step, so a new point mid-glide redirects it, keeping its speed.
      target: () => this.goal,
      frame: () => {
        this.place()
        if (this.distance(flight.point) <= ARRIVED_PX) this.arrive()
      },
      rest: () => {
        if (this.flight === flight) this.flight = null
        this.at = this.goal
        this.place()
        this.arrive()
      },
    })
    this.flight = flight
  }

  /** How far `point` is from the goal on screen, in pixels. */
  private distance(point: Point) {
    return Math.hypot(point.x - this.goal.x, point.y - this.goal.y) * this.host.scale()
  }

  /**
   * Puts the view where the cursor is: its arrow's tip on the point, in the window's pixels,
   * with the label on the side the page has room for.
   */
  private place() {
    const placement = this.host.placement()
    const point = this.flight?.point ?? this.at
    if (!placement || !point) return this.dismiss()
    const scale = this.host.scale()
    const tip = {
      x: Math.round(placement.x + point.x * scale),
      y: Math.round(placement.y + point.y * scale),
    }
    const width = cursorWidth(this.host.name())
    // How far the view reaches past the tip, on the label's side.
    const reach = width - CURSOR_TIP
    this.flipped = tip.x + reach > placement.x + placement.width && tip.x - reach >= placement.x
    this.view.setBounds({
      x: this.flipped ? tip.x - reach : tip.x - CURSOR_TIP,
      y: tip.y - CURSOR_TIP,
      width,
      height: CURSOR_HEIGHT,
    })
    // The state first, so the view is drawing the cursor by the time it's in sight.
    this.send()
    this.setVisible(true)
  }

  private setVisible(visible: boolean) {
    if (this.visible === visible || this.view.webContents.isDestroyed()) return
    this.visible = visible
    this.view.setVisible(visible)
  }

  private send() {
    if (this.view.webContents.isDestroyed()) return
    const state: CursorState = {
      name: this.host.name(),
      shown: this.shown,
      flip: this.flipped,
      action: this.action,
    }
    // The same picture again draws nothing new; most of a glide's frames are that.
    const json = JSON.stringify(state)
    if (json === this.lastSent) return
    this.lastSent = json
    this.view.webContents.send(Events.cursorState, state)
  }

  /** Counts `IDLE_MS` from now, replacing the count from the action before. */
  private armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      this.shown = false
      this.send()
      this.fadeTimer = setTimeout(() => this.dismiss(), FADE_OUT_MS)
    }, idleDelay())
  }

  /** An action while it fades out keeps it. */
  private cancelFade() {
    if (this.fadeTimer) clearTimeout(this.fadeTimer)
    this.fadeTimer = null
  }

  /** Resolves once the glide has ended, or after `ARRIVAL_MAX_MS`. */
  private arrival() {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.arrivals.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ARRIVAL_MAX_MS)
      this.arrivals.add(done)
    })
  }

  private arrive() {
    for (const done of [...this.arrivals]) done()
  }
}
