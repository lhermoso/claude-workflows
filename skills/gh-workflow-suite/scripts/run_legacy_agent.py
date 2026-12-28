#!/usr/bin/env python3
"""Claude-primary writer runner for the three legacy slash commands.

Reviewers use Codex's existing review path, not this writer-capable process.
Each output path is consumed before launch; uncertain attempts are never replayed.

Writers run with the target repository's own configuration loaded (CLAUDE.md,
hooks, settings), because those carry the project's mandatory gates. Pass
--isolated to launch with --safe-mode instead, for a repository whose
configuration is not trusted. Every launch states its effort level, so the
session default of the resolved model never decides it silently.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from claude_fallback import SAFE_LAUNCH_ERRORS, _grok_command, start_implementer
from run_claude_review import _terminate_process_group

TOOLS = "Read,Grep,Glob,Edit,Write,MultiEdit,NotebookEdit,Bash"
SCHEMA = {"type": "object"}
EFFORT_LEVELS = ('low', 'medium', 'high', 'xhigh', 'max')
# Planning decides the whole change, so it gets the higher level. Coder and
# fixer work from a finished plan or fix list inside a fixed time budget.
ROLE_EFFORT = {'planner': 'high', 'coder': 'medium', 'fixer': 'medium'}
UNAVAILABLE_STATUSES = {401, 403, 429, 500, 502, 503, 529}
ROLE_STATUSES = ('success', 'failed', 'plan_rejected')


PROBE_PROMPT = b"Reply READY. This is an availability probe with no tools and no task input."


def probe_rejection(raw: bytes, exit_code: int) -> bool:
    """Classify only the tool-free probe, never a task's output.

