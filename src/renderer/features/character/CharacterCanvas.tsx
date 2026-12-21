import { useEffect, useRef, useState } from 'react'
import type { AvatarEmotion, AvatarFrameKey, AvatarLandmarks, AvatarMotion } from '../../../shared/ipc-avatar'
import './character.css'
import { fetchDefaultCharacterId } from './defaultCharacterId'
import { createCharacterRenderer } from './characterRenderer'
import type { CharacterRenderer } from './characterRenderer'
import { loadCharacterImagesOrDefault, whenFramesSettle } from './frameImages'
import type { FrameImages } from './frameImages'
import { useCharacterLoopGate } from './useCharacterLoopGate'

export interface CharacterCanvasProps {
  /** The catalog character whose frames are drawn; a change swaps them in place once they have loaded. */
  characterId: string
  emotion: AvatarEmotion
  /** The frame Rust picked for the emotion. */
  frameKey: AvatarFrameKey
  /** The manifest's frame for `idle`, shown in forced colours. */
  idleFrameKey: AvatarFrameKey
  landmarks: AvatarLandmarks
  /** The manifest's `#rrggbb` accent for the eye glow. */
  accentHex: string
  /** The manifest's idle motion and blink switch; absent reads as float and blinking. */
  motion?: AvatarMotion
  /** False while another pane has focus; the loop then stops. */
  paneFocused: boolean
  /** The placement's size in CSS pixels; the backing store is a whole divisor of the 512 px art at the display's ratio. */
  sizePx: number
}

/** The accessible name; it carries the emotion so a screen reader user gets the state the picture shows. */
export function characterLabel(emotion: AvatarEmotion): string {
  return `Personal Agent character, ${emotion}`
}

/** The loaded frames only while they belong to the picked character, so a swap never draws the old character's frames while the new ones are pending. */
export function framesForPick(loaded: { characterId: string; images: FrameImages } | null, characterId: string): FrameImages | null {
  return loaded?.characterId === characterId ? loaded.images : null
}

/** The Personal Agent character, drawn on a canvas and animated only while the loop gate allows. */
export function CharacterCanvas({ characterId, emotion, frameKey, idleFrameKey, landmarks, accentHex, motion, paneFocused, sizePx }: CharacterCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<CharacterRenderer | null>(null)
  // The images carry their character id so the view is never drawn with another character's frames or landmarks.
  const [loaded, setLoaded] = useState<{ characterId: string; images: FrameImages } | null>(null)
  const gate = useCharacterLoopGate(canvasRef, { paneFocused })

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: true })
    const buffer = document.createElement('canvas')
    const bufferCtx = buffer.getContext('2d', { alpha: true })
    if (!canvas || !ctx || !bufferCtx) return undefined
    buffer.width = 512
    buffer.height = 512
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
      devicePixelRatio: () => window.devicePixelRatio
    })
    rendererRef.current = renderer
    return () => {
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

  useEffect(() => {
    let current = true
    let stopWatchingFrames = (): void => undefined
    loadCharacterImagesOrDefault(characterId, () => fetchDefaultCharacterId(window.refract.avatar)).then(
      (images) => {
        if (!current) return
        setLoaded({ characterId, images })
        stopWatchingFrames = whenFramesSettle(images, () => rendererRef.current?.redraw())
      },
      () => undefined
    )
    return () => {
      current = false
      stopWatchingFrames()
    }
  }, [characterId])

  useEffect(() => {
    const images = framesForPick(loaded, characterId)
    if (!images) return
    rendererRef.current?.update({ images, cssSize: sizePx, emotion, frameKey, idleFrameKey, landmarks, accentHex, motion, mode: gate.mode, animate: gate.animate })
  }, [loaded, characterId, sizePx, emotion, frameKey, idleFrameKey, landmarks, accentHex, motion, gate.mode, gate.animate])

  return <canvas ref={canvasRef} className="character-canvas" style={{ width: sizePx, height: sizePx }} role="img" aria-label={characterLabel(emotion)} />
}
