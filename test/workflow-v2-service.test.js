import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProjects } from '../core/projects.js';
import { createWorkflowV2Service } from '../core/workflow-v2-service.js';

test('版本二服务按项目隔离后台运行并持久化结果', async () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-service-v2-'));
  const projects = openProjects(root);
  const folder = mkdtempSync(join(tmpdir(), 'workflow-project-v2-'));
  const project = projects.create('版本二项目', folder);
  const service = createWorkflowV2Service({
    projects,
    dependenciesFactory: () => ({}),
  });
  const started = service.start(project.id, {
    documentId: 'doc-1', requirementRevision: 1, prd: '需求', budget: 100, maxRepairs: 0,
  });
  assert.match(started.id, /^[0-9a-f-]{36}$/);
  const result = await new Promise(resolve => {
    const timer = setInterval(() => {
      const run = service.get(project.id, started.id);
      if (run?.status === 'failed') { clearInterval(timer); resolve(run); }
    }, 5);
  });
  assert.equal(result.projectId, project.id);
  assert.equal(result.status, 'failed');
  assert.equal(service.running(project.id, started.id), false);
  assert.equal(service.list(project.id).length, 1);
});
