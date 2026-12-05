import { UserIcon } from 'lucide-react'
import { SourceTag } from '@/components/SourceTag'
import type { MessageSource } from '../../../shared/model'

/** "From <developer>, via Manager <name>" above a note a Manager's composer passed up to its Director (#2673, FR-716). */
export function DeveloperSourceLine({ source, id }: { source: Extract<MessageSource, { kind: 'developer' }>; id: string }) {
  return (
    <div id={id} className="mb-1 flex justify-end text-xs">
      <SourceTag icon={UserIcon} label={`From ${source.developer}, via Manager ${source.managerName}`} />
    </div>
  )
}
