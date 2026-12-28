export const meta = {
  name: 'drain-issues-run',
  description: 'Process planned waves of GitHub issues: plan, code, Codex review rounds, gate, merge',
  whenToUse: 'Launched by /drain-issues with the wave plan as args. Not meant to be started by hand.',
  phases: [
    { title: 'Plan', detail: 'one planner per medium or large issue' },
    { title: 'Code', detail: 'one coder per issue, each in its own worktree' },
    { title: 'Review', detail: 'Codex review rounds, triage and fixes' },
    { title: 'Gate and merge', detail: 'one pull request at a time' },
  ],
}

// Dynamic workflow behind /drain-issues. The command analyses the backlog and
// passes the wave plan in `args`; this script owns everything that has to be
// exact: the order of the waves, how many issues run at once, the review round
// limit, which commit a verification round checks, the plan_rejected round
// trip, the stop rules, and what may merge.
//
// The role instructions are not copied here. Each agent is pointed at the
// section of issue-pipeline.md or full-review.md that is the source of truth
// for its role, so the three commands cannot drift apart.
//
// args:
//   { repo, base, commands_dir, waves: [[{number, title, size, depends_on}]],
//     options: { max_parallel, merge, review: 'full'|'basic'|'skip',
//                plan_review, max_rounds, gate: 'auto'|'github'|'local',
//                models: {plan, code, review, ops},
//                efforts: {plan, code, review, ops} } }
//   or { selftest: true, commands_dir } for a launch check that costs cents.

const SIZES = ['small', 'medium', 'large']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const MAX_CI_FIX_ROUNDS = 2
const MAX_REBASE_ROUNDS = 2
const SUCCESS = ['MERGED', 'APPROVED', 'PR_OPEN']

function fail(message) {
  throw new Error('drain-issues-run: ' + message)
}

function readConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('args must be an object. Start this workflow through /drain-issues.')
  }
  if (typeof input.commands_dir !== 'string' || !input.commands_dir.startsWith('/')) {
    fail('args.commands_dir must be the absolute path of the claude-workflows commands folder.')
  }
  const o = input.options || {}
  const models = Object.assign({ plan: 'fable', code: 'opus', review: 'fable', ops: 'opus' }, o.models || {})
  const efforts = Object.assign({ plan: 'high', code: 'medium', review: 'medium', ops: 'medium' }, o.efforts || {})
  for (const role of Object.keys(efforts)) {
    if (!EFFORTS.includes(efforts[role])) fail(`efforts.${role} must be one of ${EFFORTS.join(', ')}; got ${efforts[role]}`)
  }
  for (const role of Object.keys(models)) {
    if (typeof models[role] !== 'string' || /^claude-/.test(models[role])) {
      fail(`models.${role} must be an alias such as fable, opus, sonnet or haiku, never a pinned id; got ${models[role]}`)
    }
  }
  const config = {
    selftest: input.selftest === true,
    repo: String(input.repo || ''),
    base: String(input.base || 'main'),
    dir: input.commands_dir.replace(/\/+$/, ''),
    models,
    efforts,
    maxParallel: wholeNumber(o.max_parallel, 2, 1, 16, 'max_parallel'),
    maxRounds: wholeNumber(o.max_rounds, 3, 1, 20, 'max_rounds'),
    merge: o.merge !== false,
    review: o.review || 'full',
    planReview: o.plan_review !== false,
    gate: o.gate || 'auto',
    waves: [],
  }
  if (config.selftest) return config
  if (!['full', 'basic', 'skip'].includes(config.review)) fail(`options.review must be full, basic or skip; got ${config.review}`)
  if (!['auto', 'github', 'local'].includes(config.gate)) fail(`options.gate must be auto, github or local; got ${config.gate}`)
  if (!Array.isArray(input.waves) || input.waves.length === 0) fail('args.waves must be a non-empty array of waves.')
  const seen = new Set()
  config.waves = input.waves.map((wave, w) => {
    if (!Array.isArray(wave) || wave.length === 0) fail(`wave ${w + 1} must be a non-empty array of issues.`)
    return wave.map(raw => {
      const number = Number(raw && raw.number)
      if (!Number.isInteger(number) || number <= 0) fail(`wave ${w + 1} has an issue without a valid number.`)
      if (seen.has(number)) fail(`issue #${number} appears twice in the plan.`)
      seen.add(number)
      const size = raw.size || 'medium'
      if (!SIZES.includes(size)) fail(`issue #${number}: size must be small, medium or large; got ${size}`)
      return {
        number,
        title: String(raw.title || '').replace(/\s+/g, ' ').slice(0, 120),
        size,
        dependsOn: (raw.depends_on || []).map(Number).filter(n => Number.isInteger(n) && n > 0),
        wave: w + 1,
      }
    })
  })
  const waveOf = new Map(config.waves.flat().map(issue => [issue.number, issue.wave]))
  for (const issue of config.waves.flat()) {
    for (const d of issue.dependsOn) {
      if (waveOf.has(d) && waveOf.get(d) >= issue.wave) {
        fail(`issue #${issue.number} (wave ${issue.wave}) depends on #${d}, which is planned for wave ${waveOf.get(d)}: a dependency must be in an earlier wave.`)
      }
    }
  }
  return config
}

function wholeNumber(value, fallback, min, max, name) {
  if (value === undefined || value === null) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) fail(`options.${name} must be a whole number from ${min} to ${max}; got ${value}`)
  return n
}

