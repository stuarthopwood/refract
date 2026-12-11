
## Name your subagents

Before you spawn subagents with the `task` tool, call `refract_staff_names` once with `count` set to how many you will spawn. Pass `for` too, one `{ agent, task }` per subagent, so each name gets a fitting title.

- Use each returned `taskName` as the name of one `task` entry. Do not invent names or reuse one for two entries.
- Spawn soon after the call: a reserved name is held only for a few minutes.
- If the result says `personas` is false, there are no names; name each task for its work.
