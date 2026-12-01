import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  orderTasksV2, validArtifactPath, validateArtifactV2, validatePlanV2, validateReportV2,
} from '../core/contracts-v2.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/handoff-v2.json', import.meta.url)));

test('版本二交接样例通过规划、产物和报告校验', () => {
  assert.deepEqual(orderTasksV2(fixture.plan).map(task => task.id), ['T-1', 'T-2']);
  assert.equal(validateArtifactV2(fixture.artifact, { previousVersion: 1, taskId: 'T-2' }), fixture.artifact);
  assert.equal(validateReportV2(fixture.report, fixture), fixture.report);
});

test('版本二规划拒绝循环依赖和未覆盖需求', () => {
  const cyclic = structuredClone(fixture.plan);
  cyclic.tasks[0].dependsOn.push('T-2');
  assert.throws(() => orderTasksV2(cyclic), /依赖/);
  const uncovered = structuredClone(fixture.plan);
  uncovered.tasks[1].requirementIds = ['R-2'];
  assert.throws(() => validatePlanV2(uncovered), /未分配/);
});

test('版本二产物拒绝目录穿越、缺少入口和错误父版本', () => {
  for (const path of ['../server.js', '/index.html', 'C:/index.html', 'src\\app.js', 'src//app.js']) {
    assert.equal(validArtifactPath(path), false);
  }
  const missingEntry = structuredClone(fixture.artifact);
  missingEntry.entryFile = 'missing.html';
  assert.throws(() => validateArtifactV2(missingEntry), /入口/);
  assert.throws(() => validateArtifactV2(fixture.artifact, { previousVersion: 2 }), /上一版本/);
});

test('版本二报告拒绝缺失验收项和错误汇总状态', () => {
  const incomplete = structuredClone(fixture.report);
  incomplete.checks.pop();
  assert.throws(() => validateReportV2(incomplete, fixture), /完整覆盖/);
  const wrongStatus = structuredClone(fixture.report);
  wrongStatus.status = 'failed';
  assert.throws(() => validateReportV2(wrongStatus, fixture), /汇总状态/);
});
