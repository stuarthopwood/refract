import { f, type Geometry } from './geometry';
import type { FxKind } from './poses';

const STAR = 'M0 -4.2Q.7 -.7 4.2 0Q.7 .7 0 4.2Q-.7 .7 -4.2 0Q-.7 -.7 0 -4.2Z';
const DROP = 'M0 -5Q3.6 0 3.6 2.6A3.6 3.6 0 0 1 -3.6 2.6Q-3.6 0 0 -5Z';
const Z = 'M-3 -3.5H3L-3 3.5H3';

/** Overlays that ride on the face tilt with the head; the rest hang beside it and stay level. */
const FACE_FX: Partial<Record<FxKind, true>> = { sweat: true, blush: true, ticks: true, glint: true, tear: true };

export const isFaceFx = (kind: FxKind): boolean => FACE_FX[kind] === true;

const at = (x: number, y: number, inner: string, extra = '') =>
  `<g class="fx-i" transform="translate(${f(x)} ${f(y)})${extra}">${inner}</g>`;

/** The overlay glyphs, one distinct shape per emotion; `class="fx-i"` children let CSS stagger their motion. */
export function renderFx(kind: FxKind, g: Geometry): string {
  const ax = Math.min(g.right + 5, 88);
  const ay = g.top + 8;
  switch (kind) {
    case 'waves':
      return (
        `<path class="fx-i av-fx-stroke" d="M${f(ax)} ${f(g.cy - 6)}Q${f(ax + 5)} ${f(g.cy)} ${f(ax)} ${f(g.cy + 6)}"/>` +
        `<path class="fx-i av-fx-stroke" d="M${f(ax + 4)} ${f(g.cy - 10)}Q${f(ax + 11)} ${f(g.cy)} ${f(ax + 4)} ${f(g.cy + 10)}"/>`
      );
    case 'bubbles':
      return (
        `<circle class="fx-i av-fx-fill" cx="${f(ax - 3)}" cy="${f(g.top + 14)}" r="1.6"/>` +
        `<circle class="fx-i av-fx-fill" cx="${f(ax + 2)}" cy="${f(g.top + 8)}" r="2.4"/>` +
        `<circle class="fx-i av-fx-fill" cx="${f(ax + 7)}" cy="${f(g.top + 1)}" r="3.4"/>`
      );
    case 'gear':
      return at(
        ax + 2,
        ay,
        `<g class="fx-spin"><circle class="av-fx-stroke" r="5.2" stroke-width="3" stroke-dasharray="2.1 2.1"/><circle class="av-fx-fill" r="3.6"/></g>`,
      );
    case 'clock':
      return at(
        ax + 2,
        ay,
        `<circle class="av-fx-stroke" r="6.2" stroke-width="1.8"/><path class="fx-hand av-fx-stroke" stroke-width="1.8" d="M0 0V-3.8"/><path class="av-fx-stroke" stroke-width="1.8" d="M0 0L2.8 0"/>`,
      );
    case 'sweat':
      return at(g.right - 4, g.cy - 10, `<path class="av-fx-fill" d="${DROP}"/>`);
    case 'zzz':
      return (
        at(ax - 3, g.top + 16, `<path class="av-fx-stroke" stroke-width="1.8" d="${Z}"/>`, ' scale(0.75)') +
        at(ax + 3, g.top + 7, `<path class="av-fx-stroke" stroke-width="2" d="${Z}"/>`, ' scale(1.1)')
      );
    case 'blush': {
      const cheek = (side: -1 | 1) =>
        `<ellipse class="fx-i av-fx-fill av-fx-soft" cx="${f(g.cx + side * (g.eyeDx + 6))}" cy="${f(g.eyeY + 9)}" rx="4.6" ry="2.6"/>`;
      return cheek(-1) + cheek(1);
    }
    case 'sparkles':
      return (
        at(g.left + 1, g.top + 6, `<path class="av-fx-fill" d="${STAR}"/>`, ' scale(1.1)') +
        at(ax + 1, g.top + 4, `<path class="av-fx-fill" d="${STAR}"/>`, ' scale(0.8)') +
        at(ax - 1, g.top + 18, `<path class="av-fx-fill" d="${STAR}"/>`, ' scale(0.55)')
      );
    case 'ticks': {
      const side = (s: -1 | 1) => {
        const x = g.cx + s * (g.mouthW + 7);
        const y = g.mouthY - 2;
        return [-1, 0, 1]
          .map((i) => `<path class="fx-i av-fx-stroke" stroke-width="1.6" d="M${f(x + s * 1)} ${f(y + i * 3)}L${f(x + s * 4)} ${f(y + i * 5)}"/>`)
          .join('');
      };
      return side(-1) + side(1);
    }
    case 'glint':
      return at(g.right - 7, g.top + 7, `<path class="av-glint" d="${STAR}"/>`, ' scale(0.95)');
    case 'question':
      return at(
        ax + 1,
        ay + 3,
        `<path class="av-fx-stroke" stroke-width="2.2" d="M-3.5 -3Q-3.5 -7 0 -7Q3.5 -7 3.5 -3.8Q3.5 -1 0 0.5V2.6"/><circle class="av-fx-fill" cy="6" r="1.3"/>`,
      );
    case 'tear':
      return at(g.cx - g.eyeDx, g.eyeY + g.eyeR * 1.6 + 4, `<path class="av-fx-fill" d="${DROP}"/>`, ' scale(0.8)');
    case 'alert':
      return at(
        ax + 1,
        ay + 3,
        `<path class="av-fx-stroke" stroke-width="2.8" d="M0 -6V1.5"/><circle class="av-fx-fill" cy="5.6" r="1.7"/>`,
      );
    default:
      return '';
  }
}
