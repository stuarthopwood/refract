// The Overview timeline's entries (spec 038 FR-001 to FR-003): commits are unboxed single rows on
// the history line; comments, reviews and threads are cards with a soft `border-divider` hung off
// it. Card headers carry the shared Avatar, login, a muted "Bot" badge, and -- for the signed-in
// viewer -- an viewer tint plus a "You" badge (text, never colour alone). All Markdown goes
// through `githubStyle` and the image proxy (ADR 0004).
import type { ReactNode } from 'react'
import { CircleAlertIcon, CircleHelpIcon, GitCommitHorizontalIcon, InfoIcon, OctagonAlertIcon, TriangleAlertIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { PanelSectionHeader } from '@/components/PanelSectionHeader'
import { RepositoryRefText } from '@/components/RepositoryRefText'
import { RelativeTime } from '@/components/relative-time'
import { Markdown } from '@/features/chat/Markdown'
import { cn } from '@/lib/utils'
import type { AutomatedFinding, PullRequestActor, Review, TimelineEntry } from '../../../shared/github'
import { PREVIEW_PROPS, useAvatarDataUrl } from './prImages'
import { ThreadActions } from './ThreadReply'

export function actorLabel(actor: PullRequestActor): string {
  return actor.name ?? actor.login
}

function initials(actor: PullRequestActor): string {
  return actor.login.slice(0, 2).toUpperCase()
}

// DISMISSED is a real timeline entry; it reads "{reviewer}'s review was dismissed" because the
// reviewer does not dismiss their own review. The pre-dismissal verdict is not in GitHub's data.
const VERDICT_LABEL: Record<Exclude<Review['verdict'], 'dismissed'>, string> = {
  comment: 'commented',
  approve: 'approved',
  'request-changes': 'requested changes'
}

function reviewSentence(review: Review): string {
  if (review.verdict === 'dismissed') return `\u2019s review was dismissed`
  return ` ${VERDICT_LABEL[review.verdict]}`
}

interface SeverityDisplay {
  label: string
  Icon: ComponentType<{ 'aria-hidden'?: boolean }>
  variant: 'outline' | 'destructive'
}

const SEVERITY_DISPLAY: Record<AutomatedFinding['severity'], SeverityDisplay> = {
  low: { label: 'Low', Icon: InfoIcon, variant: 'outline' },
  medium: { label: 'Medium', Icon: CircleAlertIcon, variant: 'outline' },
  high: { label: 'High', Icon: TriangleAlertIcon, variant: 'destructive' },
  critical: { label: 'Critical', Icon: OctagonAlertIcon, variant: 'destructive' },
  unknown: { label: 'Severity unknown', Icon: CircleHelpIcon, variant: 'outline' }
}

function ActorAvatar({ actor }: { actor: PullRequestActor }) {
  const dataUrl = useAvatarDataUrl(actor.avatarUrl)
  return (
    <Avatar size="sm" aria-hidden>
      {dataUrl && <AvatarImage src={dataUrl} alt="" />}
      <AvatarFallback>{initials(actor)}</AvatarFallback>
    </Avatar>
  )
}

/** A card's header row: avatar, login, badges, an action sentence, and the relative time. */
function CardHeader({
  actor,
  viewerLogin,
  suffix,
  time,
  edited,
  trailing,
  timeFocusable = true
}: {
  actor: PullRequestActor
  viewerLogin: string | null
  suffix?: string
  time: string
  edited: boolean
  trailing?: ReactNode
  /** Only one focusable time per card, so a thread's later comments pass false. */
  timeFocusable?: boolean
}) {
  const isViewer = viewerLogin !== null && actor.login === viewerLogin
  return (
    <PanelSectionHeader
      tone={isViewer ? 'viewer' : 'muted'}
      start={
        <div className="flex items-center gap-2">
          <ActorAvatar actor={actor} />
          <span className="min-w-0 truncate text-foreground">
            <span className="font-medium">{actorLabel(actor)}</span>
            {suffix}
          </span>
          {actor.kind === 'bot' && <Badge variant="outline">Bot</Badge>}
          {isViewer && <Badge variant="outline">You</Badge>}
        </div>
      }
      end={
        <>
          {edited && <span>edited</span>}
          <RelativeTime value={time} focusable={timeFocusable} />
          {trailing}
        </>
      }
    />
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-md border border-divider">{children}</div>
}

function PrMarkdown({ id, text, className, repositoryId }: { id: string; text: string; className?: string; repositoryId: string }) {
  return <Markdown id={id} text={text} {...PREVIEW_PROPS} repositoryId={repositoryId} className={className} />
}

function SeverityBadge({ severity }: { severity: AutomatedFinding['severity'] }) {
  const { label, Icon, variant } = SEVERITY_DISPLAY[severity]
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {label}
    </Badge>
  )
}

export function CommitRow({ repositoryId, entry }: { repositoryId: string; entry: Extract<TimelineEntry, { kind: 'commit' }> }) {
  const headline = entry.message.split('\n', 1)[0] ?? ''
  return (
    <div className="flex items-center gap-2 py-1 text-sm">
      <GitCommitHorizontalIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate"><RepositoryRefText text={headline} repositoryId={repositoryId} /></span>
      <span className="shrink-0 font-code text-xs text-muted-foreground">{entry.sha.slice(0, 7)}</span>
      <RelativeTime value={entry.committedAt} className="shrink-0 text-xs text-muted-foreground" />
    </div>
  )
}

export function CommentCard({
  repositoryId,
  entry,
  viewerLogin
}: {
  repositoryId: string
  entry: Extract<TimelineEntry, { kind: 'comment' }>
  viewerLogin: string | null
}) {
  return (
    <Card>
      <CardHeader actor={entry.author} viewerLogin={viewerLogin} time={entry.createdAt} edited={entry.edited} />
      <div className="px-4 py-2">
        <PrMarkdown id={entry.id} text={entry.body} repositoryId={repositoryId} />
      </div>
    </Card>
  )
}

export function ReviewCard({
  repositoryId,
  entry,
  viewerLogin
}: {
  repositoryId: string
  entry: Extract<TimelineEntry, { kind: 'review' }>
  viewerLogin: string | null
}) {
  const { review } = entry
  return (
    <Card>
      <CardHeader
        actor={review.author}
        viewerLogin={viewerLogin}
        suffix={reviewSentence(review)}
        time={review.submittedAt}
        edited={review.edited}
      />
      {(review.body || review.findings.length > 0) && (
              <div className="px-4 py-2">
          {review.body && <PrMarkdown id={review.id} text={review.body} repositoryId={repositoryId} />}
          {review.findings.length > 0 && (
            <ul className="mt-2 space-y-2">
              {review.findings.map((finding, i) => (
                <li key={i} className="flex items-start gap-2 text-xs">
                  <SeverityBadge severity={finding.severity} />
                  <PrMarkdown id={`${review.id}-finding-${i}`} text={finding.body} className="text-xs" repositoryId={repositoryId} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}

export function ThreadCard({
  repositoryId,
  number,
  entry,
  viewerLogin,
  draft,
  onDraftChange,
  onChanged
}: {
  repositoryId: string
  number: number
  entry: Extract<TimelineEntry, { kind: 'review-thread' }>
  viewerLogin: string | null
  draft: string
  onDraftChange(value: string): void
  onChanged(): void
}) {
  const { thread } = entry
  return (
    <Card>
      <PanelSectionHeader
        start={
          <span className="font-code">
            {thread.path}
            {thread.line !== null ? `:${thread.line}` : ''}
          </span>
        }
        end={
          <span className={cn(thread.resolved ? 'text-muted-foreground' : 'text-foreground')}>
            {thread.resolved ? 'Resolved' : 'Unresolved'}
          </span>
        }
      />
      <div className="divide-y divide-divider border-t border-divider">
        {thread.comments.map((comment, index) => (
          <div key={comment.id}>
            <CardHeader
              actor={comment.author}
              viewerLogin={viewerLogin}
              time={comment.createdAt}
              edited={comment.edited}
              timeFocusable={index === 0}
            />
            <div className="px-4 py-2">
              <PrMarkdown id={comment.id} text={comment.body} repositoryId={repositoryId} />
            </div>
          </div>
        ))}
      </div>
      <div className="px-4 pb-2">
        <ThreadActions repositoryId={repositoryId} number={number} thread={thread} draft={draft} onDraftChange={onDraftChange} onChanged={onChanged} />
      </div>
    </Card>
  )
}
