import { readFile } from 'node:fs/promises'
import { createServer, validateHeaderValue } from 'node:http'
import { join, posix } from 'node:path'
import { headersFor, parseHeaders } from './headers.mjs'
import { parseRedirects, redirectFor, redirectLocation } from './redirects.mjs'

/** The files Cloudflare reads its rules from, which it never serves and neither does this server. */
const RULE_FILE_PATHS = new Set(['/_headers', '/_redirects'])

/**
 * A file's text, or an empty string when it doesn't exist, since a site may have neither rule file.
 *
 * @param {string} path
 */
async function readOptionalFile(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return ''

    throw error
  }
}

/**
 * The bytes of the site's built 404 page, or `undefined` when it has none.
 *
 * @param {string} clientDirectory
 */
async function readNotFoundPage(clientDirectory) {
  try {
    return await readFile(join(clientDirectory, '404.html'))
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined

    throw error
  }
}

/**
 * Whether a request path names one of the rule files once decoded and normalised, as the adapter's static file
 * handler would resolve it: `/%5Fheaders` and `/assets/../_headers` are the same file. The comparison ignores case,
 * because a case-insensitive file system serves `/_HEADERS` too.
 *
 * @param {string} pathname
 */
function isRuleFile(pathname) {
  try {
    return RULE_FILE_PATHS.has(posix.normalize(decodeURIComponent(pathname)).toLowerCase())
  } catch {
    // An undecodable path names no file; the adapter answers it with a 400.
    return false
  }
}

/**
 * Splits a request target into its path and its query string (with the `?`), dropping any fragment. Done by hand
 * because `new URL()` reads a target starting `//` as a host.
 *
 * @param {string} target
 */
function splitTarget(target) {
  const withoutFragment = target.split('#', 1)[0]
  const queryIndex = withoutFragment.indexOf('?')
  if (queryIndex === -1) return { pathname: withoutFragment, search: '' }

  return { pathname: withoutFragment.slice(0, queryIndex), search: withoutFragment.slice(queryIndex) }
}

/**
 * Creates an HTTP server (not yet listening) that serves an Astro site through `handler`, applying the site's
 * `_headers` and `_redirects` as Cloudflare's static assets would. For each request, in order:
 *
 * 1. `/_headers` and `/_redirects` answer 404 with the site's 404 page.
 * 2. A matching redirect answers with its status and `Location`.
 * 3. Otherwise the matching headers are set and the request goes to `handler`.
 *
 * `robotsTag`, when given, is sent as `X-Robots-Tag` on every response, joined to any `_headers` value for it.
 *
 * Unlike on Cloudflare, `_headers` also reaches responses the site renders on demand. A header the handler sets itself
 * still wins, since Node lets a response's own headers replace ones set before it.
 *
 * @param {object} options
 * @param {string} options.clientDirectory - The built client directory holding the site's files (`dist/client`).
 * @param {import('node:http').RequestListener} options.handler - The site's request handler, such as the `handler`
 *   `@astrojs/node` exports in standalone mode.
 * @param {string} [options.robotsTag] - An `X-Robots-Tag` value for every response, such as `noindex`.
 * @returns {Promise<import('node:http').Server>}
 * @throws {RuleFileError} When a rule file has a line the server can't apply.
 */
export async function createSiteServer({ clientDirectory, handler, robotsTag }) {
  if (robotsTag !== undefined) validateHeaderValue('X-Robots-Tag', robotsTag)

  const [headersText, redirectsText, notFoundPage] = await Promise.all([
    readOptionalFile(join(clientDirectory, '_headers')),
    readOptionalFile(join(clientDirectory, '_redirects')),
    readNotFoundPage(clientDirectory)
  ])
  const headerRules = parseHeaders(headersText)
  const redirectRules = parseRedirects(redirectsText)

  /**
   * @param {import('node:http').ServerResponse} response
   * @param {[string, string][]} headers
   */
  function setHeaders(response, headers) {
    for (const [name, value] of headers) response.setHeader(name, value)

    if (robotsTag === undefined) return

    const existing = headers.find(([name]) => name.toLowerCase() === 'x-robots-tag')
    response.setHeader('X-Robots-Tag', existing ? `${existing[1]}, ${robotsTag}` : robotsTag)
  }

  return createServer((request, response) => {
    const { pathname, search } = splitTarget(request.url ?? '/')

    if (isRuleFile(pathname)) {
      setHeaders(response, headersFor(headerRules, pathname))
      response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(notFoundPage ?? 'Not found')
      return
    }

    // Cloudflare applies `_headers` after redirects, so a redirect carries none of them.
    const redirect = redirectFor(redirectRules, pathname)
    if (redirect) {
      setHeaders(response, [])
      response.writeHead(redirect.status, { Location: redirectLocation(redirect, search) })
      response.end()
      return
    }

    setHeaders(response, headersFor(headerRules, pathname))
    handler(request, response)
  })
}
