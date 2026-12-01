import test from 'node:test';
import assert from 'node:assert/strict';
import { compileBrowserSuiteV2, createTestPlanningAgent, validateBrowserSuiteV2 } from '../adapters/acceptance-planning-v2.js';
import { createMockModelTransport, createModelGateway } from '../core/model-gateway-v2.js';

const plan = {
  planVersion: 'plan-1', criteria: [{ id: 'AC-1', steps: ['点击按钮'], expected: '状态显示done' }],
};
const artifact = { version: 1, files: [{ path: 'index.html', mediaType: 'text/html', content: '<button id="add">新增</button><output id="state"></output>' }] };
const specification = {
  suiteVersion: 'suite-1', cases: [{ id: 'AC-1', steps: [
    { action: 'click', selector: '#add' },
    { action: 'assertText', selector: '#state', expected: 'done' },
  ] }],
};

test('测试规划Agent只输出受限动作并编译为可执行套件', async () => {
  const run={id:'run-1',config:{budget:10000},used:0,reserved:0,calls:[]};
  const agent=createTestPlanningAgent({callModel:createModelGateway({
    transport:createMockModelTransport({responder:()=>specification}),
  })});
  const suite=await agent.create({run,plan,artifact});
  assert.equal(suite.version,'suite-1');
  assert.equal(suite[0].id,'AC-1');
  assert.equal(run.calls[0].role,'acceptance');
});

test('浏览器动作执行器执行交互并检查断言', async () => {
  const values=new Map([['#state','done']]);
  const page={locator:selector=>({
    click:async()=>{},textContent:async()=>values.get(selector),fill:async()=>{},selectOption:async()=>{},
    check:async()=>{},uncheck:async()=>{},inputValue:async()=>values.get(selector),count:async()=>1,isVisible:async()=>true,
  }),reload:async()=>{},waitForTimeout:async()=>{}};
  const suite=compileBrowserSuiteV2(specification,plan);
  assert.equal(await suite[0].execute(page),'done');
});

test('测试套件拒绝任意动作和缺失验收项', () => {
  const unsafe=structuredClone(specification);unsafe.cases[0].steps[0].action='evaluate';
  assert.throws(()=>validateBrowserSuiteV2(unsafe,plan),/动作无效/);
  const wrongType=structuredClone(specification);wrongType.cases[0].steps[1]={action:'assertVisible',selector:'#state',expected:'false'};
  assert.throws(()=>validateBrowserSuiteV2(wrongType,plan),/布尔值/);
  assert.throws(()=>validateBrowserSuiteV2({suiteVersion:'x',cases:[]},plan),/未覆盖/);
});
