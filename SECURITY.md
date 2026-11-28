# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems. Report them privately through
[GitHub's private vulnerability reporting](https://github.com/MiranDaniel/neon-auto-suspend/security/advisories/new).

Include what you found, how to reproduce it and the impact you expect. You'll get an
acknowledgement within a few days, and credit in the release notes if you'd like it.

## Supported versions

Only the latest published version gets security fixes.

## Handling your Neon API key

This library sends your `NEON_API_KEY` to the Neon API only, at the configured `apiUrl`.
It never logs the key, even with `debug: true`. Still:

- Keep the key in server-side secrets. Never bundle it into browser code.
- Prefer an organization API key limited to the project you need over a personal key,
  which can manage every project you have access to.
- Rotate the key if it might have leaked.
