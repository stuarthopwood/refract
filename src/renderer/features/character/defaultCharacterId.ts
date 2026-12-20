import type { AvatarApi } from '../../../shared/ipc-avatar'

type CatalogueApi = Pick<AvatarApi, 'getCharacters'>

const cached = new WeakMap<CatalogueApi, Promise<string>>()

/** The bundled catalogue's default character, read once per bridge; a failed read is not kept, so the next call retries. */
export function fetchDefaultCharacterId(avatar: CatalogueApi): Promise<string> {
  const held = cached.get(avatar)
  if (held) return held
  const pending = avatar.getCharacters().then((result) => {
    if (!result.ok) throw new Error('character catalogue unreadable')
    return result.value.defaultCharacterId
  })
  cached.set(avatar, pending)
  pending.catch(() => {
    if (cached.get(avatar) === pending) cached.delete(avatar)
  })
  return pending
}
