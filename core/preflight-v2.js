import { existsSync } from 'node:fs';
import { defaultBrowserExecutable } from '../adapters/acceptance-v2.js';
import { modelConfigFromEnv } from './model-gateway-v2.js';

export function checkEnvironment({ env = process.env, nodeVersion = process.versions.node } = {}) {
  const checks = [];
  const major = Number(String(nodeVersion).split('.')[0]);
  checks.push({ id: 'node', passed: Number.isInteger(major) && major >= 20, value: nodeVersion,
    message: Number.isInteger(major) && major >= 20 ? 'Node.js 版本满足要求' : '需要 Node.js 20 或更新版本' });
  const enabled = env.WORKFLOW_V2_ENABLED === '1';
  const demo = enabled && env.WORKFLOW_V2_DEMO === '1';
  let mode = enabled ? demo ? 'demo' : 'live' : 'disabled';
  if (enabled) {
    const browser = env.BROWSER_EXECUTABLE_PATH || defaultBrowserExecutable();
    checks.push({ id: 'browser', passed: Boolean(browser && existsSync(browser)), value: browser || '',
      message: browser && existsSync(browser) ? '浏览器可用' : '找不到 Chrome 或 Edge' });
    if (demo) {
      checks.push({ id: 'model', passed: true, value: 'mock-v2', message: '使用明确标识的本地演示模型' });
    } else {
      try {
        const config = modelConfigFromEnv(env);
        const passed = config.mode === 'live';
        checks.push({ id: 'model', passed, value: passed ? config.model : config.mode,
          message: passed ? '真实模型配置完整' : '实际运行必须使用 MODEL_MODE=live' });
      } catch (error) {
        checks.push({ id: 'model', passed: false, value: '', message: error.message });
      }
    }
  }
  return { ok: checks.every(check => check.passed), workflowV2: enabled, mode, checks };
}
