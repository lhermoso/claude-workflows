# Changelog

All notable changes to claude-workflows are documented here.

Format: `[version] - YYYY-MM-DD`
Types: `Added`, `Changed`, `Fixed`, `Removed`

---

## [Unreleased]

### Changed

- **`/drain-issues` is now a Claude Code dynamic workflow.** The command keeps
  the planning (fetch, dependencies, sizes, waves) and launches
  `workflows/drain-issues-run.js`, which runs every issue in the background with
  one subagent per step, each on its own model and effort. What the old prompt
  described in prose is code now: waves in order, `--max-parallel`, the round
  limit and the commit a verification round checks, one plan revision after a
  rejected plan, gates and merges one at a time, the merge conditions and the
  early-stop rules. The agents follow the role prompts of `issue-pipeline.md`
  and the phases of `full-review.md` instead of a third copy, so the drain now
  sizes issues and checks plan adherence inside round 1 like `/issue-pipeline`
  does. Results stay in the script, so the limit on parallel issues is no longer
  the context window: `--max-parallel` goes up to 16 (default still 2).
  A PR that conflicts with the base because another PR of the run merged first
  is rebased (only conflicts where both sides stay whole), gated again and
  merged. New: `--selftest`, `--size`, `--max-rounds`. Not carried over: the
  Claude-to-Grok writer fallback, because the agents are native subagents.
- **The previous drain stays as `/drain-issues-legacy`**, unchanged, for
  sessions without workflow support and for the Grok fallback. It will be
  removed once the workflow version has drained a real backlog.

### Added

- **`tests/drain_workflow.test.mjs` and `tests/workflow_harness.mjs`.** A
  stand-in for the workflow runtime runs the drain script with simulated agents:
  routes by size, the round limit, `REVIEWED_SHA` across rounds, `Needs Léo`,
  inconclusive reviews, CI fixes, the stop rules, dependencies, concurrency, and
  that every section the agents are sent to exists in the command files. No
  model runs. `tests/e2e/README.txt` has the real run: a sandbox with two
  issues, drained headless. `python3 -m unittest discover -s tests` runs it when `node` is
  installed.

### Fixed

- **A writer's result is no longer thrown away over its wrapping.**
  `run_legacy_agent.py` required the reply to be nothing but the role's JSON
  object, so a planner that finished its work and answered with the object
  inside a code fence, or with a sentence around it, was recorded as
  `{"status": "failed"}` (exit 5). The runner now takes the last top-level JSON
  object in the reply that carries a valid `status`; a reply with none still
  fails. Found by the first end-to-end sandbox run.
- **The default-branch fallback fires.** `git symbolic-ref … | sed … || echo main`
  never reached the fallback, because `sed` exits 0 on empty input; a clone
  without `origin/HEAD` got an empty branch name. All commands now pipe through
  `grep .` first.
- **`/full-review` refuses to start on a dirty working tree.** After each
  review the loop reverts uncommitted changes, assuming Codex left them, and
  `gh pr checkout` carries local changes along; run in a clone with work in
  progress, that would have deleted it. Phase 0 now stops and lists the dirty
  paths. The run also returns the clone to the branch it started on.
- **A verification round can no longer check an empty diff.** `REVIEWED_SHA`
  is updated only after the round's prompt is written. The final summary says
  how to carry the round 1 coverage matrix and checklist through verification
  rounds, the follow-up issue drops items the fixes already resolved, and the
  local gate names the checkout it runs in.
- **Gaps the end-to-end run exposed in `issue-pipeline`.** The coder is told to
  open the PR body with `## Summary`, which the review reads as the PR's intent;
  the triager's effort and timeout are stated; a Codex `BLOCKED` verdict is
  confirmed by the triager before anything is recorded under `Needs Léo`, and
  `full-review.md` says the same.
- **Writers no longer run blind to the repository's rules or at an unstated
  effort.** `run_legacy_agent.py` launched planner, coder and fixer with
  `--safe-mode`, which skips `CLAUDE.md`, hooks and settings, and with no
  `--effort`, so the level was whatever the resolved model defaults to
  (`medium` on current Fable and Opus). It now loads the repository's
  configuration (`--isolated` restores safe mode; MCP servers stay off) and
  always passes `--effort`: `high` for the planner, `medium` for coder and
  fixer, overridable with `--effort` on the runner and `--plan-effort` /
  `--code-effort` on `issue-pipeline` and `drain-issues`. The sidecar records
  both.
