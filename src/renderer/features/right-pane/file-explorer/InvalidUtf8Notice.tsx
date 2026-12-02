import { FileWarningIcon } from 'lucide-react'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { INVALID_UTF8_NOTICE } from './preview-notices'

// Never decoded (a lossy decode would replace bytes on save), so the file stays read-only (FR-035).
export function InvalidUtf8Notice() {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileWarningIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{INVALID_UTF8_NOTICE.title}</EmptyTitle>
        <EmptyDescription role="alert">{INVALID_UTF8_NOTICE.description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
