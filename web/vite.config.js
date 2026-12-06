import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The CC BY notices live beside the models they cover so both editions share one
// copy. Vite never emits them on its own, so copy them into the bundle and serve
// the same paths during dev and preview. Without this the visible character
// credit is a dead link in production, which breaks the licence obligation.
const LICENSE_DIR = fileURLToPath(new URL('../assets/models', import.meta.url));
const LICENSE_ROUTE = '/assets/models/';
const LICENSE_FILES = ['LICENSE-cyberpunk.txt', 'alternates/LICENSE-yiqi.txt', 'alternates/LICENSE-girl.txt'];

function licenseNotices() {
  const send = (request, response, next) => {
    if (!request.url || !request.url.startsWith(LICENSE_ROUTE)) return next();
    const name = decodeURIComponent(request.url.slice(LICENSE_ROUTE.length).split('?')[0]);
    if (!LICENSE_FILES.includes(name)) return next();
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    createReadStream(`${LICENSE_DIR}/${name}`).on('error', next).pipe(response);
  };
  return {
    name: 'bundle-license-notices',
    configureServer(server) { server.middlewares.use(send); },
    configurePreviewServer(server) { server.middlewares.use(send); },
    generateBundle() {
      for (const name of LICENSE_FILES) {
        const path = `${LICENSE_DIR}/${name}`;
        if (!existsSync(path)) throw new Error(`missing licence notice: ${path}`);
        this.emitFile({ type: 'asset', fileName: `assets/models/${name}`, source: readFileSync(path) });
      }
    },
  };
}

// A build stamp, shown in the UI and on the test hook.
//
// Twice now a change was reported as invisible and we could not tell whether the
// deployed bundle had reached the browser or the change was simply too subtle. The
// commit and build time settle it in one glance instead of another round of guessing.
const BUILD_STAMP = `${(process.env.GITHUB_SHA || 'local').slice(0, 7)} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`;

export default defineConfig({
  base: './',
  define: { __BUILD_STAMP__: JSON.stringify(BUILD_STAMP) },
  plugins: [licenseNotices()],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
    fs: { allow: ['..'] },
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 850,
  },
});