- **The CI gate follows the repository's gate policy.** A repository whose
  instructions say hosted CI is disabled and name its gate commands is gated by
  those commands, run by the orchestrator on the exact final SHA with the
  evidence posted on the PR (`full-review.md` Phase 3.5, `--gate=github|local`).
  Before, such a repository could only ever end in `CI_MISSING`. Zero reported
  checks alone still means `CI_MISSING`.
- **One rule per subject under the scope rule.** Text that contradicted the
  2026-12-15 scope rule is rewritten: a fix that needs a design or scope change
  goes under `## Needs Léo` and the loop continues (final result `BLOCKED`)
  instead of stopping; `MEDIUM`/`LOW` are never fixed in-loop; at most one
  regression test per accepted fix; `drain-issues` starts without waiting for a
  confirmation (`--confirm` restores it) and ends with a report instead of
  pausing for guidance.
- **Stale leftovers.** `full-review.md` no longer stages with `git add -A` or
  signs commits with a pinned model; its diagram names the Fable planner; the
  README states 10 review iterations; the "poll `BashOutput`" rule, which named
  a tool that no longer exists, now describes how a writer waits for Codex.

- **Review gates no longer void sound verdicts over SHAs.** The gateway output
  contract told reviewers to "copy reviewed_head/base/merge_base_sha exactly"
  but never stated them, so reviewers had to discover them: Codex read the live
  base ref and drifted whenever the base branch advanced mid-review
  (`CODEX_REVIEW_INVALID` on clean approvals), and the read-only Claude fallback,
  denied `.git`, reported zero SHAs and went INCONCLUSIVE (exit 5). Each also
  flipped sticky routing for the rest of the run. `run_review.py` now writes the
  frozen SHAs into the contract with an instruction not to derive them from refs.
  New tests: the provider prompt states all three SHAs, and a base ref advancing
  after the snapshot keeps the verdict.

### Changed

- **`full-review`: one full review, then rounds that only verify fixes.**
  `MAX_ITERATIONS = 10` full re-reviews is replaced by `MAX_ROUNDS = 3`
  (`--max-rounds=N`): round 1 runs the four gates over the whole diff, later
  rounds give Codex the iteration history and the fix diff since the SHA it
  last reviewed. On real PRs, rounds past the third mostly found narrower
  variants of fixes already made. CI-fix rounds are separate and capped at two.
- **Plan adherence is part of the review, not a phase of its own.** With a plan
  and no Implementation Report, round 1 checks the diff against the plan under
  the architecture gate and lists only what diverged, is missing or was
  unplanned; the orchestrator posts that as the Implementation Report.
  `issue-pipeline` no longer runs the separate Codex verification pass or its
  verify-fix cycles; `drain-issues` still runs its own and passes `--report`.
- **`issue-pipeline` sizes the issue.** Small issues go straight to the coder,
  medium ones get a planner, large or risky ones also get the Codex plan review
  (`--size=small|medium|large`; `--size=large --max-rounds=10` is roughly the
  old route). A coder that finds a small issue is not small returns
  `plan_rejected` and the issue reruns as medium.
- **`issue-pipeline`: no Prompt Enhancement, and the coder may read code.** The
  Codex pre-analysis ran without seeing the code, right before a planner that
  investigates it. The coder prompt no longer forbids exploring: the plan's
  diagnosis and acceptance criteria are the contract, its file list and the
  context brief are a starting point, and deviations go in the PR body.
  New issues are created with acceptance criteria taken from the description
  instead of generic ones.

- **`drain-issues` / `issue-pipeline`: Fable plans and reviews alongside Codex,
  Opus only writes code.** `--plan-model` and `--review-model` now default to
  `fable` (planner; triager of Codex findings via
  `run_review.py --primary claude --model fable`; read-only fallback of the
  Codex-primary plan-adherence and basic reviews). `--code-model` stays `opus`
  for the coder and every fix/improvement/CI-fix round. `fable` is again a
  documented override alias. `/full-review` standalone, the gateway default
  (`CLAUDE_REVIEW_MODEL`), and the Codex-side suite (Astra / Opus / Astra) are
  unchanged. Supersedes the "everything runs on `opus`" entry below for these
  two commands.
