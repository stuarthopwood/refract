// Scratch-confinement guard, evidence copying and the hit-test probe for scripts/verify-tauri-2483.mjs.
import { mkdirSync, readdirSync, existsSync, realpathSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');

/** Throws unless `dir` sits strictly inside %TEMP%\scratch (lexical check, then realpath for junctions). */
export function assertUnderScratch(dir, name) {
  const refuse = () => new Error(`${name} must be a folder under ${scratchDir}`);
  if (!path.isAbsolute(dir) || !strictlyUnder(sameCase(path.resolve(dir) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
  // realpath needs an existing path, so check the nearest existing ancestor (a junction anywhere above it shows up there) before anything is created under it.
  let probe = path.resolve(dir);
  while (!existsSync(probe)) probe = path.dirname(probe);
  mkdirSync(scratchDir, { recursive: true });
  const realProbe = sameCase(realpathSync(probe));
  const realScratch = sameCase(realpathSync(scratchDir));
  if (!strictlyUnder(realProbe + path.sep, realScratch + path.sep) && realProbe !== realScratch) throw refuse();
}

/** Validates and creates the optional evidence folder; returns its path or null when not requested. */
export function prepareEvidenceDir(dir) {
  if (!dir) return null;
  assertUnderScratch(dir, 'REFRACT_2483_EVIDENCE');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Copies every shot and the report so they outlive the run's scratch root. */
export function copyEvidence(evidenceDir, shotsDir, reportFile) {
  for (const f of readdirSync(shotsDir)) copyFileSync(path.join(shotsDir, f), path.join(evidenceDir, f));
  copyFileSync(reportFile, path.join(evidenceDir, 'report.json'));
}

/** Page expression: where a pointer at the button's centre lands, what covers it, and which clipping ancestors bound it. */
export function hitProbeExpression(buttonExpr, popoverExpr) {
  return `(() => { const b = ${buttonExpr}; if (!b) return null; const r = b.getBoundingClientRect(); const px = r.left + r.width / 2, py = r.top + r.height / 2; const hit = document.elementFromPoint(px, py); const cs = getComputedStyle(b); const hs = hit ? getComputedStyle(hit) : null; const hr = hit?.getBoundingClientRect(); const slot = hit?.closest('[data-slot]'); const clips = []; for (let n = b.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.overflowY !== 'visible' || s.overflowX !== 'visible') { const q = n.getBoundingClientRect(); clips.push({ tag: n.tagName, cls: String(n.className).slice(0, 80), overflow: s.overflowX + '/' + s.overflowY, rect: [q.left, q.top, q.right, q.bottom], scrollTop: n.scrollTop, scrollHeight: n.scrollHeight, clientHeight: n.clientHeight }); } } return { trigger: { rect: [r.left, r.top, r.right, r.bottom], opacity: cs.opacity, visibility: cs.visibility, pointerEvents: cs.pointerEvents, position: cs.position }, point: [px, py], inner: innerHeight, inside: r.top >= 0 && r.bottom <= innerHeight, hit: hit ? hit.tagName : null, hittable: !!hit && b.contains(hit), hitHtml: hit?.outerHTML.slice(0, 400) ?? null, hitClass: hit?.className ?? null, hitSlot: slot ? slot.getAttribute('data-slot') : null, hitRect: hr ? [hr.left, hr.top, hr.right, hr.bottom] : null, hitStyle: hs ? { zIndex: hs.zIndex, pointerEvents: hs.pointerEvents, position: hs.position } : null, stack: document.elementsFromPoint(px, py).slice(0, 6).map((e) => e.tagName + '.' + String(e.className).slice(0, 50)), clips, popoverMounted: !!${popoverExpr}, dialogMounted: !!document.querySelector('[role="dialog"], [role="alertdialog"]') }; })()`;
}

/** Page expression (async): waits for the toast to stop moving, then reports whether its close button can be hit and the pointer-events chain that decides it. */
export function toastHitProbeExpression(closeExpr) {
  return `(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const rectKey = (b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => n.toFixed(1)).join(','); };
    let b = ${closeExpr};
    let still = 0, last = '';
    for (let i = 0; i < 180 && b && still < 3; i++) { await frame(); b = ${closeExpr}; if (!b) break; const k = rectKey(b); still = k === last ? still + 1 : 0; last = k; }
    if (!b) return { gone: true };
    const toast = b.closest('[data-sonner-toast]');
    const r = b.getBoundingClientRect(); const px = r.x + r.width / 2, py = r.y + r.height / 2;
    const hit = document.elementFromPoint(px, py);
    window.__toastClicked = false; b.addEventListener('click', () => { window.__toastClicked = true; }, { once: true });
    const pe = (el) => (el ? getComputedStyle(el).pointerEvents : null);
    return { settled: still >= 3, mounted: toast?.getAttribute('data-mounted'), visible: toast?.getAttribute('data-visible'), bodyInline: document.body.style.pointerEvents, bodyPe: pe(document.body), toasterPe: pe(toast?.closest('[data-sonner-toaster]')), toastPe: pe(toast), closePe: pe(b), point: [px, py], hit: hit ? hit.tagName : null, onButton: !!hit && b.contains(hit), stack: document.elementsFromPoint(px, py).slice(0, 6).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)) };
  })()`;
}
