import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPlanningAgent } from '../adapters/planning-v2.js';
import { createMockModelTransport, createModelGateway } from '../core/model-gateway-v2.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/handoff-v2.json', import.meta.url)));
const run = () => ({ id: crypto.randomUUID(), config: { budget: 10000 }, used: 0, reserved: 0, calls: [] });
const clearAnalysis = {
  schemaVersion: 2, analysisVersion: 'analysis-1', documentId: 'doc-bookmarks-1', requirementRevision: 1,
  summary: '带标签筛选和本地持久化的书签单页应用。', requirements: fixture.plan.requirements, questions: [],
};

test('需求分析只为关键歧义返回澄清问题', async () => {
  const analysis = { ...clearAnalysis, questions: ['选择多个标签时，是满足任意标签还是全部标签？'] };
  const agent = createPlanningAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: () => analysis }) }),
  });
  const currentRun = run();
  assert.deepEqual(await agent.analyze({
    run: currentRun, documentId: analysis.documentId, requirementRevision: 1, prd: '书签可以按多个标签筛选。',
  }), analysis);
  assert.equal(currentRun.calls[0].role, 'requirements');
  assert.equal(currentRun.calls[0].stage, 'analyze');
  await assert.rejects(() => agent.plan({ run: currentRun, analysis }), /仍需用户澄清/);
});

test('规划节点只使用结构化需求并生成可排序规划', async () => {
  const outputs = [clearAnalysis, fixture.plan];
  const seen = [];
  const agent = createPlanningAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: request => {
      seen.push(request.context);
      return outputs.shift();
    } }) }),
  });
  const currentRun = run();
  const analysis = await agent.analyze({
    run: currentRun, documentId: 'doc-bookmarks-1', requirementRevision: 1, prd: '完整书签需求',
  });
  const plan = await agent.plan({ run: currentRun, analysis });
  assert.deepEqual(plan, fixture.plan);
  assert.equal(seen[1].prd, undefined);
  assert.deepEqual(seen[1].requirements, clearAnalysis.requirements);
  assert.deepEqual(currentRun.calls.map(call => call.role), ['requirements', 'architect']);
});

test('规划节点拒绝模型篡改结构化需求', async () => {
  const changed = structuredClone(fixture.plan);
  changed.requirements[0].statement = '被模型改写的需求';
  const agent = createPlanningAgent({
    callModel: createModelGateway({ transport: createMockModelTransport({ responder: () => changed }) }),
  });
  await assert.rejects(() => agent.plan({ run: run(), analysis: clearAnalysis }), /结构校验/);
});
