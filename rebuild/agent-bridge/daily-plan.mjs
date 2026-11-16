import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';

const fail=code=>{throw Object.assign(Error(code),{code});};
// Personal resource coordinates, outside the update inventory. No scheduler or credentials.
export function dailyPlan(action,value){
 const file=path.join(process.env.IO_AGENT_PAIRING_HOME||path.join(os.homedir(),'.turboio'),'daily-plan.json');
 if(!['show','register'].includes(action))fail('DAILY_PLAN_ARGUMENT_INVALID');
 if(action==='show')return{configured:fs.existsSync(file),config_file:file,registration_scope:'local_os_user',scheduler_managed_by:'agent_host',...(fs.existsSync(file)?{registration:JSON.parse(fs.readFileSync(file,'utf8'))}:{})};
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['base_url','base_token','plan_table_id','review_table_id'].includes(k))||typeof value.base_url!=='string'||typeof value.base_token!=='string'||typeof value.plan_table_id!=='string'||(value.review_table_id!==undefined&&typeof value.review_table_id!=='string'))fail('DAILY_PLAN_ARGUMENT_INVALID');
 if(!/^https:\/\/[a-z0-9-]+\.(?:feishu\.cn|larksuite\.com)\/base\/[A-Za-z0-9]+(?:\?[^#\s]*)?$/.test(value.base_url)||!value.base_url.split('?')[0].endsWith('/'+value.base_token)||!/^tbl[A-Za-z0-9]+$/.test(value.plan_table_id)||(value.review_table_id!==undefined&&!/^tbl[A-Za-z0-9]+$/.test(value.review_table_id)))fail('DAILY_PLAN_COORDINATES_INVALID');
 const registration={schema:1,...value,time_zone:'Asia/Shanghai',registered_at:new Date().toISOString()};
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 const temporary=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(temporary,JSON.stringify(registration,null,2)+'\n',{mode:0o600});fs.renameSync(temporary,file);
 return{registered:true,config_file:file,registration_scope:'local_os_user',registration,schedules_created:0};
}
