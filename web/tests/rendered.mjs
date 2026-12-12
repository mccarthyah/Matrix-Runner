import { createServer } from 'vite';

// Serve test fixtures directly. The production bundle omits the test pages.
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
try {
  await server.listen();
  process.env.TEST_URL = `http://127.0.0.1:${server.httpServer.address().port}`;
  await import('./menu.browser.mjs');
  await import('./laneLighting.browser.mjs');
} finally {
  await server.close();
}
