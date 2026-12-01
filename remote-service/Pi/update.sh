#!/usr/bin/env bash
# Pull the latest repository changes, then update installed services using
# checkout sources and transactional rollback.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "Pulling latest changes in $REPO_DIR..."
if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  # Run git as the invoking user so the checkout keeps its ownership and
  # git's safe.directory check does not reject a root-run pull.
  sudo -u "$SUDO_USER" git -C "$REPO_DIR" pull --ff-only
else
  git -C "$REPO_DIR" pull --ff-only
fi

exec python3 "$SCRIPT_DIR/install-full.sh" --update "$@"
