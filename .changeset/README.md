# Changesets

Every change to a published package carries a changeset: run `pnpm changeset`,
pick the packages and the bump, describe the change for the CHANGELOG. CI
fails a pull request that touches `packages/` without one.

On `main`, the release workflow opens a "Version Packages" pull request that
applies the pending changesets. Merging it publishes the new versions to npm.
