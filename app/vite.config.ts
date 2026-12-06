import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const sdk = fileURLToPath(new URL('../sdk/src', import.meta.url))
const app = fileURLToPath(new URL('.', import.meta.url))
// launch/config.json (issuance terms) is imported by the landing page.
const launch = fileURLToPath(new URL('../launch', import.meta.url))

/**
 * DeWEB build (`npm run build:deweb`, mode "deweb"): a static copy of the app for a tape:// site
 * (TAP-10, TapeKit). Relative asset paths, output in dist-deweb/, and an index.html without
 * off-chain references, so the TapeKit static scan finds nothing (fonts fall back to system fonts).
 * The default build is unchanged. Publish steps: scripts/deweb-deploy.md.
 */
function dewebHtml(): Plugin {
  return {
    name: 'cerebr-deweb-html',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const out = html
          // Google Fonts (preconnect, preload, stylesheet, noscript) and the canonical link point off chain.
          .replace(/\s*<link\b[^>]*\bhref="https?:\/\/[^"]*"[^>]*>/gi, '')
          .replace(/\s*<noscript>\s*<\/noscript>/gi, '')
          .replace(/\s*<!-- Non-blocking: the app renders at once[^>]*-->/i, '')
          // Assets are relative to the site root: "/app/" would load "/app/assets/...", so drop the trailing slash.
          .replace(
            /<head>/i,
            '<head>\n    <script>(function(){var p=location.pathname;if(p.length>1&&p.slice(-1)==="/")location.replace(p.replace(/\\/+$/,"")+location.search+location.hash)})()</script>',
          )
        const left = out.match(/\b(?:src|href)="(?:https?:)?\/\/[^"]*"/gi)
        if (left) throw new Error(`deweb build: off-chain reference left in index.html: ${left.join(', ')}`)
        return out
      },
    },
  }
}

export default defineConfig(({ mode }) => {
  const deweb = mode === 'deweb'
  return {
    plugins: deweb ? [react(), dewebHtml()] : [react()],
    // DeWEB: relative paths (TapeKit site owner handbook section 2); the default build keeps '/'.
    base: deweb ? './' : '/',
    resolve: {
      // The SDK is consumed from source (TypeScript, .ts imports): '@cerebr/sdk' is its root,
      // '@cerebr/sdk/<module>' one of its modules (tapeout, neuro).
      alias: [
        { find: /^@cerebr\/sdk$/, replacement: `${sdk}/index.ts` },
        { find: /^@cerebr\/sdk\/([a-z]+)$/, replacement: `${sdk}/$1/index.ts` },
      ],
      // sdk/ has its own node_modules; make both sides share the app's viem.
      dedupe: ['viem'],
    },
    server: { fs: { allow: [app, sdk, launch] } },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1200,
      // DeWEB: no source maps (every byte is paid for onchain) and a separate folder.
      ...(deweb ? { outDir: 'dist-deweb', sourcemap: false } : {}),
    },
  }
})
