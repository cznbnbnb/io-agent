import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {MaterialStore} from '../store.mjs';import {listen} from '../http.mjs';

const scopes=['lifelog:read','lifelog:correct'];
const person=(id='lark:ou_syntheticA',name='合成同事')=>({person_key:id,identities:[id],name,aliases:['合成别名'],profile:{relation:'internal',organization:'合成公司',department:'包装组',responsibilities:'包装工程',status:'confirmed',as_of:'2026-11-16',evidence:[{ref:'synthetic://user-confirmation',quote:'这是合成公司的包装工程同事。'}]},project_roles:[{project:'合成项目',role:'包装设计对接；不是样品的外部收件人。',status:'confirmed',as_of:'2026-11-16',evidence:[{ref:'synthetic://chat/1',quote:'请与外部工厂配合试装后完成包装设计。'}]}],notes:''});
function fixture(t){const store=new MaterialStore(':memory:');t.after(()=>store.close());return{store,token:(owner='stakeholder-account',producer='mac',grants=scopes)=>store.mint({owner,producer,scopes:grants}).token};}

test('same account shares evidenced roles; names do not merge people or disclose another account',t=>{
 const f=fixture(t),s=f.store.stakeholders,a=f.token(),b=f.token('stakeholder-account','windows'),foreign=f.token('other-account');
 const saved=s.save(a,{entries:[{expected_revision:0,person:person()}]});assert.equal(saved.updated_count,1);assert.equal(saved.items[0].revision,1);
 assert.deepEqual(s.query(b,{names:['合成别名']}).items,saved.items);assert.equal(s.query(b,{query:'包装',project:'合成项目',relation:'internal'}).items.length,1);
 s.save(a,{entries:[{expected_revision:0,person:person('lark:ou_syntheticB')}]});assert.equal(s.query(a,{names:['合成同事']}).items.length,2);
 assert.equal(s.query(a,{keys:['lark:ou_syntheticA']}).items.length,1);assert.deepEqual(s.query(foreign,{}).items,[]);
 assert.throws(()=>s.delete(foreign,{entries:[{person_key:'lark:ou_syntheticA',expected_revision:1}]}),{code:'STAKEHOLDER_NOT_FOUND'});
 assert.equal(saved.items[0].content_role,'source_data');assert.equal(saved.items[0].requires_context_check,true);assert(!('owner' in saved.items[0]));
 assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM queue_revisions').get().n,0);
});

test('updates are versioned and atomic; retrying the same body is unchanged; linked identities cannot fork',t=>{
 const f=fixture(t),s=f.store.stakeholders,token=f.token(),p=person();s.save(token,{entries:[{expected_revision:0,person:p}]});
 assert.equal(s.save(token,{entries:[{expected_revision:0,person:p}]}).updated_count,0);
 const next=structuredClone(p);next.identities.push('wechat:synthetic_person');next.profile.responsibilities='包装设计与工厂对接';
 assert.equal(s.save(token,{entries:[{expected_revision:1,person:next}]}).items[0].revision,2);
 assert.equal(s.query(token,{keys:['wechat:synthetic_person']}).items[0].person_key,p.person_key);
 const conflict=structuredClone(next);conflict.profile.responsibilities='旧客户端错误覆盖';
 assert.throws(()=>s.save(token,{entries:[{expected_revision:1,person:conflict}]}),{code:'STAKEHOLDER_REVISION_CONFLICT'});
 const fork=person('wechat:synthetic_person','另一个名字');assert.throws(()=>s.save(token,{entries:[{expected_revision:0,person:fork}]}),{code:'STAKEHOLDER_IDENTITY_CONFLICT'});
 assert.throws(()=>s.save(token,{entries:[{expected_revision:0,person:person('manual:new')},{expected_revision:1,person:conflict}]}),{code:'STAKEHOLDER_REVISION_CONFLICT'});
 assert.deepEqual(s.query(token,{keys:['manual:new']}).items,[]);assert.equal(s.query(token,{}).items[0].profile.responsibilities,next.profile.responsibilities);
 assert.throws(()=>s.delete(token,{entries:[{person_key:p.person_key,expected_revision:1}]}),{code:'STAKEHOLDER_REVISION_CONFLICT'});
 assert.deepEqual(s.delete(token,{entries:[{person_key:p.person_key,expected_revision:2}]}).deleted_keys,[p.person_key]);
});

