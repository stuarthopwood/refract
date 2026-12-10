import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { AVATAR_FRAME_KEYS } from './types'

// SC-009: the 36 frames stay PNG only while they fit this cap; past it the catalog needs WebP.
const MAX_TOTAL_BYTES = 6 * 1024 * 1024
const PNG_SIGNATURE = '89504e470d0a1a0a'
const COLOUR_TYPE_RGBA = 6

const catalog: { characters: { id: string }[] } = JSON.parse(
  readFileSync(join(__dirname, '../../../../src-tauri/resources/character/manifest.json'), 'utf8')
)
const files = catalog.characters.flatMap(({ id }) => AVATAR_FRAME_KEYS.map((frame) => ({ id, frame, name: `${id}/${frame}` })))

const assetPath = (id: string, frame: string): string => join(__dirname, 'assets', id, `${frame}.png`)

/** Width, height, colour type and the top-left pixel alpha, read from the raw PNG without a decoder. */
function readPng(id: string, frame: string) {
  const bytes = readFileSync(assetPath(id, frame))
  const idat: Buffer[] = []
  let offset = 8
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (type === 'IDAT') idat.push(bytes.subarray(offset + 8, offset + 8 + length))
    offset += 12 + length
  }
  // Row 0 has no left or upper neighbour, so every PNG filter leaves its first pixel unchanged.
  const firstRow = inflateSync(Buffer.concat(idat))
  return {
    signature: bytes.subarray(0, 8).toString('hex'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colourType: bytes[25],
    topLeftAlpha: firstRow[4]
  }
}

describe('character frame assets (#2512)', () => {
  it('the_catalog_has_six_characters_of_six_frames', () => {
    expect(files).toHaveLength(36)
  })

  it.each(files)('$name_is_a_512_square_8_bit_RGBA_PNG', ({ id, frame }) => {
    const png = readPng(id, frame)
    expect(png.signature).toBe(PNG_SIGNATURE)
    expect([png.width, png.height]).toEqual([512, 512])
    expect(png.bitDepth).toBe(8)
    expect(png.colourType).toBe(COLOUR_TYPE_RGBA)
  })

  it.each(files)('$name_keeps_its_transparent_background', ({ id, frame }) => {
    expect(readPng(id, frame).topLeftAlpha).toBeLessThan(255)
  })

  it('the_36_frames_total_under_6_MB', () => {
    const total = files.reduce((sum, { id, frame }) => sum + statSync(assetPath(id, frame)).size, 0)
    expect(total).toBeLessThan(MAX_TOTAL_BYTES)
  })
})
