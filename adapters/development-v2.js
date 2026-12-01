import { createHash } from 'node:crypto';
import { validateArtifactV2, validateReportV2 } from '../core/contracts-v2.js';

const artifactSchema = {
  type: 'object', additionalProperties: false,
  required: ['schemaVersion', 'version', 'parentVersion', 'taskId', 'entryFile', 'changedFiles', 'files'],
  properties: {
    schemaVersion: { const: 2 }, version: { type: 'integer', minimum: 1 },
    parentVersion: { type: ['integer', 'null'], minimum: 1 }, taskId: { type: 'string' },
    entryFile: { type: 'string' }, changedFiles: { type: 'array', minItems: 1, items: { type: 'string' } },
    files: {
      type: 'array', minItems: 1, maxItems: 20,
      items: {
        type: 'object', additionalProperties: false,
        required: ['path', 'mediaType', 'content'],
        properties: {
          path: { type: 'string' }, mediaType: { enum: ['text/html', 'text/css', 'text/javascript'] },
          content: { type: 'string', maxLength: 262144 },
        },
      },
    },
  },
};

const sha256 = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && value.trim();

function fileIndex(files = []) {
  return files.map(file => ({ path: file.path, mediaType: file.mediaType, sha256: sha256(file.content) }));
}

function selectedFiles(files = [], paths = []) {
  if (!paths.length) return [];
  const wanted = new Set(paths);
  return files.filter(file => wanted.has(file.path));
}

function previousContext(previous, relatedFiles = []) {
  if (!previous) return null;
  return {
    version: previous.version,
    parentVersion: previous.parentVersion,
    entryFile: previous.entryFile,
    fileIndex: fileIndex(previous.files),
    selectedFiles: selectedFiles(previous.files, relatedFiles),
  };
}

function validateVersion(candidate, previous, taskId) {
  const previousVersion = previous?.version;
  validateArtifactV2(candidate, { previousVersion, taskId });
  const expectedVersion = previousVersion === undefined ? 1 : previousVersion + 1;
  if (candidate.version !== expectedVersion) throw Error('源码产物版本必须递增');
}

export function createDevelopmentAgent({ callModel }) {
  if (typeof callModel !== 'function') throw Error('开发 Agent 需要模型调用函数');
  return {
    async build({ run, task, criteria = [], design = '', previous = null }) {
      if (!task || !text(task.id) || !text(task.title) || !Array.isArray(criteria)) throw Error('开发任务输入无效');
      const result = await callModel(run, {
        role: 'developer', stage: 'build', taskId: task.id,
        instructions: [
          '你负责为静态 HTML、CSS、JavaScript 单页应用完成一个开发任务。',
          '只处理当前任务和其验收条件；返回完整源码快照，不执行命令、不安装依赖。',
          '新版本必须保留未修改文件，并只使用安全的相对路径。入口文件必须可以直接在浏览器打开。',
          '如果已有版本，优先在相关文件上做最小改动，不要无理由重写项目。',
        ].join('\n'),
        context: {
          task, design, criteria, previous: previousContext(previous, task.relatedFiles || []),
          constraints: { stack: 'static-html-css-javascript', dependencies: false, maxFiles: 20 },
        },
        outputSchema: { name: 'artifact_v2', schema: artifactSchema },
        maxOutputTokens: 6000,
        validateOutput: output => {
          validateVersion(output, previous, task.id);
          if (output.taskId !== task.id) throw Error('源码产物任务编号不匹配');
        },
      });
      return result.output;
    },

    async repair({ run, previous, report, plan, relatedFiles = [] }) {
      if (!previous || !report || !text(previous.taskId) || report.artifactVersion !== previous.version) {
        throw Error('修复输入或缺陷报告版本无效');
      }
      if (plan) validateReportV2(report, { plan, artifact: previous });
      const failed = report.checks.filter(check => check.status !== 'passed');
      if (!failed.length) throw Error('没有需要修复的验收项');
      const result = await callModel(run, {
        role: 'developer', stage: 'repair', taskId: failed.map(check => check.id).join(','),
        instructions: [
          '你负责修复静态单页应用的已复现缺陷。',
          '只根据失败验收项、相关源码和必要的日志修改；返回完整源码快照。',
          '不要修改验收标准，不要覆盖父版本；修复版本必须声明父版本并生成新的版本号。',
        ].join('\n'),
        context: {
          previous: previousContext(previous, relatedFiles),
          failures: failed.map(check => ({
            id: check.id, steps: check.steps, expected: check.expected, actual: check.actual,
            evidence: check.evidence,
          })),
          constraints: { stack: 'static-html-css-javascript', dependencies: false, maxFiles: 20 },
        },
        outputSchema: { name: 'artifact_v2', schema: artifactSchema },
        maxOutputTokens: 6000,
        validateOutput: output => {
          validateVersion(output, previous, 'repair');
          if (output.taskId !== 'repair') throw Error('修复产物任务编号无效');
        },
      });
      return result.output;
    },
  };
}

export { artifactSchema, fileIndex };
