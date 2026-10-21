# Worked examples (fictional)

## Confirmed, static, deduplicated

Contract: the public `serve(query, rows)` handler must return at most 100 rows and reject a limit outside 1–100. Both `/export` and `/preview` call shared `parse_limit`, which converts the supplied string to an integer but does not check its range. `serve` slices using that integer. There is no upstream validator in the inspected caller.

For 101 rows and `limit=101`, the inspected code returns 101; with `limit=-1`, Python slicing returns all but the last row. This directly contradicts the documented bound. Report **one cause: missing range validation in the shared parser**, citing both callers and the parser, not separate findings for each number and route.

- Status: confirmed, static reasoning; no execution claimed.
- Impact: Medium for a bounded export contract violation in this fixture; deployment load is unknown. Do not claim an outage or exfiltration.
- Confidence: High for the contract violation, not for production frequency.
- Effort: S, roughly half a day to one day assuming no incompatible external callers or rollout migration; verify those before committing to the estimate.
- Remedy: validate 1–100 at the shared boundary and use the documented error response; do not redesign export storage.
- Acceptance: both routes reject 0, negative values and 101; limits 1 and 100 succeed; nonnumeric input retains the specified error behavior.
- Proposed checks: exercise both handlers with at least 101 rows and the boundary inputs. These are proposals, not a test run.

## Plausible but unconfirmed

An in-memory cache has no visible eviction, but the inspected excerpts omit key creation and process lifetime. It might receive a fixed finite key set.

Report an investigation lead, not a confirmed memory leak: inspect producers and lifecycle, then establish whether distinct live keys are unbounded. Conditional impact depends on key cardinality, entry size and process lifetime, all currently unknown. A bounded key set would dismiss this hypothesis.

## Benign signals

`print(json.dumps(result))` in a CLI with a JSON-stdout contract is intended output. A tracked `.env.example` containing only placeholders is not evidence of leaked credentials. A Rust `unwrap()` on a literal in a test does not demonstrate a reachable production panic. A TypeScript `@ts-expect-error` in a negative type test can be the test itself. Three explanatory comments are not commented-out code. Document these dismissals without creating backlog noise.

## Missing tools and a small budget

The user supplies a Python module and TypeScript caller, with no Git or shell access, and asks for at most two files. Read those two, state revision/tool limitations, and stop. If an imported validator is unavailable, explicitly qualify the conclusion; do not guess what it checks or claim to have run tests. No installation, issue creation or file modification is required for this useful partial result.