// At most `limit` issue chains run at once. The runtime has its own cap on
// agents; this one is about the machine: test suites, builds and databases.
function limiter(limit) {
  let active = 0
  const waiting = []
  const release = () => {
    active--
    const next = waiting.shift()
    if (next) next()
  }
  return async fn => {
    if (active >= limit) await new Promise(resolve => waiting.push(resolve))
    active++
    try {
      return await fn()
    } finally {
      release()
    }
  }
}

// One at a time, in the order the callers arrive. Gates and merges go through
// this: a local gate owns the machine, and merges must not race each other.
function serial() {
  let tail = Promise.resolve()
  return fn => {
    const run = tail.then(() => fn())
    tail = run.then(() => {}, () => {})
    return run
  }
}

// agent() throws when it is awaited directly and the agent cannot finish, and
// resolves to null when it is skipped. One issue's failure must not end the
// run, so every call goes through here.
async function step(prompt, opts) {
  try {
    const value = await agent(prompt, opts)
    if (value === null || value === undefined) return { ok: false, error: 'the agent was skipped or ended without a result' }
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error).slice(0, 400) }
  }
}

const text = { type: 'string' }
const list = items => ({ type: 'array', items })
const object = (properties, required) => ({ type: 'object', properties, required })

const PLAN_SCHEMA = object({
  status: { type: 'string', enum: ['success', 'failed'] },
  worktree: text,
  plan_review: { type: 'string', enum: ['reviewed', 'skipped', 'unavailable'] },
  unresolved: list(text),
  error: text,
}, ['status'])

const CODE_SCHEMA = object({
  status: { type: 'string', enum: ['success', 'failed', 'plan_rejected'] },
  pr: { type: 'integer' },
  worktree: text,
  brief_gaps: list(text),
  reason: text,
  evidence: text,
  error: text,
}, ['status'])

const REVIEW_SCHEMA = object({
  verdict: { type: 'string', enum: ['LGTM', 'CHANGES_REQUESTED', 'BLOCKED', 'INCONCLUSIVE'] },
  reviewed_sha: text,
  findings: list(object({
    id: text,
    severity: { type: 'string', enum: ['BLOCKER', 'HIGH', 'MEDIUM', 'LOW'] },
    axis: text,
    title: text,
    file: text,
  }, ['id', 'severity', 'title'])),
  not_resolved: list(text),
  review_file: text,
  report: text,
  note: text,
}, ['verdict', 'reviewed_sha', 'findings'])

const TRIAGE_SCHEMA = object({
  dispositions: list(object({
    id: text,
    severity: text,
    axis: text,
    title: text,
    disposition: { type: 'string', enum: ['ACCEPT', 'DISMISS', 'RECORDED', 'NEEDS_LEO', 'NOTED'] },
    reason: text,
    fix: text,
  }, ['id', 'title', 'disposition'])),
}, ['dispositions'])

const FIX_SCHEMA = object({
  status: { type: 'string', enum: ['success', 'partial', 'failed'] },
  head_sha: text,
  applied: list(text),
  unapplied: list(object({ id: text, reason: text }, ['id', 'reason'])),
  tests_added: { type: 'integer' },
  error: text,
}, ['status'])

const GATE_SCHEMA = object({
  result: { type: 'string', enum: ['CI_GREEN', 'CI_FAILED', 'CI_MISSING'] },
  policy: { type: 'string', enum: ['github', 'local'] },
  sha: text,
  detail: text,
  failures: list(object({ name: text, log_tail: text }, ['name'])),
}, ['result', 'sha'])

const FINAL_SCHEMA = object({
  merged: { type: 'boolean' },
  conflict: { type: 'boolean' },
  merge_sha: text,
  follow_up_issue: { type: 'integer' },
  reason: text,
}, ['merged'])

const REBASE_SCHEMA = object({
  status: { type: 'string', enum: ['rebased', 'failed'] },
  head_sha: text,
  resolved: list(text),
  reason: text,
}, ['status'])

const SELFTEST_SCHEMA = object({
  cwd: text,
  is_git_repository: { type: 'boolean' },
  manuals_readable: { type: 'boolean' },
  gh_authenticated: { type: 'boolean' },
  codex_available: { type: 'boolean' },
  notes: text,
}, ['cwd', 'is_git_repository', 'manuals_readable', 'gh_authenticated', 'codex_available'])

const config = readConfig(args)
const pipelineDoc = config.dir + '/issue-pipeline.md'
const reviewDoc = config.dir + '/full-review.md'

const HEADER = [
  `You are one step of an unattended /drain-issues run${config.repo ? ' on ' + config.repo : ''}. Nobody is watching:`,
  'never ask a question and never wait for a person. Do this step and only this step; other agents do the rest.',
  'You are the role described below. Do not launch run_legacy_agent.py, `claude`, or any other agent to do it for you.',
  `The scope rule at the top of ${pipelineDoc} applies to everything you do.`,
  'Agents for other issues run at the same time and share this session\'s scratch folder and the system temp folder. Create every temporary file or folder with `mktemp`, so its name is yours alone; never write to a fixed name there, such as `r1/` or `run.sh`.',
  'An earlier attempt at this step may have been interrupted. Before anything that must not happen twice (creating a worktree, opening a PR, pushing a commit, posting a comment, merging), check whether it is already done and go on from there.',
  'Report through the structured output of this step, not through JSON in your reply.',
].join('\n')

