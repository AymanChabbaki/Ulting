import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {validMedia,verifyTikTok,checkTikTokStatus,proofFile} from './tiktok.mjs';
import {connections,canPublish,publish,verifyFacebook,verifyYoutube,checkYoutubeVideo,remoteId,canDelete,deletePublished} from './official.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
for(const name of process.env.SOCIAL_SKIP_LOCAL_CONFIG==='true'?[]:['gateway.env','.env']){try{process.loadEnvFile(path.join(root,'private',name));}catch(e){if(e.code!=='ENOENT')throw e;}}

export const PLATFORMS=['youtube','facebook','instagram','tiktok','linkedin'];
const types={'.mp4':'video/mp4','.mov':'video/quicktime','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
const max=250*1024*1024;
const live=process.env.SOCIAL_LIVE_PUBLISH==='true' && !!process.env.SOCIAL_GATEWAY_SECRET;
const dataDir=process.env.DATA_DIR || path.join(root,'private','data');
const filesDir=path.join(dataDir,'media');
await fsp.mkdir(filesDir,{recursive:true});
const db=path.join(dataDir,'posts.json');
let posts=[];
try {posts=JSON.parse(await fsp.readFile(db,'utf8'));} catch(e){if(e.code!=='ENOENT')throw e;}
function save(){const tmp=db+'.tmp';fs.writeFileSync(tmp,JSON.stringify(posts,null,2));fs.renameSync(tmp,db);}
const err=(message,status=400)=>Object.assign(new Error(message),{status});
const safeId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const clean=(s,n)=>String(s??'').trim().slice(0,n);
const find=id=>posts.find(p=>p.id===id);
const mediaFile=p=>path.join(filesDir,p.media.stored);
for(const p of posts)for(const r of Object.values(p.results||{}))if(r.deletion?.status==='deleting'){r.deletion={status:'unconfirmed',note:'Deletion interrupted. Verify the official platform before retrying.'};save();}
function response(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));}
async function json(req){let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>128000)throw err('Request too large',413);chunks.push(c);}try{return JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{throw err('Invalid JSON');}}
function editable(p){return p.state==='draft';}
function validate(p,b,strict=true){
  const title=clean(b.title,100); if(!title)throw err('Enter a title.');
  const platforms=Array.isArray(b.platforms)?[...new Set(b.platforms)]:[];
  if(!platforms.length||platforms.some(x=>!PLATFORMS.includes(x)))throw err('Select valid platforms.');
  if(p.media.type.startsWith('image/')&&platforms.includes('youtube'))throw err('YouTube requires a video in this version.');
  const captions={};for(const x of platforms){captions[x]=clean(b.captions?.[x],x==='youtube'?5000:2200);if(strict&&!captions[x])throw err('Enter a caption for '+x);}
  const when=new Date(b.when);
  if(!b.when||!Number.isFinite(+when))throw err('Choose a valid scheduled time.');
  return {title,platforms,captions,when:when.toISOString(),tiktokPublic:b.tiktokPublic===true,youtubePrivacy:['private','unlisted','public'].includes(b.youtubePrivacy)?b.youtubePrivacy:'private'};
}
function addResult(p,x,v){p.results[x]={...p.results[x],...v};save();}
function summarize(p){const arr=Object.values(p.results);if(arr.some(x=>['sending','pending'].includes(x.status)))return;
 p.state=arr.every(x=>x.status==='submitted')?'submitted':arr.some(x=>['submitted','needs_action','unconfirmed'].includes(x.status))?'partial':'failed';save();
}
async function send(p,x){addResult(p,x,{status:'sending'});addResult(p,x,await publish(x,p,mediaFile(p)));}
let busy=false;
async function tick(){if(busy||!live)return;busy=true;try{
  for(const p of posts){
    if(p.state==='scheduled'&&p.mode==='live'&&p.integration==='official'&&new Date(p.when)<=new Date()){
      p.state='dispatching';p.results=Object.fromEntries(p.platforms.map(x=>[x,{status:'pending'}]));save();
    }
    if(p.state!=='dispatching'||p.integration!=='official')continue;
    // Never automatically resend an interrupted/uncertain upload.
    for(const x of p.platforms){const s=p.results[x]?.status;if(s==='pending')await send(p,x);else if(s==='sending')addResult(p,x,{status:'unconfirmed',note:'Previous upload interrupted. Check the platform before retrying.'});}
    summarize(p);
  }
}finally{busy=false;}}
setInterval(()=>tick().catch(e=>console.error('Worker failure',e.message)),15000).unref();

