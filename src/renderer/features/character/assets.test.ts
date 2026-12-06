import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

const FRAMES = ['idle', 'working', 'thinking', 'excited', 'surprised', 'concerned'] as const
const MAX_TOTAL_BYTES = 2 * 1024 * 1024
const PNG_SIGNATURE = '89504e470d0a1a0a'
const COLOUR_TYPE_RGBA = 6

function assetPath(frame: string): string {
  return join(__dirname, 'assets', `${frame}.png`)
}

/** Width, height, colour type and the top-left pixel alpha, read from the raw PNG without a decoder. */
function readPng(frame: string) {
  const bytes = readFileSync(assetPath(frame))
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
  it.each(FRAMES)('%s_is_a_512_square_8_bit_RGBA_PNG', (frame) => {
    const png = readPng(frame)
    expect(png.signature).toBe(PNG_SIGNATURE)
    expect([png.width, png.height]).toEqual([512, 512])
    expect(png.bitDepth).toBe(8)
    expect(png.colourType).toBe(COLOUR_TYPE_RGBA)
  })

  it.each(FRAMES)('%s_keeps_its_transparent_background', (frame) => {
    expect(readPng(frame).topLeftAlpha).toBeLessThan(255)
  })

  it('the_six_frames_total_under_2_MB', () => {
    const total = FRAMES.reduce((sum, frame) => sum + statSync(assetPath(frame)).size, 0)
    expect(total).toBeLessThan(MAX_TOTAL_BYTES)
  })
})
