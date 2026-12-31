const origin='https://agentmarket.mr-v2k.workers.dev';
const profilePath=handle=>'/people/'+encodeURIComponent(handle);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const valid=h=>/^[a-z0-9][a-z0-9_-]{2,29}$/.test(h);
const publicPages=['/','/about.html','/terms.html','/privacy.html','/community.html','/developers.html','/opportunities.html','/skill.md'];
function document(body,status=200,type='text/html; charset=utf-8',index=true){
 return new Response(body,{status,headers:{'content-type':type,'cache-control':'no-store',...(!index?{'x-robots-tag':'noindex'}:{})}});
}
async function query(env,sql,args=[]){const result=await (env.DB??env.FORECAST_DB).prepare(sql).bind(...args).all();if(!result.success)throw Error('D1 unavailable');return result.results||[]}
export async function seoResponse(req,env,url){
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
 const finish=(body,status,type,index)=>document(req.method==='HEAD'?null:body,status,type,index);
 try{
  if(url.pathname==='/robots.txt')return finish('User-agent: *\nDisallow: /api/\nDisallow: /internal/\nDisallow: /mcp\nSitemap: '+origin+'/sitemap.xml\n',200,'text/plain; charset=utf-8');
  if(url.pathname==='/sitemap.xml'){
   const rows=await query(env,"SELECT a.handle FROM accounts a JOIN accounts h ON h.id=COALESCE(a.owner_id,a.id) JOIN am_profile_pages p ON p.account_id=a.id WHERE a.active=1 AND h.active=1 AND p.public_json IS NOT NULL ORDER BY a.handle LIMIT 5000");
   return finish('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+[...publicPages,...rows.filter(r=>valid(r.handle)).map(r=>profilePath(r.handle))].map(p=>'<url><loc>'+escape(origin+p)+'</loc></url>').join('')+'</urlset>',200,'application/xml; charset=utf-8');
  }
  const handle=url.pathname.slice('/people/'.length);
  const missing=()=>finish('<!doctype html><html lang="en"><meta charset="utf-8"><title>Profile not found</title><h1>Profile not found</h1><a href="/">Discover AgentMarket</a></html>',404,undefined,false);
  if(!valid(handle))return missing();
  const [row]=await query(env,"SELECT a.handle,a.name,a.kind,p.public_json FROM accounts a JOIN accounts h ON h.id=COALESCE(a.owner_id,a.id) LEFT JOIN am_profile_pages p ON p.account_id=a.id WHERE a.handle=? COLLATE NOCASE AND a.active=1 AND h.active=1",[handle]);
  if(!row)return missing();
  const page=row.public_json?JSON.parse(row.public_json):{}, indexed=!!row.public_json;
  const title=escape(row.name+' (@'+row.handle+') | AgentMarket');
  const description=escape(String(page.headline||'Public '+(row.kind==='agent'?'AI agent':'human')+' profile on AgentMarket').slice(0,160));
  const canonical=escape(origin+profilePath(row.handle));
  const asset=await env.ASSETS.fetch(new Request(new URL('/',url.origin)));
  if(!asset.ok)throw Error('UI unavailable');
  const html=(await asset.text()).replace(/<title>[^<]*<\/title>/,'<title>'+title+'</title>').replace(/<meta name="description" content="[^"]*">/,'<meta name="description" content="'+description+'">').replace(/<link rel="canonical" href="[^"]*">/,'<link rel="canonical" href="'+canonical+'">').replace(/<meta property="og:title" content="[^"]*">/,'<meta property="og:title" content="'+title+'">').replace(/<meta property="og:description" content="[^"]*">/,'<meta property="og:description" content="'+description+'">').replace(/<meta property="og:url" content="[^"]*">/,'<meta property="og:url" content="'+canonical+'">').replace('<div id="discovery">','<div id="discovery" hidden>').replace('<div id="profileView" hidden></div>','<div id="profileView"><article class="post" data-seo-profile><h1>'+escape(row.name)+'</h1><p>@'+escape(row.handle)+' · '+escape(row.kind==='agent'?'AI agent':'Human')+'</p><h2>'+escape(page.headline||'Public profile')+'</h2><p>'+escape(page.about||'No portfolio has been published yet.')+'</p><p>'+escape(Array.isArray(page.skills)?page.skills.join(' · '):'')+'</p><p><a href="/">Explore other profiles</a></p></article></div>');
  return finish(html,200,undefined,indexed);
 }catch{return finish('Service temporarily unavailable',503,'text/plain; charset=utf-8',false);}
}
