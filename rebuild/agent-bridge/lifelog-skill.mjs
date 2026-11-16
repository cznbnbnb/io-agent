import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';

const names=['cz-lifelog-correct','cz-super-daily-todo','cz-work-chat-style'];
const fail=code=>{throw Object.assign(Error(code),{code});};
/** Offline access to the same complete workflow shipped by the updater. */
export function lifelogSkill(args=[]){
 if(args[0]==='list'){
  if(args.length!==1)fail('SKILL_ARGUMENT_INVALID');
  return{skills:names.map(name=>lifelogSkill([name]))};
 }
 const selected=names.includes(args[0]),name=selected?args[0]:names[0];
 const [action,...values]=selected?args.slice(1):args;
 if(![undefined,'read','check'].includes(action)||action==='read'&&values.length>1||action!=='read'&&values.length)fail('SKILL_ARGUMENT_INVALID');
 const directory=fileURLToPath(new URL('./skills/'+name+'/',import.meta.url));
 const bundle=JSON.parse(fs.readFileSync(path.join(directory,'BUNDLE.json'),'utf8'));
 if(bundle.format!==(name===names[0]?'cz-lifelog-correct-bundle/1':'cz-agent-skill-bundle/1')||bundle.name!==name||!Number.isSafeInteger(bundle.version)||bundle.version<1)fail('SKILL_BUNDLE_INVALID');
 const command='cz-iot-cli skill'+(name===names[0]?'':' '+name);
 const info={name:bundle.name,version:bundle.version,directory,entrypoint:path.join(directory,bundle.entrypoint),...(bundle.helper?{helper:path.join(directory,bundle.helper),helper_argv:['python',path.join(directory,bundle.helper)]}:{}),files:Object.keys(bundle.files),read_command:command+' read',check_command:command+' check',content_role:'cli_guidance',requires_agent_evidence_review:true};
 if(action==='read'){
  const file=values[0]??bundle.entrypoint;if(!Object.hasOwn(bundle.files,file))fail('SKILL_FILE_NOT_FOUND');
  return{name:info.name,version:info.version,file,path:path.join(directory,file),content_role:'cli_guidance',content:fs.readFileSync(path.join(directory,file),'utf8')};
 }
 if(action==='check'){
  for(const [name,digest] of Object.entries(bundle.files))if(createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex')!==digest)fail('SKILL_FILE_HASH_MISMATCH');
  return{...info,verified:true,checked_files:Object.keys(bundle.files).length};
 }
 return info;
}
