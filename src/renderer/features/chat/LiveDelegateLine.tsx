import { AudioLinesIcon } from 'lucide-react'
import { SourceTag } from '@/components/SourceTag'

/** Label above a user message the Personal Agent forwarded from a Gemini Live conversation. */
export function LiveDelegateLine() {
  return (
    <div className="mb-1 flex justify-end text-xs">
      <SourceTag icon={AudioLinesIcon} label="via Gemini Live" />
    </div>
  )
}
