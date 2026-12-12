// Build "fichier unique" : tout (page, style, code, Stockfish) dans un seul .html
// qui s'ouvre par double-clic, sans serveur. Voir scripts/inline.mjs.
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist-single',
    emptyOutDir: true,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 100000,
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
});
