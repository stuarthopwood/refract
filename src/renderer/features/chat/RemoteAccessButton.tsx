import { RadioIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { showRemoteAccess } from './remoteAccess'

/** The gated slot only; the popover that starts and stops hosting is Part B (#1639). */
export function RemoteAccessSlot({ state }: { state: Parameters<typeof showRemoteAccess>[0] }) {
  if (!showRemoteAccess(state)) return null
  return (
    <IconButton label="Remote access">
      <RadioIcon aria-hidden className="size-4" />
    </IconButton>
  )
}
