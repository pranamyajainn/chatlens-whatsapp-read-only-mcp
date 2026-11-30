#!/bin/sh
# Everything a CI run checks, in order. Stops at the first failure.
set -eu
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun test
bun run test:remote
bun scripts/secret-scan.ts
bun src/cli.ts doctor --fixture
