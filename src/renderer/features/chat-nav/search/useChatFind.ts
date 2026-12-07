import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EMPTY_READOUT_ENTRY, EMPTY_TRANSCRIPT, useReadoutStore, useSettingsStore, useTranscriptStore } from '@/state'
import { EMPTY_CHAT_NAV, useChatNavStore } from '@/state/chat-nav-store'
import { NAV_HIGHLIGHT_ATTRIBUTE } from '../highlightRow'
import { jumpToMessage } from '../jumpToMessage'
import { collectRowText, getPane, mountedRows, renderedRanges } from './findDom'
import {
  LowerCaseCache,
  MATCH_CAP,
  searchMessages,
  type MatchSnippet,
  type MessageMatchGroup,
  type SearchMessage,
  type SearchOutcome
} from './findMatcher'
import { clearPane, paintPane } from './findPainter'
import { flattenMatches } from './flattenMatches'
import { revealMatchWhenLanded } from './revealMatch'
import { buildFindIndex, type FindRow } from './findIndex'
import type { FindKind } from './findKind'
import { useSessionStageNumbers } from '../../chat/useSessionStageNumbers'

const DEBOUNCE_MS = 150
const PAINT_THROTTLE_MS = 250

export interface FlatMatch {
  id: string
  ordinal: number
  kind: FindKind
  /** Disclosures to open before the match text is on screen. */
  revealToggleId?: string
  revealNestedToggleIds?: readonly string[]
  /** The message row to scroll to when `id` is a card that is not a message row itself. */
  jumpId?: string
  turnIndex: number
  snippet: MatchSnippet
}

interface Settled extends SearchOutcome {
  query: string
  matchCase: boolean
  flat: FlatMatch[]
}

const NO_MATCHES: readonly FlatMatch[] = []

export interface ChatFind {
  matches: readonly FlatMatch[]
  cursor: number
  capped: boolean
  /** Polite live-region text; empty until a search for the current query has settled. */
  status: string
  next(): void
  previous(): void
  select(index: number): void
  /** Enter: waits for any pending or running search to settle, then steps (or, when that search
   * just jumped to its first match, stays there). */
  submit(backward: boolean): Promise<void>
}

type RunResult = 'jumped' | 'settled' | 'aborted'

const searchKeyOf = (query: string, matchCase: boolean) => `${query}\u0000${matchCase}`

/** The index of the first match at or after the topmost visible message, else the nearest before it. */
function startIndex(list: readonly FlatMatch[], sessionId: string, rows: readonly FindRow[]): number {
  const entry = useChatNavStore.getState().bySession[sessionId] ?? EMPTY_CHAT_NAV
  const order = new Map(rows.map((row, position) => [row.rowId, position]))
  const anchor = (entry.view.currentMessageId !== null ? order.get(entry.view.currentMessageId) : undefined) ?? 0
  const at = list.findIndex((match) => (order.get(match.id) ?? 0) >= anchor)
  return at >= 0 ? at : list.length - 1
}

/** A mounted user or agent row contributes its DOM text; every other row contributes the text it shows once opened,
 * because a collapsed row's DOM does not hold the words hidden inside it. */
function messageReader(sessionId: string, rows: readonly FindRow[]) {
  const pane = getPane(sessionId)
  const mounted = pane ? mountedRows(pane) : new Map<string, HTMLElement>()
  return (i: number): SearchMessage | null => {
    const row = rows[i]
    if (!row) return null
    if (row.kind === 'user' || row.kind === 'agent') {
      const element = mounted.get(row.rowId)
      const text = element ? collectRowText(element).text : ''
      if (text !== '') return { id: row.rowId, text, origin: 'rendered' }
    }
    return row.text ? { id: row.rowId, text: row.text, origin: 'source' } : null
  }
}

/** True when a mounted user or agent row's rendered match count disagrees with a group counted from source text. */
function needsRecount(
  sessionId: string,
  groups: readonly MessageMatchGroup[],
  byId: ReadonlyMap<string, FindRow>,
  query: string,
  matchCase: boolean,
  capped: boolean
): boolean {
  const pane = getPane(sessionId)
  if (!pane) return false
  const rows = mountedRows(pane)
  return groups.some((group, position) => {
    const kind = byId.get(group.id)?.kind
    const row = rows.get(group.id)
    if (group.origin !== 'source' || row === undefined || (kind !== 'user' && kind !== 'agent')) return false
    // The last group of a capped search was truncated, so it may legitimately render more.
    const truncated = capped && position === groups.length - 1
    const rendered = renderedRanges(row, query, matchCase, group.spans.length + 1).length
    return truncated ? rendered < group.spans.length : rendered !== group.spans.length
  })
}

