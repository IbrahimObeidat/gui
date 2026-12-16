import type { TabKind } from '../../../shared/types'
import { cn } from './cn'
import { Folder, Globe, type IconComponent, MessageSquare, Plus, Shapes } from './icons'

/** What a framed icon stands for: every tab kind, plus a chat on the start screen. */
export type ItemKind = TabKind | 'chat'

const ICONS: Record<ItemKind, IconComponent> = {
  project: Folder,
  chat: MessageSquare,
  canvas: Shapes,
  remote: Globe,
  new: Plus,
}

/**
 * A square framed icon telling projects, chats, canvases, remote previews and new tabs apart.
 * Default (`md`) is a 28px rounded square for start-screen rows, matching `AgentIcon`; `sm`
 * is a 20px square for tabs in the tab strip.
 */
export function KindIcon({
  kind,
  size = 'md',
  className,
}: {
  kind: ItemKind
  size?: 'sm' | 'md'
  className?: string
}) {
  const Icon = ICONS[kind]
  return (
    <span
      aria-hidden="true"
      data-kind={kind}
      className={cn(
        'flex shrink-0 items-center justify-center bg-fill text-muted ring-1 ring-line ring-inset',
        size === 'sm' ? 'size-5 rounded-sm' : 'size-7 rounded-md',
        className,
      )}
    >
      <Icon className={size === 'sm' ? 'size-3' : 'size-3.5'} />
    </span>
  )
}
