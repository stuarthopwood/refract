import { f, type Geometry } from './geometry';
import type { BrowPose, MouthPose, Pose } from './poses';
import type { AvatarSpec, BrowStyle } from './spec';

export function renderHead(spec: AvatarSpec, g: Geometry): string {
  const { shape } = spec.head;
  if (shape === 'round' || shape === 'oval') {
    return `<ellipse class="av-fill" cx="${f(g.cx)}" cy="${f(g.cy)}" rx="${f(g.w / 2)}" ry="${f(g.h / 2)}"/>`;
  }
  if (shape === 'shield') {
    const r = 10;
    const shoulder = g.cy + g.h * 0.1;
    const d =
      `M${f(g.left)} ${f(g.top + r)}Q${f(g.left)} ${f(g.top)} ${f(g.left + r)} ${f(g.top)}H${f(g.right - r)}` +
      `Q${f(g.right)} ${f(g.top)} ${f(g.right)} ${f(g.top + r)}V${f(shoulder)}` +
      `Q${f(g.right)} ${f(g.bot)} ${f(g.cx)} ${f(g.bot)}Q${f(g.left)} ${f(g.bot)} ${f(g.left)} ${f(shoulder)}Z`;
    return `<path class="av-fill" d="${d}"/>`;
  }
  const rx = shape === 'wide' ? g.h / 2 : Math.min(g.w, g.h) * 0.32;
  return `<rect class="av-fill" x="${f(g.left)}" y="${f(g.top)}" width="${f(g.w)}" height="${f(g.h)}" rx="${f(rx)}"/>`;
}

export function renderBody(spec: AvatarSpec): string {
  const { shape, width: w } = spec.body;
  const l = 50 - w / 2;
  const r = 50 + w / 2;
  if (shape === 'bean') return `<rect class="av-body" x="${f(l)}" y="68" width="${f(w)}" height="30" rx="15"/>`;
  if (shape === 'block') return `<rect class="av-body" x="${f(l)}" y="70" width="${f(w)}" height="28" rx="6"/>`;
  if (shape === 'bell') {
    const d = `M${f(l)} 98Q${f(l)} 78 ${f(50 - w * 0.3)} 68H${f(50 + w * 0.3)}Q${f(r)} 78 ${f(r)} 98Z`;
    return `<path class="av-body" d="${d}"/>`;
  }
  const d = `M${f(50 - w * 0.3)} 70H${f(50 + w * 0.3)}L${f(r)} 98H${f(l)}Z`;
  return `<path class="av-body av-round-fill" d="${d}"/>`;
}

function eyeGlyph(spec: AvatarSpec, pose: Pose): string {
  const r = spec.eyes.size;
  const { mode, look } = pose.eyes;
  if (mode === 'arc') {
    return `<path class="av-stroke" stroke-width="2.4" d="M${f(-r * 1.3)} 1Q0 ${f(-r * 1.8)} ${f(r * 1.3)} 1"/>`;
  }
  if (mode === 'closed') {
    return `<path class="av-stroke" stroke-width="2.4" d="M${f(-r * 1.3)} -0.5Q0 ${f(r * 1.2)} ${f(r * 1.3)} -0.5"/>`;
  }
  const lid = (inner: string) => `<g class="lid">${inner}</g>`;
  switch (spec.eyes.style) {
    case 'tall':
      return lid(`<ellipse class="av-ink" rx="${f(r * 0.8)}" ry="${f(r * 1.5)}"/>`);
    case 'wide':
      return lid(`<ellipse class="av-ink" rx="${f(r * 1.35)}" ry="${f(r * 0.95)}"/>`);
    case 'ring': {
      const limit = r * 0.7;
      const px = Math.max(-limit, Math.min(limit, look[0] * 0.9));
      const py = Math.max(-limit, Math.min(limit, look[1] * 0.9));
      return lid(
        `<circle class="av-sclera" r="${f(r * 1.55)}"/><circle class="av-ink" cx="${f(px)}" cy="${f(py)}" r="${f(r * 0.85)}"/>`,
      );
    }
    default:
      return lid(`<ellipse class="av-ink" rx="${f(r)}" ry="${f(r * 1.2)}"/>`);
  }
}

