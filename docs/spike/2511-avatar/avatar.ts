import { renderAccessory } from './accessory';
import { geometry, f } from './geometry';
import { isFaceFx, renderFx } from './fx';
import { renderBody, renderBrows, renderEyes, renderHead, renderMouth } from './parts';
import { POSE_BY_ID, type Emotion } from './poses';
import type { AvatarSpec } from './spec';

export { generateSpec } from './spec';
export type { AvatarSpec } from './spec';
export { POSES, REACTION_EMOTIONS, REST_EMOTIONS, type Emotion } from './poses';

/** The named parts every rendered avatar contains, in paint order. */
export const AVATAR_PARTS = ['body', 'head', 'accessory', 'eyes', 'brows', 'mouth', 'fx'] as const;

export interface RenderOptions {
  /** Makes the SVG an image with this accessible name; omitted, the SVG is decorative (`aria-hidden`). */
  label?: string;
}

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Each part carries its pose transform on the outer group and its CSS motion on the inner `.m` group. */
const part = (name: string, inner: string, attrs = ''): string =>
  `<g data-part="${name}"${attrs}><g class="m">${inner}</g></g>`;

/**
 * Renders one avatar in one pose as an SVG string. Colours come from CSS custom properties
 * (`--avatar-fill-N`, `--avatar-accent-N` plus the ink tokens); motion comes from the page's stylesheet.
 */
export function renderAvatar(spec: AvatarSpec, emotion: Emotion, options: RenderOptions = {}): string {
  const pose = POSE_BY_ID[emotion];
  const g = geometry(spec);
  const a11y = options.label ? `role="img" aria-label="${escapeAttr(options.label)}"` : 'aria-hidden="true"';
  const style = `--av-fill:var(--avatar-fill-${spec.palette.index});--av-accent:var(--avatar-accent-${spec.palette.index});--av-phase:${f(spec.phase)}`;
  const bodyT = `translate(50 98) scale(${f(pose.body.sx)} ${f(pose.body.sy)}) translate(-50 -98)`;
  const headT = `translate(0 ${f(pose.head.dy)}) rotate(${f(pose.head.rot)} 50 70)`;
  const fx = part('fx', renderFx(pose.fx, g), ` data-fx="${pose.fx}"`);
  const face = isFaceFx(pose.fx);
  const rig =
    `<g data-part="rig" transform="${headT}"><g class="m">` +
    part('head', renderHead(spec, g), ` data-shape="${spec.head.shape}"`) +
    part('accessory', renderAccessory(spec.accessory.kind, g), ` data-kind="${spec.accessory.kind}"`) +
    part('eyes', renderEyes(spec, g, pose), ` data-style="${spec.eyes.style}"`) +
    part('brows', renderBrows(spec, g, pose)) +
    part('mouth', renderMouth(spec, g, pose)) +
    (face ? fx : '') +
    '</g></g>';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="av" viewBox="0 0 100 100" focusable="false" ` +
    `data-seed="${spec.seed}" data-pose="${emotion}" data-eyes="${pose.eyes.mode}" ${a11y} style="${style}">` +
    part('body', renderBody(spec), ` transform="${bodyT}"`) +
    rig +
    (face ? '' : fx) +
    '</svg>'
  );
}
