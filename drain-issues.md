---
allowed-tools: Read, Bash(git:*), Bash(gh:*), Workflow
argument-hint: [label:filter] [--max-parallel=N] [--dry-run] [--confirm] [--get-all] [--no-merge] [--skip-review] [--basic-review] [--no-plan-review] [--size=small|medium|large] [--max-rounds=N] [--gate=github|local] [--plan-model=M] [--code-model=M] [--review-model=M] [--plan-effort=E] [--code-effort=E] [--selftest]
description: Autonomous issue processor. Analyses the open issues, groups independent ones into waves, then runs them as a Claude Code dynamic workflow - planner (fable) and coder (opus) per issue, Codex review with one full round and rounds that only verify fixes, the repository gate, then merge. This command plans; the workflow script holds the order, the round limit and the stop rules.
---

> **Scope rule (Léo, 2026-12-15):** do strictly what the issue asks. The loop runs unattended (Léo may be asleep): keep fixing, never stop to wait for him, but fix ONLY real production bugs inside the requested scope (BLOCKER/HIGH). Anything that would add guarantees, machinery, hardening, extra tests, or doc/wording refinement is NOTED into one follow-up issue, never implemented in the loop, and never counts as blocking. If a fix would need a design or scope change, do not make it: record it in the PR body under 'Needs Léo' and keep going with the rest. Never re-raise a NOTED item. Tests stay minimal (QA exists); never add CI jobs. Check CI on the first push. The sections below are written to agree with this rule; if one ever seems not to, this rule wins.

# Autonomous Issue Drainer

Your part is the planning: read the backlog, decide which issues can run together, size each one, and hand the plan to the workflow. The workflow script `workflows/drain-issues-run.js` does the rest in the background, one agent per step, and returns one result. You do not plan, code, review or merge anything yourself, and you do not launch agents with the Agent tool for this.

What the script decides, so you never have to: how many issues run at once, that a wave starts only after the one before it, the review round limit and which commit a verification round checks, the single plan revision after a rejected plan, that gates and merges run one at a time, what may merge, and when the drain stops early. What its agents follow: the role prompts in `issue-pipeline.md` and the review, fix and gate phases in `full-review.md`. Those two files stay the source of truth for how each role works.

## Context

Repository:
!`git remote get-url origin`

Current branch:
!`git branch --show-current`

## Options

Arguments: **$ARGUMENTS**

| Option | Default | Effect |
|--------|---------|--------|
| `label:<name>` | (none) | Only issues with this label |
| `--get-all` | off | Include issues assigned to other people |
| `--dry-run` | off | Print the wave plan and stop |
| `--confirm` | off | Print the wave plan and wait for a go-ahead before launching. Without it the drain starts right away |
| `--max-parallel=N` | 2 | Issues in flight at once (1 to 16). The limit is about the machine: every issue runs its tests in its own worktree. Gates and merges always run one at a time |
| `--size=S` | decided per issue | Force `small`, `medium` or `large` for every issue |
| `--no-plan-review` | off | Skip the Codex plan review that large issues get |
| `--max-rounds=N` | 3 | Codex rounds per PR: one full review, the rest verify fixes |
| `--basic-review` | off | Fast diff review instead of the Claude↔Codex loop |
| `--skip-review` | off | Stop after the PRs are open: no review, no gate, no merge |
| `--no-merge` | off | Review and gate, but leave approved PRs open |
| `--gate=github\|local` | from the repository's instructions | Gate policy (`full-review.md` Phase 3.5). The gate itself cannot be turned off |
| `--plan-model=M`, `--code-model=M`, `--review-model=M` | `fable`, `opus`, `fable` | Model aliases for the planner, the coder and fixer, and the triager. Always an alias, never a pinned id |
| `--plan-effort=E`, `--code-effort=E` | `high`, `medium` | Effort of the planner, and of the coder and fixer |
| `--selftest` | off | Launch the workflow with one cheap agent that checks the setup, and stop |

