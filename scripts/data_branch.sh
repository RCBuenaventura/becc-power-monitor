#!/usr/bin/env bash
# The data store lives on the branch "data" as ONE commit that is replaced on every update, so
# the repository does not grow by a copy of the month's files each day (it would pass 1 GB in
# about a year). Code stays on main. Used by the workflows:
#   bash scripts/data_branch.sh pull   -> data branch into $POWERMON_DATA (first run: copy of data/ on main)
#   bash scripts/data_branch.sh push   -> replace the data branch with the contents of $POWERMON_DATA
set -euo pipefail
DIR="${POWERMON_DATA:?set POWERMON_DATA}"
URL="https://x-access-token:${GITHUB_TOKEN:?}@github.com/${GITHUB_REPOSITORY:?}.git"
case "${1:-}" in
  pull)
    if git ls-remote --exit-code --heads "$URL" data >/dev/null 2>&1; then
      git clone --quiet --depth 1 --branch data "$URL" "$DIR"
    else
      echo "No data branch yet: starting from data/ on main"
      mkdir -p "$DIR"
      if [ -d data ]; then cp -r data/. "$DIR"/; fi
      git -C "$DIR" init --quiet -b data
    fi
    ;;
  push)
    cd "$DIR"
    git config user.name "becc-power-bot"
    git config user.email "actions@users.noreply.github.com"
    git checkout --quiet --orphan snapshot
    git add -A
    git commit --quiet -m "data snapshot $(date -u +%Y-%m-%dT%H:%MZ)"
    git push --quiet --force "$URL" snapshot:data
    echo "data branch replaced ($(du -sh --apparent-size . | cut -f1))"
    ;;
  *) echo "usage: $0 pull|push" >&2; exit 2 ;;
esac
