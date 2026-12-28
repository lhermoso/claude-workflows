---
allowed-tools: Bash, Read, Edit, Write, Grep, Glob, Agent
argument-hint: <pr-number> [--plan=<path/to/PLAN.md>] [--report=<path/to/REPORT.md>] [--max-rounds=N] [--gate=github|local] [--no-ci-gate]
description: Claude ↔ Codex review - Codex reviews the diff once against the ORIGINAL REQUIREMENTS and the IMPLEMENTATION PLAN across four gates (correctness, requirements, architecture and plan adherence, security) plus an explicit defect checklist; Claude fixes; later rounds only verify the fixes (3 rounds by default); then the repository gate must be green before the PR counts as approved
---

> **Scope rule (Léo, 2026-12-15):** do strictly what the issue asks. The loop runs unattended (Léo may be asleep): keep fixing, never stop to wait for him, but fix ONLY real production bugs inside the requested scope (BLOCKER/HIGH). Anything that would add guarantees, machinery, hardening, extra tests, or doc/wording refinement is NOTED into one follow-up issue, never implemented in the loop, and never counts as blocking. If a fix would need a design or scope change, do not make it: record it in the PR body under 'Needs Léo' and keep going with the rest. Never re-raise a NOTED item. Tests stay minimal (QA exists); never add CI jobs. Check CI on the first push. The sections below are written to agree with this rule; if one ever seems not to, this rule wins.

# Full Review: Claude ↔ Codex Review

## Mandatory provider dispatch

Read [skills/gh-workflow-suite/references/legacy-provider-routing.md](skills/gh-workflow-suite/references/legacy-provider-routing.md) before launching any role. Every planner/coder/fixer below
runs through `skills/gh-workflow-suite/scripts/run_legacy_agent.py`, Claude first
and Grok only on proven pre-execution unavailability. Native writer Task launches
and identical-launch retries are replaced by that runner, including repair
and CI-fix rounds. All reviewer roles use the existing isolated
Claude/Codex paths described there; final Codex review stays Codex. Never use the
writer runner for a reviewer. Preserve explicit `--codex-only` when requested.


You are entering an automated **review-fix loop** for **PR #$ARGUMENTS**: one full review, then short rounds that verify the fixes.

## The Cycle

```
REQUIREMENTS ──► PLAN (fable) ──► DIFF (opus) ──► REVIEW (Codex) ──► FIXES (opus) ──► TESTS / CI
```

This command owns the last three boxes. In round 1 the reviewer receives **three inputs**:

1. **Original requirements** — linked issue(s) + PR description.
2. **Implementation plan** — `.pair/PLAN.md` written by the planner. Optional: when absent, the architecture gate is N/A and the review runs against requirements only. When a caller already produced an Implementation Report (plan-vs-diff adherence) it is passed too; otherwise the reviewer checks adherence itself under the architecture gate.
3. **The diff** — `HEAD` vs `origin/$BASE_BRANCH`, read by Codex in-sandbox.

The review is not code-diff-only. It evaluates the PR across **four gates**, and approval requires **all four** to pass, then **CI must be green**:

1. **Correctness** — does the changed code work, on realistic paths?
2. **Requirements** — does the PR deliver the acceptance criteria of its linked issue(s) and its own stated description?
3. **Architecture** — does the implementation follow the plan's Proposed Fix / Files / Side-Effects Trace, or did it deviate silently? This gate is also the plan-adherence check. (N/A without a plan)
4. **Security** — does the diff introduce or leave open a realistic vulnerability?

Every gate is also run through the **defect checklist**: race conditions, state inconsistencies, database issues, performance regressions, missing edge cases, missing tests.

## Severity Scale

| Level | Meaning | Blocks approval |
|---|---|---|
| **BLOCKER** | Will break production or lose data on a realistic path; realistic exploit with major blast radius; an explicit requirement is MISSING so the PR does not deliver the issue | yes |
| **HIGH** | Concrete bug on a documented/common path; exploit with limited blast radius or missing authz on a common path; explicit requirement PARTIAL; architecture deviation that changes a contract or invariant; the plan's primary failing test is absent | yes |
| **MEDIUM** | Bug needing uncommon conditions; performance regression without user-visible impact yet; missing edge-case test; hardening / defense-in-depth | no |
| **LOW** | Naming, style, minor cleanup, suggestions | no |

Findings carry an axis tag: `[CORRECTNESS]`, `[AC]`, `[ARCH]`, `[SECURITY]`, `[CI]`. Only BLOCKER and HIGH block; MEDIUM and LOW are recorded and, at most, opened as follow-ups.

## Rules

- **MAX_ROUNDS = 3** (`--max-rounds=N` overrides). Round 1 is the full review. Every later round is a **verification round**: Codex checks the fixes pushed since the SHA it last reviewed, and nothing else (Phase 1). Stop after the last round regardless: accepted findings are still fixed and pushed, the result is `MAX_ITERATIONS_REACHED`, and whatever Codex has not verified is listed in the summary. Why 3: on this suite's real PRs the first round found the real defects, and rounds past the third mostly found narrower variants of fixes already made.
- Each round: Codex reviews → if changes requested → you fix & push → Codex verifies the fixes. **Codex never edits code** — it reads, reproduces, and reports. Corrections are proposed in the finding and applied by the coder.
- **Default scope:** prefer fixes limited to files already changed by the PR. Do NOT request or perform unrelated refactors or broad architectural cleanup.
- After fixing, commit and push to the PR branch (do NOT create a new PR).
- **Approval = Codex LGTM AND the repository's gate green.** The gate is the required GitHub checks, or the repository's declared local gate commands on the exact final SHA (Phase 3.5 says which). A Codex LGTM with a failing, pending, or missing gate is `CI_FAILED` / `CI_MISSING`, never `APPROVED`. Only `--no-ci-gate` skips the gate, and then the result is reported as `APPROVED_NO_CI`, never `APPROVED`.
- **The loop never waits for a person.** A finding that cannot be fixed inside the scope rule is recorded and the loop goes on with the rest; the final result then says `BLOCKED`.
- When all gates pass and CI is green, print a summary and stop.

## Completeness / Security Carve-Out (overrides default scope)

The default "stay inside the diff" rule is for *code smells*. It does **not** apply to requirement gaps, plan deviations, or security holes:

