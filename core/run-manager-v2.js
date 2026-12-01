import { randomUUID } from 'node:crypto';
import { executeV2 } from './workflow-v2.js';

export function createBackgroundRunManager({ store, execute = executeV2 }) {
  if (!store?.save || !store?.get || typeof execute !== 'function') throw Error('后台运行管理器依赖不完整');
  const active = new Map();

  function start(input, dependencies, { metadata = {} } = {}) {
    const id = randomUUID();
    const controller = new AbortController();
    const queued = {
      ...metadata, schemaVersion: 2, id, created: new Date().toISOString(), status: 'queued', node: 'receive',
      config: {
        documentId: input.documentId, requirementRevision: input.requirementRevision,
        budget: input.budget, maxRepairs: input.maxRepairs,
      },
      used: 0, reserved: 0, repairs: 0, calls: [], events: [], artifacts: [], reports: [],
    };
    store.save(queued);
    const work = Promise.resolve().then(() => execute(input, dependencies, {
      runId: id,
      signal: controller.signal,
      save: run => store.save({ ...metadata, ...run }),
    })).catch(error => {
      const previous = store.get(id) || queued;
      const failed = {
        ...previous, status: 'failed', node: 'stopped',
        events: [...(previous.events || []), {
          node: 'stopped', message: '后台运行异常终止', time: new Date().toISOString(),
        }],
        error: error.message,
      };
      store.save(failed);
      return failed;
    }).finally(() => active.delete(id));
    active.set(id, { work, controller });
    return { id, status: 'queued' };
  }

  function get(id) { return store.get(id); }
  function isRunning(id) { return active.has(id); }
  async function wait(id) { return active.has(id) ? active.get(id).work : store.get(id); }
  function cancel(id) {
    const current = active.get(id);
    if (!current) return false;
    const run = store.get(id);
    if (run && ['queued','running'].includes(run.status)) {
      store.save({ ...run, status:'cancelling', events:[...(run.events||[]),{
        node:run.node, message:'已请求取消，正在安全停止', time:new Date().toISOString(),
      }] });
    }
    current.controller.abort();
    return true;
  }
  return { start, get, isRunning, wait, cancel };
}
