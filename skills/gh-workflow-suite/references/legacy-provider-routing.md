# Provider routing for legacy commands

This is the executable dispatch contract for the root `full-review.md`,
`issue-pipeline.md`, and `drain-issues-legacy.md`. Apply it to initial launches AND all
fix, plan-rejection, verification-fix, and CI-fix rounds. A role name
such as "coder agent (opus)" names a prompt and model, not a native Task launch.
Do not launch a native Task first and then replay its work through this runner.

## Writers: Claude first, Grok fallback

Resolve the complete installation (commands AND skills), normally
`~/.claude/commands`, or an explicitly configured `CLAUDE_WORKFLOWS_ROOT`.
Verify `skills/gh-workflow-suite/scripts/run_legacy_agent.py` exists before work.
A flattened installation of only the root Markdown files is incomplete: stop
and install the bundled skills directory too; never silently skip the runner.

Write the exact role prompt to a private UTF-8 file using a file-writing tool,
not shell interpolation of issue bodies or model output. Include all prior
instructions, issue/comments, plan/brief paths, worktree, and the expected role
JSON fields. Require a top-level `status` (`success`, `failed`, `plan_rejected`).
Paths containing spaces and quotes remain separate arguments. Use unique private
output paths OUTSIDE the worktree, one per logical role invocation.

```bash
python3 "$WORKFLOW_ROOT/skills/gh-workflow-suite/scripts/run_legacy_agent.py" \
  --role "$ROLE" --model "$ROLE_MODEL" --cwd "$WORKTREE" \
  --prompt "$PROMPT_FILE" --output "$RESULT_FILE" --timeout 1800
```

Effort is always explicit. The runner defaults to `high` for the planner and
`medium` for the coder and fixer, and passes that level to Claude with
`--effort`, so the default of whichever model the alias resolves to never
decides it. Add `--effort <level>` to the call when the command was given
`--plan-effort` or `--code-effort`.

The writer loads the target repository's own configuration: `CLAUDE.md`, hooks
and settings apply to planner, coder and fixer exactly as they do in an
interactive session. A repository's mandatory gates and guard hooks live there,
so a writer must not run without them. MCP servers are not started
(`--strict-mcp-config`); the writer tool list could not call them anyway. For a
repository whose configuration is not trusted, add `--isolated`: the task then
runs with `--safe-mode` and the prompt must carry every rule the writer needs.

- `issue-pipeline`: planner (`--plan-model`, default `fable`), coder and every
  implementation/fix (`--code-model`, default `opus`).
- `drain-issues-legacy`: same per issue, respecting `--max-parallel`; one writer per
  worktree. Wait for each process and consume its result before advancing.
- `full-review`: Phase 3 accepted fix list goes to `--role fixer --model opus`;
  include the test commands and expected JSON. Its Git commit/push step remains
  with the orchestrator after successful fixes and independent local validation.

Claude keeps the role's requested model and receives the prompt on stdin. Grok
receives one literal `-p` argument and its own supported flags; no Claude model
alias/effort/session flags are forwarded. Grok uses its configured model and
does not read the repository's Claude configuration. Planner
and coder prompts retain their existing authority (including commits/PR creation
where expressly instructed); this runner does not silently grant more authority.
It is separate from the Codex skill's bounded, never-commit implementer runner.

Before sending the task, the runner makes one constant availability probe to
Claude using `--safe-mode --tools "" --effort low --permission-mode dontAsk` and no session
persistence in an empty temporary directory. Its explicit input contains no issue,
source code, or role instructions. It
may incur a small model charge in real use; offline tests always mock it. Only
then is the actual task submitted. A probe failure never replays a task.

Fallback happens once on OS launch failures (missing executable/interpreter,
permission denied, invalid executable format), or a complete **probe** CLI error
envelope: nonzero exit, `type=result`, `subtype=success` or `error_during_execution`,
`is_error=true`, and integer `api_error_status` 401/403/429/500/502/503/529.
The installed Claude 2.1.304 result serialization includes `api_error_status`
on the `success` variant even when `is_error=true` (verified by local binary
inspection, without an API call). This covers auth/quota/API rejection only when the CLI provides that machine
field. The proof is that the task was never submitted, not turn counts or cost.
Missing machine evidence, prose such as "quota", and invalid probe output fail
closed. Never synthesize an envelope. Even an identical error returned AFTER
the actual task starts cannot trigger Grok. The Codex skill's older bounded
implementer keeps its existing OS-launch-only fallback; the probe is specific
to this legacy writer runner.

