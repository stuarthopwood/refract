// The running app's version for the profile menu's version row. Once a lookup succeeds it is cached for the renderer run (a new version only arrives with a restart), so later mounts skip the fetch; a failed lookup is retried on the next mount.
import { useEffect, useState } from 'react'
import type { Result } from '../../../shared/ipc'

export async function fetchAppVersion(app: { getVersion(): Promise<Result<string>> }): Promise<string | undefined> {
  try {
    const result = await app.getVersion()
    return result.ok && result.value !== '' ? result.value : undefined
  } catch {
    // The row is optional chrome; with no version it is simply not drawn.
    return undefined
  }
}

let cachedVersion: string | undefined

export function useAppVersion(): string | undefined {
  const [version, setVersion] = useState(cachedVersion)
  useEffect(() => {
    if (cachedVersion !== undefined) return
    let live = true
    void fetchAppVersion(window.refract.app).then((found) => {
      cachedVersion = found
      if (live) setVersion(found)
    })
    return () => {
      live = false
    }
  }, [])
  return version
}
