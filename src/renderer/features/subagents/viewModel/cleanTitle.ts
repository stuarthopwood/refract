/** The Stage's readable title: its synthesised title when there is one, else its agent names (blank ones skipped); never the shared context, which every Stage of a brief repeats. */
export function cleanTitle(input: { stageTitle?: string; names: string[] }): string | null {
  const title = input.stageTitle?.trim()
  if (title) return title
  const names = input.names.map((name) => name.trim()).filter((name) => name !== '')
  return names.length > 0 ? names.join(', ') : null
}