- A finding is **NOT** dismissible as "scope expansion" if it is BLOCKER/HIGH and tagged `[AC]`, `[ARCH]`, or `[SECURITY]`.
- You MAY touch non-diff files **only** when the change is the *minimal direct fix* required to (a) satisfy an explicit acceptance criterion, (b) restore an invariant the plan's Side-Effects Trace named, or (c) close a realistic security hole on the PR's affected path. Codex must name the non-diff file and explain why the changed files alone cannot fix it.
- If the required fix is broad, architectural, risky, or needs a design or scope change → do **not** approve and do **not** hack it in. Record the finding and a concrete remediation plan in the PR body under `## Needs Léo`, keep fixing the other accepted findings, and never re-raise it. The final result is **BLOCKED** and the PR is reported as **incomplete** — never silently approve a half-delivered feature.

## Anti-Escalation Rule

Codex reviews tend to drift: a fix for "X is too weak" is answered with "X' is still too weak". When a verification round raises a stricter variant of a concern whose agreed fix was implemented, **dismiss** it as same-axis escalation and record it in the history. Re-engage only when Codex points to a concrete, *different* failure mode.

**Exemption:** anti-escalation and the "needs 3+ stacking conditions → MEDIUM" downgrade do **NOT** apply to `[AC]`, `[ARCH]`, or `[SECURITY]` findings. A confirmed unmet criterion, a confirmed plan deviation that breaks an invariant, or a confirmed vulnerability stays blocking regardless of likelihood — never downgrade it to make a round end.

## Phase 0: Setup & Context Gathering

1. Get PR info and checkout the branch:

```bash
PR_NUMBER=$(printf '%s' "$ARGUMENTS" | awk '{print $1}')
gh pr view "$PR_NUMBER" --json title,body,headRefName,baseRefName,files
if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree is not clean — commit or stash first." >&2
  git status --porcelain >&2
  exit 1
fi
START_REF=$(git symbolic-ref --short -q HEAD || git rev-parse HEAD)
gh pr checkout "$PR_NUMBER"
```

The clean-tree check is a hard stop, not a formality: `gh pr checkout` carries local changes onto the PR branch, and after every review this loop reverts whatever is uncommitted on the assumption that Codex left it. On a dirty tree that would delete the user's own work. Report the dirty paths and end the run; never stash or discard them yourself.

2. Determine and fetch the base branch:

```bash
BASE_BRANCH=$(gh pr view "$PR_NUMBER" --json baseRefName -q '.baseRefName')
git fetch origin "$BASE_BRANCH"
echo "Base branch: origin/$BASE_BRANCH"
```

3. Capture the PR's title and stated intent — these get baked into the review prompt so Codex can't drift into out-of-scope refactor requests:

```bash
PR_TITLE=$(gh pr view "$PR_NUMBER" --json title -q '.title')
PR_INTENT_ONE_LINE=$(gh pr view "$PR_NUMBER" --json body -q '.body' | awk '/^## Summary/{flag=1;next} /^## /{flag=0} flag && NF' | head -1)
PR_INTENT_ONE_LINE="${PR_INTENT_ONE_LINE:-$PR_TITLE}"
```

4. **INPUT 1a — PR context block** (full description + changed files) into a file:

```bash
PR_CONTEXT_FILE=$(mktemp -t nuclear-pr-context-XXXX.md)
gh pr view "$PR_NUMBER" \
  --json number,title,url,body,baseRefName,headRefName,files \
  --jq '"# PR #\(.number): \(.title)\nURL: \(.url)\nBase: \(.baseRefName)\nHead: \(.headRefName)\n\n## PR Description\n\(.body // "<empty>")\n\n## Changed Files\n\([.files[].path] | join("\n"))"' \
  > "$PR_CONTEXT_FILE"
```

5. **INPUT 1b — linked issue(s) with their acceptance criteria.** `closingIssuesReferences` is the primary source; the body regex is a fallback that also catches `Fixes #N` / `Resolves #N`:

```bash
ISSUE_CONTEXT_FILE=$(mktemp -t nuclear-issue-context-XXXX.md)
ISSUE_NUMBERS=$(
  {
    gh pr view "$PR_NUMBER" --json closingIssuesReferences \
      --jq '.closingIssuesReferences[]?.number'
    gh pr view "$PR_NUMBER" --json body --jq '.body // ""' |
      perl -0777 -ne 'while (/(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#([0-9]+)/ig) { print "$1\n" }'
  } | awk 'NF && !seen[$0]++'
)

: > "$ISSUE_CONTEXT_FILE"
if [ -n "$ISSUE_NUMBERS" ]; then
  while IFS= read -r ISSUE_NUMBER; do
    gh issue view "$ISSUE_NUMBER" \
      --json number,title,url,state,labels,body,comments \
      --jq '"## Issue #\(.number): \(.title)\nURL: \(.url)\nState: \(.state)\nLabels: \([.labels[].name] | join(", "))\n\n\(.body // "<empty>")\n" + (if (.comments | length) > 0 then "\n### Comments\n" + ([.comments[].body] | map("- " + .) | join("\n")) + "\n" else "" end)' \
      >> "$ISSUE_CONTEXT_FILE"
  done <<< "$ISSUE_NUMBERS"
else
  printf '%s\n' '<no linked issues found — derive requirements from the PR description only>' > "$ISSUE_CONTEXT_FILE"
fi
```

6. **INPUT 2 — implementation plan + Implementation Report.** Resolution order for the plan: `--plan=<path>` argument → `./.pair/PLAN.md` in the current worktree → none. For the report: `--report=<path>` → `./.pair/REPORT.md` → the most recent PR comment starting with `## Implementation Report` → none. Both are optional; the prompt states explicitly which one is missing so Codex does not guess. With a plan and no report, Codex does the adherence check itself (GATE 3) and you post its result (Phase 2).

```bash
PLAN_ARG=$(printf '%s' "$ARGUMENTS" | grep -o -- '--plan=[^ ]*' | cut -d= -f2-)
REPORT_ARG=$(printf '%s' "$ARGUMENTS" | grep -o -- '--report=[^ ]*' | cut -d= -f2-)
PLAN_FILE="${PLAN_ARG:-.pair/PLAN.md}"
REPORT_FILE="${REPORT_ARG:-.pair/REPORT.md}"

PLAN_CONTEXT_FILE=$(mktemp -t nuclear-plan-context-XXXX.md)
if [ -s "$PLAN_FILE" ]; then
  { printf '## Implementation Plan (%s)\n\n' "$PLAN_FILE"; cat "$PLAN_FILE"; printf '\n'; } > "$PLAN_CONTEXT_FILE"
  HAS_PLAN=1
else
  printf '%s\n' '<no implementation plan available — GATE 3 (architecture) is N/A; review against requirements only>' > "$PLAN_CONTEXT_FILE"
  HAS_PLAN=0
fi

REPORT_CONTEXT_FILE=$(mktemp -t nuclear-report-context-XXXX.md)
if [ -s "$REPORT_FILE" ]; then
  cat "$REPORT_FILE" > "$REPORT_CONTEXT_FILE"
else
  gh pr view "$PR_NUMBER" --json comments \
    --jq '[.comments[] | select(.body | startswith("## Implementation Report"))] | last | .body // empty' \
    > "$REPORT_CONTEXT_FILE"
fi
if [ -s "$REPORT_CONTEXT_FILE" ]; then HAS_REPORT=1; else
  HAS_REPORT=0
  printf '%s\n' '<no Implementation Report exists — do the plan-adherence check yourself under GATE 3 and report it under "## Plan Adherence">' > "$REPORT_CONTEXT_FILE"
fi
```

