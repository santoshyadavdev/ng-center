import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AgentId, Finding, Outcome, PromptEvent, PromptUsage, Severity, TokenUsage } from '../core/index.js';

export interface StoredEvent extends PromptEvent {
  findings: Finding[];
}

export interface SourceEntry {
  event: PromptEvent;
  findings: Finding[];
}

export type SuggestionSource = 'review' | 'rule';
export type SuggestionStatus = 'pending' | 'approved' | 'rejected';

export interface Suggestion {
  id: number;
  line: string;
  reason: string;
  source: SuggestionSource;
  ruleId: string | null;
  status: SuggestionStatus;
  createdAt: string;
  decidedAt: string | null;
}

/** The form a suggestion line is stored and compared in: no list marker, single spaces, trimmed. */
export const cleanLine = (line: string) => line.replace(/^\s*[-*+]\s+/, '').trim().replace(/\s+/g, ' ');

export interface EventFilter {
  agent?: AgentId;
  /** Full-text search over prompt and follow-up text; the last word matches as a prefix. */
  q?: string;
  since?: string;
  /** Only prompts read from this source (a log file or database). */
  source?: string;
}

const SCHEMA = `
  create table if not exists events (
    id text primary key,
    agent text not null,
    session_id text not null,
    timestamp text not null,
    repo text,
    text text not null,
    follow_ups text not null,
    outcome text not null,
    source text,
    interruptions integer not null default 0,
    usage text
  );
  create table if not exists findings (
    event_id text not null references events(id) on delete cascade,
    rule_id text not null,
    severity text not null,
    message text not null,
    evidence text not null
  );
  create index if not exists findings_event on findings(event_id);
  create index if not exists events_source on events(source);
  create table if not exists deleted (id text primary key, deleted_at text not null);
  create table if not exists deleted_pending (source text not null, text text not null, primary key (source, text));
  create table if not exists meta (key text primary key, value text not null);
  create table if not exists synced (id text primary key, hash text not null);
  create table if not exists reviews (id integer primary key, created_at text not null, summary text not null);
  create table if not exists hints (id integer primary key, review_id integer not null references reviews(id) on delete cascade,
    created_at text not null, text text not null, prompt_ids text not null);
  -- A better way to write a prompt, from the latest review that suggested one. Kept across 'scan --rebuild' (prompt
  -- ids are stable) and removed with the prompt or its review. prompt_text is the prompt it was written for: it is
  -- only shown while the prompt with that id still has that text.
  create table if not exists rewrites (prompt_id text primary key, review_id integer not null references reviews(id) on delete cascade,
    text text not null, created_at text not null, prompt_text text not null);
  create table if not exists suggestions (id integer primary key, line text not null, reason text not null,
    source text not null, rule_id text, status text not null, created_at text not null, decided_at text);
  create unique index if not exists suggestions_line on suggestions(lower(line));
  create virtual table if not exists events_fts using fts5(text, follow_ups, content='events', content_rowid='rowid');
  create trigger if not exists events_fts_insert after insert on events begin
    insert into events_fts(rowid, text, follow_ups) values (new.rowid, new.text, new.follow_ups);
  end;
  create trigger if not exists events_fts_delete after delete on events begin
    insert into events_fts(events_fts, rowid, text, follow_ups) values ('delete', old.rowid, old.text, old.follow_ups);
  end;
  create trigger if not exists events_fts_update after update on events begin
    insert into events_fts(events_fts, rowid, text, follow_ups) values ('delete', old.rowid, old.text, old.follow_ups);
    insert into events_fts(rowid, text, follow_ups) values (new.rowid, new.text, new.follow_ups);
  end;
  -- 'rev' counts changes to stored prompts. Team sync sends when it differs from the revision last sent.
  create trigger if not exists events_rev_insert after insert on events begin
    insert into meta (key, value) values ('rev', '1') on conflict(key) do update set value = cast(value as integer) + 1;
  end;
  create trigger if not exists events_rev_update after update on events begin
    insert into meta (key, value) values ('rev', '1') on conflict(key) do update set value = cast(value as integer) + 1;
  end;
  create trigger if not exists events_rev_delete after delete on events begin
    insert into meta (key, value) values ('rev', '1') on conflict(key) do update set value = cast(value as integer) + 1;
  end;
`;

