import { randomUUID } from 'node:crypto';
import { ModelBudgetStop } from './model-gateway-v2.js';
import { orderTasksV2, workflowSchemaVersion } from './contracts-v2.js';

class WorkflowCancelled extends Error {}

function validInput(input) {
  if (!input || typeof input !== 'object' || typeof input.documentId !== 'string' || !input.documentId.trim() ||
      !Number.isSafeInteger(input.requirementRevision) || input.requirementRevision < 1 ||
      typeof input.prd !== 'string' || !input.prd.trim() ||
      !Number.isSafeInteger(input.budget) || input.budget < 0 ||
      !Number.isSafeInteger(input.maxRepairs) || input.maxRepairs < 0 || input.maxRepairs > 10 ||
      !Array.isArray(input.answers ?? [])) throw Error('版本二运行输入无效');
  return {
    documentId: input.documentId.trim(), requirementRevision: input.requirementRevision,
    prd: input.prd.trim(), answers: input.answers ?? [], budget: input.budget, maxRepairs: input.maxRepairs,
  };
}

function requiredDependencies(dependencies) {
  const { planning, development, acceptance, artifactStore, previewFactory, suiteFactory } = dependencies || {};
  if (!planning?.analyze || !planning?.plan || !development?.build || !development?.repair ||
      !acceptance?.verify || !artifactStore?.save || typeof previewFactory !== 'function' ||
      typeof suiteFactory !== 'function') throw Error('版本二工作流依赖不完整');
  return { planning, development, acceptance, artifactStore, previewFactory, suiteFactory };
}

export async function executeV2(input, dependencies, { save = () => {}, runId = randomUUID(), signal } = {}) {
  const config = validInput(input);
  const { planning, development, acceptance, artifactStore, previewFactory, suiteFactory } = requiredDependencies(dependencies);
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(runId)) throw Error('版本二运行编号无效');
  const run = {
    schemaVersion: workflowSchemaVersion,
    id: runId,
    created: new Date().toISOString(),
    config: {
      documentId: config.documentId, requirementRevision: config.requirementRevision,
      budget: config.budget, maxRepairs: config.maxRepairs,
    },
    node: 'receive', status: 'running', used: 0, reserved: 0, repairs: 0,
    calls: [], events: [], analysis: null, plan: null, artifacts: [], reports: [],
  };

  async function record(node, message) {
    if (signal?.aborted) throw new WorkflowCancelled('运行已由用户取消');
    run.node = node;
    run.events.push({ node, message, time: new Date().toISOString() });
    await save(run);
  }
  async function finish(status, message) {
    run.status = status;
    run.node = status === 'passed' ? 'deliver' : 'stopped';
    run.events.push({ node: run.node, message, time: new Date().toISOString() });
    await save(run);
    return run;
  }
  function relevantCriteria(task) {
    return run.plan.criteria.filter(item => task.criteria.includes(item.id));
  }
  function relatedFilesFor(checks) {
    const failedIds = new Set(checks.filter(check => check.status !== 'passed').map(check => check.id));
    return [...new Set(run.plan.tasks.filter(task => task.criteria.some(id => failedIds.has(id)))
      .flatMap(task => task.relatedFiles))];
  }
  let frozenSuite = null;
  async function verify(artifact) {
    await record('preview', `正在准备源码产物 v${artifact.version} 的隔离预览`);
    const preview = await previewFactory({ store: artifactStore, runId: run.id, version: artifact.version });
    try {
      await record('verify', `正在验收源码产物 v${artifact.version}`);
      frozenSuite ??= await suiteFactory({ run, plan: run.plan, artifact });
      return await acceptance.verify({ plan: run.plan, artifact, preview, suite: frozenSuite, runId: run.id });
    } finally { await preview.close(); }
  }

  try {
    await record('receive', '已接收需求文档引用');
    await record('clarify', '正在分析需求和关键歧义');
    run.analysis = await planning.analyze({
      run, documentId: config.documentId, requirementRevision: config.requirementRevision,
      prd: config.prd, answers: config.answers,
    });
    if (run.analysis.questions.length) return finish('clarification', run.analysis.questions.join(' '));

    await record('plan', '正在生成开发任务和验收标准');
    run.plan = await planning.plan({ run, analysis: run.analysis });
    const tasks = orderTasksV2(run.plan);
    await record('validate_plan', `规划校验通过，共 ${tasks.length} 项任务`);

    let previous = null;
    for (const task of tasks) {
      await record('build', `正在执行开发任务 ${task.id}`);
      const artifact = await development.build({
        run, task, criteria: relevantCriteria(task), design: run.plan.design, previous,
      });
      await record('validate_artifact', `正在校验源码产物 v${artifact.version}`);
      const manifest = artifactStore.save(run.id, artifact);
      run.artifacts.push(manifest);
      previous = artifact;
      await save(run);
    }

    while (true) {
      const report = await verify(previous);
      run.reports.push(report);
      await save(run);
      await record('decide', `v${previous.version} 验收结果为 ${report.status}`);
      if (report.status === 'passed') return finish('passed', '全部必做验收项通过');
      if (report.status === 'blocked') return finish('blocked', '验收被环境或测试问题阻塞');
      if (run.repairs >= config.maxRepairs) return finish('repair_limit', '已达到修复轮数上限');

      await record('repair', `正在修复 v${previous.version} 的失败项`);
      const fixed = await development.repair({
        run, previous, report, plan: run.plan, relatedFiles: relatedFilesFor(report.checks),
      });
      run.repairs++;
      await record('validate_artifact', `正在校验修复产物 v${fixed.version}`);
      const manifest = artifactStore.save(run.id, fixed);
      run.artifacts.push(manifest);
      previous = fixed;
      await save(run);
    }
  } catch (error) {
    return finish(error instanceof WorkflowCancelled ? 'cancelled' : error instanceof ModelBudgetStop ? 'budget_stop' : 'failed', error.message);
  }
}
