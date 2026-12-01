import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openModelResultStore } from '../core/model-results-v2.js';
import { createWorkflowV2DependenciesFactory } from '../core/runtime-v2.js';
import { openStore } from '../core/store.js';

test('版本二运行依赖默认拒绝未配置的生产模拟模式', () => {
  assert.throws(() => createWorkflowV2DependenciesFactory({ env: {}, browserExecutable: 'browser.exe' }), /只用于自动测试/);
});

test('版本二运行依赖可用模拟传输器组装用于测试', () => {
  const workspace=mkdtempSync(join(tmpdir(),'runtime-v2-'));
  const runStore=openStore(join(workspace,'runs'));
  const factory=createWorkflowV2DependenciesFactory({
    env:{MODEL_MODE:'mock'},browserExecutable:'browser.exe',mockResponder:()=>({}),
  });
  const dependencies=factory({
    projectId:'project-1',workspace,runStore,
    resultStore:openModelResultStore(join(workspace,'results')),
  });
  assert.equal(typeof dependencies.planning.analyze,'function');
  assert.equal(typeof dependencies.development.build,'function');
  assert.equal(typeof dependencies.acceptance.verify,'function');
  assert.equal(typeof dependencies.suiteFactory,'function');
  assert.equal(typeof dependencies.artifactStore.save,'function');
});

test('版本二运行依赖接受完整真实模型配置但不提前发送请求', () => {
  let requested=false;
  const factory=createWorkflowV2DependenciesFactory({
    env:{
      MODEL_MODE:'live',MODEL_API_URL:'https://model.example/v1/chat/completions',
      MODEL_API_KEY:'secret',MODEL_NAME:'example-model',MODEL_TIMEOUT_MS:'5000',
    },
    browserExecutable:'browser.exe',
    fetchImpl:async()=>{requested=true;throw Error('不应在组装阶段请求');},
  });
  assert.equal(typeof factory,'function');
  assert.equal(requested,false);
});

test('取消中的运行不会被模型检查点改回运行中', () => {
  const workspace=mkdtempSync(join(tmpdir(),'runtime-v2-'));
  const runStore=openStore(join(workspace,'runs'));
  const runId='00000000-0000-4000-8000-000000000001';
  runStore.save({id:runId,created:new Date().toISOString(),status:'cancelling',events:[]});
  const factory=createWorkflowV2DependenciesFactory({
    env:{MODEL_MODE:'mock'},browserExecutable:'browser.exe',mockResponder:()=>({}),
  });
  const dependencies=factory({projectId:'project-1',workspace,runStore,
    resultStore:openModelResultStore(join(workspace,'results'))});
  return dependencies.planning.analyze({
    run:{id:runId,config:{budget:5000},status:'running',used:0,reserved:0,calls:[]},
    documentId:'doc-1',requirementRevision:1,prd:'需求',
  }).catch(()=>{}).then(()=>assert.equal(runStore.get(runId).status,'cancelling'));
});
