# neon-auto-suspend documentation

[README](../README.md) › Docs

## Getting started

- [Getting started](getting-started.md): install, credentials, a first tracked query, serverless hosts.

## Integrations

- [Neon serverless driver](integrations/neon-serverless.md): `trackNeon()` for `neon()` over HTTP.
- [Drizzle](integrations/drizzle.md): `neon-http`, `node-postgres` and `neon-serverless`.
- [Prisma](integrations/prisma.md): `autoSuspendExtension()` for Prisma Client.
- [node-postgres](integrations/node-postgres.md): `trackPool()` for `pg.Pool` and the Neon `Pool`.

## Guides

- [Cold starts](guides/cold-starts.md): what a suspend costs the next query, and choosing `delayMs`.
- [Serverless platforms](guides/serverless-platforms.md): Express, Hono, Next.js, Vercel, Cloudflare Workers, AWS Lambda, cron jobs.
- [Sharing a compute](guides/sharing-a-compute.md): supported deployment shapes, and `shouldSuspend`.
- [Production](guides/production.md): failure modes, observability, security, checklist, compatibility.

## Reference

- [Configuration](reference/configuration.md): every option, environment variables, validation.
- [API](reference/api.md): `autoSuspend()`, the tracker's methods, driver helpers, errors and types.

## Internals

- [How it works](how-it-works.md): the state machine, the race it guards against, retries.
- [Measurements](measurements.md): how the savings chart was measured, and how to rerun it.
