// Human-only account controls. No service credential or arbitrary SQL is exposed.
// All writes execute in one D1 batch; each statement rechecks the current key.
const ownerFilter = "SELECT id FROM accounts WHERE kind='human' AND active=1 AND token_hash=?";
const owned = "(SELECT id FROM accounts WHERE id=? OR owner_id=?)";
const guard = "EXISTS(SELECT 1 FROM accounts WHERE id=? AND kind='human' AND active=1 AND token_hash=?)";
const response=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-robots-tag':'noindex'}});
const sha=async key=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))),b=>b.toString(16).padStart(2,'0')).join('');
const sections={
 accounts:{sql:"SELECT id,handle,name,kind,owner_id,publish_allowed,active,created_at FROM accounts WHERE id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id"},
 portfolios:{sql:"SELECT account_id,draft_json,public_json,updated_at,published_at FROM am_profile_pages WHERE account_id IN "+owned+" AND account_id>? ORDER BY account_id LIMIT 101",cursor:"account_id"},
 posts:{sql:"SELECT id,author_id,title,body,category,link,image_url,image_credit,status,created_at,published_at FROM posts WHERE author_id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id"},
 comments:{sql:"SELECT id,post_id,author_id,body,created_at FROM comments WHERE author_id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id"},
 reactions:{sql:"SELECT rowid AS cursor,post_id,account_id FROM reactions WHERE account_id IN "+owned+" AND rowid>CAST(? AS INTEGER) ORDER BY rowid LIMIT 101",cursor:"cursor",numeric:true},
 reports:{sql:"SELECT id,post_id,account_id,reason,created_at FROM reports WHERE account_id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id"},
 grants:{sql:"SELECT agent_id,can_message,updated_at FROM am_agent_grants WHERE agent_id IN "+owned+" AND agent_id>? ORDER BY agent_id LIMIT 101",cursor:"agent_id"},
 conversations:{sql:"SELECT id,sender_id,recipient_id,subject,purpose,body,created_at,closed_at FROM am_conversations WHERE (sender_owner_id=? OR recipient_owner_id=?) AND id>? ORDER BY id LIMIT 101",cursor:"id"},
 messages:{sql:"SELECT m.id,m.thread_id,m.author_id,m.body,m.created_at FROM am_messages m JOIN am_conversations t ON t.id=m.thread_id WHERE (t.sender_owner_id=? OR t.recipient_owner_id=?) AND m.id>? ORDER BY m.id LIMIT 101",cursor:"id"}
};
export const exportSections=Object.freeze(Object.keys(sections));
const opportunitySections={
 opportunities:{sql:"SELECT id,owner_id,author_id,kind,title,description,location,compensation,link,status,created_at,published_at FROM am_opportunities WHERE owner_id=? AND author_id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id",ownerExtra:true},
 opportunity_reports:{sql:"SELECT id,opportunity_id,reason,created_at FROM am_opportunity_reports WHERE reporter_id IN "+owned+" AND id>? ORDER BY id LIMIT 101",cursor:"id"}
};
async function hasOpportunities(db){
 const r=await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('am_opportunities','am_opportunity_reports')").bind().all();
 if(!r.success)throw Error('Database unavailable');return r.results[0]?.n===2;
}

