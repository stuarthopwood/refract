// Who a Checklist step belongs to (#2642). The only place that maps an owner to its avatar and name: `UserAvatar` is
// aria-hidden, so the name sits on one `role="img"` wrapper that also carries the tooltip and takes no tab stop.
import { BotIcon } from 'lucide-react'
import { AvatarGroup } from '@/components/ui/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/UserAvatar'
import type { ItemOwner } from '../../../../shared/checklist'

export const OWNER_LABEL: Record<ItemOwner, string> = { human: 'Human', agent: 'Agent', either: 'Shared' }

export interface OwnerAvatarProps {
  owner: ItemOwner
  /** The developer's name and image, as on their chat messages. */
  userName?: string
  userAvatarUrl?: string
  /** The Session's agent name; until it has its own avatar the agent shows a bot icon, not a letter. */
  agentName: string
  /** The Manager the step is assigned to in a Director tree (#2674); shown after the owner as an avatar and its name. */
  assigneeName?: string
  /** Lets a row point `aria-describedby` at the name. */
  id?: string
}

export function OwnerAvatar({ owner, userName, userAvatarUrl, agentName, assigneeName, id }: OwnerAvatarProps) {
  const ownerLabel = OWNER_LABEL[owner]
  const label = assigneeName === undefined ? ownerLabel : `${ownerLabel}, assigned to ${assigneeName}`
  const you = <UserAvatar size="xs" name={userName ?? 'You'} src={userAvatarUrl} className="shrink-0" />
  const agent = <UserAvatar size="xs" name={agentName} fallback={<BotIcon aria-hidden className="size-3" />} className="shrink-0" />
  return (
    <Tooltip>
      <TooltipTrigger asChild tabIndex={-1} aria-describedby={undefined}>
        {/* flex-wrap: at narrow panes the assignee drops to a second line instead of overhanging the row. */}
        <div id={id} role="img" aria-label={label} data-slot="owner-avatar" data-owner={owner} className="inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5">
          {owner === 'human' && you}
          {owner === 'agent' && agent}
          {owner === 'either' && (
            <AvatarGroup className="shrink-0">
              {you}
              {agent}
            </AvatarGroup>
          )}
          <span data-slot="owner-word" className="shrink-0 text-xs text-muted-foreground">
            {ownerLabel}
          </span>
          {assigneeName !== undefined && (
            <span data-slot="owner-avatar-assignee" className="inline-flex min-w-0 items-center gap-1">
              <UserAvatar size="xs" name={assigneeName} className="shrink-0" />
              <span data-slot="assignee-name" className="min-w-[3ch] max-w-24 truncate text-xs text-muted-foreground">
                {assigneeName}
              </span>
            </span>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
