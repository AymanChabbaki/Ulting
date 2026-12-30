// Run deliberately in the production worker container. No tokens are printed.
import {createInterface} from 'node:readline/promises';
import {randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {APP_ID,REDIRECT,PREFIX,exchangeTikTok,verifyIdentity,readTikTok,saveTikTok,callTikTok,propertyRequest,proofFile} from './tiktok.mjs';
const command=process.argv[2]||'authorize';
async function main(){
 if(command==='authorize'){
  propertyRequest();const state=randomBytes(32).toString('base64url');const start=Date.now();
  const params=new URLSearchParams({client_key:APP_ID,scope:'user.info.basic,user.info.username,video.publish',response_type:'code',redirect_uri:REDIRECT,state});
  console.log('Open this link in your browser, authorize ONLY @ul.tex, then copy the redirected address into this terminal (not into chat):\nhttps://www.tiktok.com/v2/auth/authorize?'+params);
  const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
  let callback;try{callback=new URL((await rl.question('Redirected address: ')).trim());}finally{rl.close();}
  if(callback.origin+callback.pathname!==REDIRECT||callback.searchParams.get('state')!==state||Date.now()-start>600000)throw Error('Invalid or expired authorization callback. Start over.');
  const code=callback.searchParams.get('code')||callback.searchParams.get('auth_code');if(!code)throw Error('Authorization cancelled.');
  const t=await exchangeTikTok({grant_type:'authorization_code',auth_code:code,redirect_uri:REDIRECT});
  if(!t.open_id||!t.access_token||!t.refresh_token||!String(t.scope||'').split(/[ ,]+/).includes('video.publish'))throw Error('TikTok did not grant publishing permissions.');
  await verifyIdentity(t);await saveTikTok({...t,username:'ul.tex',expires_at:Date.now()+Number(t.expires_in)*1000,property_verified:!!readTikTok()?.property_verified});
  console.log('Authorized @ul.tex. Credentials saved privately.');
 }else if(command==='property-add'){
  const r=await callTikTok('business/property/add/',{body:propertyRequest()});const p=r.url_property_info;if(!p)throw Error('Missing URL property response.');
  const name=String(p.file_name||'').replace(/\.txt$/i,'')+'.txt';if(!/^[A-Za-z0-9_-]+\.txt$/.test(name)||!p.signature||p.url!==PREFIX)throw Error('Unexpected verification proof.');
  await writeFile(proofFile(),JSON.stringify({name,value:p.signature}),{mode:0o600});console.log('Verification proof installed at '+PREFIX+name+'. Now run property-verify.');
 }else if(command==='property-verify'){
  const c=readTikTok();if(!c)throw Error('Authorize @ul.tex first.');
  const r=await callTikTok('business/property/verify/',{body:propertyRequest()});if(Number(r.url_property_info?.property_status??r.property_status)!==1)throw Error('TikTok has not verified the media URL property. Check proof URL and HTTPS.');
  await saveTikTok({...c,property_verified:true});console.log('Verified media URL property; TikTok publishing is enabled for explicitly approved posts.');
 }else throw Error('Use authorize, property-add or property-verify.');
}
main().catch(e=>{console.error(e.definite?e.message:'Setup failed. Check the selected command, credentials, callback or connection.');process.exitCode=1;});
