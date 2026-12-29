#!/usr/bin/env bash
# Create a private throwaway GitHub repository with two issues and one pull
# request with seeded defects, as a target for end-to-end runs of
# /issue-pipeline and /full-review. Nothing is overwritten: the script
# stops if the repository or the local folder already exists.
#
#   tests/e2e/setup_sandbox.sh [repo-name]      default: workflows-sandbox
#   DRY_RUN=1 tests/e2e/setup_sandbox.sh        build the local folder only
#   SKIP_REVIEW_CASE=1 tests/e2e/setup_sandbox.sh   two issues, no ready-made PR (for /drain-issues)
#
# The local clone goes to $SANDBOX_HOME/<repo-name> (default
# ~/claude-workflows-e2e), so the worktrees the pipeline creates beside it stay
# inside that folder.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
NAME=${1:-workflows-sandbox}
DEST=${SANDBOX_HOME:-$HOME/claude-workflows-e2e}/$NAME

if [ -e "$DEST" ]; then
  echo "Already exists: $DEST. Remove it or pass another repo name." >&2
  exit 1
fi
if [ -z "${DRY_RUN:-}" ]; then
  OWNER=$(gh api user --jq .login)
  if gh repo view "$OWNER/$NAME" >/dev/null 2>&1; then
    echo "Already exists: github.com/$OWNER/$NAME. Delete it or pass another repo name." >&2
    exit 1
  fi
fi

mkdir -p "$(dirname "$DEST")"
cp -R "$HERE/sandbox" "$DEST"
cd "$DEST"
# Markdown is stored as *.md.tmpl so an installed copy of this repository under
# ~/.claude/commands does not list the fixture files as slash commands.
for file in *.md.tmpl; do mv "$file" "${file%.tmpl}"; done
git init -q -b main
git add -A
git commit -q -m "chore: sandbox fixture for claude-workflows end-to-end runs"

if [ -n "${DRY_RUN:-}" ]; then
  echo "Dry run: local folder ready at $DEST, nothing created on GitHub."
  exit 0
fi

gh repo create "$OWNER/$NAME" --private --source . --push \
  --description "Throwaway target for claude-workflows end-to-end runs"
for file in "$HERE"/issues/*.txt; do
  gh issue create --title "$(head -n 1 "$file")" --body "$(tail -n +2 "$file")"
done

# A drain takes every open issue, so the ready-made review PR and its issue
# would be worked a second time: leave them out for a /drain-issues run.
if [ -z "${SKIP_REVIEW_CASE:-}" ]; then
  "$HERE/add_review_case.sh"
fi

cat <<EOF

Sandbox ready: $DEST (github.com/$OWNER/$NAME)
Run the pipeline from that folder:
  /issue-pipeline 1    expected size: small (coder only, then review)
  /issue-pipeline 2    expected size: large (planner, Codex plan review, coder, review)
See tests/e2e/README.txt for what to check. Clean up with:
  gh repo delete $OWNER/$NAME && rm -rf "$(dirname "$DEST")"
EOF