7. Initialize the **iteration history log** — a running record you maintain in memory throughout the loop — and the round counter. `REVIEWED_SHA` is the head Codex last reviewed; set it to `git rev-parse HEAD` each time a Codex run starts.

```
ITERATION_HISTORY = ""
ROUND = 1
```

## Phase 1: Run Codex Review

Round 1 uses the full prompt below: the three inputs, the four gates, the defect checklist, the severity scale and the mandatory finding format. Rounds 2 and later use the short verification prompt after it.

**Command form.** Run `codex exec - -s workspace-write --ephemeral --json` with the prompt on stdin, a writable `TMPDIR`, and Codex's default model (no `--model`, no `-c model=...`). `codex exec` rejects `--title`, `-a`/`--ask-for-approval` and `--full-auto`. Codex is told in-prompt to diff `HEAD` against `origin/$BASE_BRANCH`.

**Never use `codex exec review`.** It takes no custom prompt together with `--base`, rejects `-s` and so can never leave read-only, has hung silently after `turn.started` for 20–34 minutes on a small diff, and has returned a clean review where the same prompt through `codex exec` found two real defects and `VERDICT: CHANGES_REQUESTED`. A zero-finding review from it is not evidence of a clean branch: discard it and re-run through `codex exec`. These were measured on codex-cli 0.136.0; retest before trusting the subcommand on a newer version.

**Prompt template (round 1) — assemble into `$REVIEW_PROMPT`.** This is THE review prompt for every workflow in this suite (`/issue-pipeline`, `/drain-issues` invoke it by reference). Never substitute a bare word like `review` for it.

```
Review PR #$PR_NUMBER — "$PR_TITLE" against the ORIGINAL REQUIREMENTS and the IMPLEMENTATION PLAN below. This is a full review across four gates: correctness, requirements, architecture, and security, each run through an explicit defect checklist. Approval requires ALL gates to pass.

Do NOT rewrite the code. You review, reproduce, and report. Every correction you propose is applied by a separate coder after triage.

SCOPE
- Diff HEAD against origin/$BASE_BRANCH. Review only files changed in that diff, plus the directly-affected execution paths.
- The PR's stated intent is: $PR_INTENT_ONE_LINE.
- Do NOT request unrelated refactors or cleanup of code the PR did not touch (smells in untouched files are out of scope).
- YOU are the reviewer. Do NOT invoke the `gh-workflow-suite` skill, and do NOT run `scripts/run_review.py` or any other review gateway. Those spawn a nested reviewer subprocess which cannot initialize inside this sandbox (`failed to initialize in-process app-server client: Operation not permitted`), and the gateway then fails closed to `INCONCLUSIVE`/exit 6 with zero findings. Inspect the diff yourself and emit the report in your own final message.
- EXCEPTION — completeness/security carve-out: if satisfying an explicit acceptance criterion, restoring an invariant named in the plan's Side-Effects Trace, or closing a realistic security hole genuinely requires touching a non-diff file, you MAY raise it. Name the file and explain why changed files alone cannot fix it. If the fix is broad/architectural/risky, mark it BLOCKED with a remediation plan rather than waving it through.

=== INPUT 1: ORIGINAL REQUIREMENTS ===

PR:
$(cat "$PR_CONTEXT_FILE")

LINKED ISSUE(S):
$(cat "$ISSUE_CONTEXT_FILE")

=== INPUT 2: IMPLEMENTATION PLAN ===

$(cat "$PLAN_CONTEXT_FILE")

IMPLEMENTATION REPORT (plan-vs-diff adherence, when a verifier already produced one — its 🔀 diverged and ➕ unplanned items are the FIRST things to scrutinize):
$(cat "$REPORT_CONTEXT_FILE")

=== INPUT 3: THE DIFF ===
Run `git diff origin/$BASE_BRANCH...HEAD` yourself and read every hunk. Open surrounding code as needed to trace call sites, invariants, and state.

=== GATE 1: CORRECTNESS === (tag [CORRECTNESS])
- Does each changed path do what the requirements and plan say, on realistic inputs?
- Trace every modified function to its callers. What assumption of a caller not in the diff now breaks?
- If a CORRECTNESS finding requires stacking 3+ unlikely conditions to manifest, it is at most MEDIUM. (This downgrade does NOT apply to [AC], [ARCH], or [SECURITY] findings.)

=== GATE 2: REQUIREMENTS === (tag [AC])
- Extract acceptance criteria from the linked issue bodies/comments AND the PR description. Prefer explicit sections named "Acceptance Criteria", "AC", "Requirements", "Done When", "Definition of Done", or checklist items. If a plan exists, its Acceptance Criteria section is also a source.
- If no explicit AC exists, infer only concrete, user-visible requirements actually stated by the issue/PR. Mark those as "inferred". Do NOT invent requirements.
- Produce this matrix:

## AC Coverage Matrix
| Criterion | Source | Status | Evidence | Severity |
|---|---|---|---|---|
| <criterion> | Issue #N / PR body / PLAN.md / inferred | Covered / Partial / Missing / N/A | file:line, test, or behavior | none / BLOCKER[AC] / HIGH[AC] / MEDIUM[AC] |

AC severity rules:
- An explicit criterion that is MISSING = BLOCKER[AC]. PARTIAL = HIGH[AC]. Both block — LGTM is forbidden while any explicit AC is Missing/Partial without a recorded non-blocking rationale.
- An "inferred" criterion that is ambiguous = MEDIUM[AC] unless the PR explicitly claims to satisfy it.
- Also flag any place where the PR DESCRIPTION claims behavior the diff does not actually implement (description drift) as HIGH[AC].

=== GATE 3: ARCHITECTURE === (tag [ARCH]) — N/A if no implementation plan was provided; say so and skip.
- Compare the diff against the plan's Proposed Fix, Files & Line Numbers, and Side-Effects Trace.
- If an Implementation Report was provided, start from its 🔀 diverged and ➕ unplanned items.
- If none was provided, do the adherence check here. Walk the plan's Acceptance Criteria, Files & Line Numbers, Test Plan and Side-Effects Trace items against the diff. Before calling an item diverged or missing, look for it under another name or location — a rename or a move is not a miss. Also note every hunk that maps to no plan item; collapse mechanical noise (imports, formatting, lockfiles) into one line. Report it under `## Plan Adherence`: one summary line (`N items checked · N as planned · N diverged · N missing · N unplanned`), then ONLY the diverged, missing and unverifiable items and the unplanned hunks, each with file:line evidence. Do not list the items that match.
- For each diverged or unplanned item: is the deviation an improvement, neutral, or does it break an invariant/assumption the plan recorded? Only the last is a finding. A missing Acceptance Criteria or Test Plan item is a finding under GATE 2 or the defect checklist.
- A deviation that changes a public contract, a shared-state invariant, a locking/dedup/cache discipline, or the failure-handling strategy the plan specified = HIGH[ARCH]. Escalate to BLOCKER[ARCH] only if it also causes production breakage or data loss.
- Unplanned changes that touch code outside the plan's Files list without a stated reason = MEDIUM[ARCH] (HIGH if they alter behavior on a common path).
- The plan's "What I Am Most Likely Wrong About" paragraph: did the implementation confirm or refute that weak assumption? Report which.

