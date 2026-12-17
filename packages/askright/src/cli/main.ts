import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { agentHome, isInitialized, repoDbPath, statePath } from '../config/paths.js';
import type { AgentId } from '../core/index.js';
import { ADAPTERS } from '../ingest/index.js';
import { scan } from '../pipeline/scan.js';
import { rankEvents, renderHtml, renderJson, renderText } from '../report/index.js';
import { StateStore, Store } from '../store/index.js';
import { cmdDashboard } from './dashboard.js';
import { cmdDelete } from './delete.js';
import { cmdDigest } from './digest.js';
import { cmdHook } from './hook.js';
import { cmdHints } from './hints.js';
import { cmdPrivacy } from './privacy.js';
import { cmdReview } from './review.js';
import { cmdSkills } from './skills.js';
import { cmdSuggest } from './suggest.js';
import { digestExtras } from '../suggest/extras.js';
import { cmdInit } from './init.js';
import { parseSince } from '../util/since.js';
import { openRepoStore, plural, targetRepo, UsageError, type Env, type Write } from './shared.js';

const USAGE = `Usage: askright <command> [options]

Commands:
  init [options]          Set up askright in this repo
    --repo <path>         Set up another repo
    --no-history          Don't import prompts from before setup
    --team <url>          Use a team server (writes .askright/team.json and
                          .claude/settings.json for you to commit)
  scan [--rebuild]        Import prompts from Claude Code, Copilot CLI, Grok Build desktop and Codex
                          into the repos where askright is set up
  report [options]        Show this repo's prompts most worth improving
    --repo <path>         Report on another repo
    --agent <id>          claude-code | copilot | cursor (Grok Build) | codex
    --since <when>        ISO date or relative days, e.g. 7d
    --limit <n>           Number of prompts (default 10)
    --json                Machine-readable output
    --html <file>         Write a self-contained HTML report
  delete <id>...          Permanently delete prompts (ids from report; 6+ characters)
  delete --all [--yes]    Permanently delete every prompt in this repo
    --repo <path>         Delete from another repo
  dashboard [options]     Open this repo's dashboard in your browser (127.0.0.1 only)
    --port <n>            Port (default 4517, or the next free one)
    --no-open             Print the URL without opening a browser
  digest [options]        Summary of the last 24 hours
    --since <when>        Window, e.g. 24h, 7d or an ISO date
    --json                Machine-readable output
  review export|save      Used by /askright:review in Claude Code
  skills [options]        Find long prompts you keep writing; point to a skill that covers them or draft one
    --all                 Look across every repo where askright is set up
    --write <name|n>[:id] Write a draft SKILL.md for that group to .claude/skills/
    --personal            With --write: write to ~/.claude/skills/ instead
    --online              Also look for a public skill (sends only each group's top words)
    --json                Machine-readable output
  suggest                 Approve or reject AGENTS.md suggestions one by one
  suggest list|approve <n>|reject <n>
  login [--server <url>]  Sign in to this repo's team server with GitHub
  logout                  Sign out of the team server
  sync                    Send this repo's data to the team server now
  suggest --team          Team AGENTS.md suggestions; approving opens a pull request
  privacy [private|share] Show or set what you send to a team server (default private)
  hints [on|off]          Show or set a short hint in Claude Code when a prompt breaks a rule (default off)
  hook <user-prompt|stop> Used by the Claude Code plugin; reads the hook JSON on stdin
  doctor                  Check adapters and this repo's setup
  help                    Show this help
`;

const AGENTS: AgentId[] = ['claude-code', 'copilot', 'cursor', 'codex'];
function since(value: string | undefined, now: Date): string | undefined {
  if (value === undefined) return undefined;
  try {
    return parseSince(value, now);
  } catch (err) {
    throw new UsageError(`${(err as Error).message.replace('Invalid since', 'Invalid --since')}`);
  }
}

function cmdScan(args: string[], write: Write, env: Env): number {
  const { values } = parseArgs({ args, options: { rebuild: { type: 'boolean', default: false } } });
  const state = new StateStore(statePath(env));
  const stores: Store[] = [];
  const openRepo = (repo: string): Store | null => {
    if (!isInitialized(repo)) return null;
    const store = new Store(repoDbPath(repo));
    stores.push(store);
    return store;
  };
  try {
    const result = scan({ state, openRepo, adapters: ADAPTERS, home: agentHome(env), rebuild: values.rebuild });
    for (const a of result.adapters) {
      let line = `${a.adapter.padEnd(12)} ${plural(a.sources, 'source')}  ${plural(a.events, 'event')}  ${a.skipped} skipped`;
      if (a.notInitialized) line += `  ${a.notInitialized} in repos without askright init`;
      if (a.outsideRepo) line += `  ${a.outsideRepo} outside a git repo`;
      write(`${line}${a.error ? `  error: ${a.error}` : ''}\n`);
    }
    return result.adapters.some((a) => a.error) ? 1 : 0;
  } finally {
    for (const store of stores) store.close();
    state.close();
  }
}

