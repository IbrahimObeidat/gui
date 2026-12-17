import { describe, expect, test } from 'bun:test'
import { parseTooltipText, placeTooltip } from '../src/shared/tooltip'

describe('parseTooltipText', () => {
  test('extracts a trailing shortcut when the control declares aria-keyshortcuts', () => {
    expect(parseTooltipText('Design mode (⌘D)', true)).toEqual({
      label: 'Design mode',
      shortcut: '⌘D',
    })
    expect(parseTooltipText('Hide chat (⌘B)', true)).toEqual({
      label: 'Hide chat',
      shortcut: '⌘B',
    })
  })

  test('keeps parentheses in labels without aria-keyshortcuts and handles plain/dynamic labels', () => {
    expect(parseTooltipText('Hand (H, or hold Space)', false)).toEqual({
      label: 'Hand (H, or hold Space)',
    })
    expect(parseTooltipText('Desktop · fills the window', false)).toEqual({
      label: 'Desktop · fills the window',
    })
    expect(parseTooltipText('Copied', true)).toEqual({ label: 'Copied' })
  })

  test('preserves secondary lines as detail', () => {
    expect(parseTooltipText('Dev server: Running\npnpm dev · Restart, stop, logs', false)).toEqual({
      label: 'Dev server: Running',
      detail: 'pnpm dev · Restart, stop, logs',
    })
  })

  test('returns null for blank text', () => {
    expect(parseTooltipText('   ', false)).toBeNull()
    expect(parseTooltipText('\n  \n', true)).toBeNull()
  })
})

describe('placeTooltip', () => {
  test('aligns toolbar tooltips cleanly beneath the bar without overlapping it', () => {
    const placed = placeTooltip(
      { x: 900, y: 8, width: 28, height: 28 },
      { width: 120, height: 26 },
      { width: 1280, height: 820 },
      44,
    )
    expect(placed.side).toBe('below')
    expect(placed.bounds.y).toBeGreaterThan(44)
    expect(placed.bounds.y + placed.inset.y).toBe(48)
    expect(placed.bounds.x + placed.inset.x).toBe(854)
  })

  test('clamps right-edge toolbar tooltips inside the window', () => {
    const placed = placeTooltip(
      { x: 1244, y: 8, width: 28, height: 28 },
      { width: 110, height: 26 },
      { width: 1280, height: 820 },
      44,
    )
    expect(placed.side).toBe('below')
    const pillLeft = placed.bounds.x + placed.inset.x
    const pillRight = pillLeft + 110
    expect(pillRight).toBeLessThanOrEqual(1280 - 8)
    expect(placed.bounds.x + placed.bounds.width).toBeLessThanOrEqual(1280)
  })

  test('flips above bottom-edge controls without overlapping the anchor', () => {
    const anchor = { x: 200, y: 786, width: 24, height: 24 }
    const placed = placeTooltip(anchor, { width: 96, height: 26 }, { width: 1280, height: 820 })
    expect(placed.side).toBe('above')
    expect(placed.bounds.y + placed.bounds.height).toBeLessThan(anchor.y)
    expect(placed.bounds.y + placed.inset.y + 26).toBe(anchor.y - 6)
  })
})
