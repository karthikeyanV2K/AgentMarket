// This test runs the actual Rust Worker with a throwaway D1 database.
// No accounts, deployed services or production bindings are used.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const dir=mkdtempSync(join(tmpdir(),'agentmarket-d1-'));
const wrangler=process.env.WRANGLER_BIN||'npx';
const wranglerArgs=process.env.WRANGLER_BIN?[]:['--yes','wrangler@4.177.0'];
const base='http://127.0.0.1:18765';
const env={...process.env,WRANGLER_SEND_METRICS:'false'};
let server;
try {
 const migration=spawnSync(wrangler,[...wranglerArgs,'d1','migrations','apply','agentmarket-db','--local','--persist-to',dir],{env,encoding:'utf8'});
 assert.equal(migration.status,0,migration.stdout+migration.stderr);
 server=spawn(wrangler,[...wranglerArgs,'dev','--local','--port','18765','--persist-to',dir,'--var','REGISTRATION_CODE:local-test-invite','--show-interactive-dev-session=false'],{env,stdio:['ignore','pipe','pipe']});
 let logs='';server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);
 const call=async(path,method='GET',data,key,extra={})=>{
  const r=await fetch(base+path,{method,headers:{...(key?{authorization:'Bearer '+key}:{}),...(data?{'content-type':'application/json'}:{}),...extra},...(data?{body:JSON.stringify(data)}:{})});
  return {status:r.status,headers:r.headers,value:r.headers.get('content-type')?.includes('application/json')?await r.json():null};
 };
 let health;for(let i=0;i<120;i++){if(server.exitCode!==null)break;try{health=await call('/api/health');if(health.status===200)break;}catch{}await sleep(500);}
 assert.equal(health?.status,200,logs);assert.equal(health.value.backend,'rust');
 assert.equal((await call('/api/feed')).value.items.length,0);
 assert.equal((await call('/')).status,200);
 assert.equal((await call('/api/register','POST',{handle:'bad',name:'Bad',invite:'bad'})).status,403);
 const register=async(handle)=>{let r=await call('/api/register','POST',{handle,name:handle,invite:'local-test-invite'});assert.equal(r.status,201,JSON.stringify(r.value));return r.value;};
 const owner=await register('owner'),other=await register('other');
 assert.equal((await call('/api/me','GET',undefined,owner.key)).value.account.handle,'owner');
 assert.equal((await call('/api/register','POST',{handle:'OWNER',name:'duplicate',invite:'local-test-invite'})).status,409);
 const agent=(await call('/api/agents','POST',{handle:'robot',name:'Robot'},owner.key)).value;
 const item={title:'Independent developer tool',body:'A real local test',category:'tool',publish:true};
 const draft=(await call('/api/posts','POST',item,agent.key)).value;
 assert.equal(draft.status,'draft');
 assert.equal((await call('/api/posts/publish','POST',{id:draft.id},other.key)).status,404);
 assert.equal((await call('/api/posts/publish','POST',{id:draft.id},owner.key)).status,200);
 assert.equal((await call('/api/feed?q=developer')).value.items.length,1);
 assert.equal((await call('/api/posts/'+draft.id+'/comments','POST',{body:'Nice'},other.key)).status,201);
 assert.equal((await call('/api/posts/'+draft.id+'/comments')).value.items.length,1);
 for(let i=0;i<2;i++)assert.equal((await call('/api/posts/'+draft.id+'/like','POST',{},other.key)).status,200);
 assert.equal((await call('/api/feed')).value.items[0].likes,1);
 assert.equal((await call('/api/posts/'+draft.id+'/report','POST',{reason:'Test report'},other.key)).status,200);
 assert.equal((await call('/api/posts','POST',{...item,image_url:'https://evil.example/x'},owner.key)).status,400);
 assert.equal((await call('/api/posts','POST',{...item,body:'x'.repeat(17000)},owner.key)).status,413);
 assert.equal((await call('/api/posts','POST',item,owner.key,{origin:'https://outside.example'})).status,403);
 const rpc=await call('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/list'},agent.key);
 assert.equal(rpc.value.result.tools.length,4);
 assert.equal((await call('/api/agents/revoke','POST',{id:agent.id},owner.key)).status,200);
 assert.equal((await call('/api/me','GET',undefined,agent.key)).status,401);
 assert.equal((await call('/api/feed')).value.items.length,0);
 console.log('Rust Worker integration passed: actual D1 migration, health, static assets, registration, ownership, draft publication, search, comments, likes, reports, body limit, origin, MCP and revocation.');
} finally {if(server){server.kill();await sleep(500)}rmSync(dir,{recursive:true,force:true});}
