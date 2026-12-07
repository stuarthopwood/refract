import { generateSpec, REACTION_EMOTIONS, REST_EMOTIONS, renderAvatar, type Emotion } from './avatar';

const SEED_COUNT = 100;

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const app = el<HTMLElement>('app');
const grid = el<HTMLElement>('grid');
const animate = el<HTMLButtonElement>('animate');
const theme = el<HTMLSelectElement>('theme');
const motionNote = el<HTMLElement>('motion-note');

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let animateOn = true;
let openSeed: number | null = null;

function applyMotion(): void {
  const reduced = reduceMotion.matches;
  app.dataset.animate = String(animateOn && !reduced);
  animate.setAttribute('aria-checked', String(animateOn && !reduced));
  animate.setAttribute('aria-disabled', String(reduced));
  motionNote.textContent = reduced ? 'Reduced motion is on: poses stay static.' : '';
}

animate.addEventListener('click', () => {
  if (reduceMotion.matches) return;
  animateOn = !animateOn;
  applyMotion();
});
reduceMotion.addEventListener('change', applyMotion);
theme.addEventListener('change', () => {
  document.documentElement.dataset.theme = theme.value;
});

const traitSummary = (seed: number): string => {
  const s = generateSpec(seed);
  return `${s.head.shape} head, ${s.eyes.style} eyes, ${s.brows.style} brows, ${s.mouth.style} mouth, ${s.body.shape} body, ${s.palette.name}, accessory ${s.accessory.kind}`;
};

function poseList(seed: number, ids: readonly Emotion[]): string {
  const spec = generateSpec(seed);
  const items = ids.map(
    (id) =>
      `<li class="pose"><div class="pose-art">${renderAvatar(spec, id, { label: `Seed ${seed}, ${id}` })}</div><span class="pose-name">${id}</span></li>`,
  );
  return `<ul class="poses">${items.join('')}</ul>`;
}

function renderDetail(seed: number): HTMLElement {
  const detail = document.createElement('section');
  detail.className = 'detail';
  detail.id = 'detail';
  detail.setAttribute('aria-label', `Seed ${seed}, all 14 emotions`);
  detail.innerHTML =
    `<header><div><h2 id="detail-heading" tabindex="-1">Seed ${seed}</h2><p class="traits">${traitSummary(seed)}</p></div>` +
    `<button type="button" class="close">Close</button></header>` +
    `<h3>Rest poses</h3>${poseList(seed, REST_EMOTIONS)}` +
    `<h3>Reactions</h3>${poseList(seed, REACTION_EMOTIONS)}`;
  detail.querySelector('.close')?.addEventListener('click', () => close(true));
  return detail;
}

function close(restoreFocus: boolean): void {
  document.getElementById('detail')?.remove();
  const prev = openSeed === null ? null : grid.querySelector<HTMLButtonElement>(`[data-seed="${openSeed}"]`);
  prev?.setAttribute('aria-expanded', 'false');
  openSeed = null;
  if (restoreFocus) prev?.focus();
}

function open(cell: HTMLButtonElement): void {
  const seed = Number(cell.dataset.seed);
  const wasOpen = seed === openSeed;
  close(false);
  if (wasOpen) return;
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const cells = Array.from(grid.querySelectorAll<HTMLButtonElement>('.cell'));
  const lastInRow = cells[Math.min(cells.length - 1, (Math.floor(cells.indexOf(cell) / cols) + 1) * cols - 1)] as HTMLElement;
  lastInRow.after(renderDetail(seed));
  cell.setAttribute('aria-expanded', 'true');
  cell.setAttribute('aria-controls', 'detail');
  document.getElementById('detail-heading')?.focus();
  openSeed = seed;
}

for (let seed = 1; seed <= SEED_COUNT; seed++) {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.dataset.seed = String(seed);
  cell.setAttribute('aria-expanded', 'false');
  cell.setAttribute('aria-label', `Seed ${seed}: ${traitSummary(seed)}`);
  cell.innerHTML = `<span class="cell-art">${renderAvatar(generateSpec(seed), 'idle')}</span><span class="cell-label" aria-hidden="true">seed ${seed}</span>`;
  cell.addEventListener('click', () => open(cell));
  grid.append(cell);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openSeed !== null) close(true);
});

applyMotion();