`--plan-review`, `--full-review` and `--no-verify` are accepted and ignored: plan adherence is checked in round 1 of the review.

## Phase 1: Fetch the issues

```bash
gh issue list --state open --json number,title,body,labels,assignees --limit 50   # add --label "<name>" for a label filter
gh api user --jq '.login'
```

Keep unassigned issues and issues assigned to you. Skip issues assigned only to other people unless `--get-all` was passed, and list what you skipped with the assignees.

## Phase 2: Dependencies and sizes

For each issue decide two things.

**What it depends on.** A dependency is a blocking reference: "depends on #X", "blocked by #X", "after #X", "requires #X", "follow-up to #X", "step N of…", or a feature that another open issue introduces. List these in the issue's `depends_on`: the issue is skipped if a dependency does not merge. An umbrella or epic issue (a title with Epic, Umbrella, Tracking or Meta, or a body that is a checklist of other issues) does not block its sub-issues; it goes in the plan only when it has code of its own to write, and otherwise is left out and named in the plan as tracking-only.

**What it collides with.** Two issues that would change the same code should not run together: put one in a later wave, and do not list the other in `depends_on`, because the wave order is enough and it should still run if the other one fails. A file that every PR appends to (a changelog, a list of exports, a route table) is not a collision: keep those issues in the same wave. When the second PR conflicts on such a file at merge time, the workflow rebases it, runs the gate on the new commit and merges.

**Its size.** Use the table in the "Sizing" section of `issue-pipeline.md`: `small` goes straight to a coder, `medium` gets a planner, `large` gets a planner and one Codex plan review. When in doubt, take the larger. `--size` overrides the decision for every issue.

## Phase 3: Wave plan

Wave 1 holds every issue that depends on nothing in the plan and collides with nothing. Each later wave holds the issues whose dependencies and collisions are all in earlier waves. An issue whose dependency is not in the plan and is still open is left out and named.

Print the plan:

```
Wave 1: #12 (small) Fix login timeout · #15 (medium) Add dark mode toggle · #22 (large) Rate limit under threads
Wave 2: #18 (medium) Export archived rows — after #12
Left out: #10 tracking-only · #17 assigned to alice
```

`--dry-run`: stop here. `--confirm`: wait for a go-ahead. Otherwise launch.

## Phase 4: Launch the workflow

Find the commands folder, which is where this file and `workflows/` live (`~/.claude/commands` for a personal install; expand it to an absolute path), and call the **Workflow** tool once:

- `scriptPath`: `<commands folder>/workflows/drain-issues-run.js`
- `args`: a JSON object, passed as an object and not as a string:

```json
{
  "repo": "<owner>/<name>",
  "base": "<default branch>",
  "commands_dir": "<absolute path of the commands folder>",
  "waves": [
    [ { "number": 12, "title": "Fix login timeout", "size": "small", "depends_on": [] } ],
    [ { "number": 18, "title": "Export archived rows", "size": "medium", "depends_on": [12] } ]
  ],
  "options": {
    "max_parallel": 2,
    "merge": true,
    "review": "full",
    "plan_review": true,
    "max_rounds": 3,
    "gate": "auto",
    "models": { "plan": "fable", "code": "opus", "review": "fable" },
    "efforts": { "plan": "high", "code": "medium" }
  }
}
```

Map the flags onto `options`: `--max-parallel=N` → `max_parallel`; `--max-rounds=N` → `max_rounds`; the model and effort flags → `models` and `efforts`; `--no-merge` → `merge: false`; `--basic-review` → `review: "basic"`; `--skip-review` → `review: "skip"`; `--no-plan-review` → `plan_review: false`; `--gate=X` → `gate: "X"`. `--size` is not an option of the script: it sets the `size` of every issue in `waves`. Leave out what was not passed; the script has the defaults above.

For `--selftest`, the args are only `{ "selftest": true, "commands_dir": "<absolute path>" }`. Report what it returns and stop: `ok` is true only when the agent started, the directory is a git repository, both manuals are readable, and `gh` and `codex` answer.

