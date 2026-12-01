import { join } from 'node:path';
import { openStore } from './store.js';
import { openModelResultStore } from './model-results-v2.js';
import { createBackgroundRunManager } from './run-manager-v2.js';

export function createWorkflowV2Service({ projects, dependenciesFactory }) {
  if (!projects?.workspace || typeof dependenciesFactory !== 'function') throw Error('版本二服务依赖不完整');
  const sessions = new Map();
  function session(projectId) {
    if (!sessions.has(projectId)) {
      const workspace = projects.workspace(projectId);
      const root = join(workspace, 'runs-v2');
      const runStore = openStore(root);
      const resultStore = openModelResultStore(join(root, 'model-results'));
      const dependencies = dependenciesFactory({ projectId, workspace, resultStore, runStore });
      sessions.set(projectId, {
        manager: createBackgroundRunManager({ store: runStore }), dependencies, runStore,
      });
    }
    return sessions.get(projectId);
  }
  function start(projectId, input, metadata = {}) {
    const current = session(projectId);
    return current.manager.start(input, current.dependencies, { metadata: { projectId, ...metadata } });
  }
  function get(projectId, runId) { return session(projectId).manager.get(runId); }
  function list(projectId) { return session(projectId).runStore.all(); }
  function running(projectId, runId) { return session(projectId).manager.isRunning(runId); }
  function cancel(projectId, runId) { return session(projectId).manager.cancel(runId); }
  function readArtifact(projectId, runId, version, path) {
    const current = session(projectId);
    if (!current.runStore.get(runId)) return null;
    if (!current.dependencies.artifactStore?.read) throw Error('版本二服务缺少源码产物存储器');
    return current.dependencies.artifactStore.read(runId, version, path);
  }
  return { start, get, list, running, cancel, readArtifact };
}
