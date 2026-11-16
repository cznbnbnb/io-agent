import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';

test('personal plan coordinates work offline, survive invalid input, and create no schedules',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'daily-plan-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const env={...process.env,IO_AGENT_PAIRING_HOME:directory,CODEX_THREAD_ID:'',CLAUDE_CODE_SESSION_ID:'',IO_AGENT_CALLER_RUNTIME:'',IO_AGENT_CALLER_SESSION:'',IO_AGENT_PYTHON:'/unavailable/python'};
 const run=(action,input)=>{const result=spawnSync(process.execPath,['rebuild/agent-bridge/questions/cli.mjs','daily-plan',action],{env,input:input===undefined?'':JSON.stringify(input),encoding:'utf8'});return{status:result.status,value:JSON.parse(result.stdout||result.stderr)};};
 assert.equal(run('show').value.configured,false);
 const coordinates={base_url:'https://synthetic.feishu.cn/base/Fixture',base_token:'Fixture',plan_table_id:'tblPlan',review_table_id:'tblReview'};
 const saved=run('register',coordinates);assert.equal(saved.status,0);assert.equal(saved.value.schedules_created,0);
 const file=path.join(directory,'daily-plan.json'),before=fs.readFileSync(file);
 assert.equal(run('show').value.registration.base_url,coordinates.base_url);assert.equal(run('show').value.registration.time_zone,'Asia/Shanghai');
 assert.deepEqual(fs.readdirSync(directory),['daily-plan.json']);
 for(const invalid of [{...coordinates,base_token:'Other'},{...coordinates,plan_table_id:'../private'},{...coordinates,base_url:'https://example.invalid/base/Fixture'},{...coordinates,enabled:true},null]){
  assert.notEqual(run('register',invalid).status,0);assert.deepEqual(fs.readFileSync(file),before);
 }
 assert.equal(run('delete').value.error,'DAILY_PLAN_ARGUMENT_INVALID');
 if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
});
