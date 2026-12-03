# Example: node-postgres

`trackPool()` on a `pg.Pool`, with a transaction on a checked-out client that pauses for 2 s mid-transaction. See the [guide](../../docs/integrations/node-postgres.md).

```sh
# once, from the repository root
npm install

# here
npm install
cp .env.example .env   # fill in DATABASE_URL, NEON_API_KEY and NEON_PROJECT_ID
npm start
```

With `debug: true` the run logs each step: the queries, the scheduled suspend, the API
call, then the time the first query after the suspend took. Point it at a database you
don't mind suspending, such as a dev branch.
