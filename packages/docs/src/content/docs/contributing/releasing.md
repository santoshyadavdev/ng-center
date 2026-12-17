---
title: Releasing
description: How to publish the npm package, plugin and Docker images.
sidebar:
  order: 3
---

One version covers everything that ships (spec §12.3): the npm package `askright`, the Claude Code plugin, and the
`askright-server` and `askright-dashboard` images.

## One-time setup (repo settings)

1. **Environments** (Settings → Environments), each with you as a required reviewer:
   - `prepare-release`, limited to the `main` branch: the Release button waits for your approval before it pushes the
     release commit and tag.
   - `release`, limited to `v*.*.*` tags: every publishing job waits for your approval.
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

Between releases, every pull request with a user-facing change adds a line under `## Unreleased` at the top of
`CHANGELOG.md`. CI warns on `feat` and `fix` pull requests that don't.

1. Merge everything that goes into the release into `main`, and check that `## Unreleased` describes it.
2. In GitHub, open **Actions → Prepare release → Run workflow**, keep the branch `main`, type the version (for
   example `0.3.2`, or `0.4.0-rc.1` for a prerelease) and run it. After you approve it in the `prepare-release`
   environment, it:
   - refuses a version that is already tagged or already on `main`, and an empty or missing `## Unreleased`;
   - sets the version everywhere (`scripts/set-version.mjs`), renames `## Unreleased` to `## 0.3.2 (today's date)`
     (`scripts/changelog.mjs`) and refreshes the lockfile;
   - runs `pnpm typecheck`, `pnpm test` and `pnpm build` on that commit, because the plugin is released as soon as
     `main` has its new version;
   - commits `release: 0.3.2` to `main`, tags it `v0.3.2` (both in one atomic push, so if `main` moved meanwhile,
     nothing changes and you run it again) and, in a separate job, starts the **Release** workflow on the tag.

   If only that last job failed, the commit and tag are already on GitHub: use **Re-run failed jobs**, which starts
   Release on the existing tag without changing it. Or start it yourself:
   `gh workflow run release.yml --ref v0.3.2`.
3. The **Release** workflow runs all of CI on the tagged commit (including real Postgres and the image smoke
   tests), refuses a tag that is not on `main`, and checks that the tag matches every version. It then waits for
   your approval in the `release` environment. After approval it publishes:
   - `askright@0.3.2` to npm, with provenance (a prerelease such as `0.4.0-rc.1` goes to the `next` dist-tag)
   - `ghcr.io/<owner>/askright-server:0.3.2` and `ghcr.io/<owner>/askright-dashboard:0.3.2`

   Its last job, **promote**, runs once all three are published. Only then does it move the images' `:latest`
   tag (only if this is the highest stable version published to npm; a higher tag whose release failed doesn't
   count) and create the GitHub release, with the version's changelog section as its notes. If the tag was moved
   to another commit while the run waited, it publishes no GitHub release and fails instead. The release is
   complete when the whole run is green; announce it only then. If a job failed, open the run and use **Re-run
   failed jobs**: npm is skipped if that version is already published, an image push of the same version is
   harmless, and an existing GitHub release is left alone.
4. **Plugin**: the marketplace is this repository (`.claude-plugin/marketplace.json` at the root), so the plugin is
   released when `main` has the new `plugin/.claude-plugin/plugin.json` version. Users get it with
   `/plugin marketplace update askright`.

### By hand

Pushing a tag yourself still starts the Release workflow. The tagged commit must already have the version
everywhere and a changelog section for it, or the run stops before publishing anything:

```bash
git switch main && git pull
node scripts/set-version.mjs 0.3.2 && pnpm install
node scripts/changelog.mjs release 0.3.2 "$(date -u +%F)"
pnpm typecheck && pnpm test && pnpm build
git commit -am "release: 0.3.2" && git push
git tag v0.3.2 "$(git rev-parse HEAD)" && git push origin v0.3.2
```

If a tag went out on the wrong commit and nothing was published, delete it (`git tag -d v0.3.2 && git push origin
:refs/tags/v0.3.2`) and start again.

## Order matters for team servers

A server accepts CLIs from its own `major.minor.0` upward (a prerelease server such as `0.4.0-rc.1` also accepts
the `0.4.0` prereleases). When a release bumps the minor version, tell teams to
upgrade their server, and to set `ASKRIGHT_MIN_CLI_VERSION` to the previous version until every developer has
updated the CLI (see [Upgrading](/self-hosting/docker/#7-upgrading)).
