import fs from 'node:fs';
import fsp from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const env=n=>process.env[n]?.trim()||'';
const data=()=>path.join(process.env.DATA_DIR||path.join(root,'private','data'),'youtube-oauth.json');
const graphVersion=()=>/^v\d+\.\d+$/.test(env('META_GRAPH_VERSION'))?env('META_GRAPH_VERSION'):'v27.0';
const id=n=>/^\d+$/.test(env(n))?env(n):'';
function ytCredentials(){try {const x=JSON.parse(fs.readFileSync(data(),'utf8'));return x.client_id&&x.refresh_token?x:null;}catch{return null;}}
export function connections(){return {youtube:{configured:!!ytCredentials(),method:'YouTube Data API v3'},facebook:{configured:!!(id('FACEBOOK_PAGE_ID')&&env('FACEBOOK_PAGE_TOKEN')),method:'Meta Graph API'},instagram:{configured:!!(id('INSTAGRAM_ACCOUNT_ID')&&env('INSTAGRAM_ACCESS_TOKEN')),method:'Meta Instagram API'},tiktok:{configured:false,method:'Official TikTok Studio (manual)'},linkedin:{configured:false,method:'Official LinkedIn Page (manual; API access pending)'}}}
export function canPublish(platform,p){if(!connections()[platform]?.configured)return false;return platform==='instagram'?p.media.type.startsWith('video/'):platform==='youtube'?p.media.type.startsWith('video/'):platform==='facebook'?(p.media.type.startsWith('video/')||(['image/jpeg','image/png'].includes(p.media.type)&&p.media.size<=10*1024*1024)):false;}
function fail(message){return Object.assign(new Error(message),{definite:true});}
async function request(url,options={}){
 const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(300000)});
 let body={};try{body=await res.json();}catch{}
 if(!res.ok||body.error){if(res.status>=500)throw new Error('Platform server error');throw fail('Official API rejected request (HTTP '+res.status+'). Check account permissions, token expiry and media requirements.');}
 return {res,body};
}
const auth=token=>({Authorization:'Bearer '+token});
const form=obj=>new URLSearchParams(obj);
const api=(host,id,edge='')=>'https://'+host+'/'+graphVersion()+'/'+id+edge;
const submitted=(url,note)=>({status:'submitted',url,note});
async function youtube(p,file){
 const c=ytCredentials();if(!c)throw fail('YouTube OAuth is not configured.');
 const {body:t}=await request('https://oauth2.googleapis.com/token',{method:'POST',body:form({client_id:c.client_id,client_secret:c.client_secret||'',refresh_token:c.refresh_token,grant_type:'refresh_token'})});
 if(!t.access_token)throw fail('Google OAuth did not return an access token.');
 const {body:ch}=await request('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true',{headers:auth(t.access_token)});
 if(ch.items?.length!==1||ch.items[0].id!==c.channel_id)throw fail('Google authorization does not match the approved YouTube channel.');
 const size=(await fsp.stat(file)).size;
 const {res}=await request('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{method:'POST',headers:{...auth(t.access_token),'Content-Type':'application/json','X-Upload-Content-Type':p.media.type,'X-Upload-Content-Length':String(size)},body:JSON.stringify({snippet:{title:p.title,description:p.captions.youtube,categoryId:'22'},status:{privacyStatus:p.youtubePrivacy}})});
 const loc=res.headers.get('location'),u=new URL(loc||'https://invalid.invalid');
 if(u.origin!=='https://www.googleapis.com'&&u.origin!=='https://youtube.googleapis.com')throw fail('Google did not issue an expected upload URL.');
 const {body:b}=await request(u,{method:'PUT',headers:{...auth(t.access_token),'Content-Type':p.media.type,'Content-Length':String(size)},body:fs.createReadStream(file),duplex:'half'});
 if(!b.id)throw new Error('Missing video ID');
 return submitted('https://www.youtube.com/watch?v='+encodeURIComponent(b.id),'YouTube accepted the upload; check its processing and visibility.');
}
async function facebook(p,file){
 const page=id('FACEBOOK_PAGE_ID'),token=env('FACEBOOK_PAGE_TOKEN'),video=p.media.type.startsWith('video/');
 if(!video&&!['image/jpeg','image/png'].includes(p.media.type))throw fail('Facebook photo upload requires JPG or PNG in this version.');
 if(!video&&p.media.size>10*1024*1024)throw fail('Facebook photos must not exceed 10 MB.');
 const fd=new FormData();fd.append('source',await fs.openAsBlob(file,{type:p.media.type}),p.media.name);
 fd.append(video?'description':'message',p.captions.facebook);if(video)fd.append('title',p.title);
 const {body:b}=await request(api(video?'graph-video.facebook.com':'graph.facebook.com',page,video?'/videos':'/photos'),{method:'POST',headers:auth(token),body:fd});
 if(!b.id&&!b.post_id)throw new Error('Missing Facebook post ID');
 return submitted('https://www.facebook.com/'+encodeURIComponent(b.post_id||b.id),'Meta accepted the Page upload; verify processing and public visibility.');
}
async function instagram(p,file){
 if(!p.media.type.startsWith('video/'))throw fail('Instagram images require a publicly reachable image URL; use Meta Business Suite for local images.');
 const account=id('INSTAGRAM_ACCOUNT_ID'),token=env('INSTAGRAM_ACCESS_TOKEN');
 const url=api('graph.facebook.com',account,'/media');
 const {body:c}=await request(url,{method:'POST',headers:auth(token),body:form({media_type:'REELS',upload_type:'resumable',caption:p.captions.instagram})});
 if(!c.id||!c.uri)throw fail('Meta did not return a Reel upload container.');
 const u=new URL(c.uri);if(u.origin!=='https://rupload.facebook.com')throw fail('Unexpected Meta upload host.');
 const size=(await fsp.stat(file)).size;
 await request(u,{method:'POST',headers:{Authorization:'OAuth '+token,offset:'0',file_size:String(size),'Content-Length':String(size),'Content-Type':'application/octet-stream'},body:fs.createReadStream(file),duplex:'half'});
 for(let i=0;i<24;i++){
  const {body:s}=await request(api('graph.facebook.com',c.id)+'?fields=status_code',{headers:auth(token)});
  if(s.status_code==='FINISHED'){
   const {body:b}=await request(api('graph.facebook.com',account,'/media_publish'),{method:'POST',headers:auth(token),body:form({creation_id:c.id})});
   if(!b.id)throw new Error('Missing Instagram media ID');
   return {status:'submitted',note:'Instagram accepted Reel ID '+b.id+'; verify on the account.'};
  }if(['ERROR','EXPIRED'].includes(s.status_code))throw fail('Instagram could not process this Reel.');
  await wait(5000);
 }
 return {status:'needs_action',note:'Instagram upload container not ready; no publish request was sent. Check Meta and start a new approved post if needed.'};
}
export async function publish(platform,p,file){
 if(!canPublish(platform,p))return {status:'needs_action',note:'Not configured for direct publishing, or this media type requires manual posting.'};
 try{return await ({youtube,facebook,instagram})[platform](p,file);}
 catch(e){return {status:e.definite?'failed':'unconfirmed',note:e.definite?e.message:'Upload outcome uncertain. Check the official platform before trying again.'};}
}
