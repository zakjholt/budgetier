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
git -C "$VENDOR" fetch --depth 1 origin "$COMMIT" 2>/dev/null || true
git -C "$VENDOR" checkout -q "$COMMIT"

ln -sfn "../../../app" "$VENDOR/packages/signal"
# Keep the link out of Actual's git status: lage hashes untracked files and
# fails on a symlinked folder.
grep -qx 'packages/signal' "$VENDOR/.git/info/exclude" 2>/dev/null || echo 'packages/signal' >> "$VENDOR/.git/info/exclude"
ln -sfn "vendor/actual/node_modules" "$ROOT/node_modules"

cd "$VENDOR"
node .yarn/releases/yarn-*.cjs install
# Build Actual's shared packages once (crdt, core types, plugins service).
PATH="$VENDOR/node_modules/.bin:$PATH" lage build --to=@actual-app/core --to=plugins-service
# Actual's Node API: the tests use it as a second device running desktop
# Actual's engine.
(cd "$VENDOR/packages/api" && PATH="$VENDOR/node_modules/.bin:$PATH" vite build)
echo "Ready. Run: npm run dev   (from the repo root)"
