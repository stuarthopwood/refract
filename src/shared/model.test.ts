// Issue #455 quality-gate remediation (test-reviewer MEDIUM: "table tests for isModelRoleId/
// isCatalogKind covering a known value, '__proto__', '' and a non-string").
import { describe, expect, it } from 'vitest';
import { DEFAULT_SESSION_LIST_COLLAPSE, DEFAULT_SESSION_SORT, SESSION_SORTS, isCatalogKind, isModelRoleId, sessionSortOf } from './model';

describe('isModelRoleId', () => {
  it('accepts every known chat and model-kind role', () => {
    for (const role of ['default', 'smol', 'slow', 'vision', 'plan', 'commit', 'tiny', 'memory', 'task', 'advisor', 'director', 'manager', 'staff', 'image', 'web', 'speech', 'dictation', 'judge']) {
      expect(isModelRoleId(role)).toBe(true);
    }
  });

  it('rejects "__proto__"', () => {
    expect(isModelRoleId('__proto__')).toBe(false);
  });

  it('rejects an empty string', () => {
    expect(isModelRoleId('')).toBe(false);
  });

  it('rejects a non-string value', () => {
    expect(isModelRoleId(42)).toBe(false);
    expect(isModelRoleId(null)).toBe(false);
    expect(isModelRoleId(undefined)).toBe(false);
    expect(isModelRoleId({})).toBe(false);
  });

  it('rejects an unknown role name', () => {
    expect(isModelRoleId('not-a-real-role')).toBe(false);
  });
});

describe('isCatalogKind', () => {
  it('accepts every known catalog kind', () => {
    for (const kind of ['chat', 'tiny', 'image', 'tts', 'stt', 'search', 'judge']) {
      expect(isCatalogKind(kind)).toBe(true);
    }
  });

  it('rejects "__proto__"', () => {
    expect(isCatalogKind('__proto__')).toBe(false);
  });

  it('rejects an empty string', () => {
    expect(isCatalogKind('')).toBe(false);
  });

  it('rejects a non-string value', () => {
    expect(isCatalogKind(42)).toBe(false);
    expect(isCatalogKind(null)).toBe(false);
    expect(isCatalogKind(undefined)).toBe(false);
  });

  it('rejects an unknown kind name', () => {
    expect(isCatalogKind('not-a-real-kind')).toBe(false);
  });
});

describe('DEFAULT_SESSION_LIST_COLLAPSE', () => {
  it('starts every parent expanded, so a fresh install shows the whole tree', () => {
    expect(DEFAULT_SESSION_LIST_COLLAPSE.collapsedParentIds).toEqual([]);
  });
});

describe('sessionSortOf', () => {
  it.each(SESSION_SORTS)('keeps the stored %s order', (sort) => {
    expect(sessionSortOf(sort)).toBe(sort);
  });

  it('reads a value stored before the key existed as Recent', () => {
    expect(sessionSortOf(undefined)).toBe('recent');
    expect(DEFAULT_SESSION_SORT).toBe('recent');
    expect(sessionSortOf(DEFAULT_SESSION_LIST_COLLAPSE.sort)).toBe('recent');
  });

  it('falls back to Recent for an unknown or mistyped value', () => {
    expect(sessionSortOf('oldest')).toBe('recent');
    expect(sessionSortOf(2)).toBe('recent');
    expect(sessionSortOf(null)).toBe('recent');
  });
});
