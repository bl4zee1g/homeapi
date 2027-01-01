#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
exec bun --env-file=.env run src/index.ts
