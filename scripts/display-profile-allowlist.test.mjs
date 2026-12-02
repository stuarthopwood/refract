import { describe, expect, it } from 'vitest';
import { ACCEPTED_OFFENDERS, isAccepted, offenderKey } from './display-profile-allowlist.mjs';
import { PROFILES } from './display-profiles.mjs';
import { PAIRS, offendersUnderProfile } from './display-profile-pairs.mjs';
import { themes } from './theme-tokens.mjs';

const currentOffenderKeys = new Set();
for (const [themeId, props] of Object.entries(themes)) {
  for (const profile of PROFILES) {
    for (const pair of offendersUnderProfile(themeId, props, profile)) {
      currentOffenderKeys.add(offenderKey(themeId, profile.id, pair.name));
    }
  }
}

describe('display-profile allowlist', () => {
  it('accepts every sunlight glare offender wholesale', () => {
    expect(isAccepted('nord', 'sunlight-glare', 'card vs canvas')).toBe(true);
  });

  it('does not accept an unlisted pair under a non-glare profile', () => {
    expect(isAccepted('dark', 'tn-washout', 'card vs canvas')).toBe(false);
  });

  it('lists only pairs that still miss their threshold, so a fixed offender leaves the list', () => {
    const stale = ACCEPTED_OFFENDERS.flatMap((group) => group.keys).filter((key) => !currentOffenderKeys.has(key));
    expect(stale).toEqual([]);
  });

  it('names a known pair in every key', () => {
    const names = new Set(PAIRS.map((pair) => pair.name));
    const unknown = ACCEPTED_OFFENDERS.flatMap((group) => group.keys).filter((key) => !names.has(key.split('|')[2]));
    expect(unknown).toEqual([]);
  });
});
