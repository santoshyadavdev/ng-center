import { readTeamConfig } from '../team/config.js';
import { startBackgroundSync } from '../team/sync.js';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInitialized, repoDataDir, repoDbPath, statePath } from '../config/paths.js';
import { readLocalSettings, updateLocalSettings, type SharingMode } from '../config/local.js';
import { buildProfile, EMPTY_PROFILE, repoRoot } from '../context/index.js';
import { stableId, type PromptEvent } from '../core/index.js';
import { claudeCode } from '../ingest/claude-code.js';
import { cleanText, isNoise } from '../ingest/clean.js';
import { scan } from '../pipeline/scan.js';
import { envValues, redactEvent } from '../redact/index.js';
import { ruleById, runRules } from '../rules/index.js';
import type { Finding } from '../core/index.js';
import { StateStore, Store } from '../store/index.js';

/** Fields Claude Code sends on stdin to `UserPromptSubmit` and `Stop` hooks. Unknown fields are ignored. */
export interface HookInput {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  prompt?: string;
}

export interface HookResult {
  /** JSON to print on stdout, or null to print nothing. */
  stdout: string | null;
}

export type Env = Record<string, string | undefined>;

const NOTHING: HookResult = { stdout: null };

/** At most this many findings in one live hint, so it stays a glance. */
const MAX_HINTS = 2;

/** The live hint for a prompt's `warn` findings, or null when there is nothing worth interrupting for. */
export function hintText(findings: Finding[]): string | null {
  const warns = findings.filter((f) => f.severity === 'warn').slice(0, MAX_HINTS);
  if (warns.length === 0) return null;
  const lines = warns.map((f) => {
    const guidance = ruleById(f.ruleId)?.guidance;
    return `- ${f.message}${guidance ? ` ${guidance}` : ''}`;
  });
  return ['askright: this prompt could be clearer next time.', ...lines, 'Turn these off: askright hints off'].join('\n');
}

export function noticeText(repo: string, mode: SharingMode = 'private'): string {
  const team = readTeamConfig(repo);
  const sharing = mode === 'share';
  return [
    `askright is capturing your prompts in ${repo}.`,
    'They are stored in .askright/data/ in this repo (git-ignored), with secrets replaced by [REDACTED].',
    team
      ? `Team mode is on (${team.server}). ` +
        (sharing
          ? 'You are in sharing mode: summaries and your redacted prompt text, with names removed, are sent after `askright login`. Stop sharing: askright privacy private.'
          : 'You are in private mode: only summaries (scores, counts) are sent, after `askright login`. Share redacted prompt text with names removed: askright privacy share.')
      : 'Team mode is off: nothing leaves your machine. ' +
        (sharing
          ? 'You are in sharing mode: if the repo later uses a team server, your redacted prompt text, with names removed, will be sent. Stop sharing: askright privacy private.'
          : 'If the repo later uses a team server, you start in private mode: summaries only. Share prompt text with names removed: askright privacy share.'),
    'Delete prompts: askright delete. See them: askright report.',
  ].join('\n');
}

function logError(repo: string, err: unknown): void {
  try {
    const line = `${new Date().toISOString()} ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`;
    appendFileSync(join(repoDataDir(repo), 'hook.log'), line);
  } catch {
    // Never let logging break the developer's prompt.
  }
}

/** The repo for a hook call, or null when askright should stay silent (outside git, or not set up). */
function hookRepo(input: HookInput): string | null {
  if (!input.cwd) return null;
  const repo = repoRoot(input.cwd);
  return repo !== null && isInitialized(repo) ? repo : null;
}

/**
 * `UserPromptSubmit`: store the prompt right away as a pending event, redacted, and show the
 * first-capture notice once per repo. Never blocks the prompt and never throws.
 */
export function onUserPrompt(input: HookInput, now: Date = new Date()): HookResult {
  let repo: string | null = null;
  try {
    repo = hookRepo(input);
    if (!repo || !input.session_id || !input.transcript_path || input.prompt === undefined) return NOTHING;

    const text = cleanText(input.prompt);
    let findings: Finding[] = [];
    const store = new Store(repoDbPath(repo));
    try {
      const since = store.importSince();
      const timestamp = now.toISOString();
      if (!isNoise(text) && (since === null || timestamp >= since)) {
        const raw: PromptEvent = {
          id: stableId('claude-code', input.session_id, 'pending', timestamp, text),
          agent: 'claude-code',
          sessionId: input.session_id,
          timestamp,
          repo,
          text,
          followUps: [],
          outcome: 'pending',
        };
        const event = redactEvent(raw, { envValues: envValues(repo) });
        let profile = EMPTY_PROFILE;
        try {
          profile = buildProfile(repo);
        } catch {
          // Generic rules still apply.
        }
        findings = runRules(event, profile);
        store.saveEvent(event, findings, input.transcript_path);
      }
    } finally {
      store.close();
    }

    let settings = readLocalSettings(repo);
    const messages: string[] = [];
    if (!settings.noticeShown) {
      settings = updateLocalSettings(repo, { noticeShown: true });
      messages.push(noticeText(repo, settings.mode));
    }
    const hint = settings.hints ? hintText(findings) : null;
    if (hint) messages.push(hint);
    // systemMessage is shown to the developer only; the prompt sent to Claude is unchanged.
    return messages.length ? { stdout: JSON.stringify({ systemMessage: messages.join('\n\n') }) } : NOTHING;
  } catch (err) {
    if (repo) logError(repo, err);
    return NOTHING;
  }
}

/**
 * `Stop`: re-read this session's log with the same code `scan` uses. Pending events from this session are
 * replaced by complete ones with follow-ups and an outcome. Never throws.
 */
export function onStop(input: HookInput, env: Env = process.env): HookResult {
  let repo: string | null = null;
  try {
    repo = hookRepo(input);
    const transcript = input.transcript_path;
    if (!repo || !transcript) return NOTHING;
    const state = new StateStore(statePath(env));
    const stores: Store[] = [];
    try {
      const result = scan({
        state,
        openRepo: (r) => {
          if (!isInitialized(r)) return null;
          const store = new Store(repoDbPath(r));
          stores.push(store);
          return store;
        },
        adapters: [{ ...claudeCode, discover: () => [transcript] }],
        home: '',
        recordStats: false,
      });
      // scan reports per-source problems (missing or unreadable transcript) instead of throwing.
      for (const a of result.adapters) if (a.error) logError(repo, new Error(`Stop: ${a.error}`));
    } finally {
      for (const s of stores) s.close();
      state.close();
    }
    startBackgroundSync(repo, env);
  } catch (err) {
    if (repo) logError(repo, err);
  }
  return NOTHING;
}
