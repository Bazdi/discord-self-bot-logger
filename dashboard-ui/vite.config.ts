import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3333',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3333',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@floating-ui')) {
            return 'vendor-radix';
          }
          if (
            id.includes('react-router') ||
            id.includes('react-dom') ||
            id.includes('/react/') ||
            id.includes('scheduler') ||
            id.includes('@remix-run') ||
            id.includes('react-is') ||
            id.includes('use-sync-external-store')
          ) {
            return 'vendor-react';
          }
          if (
            id.includes('recharts') ||
            id.includes('d3-') ||
            id.includes('internmap') ||
            id.includes('react-smooth') ||
            id.includes('victory-vendor') ||
            id.includes('decimal.js')
          ) {
            return 'vendor-charts';
          }
          if (id.includes('@radix-ui')) {
            return 'vendor-radix';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('socket.io') || id.includes('engine.io')) {
            return 'vendor-socket';
          }
          return 'vendor';
        },
      },
    },
  },
});
