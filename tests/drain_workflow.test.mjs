// Orchestration tests for workflows/drain-issues-run.js. No model runs: every
// agent is played by a table in the test (see workflow_harness.mjs).

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { readScript, runWorkflow } from './workflow_harness.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(ROOT, 'workflows', 'drain-issues-run.js')

const issue = (number, extra = {}) => ({ number, title: `Issue ${number}`, size: 'medium', ...extra })
const args = (waves, options = {}) => ({ repo: 'acme/app', base: 'main', commands_dir: '/home/u/.claude/commands', waves, options })

const kindOf = label => {
  if (/ plan( \(|$)/.test(label)) return 'plan'
  if (/ code( \(|$)/.test(label)) return 'code'
  if (/ gate( \(|$)/.test(label)) return 'gate'
  if (/ CI fix \d+ \(verify\)/.test(label)) return 'review'
  if (/ CI fix \d+$/.test(label)) return 'cifix'
  if (/ review /.test(label)) return 'review'
  if (/ triage /.test(label)) return 'triage'
  if (/ fix /.test(label)) return 'fix'
  if (/ rebase \d+$/.test(label)) return 'rebase'
  if (/ (merge|close out)( \(\d+\))?$/.test(label)) return 'final'
  return 'other'
}
const issueOf = label => Number(/^#(\d+)/.exec(label)[1])

const LGTM = sha => ({ verdict: 'LGTM', reviewed_sha: sha, findings: [] })
const CHANGES = (sha, ...findings) => ({ verdict: 'CHANGES_REQUESTED', reviewed_sha: sha, findings, review_file: '/w/.pair/REVIEW.md' })
const finding = (id, severity = 'BLOCKER', axis = 'AC') => ({ id, severity, axis, title: `finding ${id}`, file: 'a.py' })
const accept = id => ({ id, severity: 'BLOCKER', axis: 'AC', title: `finding ${id}`, disposition: 'ACCEPT', fix: `a.py:1 change for ${id}` })

/** Agents that always succeed; `over` replaces a kind with a value, a list of values (one per call) or a function. */
function players(over = {}) {
  const seen = {}
  const base = {
    plan: c => ({ status: 'success', worktree: `/w/${issueOf(c.label)}`, plan_review: /PLAN REVIEW block is part/.test(c.prompt) ? 'reviewed' : 'skipped', unresolved: [] }),
    code: c => ({ status: 'success', pr: 100 + issueOf(c.label), worktree: `/w/${issueOf(c.label)}`, brief_gaps: [] }),
    review: () => LGTM('sha-r'),
    triage: c => ({ dispositions: JSON.parse(/FINDINGS:\n([\s\S]*?)\n\nITERATION HISTORY:/.exec(c.prompt)[1]).map(f => accept(f.id)) }),
    fix: () => ({ status: 'success', head_sha: 'sha-fix' }),
    cifix: () => ({ status: 'success', head_sha: 'sha-cifix' }),
    gate: () => ({ result: 'CI_GREEN', policy: 'local', sha: 'sha-gate', detail: 'make preflight: 0' }),
    final: c => ({ merged: / merge( \(\d+\))?$/.test(c.label), conflict: false, merge_sha: 'sha-merge', follow_up_issue: 0 }),
    rebase: () => ({ status: 'rebased', head_sha: 'sha-rebased', resolved: ['CHANGELOG.md'] }),
  }
  return call => {
    const kind = kindOf(call.label)
    call.kind = kind
    const key = kind + ':' + issueOf(call.label)
    const i = (seen[key] = (seen[key] || 0) + 1) - 1
    const o = over[kind]
    if (o === undefined) return base[kind](call)
    if (typeof o === 'function') return o(call, i, base[kind])
    if (Array.isArray(o)) return i < o.length ? o[i] : base[kind](call)
    return o
  }
}

const run = (waves, options, over) => runWorkflow(SCRIPT, args(waves, options), players(over))
const kinds = r => r.calls.map(c => c.kind)
const only = (r, kind) => r.calls.filter(c => c.kind === kind)
const resultOf = (r, number) => r.result.results.find(x => x.issue === number)

test('meta is a literal with the phases the script uses', () => {
  const { meta, body } = readScript(SCRIPT)
  assert.equal(meta.name, 'drain-issues-run')
  assert.ok(meta.description)
  const used = new Set([...body.matchAll(/phase: '([^']+)'/g)].map(m => m[1]))
  assert.deepEqual([...used].sort(), Array.from(meta.phases, p => p.title).sort())
})

test('every section and prompt the agents are sent to exists in the command files', () => {
  const { body } = readScript(SCRIPT)
  const docs = readFileSync(path.join(ROOT, 'issue-pipeline.md'), 'utf8') + '\n' + readFileSync(path.join(ROOT, 'full-review.md'), 'utf8')
  const headings = [...body.matchAll(/"(#{2,3} [^"]+)"/g)].map(m => m[1].replace(/\\`/g, '`'))
  assert.ok(headings.length >= 9, 'expected the prompts to cite sections')
  for (const heading of headings) {
    assert.ok(docs.split('\n').some(line => line === heading || line.startsWith(heading + ' ')), `no section "${heading}" in issue-pipeline.md or full-review.md`)
  }
  for (const phrase of ['Plan the fix for GitHub issue', 'Implement GitHub issue', 'Read the file mentioned in the review', 'PLAN REVIEW', 'medium or large issue', 'small issue', '## Needs Léo', '## Deviations from the plan', 'NOT RESOLVED', 'REVIEWED_SHA', 'Triager']) {
    assert.ok(body.includes(phrase), `script no longer mentions ${phrase}`)
    assert.ok(docs.includes(phrase), `command files no longer mention ${phrase}`)
  }
})

test('medium issue: plan, code, one review round, gate, merge, each on its model and effort', async () => {
  const r = await run([[issue(7)]])
  assert.equal(r.error, null)
  assert.deepEqual(kinds(r), ['plan', 'code', 'review', 'gate', 'final'])
  const [plan, code, review, gate, final] = r.calls
  assert.deepEqual([plan.opts.model, plan.opts.effort], ['fable', 'high'])
  assert.deepEqual([code.opts.model, code.opts.effort], ['opus', 'medium'])
  assert.deepEqual([review.opts.model, gate.opts.model, final.opts.model], ['opus', 'opus', 'opus'])
  assert.match(plan.prompt, /gh issue edit 7 --add-assignee @me/)
  assert.match(plan.prompt, /PLAN REVIEW block is not part of your prompt/)
  assert.match(code.prompt, /Planner worktree: \/w\/7/)
  assert.doesNotMatch(code.prompt, /add-assignee/)
  assert.match(review.prompt, /ROUND=1/)
  assert.match(review.prompt, /--plan=\/w\/7\/\.pair\/PLAN\.md/)
  assert.match(final.prompt, /gh pr merge 107 --rebase --delete-branch/)
  assert.match(final.prompt, /gate was green on sha-gate/)
  assert.equal(resultOf(r, 7).status, 'MERGED')
  assert.equal(r.result.totals.merged, 1)
  for (const c of r.calls) assert.ok(c.opts.schema && c.opts.phase && c.opts.label)
})

test('small issue goes straight to the coder; large issue gets the plan review', async () => {
  const r = await run([[issue(1, { size: 'small' }), issue(2, { size: 'large' })]])
  assert.deepEqual(only(r, 'plan').map(c => issueOf(c.label)), [2])
  assert.match(only(r, 'plan')[0].prompt, /PLAN REVIEW block is part of your prompt/)
  const small = only(r, 'code').find(c => issueOf(c.label) === 1)
  assert.match(small.prompt, /"small issue" block/)
  assert.match(small.prompt, /gh issue edit 1 --add-assignee @me/)
  assert.match(only(r, 'review').find(c => issueOf(c.label) === 1).prompt, /there is no plan/)
  assert.equal(resultOf(r, 2).plan_review, 'reviewed')

  const off = await run([[issue(2, { size: 'large' })]], { plan_review: false })
  assert.match(only(off, 'plan')[0].prompt, /PLAN REVIEW block is not part/)
})

test('a fix round is verified against the commit the previous round reviewed', async () => {
  const r = await run([[issue(3)]], {}, {
    review: [CHANGES('sha-round1', finding('r1-1')), LGTM('sha-round2')],
    fix: { status: 'success', head_sha: 'sha-after-fix', applied: ['r1-1'] },
  })
  assert.deepEqual(kinds(r), ['plan', 'code', 'review', 'triage', 'fix', 'review', 'gate', 'final'])
  const second = only(r, 'review')[1]
  assert.match(second.prompt, /ROUND=2/)
  assert.match(second.prompt, /REVIEWED_SHA=sha-round1 /)
  assert.doesNotMatch(second.prompt, /sha-after-fix/)
  assert.match(second.prompt, /Iteration 1:\n- \[BLOCKER\]\[AC\] finding r1-1 → FIXED/)
  assert.deepEqual([only(r, 'triage')[0].opts.model, only(r, 'triage')[0].opts.effort], ['fable', 'medium'])
  assert.match(only(r, 'fix')[0].prompt, /\[r1-1\] finding r1-1\na\.py:1 change for r1-1/)
  assert.equal(resultOf(r, 3).status, 'MERGED')
  assert.equal(resultOf(r, 3).rounds, 2)
})

test('the round limit holds: three Codex rounds, then MAX_ITERATIONS_REACHED and no gate', async () => {
  const r = await run([[issue(4)]], {}, { review: (c, i) => CHANGES(`sha-${i + 1}`, finding(`r${i + 1}-1`)) })
  assert.equal(only(r, 'review').length, 3)
  assert.equal(only(r, 'fix').length, 3)
  assert.equal(only(r, 'gate').length, 0)
  assert.equal(resultOf(r, 4).status, 'MAX_ITERATIONS_REACHED')
  assert.match(resultOf(r, 4).reason, /not verified: finding r3-1/)
  const final = only(r, 'final')[0]
  assert.match(final.label, /close out$/)
  assert.match(final.prompt, /Do not merge/)
  assert.doesNotMatch(final.prompt, /gh pr merge/)

  const five = await run([[issue(4)]], { max_rounds: 5 }, { review: (c, i) => CHANGES(`sha-${i + 1}`, finding(`r${i + 1}-1`)) })
  assert.equal(only(five, 'review').length, 5)
})

test('Needs Léo blocks the PR even after the other findings are fixed and verified', async () => {
  const r = await run([[issue(5)]], {}, {
    review: [CHANGES('s1', finding('r1-1'), finding('r1-2')), LGTM('s2')],
    triage: { dispositions: [accept('r1-1'), { id: 'r1-2', severity: 'HIGH', axis: 'AC', title: 'needs redesign', disposition: 'NEEDS_LEO', reason: 'criterion needs a schema change' }] },
  })
  assert.deepEqual(kinds(r), ['plan', 'code', 'review', 'triage', 'fix', 'review', 'final'])
  assert.equal(resultOf(r, 5).status, 'BLOCKED')
  assert.deepEqual(resultOf(r, 5).needs_leo, ['needs redesign'])
  assert.match(only(r, 'review')[1].prompt, /needs redesign → BLOCKED: recorded under 'Needs Léo'/)
})

test('dismissed findings go to the gate without a fixer; an unruled blocking finding holds the PR', async () => {
  const dismissed = await run([[issue(6)]], {}, {
    review: [CHANGES('s1', finding('r1-1', 'HIGH', 'CORRECTNESS'), finding('r1-2', 'LOW', 'CORRECTNESS'))],
    triage: { dispositions: [
      { id: 'r1-1', severity: 'HIGH', axis: 'CORRECTNESS', title: 'finding r1-1', disposition: 'DISMISS', reason: 'out of scope' },
      { id: 'r1-2', severity: 'LOW', title: 'finding r1-2', disposition: 'NOTED' },
    ] },
  })
  assert.deepEqual(kinds(dismissed), ['plan', 'code', 'review', 'triage', 'gate', 'final'])
  assert.equal(resultOf(dismissed, 6).status, 'MERGED')
  assert.match(only(dismissed, 'final')[0].prompt, /- \[LOW\] finding r1-2/)

  const unruled = await run([[issue(6)]], {}, {
    review: [CHANGES('s1', finding('r1-1'), finding('r1-2'))],
    triage: { dispositions: [accept('r1-1')] },
  })
  assert.equal(resultOf(unruled, 6).status, 'INCONCLUSIVE')
  assert.match(resultOf(unruled, 6).reason, /without a disposition: r1-2/)
  assert.equal(only(unruled, 'fix').length, 0)
  assert.equal(only(unruled, 'gate').length, 0)
})

test('a review that does not conclude never reaches the gate', async () => {
  for (const review of [
    { verdict: 'INCONCLUSIVE', reviewed_sha: 's', findings: [], note: 'NO_REVIEW_OUTPUT' },
    { verdict: 'BLOCKED', reviewed_sha: 's', findings: [], note: 'Gateway self-check failed' },
    null,
  ]) {
    const r = await run([[issue(8)]], {}, { review: () => review })
    assert.equal(resultOf(r, 8).status, 'INCONCLUSIVE')
    assert.equal(only(r, 'gate').length, 0)
    assert.doesNotMatch(only(r, 'final')[0].prompt, /gh pr merge/)
  }
})

test('NOT RESOLVED lines of a verification round are fixed again, and an unapplied fix blocks', async () => {
  const r = await run([[issue(9)]], {}, {
    review: [CHANGES('s1', finding('r1-1')), { verdict: 'CHANGES_REQUESTED', reviewed_sha: 's2', findings: [], not_resolved: ['Character limit'] }, LGTM('s3')],
  })
  assert.deepEqual(kinds(r), ['plan', 'code', 'review', 'triage', 'fix', 'review', 'triage', 'fix', 'review', 'gate', 'final'])
  assert.match(only(r, 'triage')[1].prompt, /NOT RESOLVED: Character limit/)
  assert.equal(resultOf(r, 9).status, 'MERGED')

  const partial = await run([[issue(9)]], {}, {
    review: [CHANGES('s1', finding('r1-1'), finding('r1-2')), LGTM('s2')],
    fix: { status: 'partial', head_sha: 'h', applied: ['r1-1'], unapplied: [{ id: 'r1-2', reason: 'site moved' }] },
  })
  assert.equal(resultOf(partial, 9).status, 'BLOCKED')
  assert.match(resultOf(partial, 9).reason, /accepted but not fixed: finding r1-2/)

  const none = await run([[issue(9)]], {}, { review: [CHANGES('s1', finding('r1-1'))], fix: { status: 'failed', error: 'tests broke' } })
  assert.equal(resultOf(none, 9).status, 'FIX_FAILED')
  assert.equal(only(none, 'review').length, 1)
})

test('plan_rejected: a small issue is replanned as medium once; a second rejection fails the issue', async () => {
  const r = await run([[issue(10, { size: 'small' })]], {}, {
    code: [{ status: 'plan_rejected', reason: 'needs a plan: touches auth', worktree: '/w/early' }],
  })
  assert.deepEqual(kinds(r), ['code', 'plan', 'code', 'review', 'gate', 'final'])
  const plan = only(r, 'plan')[0]
  assert.match(plan.prompt, /needs a plan: touches auth/)
  assert.match(plan.prompt, /worktree already exists at \/w\/early/)
  assert.match(plan.prompt, /first treated as small/)
  assert.match(only(r, 'code')[1].prompt, /"medium or large issue" block/)
  assert.equal(resultOf(r, 10).size, 'medium')
  assert.equal(resultOf(r, 10).status, 'MERGED')

  const revised = await run([[issue(11)]], {}, { code: [{ status: 'plan_rejected', reason: 'caller breaks', evidence: 'x.py:9' }] })
  assert.deepEqual(kinds(revised).slice(0, 4), ['plan', 'code', 'plan', 'code'])
  assert.match(only(revised, 'plan')[1].prompt, /Revise `\.pair\/PLAN\.md`/)
  assert.match(only(revised, 'plan')[1].prompt, /Evidence: x\.py:9/)

  const twice = await run([[issue(11)]], {}, { code: { status: 'plan_rejected', reason: 'still wrong' } })
  assert.deepEqual(kinds(twice), ['plan', 'code', 'plan', 'code'])
  assert.equal(resultOf(twice, 11).status, 'FAILED')
  assert.match(resultOf(twice, 11).reason, /rejected the plan twice/)
})

test('a failing gate gets a CI fix that Codex verifies; after two CI fixes the PR is CI_FAILED', async () => {
  const failed = { result: 'CI_FAILED', policy: 'local', sha: 'g1', detail: 'make preflight: 2', failures: [{ name: 'make preflight', log_tail: 'E assert 1 == 2' }] }
  const r = await run([[issue(12)]], {}, { gate: [failed] })
  assert.deepEqual(kinds(r), ['plan', 'code', 'review', 'gate', 'cifix', 'review', 'gate', 'final'])
  assert.match(only(r, 'cifix')[0].prompt, /\[BLOCKER\]\[CI\] make preflight/)
  assert.match(only(r, 'cifix')[0].prompt, /E assert 1 == 2/)
  assert.match(only(r, 'review')[1].prompt, /REVIEWED_SHA=sha-r /)
  assert.equal(resultOf(r, 12).status, 'MERGED')

  const stuck = await run([[issue(12)]], {}, { gate: failed })
  assert.equal(only(stuck, 'cifix').length, 2)
  assert.equal(only(stuck, 'gate').length, 3)
  assert.equal(resultOf(stuck, 12).status, 'CI_FAILED')
  assert.doesNotMatch(only(stuck, 'final')[0].prompt, /gh pr merge/)
})

test('a gate that never ran holds the PR, and a wave where it never ran anywhere stops the drain', async () => {
  const missing = { result: 'CI_MISSING', policy: 'github', sha: 'g', detail: 'test: never started (billing)' }
  const r = await run([[issue(1), issue(2)], [issue(3)]], {}, { gate: missing })
  assert.equal(resultOf(r, 1).status, 'CI_MISSING')
  assert.equal(resultOf(r, 3).status, 'NOT_STARTED')
  assert.match(r.result.stopped, /CI_MISSING/)
  assert.equal(r.result.totals.held_ci_missing, 2)
  assert.equal(r.result.totals.not_started, 1)
  assert.equal(r.calls.filter(c => issueOf(c.label) === 3).length, 0)
  for (const c of only(r, 'final')) {
    assert.match(c.prompt, /a check that did not run is not a pass/)
    assert.doesNotMatch(c.prompt, /gh pr merge/)
  }

  const one = await run([[issue(1), issue(2)], [issue(3)]], {}, { gate: c => issueOf(c.label) === 1 ? missing : { result: 'CI_GREEN', policy: 'github', sha: 'g' } })
  assert.equal(one.result.stopped, null)
  assert.equal(resultOf(one, 3).status, 'MERGED')
})

test('a wave where most issues fail stops the drain; one failure does not', async () => {
  const r = await run([[issue(1), issue(2), issue(3)], [issue(4)]], {}, { code: c => issueOf(c.label) === 3 ? { status: 'success', pr: 103, worktree: '/w/3' } : { status: 'failed', error: 'tests fail' } })
  assert.match(r.result.stopped, /2 of its 3 issues/)
  assert.equal(resultOf(r, 4).status, 'NOT_STARTED')
  assert.equal(r.result.totals.failed_without_pr, 2)

  const single = await run([[issue(1)], [issue(2)]], {}, { code: c => issueOf(c.label) === 1 ? { status: 'failed', error: 'x' } : { status: 'success', pr: 102, worktree: '/w/2' } })
  assert.equal(single.result.stopped, null)
  assert.equal(resultOf(single, 2).status, 'MERGED')
})

test('an issue whose dependency did not merge is skipped; independent issues still run', async () => {
  const r = await run([[issue(1), issue(2), issue(5)], [issue(3, { depends_on: [1] }), issue(4, { depends_on: [2] })]], {}, {
    review: c => issueOf(c.label) === 1 ? { verdict: 'INCONCLUSIVE', reviewed_sha: 's', findings: [] } : LGTM('s'),
  })
  assert.equal(resultOf(r, 3).status, 'SKIPPED_DEPENDENCY')
  assert.match(resultOf(r, 3).reason, /#1 \(INCONCLUSIVE\)/)
  assert.equal(resultOf(r, 4).status, 'MERGED')
  assert.equal(r.calls.filter(c => issueOf(c.label) === 3).length, 0)
})

test('one agent failing ends that issue only', async () => {
  const r = await run([[issue(1), issue(2)]], {}, { plan: c => { if (issueOf(c.label) === 1) throw new Error('agent stalled on all 6 attempts') ; return { status: 'success', worktree: '/w/2', plan_review: 'skipped' } } })
  assert.equal(r.error, null)
  assert.equal(resultOf(r, 1).status, 'FAILED')
  assert.match(resultOf(r, 1).reason, /stalled on all 6 attempts/)
  assert.equal(resultOf(r, 2).status, 'MERGED')
})

test('max_parallel bounds the issues in flight, and gates and merges never overlap', async () => {
  const inFlight = new Set()
  let peak = 0
  let exclusive = 0
  let exclusivePeak = 0
  const base = players()
  const tick = () => new Promise(resolve => setTimeout(resolve, 2))
  const r = await runWorkflow(SCRIPT, args([[1, 2, 3, 4, 5].map(n => issue(n))], { max_parallel: 2 }), async call => {
    const n = issueOf(call.label)
    const value = base(call)
    if (call.kind === 'plan') inFlight.add(n)
    peak = Math.max(peak, inFlight.size)
    const serial = call.kind === 'gate' || call.kind === 'final'
    if (serial) exclusivePeak = Math.max(exclusivePeak, ++exclusive)
    await tick()
    if (serial) exclusive--
    if (call.kind === 'final') inFlight.delete(n)
    return value
  })
  assert.equal(r.result.totals.merged, 5)
  assert.equal(peak, 2)
  assert.equal(exclusivePeak, 1)
})

test('--no-merge approves without merging; --skip-review leaves the PR open; basic review skips the triager', async () => {
  const noMerge = await run([[issue(1)]], { merge: false })
  assert.equal(resultOf(noMerge, 1).status, 'APPROVED')
  assert.doesNotMatch(only(noMerge, 'final')[0].prompt, /gh pr merge/)
  assert.match(only(noMerge, 'final')[0].prompt, /--no-merge/)

  const skip = await run([[issue(1)]], { review: 'skip' })
  assert.deepEqual(kinds(skip), ['plan', 'code'])
  assert.equal(resultOf(skip, 1).status, 'PR_OPEN')

  const basic = await run([[issue(1)]], { review: 'basic' }, { review: [CHANGES('s1', finding('r1-1', 'HIGH'))] })
  assert.deepEqual(kinds(basic), ['plan', 'code', 'review', 'fix', 'review', 'gate', 'final'])
  assert.match(only(basic, 'review')[0].prompt, /`--basic-review` mode/)
  assert.match(only(basic, 'review')[0].prompt, /run_review\.py/)
})

test('model, effort and gate options reach the agents', async () => {
  const r = await run([[issue(1)]], { gate: 'local', models: { plan: 'sonnet', code: 'sonnet', review: 'opus' }, efforts: { plan: 'xhigh', code: 'high' } }, {
    review: [CHANGES('s1', finding('r1-1'))],
  })
  assert.deepEqual([only(r, 'plan')[0].opts.model, only(r, 'plan')[0].opts.effort], ['sonnet', 'xhigh'])
  assert.deepEqual([only(r, 'code')[0].opts.model, only(r, 'code')[0].opts.effort], ['sonnet', 'high'])
  assert.deepEqual([only(r, 'fix')[0].opts.model, only(r, 'fix')[0].opts.effort], ['sonnet', 'high'])
  assert.equal(only(r, 'triage')[0].opts.model, 'opus')
  assert.match(only(r, 'gate')[0].prompt, /--gate=local: that is the policy/)
  const auto = await run([[issue(1)]])
  assert.match(only(auto, 'gate')[0].prompt, /decide the policy as "### Gate policy" says/)
})

test('a bad plan is refused before any agent starts', async () => {
  const bad = async (a, pattern) => {
    const r = await runWorkflow(SCRIPT, a, players())
    assert.match(String(r.error && r.error.message), pattern)
    assert.equal(r.calls.length, 0)
  }
  await bad(undefined, /args must be an object/)
  await bad({ waves: [[issue(1)]] }, /commands_dir/)
  await bad(args([]), /non-empty array of waves/)
  await bad(args([[issue(1), issue(1)]]), /appears twice/)
  await bad(args([[issue(1, { size: 'huge' })]]), /size must be/)
  await bad(args([[issue(1, { depends_on: [2] }), issue(2)]]), /must be in an earlier wave/)
  await bad(args([[issue(1)]], { models: { code: 'claude-opus-5-6' } }), /never a pinned id/)
  await bad(args([[issue(1)]], { efforts: { plan: 'extreme' } }), /efforts\.plan/)
  await bad(args([[issue(1)]], { max_parallel: 0 }), /max_parallel/)
  await bad(args([[issue(1)]], { review: 'thorough' }), /options\.review/)
})

test('a PR that conflicts after another merge is rebased, gated again and merged', async () => {
  const conflict = { merged: false, conflict: true, follow_up_issue: 77 }
  const r = await run([[issue(1, { size: 'small' })]], {}, { final: [conflict], gate: [undefined, { result: 'CI_GREEN', policy: 'local', sha: 'sha-rebased' }].map(g => g || { result: 'CI_GREEN', policy: 'local', sha: 'sha-gate' }) })
  assert.deepEqual(kinds(r), ['code', 'review', 'gate', 'final', 'rebase', 'gate', 'final'])
  const one = resultOf(r, 1)
  assert.equal(one.status, 'MERGED')
  assert.equal(one.rebases, 1)
  assert.equal(one.follow_up_issue, 77)
  assert.match(one.gate, /sha-rebased/)
  const [first, second] = only(r, 'final')
  assert.match(first.prompt, /report merged=false and conflict=true/)
  assert.match(first.prompt, /Follow-up issue\. These findings/)
  assert.match(second.prompt, /already handled it\. Open none/)
  assert.match(second.prompt, /gate green on sha-rebased/)
  assert.doesNotMatch(first.prompt, /plan followed/, 'a small issue has no plan to follow')
  assert.match(only(r, 'rebase')[0].prompt, /git rebase origin\/main/)
  assert.equal(only(r, 'rebase')[0].opts.model, 'opus')

  const planned = await run([[issue(2)]], {})
  assert.match(only(planned, 'final')[0].prompt, /plan followed/)
})

test('a rebase that needs a person, or keeps conflicting, holds the PR with a comment', async () => {
  const conflict = { merged: false, conflict: true }
  const failed = await run([[issue(1)]], {}, { final: [conflict], rebase: { status: 'failed', reason: 'both sides rewrote limiter.py' } })
  assert.deepEqual(kinds(failed).slice(-3), ['final', 'rebase', 'final'])
  assert.equal(resultOf(failed, 1).status, 'MERGE_FAILED')
  assert.match(resultOf(failed, 1).reason, /both sides rewrote limiter\.py/)
  assert.match(only(failed, 'final')[1].label, /close out/)
  assert.match(only(failed, 'final')[1].prompt, /Do not merge\. Leave one comment/)

  const again = await run([[issue(1)]], {}, { final: [conflict, conflict, conflict] })
  assert.equal(only(again, 'rebase').length, 2)
  assert.equal(resultOf(again, 1).status, 'MERGE_FAILED')
  assert.match(resultOf(again, 1).reason, /after 2 rebases/)

  const redGate = await run([[issue(1)]], {}, { final: [conflict], gate: [undefined, { result: 'CI_MISSING', sha: 'x', detail: 'make preflight never ran' }].map(g => g || { result: 'CI_GREEN', policy: 'local', sha: 'sha-gate' }) })
  assert.equal(resultOf(redGate, 1).status, 'CI_MISSING')
  assert.equal(only(redGate, 'rebase').length, 1)
})

test('a coder that follows a plan starts from the current base', async () => {
  const r = await run([[issue(1, { size: 'small' }), issue(2)]], {})
  const [small, planned] = [1, 2].map(n => only(r, 'code').find(c => issueOf(c.label) === n))
  assert.match(planned.prompt, /git merge --ff-only origin\/main/)
  assert.doesNotMatch(small.prompt, /--ff-only/, 'a small issue creates its worktree from a fresh fetch')
})

test('every agent is told to keep its temporary files apart from the other issues', async () => {
  const r = await run([[issue(1), issue(2, { size: 'large' })]], {}, { review: [CHANGES('s1', finding('r1-1'))] })
  assert.ok(r.calls.length >= 12)
  for (const call of r.calls) assert.match(call.prompt, /Create every temporary file or folder with `mktemp`/, call.label)
})

test('selftest runs one cheap agent and touches no issue', async () => {
  const noCodex = await runWorkflow(SCRIPT, { selftest: true, commands_dir: '/home/u/.claude/commands' }, () => ({ cwd: '/repo', is_git_repository: true, manuals_readable: true, gh_authenticated: true, codex_available: false }))
  assert.equal(noCodex.result.ok, false, 'a missing tool is not ok')
  assert.equal(noCodex.result.launched, true)
  const r = await runWorkflow(SCRIPT, { selftest: true, commands_dir: '/home/u/.claude/commands' }, () => ({ cwd: '/repo', is_git_repository: true, manuals_readable: true, gh_authenticated: true, codex_available: true }))
  assert.equal(r.error, null)
  assert.equal(r.calls.length, 1)
  assert.equal(r.calls[0].opts.effort, 'low')
  assert.equal(r.result.ok, true)
})

test('prompts are deterministic, so a relaunched run replays from its saved results', async () => {
  const a = await run([[issue(1), issue(2, { size: 'small' })]])
  const b = await run([[issue(1), issue(2, { size: 'small' })]])
  const byLabel = r => Object.fromEntries(r.calls.map(c => [c.label, c.prompt]))
  assert.deepEqual(byLabel(a), byLabel(b))
})

test('the args example in drain-issues.md is a plan the script accepts, and the command lists every result', async () => {
  const command = readFileSync(path.join(ROOT, 'drain-issues.md'), 'utf8')
  const example = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(command)[1].replace('<absolute path of the commands folder>', '/home/u/.claude/commands'))
  const r = await runWorkflow(SCRIPT, example, players())
  assert.equal(r.error, null)
  assert.deepEqual(r.result.results.map(x => [x.issue, x.status]), [[12, 'MERGED'], [18, 'MERGED']])
  assert.deepEqual(kinds(r).filter(k => k === 'plan').length, 1)

  const { body } = readScript(SCRIPT)
  const statuses = ['MERGED', 'APPROVED', 'PR_OPEN', 'CI_MISSING', 'CI_FAILED', 'BLOCKED', 'MAX_ITERATIONS_REACHED', 'INCONCLUSIVE', 'FIX_FAILED', 'MERGE_FAILED', 'FAILED', 'SKIPPED_DEPENDENCY', 'NOT_STARTED']
  for (const status of statuses) {
    assert.ok(body.includes(`'${status}'`), `the script no longer returns ${status}`)
    assert.ok(command.includes('`' + status + '`'), `drain-issues.md does not explain ${status}`)
  }
})
