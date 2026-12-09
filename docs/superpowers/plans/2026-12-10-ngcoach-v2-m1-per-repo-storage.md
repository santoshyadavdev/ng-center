# ngcoach v2, Milestone 1: Per-repo storage, redaction and deleting — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Write the test first in every task, watch it fail, then implement.

**Goal:** Prompts are stored in a database inside the repo they belong to (`<repo>/.ngcoach/data/ngcoach.db`) instead of one global database, only for repos where the developer ran `ngcoach init`. Secrets are replaced with `[REDACTED]` before anything is written. Developers can delete prompts, and deleted prompts never come back. Works for any tech stack.

**Spec:** `docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md` (§2, §4, §5.2, §5.3, §7.3)

**Not in this milestone:** the Claude Code plugin and hooks (M2), the dashboard and digest (M3), `/ngcoach:review` and suggestions (M4), the team server, `team.json` and `init --team` (M5). The move to a pnpm workspace (spec §3) happens in M3, when the second package (the dashboard) appears; M1 stays in the single `ngcoach` package.

---

## Decisions in this plan that need your OK

The spec doesn't settle these. The plan below follows the "proposed" column; change it before implementation starts if you disagree.

| # | Question | Proposed | Why |
|---|---|---|---|
| P1 | Does `scan` write into every repo it sees prompts for, or only repos where `ngcoach init` was run? | Only initialized repos. Prompts for other repos are dropped | Otherwise `scan` would create `.ngcoach/` folders in every project the developer ever used an AI agent in |
| P2 | Where do scan checkpoints and adapter status live, now that there is no global database? | A small machine-level file `~/.ngcoach/state.db` with file paths, change times, which repos each log file fed, and adapter status. **No prompt text** | One Claude Code, Copilot or Cursor log can hold prompts for several repos, so this bookkeeping can't belong to any one repo |
| P3 | When a developer runs `ngcoach init`, should the next `scan` import prompts from before `init`? | Yes. `ngcoach init --no-history` skips them | The developer chose to set it up; the history is what makes the first report useful |
| P4 | Which repo do `report` and `doctor` use? | The repo of the current folder. `--repo <path>` picks another. Outside an initialized repo, they say to run `ngcoach init` | Follows from one database per repo |
| P5 | How does `ngcoach delete` identify a prompt? | By its id, or any unique start of it (at least 6 characters). `report` now prints a short id for each prompt | Ids are 64-character hashes |
| P6 | Does `ngcoach delete --all` ask for confirmation? | It prints how many prompts it would delete and does nothing unless `--yes` is given | Deleting is permanent |
| P7 | Is a git repo in the home folder (a dotfiles repo) a repo? | No. The home folder is never treated as a repo, as in v1 | Otherwise every prompt in a home-folder session would be captured |

---

## File map

```
src/context/root.ts         repoRoot(cwd) replaces projectRoot(cwd)
src/config/paths.ts         statePath(env), repoDataDir(repo), repoDbPath(repo), isInitialized(repo)
src/redact/patterns.ts      secret detectors
src/redact/env-values.ts    values from the repo's .env* files
src/redact/redact.ts        redact(text, opts), redactEvent(event, opts)
src/redact/index.ts
src/store/db.ts             Store: per-repo events, findings, deleted ids; WAL; secure_delete
src/store/state.ts          StateStore: checkpoints, source→repo index, adapter stats (no prompt text)
src/store/index.ts
src/pipeline/scan.ts        routes events to per-repo stores, redacts before rules
src/cli/init.ts             ngcoach init
src/cli/delete.ts           ngcoach delete
src/cli/main.ts             wiring, cwd parameter, per-repo report/doctor
src/report/render.ts        short ids in text and HTML
README.md
tests/**                    mirrors src; tests/helpers/repo.ts builds temp git repos
```

Test helper used throughout (create it in Task 1):

```ts
// tests/helpers/repo.ts
// Creates a temp folder with a `.git/` directory and the given files. Optionally copies a fixture into it.
export function tempRepo(files: Record<string, string> = {}, opts: { fixture?: string } = {}): string;
```

Fixtures under `tests/fixtures/repos` live inside this repo's own git checkout. Tests must copy them into a `tempRepo` and never run `ngcoach init` on the fixture folders themselves.

---

### Task 1: Repo resolution for any tech stack

**Files:** modify `src/context/root.ts`, `src/context/index.ts`; create `tests/helpers/repo.ts`; replace `tests/context/root.test.ts`.

Rule (spec §4):
1. Find the git top-level: walk up from `cwd` to the first folder that contains `.git` (a folder, or a file for git worktrees and submodules). Never inspect the home folder or the filesystem root (P7). None found → `null`.
2. Between `cwd` and the git top-level (inclusive), the first folder whose `package.json` is an Angular project wins.
3. Otherwise the nearest folder with a `package.json` in that range wins.
4. Otherwise the git top-level.

