# @nialto-services/astro-node-server

Serves an Astro site built with [`@astrojs/node`](https://docs.astro.build/en/guides/integrations-guide/node/),
applying the `_headers` and `_redirects` files the site keeps in `public/` the way Cloudflare would.

Cloudflare's static assets read those two files to add response headers (a Content-Security-Policy, HSTS and the
like) and to answer redirects, and they never serve the files themselves. The Node adapter knows nothing about
them: it serves `_headers` and `_redirects` as plain files, and every rule in them silently stops applying. This
package puts a small server in front of the adapter's own request handler, so a site written for Cloudflare can
move to a Node host (a container on Coolify, say) and keep its headers and redirects without rewriting them.

It also sends an `X-Robots-Tag` of your choosing on every response, so staging and preview deployments stay out of
search results.

## Requirements

- Node 22.12 or later.
- An Astro site using `@astrojs/node` 11 in **standalone** mode.

## Install

```sh
pnpm add @nialto-services/astro-node-server @astrojs/node
```

Both are runtime dependencies: the server runs in production, so install them under `dependencies`, not
`devDependencies`.

Set the adapter to standalone mode in `astro.config.mjs`:

```js
import node from '@astrojs/node'
import { defineConfig } from 'astro/config'

export default defineConfig({
  adapter: node({ mode: 'standalone' })
})
```

Then build the site and start the server in place of `node ./dist/server/entry.mjs`:

```sh
astro build
astro-node-server
```

In `package.json`, that is a `start` script:

```json
"start": "astro-node-server"
```

## Running in a container

Copy the built `dist/` folder, the production `node_modules` and `package.json` into the image, and start the server
with it:

```dockerfile
ENV HOST=0.0.0.0
ENV PORT=8080

CMD ["node", "./node_modules/@nialto-services/astro-node-server/bin/astro-node-server.mjs"]
```

On a stop, the server finishes the requests it is answering, closes idle keep-alive connections and exits with code
0, so a container's grace period is not spent waiting on them. Run it under an init process such as `tini` so the
signal reaches Node.

## Configuration

| Setting                           | Default                                          | Effect                                                                                    |
| --------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `--dir <path>`                    | `dist`                                           | The site's build output: the folder holding `server/entry.mjs`.                           |
| `HOST` environment variable       | The site's `server.host`, resolved as Astro does | The host to listen on. Set `0.0.0.0` in a container.                                      |
| `PORT` environment variable       | The site's `server.port`                         | The port to listen on.                                                                    |
| `ROBOTS_TAG` environment variable | None                                             | An `X-Robots-Tag` value sent on every response, such as `noindex` or `noindex, nofollow`. |

`ROBOTS_TAG` is sent on every response: pages, files, redirects and 404s. Leave it unset or empty in production.
When a `_headers` rule also sets `X-Robots-Tag` for a path, the two values are joined (`nosnippet, noindex`), as
Cloudflare joins a header two rules set.

The client directory is found from the build itself, as the adapter finds it, so a site that changed `build.client`
or `build.server` still works.

## What happens to each request

1. **`/_headers` and `/_redirects` answer 404**, with the site's built `404.html` (or a plain "Not found" when there
   is none). The path is decoded and normalised first, so `/%5Fheaders` and `/_astro/../_headers` are refused too.
2. **A matching redirect answers** with its status and `Location`, before the site sees the request. It carries no
   `_headers`, as on Cloudflare, where redirects run before headers.
3. **Otherwise every matching `_headers` rule is applied**, and the request goes to the site.

A header the site sets itself wins over a `_headers` rule for the same header. An on-demand route that sends
`X-Frame-Options: SAMEORIGIN` keeps it even under a `/*` rule that says `DENY`.

The adapter itself still handles everything else: static files, its long-lived caching of `/_astro/` files, the
trailing-slash redirects `trailingSlash` asks for, on-demand routes and the 404 page.

## Supported rules

