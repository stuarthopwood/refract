import { describe, expect, it } from 'vitest';
import { classifyGate, countIdleStarts, sanitizedEnv } from './collab-gate.mjs';

// Shapes recorded from omp 18.22.2 (`ready`, `get_available_commands`, and the answer to an unknown
// `collab_status` command), with the command list trimmed to names that matter here.
const READY = {
  type: 'ready',
  protocolVersion: 1,
  supportedProtocolVersions: [1, 2],
  maxFrameBytes: 1048576,
  maxReassembledFrameBytes: 67108864,
  supportsBashExcludeFromContext: true,
};
const commands = (...names) => ({
  id: 'gate-1',
  type: 'response',
  command: 'get_available_commands',
  success: true,
  data: { commands: names.map((name) => ({ name, description: 'x' })) },
});
const UNKNOWN_COLLAB_STATUS = { id: 'gate-2', type: 'response', command: 'collab_status', success: false, error: 'Unknown command: collab_status' };
const RECORDED_18_22_2 = [READY, commands('security', 'compact', 'shake', 'btw'), UNKNOWN_COLLAB_STATUS];

describe('classifyGate', () => {
  it('is closed for the frames recorded from omp 18.22.2', () => {
    expect(classifyGate(RECORDED_18_22_2)).toEqual({ open: false, found: null });
  });

  it('is closed for no frames at all', () => {
    expect(classifyGate([])).toEqual({ open: false, found: null });
  });

  it('opens on an advertised collab, join or leave slash command, naming it', () => {
    expect(classifyGate([READY, commands('compact', 'collab')])).toEqual({ open: true, found: 'slash command collab' });
    expect(classifyGate([commands('join')]).found).toBe('slash command join');
    expect(classifyGate([commands('/leave')]).found).toBe('slash command /leave');
  });

  it('opens on a synthetic successful RPC command and names it without its payload', () => {
    const open = { id: 'gate-2', type: 'response', command: 'collab_status', success: true, data: { link: 'https://my.omp.sh/r#SECRETSECRETSECRET' } };
    const verdict = classifyGate([READY, commands('compact'), open]);
    expect(verdict).toEqual({ open: true, found: 'rpc command collab_status' });
    expect(JSON.stringify(verdict)).not.toContain('SECRET');
  });

  it('opens on an unprompted collab frame type', () => {
    expect(classifyGate([READY, { type: 'collab_state', access: 'view' }])).toEqual({ open: true, found: 'frame collab_state' });
  });

  it('opens on a ready capability that names collab, as a list or an object', () => {
    expect(classifyGate([{ ...READY, capabilities: ['bash', 'collab'] }]).found).toBe('ready capability collab');
    expect(classifyGate([{ ...READY, capabilities: { collabHost: true } }]).found).toBe('ready capability collabHost');
  });

  it('ignores a failed collab response and collab text inside ordinary frames', () => {
    const chatter = { type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: '/collab view' }] } };
    expect(classifyGate([UNKNOWN_COLLAB_STATUS, chatter]).open).toBe(false);
  });

  it('tolerates malformed frames', () => {
    expect(classifyGate([null, undefined, {}, { type: 'response', data: { commands: [null, {}] } }]).open).toBe(false);
  });
});

describe('countIdleStarts', () => {
  const start = (reason) => ({ type: 'auto_compaction_start', reason });

  it('is zero for the frames recorded from an idle 18.22.2 Session', () => {
    expect(countIdleStarts([READY, { type: 'agent_end' }, { type: 'response', success: true }])).toBe(0);
  });

  it('counts a synthetic idle start', () => {
    expect(countIdleStarts([READY, start('idle')])).toBe(1);
  });

  it('counts only idle starts, not threshold or overflow ones or other frame types', () => {
    const frames = [start('threshold'), start('overflow'), start('idle'), { type: 'auto_compaction_end', reason: 'idle' }, start('idle')];
    expect(countIdleStarts(frames)).toBe(2);
  });

  it('tolerates malformed frames', () => {
    expect(countIdleStarts([null, undefined, {}])).toBe(0);
  });
});

describe('sanitizedEnv', () => {
  it('removes credential-shaped and cloud-provider variables and keeps the rest', () => {
    const env = {
      PATH: '/bin',
      HOME: '/home/x',
      OPENAI_API_KEY: 'a',
      GITHUB_TOKEN: 'b',
      AWS_ACCESS_KEY_ID: 'c',
      AWS_PROFILE: 'd',
      AZURE_CLIENT_ID: 'e',
      GOOGLE_APPLICATION_CREDENTIALS: 'f',
    };
    expect(sanitizedEnv(env)).toEqual({ PATH: '/bin', HOME: '/home/x' });
  });

  it('does not mutate the environment it reads', () => {
    const env = { AWS_REGION: 'eu-west-2' };
    sanitizedEnv(env);
    expect(env).toEqual({ AWS_REGION: 'eu-west-2' });
  });
});
