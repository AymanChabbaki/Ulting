import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import {createHash} from 'node:crypto';
import path from 'node:path';
process.env.DATA_DIR=await mkdtemp(path.join(os.tmpdir(),'ultex-test-'));
process.env.SOCIAL_LIVE_PUBLISH='false';
process.env.SOCIAL_SKIP_LOCAL_CONFIG='true';
process.env.SOCIAL_GATEWAY_SECRET='test-only';
const key=createHash('sha256').update('ulting-social-v1:test-only').digest('hex');
const headers={'X-Ulting-Social-Key':key};
process.env.SOCIAL_PORT='4189';
const savedPostId='11111111-2222-4333-8444-555555555555';
await writeFile(path.join(process.env.DATA_DIR,'posts.json'),JSON.stringify([{id:savedPostId,state:'submitted',results:{youtube:{status:'submitted',externalId:'BTKjugbbouI'},instagram:{status:'submitted',externalId:'18136281859897012'}}}]));
const {server}=await import('./server.mjs');
const {connections,canPublish,publish,verifyFacebook,canDelete,deletePublished,remoteId}=await import('./official.mjs');
let base;
const req=(route,body)=>fetch(base+route,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
base='http://127.0.0.1:'+server.address().port;
test('approval, captions, media, scheduling, revoke and delete',async()=>{
 const state=await (await fetch(base+'/api/state',{headers})).json();assert.equal(state.live,false);
 let r=await fetch(base+'/api/new',{method:'POST',headers:{...headers,'X-Filename':'test.png'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64')});
 assert.equal(r.status,201);const p=await r.json();assert.equal(p.state,'draft');
 const url='/api/posts/'+p.id;
 const media=await fetch(base+url+'/media',{headers:{...headers,Range:'bytes=0-3'}});assert.equal(media.status,206);assert.equal((await media.arrayBuffer()).byteLength,4);
 const draft={title:'Test draft',platforms:['instagram','facebook'],captions:{instagram:'Test IG',facebook:'Test FB'},when:new Date(Date.now()+3600000).toISOString()};
 r=await req(url+'/approve',{...draft,captions:{}});assert.equal(r.status,400);
 r=await req(url+'/approve',{...draft,mode:'live',consent:true});assert.equal(r.status,400);
 r=await req(url,draft);assert.equal(r.status,200);
 r=await req(url+'/approve',draft);assert.equal(r.status,200);assert.equal((await r.json()).state,'scheduled');
 r=await req(url,draft);assert.equal(r.status,409);
 r=await req(url+'/revoke',{});assert.equal(r.status,200);assert.equal((await r.json()).state,'draft');
 r=await req(url+'/delete-published',{platform:'facebook',confirm:true});assert.equal(r.status,409);
 r=await req(url+'/delete-published',{platform:'youtube',confirm:true});assert.equal(r.status,409);
 r=await req(url+'/delete',{});assert.equal(r.status,200);
 assert.equal((await (await fetch(base+'/api/state',{headers})).json()).posts.length,1);
 assert.equal((await fetch(base+'/api/state')).status,403);
 assert.equal((await fetch(base+'/api/state',{headers:{'X-Ulting-Social-Key':'bad'}})).status,403);
});
test('manual removals require explicit confirmation and never claim API deletion',async()=>{
 const url='/api/posts/'+savedPostId;
 assert.equal((await req(url+'/delete-published',{platform:'instagram',confirm:true})).status,409);
 assert.equal((await req(url+'/manual-removal',{platform:'instagram'})).status,409);
 assert.equal((await req(url+'/manual-removal',{platform:'facebook',confirm:true})).status,409);
 for(const platform of ['instagram','youtube'])assert.equal((await req(url+'/manual-removal',{platform,confirm:true})).status,200);
 const record=(await (await fetch(base+'/api/state',{headers})).json()).posts.find(x=>x.id===savedPostId);
 for(const platform of ['instagram','youtube']){assert.equal(record.results[platform].status,'submitted');assert.equal(record.results[platform].deletion.status,'reported');}
 assert.equal((await req(url+'/delete-published',{platform:'youtube',confirm:true})).status,409);
});
test('official integrations keep restricted platforms manual',()=>{
 assert.equal(connections().tiktok.configured,false);
 assert.equal(connections().linkedin.configured,false);
 assert.equal(canPublish('tiktok',{media:{type:'video/mp4'}}),false);
 assert.equal(canPublish('instagram',{media:{type:'image/png'}}),false);
});
test('official adapters use only official endpoints; no real network',async()=>{
 const file=path.join(process.env.DATA_DIR,'mock.mp4');
 await writeFile(file,Buffer.from('mock media'));
 const tokenFile=path.join(process.env.DATA_DIR,'youtube-oauth.json');
 await writeFile(tokenFile,JSON.stringify({client_id:'dummy',client_secret:'dummy',refresh_token:'dummy',channel_id:'UCmock'}));
 const platformEnv={FACEBOOK_PAGE_ID:'123',FACEBOOK_PAGE_TOKEN:'dummy',INSTAGRAM_ACCOUNT_ID:'456',INSTAGRAM_ACCESS_TOKEN:'dummy'};
 const old=Object.fromEntries(Object.keys(platformEnv).map(k=>[k,process.env[k]]));
 Object.assign(process.env,platformEnv);
 const p={title:'Test',captions:{youtube:'Y',facebook:'F',instagram:'I'},youtubePrivacy:'private',media:{name:'mock.mp4',type:'video/mp4',size:10}};
 const original=globalThis.fetch,seen=[];
 const json=(b,h={})=>new Response(JSON.stringify(b),{status:200,headers:h});
 globalThis.fetch=async(input,opts={})=>{
  const url=new URL(input);seen.push(url.origin);
  if(opts.body?.destroy)opts.body.destroy();
  switch(url.host){
   case 'oauth2.googleapis.com':return json({access_token:'dummy'});
   case 'www.googleapis.com':
    if(url.pathname.includes('/channels'))return json({items:[{id:'UCmock'}]});
    if(opts.method==='POST')return json({}, {location:'https://www.googleapis.com/upload/mock'});
    return json({id:'video1'});
   case 'graph-video.facebook.com':return json({id:'fb1'});
   case 'graph.facebook.com':
    if(url.pathname.endsWith('/me'))return json({id:'123',name:'ULTEx'});
    if(url.pathname.endsWith('/media'))return json({id:'ig1',uri:'https://rupload.facebook.com/mock'});
    if(url.pathname.endsWith('/media_publish'))return json({id:'igpost'});
    return json({status_code:'FINISHED'});
   case 'rupload.facebook.com':return json({success:true});
   default:throw Error('Unexpected host');
  }
 };
 try{for(const platform of ['youtube','facebook','instagram'])assert.equal((await publish(platform,p,file)).status,'submitted');
  assert.deepEqual(seen,['https://oauth2.googleapis.com','https://www.googleapis.com','https://www.googleapis.com','https://www.googleapis.com','https://graph.facebook.com','https://graph-video.facebook.com','https://graph.facebook.com','https://rupload.facebook.com','https://graph.facebook.com','https://graph.facebook.com']);
 }finally{globalThis.fetch=original;for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
test('Facebook deletion uses exact saved IDs; Instagram deletion remains manual',async()=>{
 const old=globalThis.fetch,envs={FACEBOOK_PAGE_ID:'123',FACEBOOK_PAGE_TOKEN:'mock',INSTAGRAM_ACCOUNT_ID:'456',INSTAGRAM_ACCESS_TOKEN:'mock'};
 const prev=Object.fromEntries(Object.keys(envs).map(k=>[k,process.env[k]]));Object.assign(process.env,envs);
 const seen=[];let failMode=false;
 globalThis.fetch=async(input,opts={})=>{
  const u=new URL(input);seen.push([u.pathname,opts.method||'GET']);
  if(u.pathname.endsWith('/me'))return new Response(JSON.stringify({id:'123'}));
  if(failMode)return new Response(JSON.stringify({error:{code:190,error_subcode:463,message:'secret must not be exposed'}}),{status:401});
  return new Response(JSON.stringify({success:true}));
 };
 try{
  const legacy={status:'submitted',note:'Instagram accepted Reel ID 18136281859897012; verify on the account.'};
  assert.equal(remoteId('instagram',legacy),'18136281859897012');
  assert.equal(canDelete('instagram',{...legacy,status:'failed'}),false);
  assert.equal(canDelete('facebook',{status:'submitted',url:'https://evil.example/123'}),false);
  assert.equal((await verifyFacebook()).ok,true);
  assert.equal(canDelete('instagram',legacy),false);
  assert.equal((await deletePublished('instagram',legacy)).status,'failed');
  assert.equal((await deletePublished('facebook',{status:'submitted',externalId:'123_456'})).status,'deleted');
  assert.ok(!seen.some(([p,m])=>p.endsWith('/18136281859897012')&&m==='DELETE'));
  assert.ok(seen.some(([p,m])=>p.endsWith('/123_456')&&m==='DELETE'));
  failMode=true;const denied=await deletePublished('facebook',{status:'submitted',externalId:'123_456'});
  assert.equal(denied.status,'failed');assert.match(denied.note,/190/);assert.doesNotMatch(denied.note,/secret must not/);
 }finally{globalThis.fetch=old;for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
test.after(async()=>{await new Promise(r=>server.close(r));await rm(process.env.DATA_DIR,{recursive:true,force:true});});
