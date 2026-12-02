#!/bin/bash
# Publish every pending canvakit version from a clean checkout of origin/main
# with this machine's npm login. For the first publish, before npm trusted
# publishing is configured. Run it in an interactive terminal: npm asks for a
# web 2FA confirmation and the link expires after a few minutes.
#
# Refuses unless every package carries FSL-1.1-ALv2 with its LICENSE, no
# changeset is pending (merge the Version Packages pull request first), and
# npm whoami answers.
set -uo pipefail
export GIT_PAGER=cat PAGER=cat
R=https://registry.npmjs.org
REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
W="${CANVAKIT_PUBLISH_WORKTREE:-$REPO/../canvakit-publish}"

who=$(npm whoami --registry "$R" 2>/dev/null) || { echo "NOT LOGGED IN to npm: run npm login --auth-type=web first"; exit 1; }
echo "npm user: $who"
for scope in canvakit designkit-sh; do
  npm org ls "$scope" "$who" --registry "$R" 2>/dev/null | grep -q "$who" \
    || { echo "npm user $who is not a member of the @$scope org (create it on npmjs.com or get added)"; exit 1; }
done

git -C "$REPO" fetch --quiet origin main --tags
[ -d "$W" ] || git -C "$REPO" worktree add --detach "$W" origin/main
cd "$W" && git checkout --quiet --detach origin/main && git log --oneline -1

if ls .changeset | grep -v -E '^(README\.md|config\.json)$'; then
  echo "PENDING CHANGESETS: merge the Version Packages pull request first"
  exit 1
fi

bad=0
for p in packages/*/package.json; do
  [ "$(jq -r '.private // false' "$p")" = "true" ] && continue
  l=$(jq -r .license "$p"); n=$(jq -r .name "$p"); v=$(jq -r .version "$p")
  echo "$n $v $l"
  [ "$l" = "FSL-1.1-ALv2" ] || bad=1
  grep -q "Functional Source License" "$(dirname "$p")/LICENSE" || bad=1
done
[ $bad -eq 0 ] || { echo "LICENSE CHECK FAILED"; exit 1; }

nice -n 5 pnpm install --frozen-lockfile 2>&1 | tail -2
nice -n 5 pnpm build 2>&1 | tail -3 || { echo "BUILD FAILED"; exit 1; }
if ! nice -n 5 pnpm test > "$W/.test.log" 2>&1; then
  grep -E "FAIL |Error:|Test Files|Tests  " "$W/.test.log" | head -40
  echo "TESTS FAILED (full log: $W/.test.log)"
  exit 1
fi
tail -4 "$W/.test.log"

# Dry run first: shows each tarball and catches a workspace: range left behind.
pnpm -r publish --dry-run --no-git-checks --access public 2>&1 \
  | grep -E "^\+|npm notice (name|version|total files)|workspace:" | head -60

pnpm changeset publish
tags=$(git tag --points-at HEAD)
echo "$tags"
[ -n "$tags" ] && git push origin $(echo "$tags" | sed 's#^#refs/tags/#') 2>&1 | grep -v "^remote:" | tail -3

for p in packages/*/package.json; do
  [ "$(jq -r '.private // false' "$p")" = "true" ] && continue
  n=$(jq -r .name "$p")
  echo "npm: $n $(npm view "$n" version license --registry "$R" 2>/dev/null | tr '\n' ' ')"
done
