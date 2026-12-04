# Examples

One small runnable app per driver. Each creates a `notes` table if it is missing,
writes and reads a row, waits for the compute to be suspended, then times the first
query after the suspend. `measure` is different: it measures billed compute time and
query latency, takes about 6 minutes, and suspends the compute many times, so run it
against a database nobody else is using.

| Example | Driver | Guide |
| --- | --- | --- |
| [neon-http](neon-http) | `@neondatabase/serverless` over HTTP | [Neon serverless driver](../docs/integrations/neon-serverless.md) |
| [drizzle](drizzle) | Drizzle with `neon-http` | [Drizzle](../docs/integrations/drizzle.md) |
| [node-postgres](node-postgres) | `pg.Pool`, with a transaction on a checked-out client | [node-postgres](../docs/integrations/node-postgres.md) |
| [prisma](prisma) | Prisma 7 with `@prisma/adapter-neon`, with an interactive transaction | [Prisma](../docs/integrations/prisma.md) |
| [measure](measure) | `@neondatabase/serverless`; measures billed compute time with and without | [Measurements](../docs/measurements.md) |

## Running one

You need Node.js 22.18 or later (the examples are TypeScript, run directly by Node) and
a Neon database you don't mind suspending, such as a dev branch.

```sh
# from the repository root: installs dev dependencies and builds dist/
npm install

cd examples/neon-http
npm install
cp .env.example .env   # then fill in DATABASE_URL, NEON_API_KEY and NEON_PROJECT_ID
npm start
```

The Prisma example needs one more step before `npm start`: `npm run setup`, which
generates the client and creates the table.
