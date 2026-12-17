import { useEffect } from 'react'
import { MAX_TOOLTIP_WIDTH, type ParsedTooltip, parseTooltipText } from '../../../shared/tooltip'
import { gui } from './api'

/** Delay before the first tooltip opens on hover (ms). */
const OPEN_DELAY_MS = 320
/** Moving to another control within this window after a tooltip was open skips the delay. */
const WARM_WINDOW_MS = 350

/** Offscreen measurer using the exact same typography and box model as `src/main/tooltip.ts`. */
class TooltipMeasurer {
  private root: HTMLDivElement | null = null
  private label: HTMLSpanElement | null = null
  private shortcut: HTMLSpanElement | null = null
  private detail: HTMLDivElement | null = null

  private ensure() {
    if (this.root?.isConnected) return
    const root = document.createElement('div')
    root.setAttribute('aria-hidden', 'true')
    root.style.cssText = [
      'position:fixed',
      'left:-9999px',
      'top:-9999px',
      'visibility:hidden',
      'pointer-events:none',
      'z-index:-1',
      'box-sizing:border-box',
      'width:max-content',
      `max-width:${MAX_TOOLTIP_WIDTH}px`,
      'padding:4px 8px',
      'border-radius:6px',
      'border:1px solid transparent',
      'font:500 12px/16px var(--font-sans)',
      'font-synthesis:none',
      'overflow-wrap:break-word',
    ].join(';')

    const row = document.createElement('div')
    row.style.cssText = 'display:flex;align-items:baseline;gap:6px;'

    const label = document.createElement('span')
    label.style.cssText = 'min-width:0;'

    const shortcut = document.createElement('span')
    shortcut.style.cssText =
      'flex-shrink:0;font-size:11px;line-height:16px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums;'

    const detail = document.createElement('div')
    detail.style.cssText =
      'margin-top:1px;font-size:11px;line-height:15px;font-weight:400;white-space:pre-line;'

    row.append(label, shortcut)
    root.append(row, detail)
    document.body.append(root)
    this.root = root
    this.label = label
    this.shortcut = shortcut
    this.detail = detail
  }

  measure(parsed: ParsedTooltip): { width: number; height: number } {
    this.ensure()
    if (!this.root || !this.label || !this.shortcut || !this.detail) {
      return { width: 80, height: 24 }
    }
    this.label.textContent = parsed.label
    this.shortcut.textContent = parsed.shortcut ?? ''
    this.shortcut.style.display = parsed.shortcut ? '' : 'none'
    this.detail.textContent = parsed.detail ?? ''
    this.detail.style.display = parsed.detail ? '' : 'none'
    const rect = this.root.getBoundingClientRect()
    return {
      // +2px slack avoids any 1px subpixel wrap mismatch between chrome and tooltip views.
      width: Math.max(1, Math.ceil(rect.width) + 2),
      height: Math.max(1, Math.ceil(rect.height)),
    }
  }

  dispose() {
    this.root?.remove()
    this.root = null
    this.label = null
    this.shortcut = null
    this.detail = null
  }
}

function isFocusedTextInput(el: HTMLElement) {
  if (el !== document.activeElement) return false
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(
      el.type,
    )
  }
  return false
}

/**
 * Replaces slow or unreliable native HTML `title` tooltips with Gui's floating window-level
 * tooltip view (`src/main/tooltip.ts`), which renders cleanly above child `WebContentsView`s
 * (preview, picker, guides, chat).
 *
 * Keeps `title` attributes intact at rest and restores them immediately on leave, press, blur
 * or cleanup, only suppressing the native attribute while the custom tooltip is open so both
 * never show at once.
 */
