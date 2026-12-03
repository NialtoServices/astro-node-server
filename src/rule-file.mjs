/**
 * A `_headers` or `_redirects` line the server can't apply as Cloudflare would. The server refuses to start on one,
 * because skipping it would drop a security header or a redirect without any sign until someone noticed in production.
 */
export class RuleFileError extends Error {
  /**
   * @param {string} fileName - The file the line is in, such as `_headers`.
   * @param {number} lineNumber - The line's 1-based number.
   * @param {string} reason - What is wrong with the line, as a sentence fragment.
   */
  constructor(fileName, lineNumber, reason) {
    super(`${fileName} line ${lineNumber}: ${reason}`)
    this.name = 'RuleFileError'
    this.fileName = fileName
    this.lineNumber = lineNumber
  }
}

/** A Cloudflare placeholder such as `:slug`: a colon followed by a letter. */
export const PLACEHOLDER = /:[A-Za-z]\w*/

/**
 * The non-blank, non-comment lines of a rule file, each with its 1-based line number. Cloudflare treats a line
 * starting with `#` as a comment, and nothing else.
 *
 * @param {string} text - The file's contents.
 * @returns {{ line: string, lineNumber: number }[]}
 */
export function significantLines(text) {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter(({ line }) => {
      const trimmed = line.trim()
      return trimmed !== '' && !trimmed.startsWith('#')
    })
}
