import type { RefractApi } from '../../shared/ipc'
import type { VoiceApi } from '../../shared/ipc-voice'

/** The bridge, or null on a shell without voice (the tauri bridge always provides it). */
export function voiceApi(): VoiceApi | null {
  if (typeof window === 'undefined') return null
  return (window.refract as Partial<RefractApi> | undefined)?.voice ?? null
}