- **Legacy `drain-issues` / `issue-pipeline` reviews are Codex-primary.** Plan
  adherence (Implementation Report) and `--basic-review` now run through
  `run_review.py --primary codex`, so Opus no longer reviews code Opus wrote;
  `--review-model` (default `opus`) is the read-only Claude fallback. Triage of
  Codex findings stays `--primary claude`, now labelled "triager".
- **Fable removed from every route; everything runs on `opus`.** The Codex-side
  implementer (`run_claude_implement.py`, `CLAUDE_IMPLEMENT_MODEL`) now defaults
  to `opus` instead of `fable`, and the Claude review fallback
  (`run_review.py`, `run_claude_review.py`, `CLAUDE_REVIEW_MODEL`) defaults to
  `opus` instead of inheriting the CLI default. The suite split is now
  Astra / Opus / Astra. `fable` is no longer a documented `--plan-model` /
  `--review-model` override, and stale "planner/reviewer (fable)" prose in the
  README and `/full-review` diagram now says `opus`.

### Added

- **`tests/e2e/`: a disposable sandbox for end-to-end runs.**
  `setup_sandbox.sh` creates a private throwaway repository with a small issue,
  a large issue and (via `add_review_case.sh`) a pull request that breaks three
  of its four acceptance criteria, so `/issue-pipeline` and the fix and
  verification rounds of `/full-review` can be exercised without touching a real
  project.
- Legacy full-review, issue-pipeline and drain-issues writer dispatch through a
  Claude-primary/Grok-fallback runner, including planners, fixes and improvement
  rounds. A constant tool-free preflight permits structured auth/quota/API
  rejection fallback before task submission; started tasks never replay.
  Legacy reviewer roles retain isolated Claude/Codex review, and explicit
  Codex-only behavior is preserved. Private per-attempt diagnostics and offline
  mocks cover the new dispatcher and all three command entrypoints.

- Explicit `--codex-only` review mode, including provider checks and provenance,
  fail-closed results without Claude fallback, and offline routing tests.
  Documented review-evidence recovery and reconciled it with the existing
  launch-only Grok implementation fallback.

- Grok fallback for the bounded implementation runner when Claude cannot start,
  with provider-specific arguments, unchanged result/integrity validation,
  diagnostic logging, and offline mock CLI coverage. Started operations are
  never retried; read-only review keeps the existing Claude/Codex gateway.

- **Codex `gh-workflow-suite`**: added complete `full-review`, `issue-pipeline`,
  and `drain-issues` skill references; a bounded no-shell reviewer gateway;
  strict JSON review schema; and a conservative user-global installer that
  replaces the flattened `/import` artifact with the full skill package.
  Reviewer routing is described under Changed (Astra / Fable / Astra): a
  configurable primary per gate class with the other provider as a sticky,
  fail-closed fallback
- **`/issue-pipeline` + `/drain-issues`**: **Plan-Adherence Verification** (Verification Phase / Phase 5.5) — after implementation, a Workflow fans out one verifier agent per plan claim (acceptance criteria, file changes, test plan, side-effect invariants) against the actual worktree code + PR diff; DIVERGED/MISSING findings are adversarially confirmed by two independent refuters; a reverse-trace agent maps diff hunks back to claims to surface **unplanned changes**. Output is an **Implementation Report** posted as a PR comment (✅ as planned · 🔀 diverged · ❌ missing · ➕ unplanned). Confirmed-missing AC/test claims trigger a fix-and-reverify cycle; in `/drain-issues`, PLAN_NOT_MET PRs are blocked from auto-merge. Falls back to issue acceptance criteria when no `.pair/PLAN.md` exists. Opt out with `--no-verify`

### Changed

