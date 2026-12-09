import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptFrames, modelRequestsFor, reaperLines, foreignSessions, dataDirMismatch, parseJsonl, wholeSecond, isoZ, reaperReport } from './verify-tauri-2644-real-helpers.mjs';

const wire = (dir, frame, extra = {}) => ({ at: 100, dir, frame, ...extra });
const envelope = (item, trigger) => `<checklist-item checklist="p1" item="${item}" rev="3" action="complete" trigger="${trigger}">\ngo\n</checklist-item>`;

test('promptFrames returns only Refract prompts for the item and trigger, never injected or omp-side frames', () => {
  const lines = [
    wire('refract->omp', { type: 'prompt', message: envelope('i2', 'scheduled'), streamingBehavior: 'steer' }),
    wire('refract->omp', { type: 'prompt', message: envelope('i3', 'scheduled') }),
    wire('refract->omp', { type: 'prompt', message: envelope('i2', 'scheduled') }, { injected: true }),
    wire('omp->refract', { type: 'prompt', message: envelope('i2', 'scheduled') }),
    wire('refract->omp', { type: 'get_state' })
  ];
  const hits = promptFrames(lines, { itemId: 'i2', trigger: 'scheduled' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].frame.streamingBehavior, 'steer');
});

test('promptFrames honours since, so an earlier prompt for the same item is not counted', () => {
  const lines = [{ ...wire('refract->omp', { type: 'prompt', message: envelope('i2', 'scheduled') }), at: 50 }];
  assert.equal(promptFrames(lines, { itemId: 'i2', since: 60 }).length, 0);
  assert.equal(promptFrames(lines, { itemId: 'i2', since: 50 }).length, 1);
});

test('an id that is a prefix of another does not match (item="i1" vs item="i12")', () => {
  const lines = [wire('refract->omp', { type: 'prompt', message: envelope('i12', 'scheduled') })];
  assert.equal(promptFrames(lines, { itemId: 'i1' }).length, 0);
});

test('modelRequestsFor needs both the item and the trigger in a user message', () => {
  const requests = [
    { at: 10, users: ['hello'] },
    { at: 20, users: [envelope('i2', 'runNow')] },
    { at: 30, users: ['x', envelope('i2', 'scheduled')] }
  ];
  assert.deepEqual(modelRequestsFor(requests, 'i2', 'scheduled').map((r) => r.at), [30]);
  assert.deepEqual(modelRequestsFor(requests, 'i2', 'scheduled', 31), []);
});

test('reaperLines keeps only the named Session and parses quiet, watched and the decision', () => {
  const log = [
    'x idle_reaper: session=s1 quiet=true watched=false last_activity_ms=Some(5) limit_ms=300000 now_ms=9 decision=keep',
    'x idle_reaper: session=s10 quiet=false watched=true last_activity_ms=None limit_ms=300000 now_ms=9 decision=keep',
    'unrelated line'
  ].join('\n');
  const lines = reaperLines(log, 's1');
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].quiet, lines[0].watched, lines[0].decision], [true, false, 'keep']);
});

test('reaperReport says so when there are no lines, so a missing log is not read as success', () => {
  assert.match(reaperReport([])[0], /no idle_reaper lines/);
});

test('foreignSessions names every Session the run did not create', () => {
  assert.deepEqual(foreignSessions([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['a', 'c']), ['b']);
});

test('dataDirMismatch flags a different data dir and ignores a log with none', () => {
  assert.equal(dataDirMismatch('refract: data dir C:\\Users\\x\\AppData\\Roaming\\refract-tauri ready', 'C:/Users/x/AppData/Local/Temp/scratch/2644-live/data'), 'C:\\Users\\x\\AppData\\Roaming\\refract-tauri');
  assert.equal(dataDirMismatch('refract: data dir C:/Users/x/AppData/Local/Temp/scratch/2644-live/data ok', 'C:/Users/x/AppData/Local/Temp/scratch/2644-live/data'), null);
  assert.equal(dataDirMismatch('nothing here', 'C:/a'), null);
});

test('parseJsonl skips a half-written last line', () => {
  assert.deepEqual(parseJsonl('{"a":1}\n{"b":'), [{ a: 1 }]);
});

test('wholeSecond rounds up and isoZ drops milliseconds', () => {
  assert.equal(wholeSecond(1001), 2000);
  assert.equal(isoZ(Date.UTC(2026, 0, 2, 3, 4, 5, 678)), '2026-01-02T03:04:05Z');
});
