---
title: Redaction and skipped input
description: Which secrets askright replaces and which input it drops.
sidebar:
  order: 3
---

## What gets redacted

Before anything is stored, askright replaces secrets with `[REDACTED]` in prompts and follow-ups, so rule findings never contain them either. For key/value pairs and URLs only the secret part is replaced (`password=[REDACTED]`, `postgres://app:[REDACTED]@db`).

- Private key blocks
- AWS access key ids; GitHub, npm, Slack, Anthropic, OpenAI-style, Google API and Stripe keys; JWTs; `Bearer` and `Basic` auth tokens
- Passwords in URLs (`scheme://user:password@host`, also with an empty user: `redis://:password@host`)
- Values of secret-looking keys (`password`, `secret`, `token`, `api_key`, `client_secret`, `authToken`, …). Quoted values are replaced, unless they already contain `[REDACTED]` (see the limits below). An unquoted value after `=` is replaced up to the next whitespace (`DB_PASSWORD=p4ss;w0rd!x`). An unquoted value after `:` is replaced only if it looks like a secret (has a digit or punctuation, is 16+ characters, or is high entropy), so prose like `password: reset flow is broken` is left alone. `auth` on its own is not a secret key (`Auth: users cannot log in`). Code such as `token = inject(Token)`, `token: string`, `token = await fetchToken()` or `token: this.token` is left alone: an unquoted value is not replaced when it starts with a code keyword followed by a word boundary (`new`, `await`, `this`, `typeof`, `function`, `async`, `string`, `number`, `boolean`, `any`, `unknown`, `never`, `void`, `null`, `undefined`, `object`, `true`, `false`) or looks like a call (`name(`)
- Values of 8+ characters from the repo's `.env` and `.env.*` files, when the key looks secret (the words above, or a name ending in `_KEY`, `_TOKEN`, `_SECRET`, `_PASSWORD`, `_PASS` or `_PWD`) or the value is high entropy. They are replaced only as whole tokens, so `NODE_ENV=development` never touches the word "development". `.env.example`, `.env.sample` and `.env.template` are skipped
- Long random-looking strings (24+ characters mixing letters and digits, high entropy)

:::caution[Limits]
Hex-only secrets are not caught by the random-string check, a secret split across lines is not found, and a short all-letter secret after `:` (`password: hunter`) is not caught. `Bearer` and `Basic` tokens made only of letters are not caught either (`Authorization: Bearer QwErTyUiOpAsDfGhJkLzXcVbNm`), because those rules need a digit or punctuation to tell a token from prose such as "Bearer token". Because of the code exception, an unquoted secret that starts with one of those keywords is kept (`password=true-12345`); quoted, it is replaced. A value that already contains `[REDACTED]` is kept whole, so the rest of it stays (`password="hunter2x[REDACTED]"` keeps `hunter2x`). If redaction fails for a prompt, the prompt is not stored.
:::

## What gets skipped

Noise is dropped at import: empty turns, slash-command output, injected system notifications, interruptions and terminal escape sequences. Long pastes that start with an H1 title (`# Something`) and are over 1500 characters are treated as skill or prompt templates, not your own prompts, and are skipped.
