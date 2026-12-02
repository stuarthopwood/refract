// Offenders `check:display-profiles --strict` accepts (#1380), so it fails only on a new regression. Each key is `theme|profile|pair`.
// Sunlight glare is accepted wholesale as a harsh profile (docs/design/foundations-tokens-theming.md), so it needs no entries.

export const ACCEPTED_PROFILES = new Set(['sunlight-glare'])

const CARD_LIFT = 'Lifting it from 0.215 to 0.255 L clears this pair, but takes TN washout control edge vs card to 2.96:1 (min 3) and shrinks the surface-3 hover step above the card from 6.26 to 1.62 L*.'

export const ACCEPTED_OFFENDERS = [
  {
    reason: "Dark high contrast: its stricter surface redesign is deferred to #552.",
    keys: [
      'dark-high-contrast|tn-washout|card vs canvas',
      'dark-high-contrast|va-black-crush|card vs canvas',
      'dark-high-contrast|tn-washout|popover vs canvas',
      'dark-high-contrast|va-black-crush|popover vs canvas',
      'dark-high-contrast|tn-washout|sidebar vs canvas',
      'dark-high-contrast|va-black-crush|sidebar vs canvas',
    ],
  },
  { reason: `Dark card is 6.19 -> 2.12 L* above the canvas under VA crush. ${CARD_LIFT}`, keys: ['dark|va-black-crush|card vs canvas'] },
  { reason: `Dark popover is 6.19 -> 2.12 L* above the canvas under VA crush. ${CARD_LIFT}`, keys: ['dark|va-black-crush|popover vs canvas'] },
  { reason: `Cyber amber card is 6.19 -> 2.12 L* above the canvas under VA crush. ${CARD_LIFT}`, keys: ['cyber-amber|va-black-crush|card vs canvas'] },
  { reason: `Cyber amber popover is 6.19 -> 2.12 L* above the canvas under VA crush. ${CARD_LIFT}`, keys: ['cyber-amber|va-black-crush|popover vs canvas'] },
]

const ACCEPTED_KEYS = new Set(ACCEPTED_OFFENDERS.flatMap((group) => group.keys))

export const offenderKey = (themeId, profileId, pairName) => `${themeId}|${profileId}|${pairName}`

export function isAccepted(themeId, profileId, pairName) {
  return ACCEPTED_PROFILES.has(profileId) || ACCEPTED_KEYS.has(offenderKey(themeId, profileId, pairName))
}
