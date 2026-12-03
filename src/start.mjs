import { access } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSiteServer } from './site-server.mjs'

/**
 * The host Astro's standalone server would listen on for a configured `server.host`: `true` means every interface and
 * `false` only this machine, as in Astro's own config.
 *
 * @param {string | boolean | undefined} configuredHost
 */
function hostFromConfig(configuredHost) {
  if (typeof configuredHost === 'string') return configuredHost

  return configuredHost ? '0.0.0.0' : 'localhost'
}

/**
 * Imports the site's server build and checks it is one this package can serve.
 *
 * @param {string} entryPath
 */
async function importServerEntry(entryPath) {
  try {
    await access(entryPath)
  } catch {
    throw new Error(`No server build at ${entryPath}. Build the site with the @astrojs/node adapter first.`)
  }

  // The standalone entry starts Astro's own server as it is imported unless this is set, and that server would
  // answer on the same port without the rule files.
  process.env.ASTRO_NODE_AUTOSTART = 'disabled'
  const entry = await import(pathToFileURL(entryPath).href)
  if (entry.options?.mode !== 'standalone' || typeof entry.handler !== 'function') {
    throw new Error(
      `${entryPath} is not a standalone @astrojs/node build. Set the adapter to node({ mode: 'standalone' }).`
    )
  }

  return entry
}

/**
 * Starts serving an Astro site built with `@astrojs/node` in standalone mode, applying its `_headers` and
 * `_redirects` (see {@link createSiteServer}).
 *
 * The client directory is found from the build's own `build.server` and `build.client` settings, as the adapter finds
 * it, so a site that moved either still works.
 *
 * @param {object} [options]
 * @param {string} [options.buildDirectory] - The site's build output. Default `dist`.
 * @param {string} [options.host] - The host to listen on. Default: the site's `server.host`, as Astro resolves it.
 * @param {number} [options.port] - The port to listen on. Default: the site's `server.port`.
 * @param {string} [options.robotsTag] - An `X-Robots-Tag` value for every response, such as `noindex`.
 * @returns {Promise<import('node:http').Server>} The server, once it is listening.
 */
export async function startSiteServer({ buildDirectory = 'dist', host, port, robotsTag } = {}) {
  const entryPath = resolve(buildDirectory, 'server', 'entry.mjs')
  const entry = await importServerEntry(entryPath)

  const clientDirectory = resolve(
    dirname(entryPath),
    relative(fileURLToPath(entry.options.server), fileURLToPath(entry.options.client))
  )
  const server = await createSiteServer({ clientDirectory, handler: entry.handler, robotsTag })

  await new Promise((resolveListening, rejectListening) => {
    server.once('error', rejectListening)
    server.listen(port ?? entry.options.port, host ?? hostFromConfig(entry.options.host), () => {
      server.off('error', rejectListening)
      resolveListening()
    })
  })

  return server
}
