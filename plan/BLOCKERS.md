# Blockers: what needs Pranamya

Claude Code adds one entry per blocked task. Pranamya does the steps, then tells Claude Code "done T<id>".

Format:

```
## T<id>: <title>
Needed: <what>
Why: <one line>
Steps for Pranamya:
1. ...
2. ...
After this, Claude Code will: <next action>
```