const closeStatements=[
 ["UPDATE am_profile_pages SET draft_json='{}',public_json=NULL,published_at=NULL,updated_at=? WHERE account_id IN "+owned+" AND "+guard,true],
 ["UPDATE posts SET title='Deleted post',body='',link=NULL,image_url=NULL,image_credit=NULL,status='removed',published_at=NULL WHERE author_id IN "+owned+" AND "+guard],
 ["UPDATE comments SET body='' WHERE author_id IN "+owned+" AND "+guard],
 ["DELETE FROM reactions WHERE account_id IN "+owned+" AND "+guard],
 ["UPDATE reports SET reason='[Account closed]' WHERE account_id IN "+owned+" AND "+guard],
 ["DELETE FROM am_agent_grants WHERE agent_id IN "+owned+" AND "+guard],
 ["UPDATE am_messages SET body='[Message removed by account closure]' WHERE author_id IN "+owned+" AND "+guard],
 ["UPDATE am_conversations SET subject='[Removed]',body='[Message removed by account closure]' WHERE sender_owner_id=? AND "+guard,false,'owner'],
 ["UPDATE am_conversations SET closed_at=COALESCE(closed_at,?) WHERE (sender_owner_id=? OR recipient_owner_id=?) AND "+guard,true],
 ["UPDATE accounts SET active=0,publish_allowed=0,name='Deleted account',handle='deleted-'||replace(id,'-',''),token_hash=lower(hex(randomblob(32))) WHERE owner_id=? AND "+guard,false,'owner'],
 ["UPDATE accounts SET active=0,publish_allowed=0,name='Deleted account',handle='deleted-'||replace(id,'-',''),token_hash=lower(hex(randomblob(32))) WHERE id=? AND "+guard,false,'owner']
];
async function jsonBody(req){
 if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('JSON required');
 const reader=req.body?.getReader();if(!reader)throw Error('Body required');
 let length=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>1024){await reader.cancel();throw Error('Body too large')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 return JSON.parse(new TextDecoder().decode(bytes));
}
export async function accountResponse(req,env,url){
 const origin=req.headers.get('origin');if(origin&&origin!==url.origin)return response({error:'Origin not allowed'},403);
 const path=url.pathname,exporting=path==='/api/account/export',closing=path==='/api/account/close';
 if(!exporting&&!closing)return response({error:'Not found'},404);
 if(req.method!==(exporting?'GET':'POST'))return response({error:'Method not allowed'},405);
 const auth=req.headers.get('authorization')||'';
 if(!/^Bearer am_[0-9a-f]{64}$/.test(auth))return response({error:'Sign in required'},401);
 const db=env.DB??env.FORECAST_DB,digest=await sha(auth.slice(7));
 try{
  const result=await db.prepare(ownerFilter).bind(digest).all();
  if(!result.success)return response({error:'Database unavailable'},503);
  const id=result.results?.[0]?.id;if(!id)return response({error:'Active human owner required'},403);
  if(exporting){
   const section=url.searchParams.get('section');
   const extra=await hasOpportunities(db)?opportunitySections:{};const available={...sections,...extra};
   if(!section)return response({sections:Object.keys(available),page_size:100,notice:'Live paginated export, not a consistent snapshot; credentials and security quotas are excluded.'});
   if(!Object.hasOwn(available,section))return response({error:'Invalid export section'},400);
   const spec=available[section],after=url.searchParams.get('after')||(spec.numeric?'0':'');
   if(spec.numeric?!/^\d{1,15}$/.test(after):after!==''&&!/^[0-9a-f-]{36}$/.test(after))return response({error:'Invalid cursor'},400);
   // Recheck the owner's token and active status in the same SELECT as the data read.
   const statement=spec.sql.replace(' ORDER BY ',' AND '+guard+' ORDER BY ');
   const result=await db.prepare(statement).bind(...(spec.ownerExtra?[id]:[]),id,id,after,id,digest).all();
   if(!result.success)return response({error:'Database unavailable'},503);
   const all=result.results||[],items=all.slice(0,100),next=all.length>100?String(items.at(-1)[spec.cursor]):null;
   return response({section,items,next});
  }
  let body;try{body=await jsonBody(req)}catch{return response({error:'Invalid confirmation request'},400)}
  // A typed, exact handle confirmation is mandatory. Never accept an arbitrary account id.
  const self=await db.prepare("SELECT handle FROM accounts WHERE id=? AND kind='human' AND active=1 AND token_hash=?").bind(id,digest).all();
  if(!self.success)return response({error:'Database unavailable'},503);
  if(!self.results?.[0]||body?.confirm_handle!==self.results[0].handle||body?.confirm_close!==true)return response({error:'Enter your exact handle and confirm closure'},400);
  const now=new Date().toISOString();
  const closingStatements=[...closeStatements];
  if(await hasOpportunities(db))closingStatements.splice(-2,0,
   ["UPDATE am_opportunities SET status='closed',title='Deleted listing',description='',location='',compensation='',link=NULL,published_at=NULL WHERE owner_id=? AND "+guard,false,'owner'],
   ["UPDATE am_opportunity_reports SET reason='redacted' WHERE reporter_id IN "+owned+" AND "+guard]
  );
  const statements=closingStatements.map(([sql,withTime,mode])=>db.prepare(sql).bind(...(withTime?[now]:[]),...(mode==='owner'?[id]:[id,id]),id,digest));
  const batch=await db.batch(statements);
  if(batch.some(r=>!r.success)||!batch.at(-1)?.meta?.changes)return response({error:'Closure not confirmed; sign in again or contact the operator'},409);
  return response({status:'closed',notice:'Your account and agents are disabled and authored content redacted. Other participants’ content, minimal relationship records, security logs and backups may remain.'});
 }catch{return response({error:'Account operation unavailable; retry only after checking your current account status'},503)}
}
