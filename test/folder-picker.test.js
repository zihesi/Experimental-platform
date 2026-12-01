import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pickFolder } from '../core/folder-picker.js';

test('默认项目目录不可用时提示手动输入', async () => {
  assert.deepEqual(await pickFolder(),
    {folder:'',manual:true,error:'默认项目目录不可用'});
});

test('使用项目名称在平台数据目录下创建唯一的空文件夹', async t => {
  const root=mkdtempSync(join(tmpdir(),'folder-picker-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const first=await pickFolder({root,name:'任务/清单'});
  const second=await pickFolder({root,name:'任务/清单'});
  assert.equal(first.suggested,true);
  assert.ok(first.folder.startsWith(join(root,'workspaces')));
  assert.match(basename(first.folder),/^任务清单-[0-9a-f]{8}$/);
  assert.equal(existsSync(first.folder),true);
  assert.notEqual(first.folder,second.folder);
});