function planPrompt(issue, revision) {
  const lines = [
    HEADER,
    '',
    `ROLE: planner for issue #${issue.number} ("${issue.title}"), sized ${revision && revision.escalated ? 'medium' : issue.size}.`,
    `Your instructions are the planner prompt quoted in the section "## Plan Phase" of ${pipelineDoc}: the text that starts with "Plan the fix for GitHub issue". Read that section and carry the prompt out yourself, with <number> = ${issue.number}.`,
    'Run `git fetch origin` before creating the worktree, so it starts from the current base branch.',
  ]
  if (!revision) lines.push(`First claim the issue: gh issue edit ${issue.number} --add-assignee @me`)
  if (revision) {
    lines.push('', 'A coder already worked from this issue and stopped. Its reason:', revision.reason || '(none given)')
    if (revision.evidence) lines.push(`Evidence: ${revision.evidence}`)
    if (revision.worktree) lines.push(`A worktree already exists at ${revision.worktree}: reuse it, do not create another.`)
    if (revision.escalated) lines.push('The issue was first treated as small, so there is no plan yet: write it now.')
    else lines.push('Revise `.pair/PLAN.md` and `.pair/CONTEXT.md` in place to answer that reason.')
  }
  const reviewed = issue.size === 'large' && config.planReview && !revision
  lines.push('', reviewed
    ? 'The PLAN REVIEW block is part of your prompt: run that single Codex plan review exactly as the block says.'
    : 'The PLAN REVIEW block is not part of your prompt: skip it and report plan_review "skipped".')
  lines.push('', 'Report: status, the absolute worktree path, plan_review, and the unresolved items that prompt asks for.')
  return lines.join('\n')
}

function codePrompt(issue, plan, claim) {
  const lines = [
    HEADER,
    '',
    `ROLE: coder for issue #${issue.number} ("${issue.title}").`,
    `Your instructions are the coder prompt quoted in the section "## Implementation Phase" of ${pipelineDoc}: the text that starts with "Implement GitHub issue". Read that section and carry the prompt out yourself, with <number> = ${issue.number}.`,
    `The ISSUE block of that prompt is the output of: gh issue view ${issue.number} --json number,title,body,labels,comments`,
  ]
  if (claim) lines.push(`First claim the issue: gh issue edit ${issue.number} --add-assignee @me`)
  if (plan) {
    lines.push(
      '',
      'Use the "medium or large issue" block of that prompt.',
      `Planner worktree: ${plan.worktree}`,
      `Concerns the plan review left open: ${plan.unresolved && plan.unresolved.length ? plan.unresolved.join(' | ') : 'none'}`,
      `Other PRs of this run may have merged while the plan was written. Before your first edit run \`git fetch origin\`, and if the branch has no commit of its own yet, bring it to the current base with \`git merge --ff-only origin/${config.base}\`. If the plan no longer fits the code after that, that is plan_rejected, not something to work around.`,
    )
  } else {
    lines.push('', 'Use the "small issue" block of that prompt. Run `git fetch origin` before creating the worktree.')
  }
  lines.push('', 'Report: status, the PR number, the absolute worktree path, brief_gaps, and for plan_rejected the reason and its evidence.')
  return lines.join('\n')
}

function historyText(history) {
  if (!history.length) return '(first round: no history)'
  return history.map(entry => `Iteration ${entry.round}:\n` + entry.lines.map(line => '- ' + line).join('\n')).join('\n')
}

function reviewPrompt(issue, state, round, label) {
  const lines = [
    HEADER,
    '',
    `ROLE: review driver for PR #${state.pr} (issue #${issue.number}), ${label}. You run the independent review and report what it said. You do not review the code yourself, you do not triage, and you do not fix anything.`,
    `Work in the worktree ${state.worktree}. It is already on the PR branch: skip \`gh pr checkout\` when \`git branch --show-current\` is the PR's head branch. If the working tree is not clean, clean nothing: return INCONCLUSIVE and name the dirty paths in note.`,
  ]
  if (config.review === 'basic') {
    lines.push(
      `Run the basic review described under "### \`--basic-review\` mode" of ${pipelineDoc}, through run_review.py exactly as that section says${state.hasPlan ? `, with ${state.worktree}/.pair/PLAN.md as the plan` : ''}.`,
      'Map its outcome: SAFE TO MERGE is LGTM, NEEDS CHANGES is CHANGES_REQUESTED with one finding per requested change (severity HIGH), anything that did not conclude is INCONCLUSIVE.',
    )
  } else {
    lines.push(
      `Your manual is ${reviewDoc}. Do these parts of it, in order, for PR #${state.pr}${state.hasPlan ? ` with --plan=${state.worktree}/.pair/PLAN.md` : ' (there is no plan: the issue was small)'}:`,
      '1. "## Phase 0: Setup & Context Gathering".',
      round === 1
        ? '2. "## Phase 1: Run Codex Review" with ROUND=1: assemble the round 1 prompt template and run it through the watchdog runner exactly as written.'
        : `2. "## Phase 1: Run Codex Review" with ROUND=${round}: assemble the verification prompt template with REVIEWED_SHA=${state.reviewedSha} (the commit the previous Codex run reviewed) and the iteration history below, and run it through the watchdog runner exactly as written.`,
      `3. "## Phase 2: Parse the Review", including its retry and corroboration rules${round === 1 && state.hasPlan ? ' and the round 1 step that posts the Implementation Report' : ''}.`,
      'Stop there. Phase 3, the gate and the summary belong to other steps.',
    )
  }
  lines.push(
    `Save the full review text to ${state.worktree}/.pair/REVIEW-${state.reviewFiles + 1}.md and return that path as review_file.`,
    '',
    'ITERATION HISTORY:',
    historyText(state.history),
    '',
    'Report: verdict as Phase 2 reads it (a review that produced no usable output, or aborted on its own tooling, is INCONCLUSIVE, never LGTM); reviewed_sha, the HEAD commit that Codex reviewed; every finding of every severity, with ids like "r' + (state.reviewFiles + 1) + '-1"; not_resolved, the `NOT RESOLVED` lines of a verification round; report, the one-line summary of the Implementation Report when you posted one.',
  )
  return lines.join('\n')
}

