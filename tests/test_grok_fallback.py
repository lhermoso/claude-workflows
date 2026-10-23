"""Offline process-level tests: fake CLIs never contact model providers."""
import errno
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'skills/gh-workflow-suite/scripts'
sys.path.insert(0, str(SCRIPTS))
import claude_fallback as fallback

RESULT = dict(schema_version=1, status='success', summary='No changes needed',
              changed_files=[], tests_written=[], commands_run=[],
              plan_deviations=[], brief_gaps=[], rejection_reason=None,
              rejection_evidence=None)


class FallbackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / 'repo'
        self.repo.mkdir()
        self.run_git('init', '-q')
        self.run_git('-c', 'user.name=test', '-c', 'user.email=test@example.com',
                     'commit', '--allow-empty', '-qm', 'initial')
        self.head = self.run_git('rev-parse', 'HEAD').stdout.strip()
        self.prompt = self.root / 'prompt'
        self.prompt.write_text('Quotes "\'` $(touch NEVER)\\\nUnicode: ação 🦊\n--flag\n')
        self.calls = self.root / 'calls.jsonl'
        self.claude = self.root / 'claude'
        self.grok = self.root / 'grok'
        self.make_cli(self.claude, 'claude')
        self.make_cli(self.grok, 'grok')

    def run_git(self, *args):
        return subprocess.run(['git', '-C', str(self.repo), *args],
                              capture_output=True, text=True, check=True)

    def make_cli(self, path, provider):
        path.write_text(f'''#!{sys.executable}
import json, os, sys, time
from pathlib import Path
if '--help' in sys.argv:
    print({" ".join(sorted(fallback.GROK_FLAGS))!r})
    sys.exit(0)
stdin = sys.stdin.read()
with open({str(self.calls)!r}, 'a') as f:
    f.write(json.dumps(dict(provider={provider!r}, args=sys.argv[1:], stdin=stdin)) + '\\n')
mode = os.environ.get({provider.upper() + '_MODE'!r}, 'ok')
if mode == 'timeout':
    time.sleep(30)
if mode in ('fail', 'quota', '127'):
    Path('effect.txt').write_text('already executed')
    print('usage_cap_reached' if mode == 'quota' else 'task failed', file=sys.stderr)
    sys.exit(127 if mode == '127' else 17)
if mode == 'invalid':
    print('invalid output'); sys.exit(0)
result = {RESULT!r}
if mode == 'phantom':
    result['changed_files'] = ['never-written.txt']
if mode == 'staged':
    import subprocess
    Path('staged.txt').write_text('bad')
    subprocess.run(['git', 'add', 'staged.txt'], check=True)
if {provider!r} == 'claude':
    result = dict(type='result', is_error=False, subtype='success', structured_output=result)
print(json.dumps(result))
''')
        path.chmod(0o755)

    def invoke(self, *, claude=None, grok=None, env=None, extra=()):
        # Normal fake processes need startup headroom on a busy developer Mac.
        # Only explicit timeout scenarios use a short deadline.
        timeout = '3' if 'timeout' in (env or {}).values() else '10'
        result = subprocess.run([
            sys.executable, str(SCRIPTS / 'run_claude_implement.py'),
            '--prompt', str(self.prompt), '--output', str(self.root / 'result.json'),
            '--error-file', str(self.root / 'error.log'), '--raw-output', str(self.root / 'raw'),
            '--cwd', str(self.repo), '--expected-head', self.head, '--timeout', timeout,
            '--claude-bin', str(claude or self.claude), '--grok-bin', str(grok or self.grok),
            *extra,
        ], capture_output=True, text=True, env={**os.environ, **(env or {})})
        self.assertEqual(result.stderr, '')
        return result.returncode

    def records(self):
        return [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []

    def test_claude_preserves_flags_and_stdin(self):
        self.assertEqual(self.invoke(), 0)
        call, = self.records()
        self.assertEqual(call['provider'], 'claude')
        self.assertIn('--safe-mode', call['args'])
        self.assertIn('fable', call['args'])
        self.assertIn(self.prompt.read_text(), call['stdin'])

    def test_missing_claude_uses_grok_literal_prompt_and_own_flags(self):
        self.assertEqual(self.invoke(claude=self.root / 'missing'), 0)
        call, = self.records()
        self.assertEqual(call['provider'], 'grok')
        self.assertEqual(call['stdin'], '')
        self.assertEqual(call['args'][0], '-p')
        self.assertIn(self.prompt.read_text(), call['args'][1])
        self.assertIn('--json-schema', call['args'])
        self.assertNotIn('--safe-mode', call['args'])
        self.assertNotIn('--model', call['args'])
        self.assertNotIn('--effort', call['args'])
        self.assertFalse((self.repo / 'NEVER').exists())
        self.assertIn('using Grok', (self.root / 'error.log').read_text())

    def test_unexecutable_claude(self):
        self.claude.chmod(0o644)
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.records()[0]['provider'], 'grok')

    def test_missing_interpreter(self):
        self.claude.write_text('#!/missing/interpreter\n')
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.records()[0]['provider'], 'grok')

    def test_grok_does_not_bypass_result_or_index_validation(self):
        for mode in ('phantom', 'staged'):
            with self.subTest(mode=mode):
                self.calls.unlink(missing_ok=True)
                self.assertEqual(self.invoke(claude=self.root / 'missing', env={'GROK_MODE': mode}), 5)
                self.assertEqual(len(self.records()), 1)
                self.assertIn('using Grok', (self.root / 'error.log').read_text())

    def test_missing_grok_is_setup_failure(self):
        self.assertEqual(self.invoke(claude=self.root / 'missing', grok=self.root / 'also-missing'), 2)
        self.assertEqual(self.records(), [])

    def test_grok_failures_and_timeouts_do_not_retry(self):
        for mode, code in [('fail', 3), ('invalid', 5), ('timeout', 4)]:
            with self.subTest(mode=mode):
                self.calls.unlink(missing_ok=True)
                self.assertEqual(self.invoke(claude=self.root / 'missing', env={'GROK_MODE': mode}), code)
                self.assertEqual(len(self.records()), 1)

    def test_started_claude_never_falls_back(self):
        for mode, code in [('fail', 3), ('quota', 3), ('127', 3), ('invalid', 5), ('timeout', 4)]:
            with self.subTest(mode=mode):
                self.calls.unlink(missing_ok=True)
                self.assertEqual(self.invoke(env={'CLAUDE_MODE': mode}), code)
                self.assertEqual([r['provider'] for r in self.records()], ['claude'])
                if mode in ('fail', 'quota', '127'):
                    self.assertTrue((self.repo / 'effect.txt').exists())
                    self.assertIn('exited with status', (self.root / 'error.log').read_text())

    def test_budget_constraint_is_not_dropped(self):
        self.assertEqual(self.invoke(claude=self.root / 'missing', extra=('--max-budget-usd', '1')), 2)
        self.assertEqual(self.records(), [])

    def test_unsupported_grok_is_not_launched(self):
        self.grok.write_text(f'#!{sys.executable}\nprint("old CLI")\n')
        self.assertEqual(self.invoke(claude=self.root / 'missing'), 2)
        self.assertEqual(self.records(), [])

    def test_bad_prompt_fails_without_starting_grok(self):
        for data in (b'bad\xff', b'null\0byte'):
            with self.subTest(data=data):
                self.prompt.write_bytes(data)
                self.assertEqual(self.invoke(claude=self.root / 'missing'), 2)
                self.assertEqual(self.records(), [])

    def test_check_missing_claude_is_local_only(self):
        result = subprocess.run([
            sys.executable, str(SCRIPTS / 'run_claude_implement.py'), '--check',
            '--claude-bin', str(self.root / 'missing'), '--grok-bin', str(self.grok),
        ], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['provider'], 'grok')
        self.assertEqual(self.records(), [])

    def test_exec_format_error_falls_back(self):
        self.claude.write_text('not executable code\n')
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.records()[0]['provider'], 'grok')

    def test_unknown_launch_error_is_not_retried(self):
        with patch.object(fallback.subprocess, 'Popen', side_effect=OSError(errno.ENOMEM, 'memory')) as popen:
            with self.assertRaises(OSError):
                fallback.start_implementer(['claude'], prompt=b'test', cwd=self.repo,
                    grok_bin=str(self.grok), schema={}, tools='Read', context_dirs=[], max_budget_usd=None)
            self.assertEqual(popen.call_count, 1)


if __name__ == '__main__':
    unittest.main()
