#!/bin/sh
# Creates the GitHub repo and pushes this folder to it, then tags v0.3.0 so the
# Release workflow builds the binaries.
# Needs git and the GitHub CLI (https://cli.github.com), signed in with `gh auth login`.
set -e
cd "$(dirname "$0")/.."
REPO="${1:-sprig}"
[ -d .git ] || git init -b main
git add -A
git commit -m "Sprig 0.3: language, playground and sprigc compiler" || true
gh repo create "$REPO" --public --source=. --push
git tag v0.3.0
git push origin v0.3.0
echo "Pushed. The Release workflow is building the binaries now."
gh repo view --web
