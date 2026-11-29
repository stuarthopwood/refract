import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface GraphItem {
  id: string
  status: string
  dependsOn?: readonly string[]
}

/** Item ids grouped by layer: a layer is the longest path from a root, so every edge points to a later layer. */
export function layoutLayers(items: readonly GraphItem[]): string[][] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const layerOf = new Map<string, number>()
  // A dependency loop is refused upstream; the guard only keeps a bad snapshot from recursing forever.
  const resolve = (id: string, trail: ReadonlySet<string>): number => {
    const known = layerOf.get(id)
    if (known !== undefined) return known
    const parents = (byId.get(id)?.dependsOn ?? []).filter((parent) => byId.has(parent) && !trail.has(parent))
    const layer = parents.length === 0 ? 0 : 1 + Math.max(...parents.map((parent) => resolve(parent, new Set(trail).add(id))))
    layerOf.set(id, layer)
    return layer
  }
  const layers: string[][] = []
  for (const item of items) (layers[resolve(item.id, new Set())] ??= []).push(item.id)
  return layers.map((layer) => layer ?? [])
}

/** One line per item that waits on others, for a reader who cannot use the drawing: "i3 waits on i1, i2". */
export function dependencyLines(items: readonly GraphItem[]): string[] {
  const known = new Set(items.map((item) => item.id))
  return items.flatMap((item) => {
    const parents = (item.dependsOn ?? []).filter((parent) => known.has(parent))
    return parents.length === 0 ? [] : [`${item.id} waits on ${parents.join(', ')}`]
  })
}

const NODE_W = 56
const NODE_H = 24
const GAP_X = 36
const GAP_Y = 12

interface GraphProps {
  items: readonly GraphItem[]
  onOpenItem: (itemId: string) => void
}

/** The checklist's dependencies as layers of nodes with arrows; the list underneath says the same in words. */
export function DependencyGraph({ items, onOpenItem }: GraphProps) {
  const lines = dependencyLines(items)
  if (lines.length === 0) return <p className="px-2 py-2 text-xs text-muted-foreground">No dependencies yet.</p>

  const layers = layoutLayers(items)
  const position = new Map<string, { x: number; y: number }>()
  layers.forEach((layer, column) => layer.forEach((id, row) => position.set(id, { x: column * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) })))
  const width = layers.length * (NODE_W + GAP_X) - GAP_X
  const height = Math.max(...layers.map((layer) => layer.length)) * (NODE_H + GAP_Y) - GAP_Y
  const edges = items.flatMap((item) =>
    (item.dependsOn ?? []).flatMap((parent) => {
      const from = position.get(parent)
      const to = position.get(item.id)
      return from === undefined || to === undefined ? [] : [{ key: `${parent}>${item.id}`, x1: from.x + NODE_W, y1: from.y + NODE_H / 2, x2: to.x, y2: to.y + NODE_H / 2 }]
    })
  )

  return (
    <div className="flex flex-col gap-2 px-2 py-2">
      <div className="overflow-x-auto pb-1">
        <div className="relative" style={{ width, height }}>
          <svg aria-hidden width={width} height={height} className="absolute inset-0 text-muted-foreground">
            <defs>
              <marker id="dependency-arrow" viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0 0L6 3L0 6z" fill="currentColor" />
              </marker>
            </defs>
            {edges.map((edge) => (
              <line key={edge.key} x1={edge.x1} y1={edge.y1} x2={edge.x2} y2={edge.y2} stroke="currentColor" strokeWidth={1} markerEnd="url(#dependency-arrow)" />
            ))}
          </svg>
          {items.map((item) => {
            const at = position.get(item.id)
            return (
              <Button
                key={item.id}
                type="button"
                variant="outline"
                size="xs"
                aria-label={`Open ${item.id}`}
                onClick={() => onOpenItem(item.id)}
                className={cn('absolute justify-center px-1', item.status === 'complete' && 'text-muted-foreground')}
                style={{ left: at?.x, top: at?.y, width: NODE_W, height: NODE_H }}
              >
                {item.id}
              </Button>
            )
          })}
        </div>
      </div>
      <ul className="text-xs text-muted-foreground">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  )
}
