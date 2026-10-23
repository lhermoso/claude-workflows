# Technical Debt Triage — usage

Extract the ZIP into a folder named `technical-debt-triage` in your agent's supported skills location, or import it using that host's skill interface. The archive has `SKILL.md` at its root. Do not overwrite an existing installation without reviewing it. This package does not install anything or grant permissions by itself.

In a host with named skill invocation:

> Use $technical-debt-triage on this repository. Focus on API correctness and maintenance bottlenecks. Keep the diagnosis read-only and propose at most five backlog items.

If named invocation is unavailable, ask the agent to read `SKILL.md` and apply it to your target directory. Host-specific installation and invocation vary; this is a Markdown skill, not a standalone executable scanner.

Additional examples:

> Triage `services/billing` using at most 20 files and six candidate causes. Explain confirmed problems separately from investigation leads. Do not execute code.

> Review these source excerpts using the skill. Git and shell are unavailable. Explain what cannot be established from the supplied material.

> Draft issues for confirmed groups D1 and D2 here in the conversation, with acceptance criteria. Do not create them on GitHub.

Expected output: coverage ledger, prioritized confirmed groups, separate investigation leads, dismissed false positives and specific test/acceptance proposals. No findings is a legitimate outcome. The default budget is 40 inspected files, 12 candidate causes, five confirmed groups and three leads, not an exhaustive audit.

Requirements: a capable coding agent with file-reading tools, or supplied source excerpts. Git and search tools are optional. No Python runtime, account connection, second model or package installation is required by the skill. Any model/host charges are separate.

Tests, remote audits, file writes, issue creation and fixes require opt-in scope and the host's normal permissions. Read-only is an instruction to the agent, not an OS sandbox; host controls determine actual enforcement. The package does not guarantee discovery of every defect, security coverage or a particular model's behavior.

Source: https://github.com/lhermoso/claude-workflows (original author's adaptation of `scan-debt.md`). MIT license included. Development fixtures and evaluation records are maintained separately from the runtime package; they are not needed to use this skill.
