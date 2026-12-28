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
