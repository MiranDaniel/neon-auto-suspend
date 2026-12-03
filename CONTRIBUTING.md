# Contributing

Thanks for helping improve neon-auto-suspend.

## Ground rules

- **Zero runtime dependencies.** The library should run anywhere with `fetch`.
- **No Node built-ins in `src/`.** Edge runtimes have to keep working.
- **Every behavior change comes with a test** in `test/`. The tests never touch the real
  Neon API; use the `setup()` helper in `test/helpers.ts` and its fake `fetch`.
- **Docs move with the code.** If you add or change an option, update
  `docs/reference/configuration.md`, `docs/reference/api.md` and `CHANGELOG.md`.

## Setup

You need Node.js ≥ 22.18, which runs the TypeScript tests directly.

```sh
git clone https://github.com/MiranDaniel/neon-auto-suspend.git
cd neon-auto-suspend
npm install
```

| Command | What it does |
| --- | --- |
| `npm test` | Runs the test suite with `node --test`. |
| `npm run check` | Type-checks `src/` and `test/`. |
| `npm run build` | Emits `dist/` with type declarations and source maps. |

## Pull requests

1. Fork the repo and branch from `main`.
2. Keep each PR focused on one change. Small PRs get merged faster.
3. Make sure `npm run check && npm test` passes.
4. Add an entry under **Unreleased** in `CHANGELOG.md`.

## Releasing (maintainers)

1. Move the **Unreleased** entries under a new version heading in `CHANGELOG.md`.
2. `npm version <patch|minor|major>`, which bumps `package.json` and creates a `v*` tag.
3. `git push --follow-tags`. The **Release** workflow publishes to npm with provenance.