The server applies a rule exactly or refuses to start. A line it can't apply as Cloudflare would stops the server
with a message naming the file and line, such as `_redirects line 4: "/blog/*" has a splat or placeholder, which is
not supported`. Skipping the line instead would drop a security header or a redirect, and nothing would show it
until someone noticed in production.

### `_headers`

```txt
# Comments start with a hash.
/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Frame-Options: DENY

/downloads/brochure.pdf
  Content-Disposition: attachment

/_astro/*
  Cache-Control: public, max-age=31536000, immutable
```

A rule is a path pattern on an unindented line, followed by its headers on indented `Name: value` lines. A pattern is
either an exact path or a path ending in a single `*`, which matches any rest of the path. A request matching several
rules gets every rule's headers; a header set by more than one rule gets their values joined with `, `, in file
order.

Refused at startup:

- patterns with a host (`https://example.com/*`);
- placeholders (`/movies/:title`);
- a `*` anywhere but the end of the pattern;
- `:splat` in a header value;
- detached headers (`! X-Frame-Options`);
- a header line before any pattern, or one that isn't `Name: value`;
- a header name or value Node won't send.

### `_redirects`

```txt
# Comments start with a hash.
/sitemap.xml /sitemap-index.xml 301
/old-contact /contact/
/blog https://blog.example.com/ 308
```

A rule is `source destination [status]`. The source is an exact path. The destination is a path on the site or an
absolute `http(s)` URL, and may carry its own query string and fragment. The status is one of 301, 302, 303, 307 or
308, and defaults to 302. When two rules share a source, the first applies.

Sources match exactly: `/old-contact` doesn't match `/old-contact/` or `/Old-Contact`. List each spelling you need.

The request's query string carries over to the destination unless the destination has its own:
`/old-contact?ref=flyer` goes to `/contact/?ref=flyer`.

Refused at startup:

- splats and placeholders, in either the source or the destination;
- a query string or fragment in the source;
- domain-level sources (`example.com/a`);
- proxying (status `200`) and every other non-redirect status;
- a destination that is neither a path nor an `http(s)` URL;
- a line that isn't two or three fields.

## Differences from Cloudflare

These are deliberate:

- **A rule the server can't apply stops it.** Cloudflare ignores a malformed line; this server refuses to start, for
  the reasons under [Supported rules](#supported-rules).
- **`_headers` reaches on-demand responses too.** Cloudflare applies it to static files only. Here it applies to
  everything the site answers, with the site's own headers winning, so an on-demand page gets the same security
  headers as a static one.
- **The query string carries over on a redirect.** Cloudflare doesn't document what it does with one; carrying it
  keeps tracking parameters on an old URL working.
- **The adapter's trailing-slash redirects carry `_headers`,** since they come from the site rather than from
  `_redirects`.

## Behind a reverse proxy

A site behind a proxy (Traefik, Caddy, nginx) needs two things from Astro itself rather than from this package:

- **Its own domain in `security.allowedDomains`.** The proxy speaks plain HTTP to the server, so without it Astro sees
  every request as `http://`. Its cross-site check then refuses every form POST, because the browser's `Origin` says
  `https://`.

  ```js
  security: {
    allowedDomains: [{ hostname: 'example.com', protocol: 'https' }]
  }
  ```

- **A client address it can trust.** Astro's `clientAddress` is the proxy's own address unless told otherwise. A
  site that rate-limits by address should read the last entry of `X-Forwarded-For`, the one the proxy appended,
  never the first, which the client can write itself.

## Using it from code

```js
import { createSiteServer, RuleFileError, startSiteServer } from '@nialto-services/astro-node-server'
```

- **`startSiteServer({ buildDirectory?, host?, port?, robotsTag? })`** does what the command does, except for
  reading the environment and handling stop signals. It resolves to the `http.Server` once it is listening.
- **`createSiteServer({ clientDirectory, handler, robotsTag? })`** returns an `http.Server`, not yet listening, that
  applies the rule files in `clientDirectory` in front of any Node request handler.
- **`RuleFileError`** is what both throw for a rule they can't apply. Its `fileName` and `lineNumber` say where.

## Licence

MIT