function triagePrompt(issue, state, review, findings, round) {
  return [
    HEADER,
    '',
    `ROLE: triager for PR #${state.pr} (issue #${issue.number}), round ${round}. You judge the reviewer's findings. You change no tracked file and you fix nothing.`,
    `Work in the worktree ${state.worktree}. The full review is in ${review.review_file || '(not saved: use the findings below)'}.`,
    `Your rules are in ${reviewDoc}: "## Severity Scale", "## Rules", "## Completeness / Security Carve-Out", "## Anti-Escalation Rule" and the classification list that opens "## Phase 3: Fix Issues"; and in the Triager bullet under "### Full review (default)" of ${pipelineDoc}.`,
    'For each BLOCKER or HIGH finding, check its reproduction against the code, then sort it: ACCEPT (real, must be fixed in this PR), DISMISS (with the reason; never for [AC], [ARCH] or [SECURITY]), RECORDED (an [ARCH] deviation that breaks no invariant) or NEEDS_LEO (the fix needs a design or scope change). Every MEDIUM or LOW finding is NOTED.',
    'For each ACCEPT, write `fix` so a coder can act without searching: file, line or region, the current code, what to change and why. Start from the reviewer\'s proposed correction and correct it where it is wrong.',
    'Two records are yours to write, with `gh pr edit` and nothing else: each NEEDS_LEO item goes into the PR body under `## Needs Léo` with its remediation plan, and each RECORDED deviation under `## Deviations from the plan` (also update `.pair/PLAN.md` when it exists). Keep the rest of the PR body as it is.',
    '',
    'FINDINGS:',
    JSON.stringify(findings, null, 1),
    '',
    'ITERATION HISTORY:',
    historyText(state.history),
    '',
    'Report one disposition per finding, with the same ids.',
  ].join('\n')
}

function fixPrompt(issue, state, fixes, round, kind) {
  return [
    HEADER,
    '',
    `ROLE: fixer for PR #${state.pr} (issue #${issue.number}), ${kind} round ${round}.`,
    `Work in the worktree ${state.worktree}, on the PR branch. Read \`.pair/CONTEXT.md\` first when it exists.`,
    `Apply exactly the fixes below, under the four numbered fixer rules of "## Phase 3: Fix Issues" in ${reviewDoc} (they start with "Read the file mentioned in the review"). At most one regression test per fix.`,
    'Run the tests and the linter. Then stage only the files you changed (never `git add -A`, never `.pair/`), commit as "fix: address review feedback (round ' + round + ')" with the fixed findings listed in the body and no attribution lines, and push.',
    'If a fix cannot be applied as written, do not improvise another one: leave it out and report it under unapplied with the reason.',
    '',
    'FIXES:',
    fixes.map(f => `[${f.id}] ${f.title}\n${f.fix}`).join('\n\n'),
    '',
    'Report: status (success when every fix is applied and pushed, partial when some are, failed when none), head_sha after the push, the ids applied, the ids unapplied with reasons, and how many tests you added.',
  ].join('\n')
}

function gatePrompt(issue, state) {
  return [
    HEADER,
    '',
    `ROLE: gate for PR #${state.pr} (issue #${issue.number}). You establish whether the repository's gate is green on the PR's final commit. You fix nothing and you merge nothing.`,
    `Work in the worktree ${state.worktree}.`,
    `Follow "## Phase 3.5: CI Gate" of ${reviewDoc} for this PR, up to and including the evidence it requires on the PR. Do not act on the result: report it.`,
    config.gate === 'auto'
      ? 'No --gate flag was given: decide the policy as "### Gate policy" says.'
      : `The run was started with --gate=${config.gate}: that is the policy.`,
    '',
    'Report: result, policy, sha (the PR head the result is for), detail (the checks or commands and their outcomes), and for CI_FAILED one entry per distinct failure with the end of its log.',
  ].join('\n')
}

function finalPrompt(issue, state, outcome) {
  const noted = state.noted.length
    ? state.noted.map(n => `- [${n.severity || 'NOTED'}] ${n.title}`).join('\n')
    : '(none)'
  const lines = [
    HEADER,
    '',
    `ROLE: close out PR #${state.pr} (issue #${issue.number}). Outcome of the run for this PR: ${outcome.status}${outcome.reason ? ' — ' + outcome.reason : ''}.`,
    `Work from the repository checkout, not from the worktree ${state.worktree}.`,
    '',
  ]
  if (state.closeOuts) {
    lines.push('1. Follow-up issue: an earlier close-out step of this run already handled it. Open none.')
  } else {
    lines.push(
      '1. Follow-up issue. These findings were noted and not fixed:',
      noted,
      `   If any is still true at the PR head, open ONE issue for them, titled "[Follow-up] <summary> (from PR #${state.pr})". Leave out what the fixes already resolved. None left: open no issue.`,
    )
  }
  if (outcome.status === 'APPROVED' && config.merge) {
    lines.push(
      `2. Merge. The gate was green on ${state.gateSha}. Confirm the PR head is still that commit; if it moved, merge nothing and report why.`,
      `   Leave a comment review (a self-authored PR cannot be approved): gh pr review ${state.pr} --comment --body "Review passed: requirements covered, ${state.hasPlan ? 'plan followed, ' : ''}no blocking findings, gate green on ${state.gateSha}"`,
      `   Then: gh pr merge ${state.pr} --rebase --delete-branch`,
      '   If GitHub refuses only because an approval is missing, the PR is self-authored and you have admin rights, retry once with --admin. --admin is for the approval requirement alone: never use it past a failing or missing check, a conflict, or any other refusal.',
      `   If GitHub refuses because the branch conflicts with ${config.base} (another PR of this run merged first), force nothing and post nothing: report merged=false and conflict=true. Another step rebases the branch.`,
      '   For any other refusal, force nothing, leave a comment with the reason, and report merged=false and conflict=false.',
      `3. After a successful merge: remove the worktree ${state.worktree} if it still exists (git worktree remove), then git worktree prune ; git fetch origin --prune. If the repository checkout is on ${config.base} with a clean tree, fast-forward it: git merge --ff-only origin/${config.base}.`,
    )
  } else if (outcome.status === 'APPROVED') {
    lines.push(`2. Do not merge: the run was started with --no-merge. Comment on the PR: "Review passed and gate green on ${state.gateSha}. Left open: the drain ran with --no-merge." Keep the worktree.`)
  } else {
    lines.push(
      '2. Do not merge. Leave one comment on the PR that says why it is held and what is still open, so the record is on the PR and not only in this run:',
      `   ${outcome.status}${outcome.reason ? ' — ' + outcome.reason : ''}`,
      '   For CI_MISSING, name the checks or gate commands that never ran and say that a check that did not run is not a pass. Never use --admin and never touch branch protection. Keep the worktree: whoever picks the PR up needs `.pair/`.',
    )
  }
  lines.push('', 'Report: merged, conflict, merge_sha when merged, follow_up_issue (0 when none), and reason when you did not merge.')
  return lines.join('\n')
}

