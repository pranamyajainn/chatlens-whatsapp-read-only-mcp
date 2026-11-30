# The build loop

Repeat until every task in TASKS.md is `[x]` or `[b]`.

1. Read: CLAUDE.md rules, then TASKS.md, PROGRESS.md, BLOCKERS.md, ASSUMPTIONS.md.
2. Pick the first `[ ]` task whose earlier tasks are done or blocked.
3. Write or update the tests for it first, from SPEC.md, SECURITY.md and TESTING.md.
4. Build the smallest code that passes them.
5. Run the whole suite, typecheck and lint. All must pass.
6. Self-review against SPEC.md, SECURITY.md and CLAUDE.md's hard rules. Fix anything off.
7. Mark the task `[x]` in TASKS.md. In PROGRESS.md add: task id, one line on what was built, the commands run and their result.
8. Commit: `T<id>: <what>`. Never commit secrets or real data.
9. Print a two-line status in the conversation: task done, what is next.

## When to block

Mark `[b]` and add an entry to BLOCKERS.md, then move on to the next task, only when:
- it needs Pranamya's login, a credential, money or an account (Cloudflare, Google OAuth, Apple Developer)
- it needs the real WhatsApp app on his Mac
- it needs a product decision the spec doesn't cover and the safe default would be wrong or harmful
- the same failure survives 3 different fix attempts → write what you tried

A BLOCKERS.md entry contains: task id, what is needed, why, exact steps for Pranamya (click by click or command by command), and what you will do after.

## Never

- Never mark `[x]` without evidence.
- Never weaken, skip or delete a test.
- Never touch real chat content (CLAUDE.md rule 5).
- Never deploy, publish or sell.

## Finish

1. Run the full suite, typecheck, lint and `chatlens doctor --fixture` one last time. Print the outputs.
2. Write plan/REPORT.md from plan/REPORT_TEMPLATE.md.
3. Print the report's summary section in the conversation.
4. Log to Notion per CLAUDE.md, or add the row text to REPORT.md.
