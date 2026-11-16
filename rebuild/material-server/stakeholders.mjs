import {canonical,sha,reject} from './json.mjs';

const semantics={content_role:'source_data',requires_context_check:true};
const fields=(v,required,optional=[])=>v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const text=(v,max,empty=false)=>typeof v==='string'&&v.length<=max&&(empty||v.trim().length>0)&&!/[\u0000-\u001f\u007f]/.test(v);
const normalize=v=>v.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const key=v=>typeof v==='string'&&/^(?:lark:ou_[A-Za-z0-9]+|wechat:[A-Za-z0-9_.-]+|manual:[A-Za-z0-9_.:-]+)$/.test(v)&&v.length<=180;
const date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const evidence=v=>Array.isArray(v)&&v.length>0&&v.length<=12&&v.every(s=>fields(s,['ref','quote'])&&text(s.ref,512)&&typeof s.quote==='string'&&s.quote.trim().length>0&&s.quote.length<=1200&&!s.quote.includes('\0'));

export class Stakeholders {
 constructor(store){
  this.store=store;this.db=store.db;
  this.db.exec(`CREATE TABLE IF NOT EXISTS stakeholders(
   seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL,person_key TEXT NOT NULL,
   revision INTEGER NOT NULL,body TEXT NOT NULL,search_text TEXT NOT NULL,updated INTEGER NOT NULL,
   UNIQUE(owner,person_key)) STRICT;
   CREATE INDEX IF NOT EXISTS stakeholders_owner_seq ON stakeholders(owner,seq);`);
 }
 item(row){const {person}=JSON.parse(row.body);return{...person,revision:row.revision,updated_at:new Date(row.updated).toISOString(),...semantics};}
 query(token,input){
  const p=this.store.auth(token,'lifelog:read');
  if(!fields(input,[],['query','names','keys','project','relation','limit','cursor'])||
   input.query!==undefined&&!text(input.query,160)||input.project!==undefined&&!text(input.project,160)||
   input.names!==undefined&&(!Array.isArray(input.names)||!input.names.length||input.names.length>50||input.names.some(v=>!text(v,160)))||
   input.keys!==undefined&&(!Array.isArray(input.keys)||!input.keys.length||input.keys.length>50||input.keys.some(v=>!key(v)))||
   input.relation!==undefined&&!['internal','external','unknown'].includes(input.relation)||
   input.limit!==undefined&&(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>100)||input.cursor!==undefined&&!text(input.cursor,4096))reject(400,'INVALID_STAKEHOLDER');
  const filter={query:input.query===undefined?null:normalize(input.query),names:[...new Set((input.names??[]).map(normalize))].sort(),keys:[...new Set(input.keys??[])].sort(),project:input.project===undefined?null:normalize(input.project),relation:input.relation??null};
  const digest=sha(canonical(filter)),cursor=this.store.cursor(input.cursor,p.owner,'stakeholders',digest,()=>Number.MAX_SAFE_INTEGER),limit=input.limit??50;
  let sql='SELECT s.* FROM stakeholders s WHERE owner=? AND seq>?',args=[p.owner,cursor.last];
  if(filter.query!==null){sql+=' AND instr(search_text,?)>0';args.push(filter.query);}
  if(filter.names.length){sql+=" AND EXISTS(SELECT 1 FROM json_each(s.body,'$.name_keys') n WHERE n.value IN (SELECT value FROM json_each(?)))";args.push(JSON.stringify(filter.names));}
  if(filter.keys.length){sql+=" AND EXISTS(SELECT 1 FROM json_each(s.body,'$.person.identities') i WHERE i.value IN (SELECT value FROM json_each(?)))";args.push(JSON.stringify(filter.keys));}
  if(filter.project!==null){sql+=" AND EXISTS(SELECT 1 FROM json_each(s.body,'$.active_projects') v WHERE v.value=?)";args.push(filter.project);}
  if(filter.relation!==null){sql+=" AND json_extract(s.body,'$.person.profile.relation')=?";args.push(filter.relation);}
  sql+=' ORDER BY seq LIMIT ?';args.push(limit+1);
  const rows=this.db.prepare(sql).all(...args),page=rows.slice(0,limit),hasMore=rows.length>limit,items=page.map(row=>this.item(row));
  if(Buffer.byteLength(JSON.stringify(items))>1040384)reject(413,'STAKEHOLDERS_NARROW_RANGE');
  return{items,has_more:hasMore,next_cursor:hasMore?this.store.signCursor({v:1,owner:p.owner,kind:'stakeholders',filter:digest,last:page.at(-1).seq,ceiling:Number.MAX_SAFE_INTEGER,expires:this.store.clock()+3600000}):null,...semantics};
 }
 save(token,input){
  const p=this.store.auth(token,'lifelog:correct');
  if(!fields(input,['entries'])||!Array.isArray(input.entries)||!input.entries.length||input.entries.length>20)reject(400,'INVALID_STAKEHOLDER');
  const entries=input.entries.map(entry=>{
   if(!fields(entry,['expected_revision','person'])||!Number.isSafeInteger(entry.expected_revision)||entry.expected_revision<0)reject(400,'INVALID_STAKEHOLDER');
   const person=entry.person;
   if(!fields(person,['person_key','identities','name','aliases','profile','project_roles'],['notes'])||!key(person.person_key)||!text(person.name,160)||
    !Array.isArray(person.identities)||!person.identities.includes(person.person_key)||person.identities.length>8||person.identities.some(v=>!key(v))||new Set(person.identities).size!==person.identities.length||
    !Array.isArray(person.aliases)||person.aliases.length>30||person.aliases.some(v=>!text(v,160))||person.notes!==undefined&&!text(person.notes,2000,true))reject(400,'INVALID_STAKEHOLDER');
   const profile=person.profile;
   if(!fields(profile,['relation','organization','department','responsibilities','status','as_of','evidence'])||!['internal','external','unknown'].includes(profile.relation)||
    !text(profile.organization,200,true)||!text(profile.department,300,true)||!text(profile.responsibilities,1000,true)||!['confirmed','needs_review'].includes(profile.status)||!date(profile.as_of)||!evidence(profile.evidence)||
    !Array.isArray(person.project_roles)||person.project_roles.length>30||person.project_roles.some(role=>!fields(role,['project','role','status','as_of','evidence'])||!text(role.project,160)||!text(role.role,1000)||!['confirmed','needs_review','ended'].includes(role.status)||!date(role.as_of)||!evidence(role.evidence)))reject(400,'INVALID_STAKEHOLDER');
   const active=person.project_roles.filter(v=>v.status!=='ended');
   const body=canonical({person,name_keys:[...new Set([person.name,...person.aliases].map(normalize))],active_projects:[...new Set(active.map(v=>normalize(v.project)))]});
   const search=normalize([person.name,...person.aliases,profile.organization,profile.department,profile.responsibilities,...active.flatMap(v=>[v.project,v.role])].join(' '));
   return{person_key:person.person_key,expected_revision:entry.expected_revision,body,search,identities:person.identities};
  });
  if(new Set(entries.map(v=>v.person_key)).size!==entries.length)reject(400,'INVALID_STAKEHOLDER');
  return this.store.tx(()=>{
   const now=this.store.clock(),items=[];let updated=0;
   for(const entry of entries){
    const old=this.db.prepare('SELECT * FROM stakeholders WHERE owner=? AND person_key=?').get(p.owner,entry.person_key);
    if(old?.body===entry.body){items.push(this.item(old));continue;}
    if((old?.revision??0)!==entry.expected_revision)reject(409,'STAKEHOLDER_REVISION_CONFLICT');
    const linked=this.db.prepare("SELECT person_key FROM stakeholders s WHERE owner=? AND person_key<>? AND EXISTS(SELECT 1 FROM json_each(s.body,'$.person.identities') i WHERE i.value IN (SELECT value FROM json_each(?))) LIMIT 1").get(p.owner,entry.person_key,JSON.stringify(entry.identities));
    if(linked)reject(409,'STAKEHOLDER_IDENTITY_CONFLICT');
    const revision=(old?.revision??0)+1;
    if(old)this.db.prepare('UPDATE stakeholders SET body=?,search_text=?,revision=?,updated=? WHERE owner=? AND person_key=?').run(entry.body,entry.search,revision,now,p.owner,entry.person_key);
    else this.db.prepare('INSERT INTO stakeholders(owner,person_key,revision,body,search_text,updated) VALUES (?,?,?,?,?,?)').run(p.owner,entry.person_key,revision,entry.body,entry.search,now);
    updated++;items.push(this.item({body:entry.body,revision,updated:now}));
   }
   const result={server_stored:true,updated_count:updated,items,...semantics};if(Buffer.byteLength(JSON.stringify(result))>1040384)reject(413,'STAKEHOLDERS_TOO_LARGE');return result;
  });
 }
 delete(token,input){
  const p=this.store.auth(token,'lifelog:correct');
  if(!fields(input,['entries'])||!Array.isArray(input.entries)||!input.entries.length||input.entries.length>50||
   input.entries.some(v=>!fields(v,['person_key','expected_revision'])||!key(v.person_key)||!Number.isSafeInteger(v.expected_revision)||v.expected_revision<1)||new Set(input.entries.map(v=>v.person_key)).size!==input.entries.length)reject(400,'INVALID_STAKEHOLDER');
  return this.store.tx(()=>{
   for(const entry of input.entries){
    const row=this.db.prepare('SELECT revision FROM stakeholders WHERE owner=? AND person_key=?').get(p.owner,entry.person_key);
    if(!row)reject(404,'STAKEHOLDER_NOT_FOUND');if(row.revision!==entry.expected_revision)reject(409,'STAKEHOLDER_REVISION_CONFLICT');
    this.db.prepare('DELETE FROM stakeholders WHERE owner=? AND person_key=?').run(p.owner,entry.person_key);
   }
   return{server_stored:true,deleted_keys:input.entries.map(v=>v.person_key),...semantics};
  });
 }
}
