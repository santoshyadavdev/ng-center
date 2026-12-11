---
title: Releasing
description: How to publish the npm package, plugin and Docker images.
sidebar:
  order: 3
---

One version covers everything that ships (spec §12.3): the npm package `ngcoach`, the Claude Code plugin, and the
`ngcoach-server` and `ngcoach-dashboard` images.

## One-time setup (repo settings)

1. **Environment `release`** (Settings → Environments): add yourself as a required reviewer. Every publishing job
   waits for your approval.
2. **npm**: check that the name is free first (`npm view ngcoach`). Create a **granular access token** for an npm
   account that may publish `ngcoach`, with read and write access to that package and "bypass two-factor
   authentication" enabled, so the workflow can publish. Add it as the secret `NPM_TOKEN` **of the `release`
   environment**, not of the repository: then only the approved publishing jobs can read it.
   - npm is moving publishing away from long-lived tokens. After the first release, when the package exists, set up
     **trusted publishing** for this repository and the `release.yml` workflow in the package settings on npmjs.com,
     then delete the token. Check npm's current deadline for token publishing and plan the switch before it.
3. **GHCR**: nothing to set up. Images go to `ghcr.io/<owner>/ngcoach-server` and `ngcoach-dashboard` with the
   workflow's `GITHUB_TOKEN`. After the first push:
   - make the packages public in their package settings if teams should pull them without signing in;
   - in each package's **Manage Actions access**, give write access to this repository only, and keep
     `packages: write` out of every other workflow here. The `release` approval only guards the Release workflow:
     anything else that can write the packages could push a version or `latest` without it.

## Each release

1. Merge everything that goes into the release into `master`.
2. Set the version everywhere and update the changelog, in a commit that ends up on `master`. Either commit it on
   an up-to-date `master`:
   ```bash
   git switch master && git pull
   node scripts/set-version.mjs 0.3.0
   pnpm install          # refresh the lockfile
   # CHANGELOG.md: rename "## 0.3.0 (unreleased)" to "## 0.3.0 (2026-12-20)", or, if there is no unreleased
   # section, add "## 0.3.0 (2026-12-20)" at the top with this release's notes
   pnpm typecheck && pnpm test && pnpm build
   git commit -am "release: 0.3.0" && git push
   release_sha=$(git rev-parse HEAD)
   ```
   or make the same commit on a branch, merge its pull request into `master` first, and take `release_sha` from
   the merged commit (`git switch master && git pull && release_sha=$(git rev-parse HEAD)`, if nothing else was
   merged since; otherwise copy the merge commit's SHA from the pull request).
   CI fails if any version differs or the changelog has no section for it (`packages/ngcoach/tests/release.test.ts`).
3. Tag exactly that commit, not whatever `master` has by now, and push the tag:
   ```bash
   git tag v0.3.0 "$release_sha" && git push origin v0.3.0
   ```
4. The **Release** workflow runs all of CI on the tagged commit (including real Postgres and the image smoke
   tests), refuses a tag that is not on `master`, and checks that the tag matches every version. It then waits for
   your approval in the `release` environment. After approval it publishes:
   - `ngcoach@0.3.0` to npm, with provenance (a prerelease such as `0.4.0-rc.1` goes to the `next` dist-tag)
   - `ghcr.io/<owner>/ngcoach-server:0.3.0` and `ghcr.io/<owner>/ngcoach-dashboard:0.3.0`

   Its last job, **promote**, runs once all three are published. Only then does it move the images' `:latest`
   tag, and only if this is the highest stable version published to npm (a higher tag whose release failed doesn't
   count). The release is complete when the whole run is green; announce
   it only then. If a job failed, open the run and use **Re-run failed jobs**: npm is skipped if that version is
   already published, and an image push of the same version is harmless.
5. **Plugin**: the marketplace is this repository (`.claude-plugin/marketplace.json` at the root), so the plugin is
   released when `master` has the new `plugin/.claude-plugin/plugin.json` version. Users get it with
   `/plugin marketplace update ngcoach`.
6. Create a GitHub release from the tag, with the changelog section as notes.

## Order matters for team servers

A server accepts CLIs from its own `major.minor.0` upward (a prerelease server such as `0.4.0-rc.1` also accepts
the `0.4.0` prereleases). When a release bumps the minor version, tell teams to
upgrade their server, and to set `NGCOACH_MIN_CLI_VERSION` to the previous version until every developer has
updated the CLI (see [Upgrading](/self-hosting/docker/#7-upgrading)).
