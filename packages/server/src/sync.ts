import { check, normalizeLine, SyncRequest, type ParsedSyncRequest, type SyncResponse } from 'askright/team';
import type { Db, Queryable } from './db/db.js';
import { HttpError } from './http.js';

/** Validate a sync body with the shared schema and the rules it can't express. */
export function parseSync(body: unknown): ParsedSyncRequest {
  const r = check(SyncRequest, body);
  if (!r.ok) {
    const first = r.issues.slice(0, 5).map((i) => `${i.path || 'body'}: ${i.message}`);
    throw new HttpError(400, `Invalid sync request. ${first.join('; ')}`);
  }
  const s = r.value;
  if (s.mode === 'private' && s.prompts.length) throw new HttpError(400, 'Invalid sync request. prompts must be [] in private mode.');
  for (const p of s.prompts) {
    if (!/^\d{4}-\d{2}-\d{2}T/.test(p.timestamp) || Number.isNaN(Date.parse(p.timestamp))) {
      throw new HttpError(400, `Invalid sync request. prompt ${p.id}: timestamp "${p.timestamp}" is not an ISO time.`);
    }
  }
  for (const d of s.days) if (Number.isNaN(Date.parse(`${d.day}T00:00:00Z`))) throw new HttpError(400, `Invalid sync request. day "${d.day}" is not a date.`);
  if (new Set(s.days.map((d) => d.day)).size !== s.days.length) throw new HttpError(400, 'Invalid sync request. days has the same day twice.');
  return s;
}

/**
 * Store one developer's sync in one transaction (see SyncRequest in askright/team for the rules).
 * `uploader` is the GitHub login to store, or null when ASKRIGHT_STORE_UPLOADER=false.
 * Deletes only touch rows of this developer id and, when uploaders are stored, of the same uploader or none.
 */
export async function applySync(db: Db, s: ParsedSyncRequest, uploader: string | null): Promise<SyncResponse> {
  return db.transaction(async (tx) => {
    const dev = [s.repo, s.developerId];
    // $3: the uploader check for deletes and overwrites. NULL means "don't check".
    const owns = `($3::text IS NULL OR uploader_login IS NULL OR uploader_login = $3)`;
    const deleteOwnPrompts = async (extra = '', params: unknown[] = []) =>
      (await tx.query(`DELETE FROM prompts WHERE repo = $1 AND developer_id = $2 AND ${owns} ${extra} RETURNING 1`, [...dev, uploader, ...params])).length;

    // Lock this developer's row for the transaction: another sync for the same developer waits until this one is done.
    const [owner] = await tx.query<{ uploader_login: string | null; private_at: string | null }>(
      `INSERT INTO developers (repo, developer_id, uploader_login) VALUES ($1, $2, $3)
       ON CONFLICT (repo, developer_id) DO UPDATE SET uploader_login = coalesce(developers.uploader_login, excluded.uploader_login)
       RETURNING uploader_login, askright_iso(private_at) AS private_at`,
      [...dev, uploader],
    );
    // A developer id's data belongs to the account that sent it. Another account (a second GitHub login in the same
    // checkout, or someone who learned the id) may not replace or clear it, and must hear so instead of a success.
    if (uploader !== null && owner?.uploader_login && owner.uploader_login !== uploader) {
      throw new HttpError(403, 'This developer id holds data sent by another GitHub account. Sign in with that account to change or delete it.');
    }
    // A share request built before a private one that was already applied must not bring prompt text back.
    if (s.snapshotAt && owner?.private_at && s.mode === 'share' && Date.parse(s.snapshotAt) < Date.parse(owner.private_at)) {
      throw new HttpError(409, 'This sync is older than a private-mode sync already received. Run `askright sync` again.');
    }
    if (s.mode === 'private') {
      await tx.query(
        `UPDATE developers SET private_at = greatest(private_at, $3::timestamptz) WHERE repo = $1 AND developer_id = $2`,
        [...dev, s.snapshotAt ?? new Date().toISOString()],
      );
    }
    // Data from before the developers table: check its rows too.
    if (uploader !== null) {
      const [other] = await tx.query(
        `SELECT 1 FROM (SELECT uploader_login FROM day_summaries WHERE repo = $1 AND developer_id = $2
                        UNION ALL SELECT uploader_login FROM prompts WHERE repo = $1 AND developer_id = $2) x
         WHERE uploader_login IS NOT NULL AND uploader_login <> $3 LIMIT 1`,
        [...dev, uploader],
      );
      if (other) throw new HttpError(403, 'This developer id holds data sent by another GitHub account. Sign in with that account to change or delete it.');
    }

    let deletedPrompts = 0;
    if (s.deleteAll) {
      deletedPrompts += await deleteOwnPrompts();
      await tx.query('DELETE FROM candidates WHERE repo = $1 AND developer_id = $2', dev);
    }

    // Day summaries are a full snapshot.
    await tx.query('DELETE FROM day_summaries WHERE repo = $1 AND developer_id = $2', dev);
    if (s.days.length) {
      await tx.query(
        // Usage fields are optional (older clients); a missing one is 0.
        `INSERT INTO day_summaries (repo, developer_id, day, prompts, score_sum, to_improve, findings, agents, uploader_login,
                                    usage_prompts, tokens, correction_tokens)
         SELECT $1, $2, x.day, x.prompts, x."scoreSum", x."toImprove", x.findings, x.agents, $3,
                coalesce(x."usagePrompts", 0), coalesce(x.tokens, 0), coalesce(x."correctionTokens", 0)
         FROM jsonb_to_recordset($4::jsonb) AS x(day date, prompts int, "scoreSum" int, "toImprove" int, findings jsonb, agents jsonb,
                                                 "usagePrompts" int, tokens bigint, "correctionTokens" bigint)`,
        [...dev, uploader, JSON.stringify(s.days)],
      );
    }

    let storedPromptIds: string[] = [];
    if (s.mode === 'private') {
      deletedPrompts += await deleteOwnPrompts();
    } else {
      if (s.deletedPromptIds.length) deletedPrompts += await deleteOwnPrompts('AND id = ANY($4::text[])', [s.deletedPromptIds]);
      if (s.prompts.length) {
        // A prompt id held by another developer (or another uploader) is left alone.
        const rows = await tx.query(
          `INSERT INTO prompts AS p (repo, id, developer_id, timestamp, agent, text, follow_ups, outcome, score, findings, usage, uploader_login)
           SELECT $1, x.id, $2, x.timestamp, x.agent, x.text, x."followUps", x.outcome, x.score, x.findings, x.usage, $3
           FROM jsonb_to_recordset($4::jsonb) AS x(id text, timestamp timestamptz, agent text, text text, "followUps" jsonb, outcome text, score int, findings jsonb, usage jsonb)
           ON CONFLICT (repo, id) DO UPDATE SET
             timestamp = excluded.timestamp, agent = excluded.agent, text = excluded.text, follow_ups = excluded.follow_ups,
             outcome = excluded.outcome, score = excluded.score, findings = excluded.findings, usage = excluded.usage,
             uploader_login = excluded.uploader_login, received_at = now()
           WHERE p.developer_id = excluded.developer_id
             AND ($3::text IS NULL OR p.uploader_login IS NULL OR p.uploader_login = $3)
           RETURNING p.id`,
          [...dev, uploader, JSON.stringify(dedupeById(s.prompts))],
        );
        storedPromptIds = (rows as Array<{ id: string }>).map((r) => r.id);
      }
    }

    await replaceCandidates(tx, s);
    return { storedPrompts: storedPromptIds.length, deletedPrompts, storedPromptIds };
  });
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((i) => [i.id, i])).values()];
}

