const actions = new Set([
  'fill', 'click', 'select', 'check', 'uncheck', 'reload', 'wait',
  'assertText', 'assertValue', 'assertCount', 'assertVisible',
]);

const suiteSchema = {
  type: 'object', additionalProperties: false, required: ['suiteVersion', 'cases'],
  properties: {
    suiteVersion: { type: 'string' },
    cases: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'steps'],
        properties: {
          id: { type: 'string' },
          steps: {
            type: 'array', minItems: 1,
            items: {
              type: 'object', additionalProperties: false, required: ['action'],
              properties: {
                action: { enum: [...actions] }, selector: { type: 'string' },
                value: { type: ['string', 'number', 'boolean'] },
                expected: { type: ['string', 'number', 'boolean'] }, timeout: { type: 'integer', minimum: 0, maximum: 2000 },
              },
            },
          },
        },
      },
    },
  },
};

function text(value) { return typeof value === 'string' && value.trim(); }
function validateStep(step) {
  if (!step || typeof step !== 'object' || !actions.has(step.action)) throw Error('浏览器动作无效');
  if (!['reload','wait'].includes(step.action) && !text(step.selector)) throw Error('浏览器动作缺少选择器');
  if (['fill','select'].includes(step.action) && !Object.hasOwn(step, 'value')) throw Error('浏览器动作缺少输入值');
  if (['assertText','assertValue','assertCount','assertVisible'].includes(step.action) && !Object.hasOwn(step, 'expected')) {
    throw Error('浏览器断言缺少期望值');
  }
  if (step.action === 'assertCount' && typeof step.expected !== 'number') throw Error('数量断言必须使用数字');
  if (step.action === 'assertVisible' && typeof step.expected !== 'boolean') throw Error('可见状态断言必须使用布尔值');
  if (step.action === 'wait' && (!Number.isSafeInteger(step.timeout) || step.timeout < 0 || step.timeout > 2000)) {
    throw Error('等待时间无效');
  }
}

export function validateBrowserSuiteV2(specification, plan) {
  if (!specification || !text(specification.suiteVersion) || !Array.isArray(specification.cases)) throw Error('浏览器测试套件无效');
  const expected = plan.criteria.map(item => item.id);
  const ids = specification.cases.map(item => item?.id);
  if (ids.length !== expected.length || new Set(ids).size !== ids.length || expected.some(id => !ids.includes(id))) {
    throw Error('浏览器测试套件未覆盖全部验收条件');
  }
  for (const testCase of specification.cases) {
    if (!Array.isArray(testCase.steps) || !testCase.steps.length) throw Error('浏览器测试用例缺少步骤');
    testCase.steps.forEach(validateStep);
  }
  return specification;
}

function businessFailure(message, actual) {
  const error = Error(message);
  error.failureType = 'business';
  error.actual = actual;
  return error;
}

async function executeStep(page, step) {
  const locator = step.selector ? page.locator(step.selector) : null;
  try {
    switch (step.action) {
      case 'fill': await locator.fill(String(step.value)); return `已填写 ${step.selector}`;
      case 'click': await locator.click(); return `已点击 ${step.selector}`;
      case 'select': await locator.selectOption(String(step.value)); return `已选择 ${step.value}`;
      case 'check': await locator.check(); return `已选中 ${step.selector}`;
      case 'uncheck': await locator.uncheck(); return `已取消 ${step.selector}`;
      case 'reload': await page.reload({ waitUntil: 'domcontentloaded' }); return '已刷新页面';
      case 'wait': await page.waitForTimeout(step.timeout); return `已等待 ${step.timeout}ms`;
      case 'assertText': {
        const actual = (await locator.textContent())?.trim() ?? '';
        if (actual !== String(step.expected)) throw businessFailure('页面文本与预期不一致', actual);
        return actual;
      }
      case 'assertValue': {
        const actual = await locator.inputValue();
        if (actual !== String(step.expected)) throw businessFailure('输入值与预期不一致', actual);
        return actual;
      }
      case 'assertCount': {
        const actual = await locator.count();
        if (actual !== step.expected) throw businessFailure('元素数量与预期不一致', actual);
        return actual;
      }
      case 'assertVisible': {
        const actual = await locator.isVisible();
        if (actual !== step.expected) throw businessFailure('元素可见状态与预期不一致', actual);
        return actual;
      }
    }
  } catch (error) {
    if (error.failureType) throw error;
    throw businessFailure(`无法执行浏览器动作 ${step.action}`, error.message);
  }
}

export function compileBrowserSuiteV2(specification, plan) {
  validateBrowserSuiteV2(specification, plan);
  const suite = specification.cases.map(testCase => ({
    id: testCase.id,
    steps: plan.criteria.find(item => item.id === testCase.id).steps,
    async execute(page) {
      const observations = [];
      for (const step of testCase.steps) observations.push(await executeStep(page, step));
      return observations.at(-1) ?? '执行完成';
    },
  }));
  suite.version = specification.suiteVersion;
  return suite;
}

export function createTestPlanningAgent({ callModel }) {
  if (typeof callModel !== 'function') throw Error('测试规划 Agent 需要模型调用函数');
  return {
    async create({ run, plan, artifact }) {
      const result = await callModel(run, {
        role: 'acceptance', stage: 'test_plan', taskId: `v${artifact.version}`,
        instructions: [
          '你负责把验收条件转成受限的浏览器动作清单。',
          '只能使用给定动作，不得输出 JavaScript、表达式、网络请求或命令。',
          'CSS 选择器必须来自当前 HTML；每个验收条件对应一个用例。',
          '用填值、点击、选择、刷新和明确断言复现用户操作。等待最多 2000 毫秒。',
        ].join('\n'),
        context: {
          planVersion: plan.planVersion,
          criteria: plan.criteria,
          files: artifact.files.map(file => ({ path: file.path, mediaType: file.mediaType, content: file.content })),
        },
        outputSchema: { name: 'browser_suite_v2', schema: suiteSchema },
        maxOutputTokens: 3000,
        validateOutput: output => validateBrowserSuiteV2(output, plan),
      });
      return compileBrowserSuiteV2(result.output, plan);
    },
  };
}

export { suiteSchema };
