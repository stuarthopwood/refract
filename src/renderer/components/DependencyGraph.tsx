import { CheckIcon } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { dependencyOrder, layoutLayers, parallelGroupName, parallelGroups } from '@/lib/dependency-order'
import { cn } from '@/lib/utils'
import { ParallelBracket } from './ParallelBracket'

export interface GraphItem {
  id: string
  text: string
  status: string
  dependsOn?: readonly string[]
}

/** The checklist's parallel groups, laid out as columns: every shown item is shown, so the graph's groups are the checklist's. */
const graphGroups = (items: readonly GraphItem[]) => parallelGroups(items, dependencyOrder(items))

/** "#i1 "Write tests" (complete)": the id, the words and, when it is done, the state a colour alone would carry. */
const describeItem = (item: GraphItem): string => `#${item.id} "${item.text}"${item.status === 'complete' ? ' (complete)' : ''}`

/**
 * One line per item that waits on others, for a reader who cannot use the drawing: `#i3 "Ship" waits on #i1 "Build" (complete), #i2 "Test"`,
 * then one line per group of steps that can run together.
 */
export function dependencyLines(items: readonly GraphItem[]): string[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const waits = items.flatMap((item) => {
    const parents = (item.dependsOn ?? []).flatMap((parent) => byId.get(parent) ?? [])
    return parents.length === 0 ? [] : [`${describeItem(item)} waits on ${parents.map(describeItem).join(', ')}`]
  })
  return [...waits, ...graphGroups(items).map((group) => parallelGroupName(group.ids))]
}

/** The text list's one line for the Next step, so a reader who cannot use the drawing finds the same step the node marks; none when `nextId` is absent from `items`. */
export function nextLine(items: readonly GraphItem[], nextId: string | null): string[] {
  const next = items.find((item) => item.id === nextId)
  return next === undefined ? [] : [`Next: ${describeItem(next)}`]
}

const NODE_W = 64
const NODE_H = 24
const GAP_X = 32
const GAP_Y = 16
/** Vertical room for each edge that skips a layer; such edges run above the nodes so none crosses a node in between. */
const TRACK_H = 8
/** Room between a group box and its nodes; under half the row gap so neighbouring boxes never touch. */
const GROUP_PAD = 4

interface GraphEdge {
  key: string
  path: string
  /** The y of the lane a layer-skipping edge runs in; absent for an edge between neighbouring layers. */
  trackY?: number
}

interface GraphGroupBox {
  ids: readonly string[]
  x: number
  y: number
  width: number
  height: number
}

interface GraphLayout {
  width: number
  height: number
  nodes: ReadonlyMap<string, { x: number; y: number }>
  edges: GraphEdge[]
  /** One box per parallel group, drawn behind the nodes that make it up. */
  groups: GraphGroupBox[]
}

