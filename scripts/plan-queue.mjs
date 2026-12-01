// Reads the "Priority order" queue tables of docs/PLAN.md and resolves them against live GitHub state.
// The queue is the agent's work order: the first row whose Needs are all closed is what to build next.

const SECTION = '### Priority order';
const NEXT_HEADING = /^#{1,3} /;
const SEPARATOR = /^\|[\s:|-]+\|$/;

// Marker forms seen in PLAN.md: **Done**, `done`, or "done" opening a clause. "PR pending" means still open.
const DONE = /(?:\*\*|`)done\b|(?:^|[;.]\s+)done\b/i;
const NOT_SHIPPED = /pending|PR open|in review/i;
const PROSE_NEEDS = /\b(?:needs|depends on|blocked by)\s+(#\d+(?:(?:\s*,\s*|\s+and\s+|\s*[/+]\s*)#\d+)*)/gi;

const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const plain = (s) => s.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const refs = (s) => [...s.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

export const isDone = (text) => DONE.test(text) && !NOT_SHIPPED.test(text);

// Four-column tables carry no Status column, so the status is read off the free-text "Why here" cell.
function statusFromProse(text) {
  if (isDone(text)) return 'done';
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
  const issue = /#(\d+)/.exec(at('Issue'));
  if (!issue) return null;
  const hasStatus = cols.includes('Status');
  const statusText = hasStatus ? at('Status') : at('Why here');
  const needsCell = at('Needs');
  const needs = hasStatus ? refs(needsCell.replace(/\([^)]*\)/g, '')) : proseNeeds(statusText);
  const needsText = hasStatus ? plain(needsCell) : needs.map((n) => `#${n}`).join(', ');
  return {
    order: plain(cells[0]),
    number: Number(issue[1]),
    work: plain(at('Work')),
    done: isDone(statusText),
    status: hasStatus ? clip(plain(statusText), 60) : statusFromProse(statusText),
    needs,
    needsText: /^(none|-|—)$/i.test(needsText) ? '' : needsText,
  };
}

// Rows of every table with an Issue column under "### Priority order", in file order; one row per issue.
export function parseQueue(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.startsWith(SECTION));
  const rows = [];
  const seen = new Set();
  let cols = null;
  for (let i = start + 1; start !== -1 && i < lines.length && !NEXT_HEADING.test(lines[i]); i += 1) {
    const line = lines[i];
    if (!line.startsWith('|')) { cols = null; continue; }
    if (SEPARATOR.test(line)) continue;
    const cells = splitRow(line);
    if (cols === null) { cols = cells; continue; }
    if (!cols.includes('Issue')) continue;
    const row = rowFrom(cols, cells);
    if (row && !seen.has(row.number)) { seen.add(row.number); rows.push(row); }
  }
  return rows;
}

// Drops done and closed rows, flags the first one ready to build, and finds drift against GitHub.
export function resolveQueue(rows, { closed, open, v1Open }) {
  const visible = rows.filter((r) => !r.done && !closed.has(r.number));
  const readyAt = visible.findIndex((r) => r.needs.every((n) => closed.has(n)));
  const items = visible.map((r, n) => {
    const issue = open.get(r.number);
    return {
      position: n + 1,
      order: r.order,
      number: r.number,
      title: issue?.title ?? clip(r.work, 90),
      priority: issue?.priority ?? /\b(p[0-3])\b/.exec(r.work)?.[1] ?? null,
      status: r.status,
      needs: r.needsText,
      next: n === readyAt,
    };
  });
  const queued = new Set(rows.map((r) => r.number));
  return {
    items,
    notInQueue: v1Open.filter((i) => !queued.has(i.number)),
    closedNotDone: rows.filter((r) => !r.done && closed.has(r.number)),
  };
}