function rebasePrompt(issue, state, attempt) {
  return [
    HEADER,
    '',
    `ROLE: rebase PR #${state.pr} (issue #${issue.number}), attempt ${attempt}. The PR passed review and the gate, but another PR of this run merged first and GitHub now reports a conflict with ${config.base}.`,
    `Work in the worktree ${state.worktree}, on the PR branch. Run: git fetch origin ; git rebase origin/${config.base}`,
    'Resolve a conflict only when both sides stay whole: two entries added to the same changelog section, two items added to the same list, two imports or exports added side by side. Keep both, in the order the file uses.',
    'If any conflict needs a choice between two versions of the same code, or a change to logic, resolve nothing: run `git rebase --abort` and report failed with the paths. That conflict is for a person.',
    'After a clean rebase run the tests, then push with `git push --force-with-lease`. This is the one place a force push is allowed, and only with the lease, only on this PR branch.',
    '',
    'Report: status, head_sha after the push, the paths you resolved, and the reason when you failed.',
  ].join('\n')
}

function describe(d) {
  const tag = `[${d.severity || '?'}]${d.axis ? '[' + d.axis.replace(/[\[\]]/g, '') + ']' : ''} ${d.title}`
  const why = d.reason ? ': ' + d.reason : ''
  if (d.disposition === 'DISMISS') return `${tag} → DISMISSED${why}`
  if (d.disposition === 'RECORDED') return `${tag} → RECORDED${why}`
  if (d.disposition === 'NEEDS_LEO') return `${tag} → BLOCKED: recorded under 'Needs Léo'${why}`
  if (d.disposition === 'NOTED') return `${tag} → NOTED (non-blocking; follow-up)`
  return `${tag} → ACCEPTED`
}

