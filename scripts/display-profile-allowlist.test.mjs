import { spawnSync } from 'node:child_process';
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

  it('accepts a glare offender for every theme, whatever the pair', () => {
    for (const themeId of Object.keys(themes)) {
      for (const pair of PAIRS) expect(isAccepted(themeId, 'sunlight-glare', pair.name)).toBe(true);
    }
  });

  it('does not accept any non-glare offender that is missing from the list', () => {
    const listed = new Set(ACCEPTED_OFFENDERS.flatMap((group) => group.keys));
    const unaccepted = [...currentOffenderKeys].filter((key) => !key.includes('|sunlight-glare|') && !listed.has(key));
    expect(unaccepted).toEqual([]);
  });

  it('a narrowed --strict run does not call keys outside its themes stale', () => {
    const run = spawnSync(process.execPath, ['scripts/check-display-profiles.mjs', '--strict', '--themes=nord'], { encoding: 'utf8' });
    expect(run.stderr).not.toContain('stale allowlist key');
    expect(run.status).toBe(0);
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
