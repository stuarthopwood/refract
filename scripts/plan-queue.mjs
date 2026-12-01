// Reads the "Priority order" queue tables of docs/PLAN.md and resolves them against live GitHub state.
// The queue is the agent's work order: the first row whose Needs are all closed is what to build next.

const SECTION = '### Priority order';
const NEXT_HEADING = /^#{1,3} /;
const SEPARATOR = /^\|[\s:|-]+\|$/;

// Prose cells mark Done only with **Done** or `done`; "PR pending" means still open.
const DONE = /\*\*done\*\*|`done`/i;
const STATUS_DONE = /^(?:\*\*|`)?done(?:\*\*|`)?(?:\s*[;,.(—]|\s*$)/i;
const NOT_SHIPPED = /pending|PR open|in review/i;
const PROSE_NEEDS = /\b(?:needs|depends on|blocked by)\b:?\s+(#\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[/+]\s*)#\d+)*)/gi;

const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const plain = (s) => s.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const refs = (s) => [...s.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

const isDone = (text, hasStatus) => (hasStatus ? STATUS_DONE : DONE).test(text) && !NOT_SHIPPED.test(text);

// Four-column tables carry no Status column, so the status is read off the free-text "Why here" cell.
function statusFromProse(text) {
  if (isDone(text, false)) return 'done';
  if (/\bin PR\b|PR (?:open|pending)|in review/i.test(text)) return 'in PR';
  if (/in-flight/i.test(text)) return 'in flight';
  return /`todo`/.test(text) ? 'todo' : '';
}

function proseNeeds(text) {
  const found = [...text.matchAll(PROSE_NEEDS)].flatMap((m) => refs(m[1]));
  return [...new Set(found)];
}

function rowFrom(cols, cells) {
  const at = (name) => cells[cols.indexOf(name)] ?? '';
  const numbers = refs(at('Issue'));
  if (numbers.length === 0) return null;
  const hasStatus = cols.includes('Status');
  const statusText = hasStatus ? at('Status') : at('Why here');
  const needsCell = at('Needs');
  const needs = hasStatus ? refs(needsCell.replace(/\([^)]*\)/g, '')) : proseNeeds(statusText);
  const needsText = hasStatus ? plain(needsCell) : needs.map((n) => `#${n}`).join(', ');
  return {
    order: plain(cells[0]),
    number: numbers[0],
    numbers,
    work: plain(at('Work')),
    done: isDone(statusText, hasStatus),
    status: hasStatus ? clip(plain(statusText), 60) : statusFromProse(statusText),
    needs,
    needsText: /^(none|-|—)$/i.test(needsText) ? '' : needsText,
  };
}

// One row per issue cell, in file order, so an issue listed in two rows keeps its first.
export function parseQueue(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.startsWith(SECTION));
  if (start === -1) {
    console.warn('docs/PLAN.md has no "### Priority order" section; the Up next queue is empty.');
    return [];
  }
  const rows = [];
  const seen = new Set();
  let cols = null;
  for (let i = start + 1; i < lines.length && !NEXT_HEADING.test(lines[i]); i += 1) {
    const line = lines[i];
    if (!line.startsWith('|')) { cols = null; continue; }
    if (SEPARATOR.test(line)) continue;
    const cells = splitRow(line);
    if (cols === null) { cols = cells; continue; }
    if (!cols.includes('Issue')) continue;
    const row = rowFrom(cols, cells);
    if (row && !row.numbers.every((n) => seen.has(n))) { row.numbers.forEach((n) => seen.add(n)); rows.push(row); }
  }
  return rows;
}

// Why: the first ready row is the agent's next build; closed-but-unmarked rows are drift worth warning about.
export function resolveQueue(rows, { closed, open, v1Open }) {
  const visible = rows.filter((r) => !r.done && !r.numbers.every((n) => closed.has(n)));
  const readyAt = visible.findIndex((r) => r.needs.every((n) => closed.has(n)));
  const items = visible.map((r, n) => {
    const number = r.numbers.find((x) => !closed.has(x)) ?? r.number;
    const issue = open.get(number);
    return {
      position: n + 1,
      order: r.order,
      number,
      title: issue?.title ?? clip(r.work, 90),
      priority: issue?.priority ?? /\b(p[0-3])\b/.exec(r.work)?.[1] ?? null,
      status: r.status,
      needs: r.needsText,
      next: n === readyAt,
    };
  });
  const queued = new Set(rows.flatMap((r) => r.numbers));
  return {
    items,
    notInQueue: v1Open.filter((i) => !queued.has(i.number)),
    closedNotDone: rows.filter((r) => !r.done && r.numbers.every((n) => closed.has(n))),
  };
}
