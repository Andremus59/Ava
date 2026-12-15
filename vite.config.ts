import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const resolvedGeminiKey =
    env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY || env.API_KEY || '';

  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies needed runtime fallback assets into dist/ without bloating dist/
      // with unused source images or desktop-only icon binaries.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {
              recursive: true,
              force: true,
              filter: (src) => {
                const base = path.basename(src);
                return (
                  base !== 'companion_portrait_studio_1796348572950.jpg' &&
                  base !== 'icon.ico'
                );
              },
            });
          }
        },
      },
    ],
    resolve: {
      dedupe: ['three'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
        'three/addons/loaders/DRACOLoader.js': path.resolve(
          import.meta.dirname,
          'src/shims/dracoLoaderShim.ts'
        ),
        'three/examples/jsm/loaders/DRACOLoader.js': path.resolve(
          import.meta.dirname,
          'src/shims/dracoLoaderShim.ts'
        ),
      },
    },
    optimizeDeps: {
      exclude: ['@met4citizen/talkinghead'],
    },
    build: {
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/three') || id.includes('node_modules/@met4citizen/talkinghead')) {
              return 'vendor-3d';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/scheduler')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
