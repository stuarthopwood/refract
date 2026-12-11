// #1862: the parent collapse state. `environment: 'node'` has no `window`, so the settings bridge is
// a stub on `globalThis`; the store's debounced write runs on fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectGroupOpen } from '../features/sessions/sessionDisplay';
import { DEFAULT_SESSION_LIST_COLLAPSE, SESSION_SORTS } from '../../shared/model';
import { useSessionListStore } from './session-list-store';

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} }),
}));

const setSessionListCollapse = vi.fn(() => Promise.resolve({ ok: true, value: {} }));

beforeEach(() => {
  vi.useFakeTimers();
  setSessionListCollapse.mockClear();
  (globalThis as unknown as { window: unknown }).window = { refract: { settings: { setSessionListCollapse } } };
  useSessionListStore.setState({
    collapsedRepositoryIds: new Set(),
    collapsedParentIds: new Set(),
    archivedOpen: false,
    showHidden: false,
    sort: 'recent',
    query: '',
    searchOverride: null,
    restored: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('parent collapse', () => {
  it('shows every parent expanded by default', () => {
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(true);
  });

  it('collapses on toggle and writes the whole value once the debounce settles', () => {
    useSessionListStore.getState().toggleParent('p');
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(false);
    expect(setSessionListCollapse).not.toHaveBeenCalled();

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledTimes(1);
    expect(setSessionListCollapse).toHaveBeenCalledWith({
      collapsedRepositoryIds: [],
      archivedOpen: false,
      collapsedParentIds: ['p'],
      sort: 'recent',
    });
  });

  it('expands again on a second toggle and persists the empty set', () => {
    const { toggleParent } = useSessionListStore.getState();
    toggleParent('p');
    toggleParent('p');
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(true);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledTimes(1);
    expect(setSessionListCollapse).toHaveBeenCalledWith(expect.objectContaining({ collapsedParentIds: [] }));
  });

  it('restores the saved collapsed parents without writing them back', () => {
    useSessionListStore.getState().restore({ ...DEFAULT_SESSION_LIST_COLLAPSE, collapsedParentIds: ['a', 'b'] });
    const state = useSessionListStore.getState();
    expect(state.isParentOpen('a')).toBe(false);
    expect(state.isParentOpen('c')).toBe(true);
    expect(state.restored).toBe(true);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });

  it('restores from a value that carries no parent field as nothing collapsed', () => {
    const { collapsedParentIds: _omitted, ...legacy } = DEFAULT_SESSION_LIST_COLLAPSE;
    useSessionListStore.getState().restore(legacy as typeof DEFAULT_SESSION_LIST_COLLAPSE);
    expect(useSessionListStore.getState().isParentOpen('a')).toBe(true);
  });

  it('prunes ids with no live child and persists the smaller set', () => {
    useSessionListStore.setState({ collapsedParentIds: new Set(['keep', 'gone']) });
    useSessionListStore.getState().pruneParents(new Set(['keep']));
    expect([...useSessionListStore.getState().collapsedParentIds]).toEqual(['keep']);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledWith(expect.objectContaining({ collapsedParentIds: ['keep'] }));
  });

  it('writes nothing when every collapsed parent still has a live child', () => {
    useSessionListStore.setState({ collapsedParentIds: new Set(['keep']) });
    useSessionListStore.getState().pruneParents(new Set(['keep', 'other']));
    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });
});

describe('a settings file saved before the Conversation list moved into a popover', () => {
  const legacy = { ...DEFAULT_SESSION_LIST_COLLAPSE, collapsedParentIds: ['p'], expandedConversationSessionIds: ['s1'] };

  it('restores normally, keeps no trace of the old field and does not write it back', () => {
    useSessionListStore.getState().restore(legacy);
    const state = useSessionListStore.getState();
    expect(state.restored).toBe(true);
    expect(state.isParentOpen('p')).toBe(false);
    expect(state).not.toHaveProperty('expandedConversationSessionIds');

    useSessionListStore.getState().toggleParent('q');
    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledWith({
      collapsedRepositoryIds: [],
      archivedOpen: false,
      collapsedParentIds: ['p', 'q'],
      sort: 'recent',
    });
  });
});

describe('session sort', () => {
  const savedBeforeTheKeyExisted = { collapsedRepositoryIds: [], archivedOpen: false, collapsedParentIds: [] };

  it('loads a stored state without the sort key as Recent and does not write it back', () => {
    useSessionListStore.setState({ sort: 'name' });
    useSessionListStore.getState().restore(savedBeforeTheKeyExisted);
    expect(useSessionListStore.getState().sort).toBe('recent');
    expect(useSessionListStore.getState().restored).toBe(true);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });

  it.each(SESSION_SORTS)('restores a saved %s order', (sort) => {
    useSessionListStore.getState().restore({ ...savedBeforeTheKeyExisted, sort });
    expect(useSessionListStore.getState().sort).toBe(sort);
  });

  it('loads an unknown stored order as Recent', () => {
    useSessionListStore.getState().restore({ ...savedBeforeTheKeyExisted, sort: 'oldest' as never });
    expect(useSessionListStore.getState().sort).toBe('recent');
  });

  it('saves a chosen order with the rest of the collapse state', () => {
    useSessionListStore.setState({ collapsedRepositoryIds: new Set(['r']), archivedOpen: true });
    useSessionListStore.getState().setSort('status');
    expect(useSessionListStore.getState().sort).toBe('status');

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledTimes(1);
    expect(setSessionListCollapse).toHaveBeenCalledWith({
      collapsedRepositoryIds: ['r'],
      archivedOpen: true,
      collapsedParentIds: [],
      sort: 'status',
    });
  });

  it('writes nothing when the chosen order is already active', () => {
    useSessionListStore.getState().setSort('recent');
    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });

  it('keeps the chosen order while a search is active', () => {
    useSessionListStore.getState().setSort('name');
    useSessionListStore.getState().setQuery('abc');
    useSessionListStore.getState().setQuery('');
    expect(useSessionListStore.getState().sort).toBe('name');
  });
});

describe('parent collapse during a search', () => {
  it('opens every parent while a query is active, even a saved-collapsed one', () => {
    useSessionListStore.setState({ collapsedParentIds: new Set(['p']) });
    useSessionListStore.getState().setQuery('abc');
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(true);
  });

  it('writes a toggle to the override only and leaves the saved set alone', () => {
    useSessionListStore.getState().setQuery('abc');
    useSessionListStore.getState().toggleParent('p');
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(false);
    expect(useSessionListStore.getState().collapsedParentIds.size).toBe(0);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });

  it('drops the override when the query clears, so the saved layout returns unchanged', () => {
    useSessionListStore.setState({ collapsedParentIds: new Set(['p']) });
    useSessionListStore.getState().setQuery('abc');
    useSessionListStore.getState().toggleParent('p');
    useSessionListStore.getState().setQuery('');

    expect(useSessionListStore.getState().searchOverride).toBeNull();
    expect(useSessionListStore.getState().isParentOpen('p')).toBe(false);
  });

  it('leaves parents alone on Collapse all and Expand all, with and without a query', () => {
    useSessionListStore.setState({ collapsedParentIds: new Set(['p']) });
    useSessionListStore.getState().collapseAll(['r'], false);
    useSessionListStore.getState().expandAll(['r'], false);
    expect([...useSessionListStore.getState().collapsedParentIds]).toEqual(['p']);

    useSessionListStore.getState().setQuery('abc');
    useSessionListStore.getState().toggleParent('q');
    useSessionListStore.getState().collapseAll(['r'], false);
    expect(useSessionListStore.getState().isParentOpen('q')).toBe(false);
    useSessionListStore.getState().expandAll(['r'], false);
    expect(useSessionListStore.getState().isParentOpen('q')).toBe(false);
  });
});

describe('Collapse all and Expand all leave a Project they are not given alone (issue #2785, FR-944)', () => {
  it('keeps an empty Project\'s saved choice through Collapse all and Expand all', () => {
    useSessionListStore.setState({ collapsedRepositoryIds: new Set(['empty']) });
    useSessionListStore.getState().collapseAll(['live'], false);
    expect([...useSessionListStore.getState().collapsedRepositoryIds].sort()).toEqual(['empty', 'live']);
    useSessionListStore.getState().expandAll(['live'], false);
    expect([...useSessionListStore.getState().collapsedRepositoryIds]).toEqual(['empty']);
    expect(useSessionListStore.getState().isGroupOpen('empty')).toBe(false);
  });

  it('keeps an empty Project saved as open open through Collapse all', () => {
    useSessionListStore.getState().collapseAll(['live'], false);
    expect(useSessionListStore.getState().isGroupOpen('empty')).toBe(true);
    expect(useSessionListStore.getState().isGroupOpen('live')).toBe(false);
  });

  it('hands the saved choice back through the open rule when the first Session arrives', () => {
    useSessionListStore.setState({ collapsedRepositoryIds: new Set(['p']) });
    const saved = () => useSessionListStore.getState().isGroupOpen('p');
    expect(projectGroupOpen(0, saved())).toBe(false);
    expect(projectGroupOpen(1, saved())).toBe(false);
    useSessionListStore.setState({ collapsedRepositoryIds: new Set() });
    expect(projectGroupOpen(0, saved())).toBe(false);
    expect(projectGroupOpen(1, saved())).toBe(true);
  });

  it('merges Collapse all and Expand all into the search override and keeps a Project not given', () => {
    useSessionListStore.getState().setQuery('abc');
    useSessionListStore.getState().setRepositoryOpen('extra', false);
    useSessionListStore.getState().collapseAll(['live'], false);
    const afterCollapse = useSessionListStore.getState().searchOverride?.repositories;
    expect(afterCollapse?.get('live')).toBe(false);
    expect(afterCollapse?.get('extra')).toBe(false);
    useSessionListStore.getState().expandAll(['live'], false);
    const afterExpand = useSessionListStore.getState().searchOverride?.repositories;
    expect(afterExpand?.get('live')).toBe(true);
    expect(afterExpand?.get('extra')).toBe(false);
    expect(useSessionListStore.getState().collapsedRepositoryIds.size).toBe(0);
  });
});

describe('Show hidden is a filter held in memory (#1850)', () => {
  it('starts off in a fresh store, before any restore or toggle', () => {
    expect(useSessionListStore.getInitialState().showHidden).toBe(false);
  });

  it('keeps the toggle without writing it to disk', () => {
    useSessionListStore.getState().setShowHidden(true);
    expect(useSessionListStore.getState().showHidden).toBe(true);

    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).not.toHaveBeenCalled();
  });

  it('leaves it off after a restore, even from a file saved with it on', () => {
    const legacy = { ...DEFAULT_SESSION_LIST_COLLAPSE, showHidden: true };
    useSessionListStore.getState().restore(legacy);
    expect(useSessionListStore.getState().showHidden).toBe(false);
  });

  it('does not send it when a collapse change is saved', () => {
    useSessionListStore.getState().setShowHidden(true);
    useSessionListStore.getState().toggleParent('p');
    vi.advanceTimersByTime(300);
    expect(setSessionListCollapse).toHaveBeenCalledWith(
      expect.not.objectContaining({ showHidden: expect.anything() }),
    );
  });
});
