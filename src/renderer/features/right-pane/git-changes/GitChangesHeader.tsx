// Spec 018 slice 1 (issue #464), User Story 3: the panel's own branch-line row (FR-014), reusing
// `SessionDetailsCard.tsx`'s branch-line shape (`GitBranchIcon` + branch + muted "from {base}")
// verbatim, plus a net-new muted ahead/behind figure appended to the same row -- entirely
// omitted when `aheadBehind` is `null` (no upstream), never shown as a misleading "0 ahead, 0
// behind" (FR-014, User Story 3 acceptance scenario 2).
import { ArrowDownIcon, ArrowUpIcon, GitBranchIcon } from 'lucide-react'
import { RefText } from '@/components/RefText'
import type { GitChangesHeader as GitChangesHeaderData, Repository } from '../../../../shared/model'
import { PullButton } from './PullButton'
import { PushButton } from './PushButton'

interface GitChangesHeaderProps {
  header: GitChangesHeaderData
  /** The Session's Project, so `#123` in a branch name resolves against it (FR-256); undefined links only `owner/repo#123`. */
  repository: Repository | undefined
  sessionId: string
}

export function GitChangesHeader({ header, repository, sessionId }: GitChangesHeaderProps) {
  return (
    <div className="no-drag-region flex shrink-0 items-center gap-2 border-b border-divider px-2 py-1 text-xs">
      <GitBranchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate" title={header.branch}>
        <RefText text={header.branch} repository={repository} sessionId={sessionId} />
      </span>
      <span className="min-w-0 truncate text-muted-foreground">from {header.baseBranch}</span>
      {header.aheadBehind && (
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <span aria-hidden className="flex items-center gap-1">
            <ArrowUpIcon className="size-4" />
            <span className="tabular-nums">{header.aheadBehind.ahead}</span>
            <ArrowDownIcon className="size-4" />
            <span className="tabular-nums">{header.aheadBehind.behind}</span>
          </span>
          <span className="sr-only">
            {header.aheadBehind.ahead} ahead, {header.aheadBehind.behind} behind
          </span>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <PushButton sessionId={sessionId} header={header} />
        <PullButton sessionId={sessionId} branch={header.branch} />
      </span>
    </div>
  )
}
