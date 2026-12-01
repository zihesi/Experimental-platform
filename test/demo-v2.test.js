import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultBrowserExecutable } from '../adapters/acceptance-v2.js';
import { createDemoModelResponder } from '../core/demo-model-v2.js';
import { openModelResultStore } from '../core/model-results-v2.js';
import { createWorkflowV2DependenciesFactory } from '../core/runtime-v2.js';
import { openStore } from '../core/store.js';
import { samplePrd } from '../core/contracts.js';
import { executeV2 } from '../core/workflow-v2.js';

const browser=defaultBrowserExecutable();

test('本地演示模式拒绝把任意需求伪装成固定任务清单结果', () => {
  const respond=createDemoModelResponder();
  assert.throws(() => respond({
    stage:'analyze',
    context:{documentId:'other-document',requirementRevision:1,prd:'开发一个记账应用'},
  }), /只支持配套示例需求 fixtures\/prd\.md/);
});

test('本地演示模式生成真实任务清单源码并通过Chrome验收', {skip:!browser&&'未找到Chrome或Edge'}, async()=>{
  const workspace=mkdtempSync(join(tmpdir(),'demo-v2-'));
  const runStore=openStore(join(workspace,'runs-v2'));
  const factory=createWorkflowV2DependenciesFactory({
    env:{MODEL_MODE:'mock'},browserExecutable:browser,mockResponder:createDemoModelResponder(),
  });
  const dependencies=factory({
    projectId:'demo-project',workspace,runStore,
    resultStore:openModelResultStore(join(workspace,'results')),
  });
  const run=await executeV2({
    documentId:'demo-document',requirementRevision:1,prd:samplePrd,budget:20000,maxRepairs:1,
  },dependencies,{save:run=>runStore.save(run)});
  assert.equal(run.status,'passed');
  assert.deepEqual(run.artifacts.map(item=>item.version),[1,2]);
  assert.equal(run.reports.length,1);
  assert.ok(run.reports[0].checks.every(check=>check.status==='passed'));
  assert.deepEqual(run.calls.map(call=>call.stage),['analyze','plan','build','build','test_plan']);
});