- **Default model routing moved from fable to opus** (`/issue-pipeline`, `/drain-issues`, README): planner and reviewer agents now default to the `opus` alias like the coder, so every Claude-side agent runs on the latest Opus. The fable→opus fallback rule is gone (there is nothing to fall back to); a failed `opus` launch is retried once identically and then reported, never downgraded to `sonnet`/`haiku`. `fable` remains an accepted `--plan-model` / `--review-model` override
- **Model routing rule: always aliases, never pinned ids** (`/issue-pipeline`, `/drain-issues`, README): every `Task` launch and flag default already used `fable`/`opus` aliases, but the prose still named `claude-fable-5` / `claude-opus-5`, which had already drifted (the `fable` alias now resolves to `claude-fable-5-1`). Prose now says alias, and a new routing rule forbids full model ids anywhere in the workflows so the pipeline always runs on the latest model of each family
- **Code review now receives the plan, not just the diff — the full REQUIREMENTS → PLAN → DIFF → REVIEW → FIXES → CI cycle** (`/full-review`, `/issue-pipeline`, `/drain-issues`):
  - **Three inputs to Codex, every iteration:** original requirements (linked issues with comments + PR body), the implementation plan (`.pair/PLAN.md` plus the Implementation Report, now also written to `.pair/REPORT.md` by the Verification Phase / Phase 5.5), and the diff. `/full-review` takes `--plan=` / `--report=` and auto-detects `.pair/` or the `## Implementation Report` PR comment; the pipeline and the drainer always pass both. Previously `.pair/PLAN.md` never reached the reviewer (gitignored, worktree-local) and the pipeline's review step said literally `Iteration 1: review`
  - **Four gates instead of three:** correctness, requirements (AC matrix), **architecture** (diff vs the plan's Proposed Fix / Side-Effects Trace, starting from the report's 🔀/➕ items; N/A without a plan), security — plus an explicit **defect checklist** every gate answers with evidence: race conditions, state inconsistencies, database issues, performance regressions, missing edge cases, missing tests
  - **Severity is `BLOCKER` / `HIGH` / `MEDIUM` / `LOW`** with axis tags `[CORRECTNESS]` / `[AC]` / `[ARCH]` / `[SECURITY]` / `[CI]`; only BLOCKER and HIGH block. Replaces `[P1]`/`[P2]`/`[P3]` (legacy mapping: P1→BLOCKER, P2→HIGH, P3→MEDIUM)
  - **Mandatory finding format:** file, relevant code (quoted), why it is a problem, reproduction scenario, proposed correction. Codex proposes and never edits; the fable reviewer triages (ACCEPT / DISMISS / RECORDED for harmless `[ARCH]` deviations), the opus coder applies. A finding without a reproduction is capped at HIGH (not for `[AC]`/`[SECURITY]`); the runner reverts any worktree edit Codex leaves behind
  - **CI gate (new Phase 3.5):** Codex LGTM alone is no longer approval. `/full-review` polls `gh pr checks` on the final SHA and requires every required status context green (`CI_GREEN`); `CI_FAILED` becomes a `[BLOCKER][CI]` finding and re-enters the fix + review loop; `CI_MISSING` (a check that never ran — billing, quota, runner) is missing evidence, never a pass. `/drain-issues` never merges without `CI_GREEN`, holds `CI_MISSING` PRs with a comment, stops the drain when CI is down for the whole wave, and never uses `--admin` to bypass a check. `/issue-pipeline` re-runs the gate after improvement passes and reports `CI:` in its final output. Local test runs, Codex's or the coder's, never substitute
  - The Verification Phase (fable, plan-adherence) is kept as an independent gate: it produces the report Codex starts from, and it is the adherence check that still runs when Codex is unavailable
