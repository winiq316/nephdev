#!/bin/bash
# Remove only our install-owned symlink; preserve any unrelated /usr/bin/nephdev-ide.
set -e

# RPM passes an instance count; dpkg passes the package lifecycle action.
case "${1-}" in
  0 | remove | purge) ;;
  *) exit 0 ;;
esac

link="/usr/bin/nephdev-ide"

if [ -L "$link" ]; then
  target="$(readlink "$link" || true)"
  case "$target" in
    /opt/NephDev/*|/opt/nephdev-ide/*|/opt/nephdev/*)
      rm -f "$link"
      ;;
  esac
fi

exit 0