/** Where each node sits and how each edge is drawn; a skip-layer edge curves up into a lane above the nodes and back down onto its target. */
export function layoutGraph(items: readonly GraphItem[]): GraphLayout {
  const layers = layoutLayers(items)
  const column = new Map<string, number>()
  layers.forEach((layer, index) => layer.forEach((id) => column.set(id, index)))
  const links = items.flatMap((item) => (item.dependsOn ?? []).filter((parent) => column.has(parent)).map((parent) => ({ parent, child: item.id })))
  const skips = (link: { parent: string; child: string }): boolean => (column.get(link.child) ?? 0) - (column.get(link.parent) ?? 0) > 1
  const skipCount = links.filter(skips).length
  const top = skipCount === 0 ? 0 : (skipCount + 1) * TRACK_H

  const nodes = new Map<string, { x: number; y: number }>()
  layers.forEach((layer, index) => layer.forEach((id, row) => nodes.set(id, { x: index * (NODE_W + GAP_X), y: top + row * (NODE_H + GAP_Y) })))
  const width = layers.length * (NODE_W + GAP_X) - GAP_X
  const height = top + Math.max(0, ...layers.map((layer) => layer.length)) * (NODE_H + GAP_Y) - GAP_Y

  let lane = 0
  const edges = links.flatMap((link): GraphEdge[] => {
    const from = nodes.get(link.parent)
    const to = nodes.get(link.child)
    if (from === undefined || to === undefined) return []
    const x1 = from.x + NODE_W
    const y1 = from.y + NODE_H / 2
    const key = `${link.parent}>${link.child}`
    if (!skips(link)) return [{ key, path: `M${x1} ${y1}L${to.x} ${to.y + NODE_H / 2}` }]
    const y2 = to.y + NODE_H / 2
    const trackY = TRACK_H / 2 + lane++ * TRACK_H
    const bend = GAP_X / 2
    const path = `M${x1} ${y1}C${x1 + bend} ${y1} ${x1 + bend} ${trackY} ${x1 + GAP_X} ${trackY}L${to.x - GAP_X} ${trackY}C${to.x - bend} ${trackY} ${to.x - bend} ${y2} ${to.x} ${y2}`
    return [{ key, path, trackY }]
  })
  const groups = graphGroups(items).flatMap((group): GraphGroupBox[] => {
    const at = group.ids.flatMap((id) => nodes.get(id) ?? [])
    if (at.length === 0) return []
    const x = Math.min(...at.map((node) => node.x)) - GROUP_PAD
    const y = Math.min(...at.map((node) => node.y)) - GROUP_PAD
    const bottom = Math.max(...at.map((node) => node.y)) + NODE_H + GROUP_PAD
    return [{ ids: group.ids, x, y, width: NODE_W + 2 * GROUP_PAD, height: bottom - y }]
  })
  return { width, height, nodes, edges, groups }
}

interface GraphProps {
  items: readonly GraphItem[]
  /** The one step the checklist shows as Next; its node gets a "Next" text marker and ", next" in its name. */
  nextId?: string | null
  onOpenItem: (itemId: string) => void
}

/** The checklist's dependencies as layers of nodes with arrows; the list underneath says the same in words. */
export function DependencyGraph({ items, nextId = null, onOpenItem }: GraphProps) {
  const markerId = useId()
  const base = dependencyLines(items)
  if (base.length === 0) return <p className="px-2 py-2 text-xs text-muted-foreground">No dependencies yet.</p>
  const lines = [...base, ...nextLine(items, nextId)]

  const { width, height, nodes, edges, groups } = layoutGraph(items)

  return (
    <div className="flex flex-col gap-2 px-2 py-2">
      {/* The padding gives a focused node's ring room inside the scroll box, which would otherwise clip it. */}
      <div className="overflow-x-auto p-2">
        <div className="relative" style={{ width, height }}>
          <svg aria-hidden width={width} height={height} className="absolute inset-0 text-muted-foreground">
            <defs>
              <marker id={markerId} viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0 0L6 3L0 6z" fill="currentColor" />
              </marker>
            </defs>
            {edges.map((edge) => (
              <path key={edge.key} d={edge.path} fill="none" stroke="currentColor" strokeWidth={1} markerEnd={`url(#${markerId})`} />
            ))}
          </svg>
          {groups.map((group) => (
            <ParallelBracket key={group.ids.join()} ids={group.ids} showLabel={false} decorative className="absolute" style={{ left: group.x, top: group.y, width: group.width, height: group.height }}>
              {null}
            </ParallelBracket>
          ))}
          {items.map((item) => {
            const at = nodes.get(item.id)
            const complete = item.status === 'complete'
            const isNext = item.id === nextId
            return (
              <Button
                key={item.id}
                type="button"
                variant="outline"
                size="xs"
                aria-label={`Open #${item.id}: ${item.text}${complete ? ', complete' : ''}${isNext ? ', next' : ''}`}
                onClick={() => onOpenItem(item.id)}
                className={cn('absolute justify-center px-1', complete && 'text-muted-foreground')}
                style={{ left: at?.x, top: at?.y, width: NODE_W, height: NODE_H }}
              >
                {`#${item.id}`}
                {isNext && <span className="text-[10px]">Next</span>}
                {complete && <CheckIcon aria-hidden className="size-3" />}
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