// One Codex round and what follows from it. Returns what the caller should do:
// { next: 'gate' } | { next: 'again' } | { next: 'stop', status, reason }.
async function reviewRound(issue, state, round, label) {
  const tag = `#${issue.number} PR #${state.pr}`
  const reviewed = await step(reviewPrompt(issue, state, round, label), {
    label: `${tag} review ${label}`, phase: 'Review', schema: REVIEW_SCHEMA,
    model: config.models.ops, effort: config.efforts.ops,
  })
  state.reviewFiles++
  if (!reviewed.ok) return { next: 'stop', status: 'INCONCLUSIVE', reason: 'review step failed: ' + reviewed.error }
  const review = reviewed.value
  state.rounds++
  if (review.reviewed_sha) state.reviewedSha = review.reviewed_sha
  if (review.report) state.report = review.report
  state.unverified = []
  if (review.verdict === 'INCONCLUSIVE') {
    return { next: 'stop', status: 'INCONCLUSIVE', reason: review.note || 'the review did not conclude' }
  }
  // A fix the verification round calls NOT RESOLVED is an open blocking finding,
  // whether or not Codex also wrote it up as one.
  const findings = (review.findings || []).concat((review.not_resolved || []).map((line, i) => ({
    id: `r${state.reviewFiles}-nr${i + 1}`, severity: 'HIGH', axis: 'CORRECTNESS', title: 'NOT RESOLVED: ' + line, file: '',
  })))
  const blocking = findings.filter(f => f.severity === 'BLOCKER' || f.severity === 'HIGH')
  // Approval of the code never clears an item that waits for a decision.
  const pass = () => state.needsLeo.length
    ? { next: 'stop', status: 'BLOCKED', reason: 'Needs Léo: ' + state.needsLeo.join('; ') }
    : { next: 'gate' }
  if (review.verdict === 'LGTM' && blocking.length === 0) {
    state.noted.push(...findings)
    return pass()
  }
  if (blocking.length === 0) {
    // Not LGTM, and nothing a fixer could act on: never count that as approval.
    return { next: 'stop', status: 'INCONCLUSIVE', reason: `verdict ${review.verdict} with no blocking finding: ${review.note || 'see ' + (review.review_file || 'the review')}` }
  }

  let dispositions
  if (config.review === 'basic') {
    dispositions = findings.map(f => (f.severity === 'BLOCKER' || f.severity === 'HIGH')
      ? Object.assign({}, f, { disposition: 'ACCEPT', fix: `${f.file ? f.file + ': ' : ''}${f.title}. Details in ${review.review_file || 'the review'}.` })
      : Object.assign({}, f, { disposition: 'NOTED' }))
  } else {
    const triaged = await step(triagePrompt(issue, state, review, findings, round), {
      label: `${tag} triage ${label}`, phase: 'Review', schema: TRIAGE_SCHEMA,
      model: config.models.review, effort: config.efforts.review,
    })
    if (!triaged.ok) return { next: 'stop', status: 'INCONCLUSIVE', reason: 'triage step failed: ' + triaged.error }
    dispositions = triaged.value.dispositions || []
    // A blocking finding the triager did not rule on is held, never dismissed.
    const ruled = new Set(dispositions.map(d => d.id))
    const missing = blocking.filter(f => !ruled.has(f.id))
    if (missing.length) {
      return { next: 'stop', status: 'INCONCLUSIVE', reason: 'triage left blocking findings without a disposition: ' + missing.map(f => f.id).join(', ') }
    }
  }

  const accepted = dispositions.filter(d => d.disposition === 'ACCEPT')
  const needsLeo = dispositions.filter(d => d.disposition === 'NEEDS_LEO')
  state.noted.push(...dispositions.filter(d => d.disposition === 'NOTED'))
  state.needsLeo.push(...needsLeo.map(d => d.title))
  const entry = { round: state.rounds, lines: dispositions.filter(d => d.disposition !== 'ACCEPT').map(describe) }
  state.history.push(entry)

  // Nothing to fix: every blocking finding was dismissed or recorded with a
  // reason, or waits under Needs Léo.
  if (accepted.length === 0) return pass()

  const fixed = await step(fixPrompt(issue, state, accepted, state.rounds, 'review'), {
    label: `${tag} fix ${label}`, phase: 'Review', schema: FIX_SCHEMA,
    model: config.models.code, effort: config.efforts.code,
  })
  const fix = fixed.ok ? fixed.value : { status: 'failed', error: fixed.error }
  const applied = new Set(fix.applied || (fix.status === 'success' ? accepted.map(d => d.id) : []))
  for (const d of accepted) {
    const tagLine = `[${d.severity || '?'}]${d.axis ? '[' + d.axis.replace(/[\[\]]/g, '') + ']' : ''} ${d.title}`
    entry.lines.push(applied.has(d.id) ? `${tagLine} → FIXED` : `${tagLine} → NOT FIXED: the fixer could not apply it`)
  }
  if (fix.status === 'failed' || applied.size === 0) {
    return { next: 'stop', status: 'FIX_FAILED', reason: fix.error || 'the fixer applied none of the accepted fixes' }
  }
  // An accepted finding that was not fixed stays open: the PR cannot be approved past it.
  state.needsLeo.push(...accepted.filter(d => !applied.has(d.id)).map(d => 'accepted but not fixed: ' + d.title))
  state.unverified = accepted.filter(d => applied.has(d.id)).map(d => d.title)
  return { next: 'again' }
}

async function reviewLoop(issue, state) {
  for (let round = 1; round <= config.maxRounds; round++) {
    const label = round === 1 ? 'r1' : `r${round} (verify)`
    const result = await reviewRound(issue, state, round, label)
    if (result.next !== 'again') return result
  }
  return {
    next: 'stop',
    status: 'MAX_ITERATIONS_REACHED',
    reason: `fixes pushed after round ${config.maxRounds} were not verified: ${state.unverified.join('; ')}`,
  }
}

async function gateLoop(issue, state, exclusive) {
  const tag = `#${issue.number} PR #${state.pr}`
  for (let attempt = 0; ; attempt++) {
    const gated = await exclusive(() => step(gatePrompt(issue, state), {
      label: `${tag} gate${attempt ? ' (after CI fix ' + attempt + ')' : ''}`, phase: 'Gate and merge', schema: GATE_SCHEMA,
      model: config.models.ops, effort: config.efforts.ops,
    }))
    if (!gated.ok) return { status: 'CI_MISSING', reason: 'gate step failed: ' + gated.error }
    const gate = gated.value
    state.gate = gate
    if (gate.result === 'CI_GREEN') {
      state.gateSha = gate.sha
      return { status: 'APPROVED' }
    }
    if (gate.result === 'CI_MISSING') return { status: 'CI_MISSING', reason: gate.detail || 'a required check or gate command never ran' }
    if (attempt >= MAX_CI_FIX_ROUNDS) return { status: 'CI_FAILED', reason: gate.detail || 'the gate still fails after two CI fix rounds' }

    // A CI fix is code: fix it, have Codex verify the fix, then gate again.
    const failures = (gate.failures && gate.failures.length ? gate.failures : [{ name: 'gate', log_tail: gate.detail || '' }])
    const fixes = failures.map((f, i) => ({
      id: `ci${attempt + 1}-${i + 1}`,
      title: `[BLOCKER][CI] ${f.name}`,
      fix: `Make this gate pass without weakening it (no skipped, disabled or deleted test).\n${f.log_tail || ''}`,
    }))
    const fixed = await step(fixPrompt(issue, state, fixes, attempt + 1, 'CI fix'), {
      label: `${tag} CI fix ${attempt + 1}`, phase: 'Gate and merge', schema: FIX_SCHEMA,
      model: config.models.code, effort: config.efforts.code,
    })
    if (!fixed.ok || fixed.value.status === 'failed') {
      return { status: 'CI_FAILED', reason: 'the CI fix could not be applied: ' + (fixed.ok ? fixed.value.error || '' : fixed.error) }
    }
    state.history.push({ round: state.rounds, lines: fixes.map(f => `${f.title} → FIXED`) })
    if (config.review !== 'skip') {
      const verified = await reviewRound(issue, state, state.rounds + 1, `CI fix ${attempt + 1} (verify)`)
      if (verified.next === 'stop') return verified
      if (verified.next === 'again') {
        return { status: 'MAX_ITERATIONS_REACHED', reason: 'the CI fix drew new blocking findings; their fixes are not verified: ' + state.unverified.join('; ') }
      }
    }
  }
}

