# Start prompt

Paste the block below into Claude Code, in this folder, with auto mode on.

```text
/goal Build ChatLens exactly as this folder specifies. Read CLAUDE.md first and follow it every turn, then work through plan/TASKS.md using the loop in plan/LOOP.md. The goal is met only when all of these are shown in this conversation: (1) every task in plan/TASKS.md is either checked [x] with evidence in plan/PROGRESS.md, or marked [b] with an exact ask for Pranamya in plan/BLOCKERS.md because it truly needs him (a login, a credential, a decision, or the real WhatsApp app); (2) the full test suite runs and exits 0, and its final output is printed here; (3) typecheck and lint pass, with output printed here; (4) `chatlens doctor --fixture` passes, with output printed here; (5) the tests that prove read-only behaviour pass: no tool can send, edit or delete anything, WhatsApp's files are never opened for writing, and chats not on the allowlist never appear in any output; (6) plan/REPORT.md is written from plan/REPORT_TEMPLATE.md and its summary is printed here. Never weaken, skip or delete a test to meet this. Never touch real chat content. If not met after 150 turns, stop, write plan/REPORT.md anyway with what is left, and print its summary.
```

## If /goal is not available

Paste this instead, and type "continue" whenever it stops:

```text
Read CLAUDE.md and follow it. Then start the loop in plan/LOOP.md and keep going task by task until plan/TASKS.md is done or blocked. Write plan/REPORT.md at the end.
```

## To check on it

- `/goal` with nothing after it → shows the goal, turns used, tokens spent.
- Open `plan/PROGRESS.md` → what is done, with proof.
- Open `plan/BLOCKERS.md` → what needs you.
