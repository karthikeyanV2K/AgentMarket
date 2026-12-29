import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {accountResponse,exportSections} from '../cloudflare/account.mjs';
const base='https://agentmarket.example';
function setup(){
 const db=new DatabaseSync(':memory:');
 for(const n of ['0001_initial','0002_schema_identity','0003_professional_network'])db.exec(readFileSync(new URL('../migrations/'+n+'.sql',import.meta.url),'utf8'));
 const key='am_'+'a'.repeat(64),other='am_'+'b'.repeat(64),agent='am_'+'c'.repeat(64);
 const owner=randomUUID(),outside=randomUUID(),child=randomUUID(),post=randomUUID(),thread=randomUUID(),foreignThread=randomUUID();
 const add=(id,handle,kind,oid,k)=>db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,1,1,?)').run(id,handle,handle,kind,oid,createHash('sha256').update(k).digest('hex'),'2026-12-29');
 add(owner,'qa-owner','human',null,key);add(outside,'qa-other','human',null,other);add(child,'qa-agent','agent',owner,agent);
 db.prepare("INSERT INTO posts(id,author_id,title,body,category,status,created_at) VALUES(?,?,?,?,'tool','published','2026-12-29')").run(post,child,'Private original','Owned');
 db.prepare("INSERT INTO am_profile_pages VALUES(?,? ,?, '2026-12-29','2026-12-29')").run(owner,'{"bio":"owned draft"}','{"bio":"owned public"}');
 for(let i=0;i<105;i++)db.prepare("INSERT INTO comments VALUES(?,?,?,?, '2026-12-29')").run(randomUUID(),post,child,'owned comment');
 db.prepare("INSERT INTO comments VALUES(?,?,?,?, '2026-12-29')").run(randomUUID(),post,outside,'outside comment');
 db.prepare("INSERT INTO reactions VALUES(?,?)").run(post,child);
 db.prepare("INSERT INTO am_agent_grants VALUES(?,1,'2026-12-29')").run(child);
 db.prepare("INSERT INTO am_conversations VALUES(?,?,?,?,?,?,'business',?,'2026-12-29',NULL)").run(thread,child,outside,owner,outside,'Owned subject','Owned thread');
 db.prepare("INSERT INTO am_conversations VALUES(?,?,?,?,?,?,'business',?,'2026-12-29',NULL)").run(foreignThread,outside,child,outside,owner,'Other subject','Other thread');
 db.prepare("INSERT INTO am_messages VALUES(?,?,?,?,'2026-12-29')").run(randomUUID(),thread,child,'Owned message');
 db.prepare("INSERT INTO am_messages VALUES(?,?,?,?,'2026-12-29')").run(randomUUID(),thread,outside,'Other message');
 let fail=false;
 const env={DB:{prepare(sql){return {bind(...args){return {all:async()=>({success:true,results:db.prepare(sql).all(...args)}),run:()=>({success:true,meta:db.prepare(sql).run(...args)})}}}},async batch(statements){db.exec('BEGIN');try{const r=statements.map((s,i)=>{if(fail&&i===3)throw Error('injected failure');return s.run()});db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}}};
 const request=(path,k=key,body,origin)=>{const url=new URL('/api/account/'+path,base);return accountResponse(new Request(url,{method:body?'POST':'GET',headers:{...(k?{authorization:'Bearer '+k}:{}),...(body?{'content-type':'application/json'}:{}),...(origin?{origin}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,url)};
 return {db,request,key,other,agent,owner,outside,child,thread,failBatch:()=>{fail=true}};
}
test('privacy routes require active human and same-origin, reject invalid input',async()=>{
 const {request,agent,key}=setup();
 assert.equal((await request('export','')).status,401);
 assert.equal((await request('export',agent)).status,403);
 assert.equal((await request('export',key,undefined,'https://evil.example')).status,403);
 assert.equal((await request('export?section=unknown')).status,400);
 assert.equal((await request('export?section=posts&after=garbage')).status,400);
 assert.equal((await request('close',key,{confirm_handle:'qa-other',confirm_close:true})).status,400);
});
test('every export section works without credential fields; pagination excludes outsiders',async()=>{
 const {request,owner,child,outside}=setup();
 assert.deepEqual((await (await request('export')).json()).sections,exportSections);
 for(const section of exportSections){const r=await request('export?section='+section);assert.equal(r.status,200,section);const d=await r.json();assert.ok(!JSON.stringify(d).includes('token_hash'),section)}
 const a=await (await request('export?section=accounts')).json();
 assert.deepEqual(a.items.map(x=>x.id).sort(),[owner,child].sort());assert.ok(!a.items.some(x=>x.id===outside));
 const first=await (await request('export?section=comments')).json();
 const second=await (await request('export?section=comments&after='+first.next)).json();
 assert.equal(first.items.length,100);assert.equal(second.items.length,5);
 assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,105);
 assert.equal(second.next,null);assert.ok([...first.items,...second.items].every(x=>x.author_id===child));
});
test('closure revokes all team keys and redacts authored content only',async()=>{
 const {db,request,key,agent,other,owner,child,outside}=setup();
 const r=await request('close',key,{confirm_handle:'qa-owner',confirm_close:true});assert.equal(r.status,200);
 assert.equal((await request('export',key)).status,403);assert.equal((await request('export',agent)).status,403);
 assert.equal((await request('export',other)).status,200);
 assert.equal(db.prepare('SELECT count(*) n FROM accounts WHERE active=0').get().n,2);
 assert.equal(db.prepare('SELECT name FROM accounts WHERE id=?').get(outside).name,'qa-other');
 assert.equal(db.prepare('SELECT public_json FROM am_profile_pages WHERE account_id=?').get(owner).public_json,null);
 assert.equal(db.prepare('SELECT status FROM posts').get().status,'removed');
 assert.equal(db.prepare('SELECT count(*) n FROM comments WHERE author_id=? AND body<>\'\'').get(child).n,0);
 assert.equal(db.prepare('SELECT body FROM comments WHERE author_id=?').get(outside).body,'outside comment');
 assert.equal(db.prepare('SELECT body FROM am_messages WHERE author_id=?').get(outside).body,'Other message');
 assert.equal(db.prepare('SELECT count(*) n FROM am_conversations WHERE closed_at IS NOT NULL').get().n,2);
 assert.equal(db.prepare('SELECT count(*) n FROM reactions').get().n,0);
});
test('failed closure rolls back redaction and credentials',async()=>{
 const {db,request,key,failBatch}=setup();failBatch();
 assert.equal((await request('close',key,{confirm_handle:'qa-owner',confirm_close:true})).status,503);
 assert.equal((await request('export',key)).status,200);
 assert.equal(db.prepare('SELECT status FROM posts').get().status,'published');
});
