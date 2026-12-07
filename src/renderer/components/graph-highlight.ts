import { dependencyChain, type OrderNode } from '@/lib/dependency-order'
import type { NodeState } from './NodeStatusIcon'

export interface GraphPointer {
  hovered: string | null
  focused: string | null
}

export type GraphPointerEvent = { type: 'enter' | 'leave' | 'focus' | 'blur'; id: string }

export const IDLE_POINTER: GraphPointer = { hovered: null, focused: null }

/** Leaving or blurring clears only the node that left, so a late event from a node the pointer or focus already moved off never wipes the new one. */
export function nextPointer(state: GraphPointer, event: GraphPointerEvent): GraphPointer {
  switch (event.type) {
    case 'enter':
      return { ...state, hovered: event.id }
    case 'leave':
      return state.hovered === event.id ? { ...state, hovered: null } : state
    case 'focus':
      return { ...state, focused: event.id }
    case 'blur':
      return state.focused === event.id ? { ...state, focused: null } : state
  }
}

/** Focus wins over the pointer, and the pointer leaving keeps the highlight while focus is still inside a node. */
export const activeNode = (state: GraphPointer): string | null => state.focused ?? state.hovered

export interface GraphHighlight {
  nodes: ReadonlySet<string>
  edges: ReadonlySet<string>
}

/** The active node, everything it waits on and everything waiting on it, plus the edges between them; null when no node is active. */
export function graphHighlight(items: readonly OrderNode[], active: string | null): GraphHighlight | null {
  if (active === null) return null
  const chain = dependencyChain(items, active)
  return { nodes: new Set([active, ...chain.dependsOn, ...chain.dependents]), edges: new Set(chain.edges) }
}

export type EdgeLook = 'rest' | 'dim' | 'on'

export const edgeLook = (highlight: GraphHighlight | null, key: string): EdgeLook => (highlight === null ? 'rest' : highlight.edges.has(key) ? 'on' : 'dim')

/** A complete step is always muted; while a chain is shown every step outside it is muted, with the border and fill faded. */
export function nodeLook(highlight: GraphHighlight | null, id: string, state: NodeState): { lit: boolean; dimmed: boolean; faded: boolean } {
  const lit = highlight?.nodes.has(id) === true
  const faded = highlight !== null && !lit
  return { lit, dimmed: state === 'complete' || faded, faded }
}
