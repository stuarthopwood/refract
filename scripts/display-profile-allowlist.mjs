// Offenders `check:display-profiles --strict` accepts (#1380), so it fails only on a new regression. Each key is `theme|profile|pair`.
// Sunlight glare is accepted wholesale as a harsh profile (docs/design/foundations-tokens-theming.md), so it needs no entries.

export const ACCEPTED_PROFILES = new Set(['sunlight-glare'])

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
  {
    reason: "The sidebar is painted darker than the canvas by design in these palettes; the ladder pair only models a lighter sidebar, and it misses with no profile applied too.",
    keys: [
      'dark|va-black-crush|sidebar vs canvas',
      'obsidian|va-black-crush|sidebar vs canvas',
      'nordic-frost|va-black-crush|sidebar vs canvas',
      'cyber-amber|va-black-crush|sidebar vs canvas',
      'amber-obsidian|va-black-crush|sidebar vs canvas',
      'catppuccin-mocha|tn-washout|sidebar vs canvas',
      'catppuccin-mocha|va-black-crush|sidebar vs canvas',
      'dracula|tn-washout|sidebar vs canvas',
      'dracula|va-black-crush|sidebar vs canvas',
      'gruvbox-dark|tn-washout|sidebar vs canvas',
      'gruvbox-dark|va-black-crush|sidebar vs canvas',
      'nord|tn-washout|sidebar vs canvas',
      'nord|va-black-crush|sidebar vs canvas',
      'one-dark|tn-washout|sidebar vs canvas',
      'one-dark|va-black-crush|sidebar vs canvas',
      'solarized-dark|tn-washout|sidebar vs canvas',
      'solarized-dark|va-black-crush|sidebar vs canvas',
      'tokyo-night|tn-washout|sidebar vs canvas',
      'tokyo-night|va-black-crush|sidebar vs canvas',
    ],
  },
  {
    reason: "Raising the card/popover surfaces in these themes breaks other contrast pairs (accent text on tints, git-ignored text, switch tracks), so the TN washout shortfall is accepted.",
    keys: [
      'nord|tn-washout|card vs canvas',
      'nord|tn-washout|popover vs canvas',
      'one-dark|tn-washout|card vs canvas',
      'one-dark|tn-washout|popover vs canvas',
      'rose-pine-dawn|tn-washout|card vs canvas',
      'rose-pine-dawn|tn-washout|popover vs canvas',
    ],
  },
  {
    reason: "Edge tokens of the newer themes were not retuned (token-edit budget): the edge passes with no profile and only dips under the TN washout curve.",
    keys: [
      'catppuccin-latte|tn-washout|control edge vs card',
      'catppuccin-mocha|tn-washout|input edge vs card',
      'dracula|tn-washout|input edge vs card',
      'github-light|tn-washout|control edge vs card',
      'gruvbox-dark|tn-washout|input edge vs card',
      'nord|tn-washout|divider vs card',
      'nord|tn-washout|input edge vs card',
      'one-dark|tn-washout|divider vs card',
      'one-dark|tn-washout|input edge vs card',
      'rose-pine-dawn|tn-washout|control edge vs card',
      'solarized-dark|tn-washout|input edge vs card',
      'solarized-light|tn-washout|control edge vs card',
      'tokyo-night|tn-washout|input edge vs card',
    ],
  },
  {
    reason: "VA black crush: no token tweak within the edit budget clears it without redrawing the surface ladder, so it is accepted.",
    keys: [
      'dark|va-black-crush|card vs canvas',
      'dark|va-black-crush|popover vs canvas',
      'dark|va-black-crush|divider vs canvas',
      'dark|va-black-crush|divider vs card',
      'dark|va-black-crush|input edge vs canvas',
      'dark|va-black-crush|input edge vs card',
      'obsidian|va-black-crush|card vs canvas',
      'obsidian|va-black-crush|divider vs canvas',
      'obsidian|va-black-crush|divider vs card',
      'nordic-frost|va-black-crush|card vs canvas',
      'nordic-frost|va-black-crush|input edge vs canvas',
      'cyber-amber|va-black-crush|card vs canvas',
      'cyber-amber|va-black-crush|popover vs canvas',
      'cyber-amber|va-black-crush|divider vs canvas',
      'cyber-amber|va-black-crush|divider vs card',
      'cyber-amber|va-black-crush|input edge vs canvas',
      'cyber-amber|va-black-crush|input edge vs card',
      'amber-obsidian|va-black-crush|card vs canvas',
      'amber-obsidian|va-black-crush|divider vs canvas',
      'amber-obsidian|va-black-crush|divider vs card',
      'catppuccin-mocha|va-black-crush|divider vs card',
      'one-dark|va-black-crush|divider vs card',
      'tokyo-night|va-black-crush|divider vs card',
    ],
  },
]

const ACCEPTED_KEYS = new Set(ACCEPTED_OFFENDERS.flatMap((group) => group.keys))

export const offenderKey = (themeId, profileId, pairName) => `${themeId}|${profileId}|${pairName}`

export function isAccepted(themeId, profileId, pairName) {
  return ACCEPTED_PROFILES.has(profileId) || ACCEPTED_KEYS.has(offenderKey(themeId, profileId, pairName))
}
