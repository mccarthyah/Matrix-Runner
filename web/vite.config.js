import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The CC BY notices live beside the models they cover so both editions share one
// copy. Vite never emits them on its own, so copy them into the bundle and serve
// the same paths during dev and preview. Without this the visible character
// credit is a dead link in production, which breaks the licence obligation.
const LICENSE_DIR = fileURLToPath(new URL('../assets/models', import.meta.url));
const LICENSE_ROUTE = '/assets/models/';
const LICENSE_FILES = ['LICENSE-cyberpunk.txt', 'alternates/LICENSE-yiqi.txt', 'alternates/LICENSE-police-bot.txt'];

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

export default defineConfig({
  base: './',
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
