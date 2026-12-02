# Releasing designkit-cli

The CLI ships from `apps/designkit/cli/` in this monorepo. Releases are driven
by a tag-and-go flow — tag the commit and CI does the rest.

## Tag-and-go (the normal flow)

```bash
# Bump apps/designkit/cli/package.json#version (semver — patch / minor / major).
# Commit the bump.

git tag cli-v0.2.1
git push origin cli-v0.2.1
```

`.github/workflows/publish-designkit-cli.yml` picks up the tag and:

1. Verifies the tag matches `package.json#version`.
2. `pnpm install --frozen-lockfile` then `pnpm --filter designkit-cli build`.
3. Smoke-tests the built CLI (`--version`, `--help`).
4. Runs `pnpm publish` against npm (`designkit-cli`).
5. `git subtree split` of `apps/designkit/cli/` and force-pushes the slice to
   `designkit-sh/cli:main` (public mirror).
6. Pushes the matching `cli-vX.Y.Z` tag to the mirror so the npm "Repository"
   link resolves to the exact source.

The mirror keeps the daily-edit experience inside the private monorepo while
giving npm + curious users a real source URL.

## One-time bootstrap (only the first time)

You need three things wired up before the workflow can run:

1. **`designkit-sh/cli` GitHub repo** — public, empty, no README. The workflow
   force-pushes `main`.

2. **`NPM_TOKEN` secret** — npm automation token with publish rights for
   `designkit-cli`. Generate at `https://www.npmjs.com/settings/<you>/tokens`
   (Automation type, no IP allowlist).

3. **`CLI_MIRROR_PAT` secret** — fine-grained GitHub PAT scoped to the
   `designkit-sh/cli` repo with `Contents: Read & Write`. `GITHUB_TOKEN` doesn't
   work because its scope is limited to _this_ repo.

Both secrets go in `Settings → Secrets and variables → Actions` of this repo.

## Manual fallback (if CI is down)

```bash
cd apps/designkit/cli
pnpm build
pnpm publish --access public

# Mirror manually
cd ../../..
git subtree split --prefix=apps/designkit/cli -b cli-mirror
git push --force git@github.com:designkit-sh/cli.git cli-mirror:main
git tag -f cli-vX.Y.Z cli-mirror
git push --force git@github.com:designkit-sh/cli.git cli-vX.Y.Z
git branch -D cli-mirror
```

## Common gotchas

- **Tag mismatch.** The workflow refuses to publish if `cli-vX.Y.Z` doesn't
  match `package.json#version`. Bump first, commit, then tag.
- **`prepublishOnly` re-running build.** The `pnpm publish` step passes
  `--ignore-scripts` so `prepublishOnly` doesn't re-run `tsup` inside the
  monorepo (which would try to resolve `workspace:*` refs at publish time).
- **Subtree force-push.** The mirror is force-pushed every release — do **not**
  make local edits to `designkit-sh/cli`; they'll be overwritten on the next
  tag.
