import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlanningAgent } from '../adapters/planning-v2.js';
import { createDevelopmentAgent } from '../adapters/development-v2.js';
import { createAcceptanceAgent, createPlaywrightRunner, defaultBrowserExecutable } from '../adapters/acceptance-v2.js';
import { openArtifactStore } from '../core/artifacts-v2.js';
import { createMockModelTransport, createModelGateway } from '../core/model-gateway-v2.js';
import { startArtifactPreview } from '../core/preview-v2.js';
import { executeV2 } from '../core/workflow-v2.js';

const browser = defaultBrowserExecutable();
const requirements = [{ id: 'R-1', statement: '点击新增按钮后显示完成状态。', sourceRef: '需求第1句' }];
const analysis = {
  schemaVersion: 2, analysisVersion: 'analysis-1', documentId: 'doc-demo-1', requirementRevision: 1,
  summary: '一个可以点击新增的静态页面。', requirements, questions: [],
};
const plan = {
  schemaVersion: 2, planVersion: 'plan-1', documentId: 'doc-demo-1', requirementRevision: 1,
  questions: [], design: '静态页面使用外部 JavaScript 响应按钮点击。', requirements,
  criteria: [{
    id: 'AC-1', requirementIds: ['R-1'], priority: 'must', preconditions: [],
    steps: ['点击新增按钮'], expected: '状态区域显示done',
  }],
  tasks: [{
    id: 'T-1', title: '实现按钮交互', goal: '点击按钮后更新状态', dependsOn: [],
    requirementIds: ['R-1'], criteria: ['AC-1'], relatedFiles: ['index.html', 'app.js'],
    doneDefinition: '页面可直接打开，点击按钮后状态区域显示done。',
  }],
};
const artifact = {
  schemaVersion: 2, version: 1, parentVersion: null, taskId: 'T-1', entryFile: 'index.html',
  changedFiles: ['index.html', 'app.js'], files: [
    { path: 'index.html', mediaType: 'text/html', content: '<!doctype html><button id="add">新增</button><output id="state"></output><script src="app.js"></script>' },
    { path: 'app.js', mediaType: 'text/javascript', content: 'document.querySelector("#add").onclick=()=>document.querySelector("#state").textContent="done";' },
  ],
};

function dependencies(outputs, root) {
  const gateway = createModelGateway({ transport: createMockModelTransport({ responder: request => outputs[request.stage] }) });
  return {
    planning: createPlanningAgent({ callModel: gateway }),
    development: createDevelopmentAgent({ callModel: gateway }),
    acceptance: createAcceptanceAgent({ runner: createPlaywrightRunner({ executablePath: browser }) }),
    artifactStore: openArtifactStore(root),
    previewFactory: startArtifactPreview,
    suiteFactory: () => [{ id: 'AC-1', execute: async page => {
      await page.locator('#add').click();
      const actual = await page.locator('#state').textContent();
      if (actual !== 'done') {
        const error = Error('按钮状态不正确'); error.failureType = 'business'; error.actual = actual; throw error;
      }
      return actual;
    } }],
  };
}

test('版本二工作流从需求分析到真实浏览器验收完整通过', { skip: !browser && '未找到 Chrome 或 Edge' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-v2-'));
  const run = await executeV2({
    documentId: 'doc-demo-1', requirementRevision: 1, prd: '点击新增后显示完成状态。',
    budget: 20000, maxRepairs: 1,
  }, dependencies({ analyze: analysis, plan, build: artifact }, root));
  assert.equal(run.status, 'passed');
  assert.equal(run.node, 'deliver');
  assert.equal(run.artifacts.length, 1);
  assert.equal(run.reports[0].status, 'passed');
  assert.equal(run.calls.length, 3);
  assert.equal(run.reserved, 0);
});

test('版本二工作流遇到关键歧义时暂停且不生成代码', async () => {
  const clarification = { ...analysis, questions: ['按钮点击后应该显示什么内容？'] };
  const planningGateway = createModelGateway({
    transport: createMockModelTransport({ responder: () => clarification }),
  });
  const root = mkdtempSync(join(tmpdir(), 'workflow-v2-'));
  const run = await executeV2({
    documentId: 'doc-demo-1', requirementRevision: 1, prd: '增加一个按钮。', budget: 5000, maxRepairs: 1,
  }, {
    planning: createPlanningAgent({ callModel: planningGateway }),
    development: { build() {}, repair() {} }, acceptance: { verify() {} },
    artifactStore: openArtifactStore(root), previewFactory: startArtifactPreview, suiteFactory: () => [],
  });
  assert.equal(run.status, 'clarification');
  assert.equal(run.node, 'stopped');
  assert.equal(run.artifacts.length, 0);
  assert.equal(run.calls.length, 1);
});

test('版本二工作流把浏览器缺陷交回开发并验证修复版本', { skip: !browser && '未找到 Chrome 或 Edge' }, async () => {
  const broken = structuredClone(artifact);
  broken.files[1].content = 'document.querySelector("#add").onclick=()=>document.querySelector("#state").textContent="wrong";';
  const fixed = structuredClone(artifact);
  fixed.version = 2;
  fixed.parentVersion = 1;
  fixed.taskId = 'repair';
  const root = mkdtempSync(join(tmpdir(), 'workflow-v2-'));
  const run = await executeV2({
    documentId: 'doc-demo-1', requirementRevision: 1, prd: '点击新增后显示完成状态。',
    budget: 30000, maxRepairs: 1,
  }, dependencies({ analyze: analysis, plan, build: broken, repair: fixed }, root));
  assert.equal(run.status, 'passed');
  assert.equal(run.repairs, 1);
  assert.deepEqual(run.artifacts.map(item => item.version), [1, 2]);
  assert.deepEqual(run.reports.map(item => item.status), ['failed', 'passed']);
  assert.equal(run.calls.at(-1).stage, 'repair');
});

test('版本二工作流预算不足时在首次模型请求前停止', async () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-v2-'));
  const run = await executeV2({
    documentId: 'doc-demo-1', requirementRevision: 1, prd: '增加一个按钮。', budget: 10, maxRepairs: 1,
  }, dependencies({ analyze: analysis }, root));
  assert.equal(run.status, 'budget_stop');
  assert.equal(run.calls.length, 0);
  assert.equal(run.used, 0);
});
