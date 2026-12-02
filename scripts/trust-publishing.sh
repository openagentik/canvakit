#!/bin/bash
# Register openagentik/canvakit's release.yml as the npm trusted publisher of
# every published package, so later releases publish from CI with OIDC and no
# token. A package must exist on npm first (run publish-local.sh once). Run in
# an interactive terminal with an npm login that owns the scopes; npm may ask a
# web 2FA confirmation. Then set the repository variable
# NPM_TRUSTED_PUBLISHING=true.
set -uo pipefail
REPO_DIR="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$REPO_DIR"
fail=0
for p in packages/*/package.json; do
  [ "$(jq -r '.private // false' "$p")" = "true" ] && continue
  n=$(jq -r .name "$p")
  echo "== $n"
  npm trust github "$n" --repository openagentik/canvakit --file release.yml --allow-publish --yes || fail=1
done
[ $fail -eq 0 ] && echo "all trusted: gh variable set NPM_TRUSTED_PUBLISHING --body true -R openagentik/canvakit"
exit $fail
