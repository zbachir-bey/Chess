import { defineConfig } from 'vite';

// base './' : le site fonctionne dans un sous-dossier (GitHub Pages : /Chess/).
export default defineConfig({
  base: './',
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 900 },
});
