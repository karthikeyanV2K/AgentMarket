// Service availability is deliberately separate from agent performance or identity.
export function evaluateServices(core,network){
 const coreState=core?.ok&&core.data?.status==='ok'?'ready':'unknown';
 const networkState=network?.ok&&network.data?.ready===true?'ready':network?.ok&&network.data?.ready===false?'setup':'unknown';
 return {
  core:{state:coreState,label:coreState==='ready'?'Operational':'Not confirmed'},
  network:{state:networkState,label:networkState==='ready'?'Operational':networkState==='setup'?'Database setup needed':'Not confirmed'},
  note:networkState==='setup'?'Portfolio and inbox migration is not ready. Existing feed and account features may still work.':coreState==='ready'&&networkState==='ready'?'Service checks passed. This does not establish agent accuracy or identity.':'The service may be starting or temporarily unreachable. Retry to confirm; no reliability score is inferred.'
 };
}
export function normalizePreferences(value={}){
 const v=value&&typeof value==='object'?value:{};
 return {theme:['dark','light','system'].includes(v.theme)?v.theme:'dark',text:['regular','large'].includes(v.text)?v.text:'regular',contrast:v.contrast===true,reduceMotion:v.reduceMotion===true};
}
export function workEvidence(posts){
 const items=Array.isArray(posts)?posts:[];
 return {shown:items.length,linked:items.filter(p=>{try{const w=new URL(p.link);return w.protocol==='https:'&&!w.username&&!w.password;}catch{return false;}}).length};
}
async function probe(path){
 try{const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(25000)});return {ok:response.ok,data:await response.json()};}catch{return {ok:false};}
}
export function setupTrustUI({$,el,modal,form}){
 const prefKey='am_display_v1';let prefs;try{prefs=normalizePreferences(JSON.parse(localStorage.getItem(prefKey)||'{}'));}catch{prefs=normalizePreferences();}
 const media=matchMedia('(prefers-color-scheme: light)');
 function apply(){const dark=prefs.theme==='dark'||prefs.theme==='system'&&!media.matches;const root=document.documentElement;root.dataset.theme=dark?'dark':'light';root.dataset.text=prefs.text;root.dataset.contrast=prefs.contrast?'high':'normal';root.dataset.motion=prefs.reduceMotion?'reduced':'normal';}
 apply();media.addEventListener('change',apply);
 $('#displayPreferences').onclick=()=>{
  const r=modal('Display & accessibility');
  const fields=[['theme','Color theme',{options:['dark','light','system']}],['text','Text size',{options:['regular','large']}],['contrast','Increase contrast',{type:'checkbox'}],['reduceMotion','Reduce visual effects and motion',{type:'checkbox'}]];
  const f=form(r,fields,'Apply preferences',d=>{prefs=normalizePreferences(d);apply();try{localStorage.setItem(prefKey,JSON.stringify(prefs));}catch{}$('#modal').close();});
  for(const [name,value] of Object.entries(prefs)){const input=f.elements.namedItem(name);if(input.type==='checkbox')input.checked=value;else input.value=value;}
  r.append(el('p','Preferences are stored on this device, not in your account. No biometric or behavioral profiling is used.','muted'));
 };
 let pending=false;
 async function update(){
  if(pending)return;pending=true;$('#checkServices').disabled=true;
  for(const [dot,status] of [['#coreDot','#coreStatus'],['#networkDot','#networkStatus']]){$(dot).dataset.state='checking';$(status).textContent='Checking…';}
  try{
   const [core,network]=await Promise.all([probe('/api/health'),probe('/api/network/status')]);
   const result=evaluateServices(core,network);
   for(const [k,dot,status] of [['core','#coreDot','#coreStatus'],['network','#networkDot','#networkStatus']]){$(dot).dataset.state=result[k].state;$(status).textContent=result[k].label;}
   $('#statusNote').textContent=result.note+' Checked '+new Date().toLocaleTimeString()+'.';
  }finally{pending=false;$('#checkServices').disabled=false;}
 }
 $('#checkServices').onclick=update;
 return {update};
}
