import { isAskTool, type TranscriptItem } from '../../../../shared/model'
import { agentDisplayName } from '../../chat/agentMessageDirection'
import { ASKED_USER_TITLE } from '../../chat/askedUserLine'
import { askedUserModel } from '../../chat/askedUserLineAdapters'
import { commandRowText, sanitizeLines } from '../../chat/formatToolCommand'
import { toolRowLabel } from '../../chat/toolDisplay'
import { userTurnText } from '../../chat/userTurnText'
import type { FindKind } from './findKind'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

export interface ItemSearchText {
  kind: FindKind
  text: string
}

// The output a row shows inline is one short line; longer output lives behind the full-call dialog.
const INLINE_OUTPUT_MAX_CHARS = 200

function join(parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((part): part is string => !!part).join('\n')
}

function askText(item: ToolItem): string {
  const model = askedUserModel(item)
  const lines = [ASKED_USER_TITLE]
  for (const question of model.questions) {
    lines.push(question.prompt)
    for (const answer of question.answers) lines.push(answer.note ? `${answer.label} ${answer.note}` : answer.label)
  }
  return join(lines)
}

function toolOutputLine(item: ToolItem): string | undefined {
  if (!item.output) return undefined
  if (item.status === 'error') {
    const lines = sanitizeLines(item.output)
    return item.tool === 'bash' ? lines[lines.length - 1] : lines[0]
  }
  if (item.status !== 'done' || item.tool === 'bash') return undefined
  return item.output.includes('\n') || item.output.length > INLINE_OUTPUT_MAX_CHARS ? undefined : item.output
}

function toolText(item: ToolItem): string {
  const label = toolRowLabel(item.tool, item.target, item.intent, item.status)
  const wrote = item.status === 'done' && item.write ? `Wrote ${item.write.path}` : undefined
  const intent = item.intent?.trim()
  return join([label, commandRowText(item), intent !== label ? intent : undefined, item.skill?.name, wrote, toolOutputLine(item)])
}

/** What the row for one item visibly says, with the Find kind it belongs to; null when it shows nothing searchable. */
export function itemSearchText(item: TranscriptItem, opts: { showThinking: boolean }): ItemSearchText | null {
  const found = rowText(item, opts)
  return found && found.text.trim() !== '' ? found : null
}

function rowText(item: TranscriptItem, opts: { showThinking: boolean }): ItemSearchText | null {
  switch (item.kind) {
    case 'user':
      return { kind: 'user', text: userTurnText(item) }
    case 'assistant-text':
      return { kind: 'agent', text: item.text }
    case 'thinking':
      return opts.showThinking ? { kind: 'agent', text: item.text } : null
    case 'agent-message':
      return { kind: 'agent', text: join([`${agentDisplayName(item.from)} to ${agentDisplayName(item.to)}`, item.text]) }
    case 'tool':
      return isAskTool(item.tool) ? { kind: 'ask', text: askText(item) } : { kind: 'tool', text: toolText(item) }
    case 'notice':
    case 'turn-error':
    case 'request':
      return { kind: 'notice', text: item.text }
    case 'advisory':
      return { kind: 'notice', text: join([item.text, item.guidance]) }
    case 'skill-prompt':
      return { kind: 'tool', text: join(['Skill invoked', item.name, item.args, item.text]) }
    default:
      return null
  }
}

/** What each searchable message says when its row is not mounted: the words the row would render. */
export function sourceTextById(items: readonly TranscriptItem[]): Map<string, string> {
  const text = new Map<string, string>()
  for (const item of items) {
    if (item.kind !== 'user' && item.kind !== 'assistant-text') continue
    const found = itemSearchText(item, { showThinking: false })
    if (found) text.set(item.id, found.text)
  }
  return text
}
