import { useId, useState, type Ref } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ItemForm } from './ItemForm'
import { ASK_UNAVAILABLE_REASON, effectiveMode, type ItemFormMode } from './item-controls'

export interface AskValueDrawerProps {
  itemText: string
  text: string
  agentRunning: boolean
  /** A send for this item is in flight. */
  inFlight: boolean
  /** The step wants a value, so the drawer opens on Provide value instead of Ask agent. */
  needsValue: boolean
  textareaRef?: Ref<HTMLTextAreaElement>
  onTextChange: (text: string) => void
  /** Sends in the segment the developer chose. */
  onSend: (mode: ItemFormMode) => void
  onClose: () => void
}

/** The Ask / Value drawer content: a two-way choice over the composer. The choice is local, so it resets to the default each time the drawer opens. */
export function AskValueDrawer({ itemText, text, agentRunning, inFlight, needsValue, textareaRef, onTextChange, onSend, onClose }: AskValueDrawerProps) {
  const reasonId = `${useId()}-reason`
  const [chosen, setChosen] = useState<ItemFormMode>(needsValue ? 'value' : 'ask')
  // With no agent there is nobody to ask, so a kept `ask` shows as `value`.
  const mode = effectiveMode(chosen, agentRunning)
  const modeControl = (
    <>
      <ToggleGroup
        type="single"
        variant="segmented"
        aria-label="What to send"
        value={mode}
        onValueChange={(next) => {
          if (next === 'ask' || next === 'value') setChosen(next)
        }}
      >
        <ToggleGroupItem value="ask" disabled={!agentRunning} aria-describedby={agentRunning ? undefined : reasonId}>
          Ask agent
        </ToggleGroupItem>
        <ToggleGroupItem value="value">Provide value</ToggleGroupItem>
      </ToggleGroup>
      {!agentRunning && (
        <p id={reasonId} className="text-xs text-muted-foreground">
          {ASK_UNAVAILABLE_REASON}
        </p>
      )}
    </>
  )
  return (
    <ItemForm
      itemText={itemText}
      mode={mode}
      text={text}
      agentRunning={agentRunning}
      inFlight={inFlight}
      textareaRef={textareaRef}
      modeControl={modeControl}
      onTextChange={onTextChange}
      onSend={() => onSend(mode)}
      onClose={onClose}
    />
  )
}
