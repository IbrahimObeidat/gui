import type { Point, Rect } from './types'

/** Maximum characters kept per tooltip field across IPC. */
export const MAX_TOOLTIP_LABEL = 240
export const MAX_TOOLTIP_SHORTCUT = 48
export const MAX_TOOLTIP_DETAIL = 320
/** Maximum width of a rendered tooltip pill (CSS pixels). */
export const MAX_TOOLTIP_WIDTH = 280

/** Request sent from a window renderer to display a floating tooltip over child views. */
export interface TooltipRequest {
  /** Primary label shown on the first line. */
  label: string
  /** Optional keyboard shortcut shown quieter beside the primary label. */
  shortcut?: string
  /** Optional quieter secondary line(s) beneath the primary line. */
  detail?: string
  /** Hovered or focused control rect in the sender page's CSS pixels. */
  anchor: Rect
  /** Measured pill dimensions in CSS pixels (excluding outer shadow margins). */
  size: { width: number; height: number }
  /**
   * Bottom edge of the chrome bar holding the control (in sender CSS pixels), so all
   * controls in the same bar align their tooltips along one clean baseline beneath it.
   */
  barBottom?: number
}

export interface ParsedTooltip {
  label: string
  shortcut?: string
  detail?: string
}

export interface TooltipPlacement {
  /** Bounds for the transparent tooltip view, in window content coordinates. */
  bounds: Rect
  /** Pill offset inside the tooltip view (CSS pixels). */
  inset: Point
  /** Maximum pill width inside the view (CSS pixels). */
  maxWidth: number
  /** Whether the pill landed below or flipped above the anchor. */
  side: 'below' | 'above'
}

const EDGE_PAD = 8
const ANCHOR_GAP = 6
const BAR_GAP = 4
const SHADOW_X = 12
const SHADOW_TOP = 2
const SHADOW_BOTTOM = 14

/**
 * Splits a control's `title` string into its primary label, optional trailing keyboard
 * shortcut (when the control declares `aria-keyshortcuts`), and optional secondary lines.
 */
export function parseTooltipText(raw: string, hasShortcut: boolean): ParsedTooltip | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lines = trimmed.split('\n')
  const first = (lines[0] ?? '').trim()
  if (!first) return null
  const rest = lines
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
  const detail = rest ? rest.slice(0, MAX_TOOLTIP_DETAIL) : undefined
  if (hasShortcut) {
    const match = /^(.+?)\s+\(([^()]+)\)$/.exec(first)
    if (match?.[1] && match[2]) {
      return {
        label: match[1].trim().slice(0, MAX_TOOLTIP_LABEL),
        shortcut: match[2].trim().slice(0, MAX_TOOLTIP_SHORTCUT),
        ...(detail ? { detail } : {}),
      }
    }
  }
  return {
    label: first.slice(0, MAX_TOOLTIP_LABEL),
    ...(detail ? { detail } : {}),
  }
}

/**
 * Places a tooltip pill centered beneath `anchor` (or above it near the window's bottom edge),
 * clamped inside `windowSize`. The returned view bounds include room for the pill's shadow
 * while guaranteeing the view never overlaps `anchor` or `barBottom`, so it can never steal
 * hover from the control it describes.
 */
export function placeTooltip(
  anchor: Rect,
  size: { width: number; height: number },
  windowSize: { width: number; height: number },
  barBottom?: number,
): TooltipPlacement {
  const maxWidth = Math.max(
    40,
    Math.min(MAX_TOOLTIP_WIDTH, Math.floor(windowSize.width - EDGE_PAD * 2)),
  )
  const pillWidth = Math.max(1, Math.min(Math.ceil(size.width), maxWidth))
  const pillHeight = Math.max(1, Math.ceil(size.height))

  const idealX = anchor.x + anchor.width / 2 - pillWidth / 2
  const maxX = Math.max(EDGE_PAD, windowSize.width - pillWidth - EDGE_PAD)
  const pillX = Math.round(Math.max(EDGE_PAD, Math.min(idealX, maxX)))

  const anchorBottom = anchor.y + anchor.height
  const belowY = Math.round(
    Math.max(anchorBottom + ANCHOR_GAP, barBottom !== undefined ? barBottom + BAR_GAP : 0),
  )
  const aboveY = Math.round(anchor.y - pillHeight - ANCHOR_GAP)
  const fitsBelow = belowY + pillHeight + EDGE_PAD <= windowSize.height

  const side: 'below' | 'above' = !fitsBelow && aboveY >= EDGE_PAD ? 'above' : 'below'
  const pillY =
    side === 'above'
      ? aboveY
      : Math.min(belowY, Math.max(EDGE_PAD, windowSize.height - pillHeight - EDGE_PAD))

  const viewX = Math.max(0, pillX - SHADOW_X)
  const viewRight = Math.min(windowSize.width, pillX + pillWidth + SHADOW_X)

  let viewY: number
  let viewBottom: number
  if (side === 'below') {
    // Never overlap the hovered control or the chrome bar holding it.
    const minTop = Math.ceil(
      Math.max(anchorBottom + 1, barBottom !== undefined ? barBottom + 1 : 0),
    )
    viewY = Math.max(0, Math.min(pillY, Math.max(minTop, pillY - SHADOW_TOP)))
    viewBottom = Math.min(windowSize.height, pillY + pillHeight + SHADOW_BOTTOM)
  } else {
    viewY = Math.max(0, pillY - SHADOW_TOP)
    // Keep the bottom shadow strictly above the hovered anchor.
    const maxBottom = Math.floor(anchor.y - 1)
    viewBottom = Math.min(
      windowSize.height,
      Math.max(pillY + pillHeight, Math.min(maxBottom, pillY + pillHeight + SHADOW_BOTTOM)),
    )
  }

  return {
    bounds: {
      x: viewX,
      y: viewY,
      width: Math.max(1, Math.round(viewRight - viewX)),
      height: Math.max(1, Math.round(viewBottom - viewY)),
    },
    inset: { x: pillX - viewX, y: pillY - viewY },
    maxWidth,
    side,
  }
}
