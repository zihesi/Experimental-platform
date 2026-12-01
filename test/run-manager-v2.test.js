import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackgroundRunManager } from '../core/run-manager-v2.js';
import { openStore } from '../core/store.js';

const input = { documentId: 'doc-1', requirementRevision: 1, budget: 1000, maxRepairs: 1 };

test('后台管理器立即返回运行编号并持续保存检查点', async () => {
  const store = openStore(mkdtempSync(join(tmpdir(), 'run-manager-v2-')));
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const manager = createBackgroundRunManager({ store, execute: async (_input, _dependencies, options) => {
    const run = { schemaVersion: 2, id: options.runId, status: 'running', node: 'plan', events: [], calls: [] };
    options.save(run);
    await barrier;
    const passed = { ...run, status: 'passed', node: 'deliver' };
    options.save(passed);
    return passed;
  } });
  const started = manager.start(input, {}, { metadata: { projectId: 'project-1' } });
  assert.equal(started.status, 'queued');
  assert.equal(manager.get(started.id).status, 'queued');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(manager.get(started.id).status, 'running');
  assert.equal(manager.get(started.id).projectId, 'project-1');
  release();
  assert.equal((await manager.wait(started.id)).status, 'passed');
  assert.equal(manager.isRunning(started.id), false);
});

test('后台执行器抛错时保存失败终态', async () => {
  const store = openStore(mkdtempSync(join(tmpdir(), 'run-manager-v2-')));
  const manager = createBackgroundRunManager({ store, execute: async () => { throw Error('boom'); } });
  const started = manager.start(input, {});
  const result = await manager.wait(started.id);
  assert.equal(result.status, 'failed');
  assert.equal(result.node, 'stopped');
  assert.equal(result.error, 'boom');
});

test('后台管理器把取消信号传给工作流并保留取消状态', async () => {
  const store=openStore(mkdtempSync(join(tmpdir(),'run-manager-v2-')));
  const manager=createBackgroundRunManager({store,execute:async(_input,_dependencies,options)=>{
    await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
    const cancelled={schemaVersion:2,id:options.runId,status:'cancelled',node:'stopped',events:[],calls:[]};
    options.save(cancelled);return cancelled;
  }});
  const started=manager.start(input,{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(manager.cancel(started.id),true);
  assert.equal(manager.get(started.id).status,'cancelling');
  assert.equal((await manager.wait(started.id)).status,'cancelled');
  assert.equal(manager.cancel(started.id),false);
});
