import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHmac,timingSafeEqual,randomBytes} from 'node:crypto';
const root=path.dirname(fileURLToPath(import.meta.url));
export const APP_ID='7724732023017275399', REDIRECT='https://reports.ultex.ma/social', PREFIX='https://reports.ultex.ma/tiktok-media/';
const API='https://business-api.tiktok.com/open_api/v1.3/';
const data=()=>process.env.DATA_DIR||path.join(root,'private','data');
const credentials=()=>path.join(data(),'tiktok-oauth.json');
const secret=()=>process.env.TIKTOK_APP_SECRET?.trim();
const fail=message=>Object.assign(new Error(message),{definite:true});
export async function callTikTok(endpoint,{token,body,query}={}){
 const r=await fetch(API+endpoint+(query?'?'+new URLSearchParams(query):''),{method:body?'POST':'GET',headers:{...(token?{'Access-Token':token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(20000)});
 let b;try{b=await r.json();}catch{throw Error('Invalid TikTok response');}
 if(r.status>=500)throw Error('TikTok temporarily unavailable');
 if(!r.ok||b.code!==0)throw fail('TikTok rejected the request (HTTP '+r.status+', code '+(Number.isSafeInteger(b.code)?b.code:'unknown')+'). Check account permissions and media requirements.');
 return b.data||{};
}
export function readTikTok(){try{const c=JSON.parse(fs.readFileSync(credentials(),'utf8'));return c.username==='ul.tex'&&c.open_id&&c.refresh_token&&c.scope?.split(/[ ,]+/).includes('video.publish')?c:null;}catch{return null;}}
export async function saveTikTok(c){await fsp.mkdir(data(),{recursive:true});const tmp=credentials()+'.'+randomBytes(8).toString('hex');try{await fsp.writeFile(tmp,JSON.stringify(c,null,2),{flag:'wx',mode:0o600});await fsp.rename(tmp,credentials());}finally{await fsp.unlink(tmp).catch(()=>{});}}
export const configured=()=>!!(secret()&&readTikTok()?.property_verified&&process.env.SOCIAL_GATEWAY_SECRET);
export function supportsTikTok(p){return configured()&&(['video/mp4','video/quicktime'].includes(p.media.type)||(['image/jpeg','image/webp'].includes(p.media.type)&&p.media.size<=20*1024*1024));}
export async function exchangeTikTok(params){if(!secret())throw fail('Set TIKTOK_APP_SECRET in the private environment.');return callTikTok('tt_user/oauth2/token/',{body:{client_id:APP_ID,client_secret:secret(),...params}});}
export async function verifyIdentity(c){const profile=await callTikTok('business/get/',{token:c.access_token,query:{business_id:c.open_id,fields:JSON.stringify(['username'])}});if(String(profile.username||'').replace(/^@/,'').toLowerCase()!=='ul.tex')throw fail('TikTok account is not @ul.tex. No publishing allowed.');}
let refreshInFlight;
async function token(){
 if(refreshInFlight)return refreshInFlight;
 refreshInFlight=(async()=>{let c=readTikTok();if(!c||!secret())throw fail('TikTok authorization is not configured.');
 if(!c.access_token||Date.now()+60000>=c.expires_at){const t=await exchangeTikTok({grant_type:'refresh_token',refresh_token:c.refresh_token});if(!t.access_token||!t.refresh_token||(t.open_id&&t.open_id!==c.open_id)||!String(t.scope||c.scope).split(/[ ,]+/).includes('video.publish'))throw fail('TikTok refresh did not preserve the approved account and publishing scope.');c={...c,...t,open_id:c.open_id,scope:t.scope||c.scope,expires_at:Date.now()+Number(t.expires_in)*1000};await saveTikTok(c);}
 await verifyIdentity(c);return c;})();
 try{return await refreshInFlight;}finally{refreshInFlight=null;}
}
export async function verifyTikTok(){try{const c=await token();return {ok:configured(),note:configured()?'TikTok @ul.tex authorization verified; media URL property is configured.':'TikTok @ul.tex authorized; finish media URL verification.'};}catch(e){return {ok:false,note:e.definite?e.message:'TikTok connectivity could not be verified.'};}}
const signature=(id,expiry)=>createHmac('sha256',process.env.SOCIAL_GATEWAY_SECRET||'').update('tiktok-media-v1:'+id+':'+expiry).digest('hex');
export function signedMedia(p,now=Date.now()){if(!process.env.SOCIAL_GATEWAY_SECRET||!/^[-a-f0-9]{36}$/.test(p.id)||!/^[-a-f0-9]{36}\.(mp4|mov|jpg|jpeg|webp)$/.test(p.media.stored))throw fail('Invalid TikTok media reference.');const expiry=Math.floor(now/1000)+3600;return PREFIX+p.id+'/'+expiry+'/'+signature(p.id,expiry)+'/'+p.media.stored;}
export function validMedia(id,expiry,sig,now=Date.now()){return !!process.env.SOCIAL_GATEWAY_SECRET&&/^[-a-f0-9]{36}$/.test(id)&&/^\d{10}$/.test(expiry)&&/^[a-f0-9]{64}$/.test(sig)&&Number(expiry)>Math.floor(now/1000)&&Number(expiry)<=Math.floor(now/1000)+3600&&timingSafeEqual(Buffer.from(sig),Buffer.from(signature(id,expiry)));}
export async function publishTikTok(p){
 const c=await token();if(!configured())throw fail('TikTok media URL property is not verified.');
 const media=signedMedia(p),video=p.media.type.startsWith('video/');
 // Own-brand content only; public visibility and brand label explicitly approved in the editor.
 if(p.tiktokPublic!==true)throw fail('Approve public TikTok posting and own-brand disclosure first.');
 const post_info={caption:p.captions.tiktok,is_brand_organic:true,is_branded_content:false,disable_comment:false};
 const payload=video?{business_id:c.open_id,video_url:media,post_info:{...post_info,disable_duet:true,disable_stitch:true}}:{business_id:c.open_id,photo_images:[media],photo_cover_index:0,post_info:{...post_info,title:p.title.slice(0,90),privacy_level:'PUBLIC_TO_EVERYONE',auto_add_music:false}};
 const result=await callTikTok(video?'business/video/publish/':'business/photo/publish/',{token:c.access_token,body:payload});
 if(typeof result.share_id!=='string'||!result.share_id)throw Error('Missing TikTok publishing receipt');
 return {status:'submitted',externalId:result.share_id,note:'TikTok accepted the publishing task; processing and public visibility are not yet confirmed.'};
}
export async function checkTikTokStatus(result,mediaType='video/mp4'){if(!result?.externalId||result.status!=='submitted')throw fail('No TikTok publication receipt.');const c=await token();const r=await callTikTok('business/publish/status/',{token:c.access_token,query:{business_id:c.open_id,publish_id:result.externalId}});const status=String(r.status||r.publish_status||'UNKNOWN');const ids=Array.isArray(r.post_ids)?r.post_ids:[];return status==='FAILED'?{status:'failed',note:'TikTok processing failed; inspect in TikTok Studio.'}:status==='PUBLISH_COMPLETE'?{status:'submitted',note:'TikTok completed processing; confirm public visibility in TikTok Studio.',...(ids.length&&/^\d+$/.test(String(ids[0]))?{postId:String(ids[0]),url:'https://www.tiktok.com/@ul.tex/'+(mediaType.startsWith('image/')?'photo/':'video/')+ids[0]}:{})}:{status:'submitted',note:'TikTok publishing status: '+(/^[A-Z_]+$/.test(status)?status:'UNKNOWN')+'. Check again later.'};}
export function propertyRequest(){if(!secret())throw fail('Set TIKTOK_APP_SECRET in the private environment.');return {app_id:APP_ID,secret:secret(),url_property_meta:{property_type:2,url:PREFIX}};}
export const proofFile=()=>path.join(data(),'tiktok-url-proof.json');
