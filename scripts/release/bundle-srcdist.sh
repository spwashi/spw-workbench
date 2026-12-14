#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(node --input-type=module -e 'import fs from "node:fs";console.log(JSON.parse(fs.readFileSync("package.json","utf8")).version)')"
RELEASE_DIR="${RELEASE_DIR:-release/v${VERSION}}"
OUT_DIR="$RELEASE_DIR/bundles"
mkdir -p "$OUT_DIR"

OUT_FILE="$OUT_DIR/spw-src-dist-${VERSION}.tar.gz"

INCLUDE=(
  "src"
  "packages"
  "extensions/vscode-spw"
  "lib"
  "scripts"
  "package.json"
  "package-lock.json"
  "tsconfig.json"
  "tsconfig.base.json"
  "tsconfig.typecheck.json"
  "vitest.*.ts"
  "eslint.config.js"
  "README.md"
)

printf 'Bundling source into %s\n' "$OUT_FILE"
# Workspace folders can contain dependencies, caches and local builds.
# Use tracked paths only. A clean cut reads the exact release revision.
git ls-files -z -- "${INCLUDE[@]}" | COPYFILE_DISABLE=1 tar -czf "$OUT_FILE" --null -T -
tar -tzf "$OUT_FILE" | grep -Fx 'packages/spw-seed/src/index.ts' >/dev/null
tar -tzf "$OUT_FILE" | grep -Fx 'packages/spw-runtime/src/index.ts' >/dev/null

printf 'Created: %s\n' "$OUT_FILE"
