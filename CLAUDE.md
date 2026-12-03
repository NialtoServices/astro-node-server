# CLAUDE.md

A public npm package that serves an Astro site built with `@astrojs/node`, applying the Cloudflare-style `_headers`
and `_redirects` files the site keeps in `public/`. Its README ships to npm as the package's documentation.

## Hard rules

- **The server applies a rule exactly or refuses to start.** A `_headers` or `_redirects` line it can't apply as
  Cloudflare would throws at startup, naming the line. Never skip or approximate one: a skipped security header or
  redirect fails silently in production. Support for a new kind of rule is added whole, with tests, or not at all.
- **Behaviour follows Cloudflare's static assets.** Where its documentation and this package differ, the
  difference is deliberate and stated in the README's "Differences from Cloudflare".
- **Fixtures and examples use placeholder domains** such as `example.com`, never one from a site using the package.

## Releasing

- **The owner cuts releases.** Don't tag or publish unless asked.
- **Releases publish from CI, never from a workstation.** Bump `version` in `package.json`, commit it as
  `Release <version>`, tag that commit `v<version>` and push the tag. The `publish` job in `.github/workflows/ci.yml`
  stages it on npm once `verify` passes, and it is installable only after the owner approves it.

## Verify before finishing

```bash
pnpm format:check
pnpm test
```
