import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {signedMedia,validMedia,saveTikTok,publishTikTok,configured,supportsTikTok,checkTikTokStatus} from './tiktok.mjs';
test('signed links expire and cannot be tampered with; only approved account is eligible',async()=>{
 const original=globalThis.fetch;
 const dir=await mkdtemp(path.join(os.tmpdir(),'ult-tiktok-'));
 Object.assign(process.env,{DATA_DIR:dir,TIKTOK_APP_SECRET:'mock',SOCIAL_GATEWAY_SECRET:'test-key'});
 const id='11111111-1111-4111-8111-111111111111';
 const p={id,title:'Test',media:{type:'video/mp4',stored:id+'.mp4',size:100},captions:{tiktok:'ULTEx'},tiktokPublic:true};
 const url=new URL(signedMedia(p,Date.now())), [,prefix,postId,expiry,sig]=url.pathname.split('/');
 assert.equal(prefix,'tiktok-media');
 assert.ok(validMedia(postId,expiry,sig));assert.equal(validMedia(postId,expiry,'0'.repeat(64)),false);assert.equal(validMedia(postId,expiry,sig,(Number(expiry)+1)*1000),false);
 assert.equal(configured(),false);
 const c={username:'ul.tex',open_id:'mock-open-id',access_token:'mock-token',refresh_token:'mock-refresh',scope:'user.info.username,video.publish',expires_at:Date.now()+86400000,property_verified:true};
 await saveTikTok(c);assert.equal(configured(),true);assert.equal(supportsTikTok(p),true);assert.equal(supportsTikTok({...p,media:{type:'image/png',size:100}}),false);
 let calls=[],username='ul.tex';
 globalThis.fetch=async(u,o)=>{const url=new URL(u);calls.push(url.pathname);const body=o.body?JSON.parse(o.body):{};
 assert.equal(url.origin,'https://business-api.tiktok.com');assert.equal(o.headers['Access-Token'],'mock-token');
 if(url.pathname.endsWith('/business/get/'))return Response.json({code:0,data:{username}});
 if(url.pathname.endsWith('/video/publish/')){assert.equal(body.business_id,'mock-open-id');assert.ok(body.video_url.startsWith('https://reports.ultex.ma/tiktok-media/'));assert.equal(body.post_info.is_brand_organic,true);return Response.json({code:0,data:{share_id:'mock-receipt'}});}
 if(url.pathname.endsWith('/publish/status/'))return Response.json({code:0,data:{status:'PUBLISH_COMPLETE',post_ids:['123456']}});
 throw Error('Unexpected request');
 };
 try{
  await assert.rejects(()=>publishTikTok({...p,tiktokPublic:false}),/Approve public/);
  const result=await publishTikTok(p);assert.equal(result.externalId,'mock-receipt');assert.equal(result.status,'submitted');const status=await checkTikTokStatus(result);assert.match(status.note,/completed processing/);assert.equal(status.postId,'123456');assert.equal(status.url,'https://www.tiktok.com/@ul.tex/video/123456');assert.equal((await checkTikTokStatus(result,'image/jpeg')).url,'https://www.tiktok.com/@ul.tex/photo/123456');
  username='other-account';await assert.rejects(()=>publishTikTok(p),/not @ul.tex/);
  assert.equal(calls.filter(x=>x.endsWith('/video/publish/')).length,1);
 }finally{globalThis.fetch=original;await rm(dir,{recursive:true,force:true});}
});