interface EventRow {
  id: string;
  agent: AgentId;
  session_id: string;
  timestamp: string;
  repo: string | null;
  text: string;
  follow_ups: string;
  outcome: Outcome;
  interruptions: number;
  usage: string | null;
}

/** Stored usage JSON, keeping only the token counts (rows written by a pre-release build also carry a cost). */
function readUsage(json: string): PromptUsage {
  const raw = JSON.parse(json) as Record<'first' | 'corrections', Partial<TokenUsage> | undefined>;
  const pick = (u: Partial<TokenUsage> | undefined): TokenUsage => ({
    input: u?.input ?? 0,
    output: u?.output ?? 0,
    cacheWrite: u?.cacheWrite ?? 0,
    cacheRead: u?.cacheRead ?? 0,
  });
  return { first: pick(raw.first), corrections: pick(raw.corrections) };
}

/** Turn free text into a safe FTS5 query: each word quoted, the last one as a prefix. Null for no words. */
export function ftsQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}_]+/gu);
  if (!words) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' ');
}

function whereClause(filter: EventFilter): { where: string; args: string[] } {
  const where: string[] = [];
  const args: string[] = [];
  if (filter.agent) (where.push('agent = ?'), args.push(filter.agent));
  if (filter.source) (where.push('source = ?'), args.push(filter.source));
  if (filter.since) (where.push('timestamp >= ?'), args.push(filter.since));
  const match = filter.q === undefined ? null : ftsQuery(filter.q);
  if (match !== null) (where.push('rowid in (select rowid from events_fts where events_fts match ?)'), args.push(match));
  return { where: where.length ? `where ${where.join(' and ')}` : '', args };
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // WAL lets hooks, scans and the dashboard use the database at the same time. secure_delete overwrites
    // deleted rows so deleted prompts do not stay readable in free pages.
    this.db.exec('pragma journal_mode = wal; pragma secure_delete = on; pragma foreign_keys = on; pragma busy_timeout = 5000;');
    // One transaction: tables, the search index and its triggers appear together, or not at all.
    this.tx(() => {
      const hadIndex = this.db.prepare("select 1 from sqlite_master where name = 'events_fts'").get() !== undefined;
      this.db.exec(SCHEMA);
      // Databases from before interruptions were counted. `scan --rebuild` fills the count in for older prompts.
      const columns = this.db.prepare('pragma table_info(events)').all() as Array<{ name: string }>;
      if (!columns.some((c) => c.name === 'interruptions')) {
        this.db.exec('alter table events add column interruptions integer not null default 0');
      }
      // Databases from before token usage was recorded. Scans fill it in as session logs are read again.
      if (!columns.some((c) => c.name === 'usage')) this.db.exec('alter table events add column usage text');
      // A rewrites table from a pre-release build, without prompt_text: its rows can't be checked, so start over.
      const rewriteColumns = this.db.prepare('pragma table_info(rewrites)').all() as Array<{ name: string }>;
      if (!rewriteColumns.some((c) => c.name === 'prompt_text')) {
        this.db.exec(`drop table rewrites; create table rewrites (prompt_id text primary key,
          review_id integer not null references reviews(id) on delete cascade, text text not null, created_at text not null,
          prompt_text text not null);`);
      }
      // askright used to have Angular-only `ng/*` rules. They are gone: drop their findings and the AGENTS.md lines
      // they suggested that were never decided. Approved and rejected lines stay as the record of a decision.
      // Deleting findings fires no events trigger, so bump the revision itself: team sync then sends the prompts again
      // without the old findings.
      const ngFindings = this.db.prepare("delete from findings where rule_id like 'ng/%'").run().changes;
      const ngSuggestions = this.db.prepare("delete from suggestions where rule_id like 'ng/%' and status = 'pending'").run().changes;
      if (Number(ngFindings) + Number(ngSuggestions) > 0) this.markChanged();
      // Rewrites of deleted prompts, left by an askright version that deleted prompts without knowing about rewrites.
      this.db.exec('delete from rewrites where prompt_id in (select id from deleted)');
      // A database from before search existed: index the prompts it already holds.
      if (!hadIndex) this.db.exec("insert into events_fts(events_fts) values ('rebuild')");
      // FTS5 keeps deleted terms in its index until a merge unless secure-delete is on (SQLite 3.44+).
      const secure = this.db.prepare("select v from events_fts_config where k = 'secure-delete'").get() as { v: number } | undefined;
      if (secure?.v !== 1) this.db.exec("insert into events_fts(events_fts, rank) values ('secure-delete', 1)");
    });
  }

  saveEvent(e: PromptEvent, findings: Finding[], source: string | null = null): void {
    this.tx(() => this.insertEvent(e, findings, source));
  }

  /** Replace everything previously stored for `source` (events and their findings) with `entries`. */
  replaceSource(source: string, entries: SourceEntry[]): void {
    this.tx(() => {
      this.db.prepare('delete from events where source = ?').run(source);
      for (const { event, findings } of entries) this.insertEvent(event, findings, source);
    });
  }

  /** The prompts stored from one source, with their findings. */
  sourceEntries(source: string): SourceEntry[] {
    return this.listEvents({ source }).map(({ findings, ...event }) => ({ event, findings }));
  }

  listEvents(filter: EventFilter = {}): StoredEvent[] {
    const { where, args } = whereClause(filter);
    const sql = `select * from events ${where} order by timestamp desc, id`;
    const rows = this.db.prepare(sql).all(...args) as unknown as EventRow[];
    const findingsStmt = this.db.prepare(
      'select rule_id, severity, message, evidence from findings where event_id = ? order by rowid',
    );
    return rows.map((r) => ({
      id: r.id,
      agent: r.agent,
      sessionId: r.session_id,
      timestamp: r.timestamp,
      repo: r.repo,
      text: r.text,
      followUps: JSON.parse(r.follow_ups) as string[],
      outcome: r.outcome,
      ...(r.interruptions > 0 ? { interruptions: r.interruptions } : {}),
      ...(r.usage ? { usage: readUsage(r.usage) } : {}),
      findings: (
        findingsStmt.all(r.id) as unknown as Array<{ rule_id: string; severity: Severity; message: string; evidence: string }>
      ).map((f) => ({ ruleId: f.rule_id, severity: f.severity, message: f.message, evidence: f.evidence })),
    }));
  }

  countEvents(filter: EventFilter = {}): number {
    const { where, args } = whereClause(filter);
    const row = this.db.prepare(`select count(*) as n from events ${where}`).get(...args) as { n: number };
    return row.n;
  }

  /** Ids of stored prompts that start with `prefix`. */
  resolveId(prefix: string): string[] {
    const rows = this.db
      .prepare("select id from events where substr(id, 1, length(?)) = ? order by id")
      .all(prefix, prefix) as unknown as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /** Delete prompts and remember their ids so no later scan imports them again. Returns how many were stored. */
  deleteEvents(ids: string[], now: Date = new Date()): number {
    let removed = 0;
    this.tx(() => {
      const del = this.db.prepare('delete from events where id = ?');
      const mark = this.db.prepare('insert or ignore into deleted (id, deleted_at) values (?, ?)');
      const find = this.db.prepare('select source, text, outcome from events where id = ?');
      const markPending = this.db.prepare('insert or ignore into deleted_pending (source, text) values (?, ?)');
      const dropHints = this.db.prepare('delete from hints where exists (select 1 from json_each(prompt_ids) where value = ?)');
      const dropRewrite = this.db.prepare('delete from rewrites where prompt_id = ?');
      for (const id of ids) {
        // A pending prompt (from the hook) gets a new id once its turn is complete. Remember it by source and
        // text, so the Stop hook and scan don't bring it back under that new id.
        const row = find.get(id) as { source: string | null; text: string; outcome: string } | undefined;
        if (row?.outcome === 'pending' && row.source) markPending.run(row.source, row.text);
        removed += Number(del.run(id).changes);
        mark.run(id, now.toISOString());
        // Review hints that point at this prompt may quote it.
        dropHints.run(id);
        dropRewrite.run(id);
      }
    });
    return removed;
  }

  deleteAll(now: Date = new Date()): number {
    const ids = (this.db.prepare('select id from events').all() as unknown as Array<{ id: string }>).map((r) => r.id);
    const removed = this.deleteEvents(ids, now);
    // Reviews and their pending suggestions are written from prompts and may quote them. Approved lines are in
    // AGENTS.md already; rejected ones are kept so the same wording is not suggested again.
    this.tx(() => this.db.exec("delete from reviews; delete from suggestions where source = 'review' and status = 'pending';"));
    return removed;
  }

  /** Prompts older than this ISO time are never stored (set by `askright init --no-history`); null imports everything. */
  importSince(): string | null {
    const row = this.db.prepare("select value from meta where key = 'import_since'").get() as { value: string } | undefined;
    return row ? row.value : null;
  }

  setImportSince(iso: string | null): void {
    if (iso === null) this.db.prepare("delete from meta where key = 'import_since'").run();
    else this.db.prepare("insert into meta (key, value) values ('import_since', ?) on conflict(key) do update set value = excluded.value").run(iso);
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('select value from meta where key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string | null): void {
    if (value === null) this.db.prepare('delete from meta where key = ?').run(key);
    else this.db.prepare('insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value').run(key, value);
  }

  /** How many times stored prompts have changed (insert, update, delete), plus `markChanged` calls. */
  changeRevision(): number {
    return Number(this.getMeta('rev') ?? 0);
  }

  /** Something other than a prompt changed that the team server must hear about (the privacy mode). */
  markChanged(): void {
    this.db.prepare("insert into meta (key, value) values ('rev', '1') on conflict(key) do update set value = cast(value as integer) + 1").run();
  }

  /** Ids of prompts deleted at or after `since` (all deleted ids for null). */
  deletedSince(since: string | null): string[] {
    const rows = (since === null ? this.db.prepare('select id from deleted').all() : this.db.prepare('select id from deleted where deleted_at >= ?').all(since)) as unknown as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /** Prompts sent to the team server, by id, with the hash of what was sent (team sync). */
  syncedHashes(): Map<string, string> {
    const rows = this.db.prepare('select id, hash from synced').all() as unknown as Array<{ id: string; hash: string }>;
    return new Map(rows.map((r) => [r.id, r.hash]));
  }

  /** After a successful sync: remember what the server now holds. */
  recordSynced(sent: Array<{ id: string; hash: string }>, removed: string[]): void {
    this.tx(() => {
      const up = this.db.prepare('insert into synced (id, hash) values (?, ?) on conflict(id) do update set hash = excluded.hash');
      for (const e of sent) up.run(e.id, e.hash);
      const del = this.db.prepare('delete from synced where id = ?');
      for (const id of removed) del.run(id);
    });
  }

  clearSynced(): void {
    this.db.prepare('delete from synced').run();
  }

  /** Time of the newest stored prompt, or null. */
  lastPromptAt(): string | null {
    const row = this.db.prepare('select max(timestamp) as t from events').get() as { t: string | null };
    return row.t;
  }

  countDeleted(): number {
    return (this.db.prepare('select count(*) as n from deleted').get() as { n: number }).n;
  }

  isDeleted(id: string): boolean {
    return this.db.prepare('select 1 from deleted where id = ?').get(id) !== undefined;
  }

  /** Remove all prompts so a rebuild can re-import them. Deleted ids are kept, so deleted prompts stay deleted. */
  clear(): void {
    this.db.exec('delete from findings; delete from events;');
  }

  /** Save one `/askright:review` result: its summary, hints and rewrites. Returns the review id. */
  saveReview(
    summary: string,
    hints: Array<{ text: string; promptIds: string[] }>,
    now: Date = new Date(),
    rewrites: Array<{ promptId: string; text: string }> = [],
  ): number {
    let id = 0;
    this.tx(() => {
      const at = now.toISOString();
      id = Number(this.db.prepare('insert into reviews (created_at, summary) values (?, ?)').run(at, summary).lastInsertRowid);
      const insert = this.db.prepare('insert into hints (review_id, created_at, text, prompt_ids) values (?, ?, ?, ?)');
      for (const h of hints) insert.run(id, at, h.text, JSON.stringify(h.promptIds));
      // A newer review's rewrite of the same prompt replaces the older one. Checked in this transaction: a prompt
      // deleted, or still pending (its id changes once its turn completes), since the review was written gets none.
      const prompt = this.db.prepare("select text from events where id = ? and outcome != 'pending'");
      const rewrite = this.db.prepare(
        `insert into rewrites (prompt_id, review_id, text, created_at, prompt_text) values (?, ?, ?, ?, ?)
         on conflict(prompt_id) do update set review_id = excluded.review_id, text = excluded.text,
           created_at = excluded.created_at, prompt_text = excluded.prompt_text`,
      );
      for (const r of rewrites) {
        const row = prompt.get(r.promptId) as { text: string } | undefined;
        if (row && !this.isDeleted(r.promptId)) rewrite.run(r.promptId, id, r.text, at, row.text);
      }
    });
    return id;
  }

  /**
   * Suggested rewrites by prompt id. Only for prompts that still have the text the rewrite was written for: a changed
   * log can put a different prompt under a reused id, and an old rewrite must not be shown as advice for it.
   */
  rewrites(): Map<string, string> {
    const rows = this.db
      .prepare('select r.prompt_id, r.text from rewrites r join events e on e.id = r.prompt_id and e.text = r.prompt_text')
      .all() as unknown as Array<{ prompt_id: string; text: string }>;
    return new Map(rows.map((r) => [r.prompt_id, r.text]));
  }

  /** How many rewrites a review stored. */
  rewriteCount(reviewId: number): number {
    return (this.db.prepare('select count(*) as n from rewrites where review_id = ?').get(reviewId) as { n: number }).n;
  }

  /** The hints of one review (by default the most recent one). */
  latestHints(limit = 10, reviewId?: number): Array<{ text: string; createdAt: string; promptIds: string[] }> {
    const rows = (
      reviewId === undefined
        ? this.db.prepare('select text, created_at, prompt_ids from hints where review_id = (select max(id) from reviews) order by id limit ?').all(limit)
        : this.db.prepare('select text, created_at, prompt_ids from hints where review_id = ? order by id limit ?').all(reviewId, limit)
    ) as unknown as Array<{ text: string; created_at: string; prompt_ids: string }>;
    return rows.map((r) => ({ text: r.text, createdAt: r.created_at, promptIds: JSON.parse(r.prompt_ids) as string[] }));
  }

  latestReview(): { id: number; createdAt: string; summary: string } | null {
    const row = this.db.prepare('select id, created_at, summary from reviews order by id desc limit 1').get() as
      | { id: number; created_at: string; summary: string }
      | undefined;
    return row ? { id: row.id, createdAt: row.created_at, summary: row.summary } : null;
  }

  /**
   * Add a pending AGENTS.md suggestion unless the same line was suggested before, ignoring case, list markers and
   * spacing (the line is stored in that cleaned form). Returns its id or null.
   */
  addSuggestion(s: { line: string; reason: string; source: SuggestionSource; ruleId?: string }, now: Date = new Date()): number | null {
    const result = this.db
      .prepare(
        `insert into suggestions (line, reason, source, rule_id, status, created_at) values (?, ?, ?, ?, 'pending', ?)
         on conflict do nothing`,
      )
      .run(cleanLine(s.line), s.reason, s.source, s.ruleId ?? null, now.toISOString());
    return result.changes ? Number(result.lastInsertRowid) : null;
  }

  listSuggestions(status?: SuggestionStatus): Suggestion[] {
    const sql = `select * from suggestions ${status ? 'where status = ?' : ''} order by id`;
    const rows = (status ? this.db.prepare(sql).all(status) : this.db.prepare(sql).all()) as unknown as Array<{
      id: number;
      line: string;
      reason: string;
      source: SuggestionSource;
      rule_id: string | null;
      status: SuggestionStatus;
      created_at: string;
      decided_at: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      line: r.line,
      reason: r.reason,
      source: r.source,
      ruleId: r.rule_id,
      status: r.status,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
    }));
  }

  getSuggestion(id: number): Suggestion | null {
    return this.listSuggestions().find((s) => s.id === id) ?? null;
  }

  /** Decide a pending suggestion. False if it was not pending (already decided, or gone). */
  decideSuggestion(id: number, status: 'approved' | 'rejected', now: Date = new Date()): boolean {
    return this.db.prepare("update suggestions set status = ?, decided_at = ? where id = ? and status = 'pending'").run(status, now.toISOString(), id).changes > 0;
  }

  /**
   * Run `fn` holding the database write lock. Other askright processes (CLI, dashboard, hooks) wait for it, so a
   * check followed by a file write and an update cannot interleave with another decision.
   */
  exclusive<T>(fn: () => T): T {
    let result!: T;
    this.tx(() => {
      result = fn();
    });
    return result;
  }

  close(): void {
    this.db.close();
  }

  private insertEvent(e: PromptEvent, findings: Finding[], source: string | null): void {
    if (this.isDeleted(e.id)) return;
    if (source && e.outcome !== 'pending') {
      const gone = this.db.prepare('delete from deleted_pending where source = ? and text = ?').run(source, e.text);
      if (gone.changes) {
        // The complete form of a prompt deleted while pending: delete it for good under its final id too.
        this.db.prepare('insert or ignore into deleted (id, deleted_at) values (?, ?)').run(e.id, new Date().toISOString());
        return;
      }
    }
    this.db
      .prepare(
        `insert into events (id, agent, session_id, timestamp, repo, text, follow_ups, outcome, source, interruptions, usage)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict(id) do update set agent = excluded.agent, session_id = excluded.session_id,
           timestamp = excluded.timestamp, repo = excluded.repo, text = excluded.text,
           follow_ups = excluded.follow_ups, outcome = excluded.outcome, source = excluded.source,
           interruptions = excluded.interruptions, usage = excluded.usage`,
      )
      .run(e.id, e.agent, e.sessionId, e.timestamp, e.repo, e.text, JSON.stringify(e.followUps), e.outcome, source, e.interruptions ?? 0, e.usage ? JSON.stringify(e.usage) : null);
    this.db.prepare('delete from findings where event_id = ?').run(e.id);
    const insert = this.db.prepare(
      'insert into findings (event_id, rule_id, severity, message, evidence) values (?, ?, ?, ?, ?)',
    );
    for (const f of findings) insert.run(e.id, f.ruleId, f.severity, f.message, f.evidence);
  }

  private tx(fn: () => void): void {
    this.db.exec('begin immediate');
    try {
      fn();
      this.db.exec('commit');
    } catch (err) {
      this.db.exec('rollback');
      throw err;
    }
  }
}
