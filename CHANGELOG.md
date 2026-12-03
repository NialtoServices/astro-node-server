# Changelog

Every release of `@nialto-services/astro-node-server`, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html); before 1.0, any release can ask something of a site.

Each version's **Upgrading** section lists what a site must do to move to it. To jump several versions, work through
every Upgrading section from the oldest version skipped to the newest.

## [Unreleased]

## [0.1.0] - 2026-12-03

The first release: an Astro site built with `@astrojs/node` in standalone mode can keep the `_headers` and
`_redirects` files it was written for on Cloudflare.

### Added

- The `astro-node-server` command, which serves a standalone `@astrojs/node` build in place of
  `node dist/server/entry.mjs`. It applies the site's `_headers` and `_redirects` as Cloudflare's static assets do,
  answers `/_headers` and `/_redirects` with the site's 404 page rather than the files, and refuses to start on a rule
  it can't apply exactly, naming the file and line. It reads `HOST`, `PORT` and `ROBOTS_TAG` from the environment and
  takes `--dir` for a build directory other than `dist`, and on SIGTERM it finishes the requests in progress before
  exiting.
- `ROBOTS_TAG`, an `X-Robots-Tag` value sent on every response, so staging and preview deployments stay out of search
  results.
- `startSiteServer` and `createSiteServer`, the command's server for use from code, and `RuleFileError`, which both
  throw for a rule they can't apply.

[Unreleased]: https://github.com/NialtoServices/astro-node-server/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/NialtoServices/astro-node-server/tree/v0.1.0
