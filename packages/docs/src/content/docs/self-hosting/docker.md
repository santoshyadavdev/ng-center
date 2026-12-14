---
title: Docker and Postgres
description: Run the askright team server and team dashboard with Docker.
sidebar:
  order: 2
---

askright has no hosted service. Each developer installs the CLI and the Claude Code plugin. A team that wants shared
trends runs its own **team server** and **team dashboard**.

| Part | Runs on | Shipped as |
|---|---|---|
| CLI and local dashboard | each developer's machine | npm package `askright` |
| Claude Code plugin | each developer's Claude Code | plugin marketplace entry `askright` |
| Team server | your infrastructure (needs Postgres) | Docker image `askright-server` (`packages/server/Dockerfile`) |
| Team dashboard | your infrastructure or any static host | Docker image `askright-dashboard` (`packages/dashboard/Dockerfile`), or the static build |
| Postgres | your infrastructure or a managed provider | any Postgres 14+ |

The npm package, the plugin and both images share one version number. The server refuses uploads from older CLIs
and says which version to install.

## 1. Create a GitHub OAuth app

GitHub: **Settings → Developer settings → OAuth Apps → New OAuth App**. Use an organization-owned app if you
can, so it doesn't depend on one person's account.

- **Homepage URL**: the dashboard URL, for example `https://askright.example.com`.
- **Authorization callback URL**: `<dashboard URL>/auth/callback`, for example `https://askright.example.com/auth/callback`.
  If you serve the dashboard from several addresses, register each callback URL.
- **Enable Device Flow**: tick it. `askright login` uses it from the terminal.
- Create a **client secret**.

Developers are asked for the `read:org` and `repo` scopes:
- The server uses them to check that the developer belongs to your organization and can see the repo.
- They also let the server open the `AGENTS.md` pull requests the developer approves, as that developer.

If your organization restricts third-party OAuth apps, an owner must approve the app.

## 2. Run it with Docker Compose

The simplest setup runs the server, the dashboard and Postgres on one machine:

```bash
git clone https://github.com/santoshyadavdev/askright.git && cd askright
cp .env.example .env        # fill it in (see below)
docker compose up -d --build
```

The server listens on `127.0.0.1:8080` and the dashboard on `127.0.0.1:8081`. Put a reverse proxy that handles
HTTPS in front of both (section 4).

### Settings (`.env`)

