import { makeRng } from './rng';

export const HEAD_SHAPES = ['round', 'squircle', 'oval', 'wide', 'shield'] as const;
export const EYE_STYLES = ['dot', 'tall', 'wide', 'ring'] as const;
export const BROW_STYLES = ['flat', 'arched', 'bushy', 'thin'] as const;
export const MOUTH_STYLES = ['slim', 'regular', 'bold', 'wide'] as const;
export const BODY_SHAPES = ['bean', 'bell', 'block', 'tapered'] as const;
export const ACCESSORIES = ['none', 'antenna', 'ears', 'halo', 'cap', 'glasses', 'bow', 'sprout'] as const;
/** Palette names; index N maps to the `--avatar-fill-N` / `--avatar-accent-N` theme-token stand-ins. */
export const PALETTE_NAMES = ['coral', 'amber', 'mint', 'sky', 'lilac', 'rose', 'lime', 'sand'] as const;

export type HeadShape = (typeof HEAD_SHAPES)[number];
export type EyeStyle = (typeof EYE_STYLES)[number];
export type BrowStyle = (typeof BROW_STYLES)[number];
export type MouthStyle = (typeof MOUTH_STYLES)[number];
export type BodyShape = (typeof BODY_SHAPES)[number];
export type AccessoryKind = (typeof ACCESSORIES)[number];

/** Every seeded choice for one avatar, independent of the pose it is drawn in. */
export interface AvatarSpec {
  seed: number;
  head: { shape: HeadShape; width: number; height: number };
  eyes: { style: EyeStyle; spacing: number; size: number };
  brows: { style: BrowStyle; length: number; gap: number };
  mouth: { style: MouthStyle; width: number; weight: number };
  body: { shape: BodyShape; width: number };
  palette: { index: number; name: (typeof PALETTE_NAMES)[number] };
  accessory: { kind: AccessoryKind };
  /** 0..1 offset so a grid of avatars does not blink in unison. */
  phase: number;
}

const MOUTH_TRAITS: Record<MouthStyle, { width: number; weight: number }> = {
  slim: { width: 6, weight: 1.8 },
  regular: { width: 8, weight: 2.4 },
  bold: { width: 8, weight: 3.4 },
  wide: { width: 11, weight: 2.4 },
};

/** Head width and height ranges per shape; every range keeps the face features inside the head. */
const HEAD_RANGES: Record<HeadShape, { w: [number, number]; h: [number, number] }> = {
  round: { w: [54, 60], h: [0, 0] },
  squircle: { w: [52, 60], h: [48, 56] },
  oval: { w: [50, 58], h: [0, 0] },
  wide: { w: [60, 66], h: [44, 48] },
  shield: { w: [52, 60], h: [50, 58] },
};

/** Builds the full avatar description for a seed. Pure: the same seed always returns an equal spec. */
export function generateSpec(seed: number): AvatarSpec {
  const rng = makeRng(seed);
  const shape = rng.pick(HEAD_SHAPES);
  const ranges = HEAD_RANGES[shape];
  const width = rng.range(...ranges.w);
  const height =
    shape === 'round' ? width : shape === 'oval' ? Math.round(width * 0.9) : rng.range(...ranges.h);
  const mouthStyle = rng.pick(MOUTH_STYLES);
  const paletteIndex = rng.range(0, PALETTE_NAMES.length - 1);
  return {
    seed,
    head: { shape, width, height },
    eyes: {
      style: rng.pick(EYE_STYLES),
      spacing: Math.min(rng.range(10, 15), Math.floor(width * 0.28)),
      size: rng.range(28, 46) / 10,
    },
    brows: { style: rng.pick(BROW_STYLES), length: rng.range(8, 13), gap: rng.range(2, 5) },
    mouth: { style: mouthStyle, ...MOUTH_TRAITS[mouthStyle] },
    body: { shape: rng.pick(BODY_SHAPES), width: rng.range(38, 58) },
    palette: { index: paletteIndex, name: PALETTE_NAMES[paletteIndex] as (typeof PALETTE_NAMES)[number] },
    accessory: { kind: rng.pick(ACCESSORIES) },
    phase: rng.range(0, 99) / 100,
  };
}
