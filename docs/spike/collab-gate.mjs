// Pure verdicts for the omp bump self-test in collab-rpc-probe.mjs (#1639 T1078, #1701 T1088).
// Both read already-parsed RPC frames and return names only, never frame bodies, so a join link
// or any other secret in a frame cannot reach the printed verdict.

// Deliberately broader than the Rust gate (`collab_gate.rs`): this is a tripwire for an omp bump, so
// it also opens on `join`/`leave` commands and unprompted `collab*` frames, which the app ignores.
const COLLAB_COMMANDS = new Set(["collab", "join", "leave"]);
const hasCollab = (v) => typeof v === "string" && /collab/i.test(v);

/**
 * FR-341: is an omp collab host surface reported over RPC?
 * Open on the first of: a collab/join/leave slash command in a get_available_commands response,
 * a successful response to an RPC command named collab*, an unprompted frame whose type names
 * collab, or a `ready` capability that names collab.
 * @returns {{ open: boolean, found: string | null }}
 */
export function classifyGate(frames) {
  for (const f of frames) {
    if (f?.type === "response" && Array.isArray(f.data?.commands)) {
      const hit = f.data.commands.find((c) => COLLAB_COMMANDS.has(String(c?.name).replace(/^\//, "")));
      if (hit) return { open: true, found: `slash command ${hit.name}` };
    }
    if (f?.type === "response" && f.success === true && hasCollab(f.command)) {
      return { open: true, found: `rpc command ${f.command}` };
    }
    if (f?.type !== "response" && f?.type !== "ready" && hasCollab(f?.type)) {
      return { open: true, found: `frame ${f.type}` };
    }
    if (f?.type === "ready") {
      const caps = f.capabilities;
      const names = Array.isArray(caps) ? caps : caps && typeof caps === "object" ? Object.keys(caps) : [];
      const hit = names.find(hasCollab);
      if (hit) return { open: true, found: `ready capability ${hit}` };
    }
  }
  return { open: false, found: null };
}

/** FR-348: how many idle-maintenance compactions did omp start? */
export function countIdleStarts(frames) {
  return frames.filter((f) => f?.type === "auto_compaction_start" && f.reason === "idle").length;
}

// The probe spawns a real omp, so it must never inherit a developer's credentials.
const CREDENTIAL_NAME = /API_KEY|OAUTH|TOKEN|SECRET|CREDENTIAL|PASSWORD|_PAT\b|AUTH|_KEY\b|^(AWS|AZURE|GOOGLE)_/i;

/** A copy of `env` without credential-shaped variables. */
export function sanitizedEnv(env = process.env) {
  const out = { ...env };
  for (const name of Object.keys(out)) if (CREDENTIAL_NAME.test(name)) delete out[name];
  return out;
}
