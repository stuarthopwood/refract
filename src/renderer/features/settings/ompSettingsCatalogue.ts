// #691: the Agent section's rows, in the words a user would use. `src-tauri/src/omp/curated/catalogue.rs`
// holds the same keys with their kind and default; the test next to this file fails if they diverge.
// `appliesNow` is true only for keys `docs/spike/FINDINGS.md` item 67 records as changing a running
// Session, so a row never promises that without evidence.
import type { OmpSettingInfo } from '../../../shared/ompSettings'

const NEXT_MESSAGE = 'Takes effect on your next message.'

export const OMP_SETTINGS_CATALOGUE: readonly OmpSettingInfo[] = [
  {
    key: 'advisor.enabled',
    label: 'Second opinion',
    group: 'Review',
    kind: 'toggle',
    description: `A second model, picked under Model roles as Advisor, quietly reviews each turn and adds notes. ${NEXT_MESSAGE}`,
    appliesNow: true,
  },
  {
    key: 'ttsr.enabled',
    label: 'Stop replies that break a rule',
    group: 'Review',
    kind: 'toggle',
    // Item 67 proved the live effect only; whether a new Session starts with it is unproven, so the copy claims neither.
    description: `While the agent is writing, a rule in your project can interrupt it and make it correct itself when its text matches the rule's pattern. Does nothing in a Project without such rules. ${NEXT_MESSAGE}`,
    appliesNow: true,
  },
  {
    key: 'lsp.enabled',
    label: 'Code intelligence',
    group: 'Tools',
    kind: 'toggle',
    description: `Lets the agent use language servers: look up code, see errors after it writes a file, and format the file when it saves. ${NEXT_MESSAGE}`,
    appliesNow: true,
  },
  {
    key: 'skills.enableSkillCommands',
    label: 'Skill commands',
    group: 'Tools',
    kind: 'toggle',
    description: `Makes each installed skill available as a /skill:name command you can type in a message. ${NEXT_MESSAGE}`,
    appliesNow: true,
  },
  {
    key: 'tui.reactions',
    label: 'Emoji reactions',
    group: 'Chat',
    kind: 'toggle',
    description: `Invites the agent to react to your message with an emoji badge on its reply. ${NEXT_MESSAGE}`,
    appliesNow: true,
  },
]
