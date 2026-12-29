End-to-end check of /issue-pipeline
(plain text on purpose: Markdown files under an installed ~/.claude/commands become slash commands)

The unit tests cover the runners, not the prompts. This folder builds a small
throwaway repository so the pipeline can be run for real without touching a
project that matters. A run makes billed model calls (Fable, Opus, Codex).

```bash
tests/e2e/setup_sandbox.sh          # private repo workflows-sandbox + two issues
cd ~/claude-workflows-e2e/workflows-sandbox
# in Claude Code:
/issue-pipeline 1
/issue-pipeline 2
/full-review <number of the truncate PR that setup printed>
```

The sandbox has a `CLAUDE.md` that says hosted CI is disabled and names
`make preflight` as the gate, so it also exercises the `local` gate policy.

| Issue | Seeded defect | Expected route |
|-------|---------------|----------------|
| 1 | `slugify` leaves leading and trailing hyphens; location given | small: coder only → review |
| 2 | `RateLimiter.allow` races under threads; cause not given | large: planner + Codex plan review → coder → review |
| truncate PR | ready-made PR that breaks three of four acceptance criteria | `/full-review`: round 1 requests changes → fixer → verification round |

`add_review_case.sh` adds the truncate PR to a sandbox that already exists.

What to check on each run:

- The size printed at the start and the route that followed.
- Issue 2: `.pair/PLAN.md` exists and the planner ran the Codex plan review.
- The coder's PR has a failing-first test and passes `make preflight`.
- Round 1 of the review posted an `## Implementation Report` comment (issue 2 only; issue 1 has no plan).
- Later rounds, if any, were verification rounds, and there were at most 3. The pipeline issues may pass in round 1; the truncate PR is the case built to need a second round.
- After a Codex LGTM the gate ran as `local`: a PR comment with the head SHA, `make preflight` and its exit code. A review that ends BLOCKED never reaches the gate.
- The final summary: status, rounds, models and effort.

End-to-end check of /drain-issues

```bash
SKIP_REVIEW_CASE=1 tests/e2e/setup_sandbox.sh workflows-sandbox-drain   # two issues, no ready-made PR
cd ~/claude-workflows-e2e/workflows-sandbox-drain
CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 claude -p "/drain-issues --selftest" \
  --add-dir ~/.claude/commands --permission-mode auto --max-budget-usd 3 --output-format json < /dev/null
CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 claude -p "/drain-issues" \
  --add-dir ~/.claude/commands --permission-mode auto --max-budget-usd 15 --output-format json < /dev/null
```

Real runs so far (2026-12-28, Claude Code 2.1.358), both with every issue MERGED,
one Codex round each, local gate green, 9 agents, 12 minutes, about US$ 7 (Claude
only):

- Run 1 put the issues in two waves over `CHANGELOG.md` (since fixed) and found
  two review drivers writing to the same scratch path (since fixed).
- Run 2 had both issues in one wave. The planner of issue 2 overlapped all of
  issue 1, temporary files were unique, and the base checkout was fast-forwarded.
  Issue 1 merged before the coder of issue 2 started, so nothing conflicted.

Not exercised by either run: two coders or two reviews at once, the queue of gates
and merges under contention, the triager, the fixer, a verification round, and the
rebase step. Two small issues in one wave would cover the first, the second and
the last of these.

What to check on a drain:

- The args the command built: both issues in one wave (both add a changelog line, which is not a collision), issue 1 `small`, issue 2 `large`.
- `/workflows`, or the run's records under `~/.claude/projects/`: one agent per step, planner on `fable`, the rest on `opus`.
- Review drivers of different issues did not write to the same temporary path.
- Gates and merges did not overlap. If the second merge conflicts on `CHANGELOG.md`: a rebase step, a second gate, then the merge.
- No worktree or branch left behind for merged PRs; a held PR keeps its worktree and has a comment that says why.