=== GATE 4: SECURITY === (tag [SECURITY])
Perform an explicit security review of changed files and directly-affected paths. Check at least:
- Injection: SQL, NoSQL, LDAP, OS/shell command, template, header, log injection
- XSS / HTML injection / unsafe rendering / open redirects
- Authn/authz: missing checks, IDOR, tenant isolation, privilege escalation
- Secrets: hardcoded credentials, token/secret leakage, secrets in logs or error messages
- Input validation, output encoding, path traversal, unsafe file upload
- SSRF, unsafe URL fetching, open-proxy behavior
- Unsafe deserialization, prototype pollution, XXE
- CSRF / session / cookie / token handling
- Crypto, randomness, password-hashing misuse
- Race conditions / TOCTOU on security-sensitive operations
- Dependency/lockfile changes introducing known-risky packages

Security severity (exploitability, NOT frequency — a low-likelihood auth bypass is still high severity):
- BLOCKER[SECURITY]: realistic exploit → auth bypass, RCE, secret/data exfiltration, cross-tenant access, destructive action, or major privacy breach.
- HIGH[SECURITY]: realistic exploit with limited blast radius, missing authz on a common path, meaningful validation gap, or sensitive info exposure.
- MEDIUM[SECURITY]: hardening / defense-in-depth / theoretical concern with no concrete exploit path.

=== DEFECT CHECKLIST (apply under every gate; each item needs an explicit yes/no with evidence) ===
- Race conditions: concurrent callers, async ordering, unguarded read-modify-write, retries that duplicate side effects, detached tasks without supervision.
- State inconsistencies: partial updates without rollback, caches/dedup sets/in-memory state that diverge from the source of truth, invariants held on one path but not another (set on write, not checked on read, or vice versa).
- Database issues: missing/irreversible migrations, transaction boundaries, missing indexes on new query patterns, N+1, constraint/uniqueness violations, nullable columns the code assumes non-null, schema/ORM drift.
- Performance regressions: new O(n²) over user-sized collections, unbounded queries, blocking I/O on hot paths, chatty loops over network/DB, memory growth without bound.
- Missing edge cases: empty/null/zero, boundaries, unicode/encoding, timezones, very large inputs, error paths of every new external call, cancellation/timeouts.
- Missing tests: the plan's failing-first test exists and asserts the stated behavior (HIGH if absent); every new branch/edge case above has coverage (MEDIUM if not); regression surface named in the plan still passes. If the sandbox allows, RUN the test suite and report the result.

=== SEVERITY SCALE ===
- BLOCKER: will break production or lose data on a realistic path; realistic exploit with major blast radius; explicit requirement MISSING.
- HIGH: concrete bug on a documented/common path; limited-blast-radius exploit or missing authz on a common path; explicit requirement PARTIAL; plan deviation breaking a contract/invariant; the plan's primary test absent.
- MEDIUM: bug needing uncommon conditions; performance regression without user-visible impact yet; missing edge-case test; hardening.
- LOW: naming, style, minor cleanup.
Only BLOCKER and HIGH block approval. Use them only when the evidence supports them — do not inflate.

=== FINDING FORMAT (mandatory for EVERY finding, all severities) ===
### [<SEVERITY>][<AXIS>] <one-line title>
- File: <path>:<line-range>
- Relevant code:
  ```
  <the exact lines, quoted>
  ```
- Why it is a problem: <mechanism, not adjective — what invariant/requirement/plan item is violated>
- Reproduction scenario: <concrete inputs/state → observed wrong behavior. For [AC]/[ARCH]: the criterion or plan item and the evidence it is unmet.>
- Proposed correction: <specific change — what to do at that site; a short diff sketch if it clarifies. Do NOT apply it.>


OUTPUT CONTRACT
- Sections, in order: `## Findings` (grouped BLOCKER → HIGH → MEDIUM → LOW, each in the mandatory format), `## AC Coverage Matrix`, `## Plan Adherence` (only when you did the adherence check yourself), `## Architecture Summary` (or "N/A — no plan"), `## Security Summary`, `## Defect Checklist` (one line per checklist item: yes/no + evidence), `## Tests` (what you ran, or why you could not).
- End with EXACTLY one line:
  VERDICT: LGTM
  VERDICT: CHANGES_REQUESTED
  VERDICT: BLOCKED
- Use LGTM only when ALL of these hold:
  * no BLOCKER/HIGH [CORRECTNESS] findings remain,
  * no BLOCKER/HIGH [AC] findings remain (no explicit AC is Missing or Partial without a recorded non-blocking rationale),
  * no BLOCKER/HIGH [ARCH] findings remain (or the gate is N/A),
  * no BLOCKER/HIGH [SECURITY] findings remain.
- Use BLOCKED when a blocking [AC]/[ARCH]/[SECURITY] finding requires a broad/architectural/risky fix that should not be jammed into this PR.
- If the diff is clean across all gates, approve with LGTM — do not invent findings to justify a round.
```

**Prompt template (rounds 2 and later) — the verification round.** It is deliberately narrow: Codex already reviewed the whole diff in round 1, so later rounds only check the fixes.

```
Verification round $ROUND for PR #$PR_NUMBER — "$PR_TITLE". You reviewed this PR at $REVIEWED_SHA. This round checks the fixes made since then and nothing else.

Do NOT rewrite the code. You review, reproduce, and report.

