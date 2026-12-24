import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [
    react(),
    { name: 'app-name', transformIndexHtml: (html) => html.replace('%APP_NAME%', packageJson.productName) },
  ],
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'esnext',
    // The default of 500 kB is for websites. These files load from the user's own disk.
    chunkSizeWarningLimit: 1500,
  },
});