export function renderEyes(spec: AvatarSpec, g: Geometry, pose: Pose): string {
  const { mode, open, look } = pose.eyes;
  const glyph = eyeGlyph(spec, pose);
  // Ring pupils move inside the sclera; every other style shifts the whole eye.
  const shift = mode === 'open' && spec.eyes.style !== 'ring' ? look : ([0, 0] as const);
  const widen = mode === 'open' ? 1 + (open - 1) * 0.3 : 1;
  const scale = mode === 'open' ? `scale(${f(widen)} ${f(open)})` : '';
  return [-1, 1]
    .map((side) => {
      const x = g.cx + side * g.eyeDx + shift[0];
      return `<g transform="translate(${f(x)} ${f(g.eyeY + shift[1])})${scale ? ` ${scale}` : ''}">${glyph}</g>`;
    })
    .join('');
}

const BROWS: Record<BrowStyle, { weight: number; scale: number; d: (l: number) => string }> = {
  flat: { weight: 2.4, scale: 1, d: (l) => `M${f(-l)} 0L${f(l)} 0` },
  arched: { weight: 2.2, scale: 1, d: (l) => `M${f(-l)} 1.6Q0 -2.4 ${f(l)} 1.6` },
  bushy: { weight: 4.2, scale: 0.8, d: (l) => `M${f(-l)} 0.5Q0 -1.2 ${f(l)} 0.5` },
  thin: { weight: 1.6, scale: 1.1, d: (l) => `M${f(-l)} 1.6Q0 -2 ${f(l)} 1.6` },
};

export function renderBrows(spec: AvatarSpec, g: Geometry, pose: Pose): string {
  const style = BROWS[spec.brows.style];
  const half = (spec.brows.length / 2) * style.scale;
  const one = (side: -1 | 1, b: BrowPose) => {
    const x = g.cx + side * g.eyeDx;
    // Left brow rotates clockwise for positive tilt, right counter-clockwise, so the tilt mirrors.
    const rot = side === -1 ? b.tilt : -b.tilt;
    return (
      `<g transform="translate(${f(x)} ${f(g.browY + b.dy)}) rotate(${f(rot)})">` +
      `<path class="av-stroke" stroke-width="${style.weight}" d="${style.d(half)}"/></g>`
    );
  };
  return one(-1, pose.brows.l) + one(1, pose.brows.r);
}

export function renderMouth(spec: AvatarSpec, g: Geometry, pose: Pose): string {
  const m: MouthPose = pose.mouth;
  const wt = spec.mouth.weight;
  const base = g.mouthW;
  const half = base * ('w' in m && m.w !== undefined ? m.w : 1);
  const dx = m.kind === 'curve' ? (m.dx ?? 0) : 0;
  const at = `translate(${f(g.cx + dx)} ${f(g.mouthY)})`;
  const stroke = (d: string) => `<path class="av-stroke" stroke-width="${wt}" d="${d}"/>`;
  let shape: string;
  switch (m.kind) {
    case 'curve':
      shape = stroke(`M${f(-half)} ${f(-m.c * half * 0.25)}Q0 ${f(m.c * half * 0.75)} ${f(half)} ${f(-m.c * half * 0.25)}`);
      break;
    case 'open': {
      const depth = Math.min(half * m.depth, g.bot - g.mouthY - 3);
      shape = `<path class="av-ink av-round-fill" d="M${f(-half)} -1Q0 ${f(depth * 2)} ${f(half)} -1Z"/>`;
      break;
    }
    case 'o':
      shape = `<ellipse class="av-ink" rx="${f(base * m.rx)}" ry="${f(base * m.ry)}"/>`;
      break;
    case 'smirk':
      shape = stroke(
        `M${f(-half)} 1.5Q${f(-half * 0.2)} 3 ${f(half * 0.35)} 1.5Q${f(half * 0.75)} 0.8 ${f(half)} -2.8`,
      );
      break;
    default:
      shape = stroke(`M${f(-half)} 0q${f(half / 2)} -3 ${f(half / 2)} 0t${f(half / 2)} 0t${f(half / 2)} 0t${f(half / 2)} 0`);
  }
  return `<g transform="${at}">${shape}</g>`;
}
