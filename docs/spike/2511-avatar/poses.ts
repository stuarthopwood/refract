export const REST_EMOTIONS = ['idle', 'listening', 'thinking', 'working', 'waiting', 'concerned', 'sleepy'] as const;
export const REACTION_EMOTIONS = ['happy', 'excited', 'amused', 'smug', 'confused', 'sad', 'surprised'] as const;

export type RestEmotion = (typeof REST_EMOTIONS)[number];
export type ReactionEmotion = (typeof REACTION_EMOTIONS)[number];
export type Emotion = RestEmotion | ReactionEmotion;

export type FxKind =
  | 'none'
  | 'waves'
  | 'bubbles'
  | 'gear'
  | 'clock'
  | 'sweat'
  | 'zzz'
  | 'blush'
  | 'sparkles'
  | 'ticks'
  | 'glint'
  | 'question'
  | 'tear'
  | 'alert';

/** Brow offset in viewBox units; a positive tilt drops the inner end (focus), a negative one lifts it (worry). */
export interface BrowPose {
  dy: number;
  tilt: number;
}

/** Mouth sizes are fractions of the avatar's own mouth half-width. */
export type MouthPose =
  | { kind: 'curve'; c: number; w?: number; dx?: number }
  | { kind: 'open'; depth: number; w?: number }
  | { kind: 'o'; rx: number; ry: number }
  | { kind: 'smirk'; w?: number }
  | { kind: 'wave'; w?: number };

export interface Pose {
  id: Emotion;
  kind: 'rest' | 'reaction';
  eyes: { mode: 'open' | 'arc' | 'closed'; open: number; look: readonly [number, number] };
  brows: { l: BrowPose; r: BrowPose };
  mouth: MouthPose;
  head: { dy: number; rot: number };
  body: { sx: number; sy: number };
  fx: FxKind;
}

const same = (dy: number, tilt: number) => ({ l: { dy, tilt }, r: { dy, tilt } });
const rest = { dy: 0, rot: 0 };
const flat = { sx: 1, sy: 1 };

/**
 * Silhouette (head tilt, body slump, a distinct overlay glyph) carries each emotion, never colour alone,
 * so the poses stay distinguishable in forced colours and for colour-blind users.
 */
export const POSES: readonly Pose[] = [
  { id: 'idle', kind: 'rest', eyes: { mode: 'open', open: 1, look: [0, 0] }, brows: same(0, 0), mouth: { kind: 'curve', c: 0.3 }, head: rest, body: flat, fx: 'none' },
  { id: 'listening', kind: 'rest', eyes: { mode: 'open', open: 1.1, look: [1.2, 0] }, brows: same(-1.5, -3), mouth: { kind: 'curve', c: 0.15, w: 0.8 }, head: { dy: 0, rot: -6 }, body: flat, fx: 'waves' },
  { id: 'thinking', kind: 'rest', eyes: { mode: 'open', open: 0.9, look: [1.8, -1.8] }, brows: { l: { dy: 0, tilt: 0 }, r: { dy: -2.5, tilt: -4 } }, mouth: { kind: 'curve', c: 0, w: 0.6, dx: 2.5 }, head: { dy: 0, rot: 5 }, body: flat, fx: 'bubbles' },
  { id: 'working', kind: 'rest', eyes: { mode: 'open', open: 0.75, look: [0, 1.5] }, brows: same(1, 8), mouth: { kind: 'curve', c: 0, w: 0.7 }, head: { dy: 1.5, rot: 0 }, body: { sx: 1, sy: 0.98 }, fx: 'gear' },
  { id: 'waiting', kind: 'rest', eyes: { mode: 'open', open: 1, look: [-1.5, 0] }, brows: same(0, -2), mouth: { kind: 'curve', c: 0, w: 0.7 }, head: rest, body: flat, fx: 'clock' },
  { id: 'concerned', kind: 'rest', eyes: { mode: 'open', open: 1.1, look: [0, 0] }, brows: same(-1, -14), mouth: { kind: 'curve', c: -0.4, w: 0.8 }, head: { dy: 1, rot: -4 }, body: { sx: 0.98, sy: 1 }, fx: 'sweat' },
  { id: 'sleepy', kind: 'rest', eyes: { mode: 'closed', open: 1, look: [0, 0] }, brows: same(2, -4), mouth: { kind: 'o', rx: 0.25, ry: 0.22 }, head: { dy: 3, rot: 9 }, body: { sx: 1, sy: 0.97 }, fx: 'zzz' },
  { id: 'happy', kind: 'reaction', eyes: { mode: 'open', open: 1, look: [0, -0.5] }, brows: same(-2, -3), mouth: { kind: 'curve', c: 0.95 }, head: { dy: -1, rot: 0 }, body: flat, fx: 'blush' },
  { id: 'excited', kind: 'reaction', eyes: { mode: 'open', open: 1.35, look: [0, 0] }, brows: same(-4, -4), mouth: { kind: 'open', depth: 0.9 }, head: { dy: -3, rot: 0 }, body: { sx: 0.98, sy: 1.03 }, fx: 'sparkles' },
  { id: 'amused', kind: 'reaction', eyes: { mode: 'arc', open: 1, look: [0, 0] }, brows: same(-1.5, -2), mouth: { kind: 'open', depth: 0.45, w: 1.1 }, head: { dy: 0, rot: 4 }, body: flat, fx: 'ticks' },
  { id: 'smug', kind: 'reaction', eyes: { mode: 'open', open: 0.55, look: [1.5, 0.5] }, brows: { l: { dy: 1, tilt: 6 }, r: { dy: -3.5, tilt: -3 } }, mouth: { kind: 'smirk' }, head: { dy: -0.5, rot: 7 }, body: flat, fx: 'glint' },
  { id: 'confused', kind: 'reaction', eyes: { mode: 'open', open: 1.05, look: [-1.5, -1] }, brows: { l: { dy: -3, tilt: -6 }, r: { dy: 1.5, tilt: 8 } }, mouth: { kind: 'wave' }, head: { dy: 0, rot: -9 }, body: flat, fx: 'question' },
  { id: 'sad', kind: 'reaction', eyes: { mode: 'open', open: 0.8, look: [0, 2] }, brows: same(0.5, -16), mouth: { kind: 'curve', c: -0.75 }, head: { dy: 3, rot: -2 }, body: { sx: 1.02, sy: 0.94 }, fx: 'tear' },
  { id: 'surprised', kind: 'reaction', eyes: { mode: 'open', open: 1.45, look: [0, 0] }, brows: same(-5, 0), mouth: { kind: 'o', rx: 0.38, ry: 0.62 }, head: { dy: -2, rot: 0 }, body: { sx: 1, sy: 1.04 }, fx: 'alert' },
];

export const POSE_BY_ID: Readonly<Record<Emotion, Pose>> = Object.fromEntries(POSES.map((p) => [p.id, p])) as Record<
  Emotion,
  Pose
>;