A timeout, signal, malformed result, partial run, or nonzero turn count is an
uncertain outcome: inspect local AND external effects, then stop if they cannot
be established. Never relaunch unchanged work automatically. Output paths are
reserved before execution; reusing one is rejected. This is not an exactly-once
ledger across renamed output files. Keep the result and private `.meta.json`
sidecar (provider, attempts, raw stdout/stderr, exit status) for reconciliation.
Exit codes: 0 success, 10 plan rejected, 11 task failed, 2 setup, 3 process failure,
4 timeout, 5 invalid result/fallback setup failure after a completed attempt.

## Reviewers: existing isolated Claude/Codex gateway, not Grok

Final full review and the existing Codex plan calls remain Codex.
Adherence and basic review judge Claude-written code, so they use
`run_review.py --primary codex` (reviewer vendor differs from the writer); the
configured review model (`--model`: gateway default `opus`; `issue-pipeline` and `drain-issues` pass their `--review-model`, default `fable`) is the read-only Claude
fallback if Codex cannot conclude. Finding triage judges Codex's own findings,
so it uses `run_review.py --primary claude` and falls back to Codex. Explicit
`--codex-only` still bypasses Claude. Do not replace either path with a writer
runner or with unrestricted Grok. The verified Grok interface has no equivalent
of Claude safe-mode plugin/MCP isolation; Grok review is intentionally unsupported.

Follow the invocation in `porting-notes.md` (private prompt/evidence/state/output,
canonical review schema, expected head/base/merge-base, stable gate ID).
The gateway writes the expected SHAs into the frozen prompt's output contract,
so the orchestrator does not need to add them to the evidence. A base branch
that advances after the snapshot no longer invalidates a review; a moved head
still does. Do not reset sticky provider routing to work around SHA mismatches
from an older gateway — upgrade instead. Put the
role-specific criteria and original requirements/plan/diff in that prompt, but
replace legacy custom verdict JSON with the canonical review schema. For triage,
require evidence for each accepted/dismissed finding in the review. Translate
`APPROVED`, `CHANGES_REQUESTED`, `BLOCKED`, `INCONCLUSIVE` to the flow's decisions;
only the orchestrator renders/posts the Implementation Report or PR comments.
Reviewers cannot write reports to the repository, commit, push, or merge.
This keeps each gate cross-vendor without trusting an unrestricted
Grok process as a read-only reviewer. A failed review still blocks progress.

### Adherence adapter contract

The orchestrator collects `gh pr diff` once into private evidence before the
read-only reviewer starts. The reviewer reads that snapshot; it does not run
`gh`, publish comments, or write `.pair/REPORT.md`.

For adherence, require one canonical `acceptance_criteria` entry per claim,
retaining the legacy IDs (`ac1`, `f1`, `t1`, `s1`) and original criterion text.
Use the schema's existing fields only. Prefix each entry's `evidence` with one
of `MATCHED:`, `DIVERGED:`, `MISSING:`, `UNVERIFIABLE:` and follow it with
file/line evidence or the precise missing evidence. `COVERED` permits MATCHED
or a harmless DIVERGED implementation that fulfills the requirement. `PARTIAL`
or `MISSING` means an unmet claim, never harmless divergence. An unverifiable
claim requires an INCONCLUSIVE overall review and holds the workflow.
List unplanned hunks as separate `UNPLANNED: file:line — description` lines in
`architecture_summary`; collapse mechanical noise as the legacy flow requests.

The orchestrator verifies every claim ID is present exactly once and these
status/evidence combinations agree. Missing, duplicate, contradictory, or
unverifiable entries hold the workflow; do not guess a successful verdict.
Render report rows from the criterion and evidence, preserving IDs. Counts are
the number of MATCHED entries, harmless DIVERGED entries, unmet entries, and
UNPLANNED lines respectively. Build `failed_claims` from PARTIAL/MISSING `ac`
and `t` entries (`id`, criterion as `text`, evidence as `why`). These enter the
existing bounded verify/fix cycle. `carry_to_review` contains divergence and
unplanned evidence. PLAN_MET requires no failed claims and no BLOCKED or
INCONCLUSIVE verdict; other blocking findings still stop progress. PLAN_NOT_MET
requires at least one failed claim. A held review is neither verdict and must
not advance. This also prevents incomplete behavioral coverage being treated
as a harmless implementation difference.

For basic review and triage, APPROVED advances; CHANGES_REQUESTED uses the
canonical findings and existing bounded fix loop; BLOCKED/INCONCLUSIVE holds.
Triage must identify each original finding ID in its evidence; omitted or
ambiguous dispositions hold instead of silently dismissing a finding.

## Host limitation

A Claude-hosted slash command needs a functioning host to dispatch any child.
No Markdown command can recover a completely unavailable host. Invoke the
bundled writer runner from another authorized orchestrator (for example Codex)
or use the Codex skill in that case; never claim whole-host failover.