SCOPE
- Run `git diff $REVIEWED_SHA..HEAD` and read every hunk. That fix diff, plus the execution paths it directly affects, is the whole scope of this round.
- Do not re-review code that has not changed since $REVIEWED_SHA.
- YOU are the reviewer. Do NOT invoke the `gh-workflow-suite` skill, and do NOT run `scripts/run_review.py` or any other review gateway.

REQUIREMENTS (reference only):
$(cat "$ISSUE_CONTEXT_FILE")
The implementation plan, when one exists, is at $PLAN_FILE.

PREVIOUS ROUNDS:
$ITERATION_HISTORY

TASK
1. For every FIXED entry above: does the fix diff resolve that finding's reproduction scenario? If not, name the SPECIFIC remaining bug — do not re-raise the whole axis.
2. Does the fix diff introduce a NEW BLOCKER or HIGH on a realistic path? Check the changed hunks for races, state inconsistencies, database issues and broken callers.
3. Run the tests the fixes touch, if the sandbox allows, and report the result.
- Do not re-raise DISMISSED, RECORDED, NOTED or BLOCKED entries.
- A stricter variant of a concern whose agreed fix was implemented is not a new finding; only a concrete, different failure mode is. This never softens an [AC], [ARCH] or [SECURITY] fix that did not resolve its finding.

<insert the SEVERITY SCALE and FINDING FORMAT blocks of the round 1 template here, unchanged>

OUTPUT CONTRACT
- Sections, in order: `## Fix Verification` (one line per FIXED entry: RESOLVED or NOT RESOLVED, with evidence), `## Findings` (new BLOCKER/HIGH in the mandatory format; MEDIUM/LOW as one line each), `## Tests` (what you ran, or why you could not).
- End with EXACTLY one line:
  VERDICT: LGTM
  VERDICT: CHANGES_REQUESTED
  VERDICT: BLOCKED
- Use LGTM only when every FIXED entry is RESOLVED and the fix diff adds no BLOCKER/HIGH finding.
```

Assemble the prompt first and write it to a file: a verification prompt carries the `REVIEWED_SHA` of the *previous* Codex run, so `git diff $REVIEWED_SHA..HEAD` is the fix diff. Only after the prompt is written, set `REVIEWED_SHA=$(git rev-parse HEAD)` — the commit this run reviews — and run the prompt through the **watchdog runner** below. Updating `REVIEWED_SHA` before the prompt is built makes the fix diff empty and the round verifies nothing. Capture stdout and stderr; parse the captured JSONL.

**Why `workspace-write` and a writable `TMPDIR`.** Under `-s read-only` the sandbox denies every temp directory, so the `gh-workflow-suite` gateway self-test fails (`No usable temporary directory found`), that skill fails closed to `VERDICT: BLOCKED` with zero findings, and Codex cannot run a single test. `workspace-write` with a writable `TMPDIR` fixes both. It does not mean Codex edits your code: the prompt is read-and-report, and after every run `git status --porcelain` must be empty. If Codex left edits, the runner reverts them; note it in the iteration history.

```bash
# Write the prompt to a file: avoids ARG_MAX and shell-quoting issues. If you
# assembled $REVIEW_PROMPT with cat/heredoc, make sure the PR/issue/plan bodies
# were appended RAW (never via an unquoted heredoc) or backticks in the bodies
# get command-substituted.
REVIEW_PROMPT_FILE=$(mktemp -t nuclear-review-prompt-XXXX.md)
printf '%s' "$REVIEW_PROMPT" > "$REVIEW_PROMPT_FILE"

CODEX_OUT=$(mktemp -t codex-review-out-XXXX.jsonl)
CODEX_ERR=$(mktemp -t codex-review-err-XXXX.log)

# Writable TMPDIR for the codex child. REQUIRED: the gateway self-test and any
# test runner Codex invokes both need a usable temp dir. If your harness gives
# you a session scratchpad, point this at it instead (verified-good); mktemp -d
# is the portable default.
CODEX_TMPDIR=$(mktemp -d -t nuclear-codex-tmp-XXXX)
mkdir -p "$CODEX_TMPDIR" && [ -w "$CODEX_TMPDIR" ] || {
  echo "FATAL: no writable TMPDIR for codex ($CODEX_TMPDIR)" >&2; return 1 2>/dev/null || exit 1; }

# Watchdog runner. macOS has no `timeout`/`setsid`, so we background codex and
# kill it if its JSONL output stops growing for STALL_SECS while still alive
# (the silent-hang signature), or if it exceeds MAX_SECS overall.
# NOTE: this script sleeps internally — if your harness blocks foreground
# `sleep`, launch this whole block as a background Bash command (run_in_background)
# and read $CODEX_OUT when notified.
run_codex() {
  local label="$1"; shift            # remaining args = codex argv
  : > "$CODEX_OUT"; : > "$CODEX_ERR"
  ( cat "$REVIEW_PROMPT_FILE" | TMPDIR="$CODEX_TMPDIR" "$@" > "$CODEX_OUT" 2> "$CODEX_ERR" ) &
  # STALL_SECS=420: codex legitimately goes >150s between JSONL events during
  # long reasoning — 150 killed healthy runs mid-review (PARTIAL_REVIEW).
  local pid=$! STALL_SECS=420 MAX_SECS=1800 last=0 stalled=0 elapsed=0 now
  while kill -0 "$pid" 2>/dev/null; do
    sleep 15; elapsed=$((elapsed+15))
    now=$(wc -l < "$CODEX_OUT" 2>/dev/null | tr -d ' '); now=${now:-0}
    if [ "$now" -gt "$last" ]; then last="$now"; stalled=0; else stalled=$((stalled+15)); fi
    if [ "$stalled" -ge "$STALL_SECS" ] || [ "$elapsed" -ge "$MAX_SECS" ]; then
      echo "[$label] watchdog kill: stalled=${stalled}s elapsed=${elapsed}s last=${last} events" >&2
      kill "$pid" 2>/dev/null; pkill -P "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
      return 124
    fi
  done
  wait "$pid" 2>/dev/null; return 0
}

# Parse ALL agent_message events. Codex streams substantive findings across
# intermediate messages and may hang before the final consolidated one; prefer
# the last message carrying a VERDICT line or the AC matrix, else emit every
# streamed message tagged PARTIAL_REVIEW so a hang-before-summary still surfaces
# the findings.
parse_review() {
  python3 - "$CODEX_OUT" <<'PY'
import json, sys
msgs = []
with open(sys.argv[1]) as f:
    for line in f:
        line = line.strip()
        if not line: continue
        try: event = json.loads(line)
        except Exception: continue
        if event.get("type") == "item.completed":
            item = event.get("item", {})
            if item.get("type") == "agent_message" and item.get("text"):
                msgs.append(item["text"])
if not msgs:
    print("NO_REVIEW_OUTPUT"); sys.exit()
final = [m for m in msgs if "VERDICT:" in m or "AC Coverage Matrix" in m]
if final:
    print(final[-1])
else:
    print("PARTIAL_REVIEW (no VERDICT line — codex likely hung before final summary):\n\n"
          + "\n\n---\n\n".join(msgs))
PY
}

