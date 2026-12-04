import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: '../../art/out',
  // A new id each build; art is requested with ?v=<id>, so browsers can cache it forever.
  define: { __V__: JSON.stringify(Date.now().toString(36)) },
  server: { host: true, proxy: { '/ws': { target: 'ws://localhost:8090', ws: true } } },
  build: { outDir: 'dist', assetsInlineLimit: 0, target: 'es2022' },
})
