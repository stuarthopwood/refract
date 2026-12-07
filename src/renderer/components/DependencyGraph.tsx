import { useId, useMemo, useReducer, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { checklistParallelGroups, layoutLayers } from '@/lib/dependency-order'
import { cn } from '@/lib/utils'
import { NodeStatusIcon, nodeStateWord, type NodeState } from './NodeStatusIcon'
import { ParallelBracket } from './ParallelBracket'
import { activeNode, edgeLook, graphHighlight, IDLE_POINTER, nextPointer, nodeLook, type EdgeLook } from './graph-highlight'

export interface GraphItem {
  id: string
  text: string
  status: string
  dependsOn?: readonly string[]
}

const NODE_W = 84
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
  // A step that lists a parent twice still has one arrow and one key for it.
  const links = items.flatMap((item) => [...new Set(item.dependsOn ?? [])].filter((parent) => column.has(parent)).map((parent) => ({ parent, child: item.id })))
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
  const groups = checklistParallelGroups(items).flatMap((group): GraphGroupBox[] => {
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
  /** Where each step stands, decided by the feature so this component imports nothing from it. */
  stateOf: (id: string) => NodeState
  onOpenItem: (itemId: string) => void
  /** What goes under the drawing: the cards that list every step in words. */
  cards?: ReactNode
}

/** Stroke classes per edge look: every edge is muted, the chain's are thicker and in the accent colour, and the rest step further back while a chain is shown. */
const EDGE_LOOK = {
  rest: { strokeWidth: 1, className: 'text-muted-foreground' },
  dim: { strokeWidth: 1, className: 'text-muted-foreground opacity-40' },
  on: { strokeWidth: 2, className: 'text-accent-text' }
} as const satisfies Record<EdgeLook, unknown>

/** The checklist's dependencies as layers of nodes with arrows; hovering or focusing a node lights its whole chain, and the cards underneath say the same in words. */
export function DependencyGraph({ items, nextId = null, stateOf, onOpenItem, cards }: GraphProps) {
  const markerId = useId()
  const [pointer, dispatch] = useReducer(nextPointer, IDLE_POINTER)
  const active = activeNode(pointer)
  const layout = useMemo(() => layoutGraph(items), [items])
  const chain = useMemo(() => graphHighlight(items, active), [items, active])
  if (layout.edges.length === 0 && layout.groups.length === 0) return <p className="px-2 py-2 text-xs text-muted-foreground">No dependencies yet.</p>

  const { width, height, nodes, edges, groups } = layout
  const byId = new Map(items.map((item) => [item.id, item]))
  // Column by column, as drawn, so Tab moves through the nodes the way the eye does.
  const inDrawnOrder = [...nodes.keys()].flatMap((id) => byId.get(id) ?? [])
  const look = (key: string): EdgeLook => edgeLook(chain, key)
  // Highlighted edges are drawn last so they are never hidden under a dimmed one.
  const drawn = [...edges.filter((edge) => look(edge.key) !== 'on'), ...edges.filter((edge) => look(edge.key) === 'on')]

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-2 px-2 py-2">
        {/* The padding gives a node's outline room inside the scroll box, which would otherwise clip it. */}
        <div className="overflow-x-auto p-2">
          <div className="relative" style={{ width, height }}>
            <svg aria-hidden width={width} height={height} className="absolute inset-0">
              <defs>
                {(Object.keys(EDGE_LOOK) as EdgeLook[]).map((look) => (
                  <marker key={look} id={`${markerId}-${look}`} viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                    <path d="M0 0L6 3L0 6z" fill="currentColor" className={EDGE_LOOK[look].className} />
                  </marker>
                ))}
              </defs>
              {drawn.map((edge) => {
                const edgeStyle = look(edge.key)
                return (
                  <path
                    key={edge.key}
                    d={edge.path}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={EDGE_LOOK[edgeStyle].strokeWidth}
                    className={EDGE_LOOK[edgeStyle].className}
                    markerEnd={`url(#${markerId}-${edgeStyle})`}
                  />
                )
              })}
            </svg>
            {groups.map((group) => (
              <ParallelBracket key={group.ids.join()} ids={group.ids} showLabel={false} decorative className="absolute" style={{ left: group.x, top: group.y, width: group.width, height: group.height }}>
                {null}
              </ParallelBracket>
            ))}
            {inDrawnOrder.map((item) => {
              const at = nodes.get(item.id)
              const state = stateOf(item.id)
              const word = nodeStateWord(state)
              const isNext = item.id === nextId
              const isActive = item.id === active
              const { lit, dimmed, faded } = nodeLook(chain, item.id, state)
              return (
                <Tooltip key={item.id}>
                  {/* The accessible name already says all the tooltip does, so it is not also the description. */}
                  <TooltipTrigger asChild aria-describedby={undefined}>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      aria-label={`Open #${item.id}: ${item.text}, ${word}${isNext ? ', next' : ''}`}
                      onClick={() => onOpenItem(item.id)}
                      onPointerEnter={() => dispatch({ type: 'enter', id: item.id })}
                      onPointerLeave={() => dispatch({ type: 'leave', id: item.id })}
                      onFocus={() => dispatch({ type: 'focus', id: item.id })}
                      onBlur={() => dispatch({ type: 'blur', id: item.id })}
                      data-lit={lit ? '' : undefined}
                      data-faded={faded ? '' : undefined}
                      data-active={isActive && lit ? '' : undefined}
                      className={cn(
                        'absolute justify-center px-1',
                        // A transparent strip above and below lifts the target to 32px; the 16px row gap leaves the neighbours' strips apart.
                        'after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""]',
                        dimmed && 'text-muted-foreground',
                        // Only the border and fill step back: fading the whole node would drop its text and icon below readable contrast.
                        faded && 'border-border/50 bg-transparent',
                        // The outline survives forced-colours mode, which drops shadows and so a ring; the active node's is thicker than the rest of the chain's.
                        lit && cn('outline-offset-1 outline-accent-text', isActive ? 'outline-4' : 'outline-2')
                      )}
                      style={{ left: at?.x, top: at?.y, width: NODE_W, height: NODE_H }}
                    >
                      {`#${item.id}`}
                      <NodeStatusIcon state={state} decorative muted={faded} />
                      {isNext && <span className="text-xs">Next</span>}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{`${item.text} (${word})`}</TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </div>
        {cards}
      </div>
    </TooltipProvider>
  )
}
