// Live checks for #2643 that need a few steps of their own: the row bell toggle and the rail badge with another panel selected.
import { sleep } from './verify-tauri-cdp.mjs';

const findItem = (node, wanted) => {
  if (node && typeof node === 'object') {
    if (node.id === wanted && typeof node.text === 'string') return node;
    for (const child of Object.values(node)) {
      const hit = findItem(child, wanted);
      if (hit) return hit;
    }
  }
  return null;
};

/** Pressing a row's bell flips `alarm.on`; the pressed state, `checklist.get` and `refract_checklist get` agree each way. */
export async function checkRowBell({ cdp, check, shot, call, pid, rowSel, itemId, liveItems }) {
  const bellSel = `${rowSel(itemId)}?.querySelector('[data-slot="checklist-alarm-bell"]')`;
  const pressed = () => cdp.evaluate(`${bellSel}?.getAttribute('aria-pressed') ?? null`);
  const stored = async () => ({
    viaIpc: (await liveItems()).find((i) => i.id === itemId)?.alarm?.on ?? null,
    viaTool: findItem((await call({ action: 'get', full: true }, pid)).body, itemId)?.alarm?.on ?? null
  });
  const press = async (want) => {
    await cdp.click(bellSel);
    await cdp.waitFor(`${bellSel}?.getAttribute('aria-pressed') === ${JSON.stringify(String(want))} && ${bellSel}?.getAttribute('aria-busy') == null`, { timeoutMs: 10_000, label: `bell aria-pressed=${want}` }).catch(() => {});
    let now = await stored();
    for (let attempt = 0; attempt < 10 && now.viaIpc !== want; attempt++) {
      await sleep(300);
      now = await stored();
    }
    return { pressed: await pressed(), stored: now };
  };
  await cdp.waitFor(`!!${bellSel}`, { timeoutMs: 10_000, label: 'row bell' });
  const before = { pressed: await pressed(), stored: await stored() };
  check(before.pressed === 'false' && before.stored.viaIpc !== true && before.stored.viaTool !== true, 'the row bell starts off (aria-pressed=false, store has alarm.on not true)', before);
  const on = await press(true);
  check(on.pressed === 'true' && on.stored.viaIpc === true && on.stored.viaTool === true, 'pressing the row bell turns it on: aria-pressed=true and the stored item has alarm.on=true (checklist.get and refract_checklist get)', on);
  await shot('a-bell-on.png');
  const off = await press(false);
  check(off.pressed === 'false' && off.stored.viaIpc === false && off.stored.viaTool === false, 'pressing it again turns it off: aria-pressed=false and the stored item has alarm.on=false', off);
}

/** The pane is open on another panel, so the Checklist panel is not visible: the rail badge alone must count a step once it is due. */
export async function checkRailWithOtherPanel({ cdp, check, shot, section, paneExpanded, railOf, overdueStored, dueAt, showTodo, rail }) {
  const rightPanel = (panelId) => `document.querySelector('[data-rail-button=${JSON.stringify(panelId)}]')`;
  // `aria-pressed` on a rail button means the panel is among the open tabs, so the Checklist button stays pressed; its section going hidden is the selection signal.
  await cdp.evaluate(`${rightPanel('session-usage')}?.scrollIntoView({ block: 'nearest' })`);
  await cdp.click(rightPanel('session-usage'));
  await cdp.waitFor(`${rightPanel('session-usage')}?.getAttribute('aria-pressed') === 'true' && (() => { const s = ${section}; return !s || !s.checkVisibility({ visibilityProperty: true }) || !!s.closest('[inert],[hidden]'); })()`, { timeoutMs: 10_000, label: 'Session usage panel selected, Checklist panel hidden' });
  const hidden = await cdp.evaluate(`(() => { const s = ${section}; return !s || !s.checkVisibility({ visibilityProperty: true }) || !!s.closest('[inert],[hidden]'); })()`);
  check(hidden && (await paneExpanded()) === 'true', 'the pane is open on another panel (Session usage) and the Checklist panel is not visible', { expanded: await paneExpanded(), checklistHidden: hidden });
  const before = await railOf();
  const storedBefore = await overdueStored();
  await sleep(Math.max(0, dueAt + 4000 - Date.now()));
  const after = await railOf();
  const storedAfter = await overdueStored();
  check(before === storedBefore && after === storedAfter && after > before, 'with another panel selected, the rail badge counts R4 as overdue after its due instant (no switch back needed)', { before, storedBefore, after, storedAfter, label: await rail() });
  await shot('c-r4-rail-other-panel.png');
  await cdp.click(rightPanel('checklist'));
  await cdp.waitFor(`(() => { const s = ${section}; return !!s && !s.closest('[inert]') && s.checkVisibility({ visibilityProperty: true }); })()`, { timeoutMs: 10_000, label: 'Checklist panel selected again' });
  await showTodo();
}
