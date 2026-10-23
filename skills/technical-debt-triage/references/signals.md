# Interpreting signals

Use searches to choose what to read, not to assign severity. Language-specific syntax matters; do not apply one language's conventions across a monorepo.

| Signal | Check before making a claim | Common counterexample |
|---|---|---|
| TODO, FIXME, workaround | Current reachable limitation, owner/context, actual consequence | Future enhancement, resolved note, deliberate compatibility shim |
| `any`, type assertions, suppressed type/lint errors | Boundary contract and downstream operations; upstream validation | Negative type tests, validated deserialization, narrow documented interop |
| `unwrap`, `expect`, `unsafe` | Reachable failure input and safety invariant | Test assertion, constant proven valid, documented bounded operation |
| Logging or `print` | Execution context, output contract, sensitive data flow | CLI's intended output, useful structured operational logging |
| Three or more comments | Read the content | Documentation or explanation, not dead code |
| Skipped tests | Why, where and whether an applicable behavior lacks checks | Platform-specific skip, optional integration service |
| `.only` or disabled checks | Runner semantics and actual CI invocation/configuration | Example snippet, fixture string, runner configured to reject focused tests |
| Large file, deep directory, repeated code | Demonstrated conflicting logic or recurring coupled edits | Generated bindings, cohesive parser, independent implementations |
| URL, IP, number, `.env*`, `.pem` | Is it a secret, environment-specific value or documented constant? | Public endpoint, seconds-per-hour conversion, placeholder `.env.example`, public certificate |
| Old/pinned dependency | Compatibility need and applicable advisory evidence | Supported long-term version, deliberate reproducibility pin |
| No matching test filename | Actual test discovery/config, integration tests and behavior assertions | Centralized suite or inline tests |

Do not calculate security severity from a credential-like filename. Avoid exposing values when a credential is suspected; location/type and secure remediation guidance suffice. Do not test credentials against external services. An audit tool's output needs contextual validation; distinguish vulnerabilities from unused dependencies or version freshness.

Read-only fallback: native file/list/search tools → an already available equivalent → supplied excerpts. A missing language runtime does not prevent static reading, but prevents claims about execution. Do not install tools or execute repository scripts to make a diagnostic report appear complete.
