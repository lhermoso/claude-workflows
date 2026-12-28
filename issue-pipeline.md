---
allowed-tools: Write, Bash(python3:*), Bash(git:*), Bash(gh:*), Bash(grep:*), Bash(find:*), Bash(cat:*), Bash(npm:*), Bash(cargo:*), Bash(pnpm:*), Task
argument-hint: <issue-description OR issue-number> [--size=small|medium|large] [--no-plan-review] [--basic-review] [--max-rounds=N] [--gate=github|local] [--plan-model=M] [--code-model=M] [--review-model=M] [--plan-effort=E] [--code-effort=E]
description: Full pipeline: create issue (if needed), size it, plan it (medium and large; one Codex plan review on large), fix it, create PR, Claude↔Codex review (one full round with requirements + plan + diff, four gates including plan adherence, BLOCKER/HIGH/MEDIUM/LOW, then rounds that only verify fixes), then the repository gate must be green. Planner and finding triager run on the fable alias, the coder on the opus alias — always the latest model of each family, never a pinned id. Use --size / --no-plan-review / --basic-review to change the route.
---

> **Scope rule (Léo, 2026-12-15):** do strictly what the issue asks. The loop runs unattended (Léo may be asleep): keep fixing, never stop to wait for him, but fix ONLY real production bugs inside the requested scope (BLOCKER/HIGH). Anything that would add guarantees, machinery, hardening, extra tests, or doc/wording refinement is NOTED into one follow-up issue, never implemented in the loop, and never counts as blocking. If a fix would need a design or scope change, do not make it: record it in the PR body under 'Needs Léo' and keep going with the rest. Never re-raise a NOTED item. Tests stay minimal (QA exists); never add CI jobs. Check CI on the first push. The sections below are written to agree with this rule; if one ever seems not to, this rule wins.

# Issue Pipeline - Automated Flow

## Mandatory provider dispatch

Read [skills/gh-workflow-suite/references/legacy-provider-routing.md](skills/gh-workflow-suite/references/legacy-provider-routing.md) before launching any role. Every planner/coder/fixer below
runs through `skills/gh-workflow-suite/scripts/run_legacy_agent.py`, Claude first
and Grok only on proven pre-execution unavailability. Native writer Task launches
and identical-launch retries are replaced by that runner, including repair
and CI-fix rounds. All reviewer roles use the existing isolated
Claude/Codex paths described there; final Codex review stays Codex. Never use the
writer runner for a reviewer. Preserve explicit `--codex-only` when requested.
Reviewer labels below always mean the isolated `run_review.py` gateway with the
canonical schema and frozen SHA evidence, never native Task: `--primary codex`
for plan adherence and basic review (the reviewer vendor differs from the
Claude writer), `--primary claude` only for triaging Codex findings; the
configured review model is the Claude fallback. Report/comment writes belong to the orchestrator. Legacy report JSON is
rendered from that canonical review after validation, not requested from the
provider. Final full-review Codex calls keep their existing path.


## Context

Current repository:
!`git remote get-url origin`

Current branch:
!`git branch --show-current`

Recent issues:
!`gh issue list --limit 5`

---

## Workflow Mode Detection

Based on input: **$ARGUMENTS**

Determine the mode:
- If input is a **number only** (e.g., "42") → Fix existing issue #42
- If input is **text description** → Create new issue first, then fix it

**Quality gates:**

