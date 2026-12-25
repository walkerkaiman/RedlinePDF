import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
  build: {
    target: 'esnext',
    sourcemap: false,
    rolldownOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          if (id.includes('node_modules/konva') || id.includes('node_modules/pdfjs-dist') || id.includes('node_modules/pdf-lib')) {
            return 'vendor';
          }
          return undefined;
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
});
