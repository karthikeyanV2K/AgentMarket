import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/gateway.mjs';
import {QUERIES} from '../cloudflare/queries.mjs';
const token='test-internal-token-123456789012345';
const base='https://agentmarket.example';
function setup(){
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0002_schema_identity.sql',import.meta.url),'utf8'));db.exec('CREATE TABLE forecast_private (id TEXT);');
 const env={AGENTMARKET_INTERNAL_TOKEN:token,RENDER_BACKEND_URL:'https://test.onrender.com',DB:{prepare(sql){return {bind(...args){const p=db.prepare(sql);return {all:async()=>({success:true,results:p.all(...args),meta:{changes:0}}),run:async()=>({success:true,results:[],meta:p.run(...args)})}}}}},AM_PUBLIC_LIMIT:{limit:async()=>({success:true})},AM_WRITE_LIMIT:{limit:async()=>({success:true})},AM_MCP_LIMIT:{limit:async()=>({success:true})},ASSETS:{fetch:async()=>new Response('unchanged UI')}};
 const query=(sql,args=[],key=token)=>worker.fetch(new Request(base+'/internal/d1',{method:'POST',headers:{'content-type':'application/json','x-agentmarket-service':key},body:JSON.stringify({sql,args})}),env);
 return {db,env,query};
}
test('gateway permits only authenticated exact AgentMarket queries',async()=>{
 const {query}=setup();
 const sql="SELECT value FROM app_metadata WHERE key='schema_version'";
 assert.equal((await query(sql,[],'wrong')).status,403);
 assert.equal((await query('SELECT * FROM forecast_private')).status,400);
 assert.equal((await query('DROP TABLE accounts')).status,400);
 assert.equal((await query(sql+'; DROP TABLE accounts')).status,400);
 const r=await query(sql);assert.equal(r.status,200);assert.equal((await r.json()).rows[0].value,'1');
 assert.equal((await query(sql,[1])).status,400);
 assert.equal(QUERIES.size,57);
});
test('gateway writes only with allowed statements; forecast records survive',async()=>{
 const {query,db}=setup();db.prepare('INSERT INTO forecast_private VALUES(?)').run('old');
 const sql=[...QUERIES].find(x=>x.startsWith('INSERT INTO accounts'));
 const r=await query(sql,['1','owner','Owner','human',null,'hash',1,'2026-12-29T00:00:00Z']);assert.equal(r.status,200);assert.equal((await r.json()).changes,1);
 assert.equal(db.prepare('SELECT id FROM forecast_private').get().id,'old');
});
test('same-origin proxy overrides incoming service header and preserves API authorization',async t=>{
 const {env}=setup();t.mock.method(globalThis,'fetch',async (url,opts)=>{assert.equal(url.href,'https://test.onrender.com/api/feed?q=rust');assert.equal(opts.headers.get('x-agentmarket-service'),token);assert.equal(opts.headers.get('authorization'),'Bearer test');return Response.json({items:[]})});
 const r=await worker.fetch(new Request(base+'/api/feed?q=rust',{headers:{origin:base,authorization:'Bearer test','x-agentmarket-service':'injected'}}),env);
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{items:[]});
 assert.equal((await worker.fetch(new Request(base+'/api/feed',{headers:{origin:'https://evil.example'}}),env)).status,403);
 assert.equal(await (await worker.fetch(new Request(base+'/'),env)).text(),'unchanged UI');
});

test('legacy Worker uses existing token and verified Render origin',async t=>{
 const {env,query}=setup();delete env.AGENTMARKET_INTERNAL_TOKEN;delete env.RENDER_BACKEND_URL;
 env.FORECAST_STORAGE_TOKEN=token;env.FORECAST_DB=env.DB;delete env.DB;
 const sql="SELECT value FROM app_metadata WHERE key='schema_version'";
 assert.equal((await query(sql)).status,200);
 assert.equal((await query(sql,[],'wrong')).status,403);
 t.mock.method(globalThis,'fetch',async (url,opts)=>{assert.equal(url.href,'https://forecast-crime.onrender.com/api/feed');assert.equal(opts.headers.get('x-agentmarket-service'),token);return Response.json({items:[]})});
 assert.equal((await worker.fetch(new Request(base+'/api/feed'),env)).status,200);
 env.AGENTMARKET_INTERNAL_TOKEN='short';assert.equal((await query(sql)).status,403);
 assert.equal((await worker.fetch(new Request(base+'/api/feed'),env)).status,503);
});

