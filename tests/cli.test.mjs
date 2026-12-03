import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const BINARY_PATH = fileURLToPath(new URL('../bin/astro-node-server.mjs', import.meta.url))

/**
 * A stand-in for `@astrojs/node`'s standalone entry: the same exports, and a handler that answers with whether the
 * adapter's own server was told not to start, which only holds if the variable was set before the import.
 */
const STANDALONE_ENTRY = `
export const options = {
  mode: 'standalone',
  host: false,
  port: 0,
  server: 'file:///build/dist/server/',
  client: 'file:///build/dist/client/'
}
export const handler = (request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/plain' })
  response.end('autostart ' + process.env.ASTRO_NODE_AUTOSTART)
}
`

let projectDirectory
let childProcess

beforeEach(async () => {
  projectDirectory = await mkdtemp(join(tmpdir(), 'astro-node-server-cli-'))
})

afterEach(async () => {
  // A process a signal ended has a null exit code but a signal code, and has already exited.
  if (childProcess && childProcess.exitCode === null && childProcess.signalCode === null) {
    const exited = new Promise((resolve) => childProcess.once('exit', resolve))
    childProcess.kill('SIGKILL')
    await exited
  }
  childProcess = undefined
  await rm(projectDirectory, { recursive: true, force: true })
})

/** Writes a build into `dist/`: the server entry and the given client files. */
async function writeBuild({ entry = STANDALONE_ENTRY, clientFiles = {} } = {}) {
  await mkdir(join(projectDirectory, 'dist', 'server'), { recursive: true })
  await mkdir(join(projectDirectory, 'dist', 'client'), { recursive: true })
  await writeFile(join(projectDirectory, 'dist', 'server', 'entry.mjs'), entry)
  for (const [name, contents] of Object.entries(clientFiles)) {
    await writeFile(join(projectDirectory, 'dist', 'client', name), contents)
  }
}

/** Runs the command in the project directory with the given environment. */
function run(args = [], env = {}) {
  const { ROBOTS_TAG: _robotsTag, PORT: _port, HOST: _host, ...inherited } = process.env
  childProcess = spawn(process.execPath, [BINARY_PATH, ...args], {
    cwd: projectDirectory,
    env: { ...inherited, HOST: '127.0.0.1', ...env }
  })
  childProcess.stdout.setEncoding('utf8')
  childProcess.stderr.setEncoding('utf8')
  return childProcess
}

/** The origin the command reports it is serving on. */
function servingOrigin(child) {
  return new Promise((resolve, reject) => {
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
      const match = /on (http:\/\/[^\s]+)/.exec(output)
      if (match) resolve(match[1])
    })
    child.once('exit', (code) => reject(new Error(`exited with ${code} before serving`)))
  })
}

/** The command's exit code and everything it wrote to stderr. */
function exitOf(child) {
  return new Promise((resolve) => {
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.once('exit', (code) => resolve({ code, stderr }))
  })
}

describe('astro-node-server', () => {
  it('serves the build after stopping the adapter starting its own server', async () => {
    await writeBuild()

    const origin = await servingOrigin(run())
    const response = await fetch(`${origin}/`)

    expect(await response.text()).toBe('autostart disabled')
  })

  it('applies the rule files in the client directory', async () => {
    await writeBuild({
      clientFiles: { _headers: '/*\n  X-Frame-Options: DENY\n', _redirects: '/old /new/ 301\n' }
    })

    const origin = await servingOrigin(run())
    const page = await fetch(`${origin}/`)
    const redirect = await fetch(`${origin}/old`, { redirect: 'manual' })

    expect(page.headers.get('x-frame-options')).toBe('DENY')
    expect(redirect.status).toBe(301)
  })

  it('serves a build from another directory with --dir', async () => {
    await writeBuild()
    await rename(join(projectDirectory, 'dist'), join(projectDirectory, 'build'))

    const origin = await servingOrigin(run(['--dir', 'build']))

    expect((await fetch(`${origin}/`)).status).toBe(200)
  })

  it('sends ROBOTS_TAG on every response', async () => {
    await writeBuild()

    const origin = await servingOrigin(run([], { ROBOTS_TAG: 'noindex, nofollow' }))

    expect((await fetch(`${origin}/`)).headers.get('x-robots-tag')).toBe('noindex, nofollow')
  })

  it('sends no robots tag when ROBOTS_TAG is empty', async () => {
    await writeBuild()

    const origin = await servingOrigin(run([], { ROBOTS_TAG: '' }))

    expect((await fetch(`${origin}/`)).headers.get('x-robots-tag')).toBeNull()
  })

  it('listens on PORT', async () => {
    await writeBuild()
    const probe = createServer()
    const port = await new Promise((resolve) => probe.listen(0, '127.0.0.1', () => resolve(probe.address().port)))
    await new Promise((resolve) => probe.close(resolve))

    const origin = await servingOrigin(run([], { PORT: String(port) }))

    expect(origin).toBe(`http://127.0.0.1:${port}`)
  })

  it('exits cleanly on SIGTERM', async () => {
    await writeBuild()
    const child = run()
    await servingOrigin(child)

    const exited = exitOf(child)
    child.kill('SIGTERM')

    expect((await exited).code).toBe(0)
  })

  it('explains a missing build without a stack trace', async () => {
    const { code, stderr } = await exitOf(run())

    expect(code).toBe(1)
    expect(stderr).toContain('No server build at')
    expect(stderr).not.toContain('    at ')
  })

  it('refuses a build in middleware mode', async () => {
    await writeBuild({ entry: STANDALONE_ENTRY.replace("mode: 'standalone'", "mode: 'middleware'") })

    const { code, stderr } = await exitOf(run())

    expect(code).toBe(1)
    expect(stderr).toContain("node({ mode: 'standalone' })")
  })

  it('names the rule it cannot apply and exits', async () => {
    await writeBuild({ clientFiles: { _redirects: '# Old blog.\n/blog/* /news/:splat 301\n' } })

    const { code, stderr } = await exitOf(run())

    expect(code).toBe(1)
    expect(stderr).toContain('_redirects line 2:')
  })

  it.each([
    ['an unknown option', ['--port', '80']],
    ['--dir without a directory', ['--dir']]
  ])('prints its usage for %s', async (_description, args) => {
    const { code, stderr } = await exitOf(run(args))

    expect(code).toBe(2)
    expect(stderr).toContain('Usage: astro-node-server')
  })

  it('refuses a PORT that is not a port number', async () => {
    await writeBuild()

    const { code, stderr } = await exitOf(run([], { PORT: 'eighty' }))

    expect(code).toBe(1)
    expect(stderr).toContain('PORT must be')
  })
})
