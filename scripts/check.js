import { checkEnvironment } from '../core/preflight-v2.js';

const result = checkEnvironment();
console.log(`运行环境：${result.ok ? '通过' : '未通过'}`);
console.log(`版本二：${result.workflowV2 ? result.mode : '未启用'}`);
for (const check of result.checks) {
  console.log(`${check.passed ? '✓' : '✗'} ${check.message}${check.value ? `（${check.value}）` : ''}`);
}
if (!result.ok) process.exitCode = 1;
