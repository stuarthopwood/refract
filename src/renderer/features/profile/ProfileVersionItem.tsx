// The profile menu's version entry (#1994): selecting it copies the version. Radix swallows Tab inside a menu, so a copy button nested in a label would be mouse-only; the whole row is the menu item instead.
import { DropdownMenuItem, DropdownMenuPortal } from '@/components/ui/dropdown-menu'
import { useCopyToClipboard } from '@/lib/use-copy-to-clipboard'
import { useAppVersion } from './appVersion'
import { ProfileVersionRow } from './ProfileVersionRow'

export function ProfileVersionItem() {
  const version = useAppVersion()
  const { copied, polite, assertive, copy } = useCopyToClipboard('Version copied')
  if (version === undefined) return null
  return (
    <>
      <DropdownMenuItem
        onSelect={(event) => {
          // Stay open so the check icon and the announcement land before the menu goes.
          event.preventDefault()
          void copy({ getText: () => version })
        }}
      >
        <ProfileVersionRow version={version} copied={copied} />
      </DropdownMenuItem>
      {/* Portalled out of the menu: a live region among role=menu's direct children breaks aria-required-children. */}
      <DropdownMenuPortal>
        <div className="sr-only">
          <span aria-live="polite" aria-atomic="true">
            {polite}
          </span>
          <span aria-live="assertive" aria-atomic="true">
            {assertive}
          </span>
        </div>
      </DropdownMenuPortal>
    </>
  )
}
