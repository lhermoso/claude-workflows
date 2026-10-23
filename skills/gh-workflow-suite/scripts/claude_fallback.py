"""Launch the implementer once, using Grok only when Claude cannot start.

A child exit code (including 126/127), timeout, quota error, or invalid output
cannot prove that the child did not already edit files or run external commands.
Only executable lookup / exec errors are safe reasons to switch providers.
"""
from __future__ import annotations

import errno
import json
from pathlib import Path
import shutil
import subprocess


SAFE_LAUNCH_ERRORS = {errno.ENOENT, errno.EACCES, errno.ENOEXEC}
GROK_FLAGS = {
    "--tools", "--allow", "--permission-mode", "--json-schema",
    "--output-format", "--no-subagents", "--disable-web-search", "--add-dir",
}


def _grok_command(binary_name, prompt, schema, tools, context_dirs, max_budget_usd):
    binary = shutil.which(binary_name)
    if binary is None:
        raise FileNotFoundError(f"Claude unavailable; {binary_name} not found on PATH")
    if max_budget_usd is not None:
        raise OSError("Claude unavailable; Grok has no verified --max-budget-usd equivalent")
    # Help is local and free. Do not probe availability by submitting a prompt.
    try:
        help_result = subprocess.run(
            [binary, "--help"], capture_output=True, timeout=15, check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise OSError("Grok capability check timed out") from exc
    help_text = (help_result.stdout + help_result.stderr).decode("utf-8", errors="replace")
    missing = sorted(flag for flag in GROK_FLAGS if flag not in help_text)
    if help_result.returncode or missing:
        raise OSError(f"Grok capability check failed; missing flags: {missing}")
    # -p takes one literal argument, not Claude's stdin form. Never use a shell
    # or pass Claude model names, effort, safe-mode, or session flags to Grok.
    try:
        prompt_text = prompt.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise OSError("Grok prompt must be valid UTF-8") from exc
    if "\0" in prompt_text:
        raise OSError("Grok prompt cannot contain NUL bytes")
    command = [
        binary, "-p", prompt_text,
        "--permission-mode", "dontAsk", "--tools", tools,
        "--output-format", "plain", "--json-schema", json.dumps(schema),
        "--no-subagents", "--disable-web-search",
    ]
    for tool in tools.split(","):
        if tool.strip():
            command.extend(("--allow", tool.strip()))
    for directory in context_dirs:
        command.extend(("--add-dir", str(directory)))
    return command


def start_implementer(command, *, prompt: bytes, cwd: Path, grok_bin: str,
                      schema: dict, tools: str, context_dirs: list[Path],
                      max_budget_usd: float | None):
    """Return (process, provider, diagnostic); never retry a started child."""
    options = dict(cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                   stderr=subprocess.PIPE, start_new_session=True)
    try:
        return subprocess.Popen(command, **options), "Claude", b""
    except OSError as exc:
        if exc.errno not in SAFE_LAUNCH_ERRORS:
            raise
        reason = f"Claude could not start ({errno.errorcode[exc.errno]}); using Grok.\n"
    grok_command = _grok_command(
        grok_bin, prompt, schema, tools, context_dirs, max_budget_usd,
    )
    # communicate(input=...) remains harmless: Grok receives the actual prompt
    # via -p, while both streams are drained using the same timeout machinery.
    return subprocess.Popen(grok_command, **options), "Grok", reason.encode()
