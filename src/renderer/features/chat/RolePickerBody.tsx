// The Role section of the merged Mode · Role · Reasoning menu (#2982, from #766 part B): a row of
// role chips (Left/Right) above a model filter and list (Up/Down). Tab moves between the two, Esc
// closes the menu. Picking a role un-pins, picking a model pins; changes are accepted at any time (a
// working or stopped Session queues them for its next turn, shown as "next" and a clock glyph).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { CpuIcon } from 'lucide-react'
import { SkeletonLines } from '@/components/LoadingSkeletons'
import { effectiveFilterQuery } from '@/components/filterQueryRule'
import { SearchField } from '@/components/SearchField'
import { notify, useModelRolesStore, useSessionsStore } from '@/state'
import { ROLE_ICON, ROLE_LABEL, roleTone, type RoleChipRoleId } from '@/lib/modelRoles'
import type { ModelCatalogEntry } from '../../../shared/model'
import { ModelCatalogGroup } from './ModelCatalogGroup'
import { RoleOption } from './RoleOption'
import { useRoleModelDisplay } from './useRoleModelDisplay'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'
import { cancelCycle, useCyclingRole, useRoleCycleStore, useSessionRoles } from './roleCycleStore'
import { friendlyRoleModel, resolveRoleModelName, shortModelName, shownText } from './roleModelText'
import { useRoleCycleShortcut } from './useRoleCycleShortcut'
import { ListboxOption } from '@/components/ui/listbox-option'

type ApplyResult = { ok: true; value: { queued?: boolean } } | { ok: false; error: Parameters<typeof notify>[0] }

const roleLabelOf = (role: string) => (ROLE_LABEL as Partial<Record<string, string>>)[role] ?? role

/** Keeps the role list and the model catalog loaded for the merged pill and wires Ctrl+R, whether or not its menu is open. */
export function useRoleModelSync(sessionId: string): void {
  const session = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId))
  const cycling = useCyclingRole(sessionId)
  const loadRoles = useRoleCycleStore((s) => s.loadRoles)
  const loadCatalog = useModelRolesStore((s) => s.loadCatalog)
  const pending = session?.pendingSelection
  const hasPendingChoice = Boolean(pending?.role || pending?.model)
  useRoleCycleShortcut(sessionId)

  useEffect(() => {
    void loadRoles(sessionId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, session?.currentRole, session?.pinned, pending?.role])

  useEffect(() => {
    if (hasPendingChoice || cycling) void loadCatalog('chat', false)
  }, [hasPendingChoice, cycling, loadCatalog])
}

interface RolePickerBodyProps {
  sessionId: string
  /** The focusable role row, so the owner can send focus here when the menu opens for the role switcher. */
  rowRef: RefObject<HTMLDivElement | null>
  /** Closes the menu and returns focus to its trigger. */
  onDone: () => void
}