```ts
export function repoRoot(cwd: string, home: string = homedir()): string | null;
```

`projectRoot` is removed; its callers move to `repoRoot`.

- [ ] Tests:
  - a Python repo (`.git/`, `pyproject.toml`, no `package.json`) → git top-level
  - a subfolder of that repo → git top-level
  - a folder with `package.json` but no `.git` anywhere above → `null`
  - no `.git` and no `package.json` → `null`
  - `.git` as a file (worktree) → that folder
  - Nx layout: Angular root above `apps/web/package.json` → Angular root (existing v1 case, now bounded by git)
  - a `package.json` above the git top-level is ignored
  - `cwd` equal to the home folder, and home containing `.git` → `null`
  - trailing slashes, as in v1
- [ ] Implement, run `pnpm test tests/context`, commit: `feat(context): resolve repos by git root for any tech stack`

### Task 2: Paths

**Files:** modify `src/config/paths.ts`, `tests/config/paths.test.ts`.

```ts
export const statePath = (env?: Env) => join(ngcoachHome(env), 'state.db');
export const repoDataDir = (repo: string) => join(repo, '.ngcoach', 'data');
export const repoDbPath = (repo: string) => join(repoDataDir(repo), 'ngcoach.db');
export const isInitialized = (repo: string) => existsSync(repoDbPath(repo));
```

Remove `dbPath`. `NGCOACH_HOME` still moves the machine-level folder.

- [ ] Tests, implement, commit: `feat(config): per-repo data paths and machine state path`

### Task 3: Redaction

**Files:** create `src/redact/{patterns,env-values,redact,index}.ts` and `tests/redact/*.test.ts`.

```ts
export interface RedactOptions { envValues?: string[] }
export function redact(text: string, opts?: RedactOptions): { text: string; count: number };
export function redactEvent(e: PromptEvent, opts?: RedactOptions): PromptEvent; // text and followUps
export function envValues(repo: string): string[];
```

Each match is replaced with `[REDACTED]`. For key/value pairs and URLs only the secret part is replaced, so `password=hunter2` becomes `password=[REDACTED]` and `postgres://app:pw@db` becomes `postgres://app:[REDACTED]@db`.

Detectors (in `patterns.ts`, one entry per detector with a name, so tests can list them):

| Detector | Pattern (sketch) |
|---|---|
| Private key block | `-----BEGIN [A-Z ]*PRIVATE KEY-----` … `-----END [A-Z ]*PRIVATE KEY-----` (whole block) |
| AWS access key id | `\b(AKIA\|ASIA)[0-9A-Z]{16}\b` |
| GitHub tokens | `\bgh[pousr]_[A-Za-z0-9]{36,}\b`, `\bgithub_pat_[A-Za-z0-9_]{22,}\b` |
| npm token | `\bnpm_[A-Za-z0-9]{36}\b` |
| Slack token | `\bxox[abprs]-[A-Za-z0-9-]{10,}` |
| Anthropic key | `\bsk-ant-[A-Za-z0-9_-]{20,}` |
| OpenAI-style key | `\bsk-(proj-)?[A-Za-z0-9_-]{20,}` |
| Google API key | `\bAIza[0-9A-Za-z_-]{35}\b` |
| Stripe key | `\b(sk\|rk\|pk)_(live\|test)_[0-9A-Za-z]{16,}\b` |
| JWT | `\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+` |
| Bearer token | `Bearer\s+[A-Za-z0-9._~+/-]+=*` → `Bearer [REDACTED]` |
| Credentials in URLs | `scheme://user:SECRET@host` → secret only |
| Secret-looking key/value | key matching `password\|passwd\|pwd\|secret\|token\|api[_-]?key\|access[_-]?key\|private[_-]?key\|client[_-]?secret\|auth`, then `=`, `:` or `": "`, then the value → value only |
| `.env` values | any literal value from the repo's `.env*` files that is 8+ characters long |
| High entropy | a run of 24+ characters from `[A-Za-z0-9+/_=-]` that mixes letters and digits and has Shannon entropy > 4.0 bits per character |

`envValues(repo)` reads `.env` and `.env.*` in the repo root, parses `KEY=VALUE` lines (with optional `export ` and quotes), and returns values of 8+ characters. Shorter values such as `true` or `3000` would remove ordinary words.

Known limits, to put in the README: hex-only secrets of any length fall under the entropy threshold, and secrets split across lines aren't found.