# Single path: `codex exec` with a writable sandbox. The `codex exec review`
# subcommand is deliberately NOT used — it rejects `-s`, so it is permanently
# stuck read-only and can never satisfy the gateway self-test or run a test.
# It has also hung silently on every observed run and silently dropped findings.
# The in-prompt "diff HEAD vs origin/$BASE_BRANCH" instruction makes `exec` a
# faithful substitute.
run_codex "exec-workspace-write" codex exec - -s workspace-write --ephemeral --json
REVIEW_TEXT=$(parse_review)

# One retry on empty/partial output (transient model or network stall).
if [ "$REVIEW_TEXT" = "NO_REVIEW_OUTPUT" ] || printf '%s' "$REVIEW_TEXT" | grep -q '^PARTIAL_REVIEW'; then
  echo "codex exec produced empty/partial output — retrying once" >&2
  run_codex "exec-workspace-write-retry" codex exec - -s workspace-write --ephemeral --json
  REVIEW_TEXT=$(parse_review)
fi

# Surface a gateway-preflight failure explicitly: it is NOT a code finding, but
# it does mean the review ran degraded (no test execution). See Phase 2.
if grep -qi 'No usable temporary directory\|gateway.*\(self-test\|preflight\)' "$CODEX_ERR" "$CODEX_OUT" 2>/dev/null; then
  echo "WARNING: gateway preflight failed despite writable TMPDIR ($CODEX_TMPDIR) — treat any BLOCKED verdict as infra, not code" >&2
fi

# Codex must not have edited the worktree. If it did, revert and record it.
if [ -n "$(git status --porcelain)" ]; then
  echo "WARNING: codex left worktree edits during review — reverting" >&2
  git status --porcelain >&2
  git checkout -- . && git clean -fd
fi

echo "$REVIEW_TEXT"
```

(Note: `--base` is deliberately omitted. Codex infers the diff from the in-prompt instruction to diff `HEAD` vs `origin/$BASE_BRANCH`.)

This may take 3-10 minutes (longer if the retry fires). That is normal — Codex is doing a thorough, file-aware review, and with `workspace-write` it may also be running the test suite.

## Phase 2: Parse the Review

Read the final `VERDICT:` line — it is authoritative. Then cross-check against the findings (in a verification round, also against `## Fix Verification`: any `NOT RESOLVED` line means changes are requested):

1. **`VERDICT: LGTM`** (and no `BLOCKER`/`HIGH` findings of any axis remain) → Codex gate passed, go to **Phase 3.5 (CI gate)**.
2. **`VERDICT: CHANGES_REQUESTED`**, or any `BLOCKER`/`HIGH` finding (`[CORRECTNESS]`, `[AC]`, `[ARCH]`, `[SECURITY]`) present → proceed to Phase 3.
3. **`VERDICT: BLOCKED`** → **count the findings before acting; the verdict line alone is not the signal.** There are three distinct causes:
   - **Real block** — a BLOCKER/HIGH `[AC]`/`[ARCH]`/`[SECURITY]` finding needs a fix too big for this PR. Do NOT approve. Record it with the remediation plan under `## Needs Léo` in the PR body, then go to Phase 3 for any other BLOCKER/HIGH finding in the same review. (Inside `/issue-pipeline` the triager confirms the block first: only findings it sorts into `Needs Léo` are recorded; one it accepts is fixed in Phase 3.) The loop ends when only `Needs Léo` items remain, and the final result is **BLOCKED**.
   - **Degraded** — the gateway failed but Codex inspected the diff anyway and returned real findings (look for "findings come from manual committed-diff inspection"). **The findings are valid** — treat them on their merits and continue the loop.
   - **Infra abort** — zero findings, and the prose blames Codex's own tooling ("Gateway self-check failed"; "Blocker is review infrastructure, not requested code changes"). This is a **failed** review, not an approval and not a code block. Re-run with a writable `TMPDIR` and `-s workspace-write`. If it still aborts, say the review is **inconclusive** — never approve on it, and never present your own test runs as if they were the independent gate.
