import fs from 'node:fs';
import {configured as tiktokConfigured,supportsTikTok,publishTikTok} from './tiktok.mjs';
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
export function connections(){return {youtube:{configured:!!ytCredentials(),method:'YouTube Data API v3'},facebook:{configured:!!(id('FACEBOOK_PAGE_ID')&&env('FACEBOOK_PAGE_TOKEN')),method:'Meta Graph API'},instagram:{configured:!!(id('INSTAGRAM_ACCOUNT_ID')&&env('INSTAGRAM_ACCESS_TOKEN')),method:'Meta Instagram API'},tiktok:{configured:tiktokConfigured(),method:'TikTok Business Accounts API'},linkedin:{configured:false,method:'Official LinkedIn Page (manual; API access pending)'}}}
export function canPublish(platform,p){if(!connections()[platform]?.configured)return false;return platform==='tiktok'?supportsTikTok(p):platform==='instagram'?p.media.type.startsWith('video/'):platform==='youtube'?p.media.type.startsWith('video/'):platform==='facebook'?(p.media.type.startsWith('video/')||(['image/jpeg','image/png'].includes(p.media.type)&&p.media.size<=10*1024*1024)):false;}
function fail(message){return Object.assign(new Error(message),{definite:true});}
function providerError(status,body){
 const code=Number(body?.error?.code),sub=Number(body?.error?.error_subcode);
 const suffix=' (HTTP '+status+(Number.isInteger(code)&&code>0?', code '+code:'')+(Number.isInteger(sub)&&sub>0?', subcode '+sub:'')+').';
 if(status===401||code===190)return 'Authorization expired or invalid. Replace the access token and verify the account'+suffix;
 if(status===403||[10,200,294].includes(code))return 'Permission denied. Check the app permissions and assigned account access'+suffix;
 return 'Official API rejected request'+suffix+' Check account permissions and media requirements.';
}
async function request(url,options={}){
 const res=await fetch(url,{...options,redirect:'error',signal:options.signal||AbortSignal.timeout(300000)});
 let body={};try{body=await res.json();}catch{}
 if(!res.ok||body.error){if(res.status>=500)throw new Error('Platform server error');throw fail(providerError(res.status,body));}
 return {res,body};
}
const auth=token=>({Authorization:'Bearer '+token});
const form=obj=>new URLSearchParams(obj);
const api=(host,id,edge='')=>'https://'+host+'/'+graphVersion()+'/'+id+edge;
const submitted=(url,note,externalId)=>({status:'submitted',url,note,externalId});
async function facebookToken(){
 const page=id('FACEBOOK_PAGE_ID'),token=env('FACEBOOK_PAGE_TOKEN');
 if(!page||!token)throw fail('Facebook Page ID and access token are not configured.');
 const {body}=await request(api('graph.facebook.com','me')+'?fields=id,name',{headers:auth(token),signal:AbortSignal.timeout(15000)});
 if(String(body.id)!==page)throw fail('Facebook token is not for the configured Page. Generate a Page access token, not a personal user token.');
 return token;
}
export async function verifyFacebook(){
 try{await facebookToken();return {ok:true,note:'Facebook token matches the configured Page. Publishing permission still needs pages_manage_posts and pages_read_engagement.'};}
 catch(e){return {ok:false,note:e.definite?e.message:'Facebook verification could not be completed. Check network connectivity.'};}
}
// Only immutable remote IDs from stored provider results are eligible.
// Legacy results from earlier versions used a provider URL or exact receipt note.
export function remoteId(platform,result){
 if(!result)return '';
 let value=result.externalId;
 if(!value&&platform==='instagram')value=result.note?.match(/^Instagram accepted Reel ID (\d+); verify on the account\.$/)?.[1];
 if(!value&&platform==='facebook')value=result.url?.match(/^https:\/\/www\.facebook\.com\/(\d+(?:_\d+)?)$/)?.[1];
 if(!value&&platform==='youtube')value=result.url?.match(/^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/)?.[1];
 if(platform==='instagram')return /^\d+$/.test(value||'')?value:'';
 if(platform==='facebook')return /^\d+(?:_\d+)?$/.test(value||'')?value:'';
 if(platform==='youtube')return typeof value==='string'&&/^[A-Za-z0-9_-]{11}$/.test(value)?value:'';
 return '';
}
export function canDelete(platform,result){
 if(!['facebook','youtube'].includes(platform)||result?.status!=='submitted'||result?.deletion?.status==='reported'||!remoteId(platform,result))return false;
 if(platform==='youtube')return !!ytCredentials()?.channel_id;
 return connections().facebook.configured;
}
const youtubeVideos='https://www.googleapis.com/youtube/v3/videos';
async function inspectYoutubeVideo(externalId,token,channelId){
 const {body:video}=await request(youtubeVideos+'?'+new URLSearchParams({part:'snippet',id:externalId}),{headers:auth(token),signal:AbortSignal.timeout(15000)});
 if(Array.isArray(video.items)&&video.items.length===0)return {status:'not_found',note:'YouTube did not return this video ID. It may already be removed or inaccessible. No deletion was sent. Check the exact video in YouTube Studio.'};
 if(video.items?.length!==1||video.items[0].id!==externalId||video.items[0].snippet?.channelId!==channelId)return {status:'failed',note:'YouTube could not verify this video belongs to the approved channel. No deletion was sent.'};
 return {status:'available',note:'YouTube verified that this video belongs to the approved channel; deletion is available.'};
}
export async function verifyYoutube(){
 try{await youtubeToken(true);return {ok:true,note:'YouTube OAuth and the approved channel are verified for deletion.'};}
 catch(e){return {ok:false,note:e.definite?e.message:'YouTube verification could not be completed. Check network connectivity.'};}
}
export async function checkYoutubeVideo(result){
 const externalId=remoteId('youtube',result);
 if(!externalId)return {status:'failed',note:'No valid saved YouTube video ID.'};
 try{const {token,channelId}=await youtubeToken(true);return await inspectYoutubeVideo(externalId,token,channelId);}
 catch(e){return {status:'failed',note:e.definite?e.message:'YouTube status could not be checked. No deletion was sent.'};}
}
export async function deletePublished(platform,result){
 if(!canDelete(platform,result))return {status:'failed',note:'Published item or deletion credentials unavailable.'};
 const externalId=remoteId(platform,result);
 try{
  if(platform==='youtube'){
   let token,checked;
   try{const authz=await youtubeToken(true);token=authz.token;checked=await inspectYoutubeVideo(externalId,token,authz.channelId);}
   catch(e){return {status:'failed',note:e.definite?e.message:'YouTube verification could not be completed. No deletion was sent.'};}
   if(checked.status!=='available')return checked;
   const {res}=await request(youtubeVideos+'?'+new URLSearchParams({id:externalId}),{method:'DELETE',headers:auth(token),signal:AbortSignal.timeout(30000)});
   if(res.status!==204)throw new Error('No explicit YouTube deletion confirmation');
   return {status:'deleted',note:'YouTube confirmed deletion (HTTP 204).',externalId};
  }
  const token=await facebookToken();
  const {body}=await request(api('graph.facebook.com',externalId),{method:'DELETE',headers:auth(token),signal:AbortSignal.timeout(30000)});
  if(body.success!==true)throw new Error('No explicit deletion confirmation');
  if(body.deleted_id&&String(body.deleted_id)!==externalId)throw new Error('Unexpected deleted ID');
  return {status:'deleted',note:'Platform confirmed deletion.',externalId};
 }catch(e){
  const note=e.definite?e.message:'Deletion outcome uncertain. Verify on the official platform before trying again.';
  return {status:e.definite?'failed':'unconfirmed',note};
 }
}
async function youtubeToken(forDeletion=false){
 const c=ytCredentials();if(!c)throw fail('YouTube OAuth is not configured.');
 const {body:t}=await request('https://oauth2.googleapis.com/token',{method:'POST',body:form({client_id:c.client_id,client_secret:c.client_secret||'',refresh_token:c.refresh_token,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});
 if(!t.access_token)throw fail('Google OAuth did not return an access token.');
 if(forDeletion&&!String(t.scope||c.scope||'').split(/\s+/).some(s=>['https://www.googleapis.com/auth/youtube','https://www.googleapis.com/auth/youtube.force-ssl','https://www.googleapis.com/auth/youtubepartner'].includes(s)))throw fail('YouTube OAuth token lacks a verified deletion-capable scope. Reauthorize the approved channel before deleting.');
 const {body:ch}=await request('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true',{headers:auth(t.access_token),signal:AbortSignal.timeout(15000)});
 if(ch.items?.length!==1||ch.items[0].id!==c.channel_id)throw fail('Google authorization does not match the approved YouTube channel.');
 return {token:t.access_token,channelId:c.channel_id};
}
async function youtube(p,file){
 const {token}=await youtubeToken();
 const size=(await fsp.stat(file)).size;
 const {res}=await request('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{method:'POST',headers:{...auth(token),'Content-Type':'application/json','X-Upload-Content-Type':p.media.type,'X-Upload-Content-Length':String(size)},body:JSON.stringify({snippet:{title:p.title,description:p.captions.youtube,categoryId:'22'},status:{privacyStatus:p.youtubePrivacy}})});
 const loc=res.headers.get('location'),u=new URL(loc||'https://invalid.invalid');
 if(u.origin!=='https://www.googleapis.com'&&u.origin!=='https://youtube.googleapis.com')throw fail('Google did not issue an expected upload URL.');
 const {body:b}=await request(u,{method:'PUT',headers:{...auth(token),'Content-Type':p.media.type,'Content-Length':String(size)},body:fs.createReadStream(file),duplex:'half'});
 if(!b.id)throw new Error('Missing video ID');
 return submitted('https://www.youtube.com/watch?v='+encodeURIComponent(b.id),'YouTube accepted the upload; check its processing and visibility.',String(b.id));
}
async function facebook(p,file){
 const page=id('FACEBOOK_PAGE_ID'),token=await facebookToken(),video=p.media.type.startsWith('video/');
 if(!video&&!['image/jpeg','image/png'].includes(p.media.type))throw fail('Facebook photo upload requires JPG or PNG in this version.');
 if(!video&&p.media.size>10*1024*1024)throw fail('Facebook photos must not exceed 10 MB.');
 const fd=new FormData();fd.append('source',await fs.openAsBlob(file,{type:p.media.type}),p.media.name);
 fd.append(video?'description':'message',p.captions.facebook);if(video)fd.append('title',p.title);
 const {body:b}=await request(api(video?'graph-video.facebook.com':'graph.facebook.com',page,video?'/videos':'/photos'),{method:'POST',headers:auth(token),body:fd});
 if(!b.id&&!b.post_id)throw new Error('Missing Facebook post ID');
 return submitted('https://www.facebook.com/'+encodeURIComponent(b.post_id||b.id),'Meta accepted the Page upload; verify processing and public visibility.',String(b.post_id||b.id));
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
   return {status:'submitted',externalId:String(b.id),note:'Instagram accepted Reel ID '+b.id+'; verify on the account.'};
  }if(['ERROR','EXPIRED'].includes(s.status_code))throw fail('Instagram could not process this Reel.');
  await wait(5000);
 }
 return {status:'needs_action',note:'Instagram upload container not ready; no publish request was sent. Check Meta and start a new approved post if needed.'};
}
export async function publish(platform,p,file){
 if(!canPublish(platform,p))return {status:'needs_action',note:'Not configured for direct publishing, or this media type requires manual posting.'};
 try{return await ({youtube,facebook,instagram,tiktok:publishTikTok})[platform](p,file);}
 catch(e){return {status:e.definite?'failed':'unconfirmed',note:e.definite?e.message:'Upload outcome uncertain. Check the official platform before trying again.'};}
}
