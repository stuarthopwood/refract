# Contract: Personal Agent name and messaging (#2510)

## Name

- Stored as the Personal Agent Session's `name`; written only through `sessions.rename`.
- Valid: after trim, 1 to 40 Unicode characters (`chars()` / code points), no control characters.
- Error codes (Rust and TS share them): `empty`, `too_long`, `control_character`.
- Shared fixtures (both sides assert the same table):

| input | result |
|---|---|
| `"Skippy"` | ok `Skippy` |
| `"  Skippy  "` | ok `Skippy` |
| `"   "` | `empty` |
| 40 x `a` | ok |
| 41 x `a` | `too_long` |
| `"Sk\nippy"` | `control_character` |
| `"Sk\"<&>ippy"` | ok (escaping is the envelope's job, task R04) |

## Setting

- JSON key `personalAgentMessageable` (boolean, default `true`; missing or non-boolean loads `true`).
- IPC `settings.setPersonalAgentMessageable(enabled: boolean)` returns the updated `Settings`; constant `IPC_REQUESTS.SETTINGS_SET_PERSONAL_AGENT_MESSAGEABLE`.

## Tools

`refract_list_sessions` (Project caller, switch on): one extra row

```json
{ "id": "...", "name": "Skippy", "personal": true, "project": null, "status": "idle", "archived": false }
```

(exact `project` and ordering settled by R03 against the existing row builder). Switch off: no such row.
`refract_send_session_message`: target may be the Personal Agent when the switch is on; reasons otherwise unchanged (`not_found`, `session_not_running`, `rate_limited`, `invalid_target`).
Status and lifecycle tools: unchanged, personal always refused.

## Rules lines

| Session | switch on at launch | switch off at launch |
|---|---|---|
| Personal Agent | `Your name is <name>. Other Sessions may message you.` | `Your name is <name>.` |
| Project Session | `<name> is the developer's Personal Agent.` | (none) |

## Refusal copy

`<name> (your Personal Agent) can't be <verb>.` with verb phrases `archived or deleted`, `stopped`, `paused`, `changed with this tool` (final list from R06; same strings in Rust and TS tests).