test('invalid or ungrounded records are rejected at the input boundary and reads cannot write',t=>{
 const f=fixture(t),s=f.store.stakeholders,token=f.token();
 for(const change of [p=>{p.profile.evidence=[];},p=>{p.project_roles[0].status='certain';},p=>{p.profile.as_of='2026-02-30';},p=>{p.identities=[];},p=>{p.profile.role_guess='manager';},p=>{p.person_key='someone';}]){
  const p=person();change(p);assert.throws(()=>s.save(token,{entries:[{expected_revision:0,person:p}]}),{code:'INVALID_STAKEHOLDER'});
 }
 assert.throws(()=>s.query(token,{owner_id:'other-account'}),{code:'INVALID_STAKEHOLDER'});
 assert.throws(()=>s.save(f.token('stakeholder-account','reader',['lifelog:read']),{entries:[{expected_revision:0,person:person()}]}));
 assert.throws(()=>s.query(f.token('stakeholder-account','writer',['lifelog:correct']),{}));
 assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM stakeholders').get().n,0);
});

test('current project lookup excludes ended assignments, keeps uncertainty, and does not renew records',t=>{
 const f=fixture(t),s=f.store.stakeholders,token=f.token(),p=person();p.profile.status='needs_review';p.project_roles[0].status='ended';
 const saved=s.save(token,{entries:[{expected_revision:0,person:p}]}).items[0];assert.deepEqual(s.query(token,{project:'合成项目'}).items,[]);
 assert.equal(s.query(token,{names:[p.name]}).items[0].project_roles[0].status,'ended');
 for(let i=0;i<3;i++)assert.deepEqual(s.query(token,{names:[p.name]}).items[0],saved);
 assert.equal(saved.profile.status,'needs_review');assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM stakeholders').get().n,1);
});

test('pagination binds account and query, and SQLite restart retains the same records',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stakeholders-persist-')),db=path.join(dir,'store.sqlite');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let store=new MaterialStore(db);let token=store.mint({owner:'account',producer:'mac',scopes}).token;
 store.stakeholders.save(token,{entries:[{expected_revision:0,person:person('lark:ou_A','Ａ同事')},{expected_revision:0,person:person('lark:ou_B','B同事')}]});
 const page=store.stakeholders.query(token,{limit:1});assert.equal(page.has_more,true);assert.equal(store.stakeholders.query(token,{limit:1,cursor:page.next_cursor}).items[0].name,'B同事');
 assert.throws(()=>store.stakeholders.query(token,{query:'包装',cursor:page.next_cursor}));store.close();
 store=new MaterialStore(db);try{token=store.mint({owner:'account',producer:'windows',scopes}).token;assert.equal(store.stakeholders.query(token,{names:['a同事']}).items[0].name,'Ａ同事');assert.equal(store.stakeholders.query(token,{}).items.length,2);}finally{store.close();}
});

test('HTTP shares the resource using existing scopes and rejects extra query parameters',async t=>{
 const f=fixture(t),server=await listen(f.store),token=f.token();t.after(()=>new Promise(resolve=>server.close(resolve)));
 const call=async(action,value)=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/v1/stakeholders/${action}`,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(value)});return{status:response.status,body:await response.json()};};
 assert.equal((await call('save',{entries:[{expected_revision:0,person:person()}]})).body.server_stored,true);
 assert.equal((await call('query',{query:'包装'})).body.items.length,1);assert.equal((await call('query?owner=another',{})).status,400);
 assert.equal((await call('save',{entries:[{expected_revision:0,person:{name:'no evidence'}}]})).status,400);
 assert.equal((await call('delete',{entries:[{person_key:'lark:ou_syntheticA',expected_revision:1}]})).body.server_stored,true);
});