const host=process.env.SOCIAL_HOST||'127.0.0.1',port=Number(process.env.SOCIAL_PORT||4179);
const expected=process.env.SOCIAL_GATEWAY_SECRET ? createHash('sha256').update('ulting-social-v1:'+process.env.SOCIAL_GATEWAY_SECRET).digest('hex') : '';
function trusted(req){const v=req.headers['x-ulting-social-key'];return !!expected && typeof v==='string' && v.length===expected.length && Buffer.byteLength(v)===expected.length && timingSafeEqual(Buffer.from(v),Buffer.from(expected));}
const server=http.createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://'+host+':'+port), route=u.pathname;
  // The only public worker routes are narrowly scoped TikTok proof and signed media.
  if(route.startsWith('/tiktok-media/')){
   if(!['GET','HEAD'].includes(req.method))throw err('Method not allowed.',405);
   const proof=route.match(/^\/tiktok-media\/([A-Za-z0-9_-]+\.txt)$/);
   if(proof){let v;try{v=JSON.parse(await fsp.readFile(proofFile(),'utf8'));}catch{}if(!v||v.name!==proof[1]||typeof v.value!=='string')throw err('Not found.',404);res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(req.method==='HEAD'?undefined:v.value);}
   const m=route.match(/^\/tiktok-media\/([a-f0-9-]{36})\/(\d{10})\/([a-f0-9]{64})\/([a-f0-9-]{36}\.(?:mp4|mov|jpg|jpeg|webp))$/);
   if(!m||!validMedia(m[1],m[2],m[3]))throw err('Not found.',404);
   const p=find(m[1]);if(!p||p.media.stored!==m[4]||p.mode!=='live'||!p.tiktokPublic||!['sending','submitted'].includes(p.results?.tiktok?.status))throw err('Not found.',404);
   const file=mediaFile(p),size=(await fsp.stat(file)).size;
   const headers={'Content-Type':p.media.type,'Content-Length':size,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'};
   let start=0,end=size-1,status=200;const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
   if(range){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),size-1):size-1;if(start>=size||start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+size;headers['Content-Length']=end-start+1;}
   res.writeHead(status,headers);if(req.method==='HEAD')return res.end();const stream=fs.createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
  }
  if(!trusted(req))throw err('Not authorized',403);
  if(route==='/api/verify/tiktok'&&req.method==='POST')return response(res,200,await verifyTikTok());
  if(route==='/api/verify/facebook'&&req.method==='POST')return response(res,200,await verifyFacebook());
  if(route==='/api/verify/youtube'&&req.method==='POST')return response(res,200,await verifyYoutube());
  if(route==='/api/state'&&req.method==='GET')return response(res,200,{posts,live,configured:Object.values(connections()).some(c=>c.configured),connections:connections(),timezone:'Africa/Casablanca'});
  if(route==='/api/new'&&req.method==='POST'){
   const name=path.basename(clean(req.headers['x-filename']?decodeURIComponent(req.headers['x-filename']):'',180));const ext=path.extname(name).toLowerCase();
   if(!types[ext])throw err('Choose MP4, MOV, JPG, PNG or WEBP.');
   const id=randomUUID(),stored=id+ext,target=path.join(filesDir,stored);let size=0;
   try{await pipeline(req,new Transform({transform(c,e,cb){size+=c.length;cb(size>max?err('File exceeds 250 MB.',413):null,c);}}),fs.createWriteStream(target,{flags:'wx'}));if(!size)throw err('Empty file.');}catch(e){await fsp.unlink(target).catch(()=>{});throw e;}
   const p={id,title:name.replace(/\.[^.]+$/,'').slice(0,100),media:{name,stored,type:types[ext],size},state:'draft',platforms:['facebook','instagram','tiktok',...(types[ext].startsWith('video/')?['youtube']:[])],captions:{},when:new Date(Date.now()+3600000).toISOString(),youtubePrivacy:'private',created:new Date().toISOString(),results:{}};
   posts.unshift(p);save();return response(res,201,p);
  }
  const m=route.match(/^\/api\/posts\/([^/]+)(?:\/(media|approve|revoke|delete|delete-published|tiktok-status|tiktok-manual-removal|youtube-status|manual-removal))?$/);
  if(m&&safeId(m[1])){
   const p=find(m[1]);if(!p)throw err('Post not found.',404);
   if(m[2]==='media'&&req.method==='GET'){
     const file=mediaFile(p), size=(await fsp.stat(file)).size;
     const headers={'Content-Type':p.media.type,'Content-Length':size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'};
     const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
     let start=0,end=size-1,status=200;
     if(range){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),size-1):size-1;
       if(start>=size||start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}
       status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+size;headers['Content-Length']=end-start+1;}
     res.writeHead(status,headers);const stream=fs.createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
   }
   if(req.method!=='POST')throw err('Method not allowed.',405);
   const b=await json(req);
   if(!m[2]){if(!editable(p))throw err('Return to draft before editing.',409);Object.assign(p,validate(p,b,false));save();return response(res,200,p);}
   if(m[2]==='approve'){if(!editable(p))throw err('Already approved.',409);const next=validate(p,b);if(new Date(next.when)<new Date(Date.now()-60000))throw err('Schedule a future time.');
     if(b.mode==='live'&&next.platforms.includes('tiktok')&&!next.tiktokPublic)throw err('Confirm public TikTok posting and own-brand disclosure.');if(b.mode==='live'&&!live)throw err('Live publishing is disabled.');if(b.mode==='live'&&b.consent!==true)throw err('Confirm live publishing.');if(b.mode==='live'&&next.platforms.some(x=>!canPublish(x,p)))throw err('All selected platforms must support this media type and have official credentials configured. Select only direct platforms for live publishing; schedule other accounts manually.');
     Object.assign(p,next,{mode:b.mode==='live'?'live':'manual',state:'scheduled',integration:'official',approvedAt:new Date().toISOString()});save();return response(res,200,p);
   }
   if(m[2]==='revoke'){if(p.state!=='scheduled')throw err('Cannot recall a dispatched post.',409);p.state='draft';delete p.approvedAt;save();return response(res,200,p);}
   if(m[2]==='tiktok-status'){if(p.results?.tiktok?.status!=='submitted')throw err('No TikTok submission to check.',409);try{const result=await checkTikTokStatus(p.results.tiktok,p.media.type);addResult(p,'tiktok',result);summarize(p);return response(res,200,{ok:true,result});}catch(e){throw err(e.definite?e.message:'TikTok status could not be checked.',503);}}
   if(m[2]==='youtube-status'){
     const r=p.results?.youtube;
     if(r?.status!=='submitted'||!remoteId('youtube',r)||['deleting','reported'].includes(r.deletion?.status))throw err('No eligible saved YouTube submission to check.',409);
     const result=await checkYoutubeVideo(r);
     const patch={verification:{...result,at:new Date().toISOString()}};
     if(p.results.youtube===r&&r.deletion?.status==='unconfirmed'&&result.status==='available')patch.deletion={...r.deletion,status:'failed',note:'YouTube verified the video still exists. You may explicitly retry deletion.',at:new Date().toISOString()};
     if(p.results.youtube===r)addResult(p,'youtube',patch);
     return response(res,200,{ok:result.status==='available',result});
   }
   if(m[2]==='manual-removal'){
     const platform=b.platform,r=['youtube','instagram'].includes(platform)?p.results?.[platform]:null;
     if(r?.status!=='submitted'||!remoteId(platform,r)||r.deletion?.status==='deleting'||b.confirm!==true)throw err('A saved post ID and explicit manual-removal confirmation are required.',409);
     addResult(p,platform,{verification:null,deletion:{status:'reported',note:'Removal reported by the user on the official platform; not verified by the API.',at:new Date().toISOString()}});
     return response(res,200,{ok:true});
   }
   if(m[2]==='tiktok-manual-removal'){
     const r=p.results?.tiktok;
     if(r?.status!=='submitted'||!/^\d+$/.test(r.postId||'')||b.confirm!==true)throw err('A resolved TikTok post ID and explicit manual-removal confirmation are required.',409);
     // This is a user attestation, NOT a remote deletion or an API confirmation.
     addResult(p,'tiktok',{deletion:{status:'reported',note:'Removal reported by the user on TikTok; not verified by the API.',at:new Date().toISOString()}});
     return response(res,200,{ok:true});
   }
   if(m[2]==='delete-published'){
       const platform=b.platform,r=typeof platform==='string'&&['facebook','youtube'].includes(platform)?p.results?.[platform]:null;
       if(!['submitted','partial','failed','deleted'].includes(p.state)||!['facebook','youtube'].includes(platform)||b.confirm!==true||!canDelete(platform,r))throw err('No eligible published item or explicit deletion confirmation.',409);
     if(r.deletion?.status==='deleting'||r.deletion?.status==='unconfirmed')throw err('Previous deletion is pending or uncertain. Verify the official platform first.',409);
     addResult(p,platform,{deletion:{status:'deleting',at:new Date().toISOString()}});
     const result=await deletePublished(platform,r);
     if(result.status==='deleted'){
       addResult(p,platform,{...result,verification:null,deletion:{status:'deleted',at:new Date().toISOString()}});
       if(Object.values(p.results).every(x=>x.status==='deleted'||x.status==='failed')){p.state='deleted';save();}
       else {p.state='partial';save();}
     }else addResult(p,platform,{verification:null,deletion:{...result,at:new Date().toISOString()}});
     return response(res,200,{ok:result.status==='deleted',result});
   }
   if(m[2]==='delete'){if(!editable(p))throw err('Only drafts may be deleted.',409);posts=posts.filter(v=>v.id!==p.id);save();await fsp.unlink(mediaFile(p)).catch(()=>{});return response(res,200,{ok:true});}
  }
  throw err('Not found.',404);
 }catch(e){if(!res.headersSent&&!res.destroyed)response(res,e.status||500,{error:e.status?e.message:'Unexpected local error.'});else res.end();}
});
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))server.listen(port,host,()=>console.log('ULTEx Social Studio: http://'+host+':'+port+' | Official APIs | '+(live?'LIVE enabled':'Manual review only')));
export {server};

