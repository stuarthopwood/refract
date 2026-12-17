import { AddProjectMenu } from './AddProjectMenu'
import { CharacterSlot } from './CharacterSlot'

/** The one persistent footer for adding a repository; its divider is inset like the Views separator. The optional character sits above the button. */
export function SessionListFooter() {
  return (
    <div className="shrink-0">
      <div aria-hidden className="mx-2 border-t border-divider" />
      <div className="flex flex-col p-2">
        <CharacterSlot placement="footer" />
        <AddProjectMenu variant="footer" />
      </div>
    </div>
  )
}