- **Codex skill `gh-workflow-suite` mirrors the cycle as Astra / Fable / Astra** — Codex plans and orchestrates, a fresh Claude Fable process implements, a fresh read-only Codex process reviews:
  - **New implementer runner `scripts/run_claude_implement.py`** + `references/implement-schema.json`: runs `claude -p --safe-mode --permission-mode dontAsk` on Fable inside one worktree from `plan.md` + `context.md`, with a fixed contract (no Git mutations, failing test first, no test weakening, `plan_rejected` instead of improvising). After the run it verifies `HEAD` and the index did not move and that the declared `changed_files` equal the worktree's actual changes; structured result carries `tests_written`, `commands_run`, `plan_deviations`, `brief_gaps`. Exit codes `0/10/11` = success / plan_rejected / failed. The active Codex task never writes production code anymore; it plans, triages findings into fix lists, verifies, stages, commits, pushes
  - **Review gateway `scripts/run_review.py` generalized to `--primary {codex,claude}`** (default `codex`, env `REVIEW_PRIMARY_PROVIDER`) with the other provider as the sticky fallback, tracked per primary in provider state v3 (`routing` / `fallbacks` / `fallback_attempted_gates`). Code review (adherence, basic, full) is Codex-primary because Fable wrote the code; plan gates are Claude-primary because Codex wrote the plan — the reviewer vendor always differs from the writer. `--writer` (default `claude`) feeds the `independent_vendor_review` provenance flag. The one validator-guided repair generation now applies to whichever provider is the fallback
  - **Review schema v2** (`references/review-schema.json`, validators in `run_claude_review.py`): severity `BLOCKER/HIGH/MEDIUM/LOW` (only the first two block), category adds `ARCH` (valid only when `plan_provided`), findings require `relevant_code`, `failure_mode`, `reproduction`, `minimal_fix`; new top-level `plan_provided`, `architecture_summary`, and a six-item `defect_checklist` (races, state, DB, perf, edge cases, tests) that must be fully checked for any conclusive verdict; explicit MISSING criteria must be BLOCKER, explicit PARTIAL at least HIGH. Legacy `schema_version: 1` reviews are rejected
  - **Reviewer inputs and gates** (`references/full-review.md`): `CONTEXT_DIR` gains `plan.md`, `implementation-report.md`, and `test-evidence.md`; the prompt runs four gates (correctness, requirements, architecture, security) plus the defect checklist, forbids rewriting code, and asks for the mandatory finding format. New **CI gate** section between `APPROVED` and publication: `CI_FAILED` goes back through the implementer and a new review round, `CI_MISSING` is never a pass; `drain-issues` holds such PRs and stops the drain when a whole wave is held. The reviewer stays read-only on this side (it does not run tests; test evidence reaches it as files)
  - `SKILL.md`, `agents/openai.yaml`, `porting-notes.md` (role mapping, implementer runner section, env vars), `issue-pipeline.md`, `drain-issues.md`, `workflows.md` rewritten for the new roles; installer manifest includes the new files. Self-tests: gateway 31, review validator 13, implementer 12
- **`codex exec review` is banned everywhere — it discards findings, not just the VERDICT
  line**: `/drain-issues` (review loop) and `/issue-pipeline` (full-review loop) still invoked
  the subcommand; both now run `printf '%s' "$PROMPT" | codex exec - -s read-only --ephemeral
  --json`, with the `HEAD` vs `origin/$BASE_BRANCH` diff instruction in-prompt. Measured on a
  real drain (COTIntelligence, 8 branches): on one branch the subcommand returned a clean
  249-character review *after 7 genuine file reads*, while the same prompt through plain
  `codex exec` found two real defects and returned `VERDICT: CHANGES_REQUESTED`; across all
  eight branches it never once emitted the VERDICT line. Each of `/drain-issues`,
  `/issue-pipeline` and `/full-review` now records the consequence explicitly: **a zero-finding
  review from `codex exec review` is not evidence that a branch is clean — it is no evidence at
  all**, and must be discarded and re-run through plain `codex exec`. `/full-review` had already
  retired the subcommand for hanging silently; that note now carries the dropped-findings
  evidence too, since a silent hang is at least visible and a false clean review is not.
  Supersedes the `codex exec review` half of the 0.136.0 flag fix below (#14, #16); the stdin
  `-` form, the `--model` ban, the foreground-in-subagent rule and the `-a`/`--full-auto`
  gotchas are unchanged
- **`/drain-issues` + `/issue-pipeline` planner agents must run Codex in the foreground**: planners were
  launching the plan review with `run_in_background` and ending the turn to wait for a
  task notification that can never arrive — a subagent is not woken by its own background
  task, so the agent went idle until the orchestrator noticed (~20 min lost per planner,
  observed on two waves). The Model Routing rules now state that every `Task` subagent
  (planner, reviewer, coder) invokes `codex exec` as a blocking call and stays in the same
  turn until it returns, polling `BashOutput` in-turn if anything is backgrounded; only the
  main orchestrator loop may background work and rely on being re-invoked. The same rule is
  repeated inside each planner prompt's plan-review bookkeeping so it lands in the subagent's
  own context
- **`/drain-issues` + `/issue-pipeline` plan review is now a single Codex pass**: the
  two-pass, multi-round loop (Pass A diagnosis, max 2 rounds → Pass B fix-impact, max 3
  rounds, up to 5 Codex calls per issue) collapses into **one** Codex review covering
  diagnosis *and* fix side-effects in a single prompt. Claude writes `.pair/PLAN.md`,
  Codex reviews it once against the real code in the worktree, Claude absorbs the
  findings into the plan (`[WRONG]` → Diagnosis, `[BUG]` → Side-Effects Trace + Files,
  `Missing From Plan` → added, rejected items → `## Dismissed` + `unresolved[]`), then
  coding starts. There is no re-review round, so the `DIAGNOSIS_CONFIRMED` /
  `FIX_APPROVED` verdicts are gone — they only existed to gate the loop. The planner
  JSON's `plan_review` field is now `reviewed|skipped|unavailable` (was
  `confirmed|max_rounds|skipped|unavailable`), and a `plan_rejected` escalation has the
  planner revise the plan directly instead of re-running Codex. Empty-Codex handling is
  unchanged: retry once, then hand off the unreviewed plan as `unavailable`
