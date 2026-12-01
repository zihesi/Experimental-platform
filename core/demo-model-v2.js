import { samplePrd } from './contracts.js';

function normalizePrd(value) {
  return typeof value === 'string'
    ? value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
    : '';
}

function assertDemoPrd(prd) {
  if (normalizePrd(prd) !== normalizePrd(samplePrd)) {
    throw Error('本地演示模式只支持配套示例需求 fixtures/prd.md；如需处理其他需求，请配置真实模型模式');
  }
}

function requirements(documentId, requirementRevision) {
  return {
    schemaVersion: 2, analysisVersion: 'demo-analysis-1', documentId, requirementRevision,
    summary: '支持新增、完成和刷新后保留的任务清单单页应用。',
    requirements: [
      { id: 'R-1', statement: '用户可以新增一条任务。', sourceRef: '需求第1项' },
      { id: 'R-2', statement: '用户可以标记任务为已完成。', sourceRef: '需求第2项' },
      { id: 'R-3', statement: '刷新页面后保留任务及完成状态。', sourceRef: '需求第3项' },
    ], questions: [],
  };
}

function planFor(analysis) {
  return {
    schemaVersion: 2, planVersion: 'demo-plan-1', documentId: analysis.documentId,
    requirementRevision: analysis.requirementRevision, questions: [],
    design: '静态任务清单使用 HTML 表单、JavaScript 交互和 localStorage 持久化。',
    requirements: analysis.requirements,
    criteria: [
      { id: 'AC-1', requirementIds: ['R-1'], priority: 'must', preconditions: [], steps: ['输入任务名称演示任务', '点击新增'], expected: '任务列表显示演示任务' },
      { id: 'AC-2', requirementIds: ['R-2'], priority: 'must', preconditions: ['任务列表已有演示任务'], steps: ['点击演示任务的完成按钮'], expected: '任务状态显示已完成' },
      { id: 'AC-3', requirementIds: ['R-3'], priority: 'must', preconditions: ['演示任务已完成'], steps: ['刷新页面'], expected: '演示任务及已完成状态仍然存在' },
    ],
    tasks: [
      { id: 'T-1', title: '任务新增与完成', goal: '实现任务输入、列表和完成操作。', dependsOn: [], requirementIds: ['R-1','R-2'], criteria: ['AC-1','AC-2'], relatedFiles: ['index.html','style.css','app.js'], doneDefinition: '可以新增任务并将任务标记为完成。' },
      { id: 'T-2', title: '任务持久化', goal: '使用浏览器存储保存和恢复任务。', dependsOn: ['T-1'], requirementIds: ['R-3'], criteria: ['AC-3'], relatedFiles: ['app.js'], doneDefinition: '刷新页面后任务与完成状态保持不变。' },
    ],
  };
}

function artifact(version, taskId, persistent) {
  const script = `const key='demo-tasks';
let tasks=${persistent ? "JSON.parse(localStorage.getItem(key)||'[]')" : '[]'};
const list=document.querySelector('#tasks');
function save(){${persistent ? "localStorage.setItem(key,JSON.stringify(tasks));" : ''}}
function draw(){list.replaceChildren();tasks.forEach((task,index)=>{const item=document.createElement('li');item.dataset.task=task.title;const title=document.createElement('span');title.className='task-title';title.textContent=task.title;const state=document.createElement('span');state.className='task-state';state.textContent=task.done?'已完成':'未完成';const button=document.createElement('button');button.className='complete';button.textContent='完成';button.disabled=task.done;button.onclick=()=>{tasks[index].done=true;save();draw()};item.append(title,state,button);list.append(item)})}
document.querySelector('#task-form').onsubmit=event=>{event.preventDefault();const field=document.querySelector('#task-title');tasks.push({title:field.value.trim(),done:false});field.value='';save();draw()};draw();`;
  return {
    schemaVersion: 2, version, parentVersion: version === 1 ? null : version - 1, taskId,
    entryFile: 'index.html', changedFiles: version === 1 ? ['index.html','style.css','app.js'] : ['app.js'],
    files: [
      { path: 'index.html', mediaType: 'text/html', content: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>任务清单演示</title><link rel="stylesheet" href="style.css"><main><h1>任务清单</h1><form id="task-form"><input id="task-title" aria-label="任务名称" required><button>新增</button></form><ul id="tasks"></ul></main><script src="app.js"></script></html>' },
      { path: 'style.css', mediaType: 'text/css', content: 'body{font:16px system-ui;max-width:40rem;margin:4rem auto;padding:1rem}form,li{display:flex;gap:.7rem;margin:.7rem 0}input{flex:1}.task-state{margin-left:auto}' },
      { path: 'app.js', mediaType: 'text/javascript', content: script },
    ],
  };
}

const suite = {
  suiteVersion: 'demo-task-list-1', cases: [
    { id: 'AC-1', steps: [
      { action: 'fill', selector: '#task-title', value: '演示任务' }, { action: 'click', selector: '#task-form button' },
      { action: 'assertCount', selector: '#tasks li', expected: 1 }, { action: 'assertText', selector: '#tasks li .task-title', expected: '演示任务' },
    ] },
    { id: 'AC-2', steps: [
      { action: 'fill', selector: '#task-title', value: '演示任务' }, { action: 'click', selector: '#task-form button' },
      { action: 'click', selector: '#tasks li .complete' }, { action: 'assertText', selector: '#tasks li .task-state', expected: '已完成' },
    ] },
    { id: 'AC-3', steps: [
      { action: 'fill', selector: '#task-title', value: '演示任务' }, { action: 'click', selector: '#task-form button' },
      { action: 'click', selector: '#tasks li .complete' },
      { action: 'reload' }, { action: 'assertCount', selector: '#tasks li', expected: 1 },
      { action: 'assertText', selector: '#tasks li .task-title', expected: '演示任务' },
      { action: 'assertText', selector: '#tasks li .task-state', expected: '已完成' },
    ] },
  ],
};

export function createDemoModelResponder() {
  return request => {
    if (request.stage === 'analyze') {
      assertDemoPrd(request.context.prd);
      return requirements(request.context.documentId, request.context.requirementRevision);
    }
    if (request.stage === 'plan') return planFor({
      documentId: request.context.documentId, requirementRevision: request.context.requirementRevision,
      requirements: request.context.requirements,
    });
    if (request.stage === 'build') {
      const previous = request.context.previous;
      return artifact((previous?.version || 0) + 1, request.taskId, request.taskId === 'T-2');
    }
    if (request.stage === 'test_plan') return suite;
    if (request.stage === 'repair') return artifact(request.context.previous.version + 1, 'repair', true);
    throw Error(`演示模型不支持阶段 ${request.stage}`);
  };
}
