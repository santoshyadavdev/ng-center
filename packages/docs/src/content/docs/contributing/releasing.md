---
title: Releasing
description: How to publish the npm package, plugin and Docker images.
sidebar:
  order: 3
---

One version covers everything that ships (spec §12.3): the npm package `askright`, the Claude Code plugin, and the
`askright-server` and `askright-dashboard` images.

## One-time setup (repo settings)

1. **Environment `release`** (Settings → Environments): add yourself as a required reviewer. Every publishing job
   waits for your approval.
2. **npm**: publishing uses **trusted publishing** (OIDC), so there is no npm token in the repository. On
   npmjs.com, in the `askright` package's **Settings → Trusted publishing**, add GitHub Actions with owner
   `santoshyadavdev`, repository `askright`, workflow `release.yml` and environment `release`. Then, under
   **Publishing access**, choose "Require two-factor authentication and disallow tokens", so only that workflow (or
   a maintainer with 2FA) can publish. The CLI equivalent is
   `npm trust github askright --repo santoshyadavdev/askright --file release.yml --env release`.
   Trusted publishing only works for a package that already exists, so `askright@0.3.0` was published by hand
   (`npm publish` with the maintainer's passkey). npm stages a brand-new package's first publish behind a
   `0.0.0-stage` placeholder version; leave that placeholder alone. Adding or changing a 2FA method suspends
   publishing for about two days, so don't change 2FA right before a release.
3. **GHCR**: nothing to set up. Images go to `ghcr.io/<owner>/askright-server` and `askright-dashboard` with the
   workflow's `GITHUB_TOKEN`. After the first push:
   - make the packages public in their package settings if teams should pull them without signing in;
   - in each package's **Manage Actions access**, give write access to this repository only, and keep
     `packages: write` out of every other workflow here. The `release` approval only guards the Release workflow:
     anything else that can write the packages could push a version or `latest` without it.

## Each release

1. Merge everything that goes into the release into `main`.
2. Set the version everywhere and update the changelog, in a commit that ends up on `main`. Either commit it on
   an up-to-date `main`:
   ```bash
   git switch main && git pull
   node scripts/set-version.mjs 0.3.0
   pnpm install          # refresh the lockfile
   # CHANGELOG.md: rename "## 0.3.0 (unreleased)" to "## 0.3.0 (2026-12-20)", or, if there is no unreleased
   # section, add "## 0.3.0 (2026-12-20)" at the top with this release's notes
   pnpm typecheck && pnpm test && pnpm build
   git commit -am "release: 0.3.0" && git push
   release_sha=$(git rev-parse HEAD)
   ```
   or make the same commit on a branch, merge its pull request into `main` first, and take `release_sha` from
   the merged commit (`git switch main && git pull && release_sha=$(git rev-parse HEAD)`, if nothing else was
   merged since; otherwise copy the merge commit's SHA from the pull request).
   CI fails if any version differs or the changelog has no section for it (`packages/askright/tests/release.test.ts`).
3. Tag exactly that commit, not whatever `main` has by now, and push the tag:
   ```bash
   git tag v0.3.0 "$release_sha" && git push origin v0.3.0
   ```
4. The **Release** workflow runs all of CI on the tagged commit (including real Postgres and the image smoke
   tests), refuses a tag that is not on `main`, and checks that the tag matches every version. It then waits for
   your approval in the `release` environment. After approval it publishes:
   - `askright@0.3.0` to npm, with provenance (a prerelease such as `0.4.0-rc.1` goes to the `next` dist-tag)
   - `ghcr.io/<owner>/askright-server:0.3.0` and `ghcr.io/<owner>/askright-dashboard:0.3.0`

   Its last job, **promote**, runs once all three are published. Only then does it move the images' `:latest`
   tag, and only if this is the highest stable version published to npm (a higher tag whose release failed doesn't
   count). The release is complete when the whole run is green; announce
   it only then. If a job failed, open the run and use **Re-run failed jobs**: npm is skipped if that version is
   already published, and an image push of the same version is harmless.
5. **Plugin**: the marketplace is this repository (`.claude-plugin/marketplace.json` at the root), so the plugin is
   released when `main` has the new `plugin/.claude-plugin/plugin.json` version. Users get it with
   `/plugin marketplace update askright`.
6. Create a GitHub release from the tag, with the changelog section as notes.

## Order matters for team servers

A server accepts CLIs from its own `major.minor.0` upward (a prerelease server such as `0.4.0-rc.1` also accepts
the `0.4.0` prereleases). When a release bumps the minor version, tell teams to
upgrade their server, and to set `ASKRIGHT_MIN_CLI_VERSION` to the previous version until every developer has
updated the CLI (see [Upgrading](/self-hosting/docker/#7-upgrading)).