async function runIssue(issue, exclusive) {
  const tag = `#${issue.number}`
  const result = { issue: issue.number, title: issue.title, wave: issue.wave, size: issue.size, pr: null, status: 'FAILED', reason: '', rounds: 0, plan_review: 'none', report: '', follow_up_issue: 0, needs_leo: [], brief_gaps: [] }

  let plan = null
  if (issue.size !== 'small') {
    const planned = await step(planPrompt(issue, null), {
      label: `${tag} plan`, phase: 'Plan', schema: PLAN_SCHEMA, model: config.models.plan, effort: config.efforts.plan,
    })
    if (!planned.ok || planned.value.status !== 'success' || !planned.value.worktree) {
      result.reason = 'planning failed: ' + (planned.ok ? planned.value.error || 'no worktree returned' : planned.error)
      return result
    }
    plan = planned.value
    result.plan_review = plan.plan_review || 'skipped'
  }

  let code = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const coded = await step(codePrompt(issue, plan, issue.size === 'small' && attempt === 0), {
      label: `${tag} code${attempt ? ' (after plan revision)' : ''}`, phase: 'Code', schema: CODE_SCHEMA,
      model: config.models.code, effort: config.efforts.code,
    })
    if (!coded.ok) {
      result.reason = 'coding failed: ' + coded.error
      return result
    }
    code = coded.value
    if (code.status !== 'plan_rejected') break
    if (attempt === 1) {
      result.reason = 'the coder rejected the plan twice: ' + (code.reason || '')
      return result
    }
    // One round trip: a small issue gets its first plan, a planned issue gets a revision.
    const revised = await step(planPrompt(issue, { reason: code.reason, evidence: code.evidence, worktree: code.worktree || (plan && plan.worktree), escalated: !plan }), {
      label: `${tag} plan (${plan ? 'revision' : 'not small after all'})`, phase: 'Plan', schema: PLAN_SCHEMA,
      model: config.models.plan, effort: config.efforts.plan,
    })
    if (!revised.ok || revised.value.status !== 'success' || !revised.value.worktree) {
      result.reason = 'plan revision failed: ' + (revised.ok ? revised.value.error || 'no worktree returned' : revised.error)
      return result
    }
    if (!plan) result.size = 'medium'
    plan = Object.assign({}, revised.value, { plan_review: plan ? plan.plan_review : 'skipped' })
    result.plan_review = plan.plan_review || 'skipped'
  }
  result.brief_gaps = code.brief_gaps || []
  if (code.status !== 'success' || !code.pr || !code.worktree) {
    result.reason = 'coding failed: ' + (code.error || code.reason || 'no pull request was created')
    return result
  }
  result.pr = code.pr

  const state = {
    pr: code.pr, worktree: code.worktree, hasPlan: Boolean(plan), history: [], noted: [], needsLeo: [],
    rounds: 0, reviewFiles: 0, reviewedSha: '', unverified: [], report: '', gate: null, gateSha: '',
  }
  let outcome
  if (config.review === 'skip') {
    result.status = 'PR_OPEN'
    result.reason = 'left open: the drain ran with --skip-review'
    return result
  }
  const reviewed = await reviewLoop(issue, state)
  outcome = reviewed.next === 'gate' ? await gateLoop(issue, state, exclusive) : { status: reviewed.status, reason: reviewed.reason }
  if (outcome.next) outcome = { status: outcome.status, reason: outcome.reason }

  result.rounds = state.rounds
  result.report = state.report
  result.needs_leo = state.needsLeo
  const gateText = () => state.gate ? `${state.gate.result}${state.gate.policy ? ' (' + state.gate.policy + ')' : ''} @ ${state.gate.sha || '?'}` : 'not run'
  const closeOut = async () => {
    const merging = outcome.status === 'APPROVED' && config.merge
    const done = await exclusive(() => step(finalPrompt(issue, state, outcome), {
      label: `${tag} PR #${state.pr} ${merging ? 'merge' : 'close out'}${state.closeOuts ? ' (' + (state.closeOuts + 1) + ')' : ''}`, phase: 'Gate and merge', schema: FINAL_SCHEMA,
      model: config.models.ops, effort: config.efforts.ops,
    }))
    state.closeOuts = (state.closeOuts || 0) + 1
    if (done.ok && done.value.follow_up_issue) result.follow_up_issue = done.value.follow_up_issue
    return done
  }

  let closed = await closeOut()
  // Another PR of the run merged first and this one now conflicts with the base:
  // rebase it, gate the new head, and try the merge again.
  for (let rebases = 1; outcome.status === 'APPROVED' && config.merge && closed.ok && !closed.value.merged && closed.value.conflict; rebases++) {
    if (rebases > MAX_REBASE_ROUNDS) {
      outcome = { status: 'MERGE_FAILED', reason: `still conflicts with ${config.base} after ${MAX_REBASE_ROUNDS} rebases` }
    } else {
      const rebased = await step(rebasePrompt(issue, state, rebases), {
        label: `${tag} PR #${state.pr} rebase ${rebases}`, phase: 'Gate and merge', schema: REBASE_SCHEMA,
        model: config.models.code, effort: config.efforts.code,
      })
      if (rebased.ok && rebased.value.status === 'rebased') {
        result.rebases = rebases
        outcome = await gateLoop(issue, state, exclusive)
        if (outcome.next) outcome = { status: outcome.status, reason: outcome.reason }
        result.rounds = state.rounds
      } else {
        outcome = { status: 'MERGE_FAILED', reason: `conflicts with ${config.base} and was not rebased: ` + (rebased.ok ? rebased.value.reason || 'the conflict needs a person' : rebased.error) }
      }
    }
    closed = await closeOut()
  }
  result.gate = gateText()

  if (outcome.status !== 'APPROVED') {
    result.status = outcome.status
    result.reason = outcome.reason || ''
    if (!closed.ok) result.reason += ' (the hold comment was not posted: ' + closed.error + ')'
  } else if (!config.merge) {
    result.status = 'APPROVED'
    result.reason = 'left open: the drain ran with --no-merge'
  } else if (closed.ok && closed.value.merged) {
    result.status = 'MERGED'
  } else {
    result.status = 'MERGE_FAILED'
    result.reason = closed.ok ? closed.value.reason || 'the merge was refused' : closed.error
  }
  return result
}