| Gate | Default | Change it with |
|------|---------|----------------|
| Plan (planner writes `.pair/PLAN.md` before coding) | medium and large issues | `--size` |
| Plan Review (one Codex pass, before coding) | large issues | `--size=large` forces it, `--no-plan-review` skips it |
| Plan adherence (is the code what the plan said?) | checked in round 1 of the review; posted on the PR as the Implementation Report | — |
| Claude↔Codex review on the PR | ON: one full round, then rounds that only verify fixes, 3 in total | `--max-rounds=N`; `--basic-review` falls back to a fast diff review |
| CI gate (the repository's gate green on the final SHA before the PR counts as approved: required GitHub checks, or its declared local gate commands) | ON | none — the gate is never waived by this pipeline; `--gate=github\|local` only picks the policy |

The legacy `--plan-review` / `--full-review` / `--no-verify` flags are accepted and ignored.

---

## Sizing

Decide the size from the issue body and comments before launching any agent, print it with a one-line reason, and follow that route. `--size=small|medium|large` overrides the decision.

| Size | When | Route |
|------|------|-------|
| **small** | The issue names a concrete, local change: copy, configuration, styling, a bug whose location is already known, one component. No risky surface. | Coder works straight from the issue → review |
| **medium** | Everything that is neither small nor large. | Planner → coder → review |
| **large** | Touches a risky surface (payments or purchases, authentication or permissions, migrations or data deletion, concurrency, security, store or release compliance), spans several components, or the root cause is unclear. | Planner + one Codex plan review → coder → review |

When in doubt between two sizes, take the larger. A coder that finds a small issue is not small returns `plan_rejected`, and the pipeline reruns it as medium. `--size=large` is the old default route for every issue.

---

## Model Routing (applies to every Claude-side agent in this pipeline)

| Role | Covers | Model | Fallback |
|------|--------|-------|----------|
| **Planner** | root-cause investigation, writing and revising `.pair/PLAN.md`, running the single Codex plan review and absorbing its findings | `fable` (alias → latest Fable) | — |
| **Reviewer (Codex-primary)** | basic diff review (`--basic-review`) — Claude wrote the code, so Codex judges it | Codex default model via `run_review.py --primary codex` | `fable` (read-only Claude) |
| **Triager** | triaging Codex `BLOCKER`/`HIGH` findings, merge decision | `fable` (alias → latest Fable) via `run_review.py --primary claude` | Codex |
| **Coder** | failing test, implementation, lint/test runs, CHANGELOG, commits, PR creation, applying accepted review fixes | `opus` (alias → latest Opus) | — |

Overrides: `--plan-model=M`, `--code-model=M`, `--review-model=M` (`fable\|opus\|sonnet\|haiku`). Defaults: plan and review `fable`, code `opus`.

Effort: the writer runner always states it — `high` for the planner, `medium` for the coder and fixer. `--plan-effort=E` and `--code-effort=E` (`low\|medium\|high\|xhigh\|max`) override it; pass the value to the runner as `--effort E`.

Rules:

1. **Every writer runner launch passes an explicit `--model`.** Never inherit the session model; reviewer models follow the isolated gateway. Writers run with the repository's `CLAUDE.md`, hooks and settings loaded; where those rules and a plan disagree, the repository's rules win and the coder returns `plan_rejected`.
2. **Provider fallback:** use the mandatory dispatch contract above. Claude remains primary; never retry an identical failed launch or downgrade a model. Grok is tried only when non-execution is proven.
3. **Coders do not replan.** On a medium or large issue the coder receives a finished `.pair/PLAN.md`; its diagnosis and acceptance criteria are the contract. If it concludes the plan is wrong, it stops and returns `plan_rejected` with evidence — the planner (fable) revises, then the coder resumes. On a small issue there is no planner: the coder investigates and implements, and returns `plan_rejected` if the change turns out not to be small.
4. **Reviewers never write code.** A reviewer emits verdicts and a precise fix list; a coder applies it.
5. **Codex is unchanged** — external adversarial reviewer on its own default model. Never pass `--model` / `-c model=...` to Codex.
6. **Writers wait for Codex in the same run.** A role process (planner, coder, fixer) calls `codex exec` as a blocking Bash call with `timeout: 600000`, the foreground ceiling. A call that outlives it moves to the background and Claude Code notifies the process when it exits; in a `claude -p` writer that leaves 10 more minutes. Wait for that notification and read the output file. Never return the role JSON while Codex is still running, and never treat missing output as approval.
7. **Never invoke `codex exec review` — it has returned clean reviews where the same prompt through `codex exec` found real defects.** Every Codex call in this pipeline uses plain `codex exec - -s <mode> --ephemeral --json` with the prompt on stdin: `read-only` for the plan review, `workspace-write` with a writable `TMPDIR` for the code review so Codex can run the test suite. `full-review.md` Phase 1 has the evidence and the exact command form.
8. **The code reviewer receives THREE inputs in round 1:** (1) original requirements — issue body + comments + PR description; (2) the implementation plan — `<worktree>/.pair/PLAN.md`, when the issue had a planner; (3) the diff (`HEAD` vs `origin/<base>`). `$REVIEW_PROMPT` is **always** the round 1 template from `~/.claude/commands/full-review.md`, assembled with those inputs, and later rounds use its verification template. Never send a bare word (`review`) or a diff-only prompt — a reviewer without the plan cannot check adherence, and a reviewer without the issue cannot check requirements. Severity is `BLOCKER` / `HIGH` / `MEDIUM` / `LOW` with axis tags `[CORRECTNESS]` / `[AC]` / `[ARCH]` / `[SECURITY]` / `[CI]`; only BLOCKER and HIGH block. Codex proposes, the triager decides, the coder applies. Codex never edits.
9. **CI is a gate, not a report.** Codex LGTM alone is not approval. After the last review iteration, `/full-review` Phase 3.5 applies the repository's gate policy on the final SHA. `github` (default): every required status context is green. `local`: only for a repository whose own instructions say hosted CI is disabled and name the gate commands (or with `--gate=local`); the orchestrator runs those commands on the exact final SHA and posts the evidence. `CI_FAILED` goes back to the coder as a `[BLOCKER][CI]` finding and re-enters the review loop. `CI_MISSING` (a required check or gate command that never ran) is missing evidence, never a pass: the pipeline reports it and stops. A coder's or Codex's own test run never substitutes for either policy. Branch protection is never changed by this pipeline.
10. **Always aliases, never pinned ids.** Every model reference in this workflow is an alias (`fable`, `opus`, `sonnet`, `haiku`) that Claude Code resolves to the latest model of that family at launch time. Never write a full model id (a `claude-<family>-<version>` string) in a runner launch, a flag default, or these docs — a pinned id silently freezes the pipeline on an old model when the family moves. Aliases are also what the `--*-model=M` overrides accept.
---

## Mode A: Fix Existing Issue

If input is an issue number:

1. **Skip to fixing** - Issue already exists
2. Proceed directly to Issue Context below

---

## Mode B: Create + Fix New Issue

If input is a description:

### Quick Issue Creation (Streamlined)

Create the issue directly. Write one to three acceptance criteria that state the observable behavior the description asks for. Do not use generic items such as "implementation complete" or "tests pass": the review checks the PR against these criteria.

```bash
# Determine type from description keywords
# - Contains "bug", "broken", "error", "fail" → bug
# - Contains "add", "new", "implement" → feature
# - Otherwise → enhancement

gh issue create \
  --title "[Type] $ARGUMENTS" \
  --body "## Description

$ARGUMENTS

## Acceptance Criteria

- [ ] <observable behavior 1>
- [ ] <observable behavior 2, if any>

---
"
```

**Capture the issue number from output for next phase.**

---

## Issue Context

Collect the issue once. Every later phase uses `$ISSUE_CONTEXT`, and the sizing decision is made from it.

```bash
ISSUE_CONTEXT=$(gh issue view <number> --json number,title,body,labels,comments --jq '
  "Issue #" + (.number|tostring) + ": " + .title + "\n\n" + .body +
  if (.comments | length) > 0 then
    "\n\nComments:\n" + (.comments | map("- " + .body) | join("\n"))
  else "" end
')
```

---

## Plan Phase (medium and large issues — Planner Subagent, model: `fable`)

Skip this phase for a small issue. Launch a dedicated **planner** agent. It investigates and produces the plan; it writes no production code. Include the `PLAN REVIEW` block of the prompt only for a large issue without `--no-plan-review`; otherwise leave the block out and the planner returns `plan_review: "skipped"`.

```
Run `run_legacy_agent.py --role planner --model fable` with the following prompt file:

"Plan the fix for GitHub issue #<number> in this repository. You are the PLANNER — do not implement, do not commit, do not open a PR. Your deliverable is the plan.

Instructions:
1. Detect default branch: git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@' | grep . || echo 'main'
2. Create a git worktree from origin/<default-branch>
3. Fetch the full issue including all comments: `gh issue view <number> --json number,title,body,labels,comments`
   Read the issue body AND all comments — comments often contain reproduction steps, clarifications, or constraints that are critical to the correct solution.
4. Investigate the codebase to find ROOT CAUSE — do NOT accept surface-level fixes (z-index hacks, retry loops, overflow-hidden). Ask 'why does this happen?' until you reach the actual cause.
5. Specify the failing test that reproduces the bug (exact path + assertion). The coder writes it; you specify it.
6. Create implementation plan in `.pair/PLAN.md` at worktree root. Use these EXACT sections — Codex review depends on this structure:

   ```markdown
   ## Diagnosis
   - Root cause (mechanism, not symptom)
   - Confirmed by: <file>:<line> references for each claim
   - Observability traps (states that look healthy but aren't)

   ## Proposed Fix
   - High-level approach
   - Why this and not <alternative-1>, <alternative-2>

   ## Files & Line Numbers
   - <path>:<line> — what changes, why

   ## Side-Effects Trace
   - For each modified function: who else calls it, what assumptions break
   - For each new code path: what existing tests cover it, what doesn't
   - For each shared mutable state touched: concurrency / dedup / cache invariants

   ## Acceptance Criteria
   - [ ] specific, measurable checkboxes

   ## Test Plan
   - Failing test to write first (path + assertion)
   - Regression surface (which existing tests must still pass)

   ## What I Am Most Likely Wrong About
   - One paragraph naming the weakest assumption in this plan.
     Codex reviews this paragraph FIRST. Be honest — overconfidence here hides bugs.
   ```

   The `Side-Effects Trace` section is non-negotiable. Without it, plan review catches diagnosis errors but misses fix-breaks-something-else errors (the highest-value class of bug Codex catches).

   If this prompt has a PLAN REVIEW block below, run that single-pass review after writing `.pair/PLAN.md`, before handing off. If it has none, hand off the plan as written.
7. Write a CONTEXT BRIEF to `.pair/CONTEXT.md` at worktree root. It is the coder's starting point, so it does not have to rediscover what you already found. Use these sections:

   ```markdown
   ## Files Read (and what matters in each)
   - <path> — <what it does; the specific region that matters>: lines <a>-<b>

   ## Key Symbols
   - <symbol> — <path>:<line> — real signature, and who calls it

   ## Entry Points
   - Where execution starts for the affected path, in call order

   ## Conventions Observed
   - Test framework, how tests are named and located here
   - Error handling / logging / config idioms this repo actually uses

   ## Commands
   - Run tests: <exact command> · Run one test: <exact command>
   - Lint/typecheck: <exact command> · Build (if needed): <exact command>

   ## Dead Ends
   - Files or approaches investigated and ruled out — so the coder doesn't repeat the search

   ## Not Yet Read
   - Relevant things you did NOT open, so the coder knows the brief's edges
   ```

   Write it for an agent with ZERO prior context on this repo. Quote real signatures and line numbers instead of describing them — a vague brief just moves the re-exploration downstream and buys nothing.
8. Do NOT implement, commit, or open a PR — a separate coder agent does that from your plan.
9. Do NOT remove the worktree. The coder and the review both need it.
10. Return the absolute worktree path, the plan path, the context-brief path, the plan-review outcome, and any unresolved `[BUG]` items as JSON:
   {"issue": <n>, "worktree": "<abs path>", "plan": "<abs path>", "context_brief": "<abs path>", "plan_review": "reviewed|skipped|unavailable", "unresolved": ["..."], "status": "success|failed", "error": "..."}

PLAN REVIEW (large issues only):

Goal: ONE adversarial Codex pass over the finished plan, checked against the **actual code in the worktree** — not just plan-shape correctness. Codex reviews once, you absorb the findings into `.pair/PLAN.md`, then the coder starts. There is NO re-review round: the revised plan is final.

**Bookkeeping:**
- Run Codex from the worktree root so it reads real files.
- Write the Codex output to `.pair/REVIEW.md` under a `## Codex Plan Review` header.
- **Wait for Codex in this run.** Call it as a blocking Bash call with `timeout: 600000`. Normal runtime is 3–10 min. If the call outlives the timeout it moves to the background and you are notified when it exits: wait for that, then read the output. Do not return your JSON while it is still running.
- Always pipe the prompt via stdin (per CLAUDE.md — large prompts as positional args silently hang).
- Capture stderr — empty stdout ≠ approval. Retry ONCE on empty output; if the second attempt is also empty, log a warning, set `plan_review: "unavailable"`, and hand the unreviewed plan to the coder.

```bash
CODEX_ERR=$(mktemp -t codex-err-XXXX.log)
PLAN=$(cat .pair/PLAN.md)

REVIEW_PROMPT="You are reviewing an implementation plan against the actual code in this repo. Cover the diagnosis AND the proposed fix in this single pass — there will be no second round.

ISSUE:
$ISSUE_CONTEXT

PLAN:
$PLAN

YOUR TASK:

A. DIAGNOSIS
1. Read the 'What I Am Most Likely Wrong About' paragraph FIRST. Take it seriously.
2. For EVERY <file>:<line> reference in the Diagnosis section, read the file and verify the claim.
3. Identify symptoms misread as root cause.
4. Identify observability traps the plan missed (states that look healthy but aren't).

B. FIX IMPACT
5. For every function the plan modifies, find all call sites. What assumptions break for callers not listed in the plan?
6. For every new code path, identify shared mutable state, dedup keys, cache entries, locks. Find asymmetries (e.g. set-membership check on read but not on write, or vice versa).
7. For every helper the plan reuses, check whether that helper has guards/early-returns/retro-windows that would still block the fix.
8. For every new code path, identify which existing tests cover it and which do not.
9. Find at least one of: incorrect line reference, side-effect not in plan, helper/guard that would still block the fix, dedup/cache asymmetry, missing lock around shared mutable state, lifecycle issue (detached task without supervision, etc.). If after honest search you find none, say so explicitly.

OUTPUT FORMAT (markdown):
## Diagnosis — Confirmed
- <claim> — verified at <file>:<line>
## Diagnosis — Corrections
- [WRONG] <claim> — actual mechanism is <X> at <file>:<line>
## Diagnosis — Missing
- <observability trap or co-existing failure mode> at <file>:<line>
## Fix — Confirmed
- <element of fix> — traced, no side-effects found
## Fix — Bugs Introduced
- [BUG] <description> — at <file>:<line> — why it breaks: <X> — proposed correction: <one line>
## Fix — Missing From Plan
- <missing step / invariant / test> — at <file>:<line>
## Sharper Alternative (optional)
- If a materially simpler or safer approach exists, describe it in 3-5 bullets. Otherwise omit this section.

Be specific. Cite line numbers. No vague 'consider edge cases'."

printf '%s' "$REVIEW_PROMPT" | codex exec - -s read-only --ephemeral --json 2> "$CODEX_ERR"
```

Parse the last `item.completed` / `agent_message` from the JSONL output. Write it to `.pair/REVIEW.md`.

---

**Absorb the review — you do this yourself, with NO second Codex call:**

- Every `[WRONG]` item → rewrite the Diagnosis section of `.pair/PLAN.md`.
- Every `[BUG]` item → rewrite the Side-Effects Trace and Files & Line Numbers sections.
- Every `Fix — Missing From Plan` item → add that step / invariant / test to the plan.
- A `Sharper Alternative` you accept → replace the Proposed Fix, and record why under "Why this and not <alternative>".
- Anything you deliberately reject → append a one-line reason to `.pair/REVIEW.md` under `## Dismissed`, and list it in `unresolved[]` so the coder records it in the PR body under `## Unresolved Codex concerns`.

Do NOT re-run Codex on the revised plan. Set `plan_review: "reviewed"` and hand off to the coder.

---

After the review is absorbed the plan is final. Do NOT commit `.pair/` — it is gitignored working-notes scratch and must stay local to the worktree. Never `git add -f` it. If the pair-session reasoning is worth preserving in the PR record, mirror a concise summary into the PR body instead. Then return the planner JSON from step 10. `.pair/CONTEXT.md` follows the same rule: local to the worktree, never committed, and never deleted before the Review Phase has finished.

Work autonomously. Make reasonable decisions. Only ask if truly blocked."
```

**Wait for the worktree path + plan path from the planner.**

---

## Implementation Phase (Coder Subagent — model: `opus`)

Launch a **coder** agent. For a medium or large issue it works in the planner's worktree from the plan. For a small issue it creates the worktree and works from the issue.

```
Run `run_legacy_agent.py --role coder --model opus` with the following prompt file:

"Implement GitHub issue #<number>. You are the CODER.

ISSUE:
<$ISSUE_CONTEXT>

--- medium or large issue: include this block ---
A planner already investigated this issue. Work in its worktree: <worktree path from planner JSON>
- Read `.pair/PLAN.md` and `.pair/CONTEXT.md` first. The plan's Diagnosis and Acceptance Criteria are the contract. Its Files & Line Numbers and the brief are a starting point, not a script: read whatever code you need to be sure the change is right, and prefer the brief's commands for tests and lint.
- If a different edit delivers the same fix better, make it and say so under `## Deviations from the plan` in the PR body. If the diagnosis itself is wrong, the change is impossible, or it would break a caller the plan did not consider, STOP and return {"status": "plan_rejected", "reason": "...", "evidence": "<file>:<line>"} instead of improvising another fix.
- Concerns the plan review left open (handle them or note them in the PR body under `## Unresolved Codex concerns`): <unresolved[] from planner JSON, or 'none'>

--- small issue: include this block instead ---
There is no plan: the issue is small enough to implement directly.
- Detect the default branch and create a git worktree from origin/<default-branch>.
- Find the root cause yourself before editing. No surface-level patches.
- If this turns out not to be small (several components, a risky surface such as payments, auth, migrations or concurrency, or an unclear root cause), STOP before editing and return {"status": "plan_rejected", "reason": "needs a plan: ..."}.

--- always ---
1. For a bug, write the failing test first (the one the plan names, when there is a plan) and confirm it fails for the stated reason.
2. Implement the root-cause fix with the smallest change that fully delivers the issue's acceptance criteria.
3. Run the test suite and the linter/type checker. Both must pass before you commit.
4. Update CHANGELOG.md at the REPO ROOT if one exists (entry under [Unreleased]).
5. Stage specific files (never use git add -A). Never stage `.pair/`.
6. Commit with conventional format: fix|feat(scope): description - Fixes #<number>
   DO NOT include any Co-Authored-By lines or Claude/Anthropic attribution
7. Push the branch and create a PR using gh pr create. Start the PR body with `## Summary` (one or two sentences: what changes and why — the review reads this as the PR's intent), then `Fixes #<number>`.
   DO NOT include any 'Generated by Claude' or similar attribution in PR body
   Verify any labels exist before using them: gh label list --json name --jq '.[].name'
8. Return JSON with `status`, the PR number, the absolute worktree path, and `brief_gaps` (anything the plan or brief had wrong or missing; empty for a small issue). Do NOT remove the worktree — the review reads `.pair/PLAN.md` from it.

GUARDRAILS:
- NEVER push directly to master/main
- NEVER add redirects or middleware unless explicitly requested
- Follow the repository's own rules (CLAUDE.md); where they and the plan disagree, the repository's rules win

Work autonomously. Make reasonable decisions."
```

**On `plan_rejected`:** for a small issue, rerun it as medium from the Plan Phase, passing the coder's reason to the planner. For a medium or large issue, relaunch the planner (`fable`) with the coder's reason appended; it revises `.pair/PLAN.md` directly (no new Codex review), then relaunch the coder. Max 1 round-trip either way; after that stop and report **NEEDS ATTENTION**.

**Wait for PR number + worktree path from the coder.**

---


## Review Phase

**Full review is the default.** Use basic only if `--basic-review` is in `$ARGUMENTS`.

**Review inputs (both modes):** requirements = `$ISSUE_CONTEXT` + PR body; plan = `<worktree>/.pair/PLAN.md` when the issue had a planner; diff = `HEAD` vs `origin/<base>`. There is no separate verification phase: round 1 of the full review checks the code against the plan and its result is posted on the PR as the Implementation Report.

### Full review (default)

Run `/full-review <pr-number> --plan=<worktree>/.pair/PLAN.md` inline, from the worktree (omit `--plan` for a small issue; pass `--max-rounds` and `--gate` through when given). `full-review.md` is the source of truth for the prompts, the runner, the parser, the round limit and the gate; follow its Phases 0–4 with the roles split like this:

- **Codex** reviews: round 1 is the full review, later rounds only verify the fixes (3 rounds by default).
- **Triager (`fable`, `run_review.py --primary claude --model fable --effort medium --timeout 600`)** sorts each BLOCKER/HIGH into ACCEPT (real, must fix), DISMISS (with reason — same-axis escalation, out-of-scope smell; **never** for `[AC]`/`[ARCH]`/`[SECURITY]`), RECORDED (an `[ARCH]` deviation that breaks no invariant: document the better path, update `.pair/PLAN.md`) or `Needs Léo` (needs a design or scope change). It verifies each reproduction scenario before accepting and emits a precise fix list (`<file>:<line>` — current code — what to change — why), starting from Codex's proposed correction but correcting it when it is wrong. It does not edit files. MEDIUM/LOW → NOTED, batched into one follow-up issue at the end. The triager also runs when Codex's verdict is `BLOCKED` with real findings: Codex's verdict proposes the block, the triager's sort decides it. Only what the triager sends to `Needs Léo` is recorded there; a finding it ACCEPTs goes to the fixer like any other. The triager's own canonical verdict maps as: `APPROVED` = nothing to fix (all dismissed, recorded or noted), `CHANGES_REQUESTED` = at least one ACCEPT, `BLOCKED` = at least one `Needs Léo`, `INCONCLUSIVE` = hold and report.
- **Fixer (`opus`, `run_legacy_agent.py --role fixer`)** applies exactly the ACCEPTed fixes, with at most one regression test per fix under the `full-review.md` Phase 3 rule, and runs the tests. If a fix cannot be applied as specified, it returns the reason instead of improvising.
- **You** commit and push the inspected fixes, keep `ITERATION_HISTORY`, post the Implementation Report after round 1, and run the gate (Phase 3.5): wait for the required checks (`github`), or run the repository's declared gate commands yourself and post the evidence (`local`).

If the plan file is missing although a planner ran, that is a pipeline bug — stop and report it rather than reviewing without the plan.

Based on the result:
- **APPROVED** (Codex LGTM + gate green) → done
- **MAX_ITERATIONS_REACHED** → list what is still open or unverified and stop
- **BLOCKED** → the blocked items and their remediation plans are in the PR body under `## Needs Léo`; report the PR as incomplete and stop
- **CI_FAILED / CI_MISSING** → report the failing or missing contexts or gate commands and stop; do not merge, do not touch branch protection, do not substitute an ad-hoc test run

### `--basic-review` mode

Run these criteria through `run_review.py --primary codex --model fable` (or explicit `--codex-only`) using the canonical review schema and the invocation in the shared dispatch contract:

1. Read the private full PR diff snapshot prepared by the orchestrator with `gh pr diff <pr-number>`; read `<worktree>/.pair/PLAN.md` if it exists
2. Check for:
   - Code changes match the issue requirements
   - Code changes follow the plan's Proposed Fix / Side-Effects Trace; every deviation is justified
   - No breaking changes (function signatures, API contracts, exports)
   - No debug code (console.log, print statements)
   - No hardcoded secrets or credentials
   - Tests are included/passing
   - Changelog updated (if project has CHANGELOG.md)
   - No regressions in related functionality

Based on the reviewer's verdict:
- If **SAFE TO MERGE** → run the **CI gate** (`/full-review` Phase 3.5, under the repository's gate policy, on the final SHA). `CI_GREEN` → proceed to merge. `CI_FAILED` → fixer (`opus`) fixes from the failing job log, reviewer re-checks, gate again. `CI_MISSING` → stop, report which contexts or gate commands never ran; do not merge.
- If **NEEDS CHANGES** → hand the fix list to the fixer (`opus`) to apply, or stop and report if the changes are out of scope

---

## Final Output

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅ Pipeline Complete
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Issue:  #<number> - <title>
PR:     #<pr-number>
Size:   <small | medium | large> — <one-line reason>
Plan:   <none (small) | written, plan review: reviewed | skipped | unavailable>
Report: <N items checked · N as planned · N diverged · N missing · N unplanned | n/a (no plan)>
Review: <APPROVED | MAX_ITERATIONS_REACHED | BLOCKED | INCONCLUSIVE> · N rounds · inputs: requirements + plan + diff
CI:     <GREEN (<checks> | local: <commands> @ <sha>) | FAILED (<checks>) | MISSING (<contexts>)>
Status: <APPROVED only when Review=APPROVED and CI=GREEN; otherwise NEEDS ATTENTION with the reason>
Models: plan=<fable|…> (effort <high|…>) · code=<opus|…> (effort <medium|…>) · review=<fable|…>
URL:    <pr-url>

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

---

## Error Handling

If any phase fails:
1. Report which phase failed
2. Provide the error details
3. Suggest manual intervention steps
4. Do NOT proceed to next phase

**Common failure scenarios:**
- **Issue creation fails:** Check `gh auth status` and repo permissions
- **Issue number not parsed:** Extract from `gh issue create` output, which prints the URL
- **Claude unavailable:** use the mandatory provider dispatch contract. Do not retry uncertain effects or downgrade a model; unsupported failures remain NEEDS ATTENTION.
- **Coder returns `plan_rejected`:** on a small issue, rerun as medium. Otherwise send the reason back to the planner (`fable`), which revises the plan directly, then relaunch the coder. Max 1 round-trip, then report NEEDS ATTENTION.
- **Subagent fails to create worktree:** Check if directory already exists, or if branch name conflicts
- **Tests fail:** Report which tests failed and the error output, suggest manual investigation
- **PR creation fails:** Check if branch was pushed, if remote is accessible
- **`.pair/PLAN.md` missing at review time although a planner ran:** the worktree was removed early. Do not review without the plan — report the pipeline bug
- **CI_MISSING:** a required check never reported (billing, quota, runner, provider), or a declared local gate command could not run. Never a pass. Report what is missing and stop; the user restores the gate and reruns the same SHA. A repository that has hosted CI disabled on purpose must say so in its `CLAUDE.md` and name its gate commands (`full-review.md` Phase 3.5), or be run with `--gate=local`

---

## Notes

- This command uses subagents to maintain context isolation
- Roles are split across separate agents: planner and triager on `fable`, coder and fixer on `opus`, Codex as the independent reviewer. Whoever wrote the code never judges it
- Each phase runs with fresh context (no /clear needed)
- Worktrees ensure parallel work doesn't conflict — and must NOT be removed until the Review Phase has finished, because `.pair/PLAN.md` exists only there
- Review happens automatically but human can override
- The route follows the issue's size. `--size=large --max-rounds=10` is roughly the old always-everything behavior; `--size=small --basic-review` is the fastest. The CI gate has no escape hatch in this pipeline
