import { defineConfig } from 'vite'

// All game assets are imported by source or included in the release allowlist.
// This game has no browser-accessible configuration or third-party endpoints.
export default defineConfig(({ mode }) => ({
  publicDir: false,
  envDir: false,
  envPrefix: [],
  build: {
    sourcemap: false,
    assetsInlineLimit: (path) => (path.endsWith('.wav') ? mode === 'production' : undefined),
  },
  server: { host: '127.0.0.1', cors: false },
  preview: { host: '127.0.0.1', cors: false },
}))