if (config.selftest) {
  const checked = await step([
    'You are a launch check for the /drain-issues workflow. Change nothing. Find out and report:',
    '- cwd: the output of `pwd`',
    '- is_git_repository: whether `git rev-parse --is-inside-work-tree` succeeds',
    `- manuals_readable: whether you can read both ${pipelineDoc} and ${reviewDoc}`,
    '- gh_authenticated: whether `gh auth status` succeeds',
    '- codex_available: whether `codex --version` succeeds',
    '- notes: anything that failed, in one line each',
  ].join('\n'), { label: 'launch check', phase: 'Plan', schema: SELFTEST_SCHEMA, model: config.models.ops, effort: 'low' })
  const v = checked.ok ? checked.value : {}
  const ready = checked.ok && v.is_git_repository === true && v.manuals_readable === true && v.gh_authenticated === true && v.codex_available === true
  return { selftest: true, ok: ready, launched: checked.ok, result: checked.ok ? checked.value : null, error: checked.ok ? '' : checked.error }
}

const exclusive = serial()
const slot = limiter(config.maxParallel)
const results = []
const statusOf = new Map()
let stopped = null

for (const wave of config.waves) {
  const n = wave[0].wave
  if (stopped) {
    for (const issue of wave) {
      results.push({ issue: issue.number, title: issue.title, wave: n, size: issue.size, pr: null, status: 'NOT_STARTED', reason: stopped })
    }
    continue
  }
  const runnable = []
  for (const issue of wave) {
    const unmet = issue.dependsOn.filter(d => statusOf.has(d) && statusOf.get(d) !== 'MERGED')
    if (unmet.length) {
      const skipped = { issue: issue.number, title: issue.title, wave: n, size: issue.size, pr: null, status: 'SKIPPED_DEPENDENCY', reason: 'depends on ' + unmet.map(d => `#${d} (${statusOf.get(d)})`).join(', ') }
      results.push(skipped)
      statusOf.set(issue.number, skipped.status)
    } else {
      runnable.push(issue)
    }
  }
  log(`Wave ${n}: ${runnable.length} issue(s)${wave.length - runnable.length ? `, ${wave.length - runnable.length} skipped for an unmerged dependency` : ''}`)
  const done = await parallel(runnable.map(issue => () => slot(() => runIssue(issue, exclusive))))
  const waveResults = done.map((r, i) => r || {
    issue: runnable[i].number, title: runnable[i].title, wave: n, size: runnable[i].size, pr: null, status: 'FAILED', reason: 'the issue chain ended with an unexpected error',
  })
  for (const r of waveResults) {
    results.push(r)
    statusOf.set(r.issue, r.status)
    log(`#${r.issue}${r.pr ? ' PR #' + r.pr : ''}: ${r.status}${r.reason ? ' — ' + r.reason : ''}`)
  }

  // Stop rules. A gate that is down holds every further PR, and a wave that
  // mostly fails says something is wrong that more waves will not fix.
  const gated = waveResults.filter(r => r.gate && r.gate !== 'not run')
  if (gated.length && gated.every(r => r.status === 'CI_MISSING')) {
    stopped = `stopped after wave ${n}: the gate never ran on any pull request of the wave (CI_MISSING)`
  } else {
    const failed = waveResults.filter(r => !SUCCESS.includes(r.status)).length
    if (failed >= 2 && failed * 2 > waveResults.length) {
      stopped = `stopped after wave ${n}: ${failed} of its ${waveResults.length} issues did not get through`
    }
  }
  if (stopped) log(stopped)
}

const count = status => results.filter(r => r.status === status).length
return {
  repo: config.repo,
  stopped,
  totals: {
    issues: results.length,
    prs: results.filter(r => r.pr).length,
    merged: count('MERGED'),
    approved_not_merged: count('APPROVED'),
    left_open_unreviewed: count('PR_OPEN'),
    held_ci_missing: count('CI_MISSING'),
    needs_attention: results.filter(r => r.pr && !SUCCESS.includes(r.status) && r.status !== 'CI_MISSING').length,
    failed_without_pr: results.filter(r => !r.pr && r.status === 'FAILED').length,
    skipped_dependency: count('SKIPPED_DEPENDENCY'),
    not_started: count('NOT_STARTED'),
  },
  options: {
    max_parallel: config.maxParallel, max_rounds: config.maxRounds, merge: config.merge, review: config.review,
    plan_review: config.planReview, gate: config.gate, models: config.models, efforts: config.efforts,
  },
  results,
}
