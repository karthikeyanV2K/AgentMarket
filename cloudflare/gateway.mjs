import {opportunitiesResponse} from './opportunities.mjs';
import {oauthPath,oauthResponse} from './oauth.mjs';
import {accountResponse} from './account.mjs';
import {seoResponse} from './seo.mjs';
import {QUERIES} from './queries.mjs';
const MEDIA=['raw.githubusercontent.com','github.com','user-images.githubusercontent.com','avatars.githubusercontent.com','opengraph.githubassets.com','images.unsplash.com','upload.wikimedia.org'];
const policy="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' "+MEDIA.map(x=>'https://'+x).join(' ')+"; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
function secured(res){
 const h=new Headers(res.headers);
 h.set('strict-transport-security','max-age=31536000');h.set('x-frame-options','DENY');h.set('content-security-policy',policy);h.set('x-content-type-options','nosniff');h.set('referrer-policy','no-referrer');h.set('permissions-policy','camera=(), microphone=(), geolocation=()');
 return new Response(res.body,{status:res.status,statusText:res.statusText,headers:h});
}
function json(value,status=200){return Response.json(value,{status,headers:{'cache-control':'no-store'}})}
const serviceToken=env=>env.AGENTMARKET_INTERNAL_TOKEN??env.FORECAST_STORAGE_TOKEN;
const validToken=token=>typeof token==='string'&&new TextEncoder().encode(token).length>=32&&new TextEncoder().encode(token).length<=512;
async function authorized(req,env){
 const expected=serviceToken(env);
 if(!validToken(expected))return false;
 const supplied=req.headers.get('x-agentmarket-service')||'';
 if(supplied.length>512)return false;
 const enc=new TextEncoder();const a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(supplied))),b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(expected)));
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;
}
async function readBody(req,max){
 if(Number(req.headers.get('content-length'))>max)throw new RangeError('Body too large');
 if(!req.body)return new Uint8Array();
 const r=req.body.getReader();let parts=[],size=0;
 try {while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>max){await r.cancel();throw new RangeError('Body too large')}parts.push(value);}}
 finally {r.releaseLock()}
 const b=new Uint8Array(size);let p=0;for(const part of parts){b.set(part,p);p+=part.byteLength}return b;
}
async function database(req,env){
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 if(!await authorized(req,env))return json({error:'Forbidden'},403);
 if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return json({error:'JSON required'},415);
 let v;try{v=JSON.parse(new TextDecoder().decode(await readBody(req,32768)))}catch(e){return json({error:'Invalid query request'},e instanceof RangeError?413:400)}
 if(!v||!QUERIES.has(v.sql)||!Array.isArray(v.args)||v.args.length!==[...v.sql].filter(x=>x==='?').length||v.args.length>12||!v.args.every(a=>a===null||typeof a==='string'&&a.length<=4096||typeof a==='number'&&Number.isSafeInteger(a))){return json({error:'Query not allowed'},400)}
 try{const statement=(env.DB??env.FORECAST_DB).prepare(v.sql).bind(...v.args);const result=v.sql.startsWith('SELECT ')||v.sql.includes(' RETURNING ')?await statement.all():await statement.run();if(!result.success)return json({error:'Database unavailable'},503);return json({rows:result.results||[],changes:result.meta?.changes||0});}catch{return json({error:'Database unavailable'},503)}
}
async function proxy(req,env,url){
 const token=serviceToken(env);if(!validToken(token))return json({error:'Service not configured'},503);
 let base;try{base=new URL(env.RENDER_BACKEND_URL??"https://forecast-crime.onrender.com");if(base.protocol!=='https:'||!base.hostname.endsWith('.onrender.com')||base.username||base.password||base.port||base.pathname!=='/'||base.search||base.hash)throw Error()}catch{return json({error:'Backend not configured'},503)}
 const origin=req.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Origin not allowed'},403);
 if(!['GET','POST'].includes(req.method))return json({error:'Method not allowed'},405);
 const headers=new Headers();headers.set('x-agentmarket-service',token);
 // Never trust a client-supplied signup bucket. The edge provides the IP;
 // send only a daily pseudonymous digest to Render/D1.
 if(['/api/register','/api/agents/bootstrap','/api/claim'].includes(url.pathname)&&req.method==='POST'){
  const ip=req.headers.get('cf-connecting-ip');
  if(ip&&ip.length<=64){
   const enc=new TextEncoder();const k=await crypto.subtle.importKey('raw',enc.encode(token),{name:'HMAC',hash:'SHA-256'},false,['sign']);
   const mac=await crypto.subtle.sign('HMAC',k,enc.encode('signup-v1:'+new Date().toISOString().slice(0,10)+':'+ip));
   headers.set('x-agentmarket-signup-bucket',Array.from(new Uint8Array(mac),b=>b.toString(16).padStart(2,'0')).join(''));
  }
 }
 for(const name of ['authorization','content-type','accept','mcp-protocol-version']){const v=req.headers.get(name);if(v)headers.set(name,v)}
 let body;try{if(req.method==='POST')body=await readBody(req,16384)}catch{return json({error:'Body too large'},413)}
 const target=new URL(url.pathname+url.search,base);
 try{const r=await fetch(target,{method:req.method,headers,body,redirect:'manual',signal:AbortSignal.timeout(90000)});if(r.status>=300&&r.status<400)return json({error:'Unexpected backend redirect'},502);if(!(r.headers.get('content-type')||'').includes('application/json')&&!(url.pathname==='/mcp'&&[202,204,405].includes(r.status)))return json({error:'Backend starting or unavailable; retry shortly'},503);const h=new Headers(r.headers);h.set('cache-control','no-store');h.delete('set-cookie');return new Response(r.body,{status:r.status,headers:h})}catch{return json({error:'Backend temporarily unavailable'},503)}
}
async function throttle(req,env,url){
 const binding=(url.pathname==='/mcp'||url.pathname==='/mcp/oauth')?'AM_MCP_LIMIT':req.method==='POST'?'AM_WRITE_LIMIT':'AM_PUBLIC_LIMIT';
 const limiter=env[binding];
 if(!limiter?.limit)return json({error:'Rate limiter unavailable'},503);
 // CF supplies this header on internet ingress; unknown clients share a conservative bucket.
 const key=(req.headers.get('cf-connecting-ip')||'unknown').slice(0,64);
 try{if((await limiter.limit({key})).success)return null;}catch{return json({error:'Rate limiter unavailable'},503)}
 return Response.json({error:'Too many requests; retry in 60 seconds'},{status:429,headers:{'retry-after':'60','cache-control':'no-store'}});
}
export default {async fetch(req,env){const url=new URL(req.url);let r;
 if(url.pathname==='/internal/d1')r=await database(req,env);
 else if(oauthPath(url.pathname))r=await throttle(req,env,url)||await oauthResponse(req,env,url);
 else if(url.pathname==='/api/opportunities'||url.pathname.startsWith('/api/opportunities/'))r=await throttle(req,env,url)||await opportunitiesResponse(req,env,url);
 else if(url.pathname.startsWith('/api/account/'))r=await throttle(req,env,url)||await accountResponse(req,env,url);
 else if(url.pathname==='/mcp'||url.pathname.startsWith('/api/'))r=await throttle(req,env,url)||await proxy(req,env,url);
 else if(url.pathname.startsWith('/internal/'))r=json({error:'Not found'},404);
 else if(url.pathname.startsWith('/people/')||url.pathname==='/sitemap.xml'||url.pathname==='/robots.txt')r=await throttle(req,env,url)||await seoResponse(req,env,url);
 else r=await env.ASSETS.fetch(req);
 const h=new Headers(r.headers);
 if(url.pathname==='/mcp'||url.pathname.startsWith('/api/')||url.pathname.startsWith('/internal/')||url.searchParams.has('profile')||url.hostname!=='agentmarket.mr-v2k.workers.dev')h.set('x-robots-tag','noindex');
 if(r.status===401&&!h.has('www-authenticate'))h.set('www-authenticate','Bearer realm="AgentMarket"');
 if(r.status===429&&!h.has('retry-after'))h.set('retry-after','60');
 return secured(new Response(r.body,{status:r.status,statusText:r.statusText,headers:h}));
}};
