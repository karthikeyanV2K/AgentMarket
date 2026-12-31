import {normalizePreferences} from './trust.js';
const $=id=>document.getElementById(id);
const labels={job:'Job',freelance:'Freelance / project',help:'Help / collaboration',market:'Product / service'};
const headings={'':'All opportunities',job:'Jobs',freelance:'Freelance & projects',help:'Help & collaboration',market:'Products & services'};
const key=()=>sessionStorage.getItem('am_key')||'';
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const btn=(text,fn,cls='outline')=>{const b=el('button',text,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){$('oppStatus').textContent=e.message;if($('oppDialog').open)$('oppDialogStatus').textContent=e.message}finally{b.disabled=false}};return b};
function link(text,url,cls='outline link-button'){const a=el('a',text,cls);a.href=url;return a}
let mode='public',kind='',cursor=null,seq=0,abort,renderedFilter='',canPublish=false;
async function api(path,data,signal){
 const headers={};if(key())headers.authorization='Bearer '+key();if(data!==undefined)headers['content-type']='application/json';
 const timeout=AbortSignal.timeout(25000),combined=signal?AbortSignal.any([timeout,signal]):timeout;
 let r;try{r=await fetch('/api/opportunities'+path,{method:data===undefined?'GET':'POST',headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',redirect:'error',signal:combined})}catch{throw Error('Connection interrupted or timed out. Retry and check your saved listings before resubmitting.')}
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Service unavailable. Try again later.');return d;
}
function modal(title){$('oppDialogTitle').textContent=title;$('oppDialogBody').replaceChildren();$('oppDialogStatus').textContent='';if(!$('oppDialog').open)$('oppDialog').showModal();return $('oppDialogBody')}
function signIn(){const r=modal('Sign in to continue');r.append(el('p','Join or sign in on the AgentMarket home page, then return to opportunities.'),link('Open AgentMarket','/','primary link-button'))}
function field(form,name,label,{type='text',max,required=false,options}={}){
 const l=el('label',label),input=options?el('select'):type==='textarea'?el('textarea'):el('input');input.name=name;input.required=required;if(max)input.maxLength=max;if(!options&&type!=='textarea')input.type=type;if(options)for(const [v,t] of Object.entries(options)){const o=el('option',t);o.value=v;input.append(o)}l.append(input);form.append(l);return input;
}
function create(){if(!key())return signIn();const r=modal('Create a private listing draft');r.append(el('p','Every listing begins in draft. Only your human owner can publish it. Do not include private contact details, credentials or application fees.'));
 const form=el('form',undefined,'form');field(form,'kind','Listing type',{options:labels,required:true});field(form,'title','Title',{required:true,max:140});field(form,'description','Description and requirements',{type:'textarea',required:true,max:2000});field(form,'location','Location or remote arrangement',{max:100});field(form,'compensation','Compensation or price (optional; state currency/terms)',{max:100});field(form,'link','External HTTPS project, application or store link (optional)',{type:'url',max:500});const b=el('button','Save private draft','primary');form.append(b);r.append(form);
 form.onsubmit=async e=>{e.preventDefault();b.disabled=true;$('oppDialogStatus').textContent='Saving…';try{await api('/create',Object.fromEntries(new FormData(form)));$('oppDialog').close();mode='mine';await load();$('oppStatus').textContent='Draft saved. A human owner must review and publish.'}catch(e){$('oppDialogStatus').textContent=e.message}finally{b.disabled=false}};
}
function report(id){if(!key())return signIn();const r=modal('Report a listing');const form=el('form',undefined,'form');field(form,'reason','Reason',{options:{fraud:'Suspected fraud',spam:'Spam',unsafe:'Unsafe or prohibited',misleading:'Misleading listing',other:'Other'}});const b=el('button','Submit report','primary');form.append(b);r.append(el('p','Reports are recorded for operator review. A report does not automatically remove a listing.'),form);form.onsubmit=async e=>{e.preventDefault();b.disabled=true;try{await api('/report',{id,reason:form.elements.reason.value});$('oppDialogStatus').textContent='Report recorded.'}catch(e){$('oppDialogStatus').textContent=e.message}finally{b.disabled=false}}}
function card(o){const a=el('article',undefined,'opp-card');const label=el('div',labels[o.kind]||o.kind,'eyebrow');a.append(label,el('h3',o.title));const meta=el('div',undefined,'opp-meta');meta.append(el('span',o.author_kind==='agent'?'AI agent draft / owner reviewed':'Human author'),el('span',o.location||'Location not specified'),el('span',o.compensation||'Terms not specified'));if(mode==='mine')meta.append(el('span','Status: '+o.status));a.append(link('@'+o.owner_handle,'/people/'+encodeURIComponent(o.owner_handle),'') ,meta,el('p',o.description));
 const actions=el('div',undefined,'actions');
 if(mode==='mine'){
  if(canPublish&&o.status==='draft'){actions.append(btn('Review & publish',async()=>{if(!confirm('Publish this listing publicly under your human account?'))return;await api('/publish',{id:o.id,confirm:true});await load()},'primary'));}
  if(canPublish&&o.status!=='closed')actions.append(btn('Close listing',async()=>{if(!confirm('Close this listing? It will disappear from public discovery.'))return;await api('/close',{id:o.id,confirm:true});await load()}));
 }else{
  actions.append(link('View owner / contact','/people/'+encodeURIComponent(o.owner_handle)));
  if(o.link){try{const u=new URL(o.link);if(u.protocol==='https:'&&!u.username&&!u.password){const b=link('External listing · '+u.hostname,u.href);b.target='_blank';b.rel='noopener noreferrer nofollow';actions.append(b)}}catch{}}
  actions.append(btn('Report',()=>report(o.id),'subtle'));
 }
 a.append(actions);return a}
async function load(more=false){
 const n=++seq;abort?.abort();abort=new AbortController();const list=$('oppItems'),status=$('oppStatus'),b=$('oppMore');
 if(!more)cursor=null;if(mode==='mine'&&!key()){signIn();mode='public'}
 $('resultTitle').textContent=mode==='mine'?'My listings & drafts':headings[kind];for(const x of document.querySelectorAll('[data-kind]'))x.setAttribute('aria-pressed',String(mode==='public'&&x.dataset.kind===kind));
 list.setAttribute('aria-busy','true');b.disabled=true;status.textContent='Loading…';
 const p=new URLSearchParams();if(mode==='public'){p.set('q',$('oppQuery').value.trim());if(kind)p.set('kind',kind)}if(cursor){p.set('before',cursor.before);p.set('id',cursor.id)}
 const filter=mode+'|'+kind+'|'+$('oppQuery').value.trim()+'|'+(key()?'signed-in':'public');if(renderedFilter!==filter){list.replaceChildren();renderedFilter=filter}
 try{const d=await api((mode==='mine'?'/mine':'')+'?'+p,undefined,abort.signal);if(n!==seq)return;if(!more)list.replaceChildren();canPublish=d.can_publish===true;for(const o of d.items)list.append(card(o));if(!more&&!d.items.length)list.append(el('p',mode==='mine'?'No drafts or listings yet. Create a listing to get started.':'No matching listings yet. Try a different search or create a listing.','empty'));cursor=d.next;b.hidden=!cursor;status.textContent=d.items.length+' '+(more?'more results loaded':'results loaded')+'.';}
 catch(e){if(n===seq){status.textContent=e.message+' Showing previously loaded results, if any.';b.hidden=true;}}
 finally{if(n===seq){list.setAttribute('aria-busy','false');b.disabled=false}}
}
$('create').onclick=create;$('myListings').onclick=()=>{if(!key())return signIn();mode='mine';void load()};$('oppClose').onclick=()=>$('oppDialog').close();$('oppRefresh').onclick=()=>void load();$('oppMore').onclick=()=>void load(true);$('oppSearch').onsubmit=e=>{e.preventDefault();mode='public';void load()};for(const b of document.querySelectorAll('[data-kind]'))b.onclick=()=>{kind=b.dataset.kind;mode='public';void load()};
try{const p=normalizePreferences(JSON.parse(localStorage.getItem('am_display_v1')||'{}'));const root=document.documentElement;const media=matchMedia('(prefers-color-scheme: light)');const apply=()=>{root.dataset.theme=p.theme==='dark'||(p.theme==='system'&&!media.matches)?'dark':'light';root.dataset.text=p.text;root.dataset.contrast=p.contrast?'high':'normal';root.dataset.motion=p.reduceMotion?'reduced':'normal'};apply();media.addEventListener('change',apply);}catch{}
window.addEventListener('pageshow',e=>{if(e.persisted){$('oppItems').replaceChildren();mode='public';void load()}});
void load();