4. **`NO_REVIEW_OUTPUT`** → DO NOT treat as approved. Empty output means Codex failed to run AND the retry also produced nothing. Inspect `$CODEX_ERR` for the cause (auth, rate-limit, ARG_MAX, prompt-too-large, network). The runner already retried once; do not loop indefinitely. If still empty, abort the loop and report status `inconclusive` with the stderr head — never auto-merge on inconclusive review.
5. **`PARTIAL_REVIEW …`** (prefix) → Codex did real analysis but hung before the final consolidated VERDICT/AC-matrix message. The streamed `agent_message`s are included — read them. If they contain substantive across-the-gates findings with **no `BLOCKER`/`HIGH`** (Codex's text explicitly confirming the fix/clean gates), treat it like a clean run for gating purposes but, per the verdict-line-unreliability rule, **require two such consecutive BLOCKER/HIGH-free runs** before passing to the CI gate. The corroborating run repeats the same round and does not count toward `MAX_ROUNDS`. If any `BLOCKER`/`HIGH` is present in the streamed text, proceed to Phase 3. Do NOT approve on a single partial with no corroboration.
6. **Format drift** — if a finding is missing any of the five mandatory fields (file, relevant code, why, reproduction, proposed correction), do not discard it. Triage it on its merits, and in the next iteration's history note `<finding> — incomplete format; supply reproduction + correction`. A finding without a reproduction scenario cannot be `BLOCKER`; cap it at `HIGH` until Codex supplies one (this cap does NOT apply to `[AC]`/`[SECURITY]`).

Print the full review text (including the AC Coverage Matrix and Defect Checklist) so the user can see what Codex found.

**Round 1 only — keep the adherence record.** If `HAS_PLAN=1` and `HAS_REPORT=0`, take the review's `## Plan Adherence` section, post it on the PR as a comment headed `## Implementation Report — PR #$PR_NUMBER`, and write the same text to `.pair/REPORT.md` (gitignored, never committed). That comment is the durable plan-vs-reality record. If Codex returned no such section, say so in the summary; do not launch a separate verifier for it.

## Phase 3: Fix Issues

For each `BLOCKER` and `HIGH` finding, first classify it:

- **`[AC]`, `[ARCH]`, or `[SECURITY]` finding** → the carve-out applies. Fix it even if it touches a non-diff file, **provided** the fix is minimal and direct. If the fix is broad/architectural/risky → record it under `## Needs Léo` (final result **BLOCKED**), do not jam it in, and continue with the other findings. **Never** dismiss an `[AC]`/`[ARCH]`/`[SECURITY]` finding as scope expansion or same-axis escalation.
  - `[ARCH]` nuance: if the deviation is a *better* path than the plan and breaks no recorded invariant, the fix is to **record the deviation** (PR body + iteration history, and update `.pair/PLAN.md` if it exists) rather than to revert the code. Codex's finding must have named a broken invariant to require a code change.
- **Same-axis escalation** (correctness concern from a prior iteration, now a stricter variant of an already-agreed fix): **dismiss** per the Anti-Escalation Rule. Record in history. Do not fix.
- **Scope expansion** of a *correctness/smell* finding (fix requires editing untouched files or restructuring unrelated code): **dismiss** as out-of-scope. Record in history with a one-line follow-up note. Do not fix.
- **Genuine new correctness bug on a realistic path**: fix it.

`MEDIUM`/`LOW` findings: never fix in-loop. Record them as `NOTED` and open a single follow-up issue for them at the end. Leave out of that issue whatever the accepted fixes already resolved along the way; when nothing is left, open no issue.

Send the accepted findings and the following instructions as a private prompt
to `run_legacy_agent.py --role fixer --model opus` per the mandatory dispatch
contract. Require JSON with `status` and a summary of changed files/tests. Wait
for success, inspect the changes, and independently validate before committing.
The current host must not apply these fixes inline, bypassing the fallback.

For each issue in the fixer prompt:

1. Read the file mentioned in the review — the finding's "Relevant code" block tells you the exact site
2. Understand the issue Codex described; verify the reproduction scenario is real
3. Start from the "Proposed correction", but fix the root cause — do not apply a correction you can see is wrong just because it was proposed
4. Make only the companion changes the fix needs. Add at most one regression test per accepted BLOCKER/HIGH fix, encoding the finding's reproduction scenario, and only when no existing test already fails on it and the repository's test setup can express it without new machinery. Any other test idea is `NOTED`. If the fix sprawls beyond the carve-out, reclassify it as `Needs Léo`.

After all fixes:

```bash
# Stage only the files the fixer reported and you inspected. Never `git add -A`,
# never `.pair/`.
git add <file> [<file> ...]
git commit -m "fix: address Codex review feedback (round N)

Fixed issues:
- [BLOCKER][CORRECTNESS] description...
- [HIGH][AC] description...
- [HIGH][ARCH] description...
- [HIGH][SECURITY] description..."
git push
```

### Update Iteration History

After each round (fixed or dismissed), append a summary to `ITERATION_HISTORY`. This is passed to Codex in the next verification round.

For each issue Codex raised, record ONE outcome:

```
Iteration N:
- [BLOCKER][CORRECTNESS] <issue> → FIXED: <what you changed, file:line>
- [HIGH][AC] <criterion> → FIXED: <what you changed, file:line>
- [HIGH][ARCH] <deviation> → FIXED: <reverted to plan / invariant restored> | RECORDED: <better path, no invariant broken; plan updated>
- [HIGH][SECURITY] <vuln> → FIXED: <what you changed>
- [HIGH][CORRECTNESS] <issue> → DISMISSED (escalation): same axis as iter K's <finding>; stricter variant of already-fixed concern
- [HIGH][CORRECTNESS] <issue> → DISMISSED (out-of-scope): would require editing <file> the PR does not touch; follow-up issue
- [BLOCKER][AC] <criterion> → BLOCKED: needs <broad change>; recorded under 'Needs Léo'; PR incomplete
- [MEDIUM][...] <issue> → NOTED (non-blocking; follow-up)
- [LOW][...] <issue> → NOTED
```

Then set `ROUND = ROUND + 1`. If `ROUND <= MAX_ROUNDS`, go back to **Phase 1** and run a verification round against the `REVIEWED_SHA` of the previous Codex run. Otherwise stop: the result is `MAX_ITERATIONS_REACHED`, and the fixes pushed after the last Codex run go into the summary as unverified.

## Phase 3.5: CI Gate

Runs only after Codex returns LGTM (Phase 2 case 1, or two corroborating PARTIAL_REVIEWs). Skipped only with `--no-ci-gate`, and then the final result is `APPROVED_NO_CI`.

### Gate policy

Decide the policy once per PR, before waiting on anything:

1. `--gate=github` or `--gate=local` in `$ARGUMENTS` decides it.
2. Otherwise read the repository's own instructions (`CLAUDE.md`, then `AGENTS.md`, at the repository root). The policy is `local` only when they state that hosted CI is disabled or that local gates are the merge evidence, **and** name the commands to run.
3. Otherwise the policy is `github`.

A PR that merely reports zero checks never selects `local` by itself: under `github` that is `CI_MISSING`.

**`local` policy.** The orchestrator runs the gate itself; it never accepts a coder's or Codex's report of having run it.

1. Take the commands the repository's instructions require for the surfaces this diff touches (for example a universal gate plus a platform gate when that platform's files changed).
2. In the checkout of the PR branch (the pipeline's worktree, or this clone when `/full-review` runs on its own), confirm `git status --porcelain` is empty and `git rev-parse HEAD` equals the pushed PR head. Run each command there, as a background Bash command when it can outlive the foreground limit.
3. Every command exits 0 → `CI_GREEN`. Any command exits nonzero → `CI_FAILED: <command>`; the failing output is the job log for the `[BLOCKER][CI]` finding. A command that cannot run (missing tool, service, simulator, credentials) → `CI_MISSING: <command>`.
4. Post one PR comment with the evidence: head SHA, each command, its exit code and the last lines of its output. If the head changes afterwards, the evidence is void and the gate runs again.

Then act on the result exactly as below. The rest of this phase describes the `github` policy.

**Rule (from global CLAUDE.md, restated so it cannot be waived in-loop):** a required check that did not run is missing evidence, not a pass. A billing, quota, runner, or provider failure explains why it did not run; it never satisfies it. Ad-hoc local test runs — the coder's, the fixer's or Codex's — do not substitute for the required status context. The only local evidence that counts is the declared gate of a `local`-policy repository, run as above.

```bash
# Wait for checks on the PR head to settle. gh has no non-interactive
# "wait for checks" that also reports missing contexts, so poll. NOTE: sleeps
# internally — run as a background Bash command if the harness blocks
# foreground sleep, same as the codex watchdog.
HEAD_SHA=$(git rev-parse HEAD)
CI_MAX_SECS=1800; CI_ELAPSED=0
while :; do
  CHECKS_JSON=$(gh pr checks "$PR_NUMBER" --json name,bucket,state,link 2>/dev/null || echo '[]')
  PENDING=$(printf '%s' "$CHECKS_JSON" | python3 -c 'import json,sys; print(sum(1 for c in json.load(sys.stdin) if c.get("bucket")=="pending"))')
  [ "$PENDING" = "0" ] && break
  [ "$CI_ELAPSED" -ge "$CI_MAX_SECS" ] && { echo "CI still pending after ${CI_MAX_SECS}s" >&2; break; }
  sleep 30; CI_ELAPSED=$((CI_ELAPSED+30))
done

# Required contexts from branch protection (404 = no protection → every reported check is treated as required).
REQUIRED=$(gh api "repos/{owner}/{repo}/branches/$BASE_BRANCH/protection/required_status_checks" --jq '.contexts[]' 2>/dev/null || true)

CI_RESULT=$(printf '%s' "$CHECKS_JSON" | REQUIRED="$REQUIRED" python3 -c '
import json, os, sys
checks = json.load(sys.stdin)
required = [r for r in os.environ.get("REQUIRED","").splitlines() if r.strip()]
by_name = {c["name"]: c for c in checks}
if required:
    missing = [r for r in required if r not in by_name]
    fails   = [r for r in required if r in by_name and by_name[r]["bucket"] in ("fail","cancel")]
    pending = [r for r in required if r in by_name and by_name[r]["bucket"]=="pending"]
else:
    missing = [] if checks else ["<no checks reported on this PR>"]
    fails   = [c["name"] for c in checks if c["bucket"] in ("fail","cancel")]
    pending = [c["name"] for c in checks if c["bucket"]=="pending"]
if fails:     print("CI_FAILED: " + ", ".join(fails))
elif missing or pending: print("CI_MISSING: " + ", ".join(missing+pending))
else:         print("CI_GREEN")
')
echo "$CI_RESULT"
```

Act on the result:

- **`CI_GREEN`** → **APPROVED**. Go to Phase 4.
- **`CI_FAILED: <checks>`** → pull the failing job log (`gh run view <run-id> --log-failed`, run id from the check's `link`), turn each distinct failure into a `[BLOCKER][CI]` finding in the iteration history (file, failing test/step, error text, proposed fix), and go back to **Phase 3** to fix it. After the fix is pushed, run one verification round on it (a CI fix is code), then this gate again. These CI-fix rounds do not count toward `MAX_ROUNDS`; after two of them report `CI_FAILED` and stop. If the failure is unrelated to the PR (flaky test, base-branch breakage confirmed by the same failure on `origin/$BASE_BRANCH`), say so with the evidence, re-run the check once (`gh run rerun <run-id> --failed`), and if it still fails report `CI_FAILED` — do not approve.
- **`CI_MISSING: <checks>`** → the PR is **not approved**. Report `CI_MISSING` with the list of contexts (or local gate commands) that never ran and the reason if visible (`gh run list --branch <head> --limit 5` — a run that never started, a billing/quota message, a runner error; or the missing tool for a local gate). Do not retry indefinitely; do not touch branch protection; do not present an ad-hoc test run as a substitute. The user must restore the gate and rerun the same SHA.

## Phase 4: Approved — Summary

When Codex LGTM + gate green (or max iterations reached / BLOCKED / CI_FAILED / CI_MISSING), print:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅ PR #$PR_NUMBER — Review Complete
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Rounds: N of MAX_ROUNDS (round 1 full review, later rounds verify the fixes)
Result: APPROVED / APPROVED_NO_CI / MAX_ITERATIONS_REACHED / BLOCKED / CI_FAILED / CI_MISSING / INCONCLUSIVE

Inputs:
- Requirements: Issue #N (+ PR body) / PR body only
- Plan:         <path> / none (architecture gate N/A)
- Report:       <path or PR comment> / produced by round 1 (Plan Adherence) / none

Gate status:
- Correctness:  PASS / N open
- Requirements: PASS (all explicit criteria covered) / N missing-or-partial
- Architecture: PASS / N/A / N deviations breaking invariants
- Security:     PASS / N open
- CI:           GREEN (<checks> | local: <commands> @ <sha>) / FAILED (<checks>) / MISSING (<contexts>) / SKIPPED (--no-ci-gate)

AC Coverage Matrix (final):
[the round 1 matrix; verification rounds do not produce a new one, so update each line a fix touched from the `## Fix Verification` results and mark it "(verified in round N)"; a line whose fix was pushed after the last Codex run is "(fix unverified)"]

Defect Checklist (final):
[the round 1 checklist lines, updated the same way]

Review History:
- Round 1 (full): [summary]
- Round 2 (verification): [summary]
...

Fixes Applied:
- [list of commits pushed]

Fixes not verified by Codex (pushed after the last round, if any):
- [commit + finding]

Needs Léo (if any — also in the PR body):
- [blocked item + remediation plan]

Follow-up issue opened (if any):
- #K: [NOTED findings batched]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Then put the checkout back where the run found it: `git checkout "$START_REF"`. Inside a pipeline worktree that is the PR branch itself, so nothing moves.

## Important Notes

- **Three inputs in round 1:** requirements (issue + PR body), plan (`.pair/PLAN.md`, plus an Implementation Report when a caller made one), diff. A review that ran without the plan when one existed is a degraded review — say so in the summary. `/issue-pipeline` passes `--plan=<worktree>/.pair/PLAN.md` and lets round 1 do the adherence check; `/drain-issues` also passes `--report=<worktree>/.pair/REPORT.md` from its own verification phase.
- **Sandbox and command form:** see Phase 1. `codex exec - -s workspace-write --ephemeral --json` with a writable `TMPDIR`; never `codex exec review`. Parse **all** `agent_message` events, not just the last — `exec` may hang before the final summary, and its intermediate messages carry the real findings (`PARTIAL_REVIEW`). macOS lacks `timeout`/`setsid`, so the watchdog backgrounds codex and kills on stall (STALL_SECS=420 / MAX_SECS=1800; 150s killed healthy runs mid-review).
- The iteration history is passed to Codex in every verification round so it knows what was fixed/dismissed. If Codex re-raises a *correctness* issue already dismissed, skip it. **Never** skip a re-raised `[AC]`/`[ARCH]`/`[SECURITY]` issue on those grounds.
- Approval is gated on the `VERDICT:` line AND zero open BLOCKER/HIGH across all gates AND the repository's gate green (Phase 3.5) — not on fuzzy phrases like "looks good", and never on an ad-hoc test run standing in for the gate.
- Preserve the PR's original intent. The only sanctioned scope expansion is the minimal direct fix for an explicit AC gap, a broken plan invariant, or a real security hole.
