import { MermaidBlock } from '@/features/chat/MermaidBlock'
import { Button } from '@/components/ui/button'
import { LOCKED_TITLES, lockedName, type LockedKind } from './lockedKinds'

interface LockedBlockCardProps {
  kind: LockedKind
  text: string
  onEdit: () => void
}

/** A locked block in the Rendered view: focusable, names its kind, and offers the one way to change it. */
export function LockedBlockCard({ kind, text, onEdit }: LockedBlockCardProps) {
  return (
    <div role="group" aria-label={lockedName(kind)} tabIndex={0} className="my-1 rounded-md border border-border bg-locked-block-bg p-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-muted-foreground">{LOCKED_TITLES[kind]}</span>
        <Button type="button" variant="outline" size="sm" onClick={onEdit}>
          Edit in Source
        </Button>
      </div>
      {kind === 'mermaid' && <MermaidBlock code={text} streaming={false} embedded />}
      {kind === 'footnote' && <p className="mt-1 break-words font-code text-muted-foreground">{text}</p>}
    </div>
  )
}
