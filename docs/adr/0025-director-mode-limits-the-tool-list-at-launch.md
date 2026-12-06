# Director mode limits the tool list at launch

Status: Accepted. Date: 2026-12-04. Decider: Stuart (#2672 grill, epic #2671).

Director mode makes the **Session**'s agent a **Director** that delegates and cannot change anything itself. The limit has to hold even when the model ignores its instructions, so Refract enforces it through the tool list that `omp` is launched with, not through a prompt or an approval policy.

**Decision:**

- A Director launch passes `--tools <allow-list>` to `omp`. The list is built by a pure function in `src-tauri/src/omp/director_tools.rs` (`allow_list(ToolProfile)`), the one place that names the tools. The default list is `read`, `grep`, `glob`, `find`, `ast_grep`, `web_search`, `task`, `wait` and `todo`. `edit`, `write`, `ast_edit`, `bash`, `eval`, `debug` and `lsp` are absent from the model's tool list.
- **Strict** (the global setting `directorStrict`, default off) shrinks the list to `task`, `wait` and `todo`. The Director then has no read tool and sees only what **Staff** report. A change applies from the next Director launch and does not restart a running Director.
- The Refract host tools (`refract_create_session`, `refract_send_session_message`, `refract_checklist`, `refract_ask`, panels) stay registered, Strict included. They arrive over the RPC tool channel ([ADR 0007](0007-agent-tool-channel.md)), not through `--tools`, and the Director needs them to delegate and report.
- **Staff** are OMP subagents started with `task`, and keep `edit`, `write` and `bash`. The Director's limit does not reach them.
- The launch never passes `--no-tools`, which also strips Staff of their tools. MCP tools are not limited by `--tools`, so a Director launch also writes a per-launch `--config` overlay that denies each MCP tool name by exact name, except names the developer listed in the setting `directorMcpAllow`.
- Switching into or out of Director mode with a live process restarts `omp` once after the turn settles, because the tool list is a launch argument. A hidden Director instruction on each prompt steers the model; it is not the limit.
- If the list or the overlay cannot be applied, the launch fails with the reason and starts no process, as a plan launch without its overlay does.

**Probe result (T1720, `omp` 19.4.1, [FINDINGS](../spike/FINDINGS.md) items 68 and 69, 2026-12-04):**

- `--tools read,grep,task,wait,todo` gave exactly those built-ins plus the host tool and omp's always-on `learn`, `manage_skill` and `report_issue`. No `edit`, `write`, `bash`, `eval`, `ast_edit`, `lsp` or `debug`. The host tool was callable. Strict (`--tools task,wait,todo`) behaved the same.
- A `task` subagent started under that launch still had `read`, `bash`, `edit`, `eval`, `glob`, `grep`, `find`, `task`, `wait`, `web_search` and `write`, and used `write`, `edit` and `bash`.
- `--no-tools` kept MCP tools out but left the `task` subagent with no tools at all. An exact-name `tools.approval.<tool>: deny` overlay blocked an MCP call from the Director and from its subagent without affecting `write`; a wildcard key is ignored.
- `omp config set modelRoles '<json>'` accepts `director`, `manager` and `staff`. The single-key form `modelRoles.<role>` is rejected for every role, so Refract keeps writing the whole record.

**Considered options:**

- A prompt-only Director. Rejected: the model can ignore it.
- Plan mode's approval overlay ([ADR 0015](0015-plan-mode-is-an-approval-policy.md)). Rejected: a denied `task` would block delegation, `bash` cannot be told from a file change by name, and under a prompt tier the Director could still be approved into editing.
- `--no-tools`. Rejected: Staff lose their tools too (breaks the delegation model).
- A wildcard approval key for MCP tools. Rejected: omp ignores it.

**Consequences:**

- The Director cannot edit or run commands, whatever the developer approves. Tests assert on the mutating built-ins being absent, not on an exact list, because omp adds `learn`, `manage_skill` and `report_issue` to any `--tools` launch. The first two write only managed skills under the agent folder.
- The MCP deny keys name tools Refract knows at launch, so an MCP tool added later is not denied until the next Director launch.
- A new omp built-in that can change files needs the allow-list re-checked; an allow-list defaults to excluding it, which is the reason for choosing one over a deny-list.
- Managers (#2673) add one variant to `ToolProfile` and reuse the launch path.

## Addendum: Managers are child Sessions (#2673, FR-700 to FR-719)

Date: 2026-12-04. Decider: Stuart (#2673 grill, epic #2671). Probe: T1751, `omp` 19.4.1, [FINDINGS](../spike/FINDINGS.md) item 72.

- **Child Session.** A **Manager** is an ordinary child **Session** made by `refract_create_session` with `manager: true`. It has its own Worktree and branch and its own **Staff**. The registry row records `manager: true` (serde default `false`), and the launch profile follows the row, so a restart keeps it. Only a Director may create one, and only while **Use Managers** is on.
- **Depth and limits.** The existing limits apply unchanged: 4 live children per parent and 6 live Sessions per Project, so a Director holds at most four live Managers. A Manager cannot create Sessions: `refract_create_session` from a Manager row is refused with `manager_cannot_create`, in Rust, never by prompt. The tree is Director, Managers, Staff, with Staff as `task` subagents rather than Sessions.
- **Tool profile.** A Manager launches with `ToolProfile::Manager`, the variant this ADR reserved. Its list equals the non-strict Director list, so a Manager delegates to Staff and cannot edit or run commands itself. Staff keep their write tools. The probe confirmed the list and that a `task` subagent still edits.
- **No ask.** `refract_ask` is left out of a Manager's host tools, and a call by name is refused with `manager_cannot_ask`. Tool approval cards still reach the developer.
- **Side-question composer.** A Manager's composer sends only side questions (`/btw`), never a steer or a turn. The developer instructs a Manager through **Tell the Director**, which sends the text to the Director, not to the Manager.
- **Not a Director.** A Manager cannot enter Director mode.
