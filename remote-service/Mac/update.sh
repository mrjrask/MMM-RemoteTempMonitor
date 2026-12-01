#!/bin/bash
# Pull the latest repository changes, then reinstall the macOS broadcaster.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "Please run with sudo: sudo ./update.sh"
  exit 1
fi

echo "Pulling latest changes in $REPO_DIR..."
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  # Run git as the invoking user so the checkout keeps its ownership and
  # git's safe.directory check does not reject a root-run pull.
  sudo -u "$SUDO_USER" git -C "$REPO_DIR" pull --ff-only
else
  git -C "$REPO_DIR" pull --ff-only
fi

exec "$SCRIPT_DIR/install.sh" "$@"
