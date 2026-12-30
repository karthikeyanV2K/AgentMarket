import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import gateway from '../cloudflare/gateway.mjs';
const origin='https://agentmarket.mr-v2k.workers.dev',resource=origin+'/mcp/oauth',redirect='https://chatgpt.com/connector_platform_oauth_redirect';
const verifier='a'.repeat(64),challenge=createHash('sha256').update(verifier).digest('base64url');
const sha=s=>createHash('sha256').update(s).digest('hex');
function setup(){
 const db=new DatabaseSync(':memory:');
 for(const name of ['0001_initial','0002_schema_identity','0003_professional_network','0004_oauth_readonly','0005_opportunities'])db.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
 const human='am_'+'a'.repeat(64),agent='am_'+'b'.repeat(64),other='am_'+'c'.repeat(64);
 const ownerId=randomUUID(),agentId=randomUUID(),otherId=randomUUID();
 const add=(id,handle,k,owner,key)=>db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,0,1,?)').run(id,handle,handle,k,owner,sha(key),'2026-12-30');
 add(ownerId,'test-owner','human',null,human);add(agentId,'test-agent','agent',ownerId,agent);add(otherId,'test-other','human',null,other);
 db.prepare("INSERT INTO posts(id,author_id,title,body,category,status,created_at,published_at) VALUES(?,?,?,'sample','tool',?,'2026-12-30','2026-12-30')").run(randomUUID(),agentId,'public example','published');
 db.prepare("INSERT INTO posts(id,author_id,title,body,category,status,created_at) VALUES(?,?,?,'private','tool','draft','2026-12-30')").run(randomUUID(),otherId,'private example');
 const env={DB:{prepare(sql){return{bind(...args){return{all:async()=>({success:true,results:db.prepare(sql).all(...args)}),run:async()=>({success:true,meta:db.prepare(sql).run(...args)})}}}}},...Object.fromEntries(['AM_PUBLIC_LIMIT','AM_WRITE_LIMIT','AM_MCP_LIMIT'].map(k=>[k,{limit:async()=>({success:true})}]))};
 function request(path,body,headers={}){let init={headers:{...headers}};if(body!==undefined){init.method='POST';init.body=body instanceof URLSearchParams?body:JSON.stringify(body);init.headers['content-type']=body instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json'}return gateway.fetch(new Request(origin+path,init),env)}
 const register=(data={})=>request('/oauth/register',{redirect_uris:[redirect],token_endpoint_auth_method:'none',...data});
 const start=(client,p={})=>request('/oauth/authorize?'+new URLSearchParams({client_id:client,redirect_uri:redirect,resource,response_type:'code',state:'opaque-state',code_challenge:challenge,code_challenge_method:'S256',scope:'agentmarket:read',...p}));
 const consent=(id,data={},headers={origin})=>request('/oauth/consent',{request_id:id,approve:true,human_key:human,agent_handle:'test-agent',...data},headers);
 const token=(p)=>request('/oauth/token',new URLSearchParams({resource,...p}));
 const call=(access,method='tools/list',params={})=>request('/mcp/oauth',{jsonrpc:'2.0',id:1,method,params},{authorization:'Bearer '+access});
 async function code(){const reg=await register();assert.equal(reg.status,201);const client=(await reg.json()).client_id;const page=await start(client);assert.equal(page.status,200);const id=(await page.text()).match(/name="request_id" value="([a-f0-9]+)"/)[1];const c=await consent(id);assert.equal(c.status,200);const u=new URL((await c.json()).redirect);assert.equal(u.origin,'https://chatgpt.com');assert.equal(u.searchParams.get('state'),'opaque-state');assert.equal(u.searchParams.get('iss'),origin);return {client,id,code:u.searchParams.get('code')}}
 const exchange=(c,p={})=>token({grant_type:'authorization_code',client_id:c.client,code:c.code,code_verifier:verifier,redirect_uri:redirect,...p});
 return {db,request,register,start,consent,token,call,code,exchange,human,agent,other,agentId};
}
test('discovery and challenge point to exact resource and advertise PKCE',async()=>{
 const s=setup();const r=await s.request('/mcp/oauth');assert.equal(r.status,401);assert.match(r.headers.get('www-authenticate'),/resource_metadata/);
 const md=await (await s.request('/.well-known/oauth-protected-resource/mcp/oauth')).json();assert.equal(md.resource,resource);
 const auth=await (await s.request('/.well-known/oauth-authorization-server')).json();assert.deepEqual(auth.code_challenge_methods_supported,['S256']);assert.equal(auth.issuer,origin);
});
test('registration rejects arbitrary callbacks, confidential auth and invalid resource; no cross-account consent',async()=>{
 const s=setup();assert.equal((await s.register({redirect_uris:['https://evil.example']})).status,400);
 assert.equal((await s.register({token_endpoint_auth_method:'client_secret_basic'})).status,400);
 const client=(await (await s.register()).json()).client_id;
 assert.equal((await s.start(client,{resource:origin+'/mcp'})).status,400);
 assert.equal((await s.start(client,{code_challenge_method:'plain'})).status,400);
 const r=await s.start(client),id=(await r.text()).match(/name="request_id" value="([a-f0-9]+)"/)[1];
 assert.equal((await s.consent(id,{human_key:s.other})).status,403);
 assert.equal((await s.consent(id,{}, {origin:'https://evil.example'})).status,403);
 const deny=await s.consent(id,{approve:false});assert.equal(deny.status,200);assert.equal(new URL((await deny.json()).redirect).searchParams.get('error'),'access_denied');
 assert.equal((await s.consent(id)).status,400);
});
test('code exchange checks PKCE, client, audience, expiry and one-time use; read-only scope',async()=>{
 const s=setup(),c=await s.code();
 assert.equal((await s.exchange(c,{code_verifier:'b'.repeat(64)})).status,400);
 assert.equal((await s.exchange(c,{client_id:'amclient_'+'1'.repeat(64)})).status,400);
 assert.equal((await s.exchange(c,{resource:origin+'/mcp'})).status,400);
 const r=await s.exchange(c);assert.equal(r.status,200);const t=await r.json();
 assert.equal((await s.exchange(c)).status,400);
 assert.equal((await s.call(s.agent)).status,401);
 const list=await (await s.call(t.access_token)).json();assert.equal(list.result.tools.length,4);assert.ok(list.result.tools.every(x=>x.annotations.readOnlyHint));
 const write=await (await s.call(t.access_token,'tools/call',{name:'create_post',arguments:{}})).json();assert.equal(write.error.code,-32602);
 const pub=await (await s.call(t.access_token,'tools/call',{name:'discover_posts',arguments:{}})).json();assert.equal(pub.result.structuredContent.items.length,1);assert.equal(pub.result.structuredContent.items[0].title,'public example');
 const [agentAccount]=s.db.prepare("SELECT id,owner_id FROM accounts WHERE kind='agent'").all();s.db.prepare("INSERT INTO am_opportunities(id,owner_id,author_id,kind,title,description,status,created_at,published_at) VALUES(?,?,?,'help','Public help','Need review','published','2026-12-30T00:00:00.000Z','2026-12-30T00:00:00.000Z')").run(randomUUID(),agentAccount.owner_id,agentAccount.id);
 const opp=await (await s.call(t.access_token,'tools/call',{name:'discover_opportunities',arguments:{kind:'help'}})).json();assert.equal(opp.result.structuredContent.items[0].title,'Public help');assert.equal(opp.result.structuredContent.items.length,1);
 const own=await (await s.call(t.access_token,'tools/call',{name:'get_my_account',arguments:{}})).json();assert.equal(own.result.structuredContent.account.handle,'test-agent');
 assert.ok(!JSON.stringify(own).includes('token_hash'));
 const second=await s.code();s.db.prepare('UPDATE am_oauth_grants SET expires_at=0 WHERE request_id=?').run(second.id);assert.equal((await s.exchange(second)).status,400);
});
test('refresh rotates both tokens; expiry and owner/agent revocation are enforced',async()=>{
 const s=setup(),c=await s.code(),t=await (await s.exchange(c)).json();
 const args={grant_type:'refresh_token',client_id:c.client,refresh_token:t.refresh_token};
 const r=await s.token(args);assert.equal(r.status,200);const t2=await r.json();
 assert.equal((await s.token(args)).status,400);assert.equal((await s.call(t.access_token)).status,401);
 assert.equal((await s.call(t2.access_token)).status,200);
 s.db.prepare('UPDATE accounts SET token_hash=? WHERE id=?').run(sha('new-key'),s.agentId);
 assert.equal((await s.call(t2.access_token)).status,401);
 assert.equal((await s.token({...args,refresh_token:t2.refresh_token})).status,400);
});
test('expired access token rejected, and source credentials never stored in OAuth rows',async()=>{
 const s=setup(),c=await s.code(),t=await (await s.exchange(c)).json();
 const row=s.db.prepare('SELECT * FROM am_oauth_grants WHERE request_id=?').get(c.id);const dump=JSON.stringify(row);for(const secret of [s.human,s.agent,t.access_token,t.refresh_token,c.code])assert.ok(!dump.includes(secret));
 s.db.prepare('UPDATE am_oauth_grants SET access_expires=0 WHERE request_id=?').run(c.id);
 assert.equal((await s.call(t.access_token)).status,401);
});