function cmdReport(args: string[], write: Write, cwd: string): number {
  const { values } = parseArgs({
    args,
    options: {
      repo: { type: 'string' },
      agent: { type: 'string' },
      since: { type: 'string' },
      limit: { type: 'string' },
      json: { type: 'boolean', default: false },
      html: { type: 'string' },
    },
  });
  if (values.agent !== undefined && !AGENTS.includes(values.agent as AgentId)) {
    throw new UsageError(`Invalid --agent "${values.agent}". Use one of: ${AGENTS.join(', ')}.`);
  }
  if (values.json && values.html !== undefined) throw new UsageError('Use either --json or --html, not both.');
  const limit = values.limit === undefined ? 10 : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError(`Invalid --limit "${values.limit}".`);
  const sinceIso = since(values.since, new Date());

  const opened = openRepoStore(values.repo, cwd, write);
  if (!opened) return 1;
  const { store } = opened;
  try {
    const events = store.listEvents({ agent: values.agent as AgentId | undefined, since: sinceIso });
    const ranked = rankEvents(events, limit);
    const filtered = events.length === 0 && store.countEvents() > 0;
    if (values.html) {
      writeFileSync(values.html, renderHtml(ranked, { filtered, rewrites: store.rewrites() }));
      write(`Wrote ${values.html}\n`);
    } else if (values.json) {
      write(`${renderJson(ranked)}\n`);
    } else {
      write(renderText(ranked, { filtered, rewrites: store.rewrites() }));
    }
    return 0;
  } finally {
    store.close();
  }
}

function cmdDoctor(write: Write, env: Env, cwd: string): number {
  let healthy = true;
  write(`state: ${statePath(env)}\nagent home: ${agentHome(env)}\n`);

  const { path, repo } = targetRepo(undefined, cwd);
  if (repo === null) {
    write(`repo: ${path} is not inside a git repository\n\n`);
  } else if (!isInitialized(repo)) {
    write(`repo: ${repo} (not set up; run \`askright init\`)\n\n`);
  } else {
    const store = new Store(repoDbPath(repo));
    try {
      write(
        `repo: ${repo}\ndatabase: ${repoDbPath(repo)}  ${plural(store.countEvents(), 'stored prompt')}  ${plural(store.countDeleted(), 'deleted prompt')}\n\n`,
      );
    } finally {
      store.close();
    }
  }

  const state = new StateStore(statePath(env));
  try {
    const stats = new Map(state.listAdapterStats().map((s) => [s.adapter, s]));
    for (const adapter of ADAPTERS) {
      let status: string;
      try {
        status = `ok  ${plural(adapter.discover(agentHome(env)).length, 'source')}`;
      } catch (err) {
        healthy = false;
        status = `error  ${err instanceof Error ? err.message : String(err)}`;
      }
      const last = stats.get(adapter.id);
      const lastScan = last ? `last scan ${last.scannedAt}, ${plural(last.events, 'event')} imported` : 'never scanned';
      write(`${adapter.id.padEnd(12)} ${status}  ${lastScan}\n`);
      if (last?.error) {
        healthy = false;
        write(`${''.padEnd(12)} last error: ${last.error}\n`);
      }
    }
  } finally {
    state.close();
  }
  return healthy ? 0 : 1;
}

export function main(
  argv: string[],
  write: Write = (s) => void process.stdout.write(s),
  env: Env = process.env,
  cwd: string = process.cwd(),
  readStdin: () => string = () => readFileSync(0, 'utf8'),
): number {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'init':
        return cmdInit(rest, write, env, cwd);
      case 'scan':
        return cmdScan(rest, write, env);
      case 'report':
        return cmdReport(rest, write, cwd);
      case 'delete':
        return cmdDelete(rest, write, cwd);
      case 'dashboard':
        return cmdDashboard(rest, write, env, cwd);
      case 'digest':
        return cmdDigest(rest, write, cwd, digestExtras);
      case 'review':
        return cmdReview(rest, write, cwd, readStdin);
      case 'suggest':
        return cmdSuggest(rest, write, cwd);
      case 'skills':
        return cmdSkills(rest, write, env, cwd);
      case 'privacy':
        return cmdPrivacy(rest, write, cwd);
      case 'hints':
        return cmdHints(rest, write, cwd);
      case 'hook':
        return cmdHook(rest, write, env, readStdin);
      case 'doctor':
        return cmdDoctor(write, env, cwd);
      case 'help':
      case '--help':
      case '-h':
        write(USAGE);
        return 0;
      default:
        write(command ? `Unknown command "${command}".\n\n${USAGE}` : USAGE);
        return 2;
    }
  } catch (err) {
    return handleError(err, write);
  }
}

/** Usage errors print the usage (exit 2); filesystem and SQLite errors print briefly (exit 1); anything else is a bug. */
export function handleError(err: unknown, write: Write): number {
  if (err instanceof UsageError || (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
    write(`${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (err instanceof Error && typeof (err as { code?: unknown }).code === 'string') {
    write(`askright: ${err.message.split('\n')[0]}\n`);
    return 1;
  }
  throw err;
}
