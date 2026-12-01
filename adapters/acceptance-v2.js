import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { validateReportV2 } from '../core/contracts-v2.js';

export function defaultBrowserExecutable() {
  const candidates = [
    process.env.BROWSER_EXECUTABLE_PATH,
    process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : null,
    process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : null,
  ].filter(Boolean);
  return candidates.find(path => existsSync(path)) || null;
}

export function createPlaywrightRunner({ executablePath = defaultBrowserExecutable(), evidenceDir = null, timeout = 10000 } = {}) {
  if (!executablePath) throw Error('找不到浏览器，请设置 BROWSER_EXECUTABLE_PATH');
  return {
    async run({ url, id, execute }) {
      let browser;
      try {
        browser = await chromium.launch({ executablePath, headless: true });
        const context = await browser.newContext();
        const allowedOrigin = new URL(url).origin;
        await context.route('**/*', route => {
          let allowed = false;
          try { allowed = new URL(route.request().url()).origin === allowedOrigin; } catch {}
          return allowed ? route.continue() : route.abort('blockedbyclient');
        });
        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        const value = await execute(page);
        const evidence = [];
        if (evidenceDir) {
          mkdirSync(evidenceDir, { recursive: true });
          const file = join(evidenceDir, `${id}.png`);
          await page.screenshot({ path: file, fullPage: true });
          evidence.push(file);
        } else evidence.push(`browser://${id}`);
        return { status: 'passed', actual: value, evidence, consoleErrors, pageErrors };
      } catch (error) {
        return {
          status: 'failed', actual: error.actual ?? error.message, evidence: [],
          failureType: error.failureType || 'environment', error: error.message,
        };
      } finally {
        if (browser) await browser.close();
      }
    },
  };
}

export function createAcceptanceAgent({ runner }) {
  if (!runner || typeof runner.run !== 'function') throw Error('验收 Agent 需要浏览器运行器');
  return {
    async verify({ plan, artifact, preview, suite, runId }) {
      if (!preview?.url || !Array.isArray(suite)) throw Error('验收输入缺少预览或测试套件');
      const cases = new Map(suite.map(item => [item.id, item]));
      const checks = [];
      for (const criterion of plan.criteria) {
        const testCase = cases.get(criterion.id);
        if (!testCase || typeof testCase.execute !== 'function') {
          checks.push({ id: criterion.id, status: 'blocked', steps: criterion.steps,
            expected: criterion.expected, actual: '缺少可执行验收用例', evidence: [], failureType: 'test' });
          continue;
        }
        const result = await runner.run({ url: preview.url, id: `${runId || 'run'}-v${artifact.version}-${criterion.id}`, execute: testCase.execute });
        checks.push({
          id: criterion.id, status: result.status, steps: testCase.steps || criterion.steps,
          expected: criterion.expected, actual: result.actual, evidence: result.evidence || [],
          failureType: result.status === 'passed' ? null : result.failureType || 'environment',
        });
      }
      const status = checks.every(check => check.status === 'passed') ? 'passed' :
        checks.some(check => check.status === 'blocked') ? 'blocked' : 'failed';
      const report = {
        schemaVersion: 2, suiteVersion: suite.version || 'browser-suite-1', artifactVersion: artifact.version,
        status, environment: { runner: 'playwright', browser: 'chromium' }, checks,
      };
      validateReportV2(report, { plan, artifact });
      return report;
    },
  };
}
