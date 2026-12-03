/**
 * Cloudflare's `_redirects` format, as far as this server applies it: `source destination [status]` lines between an
 * exact source path and either a path on the site or an absolute URL. The status defaults to 302, and only Cloudflare's
 * redirect statuses (301, 302, 303, 307, 308) are accepted. When two rules share a source, the first applies.
 *
 * Splats, placeholders, query strings in the source, domain-level sources, proxying (`200`) and every other status
 * are refused rather than skipped (see {@link RuleFileError}).
 */
import { PLACEHOLDER, RuleFileError, significantLines } from './rule-file.mjs'

const FILE_NAME = '_redirects'

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * @typedef {object} RedirectRule
 * @property {string} source - The exact path the rule answers.
 * @property {string} destination - A path on the site or an absolute URL.
 * @property {number} status - The redirect status.
 */

/**
 * @param {string} source
 * @param {number} lineNumber
 */
function checkSource(source, lineNumber) {
  if (!source.startsWith('/')) {
    throw new RuleFileError(
      FILE_NAME,
      lineNumber,
      `"${source}" is not a path; domain-level redirects are not supported`
    )
  }

  if (source.includes('*') || PLACEHOLDER.test(source)) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${source}" has a splat or placeholder, which is not supported`)
  }

  if (/[?#]/.test(source)) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${source}" has a query string or fragment, which is not supported`)
  }
}

/**
 * @param {string} destination
 * @param {number} lineNumber
 */
function checkDestination(destination, lineNumber) {
  if (!destination.startsWith('/') && !/^https?:\/\//.test(destination)) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${destination}" is neither a path nor an http(s) URL`)
  }

  // An absolute URL's scheme and port (`https:`, `:8080`) never read as placeholders, since a placeholder starts with
  // a letter.
  if (destination.includes('*') || PLACEHOLDER.test(destination)) {
    throw new RuleFileError(
      FILE_NAME,
      lineNumber,
      `"${destination}" has a splat or placeholder, which is not supported`
    )
  }
}

/**
 * @param {string | undefined} statusText
 * @param {number} lineNumber
 * @returns {number}
 */
function parseStatus(statusText, lineNumber) {
  if (statusText === undefined) return 302

  const status = Number(statusText)
  if (status === 200) {
    throw new RuleFileError(FILE_NAME, lineNumber, 'proxying (status 200) is not supported')
  }

  if (!REDIRECT_STATUSES.has(status)) {
    throw new RuleFileError(FILE_NAME, lineNumber, `status "${statusText}" is not one of 301, 302, 303, 307 or 308`)
  }

  return status
}

/**
 * Reads a `_redirects` file.
 *
 * @param {string} text - The file's contents.
 * @returns {RedirectRule[]} The rules, in file order.
 * @throws {RuleFileError} On a line the server can't apply.
 */
export function parseRedirects(text) {
  return significantLines(text).map(({ line, lineNumber }) => {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 2 || fields.length > 3) {
      throw new RuleFileError(FILE_NAME, lineNumber, `"${line.trim()}" is not "source destination [status]"`)
    }

    const [source, destination, statusText] = fields
    checkSource(source, lineNumber)
    checkDestination(destination, lineNumber)
    return { source, destination, status: parseStatus(statusText, lineNumber) }
  })
}

/**
 * The first rule whose source is exactly the path.
 *
 * @param {RedirectRule[]} rules
 * @param {string} pathname - The request's path, without its query string.
 * @returns {RedirectRule | undefined}
 */
export function redirectFor(rules, pathname) {
  return rules.find((rule) => rule.source === pathname)
}

/**
 * Where a redirect sends a request. The request's query string carries over unless the destination has its own, so
 * tracking parameters on an old URL survive the move.
 *
 * @param {RedirectRule} rule
 * @param {string} search - The request's query string, with its `?`, or empty.
 * @returns {string} The `Location` header value.
 */
export function redirectLocation(rule, search) {
  const fragmentIndex = rule.destination.indexOf('#')
  const target = fragmentIndex === -1 ? rule.destination : rule.destination.slice(0, fragmentIndex)
  const fragment = fragmentIndex === -1 ? '' : rule.destination.slice(fragmentIndex)
  if (search === '' || target.includes('?')) return rule.destination

  return `${target}${search}${fragment}`
}
