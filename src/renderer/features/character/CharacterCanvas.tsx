import { useEffect, useRef } from 'react'
import type { AvatarEmotion, AvatarLandmarks } from '../../../shared/ipc-avatar'
import './character.css'
import { createCharacterRenderer } from './characterRenderer'
import type { CharacterRenderer } from './characterRenderer'
import { loadFrameImages, whenFramesSettle } from './frameImages'
import { useCharacterLoopGate } from './useCharacterLoopGate'

export interface CharacterCanvasProps {
  emotion: AvatarEmotion
  landmarks: AvatarLandmarks
  tightFaceCrop?: boolean
  /** False while another pane has focus; the loop then stops. */
  paneFocused: boolean
  /** True while the developer has hidden the character. */
  hidden: boolean
}

/** The accessible name; it carries the emotion so a screen reader user gets the state the picture shows. */
export function characterLabel(emotion: AvatarEmotion): string {
  return `Personal Agent character, ${emotion}`
}

/** The Personal Agent character, drawn on a canvas and animated only while the loop gate allows. */
export function CharacterCanvas({ emotion, landmarks, tightFaceCrop = false, paneFocused, hidden }: CharacterCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<CharacterRenderer | null>(null)
  const gate = useCharacterLoopGate(canvasRef, { paneFocused, hidden })

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: true })
    const buffer = document.createElement('canvas')
    const bufferCtx = buffer.getContext('2d', { alpha: true })
    if (!canvas || !ctx || !bufferCtx) return undefined
    buffer.width = 512
    buffer.height = 512
    const images = loadFrameImages()
    const renderer = createCharacterRenderer({
      target: {
        ctx,
        buffer: bufferCtx,
        bufferImage: buffer,
        resize(pxSize) {
          canvas.width = pxSize
          canvas.height = pxSize
        }
      },
      images,
      devicePixelRatio: () => window.devicePixelRatio
    })
    rendererRef.current = renderer
    const stopWatchingFrames = whenFramesSettle(images, renderer.redraw)
    return () => {
      stopWatchingFrames()
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

  useEffect(() => {
    rendererRef.current?.update({ emotion, landmarks, tightFaceCrop, mode: gate.mode, animate: gate.animate })
  }, [emotion, landmarks, tightFaceCrop, gate.mode, gate.animate])

  return <canvas ref={canvasRef} className="character-canvas" role="img" aria-label={characterLabel(emotion)} />
}
