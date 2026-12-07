/** The Stage's readable title: its synthesised title when there is one, else its agent names; never the shared context, which every Stage of a brief repeats. */
export function cleanTitle(input: { stageTitle?: string; names: string[] }): string | null {
  const title = input.stageTitle?.trim()
  if (title) return title
  return input.names.length > 0 ? input.names.join(', ') : null
}
