import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.js';

test('HTTP层可选启用版本二后台运行和进度查询', async t => {
  const root = mkdtempSync(join(tmpdir(), 'server-v2-'));
  const runs = new Map();
  let received;
  const workflowV2 = {
    start(projectId,input,metadata) {
      received={projectId,input,metadata};
      const run={schemaVersion:2,id:'run-v2-1',status:'queued',node:'receive',used:0,repairs:0,calls:[],events:[],artifacts:[],reports:[]};
      runs.set(run.id,run);return {id:run.id,status:run.status};
    },
    get(_projectId,id){return runs.get(id)},
    list(){return [...runs.values()]},
    cancel(_projectId,id){const run=runs.get(id);if(!run)return false;runs.set(id,{...run,status:'cancelling'});return true;},
    readArtifact(_projectId,_runId,_version,path){
      if(path==='app.js') return {path,mediaType:'text/javascript',content:'window.ready=true;'};
      if(!path||path==='index.html') return {path:'index.html',mediaType:'text/html',content:'<!doctype html><script src="app.js"></script>'};
      return null;
    },
  };
  const server=createServer(root,undefined,{workflowV2});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port;
  async function request(path,input){
    const options=input===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)};
    return fetch(origin+path,options);
  }
  async function json(path,input){const response=await request(path,input);assert.ok(response.ok,await response.clone().text());return response.json();}

  assert.equal((await json('/api/config')).workflowV2,true);
  const folder=mkdtempSync(join(tmpdir(),'server-v2-project-'));
  const project=await json('/api/projects',{name:'版本二项目',folder});
  const detail=await json('/api/projects/'+project.id);
  const chat=detail.chats[0];
  const prd=readFileSync(new URL('../fixtures/prd.md',import.meta.url));
  const document=await json('/api/projects/'+project.id+'/documents',{name:'需求.md',data:prd.toString('base64')});
  const route='/api/projects/'+project.id+'/chats/'+chat.id+'/runs-v2';
  assert.equal((await request(route,{documentId:document.id,budget:null,maxRepairs:1})).status,400);
  const updated=await json(route,{documentId:document.id,budget:20000,maxRepairs:2});
  const message=updated.messages.at(-1);
  assert.equal(message.runId,'run-v2-1');
  assert.equal(message.workflow,'v2');
  assert.equal(received.input.documentId,document.id);
  assert.equal(received.input.requirementRevision,1);
  assert.equal(received.metadata.chatId,chat.id);
  assert.equal((await json('/api/projects/'+project.id+'/runs-v2/run-v2-1')).status,'queued');
  assert.equal((await json('/api/projects/'+project.id+'/runs-v2')).length,1);
  const sourceBase='/api/projects/'+project.id+'/runs-v2/run-v2-1/artifacts/1/';
  const page=await request(sourceBase);
  assert.equal(page.status,200);
  assert.match(page.url,/\/index\.html$/);
  assert.match(page.headers.get('content-security-policy'),/connect-src 'none'/);
  assert.match(await page.text(),/app\.js/);
  assert.match(await (await request(sourceBase+'app.js')).text(),/ready/);
  assert.equal((await request(sourceBase+'missing.js')).status,404);
  const cancelled=await json('/api/projects/'+project.id+'/runs-v2/run-v2-1/cancel',{});
  assert.equal(cancelled.status,'cancelling');
  runs.set('clarify-1',{id:'clarify-1',status:'clarification',chatId:chat.id,documentId:document.id});
  await json(route,{documentId:document.id,clarificationRunId:'clarify-1',answers:['问题\n答复：确定'],budget:20000,maxRepairs:2});
  assert.equal(received.metadata.parentRunId,'clarify-1');
  assert.equal((await request(route,{documentId:document.id,clarificationRunId:'missing',answers:['答复'],budget:20000,maxRepairs:2})).status,409);
});
