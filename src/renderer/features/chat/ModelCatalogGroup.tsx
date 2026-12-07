import { Spinner } from '@/components/ui/spinner'
import { SkeletonLines } from '@/components/LoadingSkeletons'
import { ListboxOption } from '@/components/ui/listbox-option'
import type { ModelCatalogEntry } from '../../../shared/model'

// A placeholder is only an `option` for the listbox's child rules, so it keeps full contrast and a plain cursor.
const PLACEHOLDER_CLASS = 'block text-muted-foreground aria-disabled:cursor-default aria-disabled:opacity-100'

export function ModelCatalogGroup({
  modelsHeadingId,
  indexOffset,
  catalogError,
  catalog,
  filteredCatalog,
  clampedActiveIndex,
  optionId,
  retryOptionId,
  retrying,
  currentModel,
  nextModel,
  onHoverIndex,
  onRetry,
  onSelectModel
}: {
  modelsHeadingId: string
  indexOffset: number
  catalogError: string | undefined
  catalog: ModelCatalogEntry[] | undefined
  filteredCatalog: ModelCatalogEntry[]
  clampedActiveIndex: number | null
  optionId: (index: number) => string
  retryOptionId: string
  retrying: boolean
  currentModel: { provider: string; id: string } | null
  nextModel: { provider: string; modelId: string } | null
  onHoverIndex: (index: number) => void
  onRetry: () => void
  onSelectModel: (entry: ModelCatalogEntry) => void
}) {
  return (
    <div role="group" aria-labelledby={modelsHeadingId}>
      <div id={modelsHeadingId} role="presentation" className="px-2 py-1 text-xs text-muted-foreground">
        Models
      </div>
      {catalogError && (
        <ListboxOption
          id={retryOptionId}
          active={indexOffset === clampedActiveIndex}
          disabled={retrying}
          onActivate={() => onHoverIndex(indexOffset)}
          onSelect={onRetry}
          className="items-start justify-between"
        >
          <span className="min-w-0 flex-1 whitespace-normal break-words text-muted-foreground">{catalogError}</span>
          <span className="flex shrink-0 items-center gap-1 text-xs">
            {retrying && <Spinner className="size-4" />}
            {retrying ? 'Retrying…' : 'Retry'}
          </span>
        </ListboxOption>
      )}
      {!catalogError && catalog === undefined && (
        <ListboxOption active={false} disabled className={PLACEHOLDER_CLASS}>
          <SkeletonLines label="Loading models…" widths={['w-3/4', 'w-1/2', 'w-2/3']} />
        </ListboxOption>
      )}
      {!catalogError && catalog !== undefined && catalog.length === 0 && (
        <ListboxOption active={false} disabled className={PLACEHOLDER_CLASS}>
          No models available. Check the agent's own model configuration.
        </ListboxOption>
      )}
      {!catalogError && catalog !== undefined && catalog.length > 0 && filteredCatalog.length === 0 && (
        <ListboxOption active={false} disabled className={PLACEHOLDER_CLASS}>
          No models match.
        </ListboxOption>
      )}
      {!catalogError &&
        filteredCatalog.map((entry, modelIndex) => {
          const flatIndex = indexOffset + modelIndex
          const checked = Boolean(currentModel && entry.provider === currentModel.provider && entry.id === currentModel.id)
          return (
            <ListboxOption
              key={entry.selector}
              id={optionId(flatIndex)}
              active={flatIndex === clampedActiveIndex}
              selected={checked}
              selectedMark="radio"
              onActivate={() => onHoverIndex(flatIndex)}
              onSelect={() => onSelectModel(entry)}
            >
              <span className="min-w-0 flex-1 truncate">
                {entry.name} <span className="text-xs text-muted-foreground">{entry.provider}</span>
                {checked && <span className="text-xs text-muted-foreground"> current</span>}
                {nextModel && entry.provider === nextModel.provider && entry.id === nextModel.modelId && <span className="text-xs text-muted-foreground"> next</span>}
              </span>
            </ListboxOption>
          )
        })}
    </div>
  )
}