| Variable | Required | Meaning |
|---|---|---|
| `POSTGRES_PASSWORD` | compose only | Password for the bundled Postgres. Letters and digits only (`openssl rand -hex 32`): Compose puts it into the server's connection URL unencoded. Set it before the first start; Postgres keeps the first one |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | yes | The OAuth app from step 1 |
| `ASKRIGHT_GITHUB_ORGS` | yes | Comma-separated organizations. Only their members can sign in, only for repos they can access on GitHub, and only repos owned by these organizations |
| `ASKRIGHT_SECRET` | yes | 32+ random characters (`openssl rand -base64 48`). Encrypts dashboard sessions. Changing it signs everyone out of the dashboard |
| `ASKRIGHT_PUBLIC_URL` | yes for compose | The server's public HTTPS URL. Developers pass it to `askright init --team`, and the dashboard image uses it |
| `ASKRIGHT_ALLOWED_ORIGINS` | yes for a dashboard | Comma-separated dashboard origins, exact (`https://askright.example.com`). Browsers from other origins are refused |
| `ASKRIGHT_STORE_UPLOADER` | no (default `true`) | Store which GitHub account sent each upload, for dealing with misuse. Never shown or returned. `false` stores only random developer ids |
| `ASKRIGHT_MIN_CLI_VERSION` | no | Oldest CLI accepted (default: the server's `major.minor.0`) |
| `DATABASE_URL` | yes without compose | Postgres connection string. Compose sets it for you. Percent-encode special characters in the password; the server refuses a URL it can't parse |
| `PORT`, `HOST` | no | Defaults `8080`, `0.0.0.0` in the image (the server alone defaults to `127.0.0.1`). Compose publishes the port on `127.0.0.1` only; keep it closed to everything but the TLS proxy |

The server checks every setting at start and lists all problems at once.

## 3. Run the images separately

The images are independent; the dashboard only needs the server's URL.

```bash
docker build -f packages/server/Dockerfile -t askright-server .
docker build -f packages/dashboard/Dockerfile -t askright-dashboard .

docker run -d --name askright-server -p 127.0.0.1:8080:8080 \
  -e DATABASE_URL=postgres://user:pass@db.example.com:5432/askright \
  -e GITHUB_CLIENT_ID=... -e GITHUB_CLIENT_SECRET=... \
  -e ASKRIGHT_GITHUB_ORGS=acme -e ASKRIGHT_SECRET=... \
  -e ASKRIGHT_ALLOWED_ORIGINS=https://askright.example.com \
  askright-server

docker run -d --name askright-dashboard -p 127.0.0.1:8081:8080 \
  -e ASKRIGHT_API_BASE=https://askright-api.example.com \
  askright-dashboard
```

- Both commands publish their port on `127.0.0.1` only, for the TLS proxy on the same machine (section 4). If the
  proxy runs elsewhere, publish the ports on a private network the proxy alone can reach, never on a public address:
  the images speak plain HTTP.
- The server runs database migrations on start. It is safe to start several replicas at once: migrations take a
  Postgres advisory lock.
- `GET /healthz` returns 200 when the database is reachable. Both images run as non-root users.
- The dashboard image writes `config.json` (`{"mode":"team","apiBase":…}`) from `ASKRIGHT_API_BASE` when it
  starts, so one image works for every team. It refuses to start with an `http://` URL, except localhost.

To put the dashboard on a static host instead, see [Team dashboard on Cloudflare](/self-hosting/cloudflare/).

## 4. HTTPS

The server and the dashboard speak plain HTTP and expect a reverse proxy in front for TLS. With
[Caddy](https://caddyserver.com), which gets certificates automatically:

```
askright-api.example.com {
  reverse_proxy 127.0.0.1:8080
}
askright.example.com {
  reverse_proxy 127.0.0.1:8081
}
```

Any proxy works (nginx, Traefik, a cloud load balancer). Requirements:
- the server is only reachable over HTTPS
- request bodies up to 5 MB are allowed
- the `Authorization` header is passed through

## 5. Connect repos

In each repo, one developer runs this once and commits the two files it writes:

```bash
askright init --team https://askright-api.example.com   # writes .askright/team.json and .claude/settings.json
```

Then every developer runs `askright login` once. The repo must have a GitHub remote owned by one of
`ASKRIGHT_GITHUB_ORGS`. One server holds any number of repos.

## 6. Backups

All team data is in Postgres. Back it up as you would any database, for example nightly:

```bash
docker compose exec -T postgres pg_dump -U askright -Fc askright > askright-$(date +%F).dump
```

To restore, stop everything that uses the database, restore into a new database, clean it, and only then swap it
in. The swap is one transaction: either both renames happen or neither does. The current database is kept under a
name with the time of the restore, and every step stops the script if the one before it failed:

```bash
set -euo pipefail
dump=askright-2026-12-10.dump
kept=askright_before_restore_$(date +%Y%m%d%H%M%S)
pg() { docker compose exec -T postgres "$@"; }
docker compose stop server dashboard
pg dropdb -U askright --maintenance-db=postgres --if-exists askright_restore
pg createdb -U askright --maintenance-db=postgres askright_restore
pg pg_restore -U askright -d askright_restore --single-transaction --exit-on-error < "$dump"
pg psql -U askright -d askright_restore -v ON_ERROR_STOP=1 -c '
  TRUNCATE sessions, candidates;
  DELETE FROM team_suggestions WHERE status = '"'"'pending'"'"';'
pg psql -U askright -d postgres -v ON_ERROR_STOP=1 --single-transaction \
  -c "ALTER DATABASE askright RENAME TO $kept" \
  -c "ALTER DATABASE askright_restore RENAME TO askright"
echo "Restored. The previous database is kept as $kept."
docker compose up -d
```

- The cleanup step signs everyone out of the dashboard (sessions ended after the backup would otherwise work
  again). It also drops `AGENTS.md` candidate lines and pending team suggestions, which may include lines a
  developer took back after the backup was made. Developers in sharing mode send their lines again in full on
  their next sync, and pending suggestions are built again from them. Approved and rejected suggestions are kept.
- Run the same or a newer askright server than the one that made the backup. The server migrates the schema
  forward on start, never back, so an older server can't use a newer backup.
- If the script stops before the swap, nothing has changed: `askright` is still the current database, and you can
  run the script again. Start the server with `docker compose up -d` if you give up instead.
- A backup can hold prompt text that developers deleted, or took back by switching to private, after it was made.
  The server can't tell. Each developer's next sync removes what they deleted since their previous sync, and a
  private developer's next sync removes all their text, but a developer who no longer syncs never does. If that
  matters, add `prompts` to the `TRUNCATE` above: summaries come back on the next syncs, while prompt text only
  comes back for prompts that change.
- When you are happy with the restore, drop the kept database:
  `docker compose exec -T postgres dropdb -U askright --maintenance-db=postgres <kept name>`.

To go back to the kept database, swap the names the other way round. Everything the restored database received in
the meantime is lost, and the kept database has the same problems as any backup: sessions that were signed out
since, and prompt text that developers deleted or took back since. Clean it the same way before you start again:

```bash
set -euo pipefail
kept=askright_before_restore_20261210093000   # the name the restore printed
since='2026-12-10 09:30:00+00'               # when the restored database went live
pg() { docker compose exec -T postgres "$@"; }
docker compose stop server dashboard
# Developers who switched to private while the restored database was live.
went_private=$(pg psql -U askright -d askright -At -v ON_ERROR_STOP=1 \
  -c "SELECT string_agg(quote_literal(developer_id), ',') FROM developers WHERE private_at > '$since'")
pg psql -U askright -d "$kept" -v ON_ERROR_STOP=1 --single-transaction \
  -c 'TRUNCATE sessions, candidates' \
  -c "DELETE FROM team_suggestions WHERE status = 'pending'" \
  -c "DELETE FROM prompts WHERE developer_id IN (${went_private:-NULL})"
pg psql -U askright -d postgres -v ON_ERROR_STOP=1 --single-transaction \
  -c "ALTER DATABASE askright RENAME TO askright_rolled_back_$(date +%Y%m%d%H%M%S)" \
  -c "ALTER DATABASE $kept RENAME TO askright"
docker compose up -d
```

Prompts that developers deleted while the restored database was live can't be found this way, and their machines
don't send those deletions again. If that matters, also add `TRUNCATE prompts` to the cleanup (see the note on
prompt text above).

Without a backup, only part of the data comes back. Daily summaries return on each developer's next sync, because
their machines keep their own copies. Prompt text does not: a developer's machine only sends text for prompts that
changed since its last successful sync, so unchanged prompts stay missing from the server. Keep backups if you want
to keep the prompt text.

## 7. Upgrading

```bash
git pull && docker compose up -d --build
```

- Migrations run automatically on start.
- By default the server accepts CLIs from its own `major.minor.0` upward. After an upgrade, older CLIs are told
  which version to install, and their data waits on their machines until they update.
- To give developers time to update, set `ASKRIGHT_MIN_CLI_VERSION` to the older version for a while.

## Privacy, in short

- Developers are in private mode by default: only daily summaries (counts, scores, findings per rule, token totals) are sent.
- Prompt text is only sent by developers who run `askright privacy share`. It is redacted, and names are replaced
  with `[NAME]`.
- The dashboard never shows who wrote a prompt.
- Deleting a prompt locally deletes it on the server at the next successful sync. Switching back to private removes
  that developer's prompt text and suggestion lines from the server at the next successful sync.
- `AGENTS.md` suggestion lines are only sent by developers in sharing mode, without their reasons.
