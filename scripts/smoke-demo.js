import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createDemoModelResponder } from '../core/demo-model-v2.js';
import { checkEnvironment } from '../core/preflight-v2.js';
import { createWorkflowV2DependenciesFactory } from '../core/runtime-v2.js';
import { createWorkflowV2Service } from '../core/workflow-v2-service.js';
import { createServer } from '../server.js';

const env = {
  ...process.env,
  WORKFLOW_V2_ENABLED: '1',
  WORKFLOW_V2_DEMO: '1',
  MODEL_MODE: 'mock',
};
const root = mkdtempSync(join(process.cwd(), '.smoke-demo-'));
const projectFolder = join(root, 'project');
mkdirSync(projectFolder);

let server;
async function closeServer() {
  if (!server) return;
  await new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
}

async function main() {
  const preflight = checkEnvironment({ env });
  for (const check of preflight.checks) console.log(`${check.passed ? '✓' : '✗'} ${check.message}`);
  assert.equal(preflight.ok, true, '本地演示环境检查未通过');

  const dependenciesFactory = createWorkflowV2DependenciesFactory({
    env,
    mockResponder: createDemoModelResponder(),
  });
  server = createServer(join(root, 'projects'), join(root, 'legacy-runs'), {
    workflowV2Mode: 'demo',
    workflowV2Factory: projects => createWorkflowV2Service({ projects, dependenciesFactory }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function request(path, input) {
    const response = await fetch(origin + path, input === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw Error(`${path} 返回 ${response.status}：${await response.text()}`);
    return response;
  }
  async function json(path, input) { return (await request(path, input)).json(); }

  const home = await request('/');
  assert.match(await home.text(), /协作台 · 项目工作区/);
  const config = await json('/api/config');
  assert.equal(config.workflowV2, true);
  assert.equal(config.workflowV2Mode, 'demo');

  const project = await json('/api/projects', { name: '自动烟雾测试', folder: projectFolder });
  const detail = await json(`/api/projects/${project.id}`);
  const chat = detail.chats[0];
  const prd = readFileSync(new URL('../fixtures/prd.md', import.meta.url));
  const document = await json(`/api/projects/${project.id}/documents`, {
    name: '演示需求.md',
    data: prd.toString('base64'),
  });
  const thread = await json(`/api/projects/${project.id}/chats/${chat.id}/runs-v2`, {
    documentId: document.id,
    budget: 20000,
    maxRepairs: 1,
  });
  const runId = thread.messages.at(-1).runId;
  const runPath = `/api/projects/${project.id}/runs-v2/${runId}`;
  const deadline = Date.now() + 60000;
  const terminal = new Set(['passed', 'failed', 'blocked', 'budget_stop', 'repair_limit', 'clarification', 'cancelled']);
  let run;
  while (Date.now() < deadline) {
    run = await json(runPath);
    if (terminal.has(run.status)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(run && terminal.has(run.status), '版本二运行在 60 秒内未结束');
  assert.equal(run.status, 'passed', run.events?.at(-1)?.message || '版本二运行未通过');
  assert.equal(run.calls.length, 5);
  assert.deepEqual(run.artifacts.map(item => item.version), [1, 2]);
  assert.ok(run.reports[0].checks.every(check => check.status === 'passed'));

  const source = await request(`${runPath}/artifacts/2/`);
  assert.match(await source.text(), /任务清单/);
  console.log(`✓ HTTP 工作流通过（${run.calls.length} 次演示调用、${run.artifacts.length} 个源码版本、${run.reports[0].checks.length} 项浏览器验收）`);
}

try {
  await main();
  console.log('演示烟雾测试：通过');
} catch (error) {
  console.error(`演示烟雾测试：失败\n${error.stack || error.message}`);
  process.exitCode = 1;
} finally {
  await closeServer();
  rmSync(root, { recursive: true, force: true });
}