- **`/drain-issues` + `/issue-pipeline` context handoff**: the planner now writes a
  `.pair/CONTEXT.md` brief — files read with the regions that matter, real signatures
  with line numbers, entry points, repo conventions, exact test/lint commands, dead
  ends already ruled out, and what it did *not* read — and the coder starts from that
  instead of re-exploring. Coders are explicitly barred from broad grep/glob sweeps and
  orientation reads; they open a file only to edit it, to cover a gap the brief flags,
  or to correct the brief, and report shortfalls back via `brief_gaps` so the template
  can be fixed once instead of paying the re-read every issue. The Phase 5.5 / Verification
  reviewer and the full-review fix loop consult the same brief, and Codex `[P1]`/`[P2]`
  fix lists must now be self-contained (file, region, and current code) so the coder never
  re-reads to locate a site. `.pair/CONTEXT.md` is gitignored worktree-local scratch like
  the rest of `.pair/`
- **`/drain-issues` + `/issue-pipeline` model routing**: roles are now split across
  models instead of running everything on the session model. Planning (root-cause
  investigation, `.pair/PLAN.md`, running the Codex plan review) and reviewing
  (plan-adherence verification + Implementation Report, Codex `[P1]`/`[P2]` triage,
  basic diff review, improvement-pass triage, merge decision) run on
  **claude-fable-5**, with a single automatic retry on **opus** if fable is
  unavailable — never a downgrade to a smaller model. All code — failing test,
  implementation, lint/test runs, changelog, commits, PRs, and applied review
  fixes — is written by **claude-opus-5**. Consequences: the monolithic fix
  subagent is split into a planner agent and a coder agent (the coder returns
  `plan_rejected` with evidence instead of silently redesigning; one planner
  round-trip is allowed); reviewers emit fix lists but never edit files;
  plan-adherence verification moves from the main loop into one sequential
  reviewer agent per PR (still one `gh pr diff`, still no fan-out). Overridable
  per run with `--plan-model=`, `--code-model=`, `--review-model=`. Codex is
  untouched and still runs on its own default model
- **Codex port**: inverted the pair workflow so Codex is the only writer and the
  local Claude CLI is the preferred independent read-only reviewer. Confirmed
  any failed, invalid, or inconclusive Claude review now selects a sticky fresh
  ephemeral Codex reviewer for the rest of the workflow run; the fallback
  remains fail-closed. Review results are bound to immutable head/base/merge-base SHAs,
  with evidence, prompt, provider state, artifacts, and provider scratch kept
  separate so fallback reviewers cannot ingest prior raw attempts, and all
  mutations invalidate local, adherence, review, and CI gates. A durable gate
  ledger prevents a resumed or crashed gate from invoking Codex more than once
