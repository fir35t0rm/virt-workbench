import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: 'src/main/main.ts',
    outDir: 'dist/main',
    emptyOutDir: true,
    target: 'node22',
    rolldownOptions: {
      external: ['electron', 'ws', /^node:/],
      output: { format: 'cjs', entryFileNames: 'main.cjs' },
    },
  },
});
