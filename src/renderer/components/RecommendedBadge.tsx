import { StarIcon } from 'lucide-react'

/** The visible recommendation cue: an icon plus text, so it never relies on the row's tint; the screen-reader text is separate. The optional reason follows inline and wraps in full; it stays out of the row's name, so a row that wants it announced points `aria-describedby` at `reasonId`. */
export function RecommendedBadge({ reason, reasonId }: { reason?: string | undefined; reasonId?: string | undefined }) {
  return (
    <>
      <span className="sr-only">, Recommended</span>
      <span aria-hidden data-recommended-badge className="ml-2 inline-flex items-center gap-1 align-middle text-xs font-medium text-severity-success">
        <StarIcon className="size-3 fill-current" />
        Recommended
      </span>
      {reason && (
        <span id={reasonId} aria-hidden data-recommended-reason className="ml-1 align-middle text-xs text-muted-foreground">
          · {reason}
        </span>
      )}
    </>
  )
}
