import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEnvironment } from '../core/preflight-v2.js';

test('默认环境自检只要求有效Node版本', () => {
  const result=checkEnvironment({env:{},nodeVersion:'20.10.0'});
  assert.equal(result.ok,true);assert.equal(result.workflowV2,false);assert.equal(result.mode,'disabled');
});

test('版本二真实模式报告缺失模型配置', () => {
  const result=checkEnvironment({env:{WORKFLOW_V2_ENABLED:'1',BROWSER_EXECUTABLE_PATH:'Z:/missing-browser.exe'},nodeVersion:'20.10.0'});
  assert.equal(result.ok,false);
  assert.equal(result.checks.find(check=>check.id==='browser').passed,false);
  assert.equal(result.checks.find(check=>check.id==='model').passed,false);
});
