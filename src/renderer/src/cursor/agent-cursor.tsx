import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import { CURSOR_TIP, LABEL_OFFSET, LABEL_TOP, labelWidth } from '../../../shared/cursor'
import type { CursorState } from '../../../shared/types'
import { gui } from '../lib/api'
import { cn } from '../lib/cn'

const HIDDEN: CursorState = { name: '', shown: false, flip: false, action: null }

/** The arrow's size, whose tip is its top-left corner */
const ARROW = { width: 12, height: 18 }
/** The dots of the typing hint take turns, this far apart (ms) */
const DOT_DELAYS = [0, 200, 400]
/** Beside the arrow, the hint's near edge from the tip */
const HINT_OFFSET = 16

/**
 * The agent's cursor, drawn in its own small view that main moves over the preview
 * (main/agent-cursor.ts): an arrow whose tip is at the point the agent is acting on, a label
 * with the agent's name under it, a ring that opens out of the tip on a click, and a hint beside
 * the arrow while it types or scrolls. Everything is placed from the tip, which sits at
 * `CURSOR_TIP` from the view's top and its left edge, or its right when the label is flipped to
 * the arrow's left. It takes no input of its own; it's kept too small, and gone too soon, for
 * the pointer to be in its way.
 */
export function AgentCursor() {
  const [state, setState] = useState<CursorState>(HIDDEN)

  useEffect(() => gui.onCursorState(setState), [])

  const { name, shown, flip, action } = state
  const click = action?.kind === 'click' || action?.kind === 'type' ? action : null
  /** `inset` from the tip, on the side the label hangs to */
  const side = (inset: number): CSSProperties => (flip ? { right: inset } : { left: inset })

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none relative size-full overflow-hidden transition-opacity duration-(--motion-fade)',
        shown ? 'opacity-100' : 'opacity-0',
      )}
    >
      <div
        data-cursor-tip=""
        className="absolute"
        style={{ top: CURSOR_TIP, left: flip ? `calc(100% - ${CURSOR_TIP}px)` : CURSOR_TIP }}
      >
        {click && (
          <span
            key={`ripple-${click.seq}`}
            data-cursor-ripple=""
            className="absolute -top-3 -left-3 size-6 animate-cursor-ripple rounded-full border-2 border-accent motion-reduce:animate-cursor-ripple-fade"
          />
        )}
        <svg
          // Replays the press each time the agent clicks.
          key={click ? `press-${click.seq}` : 'still'}
          viewBox={`0 0 ${ARROW.width} ${ARROW.height}`}
          width={ARROW.width}
          height={ARROW.height}
          aria-hidden="true"
          className={cn(
            'absolute top-0 left-0 origin-top-left overflow-visible fill-accent stroke-accent-fg',
            click && 'animate-cursor-press motion-reduce:animate-none',
          )}
          strokeWidth={1.5}
          strokeLinejoin="round"
        >
          <path d="M0 0 0 15.5 3.8 12.2 6.4 18 8.9 16.9 6.4 11.2 11.5 11.2Z" />
        </svg>
        {action?.kind === 'type' && (
          <Hint key={`type-${action.seq}`} style={{ top: -2, ...side(HINT_OFFSET) }}>
            {DOT_DELAYS.map((delay) => (
              <span
                key={delay}
                className="size-1 animate-cursor-dot rounded-full bg-accent-fg"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </Hint>
        )}
        {action?.kind === 'scroll' && (
          <Hint key={`scroll-${action.seq}`} style={{ top: -2, ...side(HINT_OFFSET) }}>
            <svg
              viewBox="0 0 8 12"
              width={8}
              height={12}
              fill="none"
              aria-hidden="true"
              className="stroke-accent-fg"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M1 4 4 1 7 4M1 8 4 11 7 8" />
            </svg>
          </Hint>
        )}
        <span
          data-cursor-label=""
          className="absolute flex h-5 items-center rounded-full bg-accent px-2 shadow-raised"
          style={{
            top: LABEL_TOP,
            maxWidth: labelWidth(name),
            // Flipped, it ends where it would have started, mirrored about the arrow's middle.
            ...(flip ? { right: LABEL_OFFSET - ARROW.width } : { left: LABEL_OFFSET }),
          }}
        >
          <span className="min-w-0 truncate font-medium text-caption text-accent-fg">{name}</span>
        </span>
      </div>
    </div>
  )
}

/** What the agent is doing, in a small chip beside the arrow for a moment. */
function Hint({ style, children }: { style: CSSProperties; children: ReactNode }) {
  return (
    <span
      data-cursor-hint=""
      className="absolute flex h-4 animate-cursor-hint items-center gap-0.5 rounded-full bg-accent px-1.5 shadow-raised"
      style={style}
    >
      {children}
    </span>
  )
}
