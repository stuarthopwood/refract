# Pre-installed items live in the data folder

Status: Accepted. Date: 2026-11-29. Decider: Away Mode, for Stuart (epic #2050 grill, spec FR-303 to FR-317).

Epic #2050 ships commands, skills and hooks with Refract that the developer can edit and disable. A **Pre-installed item** needs a home on disk and a way for the agent (omp) to find it, without changing what a plain `omp` run outside Refract sees.

**Context:**

- A probe on 2026-11-29 showed omp takes skills from the `--config` overlay key `skills.customDirectories` (`skills.ignoredSkills` hides one) and hooks from the repeatable `--hook <path>` flag, so neither needs the agent dir.
- Two `--config` overlays that each set `skills.customDirectories` list only the later overlay's skills: a later overlay replaces an array setting.
- omp fails a throwing `tool_call` hook handler closed, which blocks the tool call, and a throw outside the handler dispatch tears down the Session (`omp://extensions.md` line 461, cited in FR-313).

**Decision:**

- **Refract's data folder, not the agent dir.** One managed-install module owns `<data_dir>/preinstalled/` (`src-tauri/src/lib.rs:32`): `manifest.json` (kind, name, path, bundled content hash, enabled flag), `skills/<name>/SKILL.md` and `hooks/<name>.js`. Nothing is ever written to the agent dir (`PI_CODING_AGENT_DIR` or `~/.omp/agent`), so the developer's own `omp` is unchanged. The fallback of `refract-` prefixed files in the agent dir is not built.
- **Content hash decides overwrite.** On upgrade a file whose hash equals the previous bundled hash is replaced by the new bundle; a file whose hash differs is the developer's edit and is never overwritten. Disabling changes the manifest flag only and never deletes a file. **Reset to default** is the one action that rewrites a default.
- **Skills by union overlay.** Each launch passes a `--config` overlay beside the token guard whose `skills.customDirectories` and `skills.ignoredSkills` are the union of the developer's `config.yml` value and Refract's own (Refract's directory; the disabled pre-installed names). If `config.yml` cannot be read, no skill overlay is passed and a launch warning says so, rather than replacing the developer's list.
- **Hooks by flag.** One `--hook <path>` per enabled hook. The flag is additive, so there is nothing to merge.
- **Commands are prompt macros held in the manifest.** A name, a description and a canned prompt, resolved by `chat.send` before omp's command classification, so a macro needs nothing from omp. Names resolve native, then OMP builtin, then pre-installed, then user; a lower layer never shadows a higher one, and a clash is shown in Settings as text.
- **Bundled hooks are plain JS and fail open.** No import, network call, spawned process, file write or timer; the whole handler sits in `try`/`catch` and returns nothing on error, so a bug in a Refract hook never blocks the agent. A header comment states what it does and why, and Settings shows it as the description. One hook ships, `refract-safe-delete`, on by default and disable-able on its own.
- **Changes apply later, not now.** A command edit applies to the next send. A skill or hook change applies to the next omp launch; a running Session keeps what it started with and Settings says so as text, with no restart prompt.

**Considered options:**

- Write into the agent dir with a `refract-` prefix. Rejected: it changes the developer's own `omp` and can collide with their files, and the probe showed it is not needed.
- An overlay that lists only Refract's skills directory. Rejected: a later overlay replaces the array, which would silently drop the developer's own custom skill directories.
- Ship a handoff-reminder hook. Rejected by the spec (FR-312): only `refract-safe-delete` ships.
- Run developer-authored commands too. Out of scope: #760 stays separate; this epic only lists the developer's own skills and hooks and adds their own prompt macros.

**Consequences:**

- Refract owns a small set of files in its data folder and one manifest; an app upgrade must reconcile bundled content with the developer's edits by hash, which the install module's tests cover.
- The skill overlay reads the developer's `config.yml` on every launch. An unreadable file means no pre-installed skills for that launch, with a visible warning.
- A same-name user skill is reported as a clash, and omp namespaces the provider copy when a custom-directory skill takes the bare name (omp #7190).
- A hook has full in-process power. The no-import rule and its static test are the safeguard for bundled hooks; a hook the developer edits is theirs to answer for.
- [ADR 0010](0010-declarative-extension-ui.md) is not affected. It governs UI an extension describes through `setWidget` data blocks; this record governs files Refract ships and passes to omp at launch. A pre-installed hook draws no UI.
- Revisit this ADR if omp adds a supported way to register an extension directory for one launch, or a hook ordering rule, or if the `--config` overlay starts merging array settings instead of replacing them.
