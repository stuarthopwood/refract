/** The voice Gemini Live uses until one is chosen; it mirrors the Rust default. */
export const DEFAULT_LIVE_VOICE = 'Orus'

/** Google's stock Gemini Live voices, in the order its documentation lists them. */
const STOCK_LIVE_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe',
  'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'
]

/** The picker's options: the stock voices other than the default (the select's first item), plus a saved voice that is not one of them. */
export function liveVoiceOptions(saved: string | undefined): string[] {
  const others = STOCK_LIVE_VOICES.filter((voice) => voice !== DEFAULT_LIVE_VOICE)
  return saved !== undefined && saved !== DEFAULT_LIVE_VOICE && !others.includes(saved) ? [saved, ...others] : others
}
