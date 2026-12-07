#!/usr/bin/env bash
set -euo pipefail

if [[ "${SSH_ORIGINAL_COMMAND:-}" == check ]]; then
  exec sudo -n /usr/local/sbin/hanulon-ci-deploy check
fi

if [[ "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  exec sudo -n /usr/local/sbin/hanulon-ci-deploy "${BASH_REMATCH[1]}"
fi

echo "Only deployment checks and release uploads are supported." >&2
exit 1
