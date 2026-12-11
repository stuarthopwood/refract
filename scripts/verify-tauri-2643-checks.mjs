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

/** The row bell opens the Schedule drawer (it no longer toggles); the drawer's Bell switch and Save flip `alarm.on`, and the trigger, `checklist.get` and `refract_checklist get` agree each way. */
export async function checkRowBell({ cdp, check, shot, call, pid, rowSel, itemId, itemText, liveItems }) {
  const bellButton = (state) => `(Array.from(${rowSel(itemId)}?.querySelectorAll('button[data-slot="checklist-alarm-bell"]') ?? []).find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`Bell ${state}, schedule for ${itemText}`)}) ?? null)`;
  const anyBell = `(${rowSel(itemId)}?.querySelector('button[data-slot="checklist-alarm-bell"]') ?? null)`;
  const region = `(Array.from(${rowSel(itemId)}?.querySelectorAll('[role="region"]') ?? []).find((r) => r.getAttribute('aria-label') === ${JSON.stringify(`Schedule and reminder for ${itemText}`)}) ?? null)`;
  const inRegion = (find) => `(Array.from(${region}?.querySelectorAll('button,[role="switch"],[role="radio"]') ?? []).find(${find}) ?? null)`;
  const closeButton = inRegion(`(b) => b.getAttribute('aria-label') === 'Close'`);
  const saveButton = inRegion(`(b) => b.textContent.trim() === 'Save'`);
  const bellSwitch = inRegion(`(b) => b.getAttribute('role') === 'switch' && b.getAttribute('aria-label') === ${JSON.stringify(`Bell for ${itemText}`)}`);
  const stored = async () => ({
    viaIpc: (await liveItems()).find((i) => i.id === itemId)?.alarm?.on ?? null,
    viaTool: findItem((await call({ action: 'get', full: true }, pid)).body, itemId)?.alarm?.on ?? null
  });
  const bellName = () => cdp.evaluate(`${anyBell}?.getAttribute('aria-label') ?? null`);
  const openDrawer = async (state) => {
    const expanded = await cdp.evaluate(`${bellButton(state)}?.getAttribute('aria-expanded') ?? null`);
    if (expanded === 'false') await cdp.click(bellButton(state));
    await cdp.waitFor(`!!${region}`, { timeoutMs: 10_000, label: 'Schedule and reminder drawer' });
  };
  const setBellAndSave = async (want) => {
    const was = await cdp.evaluate(`${bellSwitch}?.getAttribute('aria-checked') ?? null`);
    if (was !== String(!want)) throw new Error(`Bell switch was ${was}, expected ${!want} before the change`);
    await cdp.click(bellSwitch);
    await cdp.waitFor(`${bellSwitch}?.getAttribute('aria-checked') === ${JSON.stringify(String(want))}`, { timeoutMs: 5000, label: `Bell switch ${want}` });
    await cdp.click(saveButton);
    let now = await stored();
    for (let attempt = 0; attempt < 30 && now.viaIpc !== want; attempt++) {
      await sleep(300);
      now = await stored();
    }
    await cdp.waitFor(`${bellButton(want ? 'on' : 'off')} !== null`, { timeoutMs: 10_000, label: `bell button reads ${want ? 'on' : 'off'}` }).catch(() => {});
    return { name: await bellName(), stored: now };
  };
  await cdp.waitFor(`${bellButton('off')} !== null`, { timeoutMs: 10_000, label: 'row bell, off' });
  const before = { name: await bellName(), pressed: await cdp.evaluate(`${bellButton('off')}.getAttribute('aria-pressed')`), expanded: await cdp.evaluate(`${bellButton('off')}.getAttribute('aria-expanded')`), controls: await cdp.evaluate(`${bellButton('off')}.getAttribute('aria-controls')`), regions: await cdp.evaluate(`${rowSel(itemId)}.querySelectorAll('[role="region"]').length`), stored: await stored() };
  check(before.name === `Bell off, schedule for ${itemText}` && before.pressed === null && before.expanded === 'false' && before.controls === null && before.regions === 0 && before.stored.viaIpc !== true && before.stored.viaTool !== true, 'the row bell reads "Bell off, schedule for <text>" with aria-expanded=false, no aria-controls, no aria-pressed, no drawer open, and the store has alarm.on not true', before);

  await cdp.click(bellButton('off'));
  await cdp.waitFor(`!!${region}`, { timeoutMs: 10_000, label: 'bell opened the Schedule and reminder drawer' });
  const opened = await cdp.evaluate(`(() => { const b = ${bellButton('off')}; const r = ${region}; const radios = Array.from(r.querySelectorAll('[role="radio"]')); return { expanded: b.getAttribute('aria-expanded'), controlsRegion: b.getAttribute('aria-controls') === r.id && r.id !== '', close: !!${closeButton}, radios: radios.map((x) => x.textContent.trim()).join('|'), checkedKind: radios.find((x) => x.getAttribute('aria-checked') === 'true')?.textContent.trim() ?? null, group: !!r.querySelector('[aria-label=${JSON.stringify(`Time box for ${itemText}`)}]'), bell: ${bellSwitch}?.getAttribute('aria-checked') ?? null, save: !!${saveButton}, regions: ${rowSel(itemId)}.querySelectorAll('[role="region"]').length }; })()`);
  const afterOpen = await stored();
  check(opened.expanded === 'true' && opened.controlsRegion && opened.close && opened.group && opened.radios === 'None|Duration|Due|Window' && opened.checkedKind === 'Due' && opened.bell === 'false' && opened.save && opened.regions === 1 && afterOpen.viaIpc !== true && afterOpen.viaTool !== true, 'pressing the bell opens the "Schedule and reminder for <text>" drawer (Close, Time box radios None/Duration/Due/Window on Due, Bell switch off, Save) and does not change the stored alarm', { opened, afterOpen });
  await shot('a-bell-drawer.png');

  const on = await setBellAndSave(true);
  check(on.name === `Bell on, schedule for ${itemText}` && on.stored.viaIpc === true && on.stored.viaTool === true, 'turning the Bell switch on and saving makes the row bell read "Bell on, schedule for <text>" and the stored item has alarm.on=true (checklist.get and refract_checklist get)', on);
  await shot('a-bell-on.png');
  await openDrawer('on');
  const off = await setBellAndSave(false);
  check(off.name === `Bell off, schedule for ${itemText}` && off.stored.viaIpc === false && off.stored.viaTool === false, 'turning the Bell switch off and saving makes the row bell read "Bell off, schedule for <text>" and the stored item has alarm.on=false', off);

  await openDrawer('off');
  // Escape with focus on the Close button only dismisses that button's own tooltip, so focus a plain control (the Bell switch) in the drawer.
  await cdp.evaluate(`${bellSwitch}.focus(); 1`);
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp.waitFor(`!${region}`, { timeoutMs: 5000, label: 'Escape closed the Schedule and reminder drawer' });
  const returned = await cdp.evaluate(`document.activeElement === ${bellButton('off')}`);
  check(returned === true, 'Escape closed the Schedule and reminder drawer and returned focus to the bell that opened it', { returned });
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
