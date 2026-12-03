import { describe, expect, it } from 'vitest'
import { headersFor, parseHeaders } from '../src/headers.mjs'
import { RuleFileError } from '../src/rule-file.mjs'

const SECURITY_HEADERS = `# Baseline security headers.
/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Frame-Options: DENY
  Content-Security-Policy-Report-Only: default-src 'self'; connect-src 'self' https://example.com

/downloads/brochure.pdf
\tContent-Disposition: attachment
`

describe('parseHeaders', () => {
  it('reads each pattern with its indented headers, skipping comments and blank lines', () => {
    expect(parseHeaders(SECURITY_HEADERS)).toEqual([
      {
        pattern: '/*',
        headers: [
          ['Strict-Transport-Security', 'max-age=63072000; includeSubDomains'],
          ['X-Frame-Options', 'DENY'],
          ['Content-Security-Policy-Report-Only', "default-src 'self'; connect-src 'self' https://example.com"]
        ]
      },
      { pattern: '/downloads/brochure.pdf', headers: [['Content-Disposition', 'attachment']] }
    ])
  })

  it('reads Windows line endings', () => {
    expect(parseHeaders('/*\r\n  X-Frame-Options: DENY\r\n')).toEqual([
      { pattern: '/*', headers: [['X-Frame-Options', 'DENY']] }
    ])
  })

  it('reads an empty file as no rules', () => {
    expect(parseHeaders('')).toEqual([])
  })

  it.each([
    ['a header before any pattern', '  X-Frame-Options: DENY', 1, 'before any path pattern'],
    ['a host pattern', 'https://example.com/*\n  X-Frame-Options: DENY', 1, 'not a path'],
    ['a placeholder', '/movies/:title\n  X-Frame-Options: DENY', 1, 'placeholder'],
    ['a splat before the end', '/*/images\n  X-Frame-Options: DENY', 1, 'before its end'],
    ['a second splat', '/a*/b*\n  X-Frame-Options: DENY', 1, 'before its end'],
    ['a detached header', '/*\n  ! X-Frame-Options', 2, 'detaching'],
    ['a header without a colon', '/*\n  X-Frame-Options DENY', 2, 'not a "Name: value" header'],
    ['a header without a name', '/*\n  : DENY', 2, 'not a "Name: value" header'],
    ['an invalid header name', '/*\n  X Frame: DENY', 2, 'not a valid header'],
    ['":splat" in a splat rule’s value', '/images/*\n  Link: </:splat>; rel=preload', 2, ':splat']
  ])('refuses %s, naming the line', (_description, text, lineNumber, reason) => {
    expect(() => parseHeaders(text)).toThrow(RuleFileError)
    expect(() => parseHeaders(text)).toThrow(`_headers line ${lineNumber}:`)
    expect(() => parseHeaders(text)).toThrow(reason)
  })

  it('accepts a URL with a port in a header value, which is not a placeholder', () => {
    expect(parseHeaders('/*\n  Content-Security-Policy: connect-src https://example.com:8443')).toEqual([
      { pattern: '/*', headers: [['Content-Security-Policy', 'connect-src https://example.com:8443']] }
    ])
  })
})

describe('headersFor', () => {
  const rules = parseHeaders(SECURITY_HEADERS)

  it('applies a /* rule to every path', () => {
    expect(headersFor(rules, '/')).toHaveLength(3)
    expect(headersFor(rules, '/services/repairs/')).toHaveLength(3)
  })

  it('applies an exact-path rule only to that path', () => {
    expect(headersFor(rules, '/downloads/brochure.pdf')).toContainEqual(['Content-Disposition', 'attachment'])
    expect(headersFor(rules, '/downloads/brochure.pdf.bak')).not.toContainEqual(['Content-Disposition', 'attachment'])
    expect(headersFor(rules, '/downloads/')).not.toContainEqual(['Content-Disposition', 'attachment'])
  })

  it('applies a trailing-splat rule to everything under its prefix', () => {
    const assetRules = parseHeaders('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable')

    expect(headersFor(assetRules, '/_astro/index.abc123.css')).toEqual([
      ['Cache-Control', 'public, max-age=31536000, immutable']
    ])
    expect(headersFor(assetRules, '/about/')).toEqual([])
  })

  it('joins a header several rules set into one value, in file order', () => {
    const overlapping = parseHeaders('/*\n  X-Robots-Tag: nosnippet\n/private/*\n  x-robots-tag: noindex')

    expect(headersFor(overlapping, '/private/page/')).toEqual([['X-Robots-Tag', 'nosnippet, noindex']])
    expect(headersFor(overlapping, '/public/page/')).toEqual([['X-Robots-Tag', 'nosnippet']])
  })
})
