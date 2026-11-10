"""Offline integration checks for Codex-only availability routing."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import patch

import run_review as gateway


class CodexOnlyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.repo = self.root / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
                 'commit', '--allow-empty', '-qm', 'fixture')
        self.sha = self.git('rev-parse', 'HEAD').strip()
        self.prompt = self.root / 'inputs' / 'prompt.md'
        self.prompt.parent.mkdir(mode=0o700)
        self.prompt.write_text('Review the supplied immutable snapshot.')
        self.context = self.root / 'evidence'
        self.context.mkdir(mode=0o700)
        (self.context / 'requirements.md').write_text('Fixture: no behavioral criteria.')
        self.artifacts = self.root / 'artifacts'
        self.artifacts.mkdir(mode=0o700)
        self.state = self.root / 'state' / 'providers.json'
        self.state.parent.mkdir(mode=0o700)
        self.output = self.artifacts / 'review.json'
        self.argv = ['run_review.py', '--codex-only', '--primary', 'claude',
                     '--prompt', str(self.prompt), '--schema', str(gateway.CANONICAL_REVIEW_SCHEMA),
                     '--output', str(self.output), '--error-file', str(self.artifacts / 'stderr'),
                     '--trace-output', str(self.artifacts / 'trace.json'),
                     '--metadata-output', str(self.artifacts / 'metadata.json'),
                     '--provider-state', str(self.state), '--cwd', str(self.repo),
                     '--context-dir', str(self.context), '--gate-id', 'test-01',
                     '--expected-head', self.sha, '--expected-base', self.sha,
                     '--expected-merge-base', self.sha]

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], text=True)

    def review(self, verdict):
        result = gateway.claude_adapter._inconclusive('Evidence absent', self.sha, self.sha, self.sha)
        if verdict == 'APPROVED':
            result.update(verdict='APPROVED', inconclusive_reason=None,
                          summary='Fixture checked', no_explicit_criteria_reason='No behavioral criteria',
                          acceptance_criteria_sources=['requirements.md'],
                          architecture_summary='Not applicable; no plan supplied.',
                          security_summary='Fixture has no executable changes.',
                          security_categories_checked=sorted(gateway.claude_adapter.SECURITY_CATEGORIES))
            for item in result['defect_checklist'].values():
                item.update(checked=True, evidence='Empty fixture diff inspected; no affected paths.')
        return gateway.Attempt('codex', 0, False, b'', b'', json.dumps(result).encode())

    def invoke(self, attempt):
        with patch.object(sys, 'argv', self.argv), \
             patch.object(gateway, '_run_codex', return_value=attempt) as codex, \
             patch.object(gateway, '_run_claude', side_effect=AssertionError('Claude invoked')), \
             patch.object(gateway, '_provider_version', return_value='fixture'), \
             redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            status = gateway.main()
        return status, codex.call_count

    def test_approval_without_claude_and_no_duplicate_gate(self):
        self.assertEqual(self.invoke(self.review('APPROVED')), (0, 1))
        self.assertEqual(json.loads(self.output.read_text())['verdict'], 'APPROVED')
        metadata = json.loads((self.artifacts / 'metadata.json').read_text())
        self.assertTrue(metadata['codex_only'])
        self.assertFalse(metadata['fallback_used'])
        self.assertEqual(self.invoke(self.review('APPROVED')), (2, 0))

    def test_inconclusive_is_preserved_without_claude(self):
        self.assertEqual(self.invoke(self.review('INCONCLUSIVE')), (12, 1))
        self.assertEqual(json.loads(self.output.read_text())['inconclusive_reason'], 'Evidence absent')

    def test_provider_failure_never_invokes_claude_or_approves(self):
        attempt = gateway.Attempt('codex', 1, False, b'', b'quota exhausted')
        self.assertEqual(self.invoke(attempt), (12, 1))
        self.assertEqual(json.loads(self.output.read_text())['verdict'], 'INCONCLUSIVE')

    def test_invalid_result_never_approves(self):
        attempt = gateway.Attempt('codex', 0, False, b'', b'', b'{}')
        self.assertEqual(self.invoke(attempt), (12, 1))
        self.assertEqual(json.loads(self.output.read_text())['verdict'], 'INCONCLUSIVE')

    def test_check_does_not_probe_claude(self):
        help_text = ('--ask-for-approval --sandbox --ephemeral --ignore-user-config '
                     '--ignore-rules --strict-config --output-schema '
                     '--output-last-message --disable')
        response = subprocess.CompletedProcess([], 0, stdout=help_text, stderr='')
        with patch.object(gateway.claude_adapter, '_check_claude', side_effect=AssertionError('Claude probed')), \
             patch.object(gateway.shutil, 'which', return_value='/fixture/codex'), \
             patch.object(gateway.subprocess, 'run', return_value=response) as run, \
             redirect_stdout(io.StringIO()):
            self.assertEqual(gateway._check('missing-claude', 'codex', codex_only=True), 0)
        self.assertEqual([call.args[0] for call in run.call_args_list], [
            ['/fixture/codex', '--version'], ['/fixture/codex', '--help'],
            ['/fixture/codex', 'exec', '--help'],
        ])

    def test_missing_codex_check_fails_without_claude(self):
        with patch.object(gateway.claude_adapter, '_check_claude', side_effect=AssertionError('Claude probed')), \
             patch.object(gateway.shutil, 'which', return_value=None), \
             redirect_stdout(io.StringIO()):
            self.assertEqual(gateway._check('missing-claude', 'missing-codex', codex_only=True), 2)

    def test_timeout_never_falls_back(self):
        attempt = gateway.Attempt('codex', 4, True, b'', b'timeout')
        self.assertEqual(self.invoke(attempt), (12, 1))
        self.assertEqual(json.loads(self.output.read_text())['verdict'], 'INCONCLUSIVE')

    def test_stale_review_sha_never_approves(self):
        attempt = self.review('APPROVED')
        result = json.loads(attempt.result)
        result['reviewed_head_sha'] = 'a' * 40
        attempt.result = json.dumps(result).encode()
        self.assertEqual(self.invoke(attempt), (12, 1))
        self.assertEqual(json.loads(self.output.read_text())['verdict'], 'INCONCLUSIVE')

    def test_reviewer_prompt_states_the_frozen_shas(self):
        """A reviewer must not have to read git refs to learn the SHAs it echoes.

        Codex reading a live base ref drifts when the base branch moves mid-review,
        and the read-only Claude fallback cannot read .git at all; both used to
        invalidate sound verdicts. The frozen prompt must carry the values.
        """
        seen = {}
        approved = self.review('APPROVED')

        def fake_codex(**kwargs):
            seen['prompt'] = Path(kwargs['prompt']).read_text()
            return approved

        with patch.object(sys, 'argv', self.argv), \
             patch.object(gateway, '_run_codex', side_effect=fake_codex), \
             patch.object(gateway, '_run_claude', side_effect=AssertionError('Claude invoked')), \
             patch.object(gateway, '_provider_version', return_value='fixture'), \
             redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(gateway.main(), 0)
        for label in ('reviewed_head_sha', 'reviewed_base_sha', 'reviewed_merge_base_sha'):
            self.assertIn(f'{label}: {self.sha}', seen['prompt'])
        self.assertIn('do not derive them from git refs', seen['prompt'])

    def test_base_branch_moving_after_snapshot_keeps_the_verdict(self):
        """Advancing the base branch after the snapshot must not void the review."""
        approved = self.review('APPROVED')

        def codex_while_base_moves(**kwargs):
            # Another session merges to the base branch: origin/main advances, the
            # reviewed head (and its worktree) does not.
            tree = self.git('rev-parse', 'HEAD^{tree}').strip()
            advanced = subprocess.check_output(
                ['git', '-C', str(self.repo), '-c', 'user.name=Test',
                 '-c', 'user.email=test@example.invalid', 'commit-tree', tree,
                 '-p', self.sha, '-m', 'base advanced mid-review'], text=True).strip()
            self.git('update-ref', 'refs/remotes/origin/main', advanced)
            return approved

        with patch.object(sys, 'argv', self.argv), \
             patch.object(gateway, '_run_codex', side_effect=codex_while_base_moves), \
             patch.object(gateway, '_run_claude', side_effect=AssertionError('Claude invoked')), \
             patch.object(gateway, '_provider_version', return_value='fixture'), \
             redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            status = gateway.main()
        result = json.loads(self.output.read_text())
        self.assertEqual((status, result['verdict']), (0, 'APPROVED'))
        self.assertEqual(result['reviewed_base_sha'], self.sha)

    def test_run_already_routed_to_claude_is_rejected(self):
        state = gateway._new_provider_state()
        state['routing']['codex'] = 'claude'
        state['fallbacks']['codex'] = {
            'trigger': 'CODEX_REVIEW_FAILED', 'quota_classification': None,
            'diagnostic_sha256': 'd' * 64,
        }
        self.state.write_text(json.dumps(state))
        self.assertEqual(self.invoke(self.review('APPROVED')), (2, 0))


if __name__ == '__main__':
    unittest.main()
