// Layout at several session-list widths: History immediately before the ellipsis on one line, only the name truncates.
import { sleep } from './verify-tauri-cdp.mjs';

/** Runs the layout checks; `find` holds the page-expression builders for the row, History button and ellipsis button. */
export async function runLayoutChecks({ cdp, sessionId, widths, find, check, layout, shot }) {
  const li = find.li(sessionId);
  const listWidth = () => cdp.evaluate(`Math.round(${li}.getBoundingClientRect().width)`);
  const dragTo = async (target) => {
    for (let attempt = 0; attempt < 4 && Math.abs((await listWidth()) - target) > 3; attempt++) {
      const delta = target - (await listWidth());
      const from = await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Resize session list"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`, { timeoutMs: 10_000, label: 'resize handle' });
      const mouse = (type, p, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
      await mouse('mouseMoved', from);
      await mouse('mousePressed', from, { buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 10; i++) await mouse('mouseMoved', { x: from.x + (delta * i) / 10, y: from.y }, { buttons: 1 });
      await mouse('mouseReleased', { x: from.x + delta, y: from.y }, { buttons: 0, clickCount: 1 });
      await sleep(500);
    }
  };
  for (const width of widths) {
    await dragTo(width);
    const actual = await listWidth();
    check(Math.abs(actual - width) <= 6, `the session list is about ${width}px wide`, actual, width);
    const rowCentre = await cdp.evaluate(`(() => { const r = ${li}.getBoundingClientRect(); return { x: r.x + r.width / 3, y: r.y + 16 }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rowCentre.x, y: rowCentre.y });
    await sleep(300);
    const m = await cdp.evaluate(`(() => {
      const li = ${li}, h = ${find.history(sessionId)}, e = ${find.ellipsis(sessionId)};
      const name = li.querySelector('.session-open-button > span:first-child span.truncate');
      if (!h || !e || !name) return { missing: { history: !h, ellipsis: !e, name: !name } };
      const lr = li.getBoundingClientRect(), hr = h.getBoundingClientRect(), er = e.getBoundingClientRect(), nr = name.getBoundingClientRect();
      return { hr: [hr.left, hr.right, hr.top, hr.bottom], er: [er.left, er.right, er.top, er.bottom], nameRight: nr.right, nameTruncated: name.scrollWidth > name.clientWidth + 1,
        historyVisible: hr.width > 0 && hr.left >= lr.left && hr.right <= lr.right + 1, oneLine: Math.abs((hr.top + hr.bottom) / 2 - (er.top + er.bottom) / 2) <= 2,
        historyBeforeEllipsis: hr.right <= er.left + 1 && er.left - hr.right <= 12, nameClear: nr.right <= hr.left + 1, rowScrollsSideways: li.scrollWidth > li.clientWidth + 1 };
    })()`);
    layout[width] = m;
    check(!m.missing, 'History, ellipsis and the name are all present', m, width);
    if (m.missing) continue;
    check(m.historyVisible, 'the History icon is visible inside the row', m, width);
    check(m.oneLine, 'the History icon and the ellipsis sit on one line', m, width);
    check(m.historyBeforeEllipsis, 'the History icon is immediately before the ellipsis', m, width);
    check(m.nameClear && !m.rowScrollsSideways, 'only the name truncates: it ends before the History icon and the row does not scroll sideways', m, width);
    await shot(`layout-w${width}.png`);
  }
}
