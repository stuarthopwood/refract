// A Side chat answer body: Markdown around the `<inject>` block, which renders as its own highlighted block.
import { Markdown } from '@/features/chat/Markdown'
import { splitInject } from '../../../../shared/side-chat-inject'
import { InjectBlock } from './InjectBlock'

interface SideChatAnswerProps {
  recordId: string
  text: string
  streaming?: boolean
  sent: boolean
  blockedReason: string | undefined
  onInject: (() => void) | undefined
}

export function SideChatAnswer({ recordId, text, streaming = false, sent, blockedReason, onInject }: SideChatAnswerProps) {
  const split = splitInject(text)
  if (!split) return <Markdown id={recordId} text={text} streaming={streaming} chat />
  return (
    <div className="flex flex-col gap-2">
      {split.before.trim() && <Markdown id={`${recordId}:before`} text={split.before} chat />}
      <InjectBlock text={split.block} complete={split.closed && !streaming} sent={sent} blockedReason={blockedReason} onInject={onInject} />
      {split.after.trim() && <Markdown id={`${recordId}:after`} text={split.after} streaming={streaming} chat />}
    </div>
  )
}
