# Releasing

One version covers everything that ships (spec §12.3): the npm package `ngcoach`, the Claude Code plugin, and the
`ngcoach-server` and `ngcoach-dashboard` images.

## One-time setup (repo settings)

1. **npm**: create an automation token for an npm account that may publish `ngcoach`. Add it as the repository
   secret `NPM_TOKEN`. Check that the name is free first: `npm view ngcoach`.
2. **Environment `release`** (Settings → Environments): add yourself as a required reviewer. Every publishing job
   waits for your approval.
3. **GHCR**: nothing to set up. Images go to `ghcr.io/<owner>/ngcoach-server` and `ngcoach-dashboard` with the
   workflow's `GITHUB_TOKEN`. After the first push, make the packages public in their package settings if teams
   should pull them without signing in.

## Each release

1. Merge the release into `master`.
2. Set the version everywhere and update the changelog:
   ```bash
   node scripts/set-version.mjs 0.3.0
   pnpm install          # refresh the lockfile
   # edit CHANGELOG.md: rename "(unreleased)" to the date
   pnpm typecheck && pnpm test && pnpm build
   git commit -am "release: 0.3.0" && git push
   ```
   CI fails if any version differs or the changelog has no section for it (`packages/ngcoach/tests/release.test.ts`).
3. Tag and push:
   ```bash
   git tag v0.3.0 && git push origin v0.3.0
   ```
4. The **Release** workflow checks that the tag matches every version, runs the tests and builds. It then waits
   for your approval in the `release` environment. After approval it publishes:
   - `ngcoach@0.3.0` to npm, with provenance
   - `ghcr.io/<owner>/ngcoach-server:0.3.0` and `:latest`
   - `ghcr.io/<owner>/ngcoach-dashboard:0.3.0` and `:latest`
5. **Plugin**: the marketplace is this repository (`.claude-plugin/marketplace.json` at the root), so the plugin is
   released when `master` has the new `plugin/.claude-plugin/plugin.json` version. Users get it with
   `/plugin marketplace update ngcoach`.
6. Create a GitHub release from the tag, with the changelog section as notes.

## Order matters for team servers

A server accepts CLIs from its own `major.minor.0` upward. When a release bumps the minor version, tell teams to
upgrade their server, and to set `NGCOACH_MIN_CLI_VERSION` to the previous version until every developer has
updated the CLI (see `docs/deployment.md`).
