import { f, type Geometry } from './geometry';
import type { AccessoryKind } from './spec';

/** Accessories sit on the head and stay behind the face features, so raised brows never hide under them. */
export function renderAccessory(kind: AccessoryKind, g: Geometry): string {
  switch (kind) {
    case 'antenna':
      return (
        `<g class="acc-sway"><path class="av-accent-stroke" stroke-width="2" d="M${f(g.cx)} ${f(g.top + 1)}V${f(g.top - 8)}"/>` +
        `<circle class="av-accent" cx="${f(g.cx)}" cy="${f(g.top - 10)}" r="3.2"/></g>`
      );
    case 'ears': {
      const ear = (side: -1 | 1) => {
        const x = g.cx + side * g.w * 0.3;
        const d = `M${f(x - 6)} ${f(g.top + 5)}L${f(x - 2 * side)} ${f(g.top - 8)}L${f(x + 6)} ${f(g.top + 3)}Z`;
        return `<path class="av-accent av-round-fill" d="${d}"/>`;
      };
      return ear(-1) + ear(1);
    }
    case 'halo':
      return `<ellipse class="av-accent-stroke" stroke-width="2.4" cx="${f(g.cx)}" cy="${f(g.top - 5)}" rx="11" ry="3.4"/>`;
    case 'cap': {
      const l = g.cx - g.w * 0.38;
      const r = g.cx + g.w * 0.38;
      const d = `M${f(l)} ${f(g.top + 8)}Q${f(l)} ${f(g.top - 6)} ${f(g.cx)} ${f(g.top - 6)}Q${f(r)} ${f(g.top - 6)} ${f(r)} ${f(g.top + 8)}Z`;
      return (
        `<path class="av-accent" d="${d}"/><circle class="av-accent" cx="${f(g.cx)}" cy="${f(g.top - 7)}" r="3"/>` +
        `<rect class="av-accent-dark" x="${f(g.cx - g.w * 0.4)}" y="${f(g.top + 5)}" width="${f(g.w * 0.8)}" height="4" rx="2"/>`
      );
    }
    case 'glasses': {
      const r = g.eyeR * 1.5 + 2.6;
      const ring = (side: -1 | 1) =>
        `<circle class="av-accent-stroke" stroke-width="1.8" cx="${f(g.cx + side * g.eyeDx)}" cy="${f(g.eyeY)}" r="${f(r)}"/>`;
      const bridge = `<path class="av-accent-stroke" stroke-width="1.8" d="M${f(g.cx - g.eyeDx + r)} ${f(g.eyeY)}H${f(g.cx + g.eyeDx - r)}"/>`;
      return ring(-1) + ring(1) + bridge;
    }
    case 'bow': {
      const x = g.cx + g.w * 0.25;
      const y = g.top + 3;
      return (
        `<g transform="translate(${f(x)} ${f(y)})"><path class="av-accent av-round-fill" d="M0 0L-7 -4.5V4.5Z"/>` +
        `<path class="av-accent av-round-fill" d="M0 0L7 -4.5V4.5Z"/><circle class="av-accent-dark" r="2"/></g>`
      );
    }
    case 'sprout':
      return (
        `<g class="acc-sway"><path class="av-accent-stroke" stroke-width="2" d="M${f(g.cx)} ${f(g.top + 1)}Q${f(g.cx + 1)} ${f(g.top - 5)} ${f(g.cx)} ${f(g.top - 8)}"/>` +
        `<ellipse class="av-accent" transform="translate(${f(g.cx - 4)} ${f(g.top - 9)}) rotate(-35)" rx="4.2" ry="2.2"/>` +
        `<ellipse class="av-accent" transform="translate(${f(g.cx + 4)} ${f(g.top - 9)}) rotate(35)" rx="4.2" ry="2.2"/></g>`
      );
    default:
      return '';
  }
}
