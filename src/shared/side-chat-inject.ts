// Steer: a side question that asks the model to draft a steering prompt for the main session inside `<inject>` tags.

/** Appended to the question until OMP's RPC `btw` accepts an `inject` flag. */
export const STEER_INSTRUCTION =
  'Draft a steering prompt for the main agent from this discussion: one clear, self-contained instruction. Put it inside <inject></inject> tags and keep it free of any other tags.'

const OPEN_TAG = '<inject>'
const CLOSE_TAG = '</inject>'
const STEER_SUFFIX = `\n\n${STEER_INSTRUCTION}`

export function withSteerInstruction(question: string): string {
  return question.endsWith(STEER_SUFFIX) ? question : `${question}${STEER_SUFFIX}`
}

/** The record shows what the developer typed, not the instruction Refract added. */
export function stripSteerInstruction(question: string): string {
  return question.endsWith(STEER_SUFFIX) ? question.slice(0, -STEER_SUFFIX.length) : question
}

export interface InjectSplit {
  before: string
  /** The block's text as shown; a block still streaming has no closing tag yet. */
  block: string
  closed: boolean
  after: string
}

/** Splits an answer around its first `<inject>` block; `null` when it has none. */
export function splitInject(answer: string): InjectSplit | null {
  const open = answer.indexOf(OPEN_TAG)
  if (open === -1) return null
  const bodyStart = open + OPEN_TAG.length
  const close = answer.indexOf(CLOSE_TAG, bodyStart)
  const closed = close !== -1
  return {
    before: answer.slice(0, open),
    block: answer.slice(bodyStart, closed ? close : undefined).trim(),
    closed,
    after: closed ? answer.slice(close + CLOSE_TAG.length) : ''
  }
}

/** A block starting with `/` would run as a slash command in the main session, so it is never injected. */
export function startsAsSlashCommand(text: string): boolean {
  return text.trimStart().startsWith('/')
}