export function useChatFind(sessionId: string, query: string, matchCase: boolean): ChatFind {
  const [settled, setSettled] = useState<Settled | null>(null)
  const [cursor, setCursor] = useState(-1)
  const [recountTick, setRecountTick] = useState(0)
  const cache = useRef(new LowerCaseCache())
  const abort = useRef<AbortController | null>(null)
  const cancelReveal = useRef<(() => void) | null>(null)
  // Opening the bar with a remembered query must not move the chat, so the opening key counts as handled.
  const lastSearchKey = useRef<string | null>(query === '' ? null : searchKeyOf(query, matchCase))
  const activated = useRef(false)
  const matchesRef = useRef<readonly FlatMatch[]>([])
  const recounting = useRef(false)
  const inflight = useRef<Promise<RunResult> | null>(null)
  const pendingRun = useRef<{ timer: number; run(): Promise<RunResult> } | null>(null)
  const latest = useRef({ query, matchCase })
  latest.current = { query, matchCase }

  const items = useTranscriptStore((state) => (state.bySession[sessionId] ?? EMPTY_TRANSCRIPT).items)
  const display = useSettingsStore((state) => state.settings.transcriptDisplay)
  const summaries = useReadoutStore((state) => (state.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).subagents)
  const numbers = useSessionStageNumbers(items, summaries)
  const rows = useMemo(() => buildFindIndex(items, display, summaries, numbers), [items, display, summaries, numbers])
  const rowCount = rows.length
  const byId = useMemo(() => new Map(rows.map((row) => [row.rowId, row])), [rows])
  const indexRef = useRef({ rows, byId })
  indexRef.current = { rows, byId }

  const matches = settled?.flat ?? NO_MATCHES
  const current = matches[cursor]

  const goTo = useCallback(
    (list: readonly FlatMatch[], index: number, force = false) => {
      const match = list[index]
      if (!match) return
      const previousId = list[cursorRef.current]?.id
      activated.current = true
      setCursor(index)
      cursorRef.current = index
      cancelReveal.current?.()
      const pane = getPane(sessionId)
      const jumpId = match.jumpId ?? match.id
      const row = pane ? mountedRows(pane).get(jumpId) : undefined
      const sameMessage = !force && previousId === match.id && row !== undefined
      if (!sameMessage) {
        row?.removeAttribute(NAV_HIGHLIGHT_ATTRIBUTE)
        jumpToMessage(sessionId, jumpId, { announce: false, turnIndex: match.turnIndex })
      }
      cancelReveal.current = revealMatchWhenLanded({
        sessionId,
        messageId: match.id,
        ordinal: match.ordinal,
        query: latest.current.query,
        matchCase: latest.current.matchCase,
        // A card that is not a message row never carries the landing flash, so it is read as soon as it mounts.
        immediate: sameMessage || match.jumpId !== undefined,
        ...(match.revealToggleId !== undefined ? { revealToggleId: match.revealToggleId } : {}),
        ...(match.revealNestedToggleIds !== undefined ? { revealNestedToggleIds: match.revealNestedToggleIds } : {})
      })
    },
    [sessionId]
  )
  const cursorRef = useRef(cursor)
  cursorRef.current = cursor

  useEffect(() => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const searchKey = searchKeyOf(query, matchCase)
    const keyChanged = lastSearchKey.current !== searchKey
    async function search(): Promise<RunResult> {
      pendingRun.current = null
      const { rows: searched, byId } = indexRef.current
      const entry = useChatNavStore.getState().bySession[sessionId] ?? EMPTY_CHAT_NAV
      const anchorId = entry.view.currentMessageId
      const anchor = anchorId === null ? 0 : Math.max(0, searched.findIndex((row) => row.rowId === anchorId))
      const outcome = await searchMessages({
        count: searched.length,
        getMessage: messageReader(sessionId, searched),
        query,
        matchCase,
        cache: cache.current,
        anchor,
        signal: controller.signal
      })
      if (!outcome) return 'aborted'
      const flat = flattenMatches(outcome.groups, byId)
      matchesRef.current = flat
      recounting.current = false
      setSettled({ ...outcome, query, matchCase, flat })
      lastSearchKey.current = searchKey
      if (!keyChanged) {
        if (cursorRef.current >= flat.length) {
          cursorRef.current = flat.length - 1
          setCursor(flat.length - 1)
        }
        return 'settled'
      }
      activated.current = false
      cursorRef.current = -1
      setCursor(-1)
      if (flat.length === 0) return 'settled'
      goTo(flat, startIndex(flat, sessionId, searched), true)
      return 'jumped'
    }
    function run(): Promise<RunResult> {
      const promise = search().finally(() => {
        if (inflight.current === promise) inflight.current = null
      })
      inflight.current = promise
      return promise
    }
    if (query === '') {
      lastSearchKey.current = null
      activated.current = false
      matchesRef.current = []
      recounting.current = false
      setSettled(null)
      setCursor(-1)
      cursorRef.current = -1
      return
    }
    const timer = window.setTimeout(() => void run(), keyChanged ? DEBOUNCE_MS : 0)
    pendingRun.current = { timer, run }
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, matchCase, rowCount, recountTick, sessionId, goTo])

  // Painting: reads rendered text, so it follows rows mounting and unmounting as the user scrolls.
  useEffect(() => {
    if (!settled || settled.query !== query || settled.matchCase !== matchCase) {
      clearPane(sessionId)
      return
    }
    let throttle: number | undefined
    function paint() {
      throttle = undefined
      const pane = getPane(sessionId)
      if (!pane || !settled) return
      if (needsRecount(sessionId, settled.groups, indexRef.current.byId, query, matchCase, settled.capped)) {
        // Keep the settled matches (and so the enabled step buttons and their focus) until the recount lands.
        if (recounting.current) return
        recounting.current = true
        setRecountTick((value) => value + 1)
        return
      }
      const rows = mountedRows(pane)
      const others: Range[] = []
      let currentRange: Range | null = null
      let budget = MATCH_CAP
      for (const group of settled.groups) {
        const row = rows.get(group.id)
        if (!row || budget <= 0) continue
        const ranges = renderedRanges(row, query, matchCase, budget)
        budget -= ranges.length
        ranges.forEach((range, ordinal) => {
          if (group.id === current?.id && ordinal === current.ordinal) currentRange = range
          else others.push(range)
        })
      }
      paintPane(sessionId, others, currentRange)
    }
    paint()
    const viewport = getPane(sessionId)?.querySelector('[data-slot="message-scroller-viewport"]')
    if (!viewport) return
    const observer = new MutationObserver(() => {
      if (throttle === undefined) throttle = window.setTimeout(paint, PAINT_THROTTLE_MS)
    })
    observer.observe(viewport, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(throttle)
    }
  }, [settled, current, query, matchCase, sessionId])

  useEffect(
    () => () => {
      abort.current?.abort()
      cancelReveal.current?.()
      clearPane(sessionId)
    },
    [sessionId]
  )

  const step = useCallback(
    (delta: number) => {
      const list = matchesRef.current
      if (list.length === 0) return
      if (!activated.current) {
        // First step after opening or after typing: begin at the visible message, not at the oldest match.
        const start = startIndex(list, sessionId, indexRef.current.rows)
        goTo(list, delta > 0 ? start : (start - 1 + list.length) % list.length, true)
        return
      }
      goTo(list, (cursorRef.current + delta + list.length) % list.length)
    },
    [goTo, sessionId]
  )

  const submit = useCallback(
    async (backward: boolean) => {
      const pending = pendingRun.current
      let result: RunResult = 'settled'
      if (pending) {
        window.clearTimeout(pending.timer)
        result = await pending.run()
      } else if (inflight.current) {
        result = await inflight.current
      }
      if (result !== 'settled') return
      step(backward ? -1 : 1)
    },
    [step]
  )

  let status = ''
  if (settled && settled.query === query && settled.matchCase === matchCase) {
    const more = settled.capped ? '+' : ''
    if (matches.length === 0) status = 'No matches'
    else if (cursor < 0) status = `${matches.length}${more} ${matches.length === 1 && !settled.capped ? 'match' : 'matches'}`
    else status = `${Math.min(cursor, matches.length - 1) + 1} of ${matches.length}${more}`
  }

  return {
    matches,
    cursor,
    capped: settled?.capped ?? false,
    status,
    next: () => void submit(false),
    previous: () => void submit(true),
    select: (index) => goTo(matches, index),
    submit
  }
}
