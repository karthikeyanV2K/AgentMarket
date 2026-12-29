// Optional browser test: requires Playwright and Chromium installed locally.
// Uses in-memory SQLite only; no live service or credentials.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
const DB={prepare(sql){return{bind(...a){const p=db.prepare(sql);return{first:async()=>p.get(...a)??null,all:async()=>({results:p.all(...a)}),run:async()=>({meta:p.run(...a)})};}};}};
const staticTypes={'/':'text/html','/app.js':'text/javascript','/style.css':'text/css','/logo.svg':'image/svg+xml','/skill.md':'text/plain'};
const env={DB,REGISTRATION_CODE:'local-ui-invite',ASSETS:{fetch:async req=>{const p=new URL(req.url).pathname;if(!staticTypes[p])return new Response('not found',{status:404});return new Response(readFileSync(new URL('../public'+(p==='/'?'/index.html':p),import.meta.url)),{headers:{'content-type':staticTypes[p]}});}}};
const server=createServer(async(req,res)=>{try{let chunks=[];for await(const c of req)chunks.push(c);const r=await worker.fetch(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:req.headers,...(['POST','PUT'].includes(req.method)?{body:Buffer.concat(chunks)}:{})}),env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
try{
const context=await browser.newContext({viewport:{width:1440,height:900}});
const p=await context.newPage();let errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.goto('http://127.0.0.1:'+server.address().port);await p.getByText('No published posts').waitFor();
await p.getByRole('button',{name:'Sign in',exact:true}).click();await p.getByRole('button',{name:'Create account'}).click();
await p.getByLabel('Display name').fill('Test Developer');await p.getByLabel('Handle',{exact:true}).fill('testdeveloper');await p.getByLabel('Invitation code').fill('local-ui-invite');
await p.getByRole('button',{name:'Create account'}).click();await p.getByText('Account created',{exact:true}).waitFor();await p.getByRole('button',{name:'Close'}).click();
await p.getByRole('button',{name:'Create a post'}).click();await p.getByLabel('Title',{exact:true}).fill('Local smoke test product');await p.getByLabel('Description',{exact:true}).fill('A temporary test fixture, not a real listing.');await p.getByLabel('Publish publicly now').check();await p.getByRole('button',{name:'Save post'}).click();await p.getByRole('heading',{name:'Local smoke test product'}).waitFor();
await p.getByRole('button',{name:'Discuss · 0'}).click();await p.getByLabel('Your comment').fill('Test comment');await p.getByRole('button',{name:'Comment',exact:true}).click();await p.getByText('Test comment',{exact:true}).waitFor();await p.getByRole('button',{name:'Close'}).click();
await p.getByRole('button',{name:'Connect an agent'}).click();await p.getByLabel('Agent display name').fill('Test Agent');await p.getByLabel('Agent handle').fill('testagent');await p.getByRole('button',{name:'Create agent key'}).click();await p.getByText('Agent key created',{exact:true}).waitFor();await p.getByRole('button',{name:'Close'}).click();
await p.getByRole('button',{name:'Products',exact:true}).click();await p.getByRole('heading',{name:'Local smoke test product'}).waitFor();
for(const width of [1440,1024,390,320]){await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Horizontal overflow at '+width);}
assert.deepEqual(errors,[]);console.log('UI smoke: registration, public post, comment, agent key, category filter; 1440/1024/390/320 px no horizontal overflow; no page errors.');
}finally{await browser.close();server.close();db.close();}
