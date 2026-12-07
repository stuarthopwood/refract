import { describe, expect, it } from 'vitest';
import { AVATAR_PARTS, generateSpec, POSES, renderAvatar } from './avatar';
import { makeRng } from './rng';

const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);

/** A small well-formedness check: balanced tags, quoted attributes, no NaN. */
function assertValidSvg(svg: string): void {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  const stack: string[] = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|[^>"])*?)(\/?)>/g)) {
    const [, closing, name, attrs, selfClosing] = m as unknown as [string, string, string, string, string];
    expect(attrs.split('"').length % 2, `unbalanced quotes in <${name}>`).toBe(1);
    if (closing) expect(stack.pop()).toBe(name);
    else if (!selfClosing) stack.push(name);
  }
  expect(stack).toEqual([]);
}

describe('rng', () => {
  it('returns the same sequence for the same seed and differs between seeds', () => {
    const run = (seed: number) => Array.from({ length: 6 }, ((r) => () => r.next())(makeRng(seed)));
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });
});

describe('generateSpec', () => {
  it('is deterministic: the same seed gives an equal spec', () => {
    for (const seed of SEEDS) expect(generateSpec(seed)).toEqual(generateSpec(seed));
  });

  it('produces varied avatars across the 100 seeds', () => {
    const faces = new Set(SEEDS.map((s) => JSON.stringify({ ...generateSpec(s), seed: 0, phase: 0 })));
    expect(faces.size).toBeGreaterThan(90);
  });
});

describe('renderAvatar', () => {
  it('gives the same SVG for the same seed and pose', () => {
    for (const seed of SEEDS) {
      for (const { id } of POSES) {
        expect(renderAvatar(generateSpec(seed), id)).toBe(renderAvatar(generateSpec(seed), id));
      }
    }
  });

  it('has exactly the 14 poses, 7 rest and 7 reactions', () => {
    expect(POSES).toHaveLength(14);
    expect(POSES.filter((p) => p.kind === 'rest')).toHaveLength(7);
    expect(POSES.filter((p) => p.kind === 'reaction')).toHaveLength(7);
  });

  it('renders valid SVG containing every named part for every seed and pose', () => {
    for (const seed of SEEDS) {
      const spec = generateSpec(seed);
      for (const { id } of POSES) {
        const svg = renderAvatar(spec, id);
        assertValidSvg(svg);
        for (const name of AVATAR_PARTS) expect(svg, `${seed}/${id} lacks ${name}`).toContain(`data-part="${name}"`);
      }
    }
  });

  it('draws every pose differently for the same avatar, so poses differ by shape and not colour alone', () => {
    const spec = generateSpec(1);
    expect(new Set(POSES.map((p) => renderAvatar(spec, p.id))).size).toBe(14);
  });

  it('takes colours only from custom properties, never a literal colour', () => {
    const svg = renderAvatar(generateSpec(3), 'happy');
    expect(svg).toContain('var(--avatar-fill-');
    expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(/i);
  });

  it('labels the SVG as an image only when asked, and escapes the label', () => {
    expect(renderAvatar(generateSpec(2), 'idle')).toContain('aria-hidden="true"');
    const labelled = renderAvatar(generateSpec(2), 'idle', { label: 'a "b" <c>' });
    expect(labelled).toContain('role="img" aria-label="a &quot;b&quot; &lt;c>"');
    expect(labelled).not.toContain('aria-hidden');
  });
});
