// The one source for "which token guard values differ from their defaults": the Optimise token
// usage button's enabled state and its confirm dialog list both read it (#1581).
import { COMPACTION_METHODS, PREWALK_AUTO_KEY, TOKEN_GUARD_KEYS, describePrewalkAuto, formatUsd, toPrewalkAuto } from '../../../../shared/tokenGuard'
import type { TokenGuardKeyInfo, TokenGuardValue, TokenGuardValues } from '../../../../shared/tokenGuard'
import { tokensToPercent } from './contextWindow'
import { formatCount } from './NumberUnitField'

/** Not an Advanced row (it is edited under Models > Advisor) but the reset covers it. */
const ADVISOR_MODEL_KEY = 'modelRoles.advisor'

export interface ChangedRow {
  key: string
  label: string
  from: string
  to: string
}

/** Order-insensitive deep compare, so a record equals itself however its keys were stored. */
export const sameValue = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown): string =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(Object.entries(v).sort()) : JSON.stringify(v)
  return norm(a) === norm(b)
}

/** Plain-language text for one value of a row. */
export function describeValue(info: Pick<TokenGuardKeyInfo, 'unit' | 'percentOfWindow' | 'options'>, value: TokenGuardValue | undefined, window: number | null): string {
  if (typeof value === 'number') {
    if (info.unit === 'USD') return formatUsd(value)
    if (info.unit === '%') return `${value}%`
    if (info.percentOfWindow && window !== null) return `${tokensToPercent(value, window)}%`
    return `${formatCount(value)} ${info.unit ?? ''}`.trim()
  }
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'string') return info.options?.find((o) => o.value === value)?.label ?? value
  if (Array.isArray(value)) return value.map((m) => COMPACTION_METHODS.find((c) => c.value === m)?.label ?? m).join(', ')
  if (value && Object.keys(value).length > 0) {
    const count = Object.keys(value).length
    return count === 1 ? '1 model' : `${count} models`
  }
  return 'none'
}

/** Every row whose value differs from its default; the advisor model row is appended last. */
export function changedRows(values: TokenGuardValues, defaults: TokenGuardValues, window: number | null): ChangedRow[] {
  const rows: ChangedRow[] = []
  for (const info of TOKEN_GUARD_KEYS) {
    // A spend limit has no default value and Optimise token usage leaves it alone, so it is never a change to undo.
    if (info.kind === 'usd') continue
    if (sameValue(values[info.key], defaults[info.key])) continue
    rows.push({ key: info.key, label: info.label, from: describeValue(info, values[info.key], window), to: describeValue(info, defaults[info.key], window) })
  }
  if (!sameValue(values[ADVISOR_MODEL_KEY], defaults[ADVISOR_MODEL_KEY])) {
    rows.push({ key: ADVISOR_MODEL_KEY, label: 'Advisor model', from: describeValue({}, values[ADVISOR_MODEL_KEY], window), to: describeValue({}, defaults[ADVISOR_MODEL_KEY], window) })
  }
  // An unset value reads as the default, so only a stored choice that differs is a change to undo.
  const prewalkNow = toPrewalkAuto(values[PREWALK_AUTO_KEY])
  const prewalkDefault = toPrewalkAuto(defaults[PREWALK_AUTO_KEY])
  if (prewalkNow !== prewalkDefault) {
    rows.push({ key: PREWALK_AUTO_KEY, label: 'Auto-prewalk', from: describePrewalkAuto(prewalkNow), to: describePrewalkAuto(prewalkDefault) })
  }
  return rows
}
