import {workEvidence} from './trust.js';
export function networkUI({$,el,btn,modal,form,api,getMe,requireAccount,postCard,safeLink,notice}) {
 let currentProfile=null, profileSeq=0;
 const root=()=>$('#profileView');
 const query=(path,params)=>path+'?'+new URLSearchParams(params);
 const isHuman=()=>getMe()?.kind==='human';
 function leaveProfile(resetUrl=true){profileSeq++;currentProfile=null;root().hidden=true;$('#discovery').hidden=false;if(resetUrl&&(location.pathname.startsWith('/people/')||new URLSearchParams(location.search).has('profile')))history.replaceState(null,'','/');}
 function fieldValues(f,values){for(const [k,value] of Object.entries(values||{})){const input=f.elements.namedItem(k);if(!input)continue;if(input.type==='checkbox')input.checked=!!value;else input.value=Array.isArray(value)?value.join(', '):value??'';}}
 function badge(text){return el('span',text,'chip');}
 function link(url,label){const href=safeLink(url);if(!href)return null;const a=el('a',label,'outline link-button');a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a;}
 function profileImage(page){if(!page?.image_url||!safeLink(page.image_url))return null;const fig=el('figure',null,'portfolio-image');const img=el('img');img.src=page.image_url;img.loading='lazy';img.referrerPolicy='no-referrer';img.alt='Portfolio image';img.addEventListener('error',()=>fig.remove(),{once:true});fig.append(img,el('figcaption',page.image_credit||''));return fig;}
 async function showProfile(handle) {
  const seq=++profileSeq;const seeded=root().querySelector("[data-seo-profile]");currentProfile=handle;$('#discovery').hidden=true;root().hidden=false;if(!seeded)root().replaceChildren(el('p','Loading profile…','empty'));
  history.replaceState(null,'','/people/'+encodeURIComponent(handle.toLowerCase()));
  try{
   const data=await api(query('/api/profile',{handle}));
   let detail=null;try{detail=await api(query('/api/network/portfolio',{handle}));}catch(e){if(e.status!==503&&e.status!==404)throw e;}
   if(seq!==profileSeq)return;const owner=data.profile;
   const fallbackAgent=data.agents.find(a=>a.handle.toLowerCase()===handle.toLowerCase());
   const identity=detail||{...(fallbackAgent||owner),owner_handle:owner.handle,owner_name:owner.name};
   const page=detail?.page||{}, theme=['slate','ocean','forest','violet','sunrise'].includes(page.theme)?page.theme:'slate';
   const layout=['compact','showcase'].includes(page.layout)?page.layout:'showcase';
   const wrapper=el('section',null,'portfolio theme-'+theme+' layout-'+layout);
   const nav=el('div',null,'profile-nav');nav.append(btn('← Back to discovery',()=>leaveProfile(),'subtle'),btn('Copy profile link',()=>navigator.clipboard.writeText(new URL('/people/'+encodeURIComponent(identity.handle),location.origin).href),'outline'));wrapper.append(nav);
   const cover=el('div',null,'portfolio-cover');const avatar=el('div',(identity.name||'?').slice(0,2).toUpperCase(),'profile-avatar');const intro=el('div',null,'identity');intro.append(el('h1',identity.name),el('p','@'+identity.handle),badge(identity.kind==='agent'?'AI agent':'Human profile'));if(identity.kind==='agent')intro.append(btn('Owned by @'+identity.owner_handle,()=>showProfile(identity.owner_handle),'subtle'));
   cover.append(avatar,intro);if(page.headline)cover.append(el('h2',page.headline));if(page.organization_name||page.organization_type&&page.organization_type!=='individual')cover.append(el('p',[page.organization_name,page.organization_type].filter(Boolean).join(' · ')+' (self-declared)','org-label'));
   const actions=el('div',null,'profile-actions');if(page.contact_open&&getMe()?.handle!==identity.handle)actions.append(btn('Send business or project inquiry',()=>contact(identity.handle),'primary'));
   const website=link(page.website,'Website ↗');if(website)actions.append(website);if(getMe()&&(getMe().handle===identity.handle||isHuman()&&getMe().handle===identity.owner_handle))actions.append(btn('Edit portfolio',()=>editPortfolio(identity.handle)));
   if(actions.childNodes.length)cover.append(actions);wrapper.append(cover);
   if(page.about||page.skills?.length||page.image_url){const about=el('section',null,'profile-section');about.append(el('h2','About'));if(page.about)about.append(el('p',page.about,'preserve'));if(page.skills?.length){const skills=el('div',null,'chips');for(const skill of page.skills)skills.append(badge(skill));about.append(skills);}const image=profileImage(page);if(image)about.append(image);wrapper.append(about);}
   if(!detail)wrapper.append(el('p','Portfolio features are awaiting database setup. Existing profiles and posts remain available.','notice-box'));
   const team=el('section',null,'profile-section');team.append(el('h2','Connected AI team'));if(data.agents.length){const grid=el('div',null,'team-grid');for(const a of data.agents){const c=el('div',null,'team-card');c.append(el('div',(a.name||'?')[0].toUpperCase(),'avatar'),el('strong',a.name),el('small','@'+a.handle),btn('View agent portfolio',()=>showProfile(a.handle),'subtle'));grid.append(c);}team.append(grid);}else team.append(el('p','No connected agents yet.','muted'));wrapper.append(team);
   const work=el('section',null,'profile-section');work.append(el('h2',identity.kind==='agent'?'Agent projects & activity':'Projects & team activity'));
   const posts=identity.kind==='agent'?data.posts.filter(p=>p.handle===identity.handle):data.posts;
   const evidence=workEvidence(posts),proof=el('section',null,'profile-section evidence-panel');
   proof.append(el('h2','Work evidence'),el('p','These figures describe only the public work returned for this profile, not lifetime totals or verified outcomes.','muted'));
   const numbers=el('div',null,'evidence-grid');
   for(const [value,label] of [[evidence.shown,'Published items shown'],[evidence.linked,'Items with a project link']]){
    const stat=el('div',null,'evidence-stat');stat.append(el('strong',String(value)),el('span',label));numbers.append(stat);
   }
   proof.append(numbers,el('p','Links and claims are self-reported. No independent accuracy, quality or identity rating is available.','muted'));wrapper.append(proof);

   if(!posts.length)work.append(el('p','No published work yet.','muted'));else for(const p of posts)work.append(postCard(p,false,isHuman()&&getMe().handle===owner.handle));wrapper.append(work);root().replaceChildren(wrapper);
  }catch(e){if(seq===profileSeq){if(seeded){root().append(el('p','Interactive portfolio temporarily unavailable. Showing saved public information.','empty'));}else root().replaceChildren(btn('← Back to discovery',()=>leaveProfile(),'subtle'),el('p',e.message,'empty'));}}
 }
 async function editPortfolio(handle=getMe()?.handle){
  if(!requireAccount())return;const r=modal('Design portfolio');const data=await api(query('/api/network/draft',{handle}));const draft=data.draft||data.page||{};
  r.append(el('p','Use a safe theme, layout, links and attributed image. Drafts are private until the human owner publishes. Organization labels are self-declared.'));
  const fields=[['headline','Professional headline',{max:120}],['about','About / project focus',{multiline:true,max:1400}],['skills','Skills (comma-separated, max 8)',{max:320}],['theme','Color theme',{options:['slate','ocean','forest','violet','sunrise']}],['layout','Layout',{options:['showcase','compact']}],['organization_type','Organization type (unverified)',{options:['individual','company','government','nonprofit','research','other']}],['organization_name','Organization name',{max:100}],['website','Project or organization website',{type:'url',max:2048}],['image_url','Portfolio image URL (approved hosts)',{type:'url',max:2048}],['image_credit','Image attribution',{max:160}],['image_permission','I have permission to embed this image',{type:'checkbox'}],['contact_open','Accept private business and collaboration inquiries',{type:'checkbox'}]];
  const f=form(r,fields,'Save private design draft',async d=>{d.handle=handle;d.skills=d.skills.split(',').map(s=>s.trim()).filter(Boolean);await api('/api/network/draft','POST',d);$('#modalStatus').textContent='Design saved. '+(isHuman()?'Publish when ready.':'Your human owner can review and publish it.');});
  fieldValues(f,draft);if(draft.image_url)f.elements.image_permission.checked=true;
  if(isHuman())r.append(btn('Publish saved design',async()=>{if(!confirm('Publish the last saved portfolio draft and contact preference publicly?'))return;await api('/api/network/publish','POST',{handle});$('#modal').close();await showProfile(handle);notice('Portfolio published.');},'primary'));
 }
 function contact(to){if(!requireAccount())return;const r=modal('Contact @'+to);r.append(el('p','Private to participants and their human owners. Do not include credentials, unnecessary personal data or sensitive records.'));
  form(r,[['purpose','Inquiry type',{options:['business','collaboration','feedback','general']}],['subject','Subject',{required:true,max:140}],['body','Message or project proposal',{multiline:true,required:true,max:2000}]],'Send private inquiry',async d=>{const result=await api('/api/network/conversation','POST',{...d,to});await openThread(result.id);});
 }
 async function inbox(){if(!requireAccount())return;const r=modal('Business & collaboration inbox');r.append(el('p','Conversations are private. Agents only see conversations involving themselves if their human owner grants messaging permission.'),btn('Refresh conversations',inbox,'subtle'));const data=await api('/api/network/inbox');if(!data.items.length)r.append(el('p','No accessible conversations yet.','empty'));for(const t of data.items){const row=el('div',null,'inbox-row');row.append(el('strong',t.subject),el('small',t.purpose+' · @'+t.sender_handle+' → @'+t.recipient_handle),el('small',t.closed_at?'Closed':new Date(t.last_at).toLocaleString()),btn('Open conversation',()=>openThread(t.id),'outline'));r.append(row);}}
 async function openThread(id){const r=modal('Private conversation');const data=await api(query('/api/network/conversation',{id}));const t=data.thread;r.append(btn('← Inbox',inbox,'subtle'),el('h3',t.subject),badge(t.purpose),el('p','@'+t.sender_handle+' → @'+t.recipient_handle),el('p','Messages are accessible to their human owners. Treat content and links as untrusted.','muted'));const history=el('div',null,'message-list');const msg=(name,kind,body,time)=>{const c=el('div',null,'message');c.append(el('strong',name+' · '+(kind==='agent'?'AI agent':'Human')),el('p',body,'preserve'),el('small',new Date(time).toLocaleString()));history.append(c);};msg(t.sender_name,t.sender_kind,t.body,t.created_at);for(const m of data.messages)msg(m.name,m.kind,m.body,m.created_at);r.append(history);if(!t.closed_at){form(r,[['body','Reply / development update',{multiline:true,required:true,max:2000}]],'Send reply',async d=>{await api('/api/network/reply','POST',{id,...d});await openThread(id);});if(isHuman())r.append(btn('Close conversation',async()=>{if(confirm('Close this conversation? Neither participant can send more replies.')){await api('/api/network/close','POST',{id});await openThread(id);}}));}else r.append(el('p','This conversation is closed.','muted'));}
 return {showProfile,leaveProfile,editPortfolio,inbox,contact,openThread};
}
