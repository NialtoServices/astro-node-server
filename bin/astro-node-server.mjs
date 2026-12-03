#!/usr/bin/env node
import { startSiteServer } from '../src/index.mjs'

const USAGE = `Usage: astro-node-server [--dir <build directory>]

Serves an Astro site built with @astrojs/node in standalone mode (default build directory: dist), applying its
_headers and _redirects files. Run after astro build.

Environment:
  HOST        The host to listen on (default: the site's server.host)
  PORT        The port to listen on (default: the site's server.port)
  ROBOTS_TAG  An X-Robots-Tag value sent on every response, such as "noindex" (default: none)`

const options = process.argv.slice(2)

if (options.includes('--help') || options.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}

const directoryIndex = options.indexOf('--dir')
const buildDirectory = directoryIndex === -1 ? 'dist' : options[directoryIndex + 1]
const knownOptionCount = directoryIndex === -1 ? 0 : 2
if (!buildDirectory || buildDirectory.startsWith('--') || options.length !== knownOptionCount) {
  console.error(USAGE)
  process.exit(2)
}

// An empty variable means none, so a deployment can clear the tag without deleting the variable.
const robotsTag = process.env.ROBOTS_TAG?.trim() || undefined
const port = process.env.PORT ? Number(process.env.PORT) : undefined
if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) {
  console.error(`PORT must be a whole number from 0 to 65535, not "${process.env.PORT}".`)
  process.exit(1)
}

// A site's own mistake, such as a rule the server can't apply, is reported as its message: a stack trace would read
// as a fault in this package.
let server
try {
  server = await startSiteServer({ buildDirectory, host: process.env.HOST || undefined, port, robotsTag })
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

// A container stop sends SIGTERM: requests already being answered finish, idle keep-alive connections close so they
// don't hold the process open, and the process exits once the server has closed. The handlers are in place before the
// line below announces the server, since a signal that arrives before them kills the process outright.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    server.close(() => process.exit(0))
    server.closeIdleConnections()
  })
}

const address = server.address()
const host = address.family === 'IPv6' ? `[${address.address}]` : address.address
console.log(
  `Serving ${buildDirectory} on http://${host}:${address.port}${robotsTag ? ` (X-Robots-Tag: ${robotsTag})` : ''}`
)
