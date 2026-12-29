# claude-workflows

A collection of slash commands for [Claude Code](https://docs.anthropic.com/en/docs/claude-code) that automate the full developer workflow — from issue creation to PR merge.

Drop these into `~/.claude/commands/` and get a complete CI-like pipeline inside your terminal.

This repo also includes a user-global Codex skill source under
[`skills/gh-workflow-suite`](skills/gh-workflow-suite) — the same cycle run
from the Codex side, mirrored: **Codex plans, a fresh Claude Opus process
implements, a fresh Codex process reviews** (Astra / Opus / Astra), with
Claude as the sticky review fallback and a CI gate before anything is marked
ready. Install it with the bundled installer to use the workflows from any
repository.

## Quick overview

| Command | Description |
|---------|-------------|
| [`/commit`](#commit) | Stage changes and create conventional commits |
| [`/pr`](#pr) | Create detailed PRs with documentation and changelog |
| [`/fix-issue`](#fix-issue) | End-to-end issue fix with worktrees and TDD |
| [`/quick-fix`](#quick-fix) | Autonomous fix — minimal checkpoints, max speed |
| [`/create-issue`](#create-issue) | Create well-structured GitHub issues |
| [`/review-pr`](#review-pr) | Review a PR for changelog alignment and merge safety |
| [`/review-changes`](#review-changes) | Meticulous diff review for breaking changes |
| [`/scan-debt`](#scan-debt) | Scan for tech debt, code smells, and security issues |
| [`/batch-issues`](#batch-issues) | Process multiple issues in parallel |
| [`/drain-issues`](#drain-issues) | Dependency-aware wave processing until backlog is empty |
| [`/issue-pipeline`](#issue-pipeline) | Full pipeline: create issue → fix → PR → review |
| [`/full-review`](#full-review) | Claude ↔ Codex iterative review loop |

---

## Commands in detail

### `/commit`

Stage changes and create a well-crafted [conventional commit](https://www.conventionalcommits.org/).

```bash
/commit
```

**What it does:**
1. Checks you're not on `main`/`master`
2. Reviews staged and unstaged changes
3. Proposes a conventional commit message (`fix`, `feat`, `refactor`, etc.)
4. Waits for your confirmation before committing

---

### `/pr`

Create a detailed pull request with proper documentation.

```bash
/pr
```

**What it does:**
1. Verifies branch safety and rebases on the default branch
2. Runs `/review-changes` to check for issues
3. Crafts a structured PR description (summary, problem, solution, testing, impact)
4. Creates the PR via `gh` and updates `CHANGELOG.md` if present

---

### `/fix-issue`

Complete workflow to fix a GitHub issue — from checkout to PR.

```bash
/fix-issue <issue-number>
```

```bash
/fix-issue 42
```

**What it does:**
1. Creates a git worktree from the default branch (isolated workspace)
2. Reads and analyzes the issue
3. Enters plan mode — proposes root cause and solution, waits for approval
4. Writes a failing test first, then implements the fix (TDD)
5. Runs full test suite
6. Self-reviews with `/review-changes`
7. Commits, pushes, and creates PR linked to the issue
8. Updates changelog if present
9. Provides cleanup instructions for the worktree after merge

---

### `/quick-fix`

Fast autonomous fix with minimal human checkpoints.

```bash
/quick-fix <issue-number>
```

```bash
/quick-fix 42
```

**How it differs from `/fix-issue`:**
- Enters plan mode for approval but otherwise runs autonomously
- Auto-retries on test failures (max 2 attempts)
- Auto-creates PR and self-reviews
- Only stops for ambiguity or critical errors

---

### `/create-issue`

Create a well-structured GitHub issue with clear acceptance criteria.

```bash
/create-issue <brief description>
```

```bash
/create-issue position sync fails when wallet has no active positions
/create-issue add volatility regime detection to hedge engine
```

**What it does:**
1. Determines issue type (bug, feature, enhancement, task)
2. Drafts title, description, and acceptance criteria
3. Verifies labels exist before using them
4. Waits for confirmation before creating

---

### `/review-pr`

Review a PR for changelog alignment and merge safety.

```bash
/review-pr <pr-number>
```

```bash
/review-pr 123
```

**What it checks:**
- Changelog entry exists and matches the PR type
- No debug code, secrets, or commented-out blocks
- Function signatures and API contracts unchanged (or documented as breaking)
- Tests added for new code paths
- PR size (flags >500 lines)
- CI/CD status
- Detects if it's your own PR (uses `--comment` instead of `--approve`)

---

### `/review-changes`

Meticulous review of recent code changes to catch breaking changes and regressions.

```bash
/review-changes
```

**What it checks:**
- Function signature and return type changes
- Removed or renamed exports
- Surface-level fix detection (flags z-index hacks, retry loops, bare null checks)
- LCP candidate modifications (frontend)
- CHANGELOG.md path and formatting
- All usages of modified functions still compatible

**Output:** Structured report with severity levels (HIGH/MEDIUM/LOW) and fix recommendations.

---

### `/scan-debt`

Scan codebase for technical debt, code smells, and improvement opportunities.

```bash
/scan-debt              # scan entire repo
/scan-debt src/         # scan specific directory
```

**What it scans for:**

| Category | Examples |
|----------|---------|
| Debt markers | `TODO`, `FIXME`, `HACK`, `@deprecated` |
| Type safety | `as any`, `@ts-ignore`, `.unwrap()`, `unsafe` |
| Debug artifacts | `console.log`, `dbg!`, `print(` |
| Security | tracked `.env` files, hardcoded secrets, AWS keys (`AKIA`), GitHub tokens |
| Architecture | files >500 lines, deeply nested directories, magic numbers |
| Test gaps | source files without corresponding test files, disabled tests |
| Dependencies | outdated packages, known vulnerabilities |

**Output:** Prioritized report (Critical → Low) with actionable recommendations. Optionally creates GitHub issues for significant findings.

---

### `/batch-issues`

Process multiple issues in parallel using subagents. Simple parallel execution without dependency analysis.

```bash
/batch-issues 12,15,18                    # specific issues
/batch-issues 10-15                       # range
/batch-issues label:bug                   # all issues with label
/batch-issues assignee:@me               # your assigned issues
/batch-issues all-open                    # all open issues (careful!)
/batch-issues "authentication error"      # search by keyword
```

**What it does:**
1. Gathers the issue list based on your filter
2. Shows the list and waits for confirmation
3. Launches parallel subagents (max 3) — each in its own worktree
4. Each agent: fetches issue body + all comments → writes failing test → fixes → creates PR
5. Aggregates results into a summary table
6. Optionally batch-reviews all created PRs

**Use `/drain-issues` instead if your issues have dependencies on each other.**

---

### `/drain-issues`

Autonomous issue processor. The command reads the backlog, works out which issues depend on which, sizes each one and groups them into waves. It then hands the plan to a [Claude Code dynamic workflow](https://code.claude.com/docs/en/workflows), `workflows/drain-issues-run.js`, which runs in the background until the backlog is drained.

```bash
/drain-issues                                        # process all open issues
/drain-issues label:bug                             # only bugs
/drain-issues label:enhancement --max-parallel=3    # three issues in flight at once
/drain-issues --dry-run                             # print the wave plan and stop
/drain-issues --confirm                             # print the wave plan and wait for a go-ahead
/drain-issues --no-merge                            # review and gate, leave approved PRs open
/drain-issues --skip-review                         # open the PRs and stop
/drain-issues --get-all                             # include issues assigned to others
/drain-issues --selftest                            # one cheap agent checks that the workflow can run here
```

**Options:**

| Flag | Default | Description |
|------|---------|-------------|
| `label:<name>` | *(none)* | Only process issues with this label |
| `--max-parallel=N` | `2` | Issues in flight at once (1 to 16). Gates and merges always run one at a time |
| `--dry-run` / `--confirm` | off | Print the wave plan and stop / wait for a go-ahead |
| `--size=small\|medium\|large` | decided per issue | Force one route for every issue |
| `--no-plan-review` | off | Skip the Codex plan review that large issues get |
| `--max-rounds=N` | `3` | Codex rounds per PR: one full review, the rest verify fixes |
| `--basic-review` / `--skip-review` | off | Fast diff review / no review at all |
| `--no-merge` | off | Leave approved PRs open |
| `--gate=github\|local` | from the repository's instructions | Gate policy; the gate cannot be turned off |
| `--get-all` | off | Include issues assigned to other people |
| `--plan-model=M` `--code-model=M` `--review-model=M` | `fable` `opus` `fable` | Model aliases per role |
| `--plan-effort=E` `--code-effort=E` | `high` `medium` | Effort per role |

**Who does what:**

- **The command** (your session) plans: fetch, dependencies, sizes, waves. It launches the workflow once and prints its result.
- **The script** owns what has to be exact: waves in order, `--max-parallel`, the round limit, which commit a verification round checks, one plan revision after a rejected plan, gates and merges one at a time, what may merge, and when to stop early. Its orchestration is covered by `tests/drain_workflow.test.mjs`, which runs it with simulated agents.
- **The agents** are Claude Code subagents the script starts with a model and an effort each: planner (`fable`), coder and fixer (`opus`), a driver that runs Codex for each review round, a triager (`fable`), a gate step and a close-out step. They follow the role prompts in `issue-pipeline.md` and the phases of `full-review.md`, so the three commands share one set of instructions.

**Per issue:** small issues go straight to a coder; medium issues get a planner; large issues get a planner and one Codex plan review. Then the PR gets one full Codex review and rounds that only verify fixes, the repository gate on the final commit, and a rebase merge. A PR that does not get through is left open with a comment that says why, and its worktree is kept.

**Merge conflicts between PRs of the same run:** when a PR conflicts because another one merged first, a rebase step resolves it only if both sides stay whole (two changelog entries, two items in a list), the gate runs again on the new commit, and the merge is retried, at most twice. A conflict that needs a choice between two versions of the code holds the PR as `MERGE_FAILED`.

**The drain stops before the next wave** when the gate never ran on any PR of a wave, or when at least two issues and more than half of a wave did not get through. An issue whose dependency did not merge is skipped.

**Before leaving it unattended:** run it in a session that does not ask before commands (auto mode, or allow rules for `git`, `gh`, `codex`, `python3` and the repository's test commands), because the run pauses at a permission prompt. In an interactive terminal session a run that hits the usage limit waits for the reset and continues by itself. Headless: `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 claude -p "/drain-issues" --add-dir ~/.claude/commands --permission-mode auto`.

**`/drain-issues-legacy`** is the previous prompt-driven version. It needs no workflow support and keeps the Claude-to-Grok writer fallback; it will be removed once the workflow version has drained a real backlog.

---

### `/issue-pipeline`

Full pipeline: create an issue (if needed), fix it, create a PR, and self-review — all in one command.

```bash
# Fix an existing issue
/issue-pipeline 42

# Describe a new issue — it creates it, then fixes it
/issue-pipeline add rate limiting to the API
/issue-pipeline fix the login timeout when wallet has no positions

# Force the route instead of letting the pipeline size the issue
/issue-pipeline 42 --size=small     # coder straight from the issue, then review
/issue-pipeline 42 --size=large     # planner + Codex plan review, coder, review

# Fast diff review instead of the Claude↔Codex review
/issue-pipeline 42 --basic-review
```

**Options:**

| Flag | Description |
|------|-------------|
| `--size=small\|medium\|large` | Override the sizing decision. Small: no planner. Medium: planner. Large: planner plus one Codex plan review |
| `--no-plan-review` | Skip the Codex plan review on a large issue |
| `--basic-review` | Fast Codex diff review instead of the Claude↔Codex review |
| `--max-rounds=N` | Review rounds (default 3: one full review, then rounds that only verify fixes) |
| `--gate=github\|local` | Pick the CI gate policy instead of reading it from the repository's instructions |
| `--plan-effort=E` / `--code-effort=E` | Effort level of the planner (default `high`) and of the coder and fixer (default `medium`) |
| `--plan-model=M` | Model for the planner agent (default `fable`) |
| `--code-model=M` | Model for the coder agent (default `opus`) |
| `--review-model=M` | Claude model for finding triage and the Codex-primary review fallback (default `fable`) |

**Model routing:** planner and reviewer (finding triage + read-only fallback of the Codex-primary reviews) run on the **`fable`** alias, the coder on **`opus`** — always the latest model of each family, never a pinned id. Planner, coder, and reviewer are separate agents — the coder cannot silently redesign the plan (it must return `plan_rejected` instead), and the reviewer cannot edit files.

**How it works:**
1. **Detects mode:** number → fix existing issue; text → create new issue first
2. **Creates issue** (if text input): auto-detects type from keywords (bug/feature/enhancement)
3. **Sizes the issue:** small (a concrete, local change), medium, or large (risky surface, several components, or unclear root cause). The size picks the route
4. **Planner agent (fable)**, medium and large: creates worktree → investigates root cause → specifies the failing test → writes `.pair/PLAN.md`
5. **Plan review**, large only: Codex reviews the plan **once** against the real code — diagnosis and fix side-effects in one pass → the planner absorbs the findings into `.pair/PLAN.md` → hand off. No re-review round
6. **Coder agent (opus)**: works from the plan, or straight from the issue when it is small → failing test → root-cause fix → tests + linter → changelog → commit → PR. It may read whatever code it needs; it returns `plan_rejected` instead of redesigning
7. **Review:** `/full-review` on the PR. Round 1 checks requirements, plan adherence, correctness and security, and its adherence result is posted as the Implementation Report. A `fable` triager decides which findings are real, an `opus` fixer applies them, and later rounds only verify the fixes
8. **Gate:** the repository's required checks, or its declared local gate commands, must be green on the final SHA; then the pipeline reports the result

---

### `/full-review`

Claude ↔ Codex review. Codex reviews the diff once **against the original requirements and the implementation plan**, Claude fixes, and later rounds only verify the fixes (3 rounds by default); then CI must be green.

```bash
/full-review <pr-number> [--plan=<path/to/PLAN.md>] [--report=<path/to/REPORT.md>] [--max-rounds=N] [--gate=github|local] [--no-ci-gate]
```

```bash
/full-review 123
/full-review 123 --plan=.pair/PLAN.md                            # what /issue-pipeline passes
/full-review 123 --plan=.pair/PLAN.md --report=.pair/REPORT.md   # what /drain-issues-legacy passes
```

**Requirements:** [Codex CLI](https://github.com/openai/codex) (`codex`) must be installed.

**How it works:**
1. Checks out the PR branch and gathers three inputs: requirements (linked issues + PR body), the implementation plan (`.pair/PLAN.md` + Implementation Report, auto-detected or via `--plan`/`--report`), and the diff
2. Runs `codex exec` (stdin prompt, `workspace-write` sandbox so Codex can run tests; never `codex exec review`) across four gates — correctness, requirements, architecture, security — plus a defect checklist: races, state inconsistencies, DB issues, performance regressions, missing edge cases, missing tests
3. Every finding is `BLOCKER` / `HIGH` / `MEDIUM` / `LOW`, tagged `[CORRECTNESS]` / `[AC]` / `[ARCH]` / `[SECURITY]`, with file, relevant code, why, reproduction scenario, proposed correction. Codex never edits code
4. Fixes all `BLOCKER` and `HIGH` findings, commits, and pushes (`MEDIUM`/`LOW` are noted, batched into a follow-up)
5. With a plan and no Implementation Report, round 1 also checks plan adherence and its result is posted on the PR as the Implementation Report
6. Later rounds are **verification rounds**: Codex gets the iteration history and checks only the fix diff. Stops at `VERDICT: LGTM` or after 3 rounds (`--max-rounds=N`)
7. **CI gate:** waits for the PR's checks; required contexts must be green on the final SHA. For a repository whose `CLAUDE.md` says hosted CI is disabled and names its gate commands, runs those commands on the final SHA instead and posts the evidence. A failing check goes back to the fix loop; a check that never ran is `CI_MISSING`, never a pass
8. Prints a summary with gate status, CI status, AC matrix, and all fixes applied

---

## Installation

### As user-level commands (available in all projects)

```bash
git clone https://github.com/lhermoso/claude-workflows.git
mkdir -p ~/.claude/commands
cp claude-workflows/*.md ~/.claude/commands/
cp -R claude-workflows/skills ~/.claude/commands/
```

### As project-level commands (available only in a specific project)

```bash
# From your project root
mkdir -p .claude/commands
cp path/to/claude-workflows/*.md .claude/commands/
cp -R path/to/claude-workflows/skills .claude/commands/
```

### Verify installation

Open Claude Code and type `/` — you should see the commands in autocomplete.

## Codex Port

The Codex equivalent is the complete [`gh-workflow-suite`](skills/gh-workflow-suite)
skill. Codex plans, edits, tests, commits, pushes, and manages GitHub; a fresh
read-only `claude -p` process preferably reviews plans and PR snapshots. If
Claude cannot produce a valid, conclusive review, the gateway automatically uses
one fresh ephemeral Codex CLI reviewer in a read-only sandbox instead.

Install it once for every repository on the current machine:

```bash
python3 skills/gh-workflow-suite/scripts/install_user_skill.py
```

The installer links the complete skill into `~/.agents/skills`, including its
references, JSON schema, and fallback-aware review gateway. It also moves the
broken flattened `/import` artifact outside the scanned skill directory when present.
Start a new Codex task or restart Codex after installation.

Use it with prompts such as:

```text
Use $gh-workflow-suite to run full-review for PR #123.
Use $gh-workflow-suite to run issue-pipeline for issue #42.
Use $gh-workflow-suite to run issue-pipeline for "add rate limiting".
Use $gh-workflow-suite to run drain-issues label:bug --max-parallel=2.
```

Porting notes:

- Codex uses a user-global skill instead of a Claude slash-command directory.
- Codex subagents implement independent issues in isolated worktrees.
- Claude receives only `Read`, `Grep`, and `Glob`; it cannot edit, run Bash,
  push, or merge. A Codex fallback runs in a separate ephemeral
  process with a read-only sandbox, approvals disabled, and user config, rules,
  MCP, and web search disabled.
- Fallback occurs when Claude is unavailable, times out, exceeds quota, returns
  malformed output, or returns `INCONCLUSIVE`. Valid `CHANGES_REQUESTED` and
  `BLOCKED` verdicts remain final and cannot be overruled by fallback.
- Every review is structured JSON and bound to exact head, base, and merge-base
  SHAs. Provider provenance is runner-generated; invalid, stale, timed-out,
  failed-fallback, or inconclusive reviews block progress.
- Each gate isolates reviewer evidence from prompt input, sticky provider state,
  output artifacts, diagnostics, and provider-specific temporary files.
- A run-shared gate ledger consumes each Codex fallback session before launch.
  One completed schema/semantic-invalid generation gets a single
  validator-guided repair; resuming the same gate cannot start another session.
- Successful fallback is silent during execution. Final output includes one
  compact provider/trigger summary; only failed fallback interrupts progress.
- Plan diagnosis/fix-impact gates use curated evidence, medium effort, and a
  five-minute budget. The 15-minute high-effort window is reserved for final PR
  review, preventing open-ended repository exploration from stalling planning.

## Review without Claude

Use `run_review.py --codex-only` to run a fresh read-only Codex review without
checking or invoking Claude. This explicit flag overrides `--primary` and
`REVIEW_PRIMARY_PROVIDER` for that invocation; the default two-provider routing
is unchanged. `--check --codex-only` checks only Codex and the review schema.
A failed, invalid, or inconclusive Codex attempt stays inconclusive, with no
Claude fallback. Conclusive verdicts and snapshot validation remain unchanged.
Metadata records `codex_only: true`.

Use a run not already routed to Claude and a new output path for each logical
gate. Reusing an existing output is rejected; this guard is not a durable
exactly-once ledger across renamed/deleted outputs or interrupted processes.
Preserve prior artifacts and use a documented recovery only for corrected
review evidence, never to overrule findings or replay uncertain implementation
effects. The five original Codex-only tests plus additional routing checks run
without installed model CLIs:

```bash
python3 skills/gh-workflow-suite/scripts/test_codex_only.py
```

This option selects the **reviewer** only. The implementation runner retains
the Claude-to-Grok fallback described below.

## Legacy commands: Claude → Grok writers

The root `/full-review`, `/issue-pipeline`, and `/drain-issues-legacy` commands
explicitly dispatch every writer through `run_legacy_agent.py`: full-review's
fixer; pipeline/drain planners, coders, and all repair/improvement/CI-fix rounds.
The three command files load the [dispatch contract](skills/gh-workflow-suite/references/legacy-provider-routing.md).
Install the bundled `skills/` directory alongside the commands; Markdown-only
copies cannot execute the fallback. For project installs, set
`CLAUDE_WORKFLOWS_ROOT` to the absolute `.claude/commands` directory.

Claude remains primary with the selected role model. Before submitting task
input, a constant tool-free availability probe checks Claude; this adds a small
model call and latency in real use. OS launch failures or recognized structured
auth/quota/API rejection of that probe can select Grok. The actual task is never
replayed after a failure, even if the probe previously succeeded: quota can
change between probe and task. Unknown errors and probe timeouts fail closed.
The original task prompt reaches Grok only as one literal `-p` argument.

Writers always state their effort level (`high` for the planner, `medium` for
the coder and fixer; `--plan-effort` / `--code-effort` on the pipeline commands
override it) and load the target repository's `CLAUDE.md`, hooks and settings.
`run_legacy_agent.py --isolated` restores the old `--safe-mode` launch for a
repository whose configuration is not trusted.

Final review remains Codex. Other legacy reviewer roles use the existing
isolated Claude-primary/Codex-fallback gateway (or explicit Codex-only), not the
writer runner. Grok review is unsupported until equivalent plugin/MCP isolation
is verified. A totally unavailable Claude host cannot launch a slash command;
another authorized orchestrator must dispatch the runner in that case.

Offline coverage: `python3 -m unittest discover -s tests -v`. Tests use fake
executables only; no real model calls or repository content are sent out.

## Grok implementation fallback

The Codex skill's `run_claude_implement.py` keeps Claude as its primary
implementer. If the OS cannot start Claude (missing executable/interpreter,
permission denied, or invalid executable format), it tries Grok once using
`grok -p "prompt here"`. Set `GROK_BIN` or `--grok-bin` to select its executable.
The full contract and task prompt stay one literal argument; no shell is used.

The adapter checks Grok's local `--help` before sending a task. It builds Grok's
own tool/permission, JSON schema, context-directory, and plain-output arguments;
Claude model, effort, session, and safe-mode flags are not forwarded. Grok uses
its configured model. An explicit Claude budget limit blocks fallback because
there is no verified Grok equivalent. Large prompts that exceed the OS argument
limit fail with a setup error instead of being truncated. Grok's exact JSON
response passes the same validation and Git integrity checks as Claude's result.

A started Claude process is **never retried with Grok**: quota/auth errors,
nonzero exits (including 126/127), invalid results, and timeouts cannot prove that
no edits or external actions happened. Inspect the worktree before a new run.
Missing or incompatible Grok fails closed; its failure or timeout also ends the
attempt. Existing runner exit codes are preserved, with provider/status details
in the error log. `--check` can check Grok's local capabilities when Claude is
absent, without submitting a model request.

Read-only review keeps the existing Claude/Codex gateway and its provenance and
isolation guarantees. It does not run Grok: Grok's basic `-p` interface does not
establish an equivalent to Claude's `--safe-mode` isolation from configured
plugins/MCP. Claude-hosted slash commands likewise require their Claude host;
this fallback applies to the executable implementation runner.

Offline validation (fake executables only):

```bash
python3 -m unittest discover -s tests -v
python3 skills/gh-workflow-suite/scripts/run_claude_implement.py --self-test
python3 skills/gh-workflow-suite/scripts/run_claude_review.py --self-test
python3 skills/gh-workflow-suite/scripts/run_review.py --self-test
```

## Key design principles

- **Git worktrees for isolation** — `/fix-issue`, `/quick-fix`, `/batch-issues`, and `/drain-issues` create worktrees so you can work on multiple issues in parallel without conflicts
- **Full issue context** — Commands fetch the issue body *and all comments* before touching code. Reproduction steps, design decisions, and constraints often live in the thread, not the original description
- **Plan before building** — sized to the issue in `/issue-pipeline` (small issues skip the
  planner, large ones get the plan review), in `/issue-pipeline` and `/drain-issues` alike: the plan is drafted,
  then reviewed once by an independent read-only reviewer that checks diagnosis and
  fix impact against the real code before implementation; the findings are absorbed
  into the plan and coding starts
- **Root cause over surface fixes** — Commands explicitly warn against z-index hacks, retry loops, and other band-aids. They push for understanding *why* before fixing
- **Test-driven fixes** — Write a failing test first, then implement the fix
- **Conventional commits** — All commit messages follow the [Conventional Commits](https://www.conventionalcommits.org/) spec
- **Changelog awareness** — Commands auto-detect and update `CHANGELOG.md` when present
- **No AI attribution** — Commits and PRs are clean — no "Co-Authored-By" or "Generated by Claude" lines
- **Branch safety** — Every command checks you're not on `main`/`master` before making changes

## Requirements

- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI
- [GitHub CLI](https://cli.github.com/) (`gh`) — for issue/PR commands
- Git
- [Codex CLI](https://github.com/openai/codex) — primary orchestrator for the
  Codex skill

## License

MIT
