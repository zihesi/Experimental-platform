import http from 'node:http';
import { openArtifactStore } from './artifacts-v2.js';

const contentTypes = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8' };
const extensionType = path => contentTypes[path.split('.').pop()] || 'application/octet-stream';

function responseHeaders(type) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
  };
}

export async function startArtifactPreview({ store, runId, version, host = '127.0.0.1', port = 0 }) {
  if (!store || typeof store.read !== 'function') throw Error('预览需要源码产物存储器');
  const entry = store.read(runId, version);
  if (!entry || entry.mediaType !== 'text/html') throw Error('预览产物缺少 HTML 入口');
  const server = http.createServer((request, response) => {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, responseHeaders('text/plain; charset=utf-8')).end('Method Not Allowed');
      return;
    }
    const url = new URL(request.url, `http://${host}`);
    const path = decodeURIComponent(url.pathname.replace(/^\/+/, '')) || entry.path;
    const file = store.read(runId, version, path);
    if (!file) {
      response.writeHead(404, responseHeaders('text/plain; charset=utf-8')).end('Not Found');
      return;
    }
    const type = file.mediaType === 'text/html' ? contentTypes.html :
      file.mediaType === 'text/css' ? contentTypes.css :
        file.mediaType === 'text/javascript' ? contentTypes.js : extensionType(file.path);
    response.writeHead(200, responseHeaders(type));
    if (request.method === 'HEAD') response.end();
    else response.end(file.content);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  return {
    url: `http://${host}:${address.port}/${entry.path}`,
    port: address.port,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
