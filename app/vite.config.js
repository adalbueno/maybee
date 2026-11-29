import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

// `--mode remote` builds the hosted Maybee: the same app, with the server's lib/ running in the page on the folder the
// owner connects (remote/). Node's modules are swapped for small stand-ins over that folder. The local build is unchanged.
const shim = f => fileURLToPath(new URL(`./remote/shims/${f}`, import.meta.url))

// The agent's side of the bridge, bundled for the hosted page to install into a folder (.maybee/agent/): one file per script,
// Node only, no npm install. The browser script stays out: an agent uses a browser extension, or installs Playwright when needed.
const AGENT_SCRIPTS = ['listen', 'reply', 'status', 'output', 'deliverable', 'membership']
function agentBundle() {
  const id = 'virtual:maybee-agent', resolved = '\0' + id
  return {
    name: 'maybee-agent',
    resolveId: x => (x === id ? resolved : null),
    async load(x) {
      if (x !== resolved) return null
      const esbuild = (await import('esbuild')).default
      const root = fileURLToPath(new URL('.', import.meta.url))
      const files = {}
      for (const name of AGENT_SCRIPTS) {
        const out = await esbuild.build({
          entryPoints: [`${root}scripts/${name}.js`], bundle: true, platform: 'node', format: 'esm', target: 'node20',
          minify: true, legalComments: 'none', write: false, logLevel: 'warning',
          banner: { js: "import { createRequire as __maybeeRequire } from 'node:module'; const require = __maybeeRequire(import.meta.url);" },
        })
        files[`${name}.js`] = out.outputFiles[0].text // keeps the script's own #! line
        this.addWatchFile(`${root}scripts/${name}.js`)
      }
      const { createHash } = await import('node:crypto')
      const version = createHash('sha1').update(JSON.stringify(files)).digest('hex').slice(0, 12)
      return `export const version = ${JSON.stringify(version)}\nexport const files = ${JSON.stringify(files)}`
    },
  }
}

// A static host (GitHub Pages, Netlify, any web server) answers an address it has no file for with 404.html: a copy of the
// page lets the app open on its own addresses (/<workspace>/workspace) when the page is reloaded there.
function spaFallback() {
  return {
    name: 'maybee-spa-fallback',
    apply: 'build',
    async writeBundle(options) {
      const fs = await import('node:fs')
      const path = await import('node:path')
      fs.copyFileSync(path.join(options.dir, 'index.html'), path.join(options.dir, '404.html'))
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: mode === 'remote' ? [vue(), agentBundle(), spaFallback()] : [vue()],
  logLevel: 'warn',
  ...(mode === 'remote' ? {
    resolve: {
      alias: [
        { find: /^node:fs\/promises$/, replacement: shim('fs-promises.js') },
        { find: /^node:fs$/, replacement: shim('fs.js') },
        { find: /^node:path$/, replacement: shim('path.js') },
        { find: /^node:url$/, replacement: shim('url.js') },
        { find: /^node:crypto$/, replacement: shim('crypto.js') },
        { find: /^node:(os|child_process|zlib|net|http)$/, replacement: shim('empty.js') },
      ],
    },
    build: { outDir: 'dist-remote', target: 'es2022' },
    server: { port: 8790 },
  } : {}),
}))
