import type { RequestListener, Server } from 'node:http'

/** A `_headers` or `_redirects` line the server can't apply as Cloudflare would; the server refuses to start on one. */
export declare class RuleFileError extends Error {
  readonly name: 'RuleFileError'
  /** The file the line is in: `_headers` or `_redirects`. */
  readonly fileName: string
  /** The line's 1-based number. */
  readonly lineNumber: number
}

export interface CreateSiteServerOptions {
  /** The built client directory holding the site's files and its rule files (`dist/client`). */
  clientDirectory: string
  /** The site's request handler, such as the `handler` `@astrojs/node` exports in standalone mode. */
  handler: RequestListener
  /** An `X-Robots-Tag` value for every response, such as `noindex`. */
  robotsTag?: string
}

/**
 * Creates an HTTP server, not yet listening, that serves a site through `handler` while applying its `_headers` and
 * `_redirects` as Cloudflare's static assets would.
 *
 * @throws {RuleFileError} When a rule file has a line the server can't apply.
 */
export declare function createSiteServer(options: CreateSiteServerOptions): Promise<Server>

export interface StartSiteServerOptions {
  /** The site's build output. Default `dist`. */
  buildDirectory?: string
  /** The host to listen on. Default: the site's `server.host`, as Astro resolves it. */
  host?: string
  /** The port to listen on. Default: the site's `server.port`. */
  port?: number
  /** An `X-Robots-Tag` value for every response, such as `noindex`. */
  robotsTag?: string
}

/**
 * Starts serving an Astro site built with `@astrojs/node` in standalone mode, applying its `_headers` and
 * `_redirects`. Resolves once the server is listening.
 */
export declare function startSiteServer(options?: StartSiteServerOptions): Promise<Server>