- **Codex review UX**: successful Claude-to-Codex fallback is now silent during
  execution. Provider provenance remains in artifacts and appears once in the
  final report; only failed or inconclusive fallback interrupts commentary
- **Codex plan-review latency**: diagnosis and fix-impact gates now require
  curated evidence, medium effort, and a five-minute timeout. The 15-minute
  high-effort budget is reserved for final full PR review
- **Codex review contract repair**: the gateway now appends its hidden semantic
  invariants to every frozen provider prompt, including all mandatory security
  categories. A completed invalid Codex fallback receives one validator-guided
  repair generation inside the already-consumed fallback session
- **`/issue-pipeline` + `/drain-issues`**: **all quality gates are now ON by default** — plan review (a single Codex pass), plan-adherence verification, and the full Claude↔Codex review loop run without flags. New opt-out flags: `--no-plan-review`, `--no-verify`, `--basic-review` (fast diff review instead of the Codex loop). Legacy `--plan-review`/`--full-review` flags are accepted but redundant. Fix subagents now return their worktree path and must not remove worktrees before verification reads `.pair/PLAN.md`

- **`/drain-issues`**: `--plan-review` flag — optional Codex plan review loop before implementation; each subagent writes a plan, Codex critiques it (max 3 rounds), then implements the refined plan; catches design issues early before any code is written
- **Codex port**: Added [`skills/gh-workflow-suite`](skills/gh-workflow-suite), a Codex-native skill that ports the repo's Claude workflows to Codex skills and review primitives

### Changed

- **`/full-review`**: upgraded into a **nuclear review** with three gates — correctness, acceptance-criteria alignment, and security; approval now requires all three. Phase 0 reads the PR description and resolves linked issues (`closingIssuesReferences` + a `Closes/Fixes/Resolves #N` body-regex fallback) to pull their acceptance criteria into the review. Codex emits an **AC Coverage Matrix** (missing/partial explicit AC blocks via a hard `VERDICT:` contract) and an explicit **security gate** with a vuln-class checklist and exploitability-based severity. An **AC/security carve-out** lets blocking `[AC]`/`[SECURITY]` findings override the anti-scope-expansion rule (broad fixes go `BLOCKED` + follow-up issue). Fixes the Phase 1 Codex command (single stdin-piped run; version-safe `-s workspace-write -a never` — `--full-auto` errors on the `review` subcommand) — Fixes #11
- **`/issue-pipeline` + `/drain-issues`**: `--plan-review` is now a two-pass Claude↔Codex review against the **actual code** in the worktree. Pass A verifies diagnosis (max 2 rounds); Pass B traces the proposed fix's side-effects (max 3 rounds). Plans use a structured 7-section format (`.pair/PLAN.md`) including a **Side-Effects Trace** and a **What I Am Most Likely Wrong About** paragraph. Codex runs with `--sandbox read-only` and stdin-piped prompts, returns structured output (Confirmed / Bugs Introduced / Missing / Verdict), and review history accumulates in `.pair/REVIEW.md` across rounds so dismissed issues are not re-raised. Both `.pair/` files are committed alongside the fix. Unresolved `[BUG]` items at round limit surface in the PR body under `## Unresolved Codex concerns` — Fixes #9

### Fixed

- **`/full-review` + `/issue-pipeline` + `/drain-issues`**: corrected Codex invocations to flags that actually parse on codex-cli 0.136.0 — prompts piped via stdin (positional args silently hang); plain `codex exec` uses `-s <mode>` only (non-interactive auto-approves — `-a`/`--ask-for-approval` is a global flag and errors after `exec`); `codex exec review` uses only `--ephemeral --json --title` (it rejects `-s`, `-a`, and `--full-auto`, and runs read-only by default); the `/issue-pipeline` full-review loop uses `codex exec review -` without `--base` (mutually exclusive with a custom prompt), diffing in-prompt — Fixes #14, #16
  <br>**Superseded:** the `codex exec review` guidance in this entry is no longer valid — the subcommand is banned outright (see Changed, above). Its flag notes are kept only as a record of what was true on 0.136.0.

