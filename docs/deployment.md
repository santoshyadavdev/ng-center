# Deploying ngcoach for a team

ngcoach has no hosted service. Each developer installs the CLI and the Claude Code plugin. A team that wants shared
trends runs its own **team server** and **team dashboard**.

| Part | Runs on | Shipped as |
|---|---|---|
| CLI and local dashboard | each developer's machine | npm package `ngcoach` |
| Claude Code plugin | each developer's Claude Code | plugin marketplace entry `ngcoach` |
| Team server | your infrastructure (needs Postgres) | Docker image `ngcoach-server` (`packages/server/Dockerfile`) |
| Team dashboard | your infrastructure or any static host | Docker image `ngcoach-dashboard` (`packages/dashboard/Dockerfile`), or the static build |
| Postgres | your infrastructure or a managed provider | any Postgres 14+ |

The npm package, the plugin and both images share one version number. The server refuses uploads from older CLIs
and says which version to install.

## 1. Create a GitHub OAuth app

GitHub: **Settings → Developer settings → OAuth Apps → New OAuth App**. Use an organization-owned app if you
can, so it doesn't depend on one person's account.

- **Homepage URL**: the dashboard URL, for example `https://ngcoach.example.com`.
- **Authorization callback URL**: `<dashboard URL>/auth/callback`, for example `https://ngcoach.example.com/auth/callback`.
  If you serve the dashboard from several addresses, register each callback URL.
- **Enable Device Flow**: tick it. `ngcoach login` uses it from the terminal.
- Create a **client secret**.

Developers are asked for the `read:org` and `repo` scopes:
- The server uses them to check that the developer belongs to your organization and can see the repo.
- They also let the server open the `AGENTS.md` pull requests the developer approves, as that developer.

If your organization restricts third-party OAuth apps, an owner must approve the app.

## 2. Run it with Docker Compose

The simplest setup runs the server, the dashboard and Postgres on one machine:

```bash
git clone https://github.com/santoshyadavdev/ng-center.git && cd ng-center
cp .env.example .env        # fill it in (see below)
docker compose up -d --build
```

The server listens on `127.0.0.1:8080` and the dashboard on `127.0.0.1:8081`. Put a reverse proxy that handles
HTTPS in front of both (section 4).

### Settings (`.env`)

| Variable | Required | Meaning |
|---|---|---|
| `POSTGRES_PASSWORD` | compose only | Password for the bundled Postgres |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | yes | The OAuth app from step 1 |
| `NGCOACH_GITHUB_ORGS` | yes | Comma-separated organizations. Only their members can sign in, only for repos they can access on GitHub, and only repos owned by these organizations |
| `NGCOACH_SECRET` | yes | 32+ random characters (`openssl rand -base64 48`). Encrypts dashboard sessions. Changing it signs everyone out of the dashboard |
| `NGCOACH_PUBLIC_URL` | yes for compose | The server's public HTTPS URL. Developers pass it to `ngcoach init --team`, and the dashboard image uses it |
| `NGCOACH_ALLOWED_ORIGINS` | yes for a dashboard | Comma-separated dashboard origins, exact (`https://ngcoach.example.com`). Browsers from other origins are refused |
| `NGCOACH_STORE_UPLOADER` | no (default `true`) | Store which GitHub account sent each upload, for dealing with misuse. Never shown or returned. `false` stores only random developer ids |
| `NGCOACH_MIN_CLI_VERSION` | no | Oldest CLI accepted (default: the server's `major.minor.0`) |
| `DATABASE_URL` | yes without compose | Postgres connection string. Compose sets it for you |
| `PORT`, `HOST` | no | Defaults `8080`, `0.0.0.0` in the image (the server alone defaults to `127.0.0.1`). Compose publishes the port on `127.0.0.1` only; keep it closed to everything but the TLS proxy |

The server checks every setting at start and lists all problems at once.

## 3. Run the images separately

The images are independent; the dashboard only needs the server's URL.

```bash
docker build -f packages/server/Dockerfile -t ngcoach-server .
docker build -f packages/dashboard/Dockerfile -t ngcoach-dashboard .

docker run -d --name ngcoach-server -p 8080:8080 \
  -e DATABASE_URL=postgres://user:pass@db.example.com:5432/ngcoach \
  -e GITHUB_CLIENT_ID=... -e GITHUB_CLIENT_SECRET=... \
  -e NGCOACH_GITHUB_ORGS=acme -e NGCOACH_SECRET=... \
  -e NGCOACH_ALLOWED_ORIGINS=https://ngcoach.example.com \
  ngcoach-server

docker run -d --name ngcoach-dashboard -p 8081:8080 \
  -e NGCOACH_API_BASE=https://ngcoach-api.example.com \
  ngcoach-dashboard
```

- The server runs database migrations on start. It is safe to start several replicas at once: migrations take a
  Postgres advisory lock.
- `GET /healthz` returns 200 when the database is reachable. Both images run as non-root users.
- The dashboard image writes `config.json` (`{"mode":"team","apiBase":…}`) from `NGCOACH_API_BASE` when it
  starts, so one image works for every team. It refuses to start with an `http://` URL, except localhost.

To put the dashboard on a static host instead, see [deployment-cloudflare.md](deployment-cloudflare.md).

## 4. HTTPS

The server and the dashboard speak plain HTTP and expect a reverse proxy in front for TLS. With
[Caddy](https://caddyserver.com), which gets certificates automatically:

```
ngcoach-api.example.com {
  reverse_proxy 127.0.0.1:8080
}
ngcoach.example.com {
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
ngcoach init --team https://ngcoach-api.example.com   # writes .ngcoach/team.json and .claude/settings.json
```

Then every developer runs `ngcoach login` once. The repo must have a GitHub remote owned by one of
`NGCOACH_GITHUB_ORGS`. One server holds any number of repos.

## 6. Backups

All team data is in Postgres. Back it up as you would any database, for example nightly:

```bash
docker compose exec -T postgres pg_dump -U ngcoach -Fc ngcoach > ngcoach-$(date +%F).dump
# restore: docker compose exec -T postgres pg_restore -U ngcoach -d ngcoach --clean < ngcoach-2026-12-10.dump
```

The data can be rebuilt: developers' machines keep their own copies and resend summaries on the next sync. Prompt
text is only resent for prompts that changed, so restore from a backup when you can.

## 7. Upgrading

```bash
git pull && docker compose up -d --build
```

- Migrations run automatically on start.
- By default the server accepts CLIs from its own `major.minor.0` upward. After an upgrade, older CLIs are told
  which version to install, and their data waits on their machines until they update.
- To give developers time to update, set `NGCOACH_MIN_CLI_VERSION` to the older version for a while.

## Privacy, in short

- Developers are in private mode by default: only daily summaries (counts, scores, findings per rule) are sent.
- Prompt text is only sent by developers who run `ngcoach privacy share`. It is redacted, and names are replaced
  with `[NAME]`.
- The dashboard never shows who wrote a prompt.
- Deleting a prompt locally deletes it on the server at the next sync. Switching back to private removes that
  developer's prompt text from the server.
