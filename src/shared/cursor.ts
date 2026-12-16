/*
 * The agent's cursor is a small view of Gui's own that main moves over the preview
 * (main/agent-cursor.ts), with the arrow, its name and a click's ripple drawn in it
 * (renderer/src/cursor). Both sides lay it out from these numbers, in the view's own pixels, so
 * the arrow's tip is where main put it.
 */

/**
 * The arrow's tip from the view's top edge, and from its left edge (its right edge, when the
 * label is flipped): the room a click's ripple has around it.
 */
export const CURSOR_TIP = 14

/** The view's height: the arrow and the label hanging under it. */
export const CURSOR_HEIGHT = 48

/** The label's top, from the tip: under the arrow, which it overlaps a little. */
export const LABEL_TOP = 14

/** The label's near edge from the tip, which it sits to the side of. */
export const LABEL_OFFSET = 8

/** Past this the label's name is cut short; under this the hint beside the arrow has no room. */
const LABEL_MAX_WIDTH = 148
const LABEL_MIN_WIDTH = 44
/** A caption character's width, with room to spare, and the label's padding. */
const LABEL_CHARACTER = 7
const LABEL_PADDING = 16

/** How wide the label is allowed to grow for `name`: the room the view leaves it. */
export function labelWidth(name: string) {
  const wanted = name.length * LABEL_CHARACTER + LABEL_PADDING
  return Math.min(LABEL_MAX_WIDTH, Math.max(LABEL_MIN_WIDTH, wanted))
}

/**
 * The view's width for `name`: the label beside the arrow, and nothing more. The view takes the
 * pointer wherever it lies, so it stays no larger than what it draws.
 */
export function cursorWidth(name: string) {
  return CURSOR_TIP + LABEL_OFFSET + labelWidth(name)
}
