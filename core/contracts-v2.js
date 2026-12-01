export const workflowSchemaVersion = 2;

export const workflowNodes = [
  'receive', 'clarify', 'plan', 'validate_plan', 'build', 'validate_artifact',
  'preview', 'verify', 'decide', 'repair', 'deliver', 'stopped',
];

const priorities = new Set(['must', 'should']);
const reportStatuses = new Set(['passed', 'failed', 'blocked']);
const failureTypes = new Set(['business', 'artifact', 'environment', 'test']);
const mediaTypes = new Set(['text/html', 'text/css', 'text/javascript']);
const artifactLimits = { files: 20, fileBytes: 256 * 1024, totalBytes: 1024 * 1024 };

function fail(message) { throw Error(message); }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function text(value) { return typeof value === 'string' && value.trim().length > 0; }
function unique(items) { return new Set(items).size === items.length; }
function stringArray(value, { allowEmpty = false } = {}) {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.every(text);
}

export function validArtifactPath(value) {
  if (!text(value) || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value)) return false;
  const parts = value.split('/');
  return parts.every(part => part && part !== '.' && part !== '..');
}

export function validateRequirementAnalysisV2(analysis) {
  if (!object(analysis) || analysis.schemaVersion !== workflowSchemaVersion ||
      !text(analysis.analysisVersion) || !text(analysis.documentId) ||
      !Number.isSafeInteger(analysis.requirementRevision) || analysis.requirementRevision < 1 ||
      !text(analysis.summary) || !Array.isArray(analysis.requirements) || !analysis.requirements.length ||
      !Array.isArray(analysis.questions) || !analysis.questions.every(text)) fail('需求分析结果无效');
  const ids = analysis.requirements.map(item => item?.id);
  if (!unique(ids) || analysis.requirements.some(item =>
    !object(item) || !text(item.id) || !text(item.statement) || !text(item.sourceRef))) {
    fail('结构化需求无效');
  }
  return analysis;
}

export function validatePlanV2(plan) {
  if (!object(plan) || plan.schemaVersion !== workflowSchemaVersion) fail('规划包版本无效');
  if (!text(plan.planVersion) || !text(plan.documentId) ||
      !Number.isSafeInteger(plan.requirementRevision) || plan.requirementRevision < 1) fail('规划包缺少来源版本');
  if (!Array.isArray(plan.questions) || !plan.questions.every(text)) fail('澄清问题格式无效');
  if (plan.questions.length) return plan;
  if (!text(plan.design) || !Array.isArray(plan.requirements) || !plan.requirements.length ||
      !Array.isArray(plan.criteria) || !plan.criteria.length || !Array.isArray(plan.tasks) || !plan.tasks.length) {
    fail('可执行规划包缺少需求、设计、任务或验收条件');
  }

  const requirementIds = plan.requirements.map(item => item?.id);
  if (!unique(requirementIds) || plan.requirements.some(item =>
    !object(item) || !text(item.id) || !text(item.statement) || !text(item.sourceRef))) fail('结构化需求无效');
  const requirementSet = new Set(requirementIds);

  const criterionIds = plan.criteria.map(item => item?.id);
  if (!unique(criterionIds) || plan.criteria.some(item =>
    !object(item) || !text(item.id) || !priorities.has(item.priority) ||
    !stringArray(item.requirementIds) || item.requirementIds.some(id => !requirementSet.has(id)) ||
    !stringArray(item.preconditions, { allowEmpty: true }) || !stringArray(item.steps) || !text(item.expected))) {
    fail('验收条件无效');
  }
  const criterionSet = new Set(criterionIds);
  const criteriaRequirements = new Set(plan.criteria.flatMap(item => item.requirementIds));
  if (criteriaRequirements.size !== requirementSet.size) fail('存在没有验收条件的需求');

  const taskIds = plan.tasks.map(item => item?.id);
  if (!unique(taskIds) || plan.tasks.some(item =>
    !object(item) || !text(item.id) || !text(item.title) || !text(item.goal) ||
    !stringArray(item.dependsOn, { allowEmpty: true }) || !stringArray(item.requirementIds) ||
    item.requirementIds.some(id => !requirementSet.has(id)) || !stringArray(item.criteria) ||
    item.criteria.some(id => !criterionSet.has(id)) || !stringArray(item.relatedFiles, { allowEmpty: true }) ||
    item.relatedFiles.some(path => !validArtifactPath(path)) || !text(item.doneDefinition))) fail('开发任务无效');

  const coveredRequirements = new Set(plan.tasks.flatMap(item => item.requirementIds));
  const coveredCriteria = new Set(plan.tasks.flatMap(item => item.criteria));
  if (coveredRequirements.size !== requirementSet.size) fail('存在未分配给任务的需求');
  if (coveredCriteria.size !== criterionSet.size) fail('存在未分配给任务的验收条件');
  return plan;
}

