import { describe, expect, it } from 'vitest'
import { parseRedirects, redirectFor, redirectLocation } from '../src/redirects.mjs'
import { RuleFileError } from '../src/rule-file.mjs'

const REDIRECTS = `# The sitemap's conventional address.
/sitemap.xml /sitemap-index.xml 301
/old-contact /contact/
/blog https://blog.example.com/ 308
/sitemap.xml /somewhere-else/ 301
`

describe('parseRedirects', () => {
  it('reads each rule, defaulting the status to 302', () => {
    expect(parseRedirects(REDIRECTS)).toEqual([
      { source: '/sitemap.xml', destination: '/sitemap-index.xml', status: 301 },
      { source: '/old-contact', destination: '/contact/', status: 302 },
      { source: '/blog', destination: 'https://blog.example.com/', status: 308 },
      { source: '/sitemap.xml', destination: '/somewhere-else/', status: 301 }
    ])
  })

  it('accepts every redirect status Cloudflare does', () => {
    const text = [301, 302, 303, 307, 308].map((status) => `/from-${status} /to/ ${status}`).join('\n')

    expect(parseRedirects(text).map((rule) => rule.status)).toEqual([301, 302, 303, 307, 308])
  })

  it('accepts a destination with a query string, fragment or port', () => {
    const text = '/a /contact/?topic=quote#form 301\n/b https://example.com:8443/path 301'

    expect(parseRedirects(text).map((rule) => rule.destination)).toEqual([
      '/contact/?topic=quote#form',
      'https://example.com:8443/path'
    ])
  })

  it.each([
    ['a rule with no destination', '/only-a-source', 'is not "source destination [status]"'],
    ['a rule with a fourth field', '/a /b 301 extra', 'is not "source destination [status]"'],
    ['a domain-level source', 'example.com/a /b 301', 'domain-level redirects'],
    ['a splat source', '/blog/* /news/ 301', 'splat or placeholder'],
    ['a placeholder source', '/blog/:slug /news/ 301', 'splat or placeholder'],
    ['a query string in the source', '/shop?id=1 /blog/ 301', 'query string or fragment'],
    ['a splat destination', '/blog/ /news/:splat 301', 'splat or placeholder'],
    ['a relative destination', '/a contact/ 301', 'neither a path nor an http(s) URL'],
    ['proxying', '/a /b 200', 'proxying'],
    ['a rewrite status', '/a /404.html 404', 'not one of 301, 302, 303, 307 or 308'],
    ['a non-numeric status', '/a /b permanent', 'not one of 301, 302, 303, 307 or 308']
  ])('refuses %s, naming the line', (_description, text, reason) => {
    const withComment = `# A comment first.\n${text}`

    expect(() => parseRedirects(withComment)).toThrow(RuleFileError)
    expect(() => parseRedirects(withComment)).toThrow('_redirects line 2:')
    expect(() => parseRedirects(withComment)).toThrow(reason)
  })
})

describe('redirectFor', () => {
  const rules = parseRedirects(REDIRECTS)

  it('finds the rule whose source is exactly the path', () => {
    expect(redirectFor(rules, '/old-contact')?.destination).toBe('/contact/')
  })

  it('applies the first rule when two share a source', () => {
    expect(redirectFor(rules, '/sitemap.xml')?.destination).toBe('/sitemap-index.xml')
  })

  it('matches neither another trailing-slash spelling nor another case', () => {
    expect(redirectFor(rules, '/old-contact/')).toBeUndefined()
    expect(redirectFor(rules, '/Old-Contact')).toBeUndefined()
  })
})

describe('redirectLocation', () => {
  const rule = (destination) => ({ source: '/a', destination, status: 301 })

  it('carries the request’s query string over', () => {
    expect(redirectLocation(rule('/contact/'), '?utm_source=flyer')).toBe('/contact/?utm_source=flyer')
  })

  it('keeps the destination’s own query string instead', () => {
    expect(redirectLocation(rule('/contact/?topic=quote'), '?utm_source=flyer')).toBe('/contact/?topic=quote')
  })

  it('puts a carried query string before the destination’s fragment', () => {
    expect(redirectLocation(rule('/contact/#form'), '?utm_source=flyer')).toBe('/contact/?utm_source=flyer#form')
  })

  it('leaves the destination alone without a query string', () => {
    expect(redirectLocation(rule('https://example.com/a#b'), '')).toBe('https://example.com/a#b')
  })
})
