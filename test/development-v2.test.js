import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDevelopmentAgent } from '../adapters/development-v2.js';
import { createMockModelTransport, createModelGateway } from '../core/model-gateway-v2.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/handoff-v2.json', import.meta.url)));
const run = () => ({ id: crypto.randomUUID(), config: { budget: 20000 }, used: 0, reserved: 0, calls: [] });
const task = fixture.plan.tasks[0];
const criteria = fixture.plan.criteria.filter(item => task.criteria.includes(item.id));
const v1 = {
  schemaVersion: 2, version: 1, parentVersion: null, taskId: task.id, entryFile: 'index.html',
  changedFiles: ['index.html'], files: [{
    path: 'index.html', mediaType: 'text/html',
    content: '<!doctype html><html><body><main id="app"></main></body></html>',
  }],
};

test('开发Agent按任务生成首个静态源码版本', async () => {
  const agent = createDevelopmentAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: () => v1 }) }),
  });
  const artifact = await agent.build({ run: run(), task, criteria, design: fixture.plan.design });
  assert.deepEqual(artifact, v1);
});

test('开发Agent向模型只传递任务相关文件正文和完整文件索引', async () => {
  const previous = { ...v1, version: 1, files: [
    ...v1.files,
    { path: 'app.js', mediaType: 'text/javascript', content: 'const old = true;' },
  ] };
  const seen = [];
  const agent = createDevelopmentAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: request => {
      seen.push(request.context); return { ...previous, version: 2, parentVersion: 1, taskId: task.id, changedFiles: ['index.html'] };
    } }) }),
  });
  await agent.build({ run: run(), task: { ...task, relatedFiles: ['index.html'] }, criteria, previous });
  assert.deepEqual(seen[0].previous.selectedFiles.map(file => file.path), ['index.html']);
  assert.deepEqual(seen[0].previous.fileIndex.map(file => file.path), ['index.html', 'app.js']);
  assert.equal(seen[0].previous.selectedFiles[0].content.includes('<main'), true);
});

test('修复Agent只接收失败项并创建新的父版本', async () => {
  const report = structuredClone(fixture.report);
  report.status = 'failed';
  report.checks[1].status = 'failed';
  report.checks[1].actual = '列表显示甲和乙';
  report.checks[1].failureType = 'business';
  const previous = { ...fixture.artifact, version: 2, parentVersion: 1, taskId: 'T-2' };
  const fixed = { ...fixture.artifact, version: 3, parentVersion: 2, taskId: 'repair' };
  const seen = [];
  const agent = createDevelopmentAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: request => {
      seen.push(request.context); return fixed;
    } }) }),
  });
  const result = await agent.repair({ run: run(), previous, report, plan: fixture.plan, relatedFiles: ['app.js'] });
  assert.deepEqual(result, fixed);
  assert.deepEqual(seen[0].failures.map(item => item.id), ['AC-2']);
  assert.equal(seen[0].previous.selectedFiles.length, 1);
});

test('开发Agent拒绝覆盖父版本或返回错误任务编号', async () => {
  const bad = { ...v1, version: 1, parentVersion: null };
  const agent = createDevelopmentAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: () => bad }) }),
  });
  await assert.rejects(() => agent.build({ run: run(), task, criteria, previous: v1 }),
    error => error.code === 'INVALID_OUTPUT' && /上一版本/.test(error.cause?.message));
});