If the tool refuses `scriptPath` because the file is outside the directories this session may read, read the file and pass its text, unchanged, as `script` instead. If it refuses because workflows are turned off or the Workflow tool does not exist in this session, say so and stop: `/drain-issues-legacy` is the version that runs without workflows.

The run is in the background. Say that it started, that `/workflows` shows each issue's steps, and end your turn. Do not poll and do not start the same work another way while it runs.

## Phase 5: Report

When the workflow's result arrives, print the summary from it. Do not re-derive it from GitHub.

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Drain finished            (or: Drain stopped — <result.stopped>)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Issues: N · PRs: N · merged: N · held (gate never ran): N · need attention: N · failed before a PR: N · skipped: N

| Issue | Size | PR | Rounds | Gate | Result |
|-------|------|----|--------|------|--------|
| #12 Fix login timeout | small | #45 | 1 | CI_GREEN (local) @ 1a2b3c4 | MERGED |
| #15 Add dark mode toggle | medium | #46 | 3 | not run | MAX_ITERATIONS_REACHED — <reason> |
| #18 Export archived rows | medium | — | — | — | SKIPPED_DEPENDENCY — depends on #15 |

Needs Léo:
- PR #47: <each needs_leo item>

Follow-up issues opened: #61 (from PR #45)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Results the script can return for an issue: `MERGED`; `APPROVED` (gate green, left open by `--no-merge`); `PR_OPEN` (`--skip-review`); `CI_MISSING` (a required check or gate command never ran: held, never merged); `CI_FAILED`; `BLOCKED` (an item waits under `## Needs Léo` in the PR body); `MAX_ITERATIONS_REACHED` (fixes pushed after the last Codex round are unverified); `INCONCLUSIVE` (the review did not conclude: never treated as approval); `FIX_FAILED`; `MERGE_FAILED` (GitHub refused the merge, or the PR conflicts with the base in a way the rebase step may not resolve by itself); `FAILED` (no PR was opened); `SKIPPED_DEPENDENCY`; `NOT_STARTED` (the drain stopped before its wave).

The drain stops before the next wave in two cases: the gate never ran on any PR of a wave, or at least two issues and more than half of a wave did not get through. Every PR that did not merge carries a comment saying why, and its worktree is kept, because `.pair/` lives only there.

## If the run is interrupted

A stopped or failed run keeps the results of the agents that finished. Relaunch it only when the user asks: call Workflow again with the same `scriptPath` and `args` plus `resumeFromRunId` from the run's summary. Finished steps return their saved results and the rest run. A step that was cut off starts over, and every agent is told to check what an earlier attempt already did before it creates a worktree, opens a PR, comments or merges.

## What to know before leaving it alone

- **Permissions.** The workflow's agents use this session's permission rules. In a mode that asks before commands run, the run pauses at the first prompt and waits. For an unattended drain, start the session in auto mode or with allow rules that cover `git`, `gh`, `codex`, `python3` and the repository's test and gate commands.
- **Usage limit.** In an interactive terminal session with auto-continue on, a run that hits the usage limit waits for the reset and goes on by itself. In `claude -p`, Remote Control or a background session the affected agents fail instead, and the run needs a relaunch.
- **Headless.** `claude -p "/drain-issues"` works, with three additions: `--add-dir <commands folder>` so the session may read the script, `--permission-mode auto` (or allow rules), and `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` in the environment, because `claude -p` otherwise drops background work, the workflow included, ten minutes after its last turn.
- **Force push.** The rebase step is the only place the run force-pushes: `--force-with-lease`, on the PR branch it created, after another PR of the same run merged first.
- **No Grok fallback.** The agents are Claude Code subagents, started by the workflow with a model and an effort each. `run_legacy_agent.py` and its Claude-to-Grok fallback are not part of this path; `/issue-pipeline`, `/full-review` and `/drain-issues-legacy` still use it.
- **Size.** Expect five to eight agents per issue. Claude Code shows a `Large workflow` notice past 25 agents; it is a notice, not a stop.