## [1.2.0] - 2026-03-13

### Fixed

- **`/drain-issues`**: Umbrella/epic issues no longer block their sub-issues from being claimed and processed — tracking references (`- [ ] #12` checklists) are no longer treated as blocking dependencies

### Added

- **`/drain-issues`**: Explicit umbrella/epic detection in Phase 2 — issues identified by title keywords (`Epic`, `Umbrella`, `Tracking`, `Meta`), checklist body pattern, or self-description as trackers
- **`/drain-issues`**: Umbrella placement rule in Phase 3 — epics with their own implementation work go into Wave 1 alongside sub-issues; purely tracking epics are skipped

### Changed

- **`/drain-issues`**: Dependency analysis now distinguishes *blocking references* (`depends on`, `blocked by`, `after #X`, `requires #X`) from *tracking references* (umbrella → sub-issues); only blocking references create wave dependencies
- **`/issue-pipeline`**: `--plan-review` flag — optional Claude↔Codex plan refinement loop before implementation; Claude writes a plan, Codex critiques it, Claude refines, repeat up to 3 rounds (1 original + 2 refinements); proceeds to implement with the best plan regardless
- **`/issue-pipeline`**: Prompt Enhancement Phase — Codex pre-analyzes the issue before the fix agent runs, producing a precise problem statement with root cause hypothesis, affected files, edge cases, and success criteria
- **`/issue-pipeline`**: Improvement Passes (post-implementation) — up to 2 Codex-powered quality passes after review completes; each pass generates a fresh prompt in a new context window focused on improving abstraction, naming, and edge case coverage
- **`/fix-issue`**: Tool inventory block in plan mode — explicitly lists all available tools and requires the plan to include steps for running tests, linter, and type checker
- **`/fix-issue`**: Guardrails updated — linter/type checker is now a required pre-commit step alongside the full test suite
- **`/issue-pipeline`**: Step 6 now explicitly instructs agents to account for all available tools when creating implementation plans

## [1.1.0] - 2026-03-13

### Added

- **`/drain-issues`**: Self-assign issues at wave start — claims all issues in the wave before launching subagents, preventing conflicts in team environments
- **`/drain-issues`**: Assignment filter — skips issues already assigned to someone else by default
- **`/drain-issues`**: `--get-all` flag — override the assignment filter and process all open issues regardless of who they are assigned to
- **All issue commands**: Full comment context — `gh issue view` now fetches `comments` field so agents read the full issue thread (body + all comments) before touching code. Affected: `/drain-issues`, `/quick-fix`, `/batch-issues`, `/issue-pipeline`
- **README**: New design principle — *Full issue context*
- **CHANGELOG.md**: This file

### Changed

- **`/drain-issues` Phase 1**: Fetch payload now includes `assignees` and `comments` fields
- **`/drain-issues` Phase 4**: New Step 4.0 runs `gh issue edit --add-assignee @me` for every issue before subagents start
- **`/batch-issues`**: Subagent prompt now explicitly fetches issue with comments before analysis
- **`/issue-pipeline`**: Fix phase subagent now fetches comments as a dedicated step
- **`/quick-fix`**: Context fetch updated to include `comments` in `--json` fields
- **README**: `/drain-issues` how-it-works steps and options table updated

---

## [1.0.0] - 2026-02-01

### Added

- `/commit` — Stage changes and create conventional commits
- `/pr` — Create detailed PRs with documentation and changelog
- `/fix-issue` — End-to-end issue fix with worktrees and TDD
- `/quick-fix` — Autonomous fix with minimal checkpoints
- `/create-issue` — Create well-structured GitHub issues
- `/review-pr` — Review a PR for changelog alignment and merge safety
- `/review-changes` — Meticulous diff review for breaking changes and regressions
- `/scan-debt` — Scan for tech debt, code smells, and security issues
- `/batch-issues` — Process multiple issues in parallel using subagents
- `/drain-issues` — Dependency-aware wave processing until backlog is empty
- `/issue-pipeline` — Full pipeline: create issue → fix → PR → review
- `/full-review` — Claude ↔ Codex iterative review loop
