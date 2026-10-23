# Prioritization and report contract

## Independent dimensions

**Impact, based on demonstrated consequence**

- **Critical:** evidenced, reachable broad data loss or unauthorized exposure, or failure of a core service with severe consequences. State the preconditions and known exposure. Do not infer criticality from a keyword or assume production deployment.
- **High:** broken documented core behavior, persistent incorrect state or substantial recurring operational failure on an applicable path.
- **Medium:** bounded functionality loss, recoverable incorrect behavior, or maintainability cost supported by concrete change coupling.
- **Low:** localized friction or minor supported consequence. Pure preferences can be dismissed instead.
- **Unknown:** consequence or context not established. Do not force a severity; investigate.

**Confidence, separate from impact**

- **High:** the applicable path, contract and mechanism are directly supported by inspected evidence. State whether static or reproduced.
- **Medium:** evidence supports the claim but bounded deployment/frequency/impact assumptions remain. Name them; if the mechanism or path itself is uncertain, use investigation status.
- **Low:** plausible signal with missing mechanism, reachability or contract. Always investigation, not confirmed.

**Effort, planning ranges rather than promises**

State a range and its assumptions, for example S (about half a day to one day), M (one to three days), L (more than three days; break down), or unknown. Include investigation, implementation, tests and migration/release work when applicable. Do not treat the number of changed lines as an estimate. Use unknown rather than guessing ownership, migrations or hidden dependencies.

## Choose actions transparently

Maintain separate queues for confirmed remediation and investigation. Within confirmed findings, put demonstrated critical/high impact before lower impact. For comparable impact, stronger evidence comes first; use smaller effort and dependencies to choose among otherwise comparable actions. Preserve high-impact items with unknown effort rather than burying them behind easy cleanups. Document any user-priority or dependency override.

Use **Act next**, **Plan**, or **Defer with reason** for confirmed items; use **Investigate** for leads. Urgent investigation may precede a low-impact fix, but is not a confirmed emergency. Do not multiply arbitrary scores: impact, confidence and effort are ordinal judgments, not calibrated measurements. Frequency, revenue, risk reduction or time saved need actual evidence; do not invent them.

Deduplicate before ranking. One cause may affect several files; the group ID and its affected instances should remain traceable. A cap on returned items is not a reason to merge unrelated causes. Show deferred confirmed groups by ID/title if the output cap is reached.

## Report template

Adapt length to the task while preserving these facts:

1. **Scope and coverage:** target, revision/dirty status or unknown, languages/components discovered versus inspected, exclusions, budget used, inspected-file ledger, tools available/unavailable, static versus executed checks, stop reason. Distinguish inventory size from inspected content. If counts are unknown say so.
2. **Next actions:** ordered group IDs and short rationale, with impact/confidence/effort side by side. Separate investigations; include a no-confirmed-findings statement when appropriate.
3. **Each confirmed group:**
   - ID/title and shared cause; all inspected affected instances.
   - Evidence locations with short safe excerpts or precise symbols; expected contract and its source.
   - Trigger/path → mechanism → concrete consequence; counterevidence checked.
   - Status confirmed; static or reproduced; impact/confidence with reasons; uncertainties and effort range/assumptions.
   - Smallest coherent remedy, dependencies, and explicit exclusions to prevent broad refactoring.
   - Observable acceptance criteria and regression-test/check proposals for the failure and important boundaries. Distinguish proposed tests from those actually run.
4. **Investigation leads:** evidence, conditional consequence, missing fact, cheapest discriminating check, and what would confirm or dismiss it. Do not hide leads among confirmed defects.
5. **Dismissed/deferred:** representative benign signals and their counterevidence, unresolved candidates, uninspected areas, unavailable evidence and useful follow-up. No repository-wide health score or clean bill of health.

For issue drafts, reuse a group's evidence, uncertainties, acceptance criteria and test proposals. Exclude raw credentials, personal data and private snippets inappropriate for the destination. A file location is preferable to sensitive source content.
