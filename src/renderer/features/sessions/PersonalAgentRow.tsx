import { useState } from 'react'
import { notify, useSessionsStore, useSplitStore } from '@/state'
import { Button } from '@/components/ui/button'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { startingPersonalAgentAnnouncement } from '@/features/personal-agent/personal-agent-wording'
import { usePersonalAgentName } from '@/features/personal-agent/usePersonalAgentName'
import { focusSessionPane, focusSessionsNav } from '@/lib/focus'
import { SessionRow } from './SessionRow'
import { CharacterSlot } from './CharacterSlot'

// Matches the Session row's footprint so the placeholder and the real row line up.
const PLACEHOLDER_BUTTON_CLASS =
  'h-auto min-h-11 w-full justify-start rounded-none py-1 pl-6 pr-2 text-sm font-normal text-session-row-fg hover:bg-session-row-hover-bg dark:hover:bg-session-row-hover-bg'

/** Creates the Personal Agent on first use, then selects and starts it like an explicit new Session. */
async function launchPersonalAgent(name: string): Promise<void> {
  useChatAreaAnnouncer.getState().announce(startingPersonalAgentAnnouncement(name))
  const result = await window.refract.sessions.openPersonalAgent()
  if (!result.ok) {
    notify(result.error)
    return
  }
  await useSessionsStore.getState().refresh()
  const id = result.value.id
  void useSessionsStore.getState().open(id, true)
  useSplitStore.getState().replaceFocused(id)
  // The placeholder unmounts on creation, so focus would otherwise drop to <body>.
  requestAnimationFrame(() => focusSessionPane(id) || focusSessionsNav())
}

/** The list's pinned first row: the Personal Agent Session once it exists, else a placeholder button named for the agent. */
export function PersonalAgentRow() {
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.kind === 'personal'))
  const [launching, setLaunching] = useState(false)
  const name = usePersonalAgentName()
  if (session) {
    return (
      <div className="flex flex-col">
        <ul aria-label="Personal Agent" className="flex flex-col gap-0">
          <SessionRow session={session} />
        </ul>
        <CharacterSlot placement="row" />
      </div>
    )
  }
  return (
    <ul aria-label="Personal Agent" className="flex flex-col gap-0">
      <li data-choice-item className="relative w-full">
        <Button
          variant="ghost"
          data-choice-item
          aria-disabled={launching || undefined}
          onClick={() => {
            if (launching) return
            setLaunching(true)
            void launchPersonalAgent(name).finally(() => setLaunching(false))
          }}
          className={PLACEHOLDER_BUTTON_CLASS}
        >
          {name}
        </Button>
      </li>
    </ul>
  )
}
