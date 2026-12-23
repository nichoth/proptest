#!/usr/bin/env bash
# Build the CLI, bundle the tests, then run them with tapzero.
set -euo pipefail

cd "$(dirname "$0")/.."

npm run build
npx --no-install tsc --noEmit --project tsconfig.json
npx --no-install esbuild test/index.ts --bundle --format=esm --platform=node \
    --packages=external --outfile=dist/test/index.js
node dist/test/index.js
