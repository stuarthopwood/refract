// Shared helpers for live CDP checks that screenshot after hover/focus interactions.
import { sleep } from './verify-tauri-cdp.mjs';

/** Clears stray tooltips/hover cards before a screenshot. Two pointer moves (corner, then a point
 * clamped to the viewport) are needed because one CDP teleport does not reliably fire
 * `pointerleave`; blur + Escape handle keyboard-focused popovers; `finish()` throws on infinite
 * animations, so it is caught per animation. The overlay wait throws rather than swallowing. */
export async function settleForScreenshot(cdp) {
  const { width } = await cdp.evaluate(`({ width: window.innerWidth })`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await sleep(100);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 20, y: 450 });
  await cdp.evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: 27, key: 'Escape', code: 'Escape' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 27, key: 'Escape', code: 'Escape' });
  await cdp.waitFor(`!document.querySelector('[role="tooltip"]') && !document.querySelector('[data-slot="tooltip-content"]') && !document.querySelector('[data-slot="hover-card-content"]')`, { timeoutMs: 3_000, label: 'stray tooltip/hover card closed before screenshot' });
  await cdp.evaluate(`document.getAnimations().forEach((a) => { try { a.finish() } catch (e) {} })`);
  const activeElement = await cdp.evaluate(`(() => { const el = document.activeElement; return el ? { tag: el.tagName, ariaLabel: el.getAttribute('aria-label') } : null; })()`);
  console.log(`verify: settleForScreenshot activeElement`, JSON.stringify(activeElement));
}

/** A read taken right after a click can beat a correction that lands a frame or two later. */
export async function waitTwoFrames(cdp) {
  await cdp.evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
}