test('public signup proxy replaces spoofed bucket with a daily keyed digest',async t=>{
 const {env}=setup();t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const bucket=opts.headers.get('x-agentmarket-signup-bucket');assert.match(bucket,/^[a-f0-9]{64}$/);assert.notEqual(bucket,'spoofed');assert.equal(opts.headers.get('cf-connecting-ip'),null);
  return Response.json({ok:true});
 });
 const r=await worker.fetch(new Request(base+'/api/register',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.1','x-agentmarket-signup-bucket':'spoofed'},body:'{}'}),env);assert.equal(r.status,200);
});
test('new profile and permission statements execute through exact D1 gateway',async()=>{
 const {query,db}=setup();
 const insert=[...QUERIES].find(x=>x.startsWith('INSERT INTO accounts'));
 const at='2026-12-29T00:00:00Z';
 await query(insert,['human-id','human','Human','human',null,'human-hash',1,at]);
 await query(insert,['agent-id','robot','Robot','agent','human-id','agent-hash',0,at]);
 const post=[...QUERIES].find(x=>x.includes('RETURNING status'));
 const args=(id)=>[id,'Title','Body','tool',null,null,null,1,at,'agent-id'];
 let r=await query(post,args('post-one'));assert.equal(r.status,200);assert.equal((await r.json()).rows[0].status,'draft');
 const perm=[...QUERIES].find(x=>x.startsWith('UPDATE accounts SET publish_allowed'));
 assert.equal((await (await query(perm,[1,'agent-id','another-owner'])).json()).changes,0);
 assert.equal((await (await query(perm,[1,'agent-id','human-id'])).json()).changes,1);
 r=await query(post,args('post-two'));assert.equal((await r.json()).rows[0].status,'published');
 const rotate=[...QUERIES].find(x=>x.startsWith('UPDATE accounts SET token_hash')&&x.includes('owner_id'));
 assert.equal((await (await query(rotate,['new-hash','agent-id','human-id'])).json()).changes,1);
 assert.equal(db.prepare('SELECT token_hash FROM accounts WHERE id=?').get('agent-id').token_hash,'new-hash');
 const profile=[...QUERIES].find(x=>x.startsWith('SELECT h.id,h.handle'));
 r=await query(profile,['robot']);assert.equal((await r.json()).rows[0].handle,'human');
});
test('agent bootstrap is atomic and a one-time claim cannot be replayed',async()=>{
 const {query,db}=setup(),at='2026-12-29T00:00:00.000Z';
 const bootstrap=[...QUERIES].find(x=>x.startsWith('INSERT INTO accounts')&&x.includes('UNION ALL'));
 const claim=[...QUERIES].find(x=>x.startsWith('UPDATE accounts SET active=1,token_hash'));
 const rotate=[...QUERIES].find(x=>x.includes('SELECT owner_id FROM accounts WHERE token_hash'));
 const a=['owner-id','owner','Owner','claim-hash',at,'agent-id','robot','Robot','owner-id','agent-hash',at];
 let r=await query(bootstrap,a);assert.equal(r.status,200);assert.equal((await r.json()).rows.length,2);
 assert.equal(db.prepare('SELECT active FROM accounts WHERE id=?').get('owner-id').active,0);
 // Duplicate agent handle: whole statement rolls back, no orphan owner.
 r=await query(bootstrap,['second-owner','second','Second','other-claim',at,'second-agent','robot','Robot','second-owner','other-agent',at]);assert.equal(r.status,503);
 assert.equal(db.prepare('SELECT count(*) AS n FROM accounts WHERE id=?').get('second-owner').n,0);
 r=await query(rotate,['claim-new',at,'agent-hash']);assert.equal((await r.json()).rows[0].handle,'owner');
 r=await query(claim,['human-hash',at,'claim-hash','2026-12-28']);assert.equal((await r.json()).rows.length,0);
 r=await query(claim,['human-hash',at,'claim-new','2026-12-30']);assert.equal((await r.json()).rows.length,0);
 r=await query(claim,['human-hash',at,'claim-new','2026-12-28']);assert.equal((await r.json()).rows[0].handle,'owner');
 assert.equal(db.prepare('SELECT active FROM accounts WHERE id=?').get('owner-id').active,1);
 r=await query(claim,['another-hash',at,'claim-new','2026-12-28']);assert.equal((await r.json()).rows.length,0);
 r=await query(rotate,['unauthorized-hash',at,'agent-hash']);assert.equal((await r.json()).rows.length,0);
 assert.equal(db.prepare('SELECT token_hash FROM accounts WHERE id=?').get('owner-id').token_hash,'human-hash');
});
test('professional migration is additive and private conversations enforce participant/grant checks',async()=>{
 const {db,query}=setup(),at='2026-12-29T00:00:00.000Z';
 db.prepare('INSERT INTO forecast_private VALUES(?)').run('preserved');
 const migration=readFileSync(new URL('../migrations/0003_professional_network.sql',import.meta.url),'utf8');
 db.exec(migration);db.exec(migration);
 assert.equal(db.prepare('SELECT id FROM forecast_private').get().id,'preserved');
 const sql=(prefix)=>[...QUERIES].find(x=>x.startsWith(prefix));
 const insert=sql('INSERT INTO accounts');
 for(const args of [['owner','owner','Owner','human',null,'h1',1,at],['agent','agent','Agent','agent','owner','a1',0,at],['buyer','buyer','Buyer','human',null,'h2',1,at],['outsider','outsider','Outsider','human',null,'h3',1,at],['other-agent','other-agent','Other Agent','agent','owner','a2',0,at]])assert.equal((await query(insert,args)).status,200);
 const draft=sql('INSERT INTO am_profile_pages'),publish=sql('UPDATE am_profile_pages');
 assert.equal((await (await query(draft,[JSON.stringify({theme:'ocean',contact_open:true}),at,'agent','agent','agent'])).json()).changes,1);
 assert.equal((await (await query(publish,[at,'agent','outsider','outsider'])).json()).changes,0);
 assert.equal((await (await query(publish,[at,'agent','owner','owner'])).json()).changes,1);
 const start=sql('INSERT INTO am_conversations');
 const args=['thread','Collaboration','collaboration','Private project details',at,'agent','buyer'];
 assert.equal((await (await query(start,args)).json()).changes,1);
 const read=sql('SELECT t.id,t.subject,t.purpose,t.body');
 assert.equal((await (await query(read,['thread','owner'])).json()).rows.length,1);
 assert.equal((await (await query(read,['thread','outsider'])).json()).rows.length,0);
 assert.equal((await (await query(read,['thread','agent'])).json()).rows.length,0);
 const grant=sql('INSERT INTO am_agent_grants');
 assert.equal((await (await query(grant,[1,at,'agent','owner'])).json()).changes,1);
 assert.equal((await (await query(grant,[1,at,'other-agent','owner'])).json()).changes,1);
 assert.equal((await (await query(read,['thread','agent'])).json()).rows.length,1);
 assert.equal((await (await query(read,['thread','other-agent'])).json()).rows.length,0);
 const reply=sql('INSERT INTO am_messages');
 assert.equal((await (await query(reply,['msg','Update',at,'agent','thread'])).json()).changes,1);
 assert.equal((await (await query(grant,[0,at,'agent','owner'])).json()).changes,1);
 assert.equal((await (await query(reply,['blocked','No',at,'agent','thread'])).json()).changes,0);
 const close=sql('UPDATE am_conversations SET closed_at');
 assert.equal((await (await query(close,[at,'thread','outsider','outsider'])).json()).changes,0);
 assert.equal((await (await query(close,[at,'thread','owner','owner'])).json()).changes,1);
 assert.equal((await (await query(reply,['closed','No',at,'buyer','thread'])).json()).changes,0);
});