/**
 * Replace the developer's AGENTS.md candidates, then promote lines shared by 2+ developers to team suggestions.
 * An existing suggestion keeps its line and status; only its developer count (the highest seen) is updated.
 */
async function replaceCandidates(tx: Queryable, s: ParsedSyncRequest): Promise<void> {
  await tx.query('DELETE FROM candidates WHERE repo = $1 AND developer_id = $2', [s.repo, s.developerId]);
  const byNorm = new Map<string, { normLine: string; line: string; reason: string }>();
  for (const c of s.candidates) {
    const normLine = normalizeLine(c.line);
    if (normLine && !byNorm.has(normLine)) byNorm.set(normLine, { normLine, line: c.line.replace(/^\s*[-*+]\s+/, '').trim(), reason: c.reason });
  }
  if (byNorm.size) {
    await tx.query(
      `INSERT INTO candidates (repo, developer_id, norm_line, line, reason)
       SELECT $1, $2, x."normLine", x.line, x.reason FROM jsonb_to_recordset($3::jsonb) AS x("normLine" text, line text, reason text)`,
      [s.repo, s.developerId, JSON.stringify([...byNorm.values()])],
    );
  }
  // The wording of the developer who had the line first wins.
  await tx.query(
    `INSERT INTO team_suggestions (repo, norm_line, line, reason, developers)
     SELECT repo, norm_line,
            (array_agg(line ORDER BY updated_at, developer_id))[1],
            (array_agg(reason ORDER BY updated_at, developer_id))[1],
            count(DISTINCT developer_id)::int
     FROM candidates WHERE repo = $1
     GROUP BY repo, norm_line
     HAVING count(DISTINCT developer_id) >= 2
     ON CONFLICT (repo, norm_line) DO UPDATE SET developers = greatest(team_suggestions.developers, excluded.developers)`,
    [s.repo],
  );
}
