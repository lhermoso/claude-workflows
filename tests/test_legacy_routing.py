"""Offline executable routing and legacy entrypoint wiring checks."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'skills/gh-workflow-suite/scripts'
sys.path.insert(0, str(SCRIPTS))
from claude_fallback import GROK_FLAGS


class LegacyRoutingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cwd = self.root / 'work tree'; self.cwd.mkdir()
        self.prompt = self.root / 'prompt'
        self.prompt.write_text('Private task "quotes" \'single\' `cmd` $(touch NEVER)\\\nUnicode ação 🦊\n')
        self.output = self.root / 'result.json'
        self.calls = self.root / 'calls.jsonl'
        self.claude = self.root / 'claude'; self.grok = self.root / 'grok'
        for provider, binary in [('Claude', self.claude), ('Grok', self.grok)]:
            binary.write_text(f'''#!{sys.executable}
import sys, json, os, time
from pathlib import Path
args = sys.argv[1:]
if '--help' in args:
    print({" ".join(GROK_FLAGS)!r}); sys.exit(0)
stdin = sys.stdin.read()
probe = '--tools' in args and args[args.index('--tools')+1] == ''
phase = 'probe' if probe else 'task'
with open({str(self.calls)!r}, 'a') as f:
    f.write(json.dumps(dict(provider={provider!r}, phase=phase, args=args, stdin=stdin))+'\\n')
mode = os.environ.get(({provider!r} + '_' + phase).upper(), 'ok')
if mode == 'timeout': time.sleep(30)
if mode == 'partial':
    Path('effect').write_text('external action already requested')
    print('quota exhausted', file=sys.stderr); sys.exit(17)
if mode in ('401', '403', '429', '500', '503', '529'):
    print(json.dumps(dict(type='result', subtype=os.environ.get('ERROR_SUBTYPE','error_during_execution'), is_error=True, api_error_status=int(mode), num_turns=0, total_cost_usd=0))); sys.exit(1)
if mode == 'generic': print('quota exceeded', file=sys.stderr); sys.exit(1)
if mode == 'invalid': print('bad json'); sys.exit(0)
value = dict(status='success', phase=phase)
if mode == 'bad_status': value['status'] = []
if {provider!r} == 'Claude':
    text = json.dumps(value)
    if mode == 'fenced': text = 'Plan written. {{"note": "not the answer"}}' + chr(10) + chr(96)*3 + 'json' + chr(10) + json.dumps(dict(value, nested=dict(status='failed')), indent=2) + chr(10) + chr(96)*3 + chr(10) + 'Done.'
    if mode == 'prose': text = 'All done, no JSON here.'
    value = dict(type='result', subtype='success', is_error=False, result=None if mode=='null' else text)
print(json.dumps(value))
''')
            binary.chmod(0o755)

    def invoke(self, env=None, role='coder', claude=None, grok=None, extra=()):
        env = env or {}
        result = subprocess.run([
            sys.executable, '-B', str(SCRIPTS / 'run_legacy_agent.py'),
            '--role', role, '--prompt', str(self.prompt), '--cwd', str(self.cwd),
            '--output', str(self.output), '--model', 'opus',
            '--claude-bin', str(claude or self.claude), '--grok-bin', str(grok or self.grok),
            '--timeout', '2' if 'timeout' in env.values() else '15', *extra,
        ], capture_output=True, text=True, env={**os.environ, **env})
        self.assertNotIn('Traceback', result.stderr)
        return result.returncode

    def records(self):
        return [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []

    def reset_artifacts(self):
        self.output.unlink(missing_ok=True)
        self.output.with_suffix('.json.meta.json').unlink(missing_ok=True)
        self.calls.unlink(missing_ok=True)

    def test_claude_primary_for_all_writer_roles(self):
        for role in ('planner', 'coder', 'fixer'):
            with self.subTest(role=role):
                self.reset_artifacts(); self.assertEqual(self.invoke(role=role), 0)
                probe, task = self.records()
                self.assertEqual(probe['provider'], 'Claude')
                self.assertNotIn('Private task', probe['stdin'])
                self.assertIn('--safe-mode', probe['args'])
                self.assertEqual(probe['args'][probe['args'].index('--tools')+1], '')
                self.assertEqual(task['stdin'], self.prompt.read_text())
                self.assertIn('opus', task['args'])

    @staticmethod
    def flag(call, name):
        return call['args'][call['args'].index(name)+1]

    def test_task_loads_project_configuration_and_states_effort(self):
        for role, effort in (('planner', 'high'), ('coder', 'medium'), ('fixer', 'medium')):
            with self.subTest(role=role):
                self.reset_artifacts(); self.assertEqual(self.invoke(role=role), 0)
                probe, task = self.records()
                self.assertNotIn('--safe-mode', task['args'])
                self.assertIn('--strict-mcp-config', task['args'])
                self.assertEqual(self.flag(task, '--effort'), effort)
                self.assertEqual(self.flag(probe, '--effort'), 'low')
                metadata = json.loads(self.output.with_suffix('.json.meta.json').read_text())
                self.assertEqual((metadata['effort'], metadata['isolated']), (effort, False))

    def test_effort_override_and_isolated_mode(self):
        self.assertEqual(self.invoke(extra=('--effort', 'xhigh', '--isolated')), 0)
        task = self.records()[1]
        self.assertEqual(self.flag(task, '--effort'), 'xhigh')
        self.assertIn('--safe-mode', task['args'])
        self.reset_artifacts()
        self.assertEqual(self.invoke(extra=('--effort', 'extreme')), 2)
        self.assertEqual(self.records(), [])

    def test_probe_rejection_uses_grok_without_submitting_task_to_claude(self):
        for status in ('401','403','429','500','503','529'):
            with self.subTest(status=status):
                self.reset_artifacts(); self.assertEqual(self.invoke({'CLAUDE_PROBE':status}), 0)
                probe, task = self.records()
                self.assertEqual((probe['phase'],task['provider']), ('probe','Grok'))
                self.assertEqual(task['args'][task['args'].index('-p')+1], self.prompt.read_text())
                self.assertEqual(task['stdin'], '')
                self.assertNotIn('--model', task['args'])
                self.assertNotIn('--effort', task['args'])
                self.assertFalse((self.cwd/'NEVER').exists())

    def test_installed_claude_api_error_success_variant(self):
        self.assertEqual(self.invoke({'CLAUDE_PROBE':'429', 'ERROR_SUBTYPE':'success'}), 0)
        self.assertEqual([c['provider'] for c in self.records()], ['Claude','Grok'])

    def test_output_symlink_is_rejected_before_launch(self):
        target = self.root / 'not-created'
        self.output.symlink_to(target)
        self.assertEqual(self.invoke(), 2)
        self.assertFalse(target.exists())
        self.assertEqual(self.records(), [])

    def test_missing_claude_uses_grok(self):
        self.assertEqual(self.invoke(claude=self.root/'missing'),0)
        self.assertEqual([c['provider'] for c in self.records()], ['Grok'])

    def test_task_errors_never_replay_even_zero_turn_envelope(self):
        for mode, code in [('429',3),('partial',3),('timeout',4),('invalid',5)]:
            with self.subTest(mode=mode):
                self.reset_artifacts(); self.assertEqual(self.invoke({'CLAUDE_TASK':mode}),code)
                self.assertEqual([c['provider'] for c in self.records()], ['Claude','Claude'])
        self.assertTrue((self.cwd/'effect').exists())

    def test_probe_unknown_failure_and_timeout_fail_closed(self):
        for mode, code in [('generic',3),('timeout',4),('invalid',5)]:
            with self.subTest(mode=mode):
                self.reset_artifacts(); self.assertEqual(self.invoke({'CLAUDE_PROBE':mode}),code)
                self.assertEqual(len(self.records()),1)

    def test_grok_missing_failure_timeout_invalid(self):
        self.assertNotEqual(self.invoke(claude=self.root/'missing',grok=self.root/'missing2'),0)
        for mode, code in [('generic',3),('timeout',4),('invalid',5)]:
            with self.subTest(mode=mode):
                self.reset_artifacts(); self.assertEqual(self.invoke({'GROK_TASK':mode},claude=self.root/'missing'),code)
                self.assertEqual(len(self.records()),1)

    def test_semantically_invalid_json_fails_with_metadata(self):
        for mode in ('bad_status','null'):
            with self.subTest(mode=mode):
                self.reset_artifacts();self.assertEqual(self.invoke({'CLAUDE_TASK':mode}),5)
                metadata=json.loads(self.output.with_suffix('.json.meta.json').read_text())
                self.assertEqual(metadata['provider'],'Claude')
                self.assertEqual(len(metadata['attempts']),2)

    def test_role_json_wrapped_in_fence_and_prose_is_accepted(self):
        self.assertEqual(self.invoke({'CLAUDE_TASK': 'fenced'}, role='planner'), 0)
        result = json.loads(self.output.read_text())
        self.assertEqual((result['status'], result['phase']), ('success', 'task'))
        self.assertEqual(result['nested'], {'status': 'failed'})

    def test_reply_without_role_json_still_fails(self):
        self.assertEqual(self.invoke({'CLAUDE_TASK': 'prose'}), 5)
        self.assertEqual(json.loads(self.output.read_text()), {'status': 'failed'})

    def test_existing_output_blocks_repeat(self):
        self.assertEqual(self.invoke(),0)
        self.assertEqual(self.invoke(),2)
        self.assertEqual(len(self.records()),2)

    def test_existing_sidecar_symlink_not_followed(self):
        target=self.root/'important';target.write_text('keep')
        self.output.with_suffix('.json.meta.json').symlink_to(target)
        self.assertEqual(self.invoke(),2)
        self.assertEqual(target.read_text(),'keep')
        self.assertEqual(self.records(),[])

    def test_artifacts_are_private(self):
        self.assertEqual(self.invoke(),0)
        self.assertEqual(self.output.stat().st_mode & 0o777,0o600)
        self.assertEqual(self.output.with_suffix('.json.meta.json').stat().st_mode & 0o777,0o600)

    def test_reviewer_cannot_use_writer_runner(self):
        self.assertEqual(self.invoke(role='reviewer'),2)
        self.assertEqual(self.records(),[])

    def test_all_legacy_entrypoints_have_explicit_dispatch(self):
        for name in ('full-review.md','issue-pipeline.md','drain-issues-legacy.md'):
            text=(ROOT/name).read_text()
            self.assertIn('## Mandatory provider dispatch',text)
            self.assertIn('references/legacy-provider-routing.md',text)
            self.assertIn('run_legacy_agent.py',text)
            self.assertNotIn('retry the identical launch once',text)
            self.assertNotIn('retry the *identical* launch once',text)
        self.assertIn('--role fixer',(ROOT/'full-review.md').read_text())
        self.assertIn('--role planner',(ROOT/'issue-pipeline.md').read_text())
        self.assertIn('--role coder',(ROOT/'drain-issues-legacy.md').read_text())
        # The workflow drain starts native subagents: it must not claim the writer runner.
        self.assertNotIn('--role coder',(ROOT/'drain-issues.md').read_text())

if __name__ == '__main__':
    unittest.main()
