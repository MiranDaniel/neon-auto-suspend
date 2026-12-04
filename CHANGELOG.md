# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `debug` logs `a call started; suspend postponed until calls end` when a new call starts
  before the suspend delay is up; the suspend is scheduled again once calls end.
- `examples/measure` can also measure query latency on a running compute against the first
  query after a suspend (`npm run latency`).
- `examples/measure`: measures billed compute time with and without neon-auto-suspend.

## [0.1.0]

### Added

- `autoSuspend()`: a tracker that counts running database calls and suspends a Neon
  compute through the Neon API once the last one ends.
- `wrap()`, `wrapFn()` and `begin()` for tracking calls, `suspend()` for a manual suspend,
  `cancel()` to drop a scheduled one, `settled()` for `waitUntil()` hosts, and `inFlight`.
- Calls that start while a suspend is in flight wait until the compute has stopped:
  the tracker polls the suspend operation, for up to `timeoutMs`.
- `shouldSuspend` option: asked just before each scheduled suspend; return `false` to skip
  it, for example while another client is using the compute.
- Driver helpers, with no added dependencies:
  - `neon-auto-suspend/neon`: `trackNeon()` for `neon()` from `@neondatabase/serverless`,
    including `transaction()` and Drizzle's `neon-http` driver;
  - `neon-auto-suspend/pg`: `trackPool()` for `pg.Pool` and the `@neondatabase/serverless`
    `Pool`, tracking checked-out clients until release;
  - `neon-auto-suspend/prisma`: `autoSuspendExtension()` for Prisma Client.
- Configuration from options or environment variables (`NEON_API_KEY`, `NEON_PROJECT_ID`,
  `NEON_ENDPOINT_ID`, `DATABASE_URL`), including a custom `env` object for Cloudflare
  Workers.
- `delayMs`, `enabled`, `timeoutMs`, `retry`, `apiUrl`, `fetch`, `onSuspend`, `onError`
  and `debug` options.
- Exponential-backoff retries for network errors, timeouts, `408`, `423`, `429` (with
  `Retry-After`) and `5xx`.
- `parseEndpointId()` and `NeonSuspendError`.
- A `prepare` script, so installing from GitHub builds `dist/`.
- Runnable examples for each driver in `examples/`.

[Unreleased]: https://github.com/MiranDaniel/neon-auto-suspend/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/MiranDaniel/neon-auto-suspend/releases/tag/v0.1.0