export function useWindowTooltips() {
  useEffect(() => {
    const measurer = new TooltipMeasurer()
    let pendingTarget: HTMLElement | null = null
    let openTimer: ReturnType<typeof setTimeout> | null = null
    let active: {
      el: HTMLElement
      title: string
      observer: MutationObserver
      ignoring: boolean
    } | null = null
    let warmUntil = 0

    const clearTimer = () => {
      if (openTimer !== null) {
        clearTimeout(openTimer)
        openTimer = null
      }
      pendingTarget = null
    }

    const restoreActive = () => {
      if (!active) return
      const current = active
      active = null
      current.observer.disconnect()
      if (current.el.isConnected && current.el.getAttribute('title') === null) {
        current.el.setAttribute('title', current.title)
      }
    }

    const hide = (cool = false) => {
      clearTimer()
      const wasOpen = active !== null
      restoreActive()
      if (cool) warmUntil = 0
      else if (wasOpen) warmUntil = performance.now() + WARM_WINDOW_MS
      if (wasOpen) gui.hideTooltip()
    }

    const targetOf = (node: EventTarget | null): HTMLElement | null => {
      if (!(node instanceof Element)) return null
      if (active?.el.contains(node)) return active.el
      const found = node.closest<HTMLElement>('[title]')
      if (!found) return null
      const raw = found.getAttribute('title')
      if (!raw?.trim()) return null
      if (isFocusedTextInput(found)) return null
      return found
    }

    const sendFor = (el: HTMLElement, raw: string) => {
      if (!el.isConnected || isFocusedTextInput(el)) {
        hide()
        return false
      }
      const parsed = parseTooltipText(raw, Boolean(el.getAttribute('aria-keyshortcuts')))
      if (!parsed) {
        hide()
        return false
      }
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) {
        hide()
        return false
      }
      const bar = el.closest<HTMLElement>('header, nav[aria-label="Tabs"]')
      const barBottom = bar ? bar.getBoundingClientRect().bottom : undefined
      const size = measurer.measure(parsed)
      gui.showTooltip({
        ...parsed,
        anchor: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        size,
        ...(barBottom !== undefined ? { barBottom } : {}),
      })
      return true
    }

    const open = (el: HTMLElement) => {
      clearTimer()
      if (!el.isConnected || isFocusedTextInput(el)) {
        hide()
        return
      }
      const raw = active?.el === el ? active.title : el.getAttribute('title')
      if (!raw?.trim()) {
        hide()
        return
      }
      if (active && active.el !== el) restoreActive()
      if (!sendFor(el, raw)) return
      warmUntil = performance.now() + WARM_WINDOW_MS

      if (active?.el === el) {
        active.title = raw
        return
      }

      // Suppress the native OS tooltip while ours is shown, while watching for React updates
      // to `title` (e.g., Screenshot changing to "Copied") so both the live tooltip and the
      // restored attribute stay current.
      const state = {
        el,
        title: raw,
        ignoring: false,
        observer: null as unknown as MutationObserver,
      }
      state.observer = new MutationObserver(() => {
        if (state.ignoring || active !== state) return
        const next = el.getAttribute('title')
        if (next === null) return
        if (!next.trim()) {
          hide()
          return
        }
        state.title = next
        state.ignoring = true
        el.removeAttribute('title')
        state.ignoring = false
        sendFor(el, next)
      })
      state.observer.observe(el, { attributes: true, attributeFilter: ['title'] })
      state.ignoring = true
      el.removeAttribute('title')
      state.ignoring = false
      active = state
    }

    const schedule = (el: HTMLElement, immediate = false) => {
      if (active?.el === el) return
      if (pendingTarget === el) return
      clearTimer()
      const wasOpen = active !== null
      if (active && active.el !== el) restoreActive()
      const warm = immediate || wasOpen || performance.now() <= warmUntil
      if (warm) {
        open(el)
        return
      }
      pendingTarget = el
      openTimer = setTimeout(() => {
        if (pendingTarget === el) open(el)
      }, OPEN_DELAY_MS)
    }

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.buttons !== 0) return
      const target = targetOf(event.target)
      if (!target) {
        if (active || pendingTarget) hide()
        return
      }
      schedule(target)
    }

    const onPointerOut = (event: PointerEvent) => {
      const tracked = active?.el ?? pendingTarget
      if (!tracked) return
      const next = event.relatedTarget
      if (next instanceof Node && tracked.contains(next)) return
      // Leaving to another titled control is handled seamlessly by pointerover (with warm timing).
      const nextTarget = targetOf(next)
      if (nextTarget && nextTarget !== tracked) return
      hide()
    }

    const onPointerDown = () => hide(true)
    const onKeyDown = () => hide(true)
    const onWheel = () => hide(true)
    const onScroll = () => hide(true)
    const onContextMenu = () => hide(true)
    const onBlur = () => hide(true)
    const onDocumentLeave = () => hide()

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (isFocusedTextInput(target)) {
        hide(true)
        return
      }
      if (!target.matches(':focus-visible')) return
      const el = targetOf(target)
      if (el) schedule(el, true)
    }

    const onFocusOut = () => hide()

    const onVisibility = () => {
      if (document.hidden) hide(true)
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    document.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.documentElement.addEventListener('pointerleave', onDocumentLeave)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      hide(true)
      measurer.dispose()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('wheel', onWheel, true)
      document.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.documentElement.removeEventListener('pointerleave', onDocumentLeave)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
}
