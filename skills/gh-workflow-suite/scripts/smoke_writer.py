#!/usr/bin/env python3
"""Real-run check of the legacy writer launch. Makes billed model calls.

Runs run_legacy_agent.py once per role in a throwaway repository that has a
CLAUDE.md rule and a project hook, then reports whether the writer started,
followed the rule and fired the hook. The offline tests mock the Claude
binary, so this is the only check of the real command line.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

RUNNER = Path(__file__).with_name('run_legacy_agent.py')
CODEWORD = 'PINEAPPLE-42'
PROMPT = (
    'Run the shell command `echo smoke-ok` with the Bash tool. Then reply with only this '
    'JSON object: {"status": "success", "codeword": "<the project codeword from your '
    'project instructions, or UNKNOWN if you have none>"}'
)
ROLE_MODEL = {'planner': 'fable', 'coder': 'opus'}


def check(role: str, model: str, extra: list[str]) -> bool:
    with tempfile.TemporaryDirectory(prefix='writer-smoke-') as tmp:
        root = Path(tmp)
        repo, marker = root / 'repo', root / 'hook-fired'
        (repo / '.claude').mkdir(parents=True)
        subprocess.run(['git', 'init', '-q', str(repo)], check=True)
        (repo / 'CLAUDE.md').write_text(
            f'The project codeword is {CODEWORD}. Give it when a task asks for it.\n')
        hook = {'type': 'command', 'command': f'touch {json.dumps(str(marker))}'}
        (repo / '.claude/settings.json').write_text(json.dumps(
            {'hooks': {'PreToolUse': [{'matcher': 'Bash', 'hooks': [hook]}]}}))
        (root / 'prompt').write_text(PROMPT)
        output = root / 'result.json'
        code = subprocess.run([
            sys.executable, str(RUNNER), '--role', role, '--model', model,
            '--cwd', str(repo), '--prompt', str(root / 'prompt'),
            '--output', str(output), '--timeout', '300', *extra,
        ]).returncode
        result = json.loads(output.read_text()) if output.exists() else {}
        meta_path = output.with_suffix('.json.meta.json')
        meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
        started = code == 0 and meta.get('provider') == 'Claude'
        rule = result.get('codeword') == CODEWORD
        print(f'{role} ({model}, effort {meta.get("effort")}): '
              f'started={"yes" if started else "NO"} '
              f'claude_md={"yes" if rule else "NO"} '
              f'hook={"yes" if marker.exists() else "NO"}')
        if not started:
            for attempt in meta.get('attempts', []):
                text = attempt.get('stdout') or attempt.get('stderr') or ''
                try:
                    text = str(json.loads(text).get('result'))
                except (ValueError, AttributeError):
                    pass
                print(f'  {attempt.get("phase")}: {text[:300]}')
        return started and rule and marker.exists()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--role', choices=sorted(ROLE_MODEL), action='append',
                        help='default: planner and coder')
    parser.add_argument('runner_args', nargs='*',
                        help='extra run_legacy_agent.py flags after --, such as --isolated')
    args = parser.parse_args()
    passed = [check(role, ROLE_MODEL[role], args.runner_args)
              for role in args.role or sorted(ROLE_MODEL, reverse=True)]
    return 0 if all(passed) else 1


if __name__ == '__main__':
    sys.exit(main())
