# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `shouldSuspend` option: asked just before each scheduled suspend; return `false` to skip
  it, for example while another client is using the compute. Calls that start while it
  runs wait for it, a throw goes to `onError`, and manual `suspend()` calls don't ask it.
- `prepare` script, so `npm install github:MiranDaniel/neon-auto-suspend#<commit-sha>`
  builds `dist/` during the install.

## [0.1.0]

### Added

- `autoSuspend()`: reference-counted tracker that suspends a Neon compute once the last
  tracked call ends.
- `wrap()`, `wrapFn()` and `begin()` for tracking calls, `suspend()` for a manual
  suspend, `cancel()` to drop a scheduled one, `settled()` for `waitUntil()` hosts, and
  `inFlight`.
- Calls that start during an in-flight suspend wait for it to finish.
- Configuration from options or environment variables (`NEON_API_KEY`,
  `NEON_PROJECT_ID`, `NEON_ENDPOINT_ID`, `DATABASE_URL`), including a custom `env` object
  for Cloudflare Workers.
- `delayMs`, `enabled`, `timeoutMs`, `retry`, `apiUrl`, `fetch`, `onSuspend`, `onError`
  and `debug` options.
- Exponential-backoff retries for network errors, timeouts, `408`, `423`, `429` (with
  `Retry-After`) and `5xx`.
- `parseEndpointId()` and `NeonSuspendError`.
- `eepy()`, a sleepier alias for `autoSuspend()`.

[Unreleased]: https://github.com/MiranDaniel/neon-auto-suspend/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/MiranDaniel/neon-auto-suspend/releases/tag/v0.1.0
