import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAcceptanceAgent, createPlaywrightRunner, defaultBrowserExecutable } from '../adapters/acceptance-v2.js';
import { openArtifactStore } from '../core/artifacts-v2.js';
import { startArtifactPreview } from '../core/preview-v2.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/handoff-v2.json', import.meta.url)));
const browser = defaultBrowserExecutable();

test('浏览器验收Agent可执行真实页面并生成逐项报告', { skip: !browser && '未找到 Chrome 或 Edge' }, async () => {
  const artifact = {
    schemaVersion: 2, version: 1, parentVersion: null, taskId: 'T-1', entryFile: 'index.html',
    changedFiles: ['index.html', 'app.js'], files: [
      { path: 'index.html', mediaType: 'text/html', content: '<!doctype html><button id="add">新增</button><output id="state"></output><script src="app.js"></script>' },
      { path: 'app.js', mediaType: 'text/javascript', content: 'document.querySelector("#add").onclick=()=>document.querySelector("#state").textContent="done";' },
    ],
  };
  const plan = {
    ...fixture.plan, requirements: [fixture.plan.requirements[0]], criteria: [fixture.plan.criteria[0]],
    tasks: [{ ...fixture.plan.tasks[0], criteria: ['AC-1'] }],
  };
  const store = openArtifactStore(mkdtempSync(join(tmpdir(), 'acceptance-v2-')));
  store.save('run-browser', artifact);
  const preview = await startArtifactPreview({ store, runId: 'run-browser', version: 1 });
  try {
    const agent = createAcceptanceAgent({ runner: createPlaywrightRunner({ executablePath: browser }) });
    const report = await agent.verify({
      plan, artifact, preview, runId: 'run-browser',
      suite: [{ id: 'AC-1', execute: async page => {
        await page.locator('#add').click();
        return page.locator('#state').textContent();
      } }],
    });
    assert.equal(report.status, 'passed');
    assert.equal(report.checks[0].actual, 'done');
    assert.equal(report.checks[0].failureType, null);
    assert.ok(report.checks[0].evidence.length);
  } finally { await preview.close(); }
});
