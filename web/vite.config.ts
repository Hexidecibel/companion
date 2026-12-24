/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { minifyShaders } from './scripts/glsl-min.mjs';
import pkg from './package.json';

/**
 * Herald's voice activity detection (Silero via @ricky0123/vad-web) loads a
 * worklet, an ONNX model and the onnxruntime-web WASM at runtime. Ship them
 * from our own origin under <base>vad/ (never a CDN): emitted into the build,
 * served from node_modules in dev.
 */
const VAD_ASSETS: Record<string, string> = {
  'vad/vad.worklet.bundle.min.js': 'node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js',
  'vad/silero_vad_v5.onnx': 'node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx',
  'vad/ort-wasm-simd-threaded.wasm': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
  'vad/ort-wasm-simd-threaded.mjs': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
};

const VAD_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
};

/** The licence of every bundled theme font travels with it, as the OFL asks. */
function fontLicences(): Plugin {
  return {
    name: 'font-licences',
    generateBundle() {
      const css = readFileSync(resolve(__dirname, 'src/styles/theme-fonts.css'), 'utf8');
      for (const name of new Set([...css.matchAll(/@fontsource\/([\w-]+)\//g)].map((m) => m[1]))) {
        this.emitFile({ type: 'asset', fileName: `licences/${name}.txt`, source: readFileSync(resolve(__dirname, 'node_modules/@fontsource', name, 'LICENSE')) });
      }
    },
  };
}

/** In development as well, so that what is looked at is what is shipped. */
function smallShaders(): Plugin {
  return {
    name: 'small-shaders',
    enforce: 'pre',
    transform: (code, id) => (/\/themes\/scenes\/\w+\.ts$/.test(id) ? { code: minifyShaders(code), map: null } : null),
  };
}

function heraldVadAssets(): Plugin {
  return {
    name: 'herald-vad-assets',
    generateBundle() {
      for (const [fileName, src] of Object.entries(VAD_ASSETS)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(__dirname, src)) });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url || '').split('?')[0];
        const hit = Object.keys(VAD_ASSETS).find((k) => path.endsWith('/' + k));
        if (!hit) return next();
        const file = resolve(__dirname, VAD_ASSETS[hit]);
        const ext = hit.slice(hit.lastIndexOf('.'));
        res.setHeader('Content-Type', VAD_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Content-Length', String(statSync(file).size));
        createReadStream(file).pipe(res);
      });
    },
  };
}

/**
 * Herald's echo canceller (@ennuicastr/webrtcaec3.js) embeds its WASM as a
 * 227 KB base64 data URI that cannot be used inside an AudioWorklet (the page
 * fetches the .wasm file and hands the bytes over instead). Drop the dead copy
 * from the worklet bundle.
 */
function heraldAecStrip(): Plugin {
  return {
    name: 'herald-aec-strip',
    transform(code, id) {
      if (!/webrtcaec3-[\d.]+\.js$/.test(id.split('?')[0])) return null;
      const out = code.replace(/WebRtcAec3Wasm\s*=\s*"data:application\/wasm;base64,[A-Za-z0-9+/=]*"/, 'WebRtcAec3Wasm=""');
      return out === code ? null : { code: out, map: null };
    },
  };
}

/**
 * The compiled theme is cached for the first paint. The cache carries this
 * number, made from everything that decides what is in it, so an app update
 * never paints a mix of old and new variables. Used by themes/apply.ts and, put
 * in here, by the script in index.html.
 */
function themeCacheVersion(): string {
  const dir = resolve(__dirname, 'src/themes');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts')).sort().map((f) => resolve(dir, f));
  files.push(resolve(__dirname, 'src/styles/variables.css'), resolve(__dirname, 'src/styles/theme-tokens.css'));
  const hash = createHash('sha256');
  for (const f of files) hash.update(readFileSync(f));
  return hash.digest('hex').slice(0, 12);
}
const THEME_CACHE_VERSION = themeCacheVersion();

function themeFirstPaint(): Plugin {
  return {
    name: 'theme-first-paint',
    transformIndexHtml: (html) => html.replaceAll('%THEME_CACHE_VERSION%', THEME_CACHE_VERSION),
  };
}

export default defineConfig({
  plugins: [react(), heraldVadAssets(), themeFirstPaint(), smallShaders(), fontLicences()],
  // Worker / worklet bundles get their own plugin list.
  worker: { plugins: () => [heraldAecStrip()] },
  resolve: {
    alias: [
      // The "bundle" ORT build references its 14 MB wasm via import.meta.url,
      // which Vite would emit a second time; this build loads it only from
      // env.wasm.wasmPaths (our <base>vad/ copy).
      { find: /^onnxruntime-web\/wasm$/, replacement: resolve(__dirname, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs') },
    ],
  },
  base: '/web/',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __THEME_CACHE_VERSION__: JSON.stringify(THEME_CACHE_VERSION),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    proxy: {
      '/ws': {
        target: 'ws://localhost:9877',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // This machine exports NODE_ENV=production globally, which loads React's
    // production build (no act()) and breaks hook/component tests.
    env: { NODE_ENV: 'test' },
    // Cap workers so parallel agents do not thrash the box (TEST_WORKERS overrides; uncapped in CI).
    maxWorkers: process.env.CI ? undefined : Number(process.env.TEST_WORKERS ?? 4),
  },
});
