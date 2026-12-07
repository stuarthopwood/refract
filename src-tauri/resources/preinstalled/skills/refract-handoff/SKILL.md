---
name: refract-handoff
description: Write HANDOFF.md at the root of the Session's worktree when the developer asks to hand off or wrap up, so the next Session can resume with /readme.
---

# Write a handoff

Use this skill when the developer asks you to hand off, wrap up, or save context before a Session ends. Write one file, `HANDOFF.md`, at the root of the Session's worktree. The agent that reads it with `/readme` starts with none of this conversation, so the file must stand on its own.

## Before you write

1. Run `git status` and `git log --oneline -5` in the worktree, and note the branch name and the last commit.
2. Replace any existing `HANDOFF.md`. Don't append to it, because a stale handoff misleads the next reader.
3. Check each fact you plan to write against the repository or the conversation. Don't write a claim you haven't verified.

## Write these four headings

Use these headings, in this order.

### Goal

State what the work is for in two or three sentences. Name the issue or ticket, the branch, and what "done" looks like.

### Current state

List what is finished, what is in progress, and what is untested. Name the files you changed and the commands you ran, with their results. Say whether the working tree has uncommitted changes.

### Next step

Give one concrete next action that the reader can start without asking a question. If several steps follow it, list them in order, each on its own line.

### Gotchas

List what cost you time or could catch the reader out: failing tests that were already failing, commands that need a flag, paths that resolve unexpectedly, decisions the developer made and the reason for each.

## Style

- Write in plain, direct sentences, in the present tense and the active voice.
- Use relative paths from the worktree root, and put commands and file names in code formatting.
- Keep the file under 100 lines. Link to a file or an issue instead of pasting its contents.
- Don't include secrets, tokens, or personal data.

When you finish, tell the developer where the file is and that `/readme` starts the next Session from it.
