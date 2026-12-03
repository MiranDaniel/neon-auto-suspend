# Example: Prisma

`autoSuspendExtension()` with Prisma 7 and `@prisma/adapter-neon`, with an interactive transaction wrapped in `db.wrap()` that pauses for 2 s. See the [guide](../../docs/integrations/prisma.md).

```sh
# once, from the repository root
npm install

# here
npm install
cp .env.example .env   # fill in DATABASE_URL, NEON_API_KEY and NEON_PROJECT_ID
npm run setup   # generates the client and creates the table
npm start
```

With `debug: true` the run logs each step: the queries, the scheduled suspend, the API
call, then the time the first query after the suspend took. Point it at a database you
don't mind suspending, such as a dev branch.
