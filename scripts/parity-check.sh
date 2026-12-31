#!/usr/bin/env bash
# Parity check: runs the npm-published CLI and the local tsdown build side by side on identical
# fixture repositories and diffs everything they produce.
#
# Usage: scripts/parity-check.sh [baseline-spec]
#   baseline-spec  package to compare against (default: the npm `latest` of
#                  @capgo/capacitor-plugin-standard-version, resolved when the script runs)
#
# The local side is `npm pack` of the current checkout, so run `bun run build` first.
# Both sides get the same fixture (scripts/plugin-fixture.mjs: fixed authors and dates, so the
# same commit hashes), the same git environment and the same CLI arguments.
#
# Captured per run: CLI stdout, stderr and exit code; package.json, package-lock.json, CHANGELOG.md,
# the Swift and Java sources; git log, tag list, tag object and tag target; git status.
#
# Normalizations (applied to the compared copies only, raw copies are diffed too):
#   - CHANGELOG.md release date "(YYYY-MM-DD)" -> "(<DATE>)": conventional-changelog writes the
#     wall-clock date, so two runs on each side of midnight would differ. The release commit and tag
#     also embed CHANGELOG.md, so their hashes would differ in that case too (not normalized: the raw
#     diff shows whether it happened).
#   - The fixture's absolute temp path -> "<FIXTURE>" in stdout and stderr: each run has its own dir.
set -euo pipefail

PACKAGE='@capgo/capacitor-plugin-standard-version'
BASELINE="${1:-$PACKAGE@$(npm view "$PACKAGE" version)}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/cpsv-parity-XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

if [ ! -f "$ROOT/dist/index.js" ]; then
  echo "dist/index.js is missing: run bun run build first" >&2
  exit 1
fi

TARBALL="$WORK/$(cd "$ROOT" && npm pack --ignore-scripts --silent --pack-destination "$WORK" | tail -n1)"
echo "baseline: $BASELINE (npm registry)"
echo "local:    $(basename "$TARBALL") (npm pack of $(git -C "$ROOT" rev-parse --short HEAD), dist built with tsdown)"
echo "node $(node --version), npm $(npm --version), git $(git --version | cut -d' ' -f3)"

run_side() { # <case> <side> <install-spec> <cli args...>
  local name="$1" side="$2" spec="$3"
  shift 3
  local repo="$WORK/$name/$side/plugin" out="$WORK/$name/$side/out"
  mkdir -p "$out"
  # Fixture and the fixed git environment (identity, dates, no global/system config).
  eval "$(node "$ROOT/scripts/plugin-fixture.mjs" "$repo" --env)"
  (cd "$repo" && npm install --no-save --no-audit --no-fund --loglevel=error "$spec" >/dev/null)
  local status=0
  (cd "$repo" && ./node_modules/.bin/capacitor-plugin-standard-version "$@" >"$out/stdout.txt" 2>"$out/stderr.txt") || status=$?
  echo "$status" >"$out/exit-code.txt"
  local version
  version="$(node -p "require('$repo/package.json').version")"
  cp "$repo/package.json" "$repo/package-lock.json" "$out/"
  cp "$repo/CHANGELOG.md" "$out/CHANGELOG.md" 2>/dev/null || echo "(missing)" >"$out/CHANGELOG.md"
  cp "$repo/ios/Sources/SmokePlugin/SmokePlugin.swift" "$repo/android/src/main/java/app/capgo/smoke/SmokePlugin.java" "$out/"
  git -C "$repo" log --format='%H %P%n  author:    %an <%ae> %aI%n  committer: %cn <%ce> %cI%n  tree:      %T%n  message:   %B' >"$out/git-log.txt"
  git -C "$repo" tag --list >"$out/git-tags.txt"
  { git -C "$repo" cat-file -p "$version" 2>&1 || true; } >"$out/git-tag-object.txt"
  { echo "tag $version -> $(git -C "$repo" rev-list -n1 "$version" 2>&1 || true)"; echo "HEAD -> $(git -C "$repo" rev-parse HEAD)"; } >"$out/git-tag-target.txt"
  git -C "$repo" status --porcelain >"$out/git-status.txt"
  # Normalized copy.
  mkdir -p "$WORK/$name/$side/norm"
  cp "$out"/* "$WORK/$name/$side/norm/"
  sed -E 's/\(([0-9]{4}-[0-9]{2}-[0-9]{2})\)$/(<DATE>)/' "$out/CHANGELOG.md" >"$WORK/$name/$side/norm/CHANGELOG.md"
  for f in stdout.txt stderr.txt; do
    sed "s#$repo#<FIXTURE>#g" "$out/$f" >"$WORK/$name/$side/norm/$f"
  done
}

overall=0
check_case() { # <case> <cli args...>
  local name="$1"
  shift
  echo
  echo "=================== case: $name (args: ${*:-none}) ==================="
  run_side "$name" baseline "$BASELINE" "$@"
  run_side "$name" local "$TARBALL" "$@"
  local b="$WORK/$name/baseline" l="$WORK/$name/local"
  echo "exit codes: baseline=$(cat "$b/out/exit-code.txt") local=$(cat "$l/out/exit-code.txt")"
  echo "version:    $(node -p "require('$l/out/package.json').version")"
  echo "tag target: $(head -n1 "$l/out/git-tag-target.txt")"
  echo "--- files compared: $(cd "$b/out" && printf "%s " *)"
  if diff -ru "$b/out" "$l/out" >"$WORK/$name/raw.diff"; then
    echo "RAW diff: identical"
  else
    echo "RAW diff: DIFFERENT"
    sed "s#$WORK#\$WORK#g" "$WORK/$name/raw.diff"
  fi
  if diff -ru "$b/norm" "$l/norm" >"$WORK/$name/norm.diff"; then
    echo "NORMALIZED diff: identical"
  else
    echo "NORMALIZED diff: DIFFERENT"
    sed "s#$WORK#\$WORK#g" "$WORK/$name/norm.diff"
    overall=1
  fi
  echo "--- local stdout:"
  sed 's/^/  | /' "$l/norm/stdout.txt"
  echo "--- local stderr ($(wc -l <"$l/out/stderr.txt" | tr -d ' ') lines)"
  sed 's/^/  ! /' "$l/norm/stderr.txt"
  echo "--- local git log (newest first):"
  git -C "$l/plugin" log --format='  %h %s'
}

check_case release
check_case prerelease-alpha --prerelease alpha
check_case release-as-major --release-as major

echo
if [ "$overall" -eq 0 ]; then
  echo "PARITY OK: baseline and local build produced identical output in every case"
else
  echo "PARITY FAILED: see the diffs above"
fi
exit "$overall"