export function orderTasksV2(plan) {
  validatePlanV2(plan);
  if (plan.questions.length) fail('规划仍需用户澄清');
  const pending = new Map(plan.tasks.map(task => [task.id, task]));
  const done = new Set();
  const sorted = [];
  while (pending.size) {
    const next = [...pending.values()].find(task => task.dependsOn.every(id => done.has(id)));
    if (!next) fail('任务依赖成环或引用不存在的任务');
    sorted.push(next);
    pending.delete(next.id);
    done.add(next.id);
  }
  return sorted;
}

export function validateArtifactV2(artifact, { previousVersion, taskId } = {}) {
  if (!object(artifact) || artifact.schemaVersion !== workflowSchemaVersion ||
      !Number.isSafeInteger(artifact.version) || artifact.version < 1 || !text(artifact.taskId) ||
      !validArtifactPath(artifact.entryFile) || !Array.isArray(artifact.files) || !artifact.files.length ||
      artifact.files.length > artifactLimits.files || !Array.isArray(artifact.changedFiles)) fail('源码产物格式无效');
  if (taskId && artifact.taskId !== taskId) fail('源码产物与任务不匹配');
  if (previousVersion === undefined) {
    if (artifact.version === 1 ? artifact.parentVersion !== null :
      !Number.isSafeInteger(artifact.parentVersion) || artifact.parentVersion >= artifact.version) fail('源码产物父版本无效');
  } else if (artifact.version !== previousVersion + 1 || artifact.parentVersion !== previousVersion) {
    fail('源码产物版本未延续上一版本');
  }

  const paths = artifact.files.map(file => file?.path);
  if (!unique(paths) || artifact.files.some(file => !object(file) || !validArtifactPath(file.path) ||
      !mediaTypes.has(file.mediaType) || typeof file.content !== 'string' ||
      Buffer.byteLength(file.content) > artifactLimits.fileBytes)) fail('源码文件无效');
  if (!paths.includes(artifact.entryFile)) fail('源码产物缺少入口文件');
  if (!unique(artifact.changedFiles) || artifact.changedFiles.some(path => !paths.includes(path))) fail('变更文件清单无效');
  const total = artifact.files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0);
  if (total > artifactLimits.totalBytes) fail('源码产物总大小超出限制');
  return artifact;
}

export function validateReportV2(report, { plan, artifact }) {
  validatePlanV2(plan);
  validateArtifactV2(artifact);
  if (!object(report) || report.schemaVersion !== workflowSchemaVersion || !text(report.suiteVersion) ||
      report.artifactVersion !== artifact.version || !reportStatuses.has(report.status) ||
      !object(report.environment) || !text(report.environment.runner) || !text(report.environment.browser) ||
      !Array.isArray(report.checks)) fail('验收报告格式无效');
  const expectedIds = plan.criteria.map(item => item.id);
  const resultIds = report.checks.map(item => item?.id);
  if (resultIds.length !== expectedIds.length || !unique(resultIds) || expectedIds.some(id => !resultIds.includes(id))) {
    fail('验收报告未完整覆盖规划标准');
  }
  for (const check of report.checks) {
    if (!object(check) || !reportStatuses.has(check.status) || !stringArray(check.steps) ||
        !text(check.expected) || !Object.hasOwn(check, 'actual') ||
        !stringArray(check.evidence, { allowEmpty: true })) fail('验收结果无效');
    const criterion = plan.criteria.find(item => item.id === check.id);
    if (check.expected !== criterion.expected) fail('验收报告期望值与规划不一致');
    if (check.status === 'passed' && !check.evidence.length) fail('通过的验收结果必须包含证据');
    if (check.status === 'passed' ? check.failureType !== null : !failureTypes.has(check.failureType)) {
      fail('验收失败分类无效');
    }
  }
  const derived = report.checks.every(item => item.status === 'passed') ? 'passed' :
    report.checks.some(item => item.status === 'blocked') ? 'blocked' : 'failed';
  if (report.status !== derived) fail('验收汇总状态与逐项结果不一致');
  return report;
}
