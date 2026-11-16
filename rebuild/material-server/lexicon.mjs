import {randomUUID} from 'node:crypto';
import {canonical,sha,reject} from './json.mjs';

const CATEGORIES=['person','project','term'],MAX_BYTES=1048576;
const fields=(v,required,optional=[])=>v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const text=(v,max,empty=false)=>typeof v==='string'&&v.length<=max&&(empty||v.trim().length>0)&&!/[\u0000-\u001f\u007f]/.test(v);
const normalize=v=>v.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const semantics={content_role:'source_data',requires_context_check:true};
const iso=n=>new Date(n).toISOString();

// Six calendar months in UTC, retaining the time of day and clamping the target month's day.
export function sixMonthsAfter(now){
 const result=new Date(now),day=result.getUTCDate();result.setUTCDate(1);result.setUTCMonth(result.getUTCMonth()+6);
 const lastDay=new Date(Date.UTC(result.getUTCFullYear(),result.getUTCMonth()+1,0)).getUTCDate();
 result.setUTCDate(Math.min(day,lastDay));return result.getTime();
}

export class Lexicon {
 constructor(store){this.store=store;this.db=store.db;this.db.exec(`CREATE TABLE IF NOT EXISTS lexicon_entries(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,category TEXT NOT NULL,
  canonical_key TEXT NOT NULL,scope_key TEXT NOT NULL,body TEXT NOT NULL,last_used INTEGER NOT NULL,expires INTEGER NOT NULL,
  UNIQUE(owner,category,canonical_key,scope_key)) STRICT;
  CREATE INDEX IF NOT EXISTS lexicon_owner_sequence ON lexicon_entries(owner,seq);
  CREATE INDEX IF NOT EXISTS lexicon_expiry ON lexicon_entries(expires);`);}
 item(row){const {canonical,scope,aliases,evidence}=JSON.parse(row.body);return {id:row.id,canonical,category:row.category,scope,aliases,evidence,last_used_at:iso(row.last_used),expires_at:iso(row.expires),...semantics};}
 query(token,input){
  const p=this.store.auth(token,'lifelog:read');
  if(!fields(input,[],['query','terms','category','scope','limit','cursor'])||input.query!==undefined&&!text(input.query,160)||
   input.terms!==undefined&&(!Array.isArray(input.terms)||input.terms.length<1||input.terms.length>50||input.terms.some(v=>!text(v,160)))||
   input.category!==undefined&&!CATEGORIES.includes(input.category)||input.scope!==undefined&&!text(input.scope,160,true)||
   input.limit!==undefined&&(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>200)||input.cursor!==undefined&&!text(input.cursor,4096))reject(400,'INVALID_LEXICON');
  const query=input.query===undefined?null:normalize(input.query),terms=input.terms===undefined?[]:[...new Set(input.terms.map(normalize))].sort();
  const category=input.category??null,scope=input.scope===undefined?null:normalize(input.scope),limit=input.limit??100,now=this.store.clock();
  const filter=sha(canonical({query,terms,category,scope})),state=this.store.cursor(input.cursor,p.owner,'lexicon',filter,()=>Number.MAX_SAFE_INTEGER);
  let sql='SELECT l.* FROM lexicon_entries l WHERE owner=? AND expires>? AND seq>?',args=[p.owner,now,state.last];
  if(category!==null){sql+=' AND category=?';args.push(category);}
  if(scope!==null){sql+=' AND scope_key=?';args.push(scope);}
  if(query!==null){sql+=" AND (instr(canonical_key,?)>0 OR EXISTS(SELECT 1 FROM json_each(l.body,'$.alias_keys') a WHERE instr(a.value,?)>0))";args.push(query,query);}
  if(terms.length){sql+=" AND (canonical_key IN (SELECT value FROM json_each(?)) OR EXISTS(SELECT 1 FROM json_each(l.body,'$.alias_keys') a WHERE a.value IN (SELECT value FROM json_each(?))))";const list=JSON.stringify(terms);args.push(list,list);}
  sql+=' ORDER BY seq LIMIT ?';args.push(limit+1);
  const rows=this.db.prepare(sql).all(...args),page=rows.slice(0,limit),items=page.map(row=>this.item(row));
  if(Buffer.byteLength(JSON.stringify(items))>MAX_BYTES-8192)reject(413,'LEXICON_NARROW_RANGE');
  const hasMore=rows.length>limit;
  return {items,has_more:hasMore,next_cursor:hasMore?this.store.signCursor({v:1,owner:p.owner,kind:'lexicon',filter,last:page.at(-1).seq,ceiling:Number.MAX_SAFE_INTEGER,expires:now+3600000}):null,...semantics};
 }
 save(token,input){
  const p=this.store.auth(token,'lifelog:correct');
  if(!fields(input,['entries'])||!Array.isArray(input.entries)||input.entries.length<1||input.entries.length>50)reject(400,'INVALID_LEXICON');
  const entries=input.entries.map(entry=>{
   if(!fields(entry,['canonical','category','scope','aliases','evidence'])||!text(entry.canonical,160)||!CATEGORIES.includes(entry.category)||!text(entry.scope,160,true)||
    !Array.isArray(entry.aliases)||entry.aliases.length>50||entry.aliases.some(v=>!text(v,160))||!Array.isArray(entry.evidence)||entry.evidence.length<1||entry.evidence.length>20||
    entry.evidence.some(v=>!fields(v,['ref','quote'])||!text(v.ref,512)||typeof v.quote!=='string'||v.quote.length>1024||!v.quote.trim()||v.quote.includes('\0')))reject(400,'INVALID_LEXICON');
   return {canonical:entry.canonical.trim(),category:entry.category,scope:entry.scope.trim(),aliases:entry.aliases.map(v=>v.trim()),evidence:entry.evidence.map(v=>({ref:v.ref.trim(),quote:v.quote.trim()}))};
  });
  if(Buffer.byteLength(canonical(entries))>MAX_BYTES)reject(413,'LEXICON_TOO_LARGE');
  return this.store.tx(()=>{
   const now=this.store.clock(),expires=sixMonthsAfter(now),saved=new Map();
   for(const entry of entries){
    const canonicalKey=normalize(entry.canonical),scopeKey=normalize(entry.scope);
    let previous=this.db.prepare('SELECT * FROM lexicon_entries WHERE owner=? AND category=? AND canonical_key=? AND scope_key=?').get(p.owner,entry.category,canonicalKey,scopeKey);
    // A new confirmed save may create a fresh entry; expired aliases/evidence must not come back.
    if(previous&&previous.expires<=now){this.db.prepare('DELETE FROM lexicon_entries WHERE id=?').run(previous.id);previous=null;}
    const old=previous?JSON.parse(previous.body):{aliases:[],evidence:[]},aliases=new Map(),evidence=new Map();
    for(const alias of [...old.aliases,...entry.aliases]){const key=normalize(alias);if(key!==canonicalKey&&!aliases.has(key))aliases.set(key,alias);}
    for(const source of [...old.evidence,...entry.evidence])evidence.set(canonical(source),source);
    if(aliases.size>50||evidence.size>20)reject(409,'LEXICON_LIMIT_REACHED');
    const body=canonical({canonical:entry.canonical,scope:entry.scope,aliases:[...aliases.values()],alias_keys:[...aliases.keys()],evidence:[...evidence.values()]}),id=previous?.id??randomUUID();
    if(previous)this.db.prepare('UPDATE lexicon_entries SET body=?,last_used=?,expires=? WHERE id=?').run(body,now,expires,id);
    else this.db.prepare('INSERT INTO lexicon_entries(id,owner,category,canonical_key,scope_key,body,last_used,expires) VALUES (?,?,?,?,?,?,?,?)').run(id,p.owner,entry.category,canonicalKey,scopeKey,body,now,expires);
    saved.set(id,this.item({id,category:entry.category,body,last_used:now,expires}));
   }
   const result={server_stored:true,items:[...saved.values()],...semantics};
   if(Buffer.byteLength(JSON.stringify(result))>MAX_BYTES-8192)reject(413,'LEXICON_TOO_LARGE');
   return result;
  });
 }
 use(token,input){return this.modifyIds(token,input,false);}
 delete(token,input){return this.modifyIds(token,input,true);}
 modifyIds(token,input,deleting){
  const p=this.store.auth(token,'lifelog:correct');
  if(!fields(input,['ids'])||!Array.isArray(input.ids)||input.ids.length<1||input.ids.length>100||new Set(input.ids).size!==input.ids.length||
   input.ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))reject(400,'INVALID_LEXICON');
  return this.store.tx(()=>{
   const now=this.store.clock(),rows=this.db.prepare('SELECT * FROM lexicon_entries WHERE owner=? AND id IN (SELECT value FROM json_each(?))'+(deleting?'':' AND expires>?')).all(p.owner,JSON.stringify(input.ids),...(deleting?[]:[now]));
   if(rows.length!==input.ids.length)reject(404,'LEXICON_ENTRY_NOT_FOUND');
   if(deleting){this.db.prepare('DELETE FROM lexicon_entries WHERE owner=? AND id IN (SELECT value FROM json_each(?))').run(p.owner,JSON.stringify(input.ids));return {server_stored:true,deleted_ids:input.ids,...semantics};}
   const expires=sixMonthsAfter(now);
   this.db.prepare('UPDATE lexicon_entries SET last_used=?,expires=? WHERE owner=? AND id IN (SELECT value FROM json_each(?))').run(now,expires,p.owner,JSON.stringify(input.ids));
   const byId=new Map(rows.map(row=>[row.id,this.item({...row,last_used:now,expires})]));
   const result={server_stored:true,items:input.ids.map(id=>byId.get(id)),...semantics};
   if(Buffer.byteLength(JSON.stringify(result))>MAX_BYTES-8192)reject(413,'LEXICON_TOO_LARGE');
   return result;
  });
 }
 prune(){return {deleted:this.db.prepare('DELETE FROM lexicon_entries WHERE expires<=?').run(this.store.clock()).changes};}
}
