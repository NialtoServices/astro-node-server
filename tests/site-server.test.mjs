import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RuleFileError } from '../src/rule-file.mjs'
import { createSiteServer } from '../src/site-server.mjs'

const HEADERS_FILE = `/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Frame-Options: DENY
/private/*
  X-Robots-Tag: nosnippet
`

const REDIRECTS_FILE = '/sitemap.xml /sitemap-index.xml 301\n'

const NOT_FOUND_PAGE = '<!doctype html><title>Not found</title>'

let clientDirectory
let server
let handler

beforeEach(async () => {
  clientDirectory = await mkdtemp(join(tmpdir(), 'astro-node-server-'))
  handler = vi.fn((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/plain' })
    response.end('ok')
  })
})

afterEach(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  server = undefined
  await rm(clientDirectory, { recursive: true, force: true })
})

/** Writes the given files into the client directory and starts a server over them on a free port. */
async function startServer(files = {}, options = {}) {
  for (const [name, contents] of Object.entries(files)) await writeFile(join(clientDirectory, name), contents)

  server = await createSiteServer({ clientDirectory, handler, ...options })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

/**
 * Requests a path exactly as written. `fetch` resolves dot segments before sending, so it can't send a path such as
 * `/_astro/../_headers` that a client could.
 */
function requestRaw(origin, path) {
  return new Promise((resolve, reject) => {
    get(`${origin}/`, { path }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => resolve({ status: response.statusCode, body }))
    }).on('error', reject)
  })
}

const SITE_FILES = { _headers: HEADERS_FILE, _redirects: REDIRECTS_FILE, '404.html': NOT_FOUND_PAGE }

describe('createSiteServer', () => {
  it('adds the matching headers to a response from the site', async () => {
    const origin = await startServer(SITE_FILES)

    const response = await fetch(`${origin}/about/`)

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(response.headers.get('strict-transport-security')).toBe('max-age=63072000; includeSubDomains')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('x-robots-tag')).toBeNull()
  })

  it('lets a header the site sets itself win over _headers', async () => {
    handler.mockImplementation((request, response) => {
      response.writeHead(200, { 'X-Frame-Options': 'SAMEORIGIN' })
      response.end()
    })
    const origin = await startServer(SITE_FILES)

    const response = await fetch(`${origin}/about/`)

    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN')
  })

  it('redirects before reaching the site, with no _headers on the redirect', async () => {
    const origin = await startServer(SITE_FILES)

    const response = await fetch(`${origin}/sitemap.xml`, { redirect: 'manual' })

    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe('/sitemap-index.xml')
    expect(response.headers.get('x-frame-options')).toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })

  it('carries the query string over on a redirect', async () => {
    const origin = await startServer(SITE_FILES)

    const response = await fetch(`${origin}/sitemap.xml?source=crawler`, { redirect: 'manual' })

    expect(response.headers.get('location')).toBe('/sitemap-index.xml?source=crawler')
  })

  it.each(['/_headers', '/_redirects', '/%5Fheaders', '/_astro/../_redirects', '/_HEADERS'])(
    'answers %s with the 404 page rather than the file',
    async (path) => {
      const origin = await startServer(SITE_FILES)

      const response = await requestRaw(origin, path)

      expect(response.status).toBe(404)
      expect(response.body).toBe(NOT_FOUND_PAGE)
      expect(handler).not.toHaveBeenCalled()
    }
  )

  it('answers a rule file with a plain 404 when the site has no 404 page', async () => {
    const origin = await startServer({ _headers: HEADERS_FILE })

    const response = await fetch(`${origin}/_headers`)

    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found')
  })

  it('serves a site with neither rule file', async () => {
    const origin = await startServer()

    const response = await fetch(`${origin}/sitemap.xml`)

    expect(response.status).toBe(200)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('sends the robots tag on every response', async () => {
    const origin = await startServer(SITE_FILES, { robotsTag: 'noindex' })

    const page = await fetch(`${origin}/about/`)
    const redirect = await fetch(`${origin}/sitemap.xml`, { redirect: 'manual' })
    const ruleFile = await fetch(`${origin}/_headers`)

    expect(page.headers.get('x-robots-tag')).toBe('noindex')
    expect(redirect.headers.get('x-robots-tag')).toBe('noindex')
    expect(ruleFile.headers.get('x-robots-tag')).toBe('noindex')
  })

  it('joins the robots tag to a _headers value for it', async () => {
    const origin = await startServer(SITE_FILES, { robotsTag: 'noindex' })

    const response = await fetch(`${origin}/private/page/`)

    expect(response.headers.get('x-robots-tag')).toBe('nosnippet, noindex')
  })

  it('refuses a robots tag that is not a valid header value', async () => {
    await expect(
      createSiteServer({ clientDirectory, handler, robotsTag: 'noindex\nSet-Cookie: a=b' })
    ).rejects.toThrow()
  })

  it('refuses to start on a rule it cannot apply', async () => {
    await writeFile(join(clientDirectory, '_redirects'), '/blog/* /news/:splat 301\n')

    await expect(createSiteServer({ clientDirectory, handler })).rejects.toThrow(RuleFileError)
  })
})
