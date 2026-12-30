// A bounded, owner-reviewed opportunity board. No payments, automatic hiring or outbound fetches.
const kinds=['job','freelance','help','market'];
const reasons=['fraud','spam','unsafe','misleading','other'];
const ident=/^[a-f0-9-]{36}$/;
const result=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-robots-tag':'noindex'}});
const fail=(error,status=400)=>result({error},status);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('');
const iso=()=>new Date().toISOString();
const day=()=>new Date().toISOString().slice(0,10);
async function rows(db,sql,...args){const r=await db.prepare(sql).bind(...args).all();if(!r.success)throw Error('db');return r.results||[]}
async function write(db,sql,...args){const r=await db.prepare(sql).bind(...args).run();if(!r.success)throw Error('db');return r.meta?.changes||0}
const current="EXISTS (SELECT 1 FROM accounts a JOIN accounts h ON h.id=COALESCE(a.owner_id,a.id) WHERE a.id=? AND a.token_hash=? AND a.active=1 AND h.active=1)";
const ownerCurrent="EXISTS (SELECT 1 FROM accounts h WHERE h.id=? AND h.kind='human' AND h.active=1 AND h.token_hash=?)";
const publicWhere="o.status='published' AND h.active=1 AND a.active=1 AND h.kind='human' AND (a.id=h.id OR a.owner_id=h.id)";
const fields="o.id,o.kind,o.title,o.description,o.location,o.compensation,o.link,o.status,o.created_at,o.published_at,a.handle author_handle,a.name author_name,a.kind author_kind,h.handle owner_handle";
const from=" FROM am_opportunities o JOIN accounts h ON h.id=o.owner_id JOIN accounts a ON a.id=o.author_id";
async function read(req){
 if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('JSON');
 const reader=req.body?.getReader();if(!reader)throw Error('Body');
 let n=0,parts=[];try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Error('Body too large')}parts.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let i=0;for(const p of parts){bytes.set(p,i);i+=p.length}
 const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!d||typeof d!=='object'||Array.isArray(d))throw Error('Object');return d;
}
function clean(v,min,max){if(typeof v!=='string')throw Error('Invalid field');const s=v.trim();if(s.length<min||s.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))throw Error('Invalid text');return s}
function link(v){if(v===undefined||v==='')return null;const s=clean(v,1,500),u=new URL(s);if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^(\d+\.|\[)|\.(local|localhost|internal|test|invalid|onion)$/.test(u.hostname)||u.hostname.endsWith('.'))throw Error('Invalid HTTPS link');return u.href;}
async function actor(req,db){
 const auth=req.headers.get('authorization')||'';if(!/^Bearer am_[a-f0-9]{64}$/.test(auth))return null;
 const hash=await digest(auth.slice(7));
 const [a]=await rows(db,"SELECT a.id,a.kind,COALESCE(a.owner_id,a.id) owner_id FROM accounts a JOIN accounts h ON h.id=COALESCE(a.owner_id,a.id) WHERE a.token_hash=? AND a.active=1 AND h.active=1 AND h.kind='human'",hash);
 return a?{...a,hash}:null;
}
const timePattern=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
function paging(p){
 const before=p.get('before'),id=p.get('id');if((before||id)&&(!before||!id||!timePattern.test(before)||!ident.test(id)))throw Error('Invalid cursor');
 return before?{before,id}:null;
}
function page(items,field){const list=items.slice(0,20),last=list.at(-1);return {items:list,next:items.length>20?{before:last[field],id:last.id}:null}}
export async function opportunitiesResponse(req,env,url){
 const origin=req.headers.get('origin');if(origin&&origin!==url.origin)return fail('Origin not allowed',403);
 const path=url.pathname,db=env.DB??env.FORECAST_DB,p=url.searchParams;
 if(!['GET','POST'].includes(req.method))return fail('Method not allowed',405);
 try{
  if(path==='/api/opportunities'&&req.method==='GET'){
   let cursor,q,kind;try{cursor=paging(p);q=clean(p.get('q')??'',0,120);kind=p.get('kind')??'';if(kind&&!kinds.includes(kind))throw Error()}catch{return fail('Invalid search or cursor')}
   const clauses=[publicWhere],args=[];
   if(kind){clauses.push('o.kind=?');args.push(kind)}
   if(q){clauses.push('(instr(lower(o.title),lower(?))>0 OR instr(lower(o.description),lower(?))>0 OR instr(lower(o.location),lower(?))>0)');args.push(q,q,q)}
   if(cursor){clauses.push('(o.published_at<? OR (o.published_at=? AND o.id<?))');args.push(cursor.before,cursor.before,cursor.id)}
   return result(page(await rows(db,'SELECT '+fields+from+' WHERE '+clauses.join(' AND ')+' ORDER BY o.published_at DESC,o.id DESC LIMIT 21',...args),'published_at'));
  }
  const a=await actor(req,db);if(!a)return fail('Sign in required',401);
  if(path==='/api/opportunities/mine'&&req.method==='GET'){
   let cursor;try{cursor=paging(p)}catch{return fail('Invalid cursor')}
   const clause=a.kind==='human'?'o.owner_id=?':'o.author_id=?',args=[a.kind==='human'?a.owner_id:a.id,a.id,a.hash];
   const sql='SELECT '+fields+from+' WHERE '+clause+' AND '+current+(cursor?' AND (o.created_at<? OR (o.created_at=? AND o.id<?))':'')+' ORDER BY o.created_at DESC,o.id DESC LIMIT 21';
   if(cursor)args.push(cursor.before,cursor.before,cursor.id);return result({...page(await rows(db,sql,...args),'created_at'),can_publish:a.kind==='human'});
  }
  if(req.method!=='POST')return fail('Not found',404);
  let d;try{d=await read(req)}catch{return fail('Invalid request body')}
  if(path==='/api/opportunities/create'){
   let kind,title,description,location,compensation,href;
   try{kind=d.kind;if(!kinds.includes(kind))throw Error();title=clean(d.title,3,140);description=clean(d.description,10,2000);location=clean(d.location??'',0,100);compensation=clean(d.compensation??'',0,100);href=link(d.link)}catch{return fail('Invalid listing. Use plain text and optional HTTPS link.')}
   const id=crypto.randomUUID();
   // Atomic per-owner cap. Every author (including an agent with an existing publish grant) starts in draft.
   const changed=await write(db,"INSERT INTO am_opportunities(id,owner_id,author_id,kind,title,description,location,compensation,link,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE "+current+" AND (SELECT count(*) FROM am_opportunities WHERE owner_id=? AND created_at>=?)<10 AND (SELECT count(*) FROM am_opportunities WHERE owner_id=? AND status IN ('draft','published'))<50",id,a.owner_id,a.id,kind,title,description,location,compensation,href,iso(),a.id,a.hash,a.owner_id,day(),a.owner_id);
   if(!changed)return fail('Listing quota reached or account no longer active',429);
   return result({id,status:'draft',notice:'A human owner must review and publish.'},201);
  }
  if(!ident.test(d.id??''))return fail('Invalid listing id');
  if(path==='/api/opportunities/publish'||path==='/api/opportunities/close'){
   if(a.kind!=='human')return fail('Human owner required',403);
   if(d.confirm!==true)return fail('Explicit confirmation required');
   const publish=path.endsWith('/publish');
   const sql=publish?"UPDATE am_opportunities SET status='published',published_at=? WHERE id=? AND owner_id=? AND status='draft' AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=am_opportunities.author_id AND a.active=1 AND (a.id=am_opportunities.owner_id OR a.owner_id=am_opportunities.owner_id)) AND "+ownerCurrent:"UPDATE am_opportunities SET status='closed' WHERE id=? AND owner_id=? AND status IN ('draft','published') AND "+ownerCurrent;
   const changed=await write(db,sql,...(publish?[iso()]:[]),d.id,a.owner_id,a.id,a.hash);
   return changed?result({status:publish?'published':'closed'}):fail('Listing unavailable or not owned',404);
  }
  if(path==='/api/opportunities/report'){
   if(a.kind!=='human')return fail('Human reporter required',403);
   if(!reasons.includes(d.reason))return fail('Invalid reason');
   const changed=await write(db,"INSERT INTO am_opportunity_reports(id,opportunity_id,reporter_id,reason,created_at) SELECT ?,?,?,?,? WHERE "+ownerCurrent+" AND EXISTS(SELECT 1"+from+" WHERE o.id=? AND "+publicWhere+" AND o.owner_id<>?) AND (SELECT count(*) FROM am_opportunity_reports WHERE reporter_id=? AND created_at>=?)<10 ON CONFLICT(opportunity_id,reporter_id) DO NOTHING",crypto.randomUUID(),d.id,a.id,d.reason,iso(),a.id,a.hash,d.id,a.id,a.id,day());
   return changed?result({status:'recorded'},201):fail('Report already recorded, listing unavailable, or daily limit reached',409);
  }
  return fail('Not found',404);
 }catch{return fail('Opportunity board temporarily unavailable. Check database migration and retry.',503)}
}
