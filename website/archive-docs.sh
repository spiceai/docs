#!/usr/bin/env bash
set -euo pipefail

# Builds the snapshot of the versions in archived-versions.json.
#
# Usage:
#   ./archive-docs.sh
#
# This will:
#   1. Build only the archived versions with docusaurus.config.archive.ts
#   2. Replace static/docs with the built pages
#   3. Replace static/assets with the scripts, styles, and images of those pages
#
# Commit the result. The site build copies it without compiling it.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

WORK_DIR="$(mktemp -d)"
DONE=false

# Puts the previous snapshot back when the build fails.
cleanup() {
  if [ "$DONE" != true ]; then
    for dir in docs assets; do
      rm -rf "static/$dir"
      if [ -d "$WORK_DIR/previous/$dir" ]; then
        mv "$WORK_DIR/previous/$dir" "static/$dir"
      fi
    done
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

# The build copies static/ into its output, so the previous snapshot must not be in it.
mkdir "$WORK_DIR/previous"
for dir in docs assets; do
  if [ -d "static/$dir" ]; then
    mv "static/$dir" "$WORK_DIR/previous/$dir"
  fi
done

npx docusaurus build --config docusaurus.config.archive.ts --out-dir "$WORK_DIR/build"

cp -R "$WORK_DIR/build/docs" static/docs
cp -R "$WORK_DIR/build/assets" static/assets
DONE=true

echo "Archived $(find static/docs -name '*.html' | wc -l | tr -d ' ') pages into static/docs"
