#!/usr/bin/env bash
# Fetches Actual (at the commit pinned in ACTUAL_COMMIT) into vendor/actual,
# links this app into its workspace as packages/signal, and installs.
# The app reuses Actual's own engine (loot-core) and data layer, so it is
# built inside Actual's monorepo.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT="$(cat "$ROOT/ACTUAL_COMMIT")"
VENDOR="$ROOT/vendor/actual"

if [ ! -d "$VENDOR/.git" ]; then
  mkdir -p "$ROOT/vendor"
  git clone --filter=blob:none https://github.com/actualbudget/actual.git "$VENDOR"
fi
# The pinned lockfile is copied over Actual's own below; put Actual's back
# first so moving to a new Actual commit can check out cleanly.
git -C "$VENDOR" checkout -q -- yarn.lock 2>/dev/null || true
git -C "$VENDOR" fetch --depth 1 origin "$COMMIT" 2>/dev/null || true
git -C "$VENDOR" checkout -q "$COMMIT"

# Small changes to Actual that the app needs (see patches/actual/README.md).
# Put the patched files back first, so running setup again (or a cached
# vendor folder in CI) applies them cleanly.
for patch in "$ROOT"/patches/actual/*.patch; do
  [ -e "$patch" ] || continue
  git -C "$VENDOR" apply --numstat "$patch" | cut -f3 | while read -r file; do
    if git -C "$VENDOR" cat-file -e "HEAD:$file" 2>/dev/null; then
      git -C "$VENDOR" checkout -q -- "$file"
    else
      rm -f "${VENDOR:?}/${file:?}"
    fi
  done
  git -C "$VENDOR" apply "$patch"
done

ln -sfn "../../../app" "$VENDOR/packages/signal"
# Keep the link out of Actual's git status: lage hashes untracked files and
# fails on a symlinked folder.
grep -qx 'packages/signal' "$VENDOR/.git/info/exclude" 2>/dev/null || echo 'packages/signal' >> "$VENDOR/.git/info/exclude"
ln -sfn "vendor/actual/node_modules" "$ROOT/node_modules"

# Package versions are pinned by actual-workspace.yarn.lock: Actual's own
# lockfile plus this app's packages. CI installs with it unchanged, so a
# build never picks up newer packages by itself. After changing app
# dependencies, run: YARN_ENABLE_IMMUTABLE_INSTALLS=false npm run setup && npm run lock
cp "$ROOT/actual-workspace.yarn.lock" "$VENDOR/yarn.lock"
cd "$VENDOR"
node .yarn/releases/yarn-*.cjs install
# Small fixes to installed packages (see scripts/patch-packages.mjs).
node "$ROOT/scripts/patch-packages.mjs" "$VENDOR/node_modules"
# Build Actual's shared packages once (crdt, core types, plugins service).
PATH="$VENDOR/node_modules/.bin:$PATH" lage build --to=@actual-app/core --to=plugins-service
# Actual's Node API: the tests use it as a second device running desktop
# Actual's engine.
(cd "$VENDOR/packages/api" && PATH="$VENDOR/node_modules/.bin:$PATH" vite build)
echo "Ready. Run: npm run dev   (from the repo root)"