export function RolePickerBody({ sessionId, rowRef: roleRowRef, onDone: closeAndReturnFocus }: RolePickerBodyProps) {
  const { session, current } = useRoleModelDisplay(sessionId)
  const cycling = useCyclingRole(sessionId)
  const roles = useSessionRoles(sessionId)
  const catalog = useModelRolesStore((s) => s.catalogs.chat)
  const catalogError = useModelRolesStore((s) => s.catalogErrors.chat)
  const loadCatalog = useModelRolesStore((s) => s.loadCatalog)
  const announce = useChatAreaAnnouncer((s) => s.announce)
  const [filter, setFilter] = useState('')
  const [roleActive, setRoleActive] = useState(0)
  const [modelActive, setModelActive] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const filterInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  const modelsHeadingId = useId()

  const pending = session?.pendingSelection
  const pendingRole = cycling ?? pending?.role ?? null
  const hasPendingChoice = Boolean(pending?.role || pending?.model)

  useEffect(() => {
    void loadCatalog('chat', Boolean(catalogError))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCatalog])

  const roleItems = useMemo(
    () =>
      roles.map((entry) => {
        const friendly = friendlyRoleModel(entry.role, entry.model, catalog)
        const resolved = resolveRoleModelName(entry.role, roles, catalog)
        return { role: entry.role, text: resolved ?? friendly.text, disabled: !friendly.hasFallback }
      }),
    [roles, catalog]
  )

  const filteredCatalog = useMemo(() => {
    const needle = effectiveFilterQuery(filter).toLowerCase()
    const entries = catalog ?? []
    return needle ? entries.filter((entry) => `${entry.provider} ${entry.name}`.toLowerCase().includes(needle)) : entries
  }, [catalog, filter])

  // Specials come first in the model list and hide while filtering.
  const keepAvailable = hasPendingChoice && Boolean(session?.lastModel || session?.currentRole)
  const followRole = session?.pinned ? (session.currentRole ?? 'default') : null
  const followModel = followRole ? resolveRoleModelName(followRole, roles, catalog) : null
  const specials: Array<'keep' | 'follow'> = effectiveFilterQuery(filter) ? [] : [...(keepAvailable ? (['keep'] as const) : []), ...(followRole ? (['follow'] as const) : [])]
  const specialCount = specials.length
  const totalModelRows = specialCount + (catalogError ? 1 : filteredCatalog.length)
  const activeModel = totalModelRows === 0 ? null : Math.min(modelActive, totalModelRows - 1)

  const optionId = (index: number) => `${listboxId}-option-${index}`
  const roleOptionId = (role: string) => `${listboxId}-role-${role}`
  const retryOptionId = `${listboxId}-option-retry`
  const activeModelDomId = activeModel === null ? undefined : catalogError && activeModel === specialCount ? retryOptionId : optionId(activeModel)
  const activeRoleItem = roleItems[roleActive]

  useEffect(() => {
    const index = roleItems.findIndex((item) => item.role === (pendingRole ?? (session?.pinned ? null : session?.currentRole)))
    setRoleActive(Math.max(index, 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleItems.length])

  useEffect(() => {
    setModelActive(0)
  }, [filter])

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
      roleRowRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [activeModel, roleActive, roleRowRef])

  async function apply(label: string, call: () => Promise<ApplyResult>) {
    cancelCycle(sessionId)
    closeAndReturnFocus()
    const result = await call()
    if (!result.ok) return notify(result.error, sessionId)
    announce(result.value.queued ? `${label} queued for next turn` : label)
  }

  const selectRole = (role: string) => apply(`${roleLabelOf(role)} role`, () => window.refract.model.applyRole(sessionId, role))
  const selectModel = (entry: Pick<ModelCatalogEntry, 'provider' | 'id' | 'name'>) =>
    apply(entry.name, () => window.refract.model.setModel(sessionId, entry.provider, entry.id))
  const keepCurrent = () => {
    const model = session?.lastModel
    if (session?.pinned || !session?.currentRole) return model ? selectModel({ provider: model.provider, id: model.id, name: model.name ?? model.id }) : undefined
    return selectRole(session.currentRole)
  }

  function selectModelRow() {
    if (activeModel === null) return
    if (activeModel < specialCount) {
      if (specials[activeModel] === 'keep') void keepCurrent()
      else if (followRole) void selectRole(followRole)
      return
    }
    if (catalogError) return void retryCatalog()
    const entry = filteredCatalog[activeModel - specialCount]
    if (entry) void selectModel(entry)
  }

  async function retryCatalog() {
    if (retrying) return
    setRetrying(true)
    try {
      await loadCatalog('chat', true)
    } finally {
      setRetrying(false)
    }
  }

  function moveRole(step: number, absolute?: 'first' | 'last') {
    const usable = roleItems.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0)
    if (usable.length === 0) return
    if (absolute) return setRoleActive(absolute === 'first' ? usable[0]! : usable[usable.length - 1]!)
    const position = usable.indexOf(roleActive)
    setRoleActive(usable[Math.min(Math.max(position + step, 0), usable.length - 1)]!)
  }

  function handleRoleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const key = event.key
    const handled = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'ArrowDown', 'Enter', ' ', 'Escape', 'Tab'].includes(key)
    if (handled) event.preventDefault()
    // Radix's focus trap loops Tab after our handler has already moved focus.
    if (key === 'Tab') event.stopPropagation()
    if (key === 'ArrowLeft') moveRole(-1)
    else if (key === 'ArrowRight') moveRole(1)
    else if (key === 'Home') moveRole(0, 'first')
    else if (key === 'End') moveRole(0, 'last')
    else if (key === 'ArrowDown' || key === 'Tab') filterInputRef.current?.focus()
    else if (key === 'Enter' || key === ' ') {
      if (activeRoleItem && !activeRoleItem.disabled) void selectRole(activeRoleItem.role)
    } else if (key === 'Escape') closeAndReturnFocus()
    else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      setFilter((value) => value + key)
      filterInputRef.current?.focus()
    }
  }

  function handleFilterKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setModelActive(Math.max(0, Math.min((activeModel ?? 0) + (event.key === 'ArrowDown' ? 1 : -1), totalModelRows - 1)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      selectModelRow()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeAndReturnFocus()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      roleRowRef.current?.focus()
    }
  }

  const nextModel = pending?.model ?? null
  return (
    <div className="flex w-80 max-w-full flex-col">
        <div
          ref={roleRowRef}
          role="listbox"
          tabIndex={0}
          aria-label="Roles"
          aria-orientation="horizontal"
          aria-activedescendant={activeRoleItem ? roleOptionId(activeRoleItem.role) : undefined}
          onKeyDown={handleRoleKeyDown}
          className="flex shrink-0 flex-wrap gap-1 p-1 focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-solid focus-visible:outline-offset-[-2px] focus-visible:outline-composer-focus"
        >
          {roleItems.length === 0 && <SkeletonLines announce label="Loading roles…" widths={['w-32']} className="px-2 py-1" />}
          {roleItems.map((item, index) => (
            <RoleOption
              key={item.role}
              id={roleOptionId(item.role)}
              label={roleLabelOf(item.role)}
              Icon={ROLE_ICON[item.role as RoleChipRoleId] ?? CpuIcon}
              modelText={shortModelName(item.text)}
              tone={roleTone(item.role)}
              current={!session?.pinned && item.role === session?.currentRole}
              next={item.role === pendingRole}
              active={index === roleActive}
              disabled={item.disabled}
              onHover={() => !item.disabled && setRoleActive(index)}
              onSelect={() => void selectRole(item.role)}
            />
          ))}
        </div>
        <div className="shrink-0 p-1">
          <SearchField
            inputRef={filterInputRef}
            combobox={{ listboxId, activeDescendantId: activeModelDomId }}
            value={filter}
            onValueChange={setFilter}
            onInputKeyDown={handleFilterKeyDown}
            placeholder="Filter models…"
            label="Filter models"
            resultCount={catalog && !catalogError ? filteredCatalog.length : undefined}
            escapeClears={false}
          />
        </div>
        <div ref={listRef} id={listboxId} role="listbox" aria-label="Models" className="max-h-48 overflow-y-auto" onMouseDown={(event) => event.preventDefault()}>
          {specialCount > 0 && (
            <div role="group" aria-label="Role options">
              {specials.map((kind, index) => (
                <ListboxOption
                  key={kind}
                  id={optionId(index)}
                  active={index === activeModel}
                  onActivate={() => setModelActive(index)}
                  onSelect={() => {
                    if (kind === 'keep') void keepCurrent()
                    else if (followRole) void selectRole(followRole)
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {kind === 'keep'
                      ? `Keep current (${shownText(current)})`
                      : `Follow role (${roleLabelOf(followRole!)}${followModel ? ` → ${shortModelName(followModel)}` : ''})`}
                  </span>
                </ListboxOption>
              ))}
            </div>
          )}
          <ModelCatalogGroup
            modelsHeadingId={modelsHeadingId}
            indexOffset={specialCount}
            catalogError={catalogError}
            catalog={catalog}
            filteredCatalog={filteredCatalog}
            clampedActiveIndex={activeModel}
            optionId={optionId}
            retryOptionId={retryOptionId}
            retrying={retrying}
            currentModel={session?.lastModel ?? null}
            nextModel={nextModel}
            onHoverIndex={setModelActive}
            onRetry={() => void retryCatalog()}
            onSelectModel={(entry) => void selectModel(entry)}
          />
        </div>
    </div>
  )
}
