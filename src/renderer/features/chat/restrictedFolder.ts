// omp adds `Reason: Restricted folder: <folder>` to an approval's detail lines when a tool touches a
// folder in `tools.restrictedFolders` (#2525); the card tags the request so the user sees why it asks
// even in an approval mode that would otherwise let the tool through.
const RESTRICTED_FOLDER_LINE = /^Reason:\s*Restricted folder:\s*(.*)$/i

/** The folder omp named, or null when no detail line carries the restricted-folder reason. */
export function restrictedFolderOf(details: readonly string[]): string | null {
  for (const line of details) {
    const match = RESTRICTED_FOLDER_LINE.exec(line.trim())
    if (match) return (match[1] ?? '').trim()
  }
  return null
}