- [ ] Tests (table-driven): one positive example per detector, asserting the exact output; negatives that must stay unchanged: a 40-character git SHA, a file path, a URL without credentials, an Angular selector, `password` alone with no value, `token = inject(Token)` in a code snippet (the key/value rule only fires when the value isn't an identifier call; add this case to the regex and test it); `.env` values; `count` is correct; text with several secrets.
- [ ] Implement, commit: `feat(redact): replace secrets with [REDACTED] before storage`

### Task 4: Per-repo store

**Files:** modify `src/store/db.ts`, `src/store/index.ts`, `tests/store/db.test.ts`.

Changes to `Store`:
- On open: `pragma journal_mode = wal; pragma secure_delete = on; pragma foreign_keys = on; pragma busy_timeout = 5000;`. `secure_delete` overwrites deleted rows, so deleted prompts don't stay readable in free pages.
- Remove `checkpoints` and `adapter_stats` (they move to `StateStore`). No migration: there are no v1 users (spec §2).
- New table `deleted (id text primary key, deleted_at text not null)`.
- `insertEvent` skips any id in `deleted`.
- `replaceSource(source, entries)` unchanged apart from the skip.
- `deleteEvents(ids: string[], now: Date): number` deletes events and findings and records the ids in `deleted`, all in one transaction.
- `deleteAll(now: Date): number`: the same for every event.
- `resolveId(prefix: string): string[]` returns ids starting with `prefix`.
- `clear()` removes events and findings but keeps `deleted` (used by `scan --rebuild`).
- `EventFilter.repo` is removed (one repo per database). `agent` and `since` stay.

- [ ] Tests: WAL is on for a file database; a deleted id is skipped by `saveEvent` and `replaceSource`; `deleteEvents` removes findings too; `deleteAll` returns the count; `clear` keeps `deleted`; `resolveId` with 0, 1 and 2 matches; existing tests updated.
- [ ] Implement, commit: `feat(store): per-repo store with deleted ids, WAL and secure delete`

### Task 5: Machine-level state

**Files:** create `src/store/state.ts`, `tests/store/state.test.ts`.

```ts
export class StateStore {
  constructor(path: string);
  getCheckpoint(source: string): number | null;
  setCheckpoint(source: string, adapter: AgentId, mtimeMs: number): void;
  reposForSource(source: string): string[];
  setReposForSource(source: string, repos: string[]): void;   // every repo, initialized or not (P3)
  sourcesForRepo(repo: string): string[];
  resetCheckpointsForRepo(repo: string): number;               // used by init (P3)
  setAdapterStats(s: AdapterStats): void;
  listAdapterStats(): AdapterStats[];
  clearCheckpoints(): void;
  close(): void;
}
```

Tables: `checkpoints(source pk, adapter, mtime_ms)`, `source_repos(source, repo, primary key(source, repo))`, `adapter_stats` (as in v1). The schema has no column for prompt text; a test asserts this so it stays that way.

- [ ] Tests, implement, commit: `feat(store): machine-level scan state without prompt text`

### Task 6: Scan routes events to repo databases

**Files:** modify `src/pipeline/scan.ts`, `tests/pipeline/scan.test.ts`.

New options:

```ts
export interface ScanOptions {
  state: StateStore;
  openRepo: (repo: string) => Store | null;     // null when the repo is not initialized (P1)
  adapters: Adapter[];
  home: string;
  rebuild?: boolean;
  root?: (cwd: string) => string | null;        // default repoRoot
  profile?: (repo: string) => ProjectProfile;
  envValues?: (repo: string) => string[];
  mtime?: (source: string) => number;
  now?: () => Date;
}
```

For each source whose change time differs from its checkpoint:
1. Read it and build events (unchanged).
2. Resolve each event's repo with `root`. Events with no repo are dropped (spec: prompts outside a repo are not captured).
3. Record every repo this source fed with `state.setReposForSource`.
4. For each initialized repo among (repos in this read) ∪ (repos this source fed last time): redact the events with that repo's `.env` values (a redaction error drops that event and counts it as skipped), run the rules on the redacted event, then call `store.replaceSource(source, entriesForThatRepo)`. Including last time's repos makes sure a repo that no longer gets prompts from this source is cleared of them.
5. Set the checkpoint.

`AdapterStats` gains `outsideRepo` and `notInitialized` counts; `scan` prints them.

`rebuild`: `state.clearCheckpoints()` and `clear()` on every initialized repo listed in `source_repos`. The `deleted` tables are kept, so deleted prompts stay deleted.

Stores opened by `openRepo` are cached for the scan and closed at the end.

- [ ] Tests:
  - events go to the right repo database when one log has prompts for two repos
  - a repo that isn't initialized gets nothing, and no `.ngcoach` folder is created there
  - prompts outside any git repo are dropped and counted
  - a secret in a prompt is stored as `[REDACTED]`, and rule evidence doesn't contain it
  - an `.env` value in a prompt is redacted
  - a deleted prompt is not brought back by a re-scan or by `--rebuild`
  - after `resetCheckpointsForRepo`, the next scan imports older prompts for that repo (P3)
  - existing scan tests updated
- [ ] Implement, commit: `feat(scan): store prompts in their repo's database, redacted`

### Task 7: `ngcoach init`

**Files:** create `src/cli/init.ts`; modify `src/cli/main.ts`; tests in `tests/cli/init.test.ts`.

`ngcoach init [--repo <path>] [--no-history]`:
1. `repoRoot(path ?? cwd)`. If `null`: print `Not inside a git repository. ngcoach only captures prompts in git repos.` and exit 1.
2. Create `.ngcoach/data/` and the database.
3. Add `.ngcoach/data/` on its own line to the repo's `.gitignore`, creating the file if needed. Do nothing if a line already covers it (`.ngcoach/data/`, `.ngcoach/data`, `.ngcoach/`, `.ngcoach`).
4. Unless `--no-history`: `state.resetCheckpointsForRepo(repo)` so the next `scan` imports earlier prompts.
5. Print the repo path, the database path, whether `.gitignore` changed, and `Run \`ngcoach scan\` to import prompts.`
6. Running `init` twice is fine and says it was already set up.

`main` gains a `cwd` parameter (default `process.cwd()`) so tests don't depend on the process's folder.

- [ ] Tests: fresh git repo; already initialized; existing `.gitignore` with and without a covering line; outside git → exit 1; `--no-history`; `--repo` pointing at a subfolder resolves to the repo.
- [ ] Implement, commit: `feat(cli): ngcoach init`

### Task 8: Report and doctor per repo

**Files:** modify `src/cli/main.ts`, `src/report/render.ts`, `tests/cli/main.test.ts`, `tests/report/render.test.ts`.

- `scan` opens `StateStore(statePath(env))` and passes `openRepo = (repo) => isInitialized(repo) ? new Store(repoDbPath(repo)) : null`.
- `report`: repo is `repoRoot(values.repo ?? cwd)`. If null or not initialized: print `ngcoach is not set up in <path>. Run \`ngcoach init\` there first.` and exit 1. Otherwise read that repo's database. `--agent`, `--since`, `--limit`, `--json` and `--html` are unchanged.
- Text and HTML reports show the first 8 characters of each prompt's id (`id 3fa9c2e1`). JSON already includes the full id.
- `doctor`: prints the state path, the agent home, and for the current repo: initialized or not, database path, stored and deleted prompt counts. Then the adapter lines from `StateStore` (as in v1, plus the new counts).
- `USAGE` lists `init` and `delete`.

- [ ] Tests: the end-to-end test now builds a temp git repo from the `ng20-standalone` fixture, runs `init`, `scan`, `report`; report outside an initialized repo; report with `--repo`; doctor in and outside a repo; short ids appear.
- [ ] Implement, commit: `feat(cli): per-repo report and doctor`

### Task 9: `ngcoach delete`

**Files:** create `src/cli/delete.ts`; modify `src/cli/main.ts`; tests in `tests/cli/delete.test.ts`.

`ngcoach delete <id-or-prefix>... [--repo <path>]` and `ngcoach delete --all [--yes] [--repo <path>]`:
- Each prefix must be at least 6 characters and match exactly one prompt; otherwise print which ones matched none or several, delete nothing, exit 2.
- `--all` without `--yes`: print `This would permanently delete N prompts from <repo>. Re-run with --yes to confirm.` and exit 0 without deleting (P6).
- On success print how many prompts were deleted and that they won't be imported again.
- The same "not set up" handling as `report`.

- [ ] Tests: delete one by full id and by prefix; too-short prefix; ambiguous prefix; unknown id; several ids where one is bad deletes nothing; `--all` with and without `--yes`; a deleted prompt stays gone after `scan` and `scan --rebuild`.
- [ ] Implement, commit: `feat(cli): ngcoach delete`

### Task 10: Docs and full check

**Files:** `README.md`, `docs/superpowers/specs/2026-12-09-ngcoach-v2-design.md` (only to fix anything found to be wrong).

- README: new "Set up a repo" section (`ngcoach init`); data now lives in `<repo>/.ngcoach/data/` plus `~/.ngcoach/state.db` (no prompt text); "What gets redacted" with the detector list and known limits; "Deleting prompts"; any tech stack, Angular rules only in Angular projects; updated `report` options (no repo filter, `--repo` picks the repo); updated "Where data lives" table and exit codes.
- [ ] `pnpm typecheck && pnpm test && pnpm build` all pass.
- [ ] Manual check in a temp git repo: `node dist/bin.js init`, `scan`, `report`, `delete <id>`, `scan --rebuild`, `report` again shows the prompt is still gone; `.gitignore` contains `.ngcoach/data/`; `sqlite3 .ngcoach/data/ngcoach.db "select text from events"` shows `[REDACTED]` where a planted fake secret was.
- [ ] Commit: `docs: per-repo setup, redaction and deleting`
