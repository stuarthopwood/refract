import * as React from 'react'

const userNameCache = new Map<string, string>()

/** The developer's name for a repository, read once per repository and shared by the transcript and the Checklist. */
export function useRepositoryUserName(repositoryId: string | null): string | undefined {
  const [name, setName] = React.useState<string | undefined>(repositoryId ? userNameCache.get(repositoryId) : undefined)
  React.useEffect(() => {
    if (!repositoryId) {
      setName(undefined)
      return
    }
    const cached = userNameCache.get(repositoryId)
    if (cached !== undefined) {
      setName(cached)
      return
    }
    let cancelled = false
    void window.refract.repositories
      .userName(repositoryId)
      .then((result) => {
        if (cancelled || !result.ok) return
        userNameCache.set(repositoryId, result.value)
        setName(result.value)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [repositoryId])
  return name
}
