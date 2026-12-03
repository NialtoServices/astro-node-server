/**
 * Cloudflare's `_headers` format, as far as this server applies it: a path pattern on an unindented line, then its
 * headers on indented `Name: value` lines. A pattern is an exact path or a path ending in a single `*`, which matches
 * any rest of the path. When several rules set one header, their values are joined with `, `, as Cloudflare joins them.
 *
 * Host patterns, placeholders, a `*` anywhere but the end, `:splat` in a value and detached headers (`! Name`) are
 * refused rather than skipped (see {@link RuleFileError}).
 */
import { validateHeaderName, validateHeaderValue } from 'node:http'
import { PLACEHOLDER, RuleFileError, significantLines } from './rule-file.mjs'

const FILE_NAME = '_headers'

/**
 * @typedef {object} HeaderRule
 * @property {string} pattern - The path pattern, as written.
 * @property {[string, string][]} headers - The rule's headers, in file order.
 */

/**
 * @param {string} pattern
 * @param {number} lineNumber
 * @returns {string}
 */
function parsePattern(pattern, lineNumber) {
  if (!pattern.startsWith('/')) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${pattern}" is not a path; patterns with a host are not supported`)
  }

  if (PLACEHOLDER.test(pattern)) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${pattern}" has a placeholder, which is not supported`)
  }

  const splatIndex = pattern.indexOf('*')
  if (splatIndex !== -1 && splatIndex !== pattern.length - 1) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${pattern}" has a "*" before its end, which is not supported`)
  }

  return pattern
}

/**
 * @param {string} line - The trimmed header line.
 * @param {string} pattern - The pattern of the rule it belongs to.
 * @param {number} lineNumber
 * @returns {[string, string]}
 */
function parseHeader(line, pattern, lineNumber) {
  if (line.startsWith('!')) {
    throw new RuleFileError(FILE_NAME, lineNumber, `detaching a header ("${line}") is not supported`)
  }

  const colonIndex = line.indexOf(':')
  if (colonIndex <= 0) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${line}" is not a "Name: value" header`)
  }

  const name = line.slice(0, colonIndex).trim()
  const value = line.slice(colonIndex + 1).trim()

  // Cloudflare substitutes the text a `*` matched for `:splat`, which this server doesn't, so the literal would be sent.
  if (pattern.endsWith('*') && value.includes(':splat')) {
    throw new RuleFileError(FILE_NAME, lineNumber, `":splat" in a header value is not supported`)
  }

  try {
    validateHeaderName(name)
    validateHeaderValue(name, value)
  } catch (error) {
    throw new RuleFileError(FILE_NAME, lineNumber, `"${line}" is not a valid header (${error.message})`)
  }

  return [name, value]
}

/**
 * Reads a `_headers` file.
 *
 * @param {string} text - The file's contents.
 * @returns {HeaderRule[]} The rules, in file order.
 * @throws {RuleFileError} On a line the server can't apply.
 */
export function parseHeaders(text) {
  /** @type {HeaderRule[]} */
  const rules = []

  for (const { line, lineNumber } of significantLines(text)) {
    if (!/^\s/.test(line)) {
      rules.push({ pattern: parsePattern(line.trim(), lineNumber), headers: [] })
      continue
    }

    const rule = rules.at(-1)
    if (!rule) throw new RuleFileError(FILE_NAME, lineNumber, 'a header comes before any path pattern')

    rule.headers.push(parseHeader(line.trim(), rule.pattern, lineNumber))
  }

  return rules
}

/**
 * Whether a rule's pattern covers a path.
 *
 * @param {string} pattern
 * @param {string} pathname
 */
function matches(pattern, pathname) {
  return pattern.endsWith('*') ? pathname.startsWith(pattern.slice(0, -1)) : pathname === pattern
}

/**
 * The headers every matching rule attaches to a path, a header set by several rules joined into one value.
 *
 * @param {HeaderRule[]} rules
 * @param {string} pathname - The request's path, without its query string.
 * @returns {[string, string][]} Each header once, in the order it first appears.
 */
export function headersFor(rules, pathname) {
  /** @type {Map<string, [string, string]>} */
  const merged = new Map()

  for (const rule of rules) {
    if (!matches(rule.pattern, pathname)) continue

    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase()
      const existing = merged.get(key)
      merged.set(key, existing ? [existing[0], `${existing[1]}, ${value}`] : [name, value])
    }
  }

  return [...merged.values()]
}
