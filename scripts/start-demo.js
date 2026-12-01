import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkEnvironment } from '../core/preflight-v2.js';

const childEnv = {
  ...process.env,
  WORKFLOW_V2_ENABLED: '1',
  WORKFLOW_V2_DEMO: '1',
  MODEL_MODE: 'mock',
};
const preflight = checkEnvironment({ env: childEnv });
for (const check of preflight.checks) console.log(`${check.passed ? '✓' : '✗'} ${check.message}`);
if (!preflight.ok) {
  console.error('本地演示环境检查未通过，服务未启动。');
  process.exit(1);
}
const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
  stdio: 'inherit',
  env: childEnv,
});

let stoppingSignal = null;
function stop(signal) {
  if (stoppingSignal) return;
  stoppingSignal = signal;
  child.kill(signal);
  const forceExit = setTimeout(() => {
    child.kill('SIGKILL');
    process.exit(signal === 'SIGINT' ? 130 : 143);
  }, 3000);
  forceExit.unref();
}

for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => stop(signal));
child.on('error', error => {
  console.error(`本地演示服务启动失败：${error.message}`);
  process.exit(1);
});
child.on('exit', code => {
  if (stoppingSignal) process.exit(stoppingSignal === 'SIGINT' ? 130 : 143);
  process.exit(code ?? 1);
});
