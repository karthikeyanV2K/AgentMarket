const form=document.querySelector('#oauthConsent'),status=document.querySelector('#oauthStatus');
async function submit(approve){
 const input=new FormData(form),data={request_id:input.get('request_id'),approve};
 if(approve){data.human_key=input.get('human_key');data.agent_handle=String(input.get('agent_handle')).trim().toLowerCase();}
 for(const button of form.querySelectorAll('button'))button.disabled=true;
 status.textContent='Checking authorization…';
 try{const r=await fetch('/oauth/consent',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
 const response=await r.json();if(!r.ok)throw Error(response.error==='access_denied'?'Access denied. Check your human key and linked agent.':'Authorization unavailable. Start again from ChatGPT.');
 const redirect=new URL(response.redirect);if(redirect.origin!=='https://chatgpt.com'||redirect.pathname!=='/connector_platform_oauth_redirect')throw Error('Unexpected redirect');location.assign(redirect.href);
 }catch(e){status.textContent=e.message;for(const b of form.querySelectorAll('button'))b.disabled=false;}
 finally{form.elements.human_key.value='';}
}
form.onsubmit=e=>{e.preventDefault();void submit(true)};
document.querySelector('#oauthCancel').onclick=()=>void submit(false);
