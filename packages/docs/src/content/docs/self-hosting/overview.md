---
title: Overview
description: What runs where, and what a team hosts itself.
sidebar:
  order: 1
---

The CLI, the plugin and the local dashboard run on each developer's machine and need no deployment. The local dashboard only listens on 127.0.0.1.

For [team mode](/guides/team-mode/), you host two parts yourself:

- **The team server** (`askright-server` Docker image, with Postgres).
- **The team dashboard** (`askright-dashboard` Docker image, or the static build on any static host such as Cloudflare).

```bash
cp .env.example .env           # then fill in the required values
docker compose up -d --build   # server, dashboard and Postgres on one machine
```

- [Docker and Postgres](/self-hosting/docker/): GitHub OAuth app, settings, HTTPS, backups and upgrading.
- [Team dashboard on Cloudflare](/self-hosting/cloudflare/): the static dashboard on Cloudflare with the Cloudflare CLI (`cf`).
- [Team server reference](/self-hosting/server-reference/): every environment variable and API route.