Non-execution evidence is the call boundary: the task has not been submitted.
Prose, stderr, task error envelopes and turn/cost counters are not proof.
"""
    if exit_code <= 0:
        return False
    try:
        result = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return False
    return (
        isinstance(result, dict)
        and result.get("type") == "result"
        and result.get("subtype") in ("success", "error_during_execution")
        and result.get("is_error") is True
        and type(result.get("api_error_status")) is int
        and result["api_error_status"] in UNAVAILABLE_STATUSES
    )


def role_json(text: str) -> dict:
    """Return the role's JSON object from a model reply.

    Models often wrap the object in a code fence or add a sentence around it.
    The last object in the reply that carries a valid `status` is the answer;
    a reply with none is still an error.
    """
    decoder = json.JSONDecoder()
    found = None
    start = text.find('{')
    while start != -1:
        try:
            value, end = decoder.raw_decode(text, start)
        except ValueError:
            end = start + 1
        else:
            # Only top-level objects count: resuming after `end` skips nested ones.
            if isinstance(value, dict) and value.get('status') in ROLE_STATUSES:
                found = value
        start = text.find('{', end)
    if found is None:
        raise ValueError('Reply contains no JSON object with status success, failed, or plan_rejected')
    return found


def collect(process, prompt, timeout):
    try:
        stdout, stderr = process.communicate(input=prompt, timeout=timeout)
        return stdout, stderr, process.returncode, False
    except subprocess.TimeoutExpired:
        stdout, stderr = _terminate_process_group(process)
        return stdout, stderr, process.returncode, True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--role', choices=('planner', 'coder', 'fixer'), required=True)
    parser.add_argument('--prompt', type=Path, required=True)
    parser.add_argument('--cwd', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--model', default='opus')
    parser.add_argument('--effort', choices=EFFORT_LEVELS,
                        help='default: high for planner, medium for coder and fixer')
    parser.add_argument('--isolated', action='store_true',
                        help='launch the task with --safe-mode: no CLAUDE.md, hooks, skills or MCP')
    parser.add_argument('--timeout', type=int, default=1800)
    parser.add_argument('--claude-bin', default=os.environ.get('CLAUDE_BIN', 'claude'))
    parser.add_argument('--grok-bin', default=os.environ.get('GROK_BIN', 'grok'))
    args = parser.parse_args()
    try:
        if args.timeout < 1:
            raise ValueError('timeout must be positive')
        cwd = args.cwd.resolve(strict=True)
        if not cwd.is_dir():
            raise ValueError('cwd must be a directory')
        prompt = args.prompt.read_bytes()
        if not prompt.strip():
            raise ValueError('prompt must not be empty')
        # Evidence and output belong outside the worktree; no source-file overwrite.
        if args.output.is_symlink():
            raise ValueError('output must not be a symlink')
        output = args.output.resolve()
        if output.is_relative_to(cwd):
            raise ValueError('output must be outside the worktree')
        output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Exclusive creation is also the retry guard. A failed or interrupted
        # attempt leaves its marker and diagnostics for inspection.
        result_stream = os.fdopen(os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w')
        json.dump({'status': 'pending', 'role': args.role}, result_stream)
        result_stream.flush()
        try:
            metadata_stream = os.fdopen(os.open(
                output.with_suffix(output.suffix + '.meta.json'),
                os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600,
            ), 'w')
        except OSError:
            result_stream.close()
            raise
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2

    effort = args.effort or ROLE_EFFORT[args.role]
    attempts = []

    def finish(code, value, reason=None):
        result_stream.seek(0)
        result_stream.truncate()
        result_stream.write(json.dumps(value, ensure_ascii=False) + '\n')
        result_stream.close()
        metadata = {'role': args.role, 'effort': effort, 'isolated': args.isolated,
                    'attempts': attempts, 'exit_code': code,
                    'reason': reason, 'provider': attempts[-1]['provider'] if attempts else None}
        # Model output never supplies provider provenance.
        metadata_stream.write(json.dumps(metadata, indent=2) + '\n')
        metadata_stream.close()
        if reason:
            print(reason, file=sys.stderr)
        return code

    # --strict-mcp-config keeps MCP servers out of both modes: the tool list
    # above cannot call them, so starting them would only add latency.
    command = [args.claude_bin, '-p', *(['--safe-mode'] if args.isolated else []),
               '--strict-mcp-config', '--permission-mode', 'dontAsk',
               '--tools', TOOLS, '--allowedTools', TOOLS, '--no-session-persistence',
               '--input-format', 'text', '--output-format', 'json',
               '--model', args.model, '--effort', effort]
    try:
        # This constant, tool-free request precedes the real task. Thus even a
        # completed API rejection cannot have executed the role's instructions.
        probe_command = [args.claude_bin, '-p', '--safe-mode', '--permission-mode',
                         'dontAsk', '--tools', '', '--no-session-persistence',
                         '--input-format', 'text', '--output-format', 'json',
                         '--model', args.model, '--effort', 'low']
        fallback_trigger = None
        try:
            with tempfile.TemporaryDirectory(prefix='claude-availability-') as probe_cwd:
                probe = subprocess.Popen(probe_command, cwd=probe_cwd, stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                         start_new_session=True)
                probe_result = collect(probe, PROBE_PROMPT, min(args.timeout, 60))
        except OSError as exc:
            if exc.errno not in SAFE_LAUNCH_ERRORS:
                raise
            fallback_trigger = 'CLAUDE_LAUNCH_UNAVAILABLE'
            attempts.append({'provider': 'Claude', 'phase': 'probe', 'error': str(exc)})
        else:
            raw, error, status, timed_out = probe_result
            attempts.append({'provider': 'Claude', 'phase': 'probe', 'status': status,
                             'timed_out': timed_out, 'stdout': raw.decode('utf-8', errors='replace'),
                             'stderr': error.decode('utf-8', errors='replace')})
            if timed_out:
                return finish(4, {'status': 'failed'}, 'Availability probe timed out; task not submitted')
            if probe_rejection(raw, status):
                fallback_trigger = 'CLAUDE_PROBE_UNAVAILABLE'
            elif status != 0:
                return finish(3, {'status': 'failed'}, 'Availability probe failed without a recognized rejection; task not submitted')
            else:
                envelope = json.loads(raw)
                if (not isinstance(envelope, dict) or envelope.get('type') != 'result'
                        or envelope.get('subtype') != 'success' or envelope.get('is_error') is not False):
                    raise ValueError('Invalid availability probe result; task not submitted')
        if fallback_trigger:
            grok = _grok_command(args.grok_bin, prompt, SCHEMA, TOOLS, [], None)
            process = subprocess.Popen(grok, cwd=cwd, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                       start_new_session=True)
            provider, diagnostic = 'Grok', b''
        else:
            process, provider, diagnostic = start_implementer(
                command, prompt=prompt, cwd=cwd, grok_bin=args.grok_bin,
                schema=SCHEMA, tools=TOOLS, context_dirs=[], max_budget_usd=None,
            )
        stdout, stderr, status, timed_out = collect(
            process, prompt if provider == 'Claude' else None, args.timeout,
        )
        attempts.append({'provider': provider, 'phase': 'task', 'status': status,
                         'timed_out': timed_out, 'trigger': fallback_trigger,
                         'stdout': stdout.decode('utf-8', errors='replace'),
                         'stderr': (diagnostic + stderr).decode('utf-8', errors='replace')})
        if timed_out:
            return finish(4, {'status': 'failed'}, 'Timed out; effects uncertain; inspect before any further work')
        if status != 0:
            return finish(3, {'status': 'failed'}, f'{provider} exited {status}; no automatic replay')
        value = json.loads(stdout)
        if provider == 'Claude':
            if not isinstance(value, dict) or value.get('type') != 'result' or value.get('subtype') != 'success' or value.get('is_error') is not False:
                raise ValueError('Claude did not return a successful result envelope')
            structured = value.get('structured_output')
            if isinstance(structured, dict):
                value = structured
            else:
                text = value.get('result')
                if not isinstance(text, str):
                    raise ValueError('Claude result must contain JSON text')
                value = role_json(text)
        if not isinstance(value, dict) or value.get('status') not in ROLE_STATUSES:
            raise ValueError('Expected role JSON with status success, failed, or plan_rejected')
        return finish({'success': 0, 'failed': 11, 'plan_rejected': 10}[value['status']], value)
    except (OSError, ValueError) as exc:
        return finish(2 if not attempts else 5, {'status': 'failed'}, str(exc))


if __name__ == '__main__':
    sys.exit(main())
