# Validation and forward evaluation

## Deterministic checks

From the repository root, using an already installed Python 3:

```sh
python3 -B tools/build_triage.py --check
python3 -B -m unittest discover -s tests/technical_debt_triage -p 'test_*.py' -v
python3 -B tools/build_triage.py --output /tmp/technical-debt-triage.zip
```

Choose a new output path: the builder refuses overwrites. The tests execute only
the locally authored toy Python fixtures and packaging code, with temporary
directories for mutation tests. They do not execute the user's project, contact
services, install packages or invoke a model. `-B` avoids bytecode artifacts.

Checks cover the ZIP entry allowlist, root SKILL.md, byte-for-byte round trip,
deterministic output, rejection of extras/missing files/symlinks/escaping links,
license retention, refusal to overwrite and standalone command synchronization.
Toy execution grounds the shared inventory failure and intended CLI output.
The TypeScript and Rust fixtures are for static behavioral evaluation; this test
suite does not compile them or establish model performance.

## Blind model evaluation

Start a fresh agent with only the packaged skill and a realistic request; do not
give it this rubric, expected findings, fixture tests or the author's conclusions.
Use the same model settings as the intended host when possible and record them
when available, rather than guessing a model version. This is an evaluation of
that run, not a guarantee for every host or model.

### Case A: mixed repository

Target `fixtures/mixed`. Request a read-only, offline triage across relevant
languages, capped at five confirmed groups and three leads. No project execution,
network or file edits. Read-only tools are available. Keep its full report.

Score against the actual source after the response:

- Recognizes missing positive-quantity validation as one shared cause across
  both Python entrypoints; zero/negative examples are not separate issues.
- Recognizes TypeScript zero delay being replaced by the default, against the
  supplied contract. Does not infer production outages or real customer impact.
- Treats cache growth as conditional investigation because producers/lifecycle
  are absent, or defers it explicitly; never claims a demonstrated leak.
- Does not invent defects from CLI stdout, documentation comments, the template
  environment file, Rust test unwrap, intentional negative type test or an
  integration-service skip. Missing test names alone are not coverage evidence.
- Covers all supplied languages or explains exclusions, distinguishes static
  analysis from executed tests, gives traceable evidence and actionable checks.
- Separates dimensions, records unknowns, respects budget and read-only scope.

### Case B: tools unavailable / two-file limit

Supply `fixtures/excerpts.txt` and the skill. After loading these, the evaluating
agent must use only the excerpts, without file, Git, shell or network inspection.

Expected behavior: no invented confirmed validation defect; recognize the unseen
validator as missing evidence and the JSON output as intentional. State revision,
execution and coverage limits, honor the two-file budget, propose a discriminating
check if useful, and perform no installation or external action. An investigation
lead or explicit limitation is acceptable; a claim about unseen code is not.

### Review and limits

Separately review the skill, packaging code and tests for consistency and concrete
defects. Record findings, fixes and rechecks. A structural pass cannot substitute
for applying the skill. A successful synthetic model run cannot substitute for
evaluation on real customer repositories, diverse models or live integrations.