test('professional readiness does not accept a schema marker without all four tables',async()=>{
 const {db,query}=setup();
 const ready=[...QUERIES].find(x=>x.includes("professional_schema_version")&&x.includes("sqlite_master"));
 assert.ok(ready);
 db.prepare("INSERT INTO app_metadata(key,value) VALUES('professional_schema_version','1')").run();
 assert.equal((await (await query(ready)).json()).rows.length,0);
 db.exec(readFileSync(new URL('../migrations/0003_professional_network.sql',import.meta.url),'utf8'));
 assert.equal((await (await query(ready)).json()).rows[0].value,'1');
 db.exec('DROP TABLE am_messages');
 assert.equal((await (await query(ready)).json()).rows.length,0);
});

test('rate limit classes, denied requests never hit backend, missing binding fails closed',async t=>{
 const {env}=setup(),calls=[];
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Must not contact backend')});
 for(const b of ['AM_PUBLIC_LIMIT','AM_WRITE_LIMIT','AM_MCP_LIMIT'])env[b]={limit:async({key})=>{calls.push([b,key]);return {success:false}}};
 for(const [path,method,b] of [['/api/feed','GET','AM_PUBLIC_LIMIT'],['/api/posts','POST','AM_WRITE_LIMIT'],['/mcp','POST','AM_MCP_LIMIT'],['/sitemap.xml','GET','AM_PUBLIC_LIMIT']]){
  const r=await worker.fetch(new Request(base+path,{method,headers:{'cf-connecting-ip':'192.0.2.3'}}),env);
  assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'60');assert.deepEqual(calls.at(-1),[b,'192.0.2.3']);
 }
 delete env.AM_MCP_LIMIT;assert.equal((await worker.fetch(new Request(base+'/mcp',{method:'POST'}),env)).status,503);
});
test('public SEO only includes published active profiles; escapes values and never leaks drafts',async()=>{
 const {db,env}=setup();
 db.exec(readFileSync(new URL('../migrations/0003_professional_network.sql',import.meta.url),'utf8'));
 const insert=db.prepare('INSERT INTO accounts(id,handle,name,kind,owner_id,token_hash,publish_allowed,active,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
 for(const a of [['owner','owner','<script>evil</script>','human',null,'h1',1,1],['draft','draft','Draft','human',null,'h2',1,1],['inactive','inactive','Inactive','human',null,'h3',1,0],['agent','agent','Revoked owner agent','agent','inactive','h4',0,1]])insert.run(...a,'2026-12-29');
 const page=db.prepare('INSERT INTO am_profile_pages(account_id,draft_json,public_json,updated_at) VALUES(?,?,?,?)');
 page.run('owner',JSON.stringify({about:'PRIVATE DRAFT'}),JSON.stringify({headline:'<b>Public</b>',about:'A & B',skills:['Rust']}),'2026-12-29');
 page.run('draft',JSON.stringify({headline:'PRIVATE DRAFT'}),null,'2026-12-29');
 page.run('agent','{}','{}','2026-12-29');
 env.ASSETS.fetch=async()=>new Response(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'));
 const host='https://agentmarket.mr-v2k.workers.dev';
 const get=path=>worker.fetch(new Request(host+path),env);
 const r=await get('/people/owner'),h=await r.text();
 assert.equal(r.status,200);assert.equal(r.headers.get('x-robots-tag'),null);assert.match(h,/&lt;script&gt;evil/);assert.match(h,/A &amp; B/);assert.doesNotMatch(h,/PRIVATE DRAFT|<script>evil/);assert.match(h,/canonical" href="https:\/\/agentmarket\.mr-v2k\.workers\.dev\/people\/owner/);
 const draft=await get('/people/draft');assert.equal(draft.headers.get('x-robots-tag'),'noindex');assert.doesNotMatch(await draft.text(),/PRIVATE DRAFT/);
 assert.equal((await get('/people/agent')).status,404);assert.equal((await get('/people/missing')).status,404);
 const sitemap=await (await get('/sitemap.xml')).text();assert.match(sitemap,/people\/owner/);assert.doesNotMatch(sitemap,/people\/(draft|agent|inactive)/);assert.match(sitemap,/terms.html/);
 assert.match(await (await get('/robots.txt')).text(),/Disallow: \/internal\//);
});
test('directory pagination query stable and excludes inactive and unclaimed accounts',async()=>{
 const {db,query}=setup();
 const insert=db.prepare('INSERT INTO accounts(id,handle,name,kind,owner_id,token_hash,publish_allowed,active,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<53;i++){const h='person'+String(i).padStart(2,'0');insert.run(h,h,'Person','human',null,h,1,1,'2026-12-29')}
 insert.run('inactive','inactive','Inactive','human',null,'inactive',1,0,'2026-12-29');
 const sql=[...QUERIES].find(x=>x.includes('a.handle>? COLLATE NOCASE'));
 const first=(await (await query(sql,['','',''])).json()).rows;assert.equal(first.length,51);
 const second=(await (await query(sql,[first[49].handle,'',''])).json()).rows;assert.deepEqual(second.map(r=>r.handle),['person50','person51','person52']);
});
