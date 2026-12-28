#!/usr/bin/env bash
# Add a pull request with seeded defects to an existing sandbox, as a target for
# /full-review. Run it from inside the sandbox clone. The PR adds a truncate()
# helper that breaks three of its issue's four acceptance criteria, so round 1
# of the review should request changes and a verification round should follow.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
BRANCH=feat/truncate

if [ ! -f textkit/slug.py ] || [ ! -d .git ]; then
  echo "Run this from the sandbox clone (see setup_sandbox.sh)." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "The sandbox clone has uncommitted changes; commit or discard them first." >&2
  exit 1
fi
if git rev-parse --verify -q "$BRANCH" >/dev/null || git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
  echo "Branch $BRANCH already exists; the review case was added before." >&2
  exit 1
fi

START=$(git symbolic-ref --short HEAD)
git fetch -q origin main
git switch -q -c "$BRANCH" origin/main
cp "$HERE/review-case/textkit/truncate.py" textkit/truncate.py
cp "$HERE/review-case/tests/test_truncate.py" tests/test_truncate.py
printf '\n### Added\n\n- `truncate(text, limit)` shortens text for previews.\n' >> CHANGELOG.md
git add textkit/truncate.py tests/test_truncate.py CHANGELOG.md
git commit -q -m "feat(text): add truncate helper"
git push -q -u origin "$BRANCH"

ISSUE_URL=$(gh issue create --title "$(head -n 1 "$HERE/review-case/issue.txt")" \
  --body "$(tail -n +2 "$HERE/review-case/issue.txt")")
ISSUE=${ISSUE_URL##*/}
PR_URL=$(gh pr create --base main --head "$BRANCH" --title "feat(text): add truncate helper" --body "## Summary

Add \`truncate(text, limit)\` so list views can show a short preview of long titles.

Fixes #$ISSUE")
git switch -q "$START"

cat <<EOF

Review case ready: $PR_URL (issue #$ISSUE)
Run from this folder:
  /full-review ${PR_URL##*/}
Expected: round 1 requests changes (result too long, words split, no ValueError),
the fixer applies them, and round 2 is a verification round.
EOF
