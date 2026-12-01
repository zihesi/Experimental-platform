import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openArtifactStore } from '../core/artifacts-v2.js';
import { startArtifactPreview } from '../core/preview-v2.js';

const artifact = {
  schemaVersion: 2, version: 1, parentVersion: null, taskId: 'T-1', entryFile: 'index.html',
  changedFiles: ['index.html', 'app.js'], files: [
    { path: 'index.html', mediaType: 'text/html', content: '<!doctype html><script src="app.js"></script>' },
    { path: 'app.js', mediaType: 'text/javascript', content: 'window.previewReady = true;' },
  ],
};

test('预览服务器只提供指定版本文件并返回安全响应头', async () => {
  const store = openArtifactStore(mkdtempSync(join(tmpdir(), 'preview-v2-')));
  store.save('run-1', artifact);
  const preview = await startArtifactPreview({ store, runId: 'run-1', version: 1 });
  try {
    const page = await fetch(preview.url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(await page.text(), /app\.js/);
    const js = await fetch(`http://127.0.0.1:${preview.port}/app.js`);
    assert.equal(js.status, 200);
    assert.match(await js.text(), /previewReady/);
    assert.equal((await fetch(`http://127.0.0.1:${preview.port}/missing.js`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${preview.port}/../manifest.json`)).status, 404);
  } finally { await preview.close(); }
});
