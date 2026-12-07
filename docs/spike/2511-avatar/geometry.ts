import type { AvatarSpec } from './spec';

/** Rounds to two decimals so the markup stays compact and never prints `-0`. */
export const f = (v: number): string => String(Math.round(v * 100) / 100 + 0);

/** Where every part sits, in the 100x100 viewBox, derived once from the spec. */
export interface Geometry {
  cx: number;
  cy: number;
  w: number;
  h: number;
  top: number;
  bot: number;
  left: number;
  right: number;
  eyeY: number;
  eyeDx: number;
  eyeR: number;
  browY: number;
  mouthY: number;
  mouthW: number;
}

export function geometry(spec: AvatarSpec): Geometry {
  const { width: w, height: h } = spec.head;
  const cx = 50;
  const cy = 44;
  const eyeY = cy - h * 0.06;
  return {
    cx,
    cy,
    w,
    h,
    top: cy - h / 2,
    bot: cy + h / 2,
    left: cx - w / 2,
    right: cx + w / 2,
    eyeY,
    eyeDx: spec.eyes.spacing,
    eyeR: spec.eyes.size,
    browY: eyeY - spec.eyes.size * 1.6 - spec.brows.gap - 2,
    mouthY: cy + h * 0.24,
    mouthW: Math.min(spec.mouth.width, w * 0.22),
  };
}
