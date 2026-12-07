// What a press of the Push button does, apart from the component so the rule is testable without a render.
import { canPush } from '@/state/git-changes-store'
import type { GitChangesHeader } from '../../../../shared/model'

/** A running push or pull request, or nothing to send with no force on offer, leaves the button inert. */
export function pushIsInert({ busy, forceOffered, header }: { busy: boolean; forceOffered: boolean; header: GitChangesHeader }): boolean {
  return busy || (!forceOffered && !canPush(header))
}

/** A leased force push asks a second time before it overwrites the remote; a plain push runs straight away. */
export function pushPressAction(forceOffered: boolean): 'confirm-force' | 'push' {
  return forceOffered ? 'confirm-force' : 'push'
}
