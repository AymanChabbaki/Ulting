import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {remoteId,canDelete,deletePublished,verifyYoutube,checkYoutubeVideo} from './official.mjs';

test('YouTube deletion verifies remote ID, channel and explicit 204; never makes a real network request',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'ultex-yt-delete-'));
 const file=path.join(dir,'youtube-oauth.json');
 const prev=process.env.DATA_DIR,oldFetch=globalThis.fetch;
 process.env.DATA_DIR=dir;
 await writeFile(file,JSON.stringify({client_id:'dummy',client_secret:'dummy',refresh_token:'dummy',channel_id:'UCapproved'}));
 const videoId='BTKjugbbouI';
 const legacy={status:'submitted',url:'https://www.youtube.com/watch?v='+videoId};
 const explicit={status:'submitted',externalId:videoId};
 let scope='https://www.googleapis.com/auth/youtube.force-ssl',channel='UCapproved',owner='UCapproved',found=true,status=204,networkFail=false,seen=[];
 const json=(b,s=200)=>new Response(JSON.stringify(b),{status:s});
 globalThis.fetch=async(input,opts={})=>{
  const url=new URL(input);const method=opts.method||'GET';seen.push([url.host,url.pathname,method,url.searchParams.get('id')]);
  if(url.href==='https://oauth2.googleapis.com/token'&&method==='POST')return json({access_token:'mock-token',scope});
  if(url.host!=='www.googleapis.com')throw Error('Unexpected host');
  assert.equal(opts.headers.Authorization,'Bearer mock-token');
  if(url.pathname==='/youtube/v3/channels'&&method==='GET')return json({items:[{id:channel}]});
  if(url.pathname==='/youtube/v3/videos'&&method==='GET')return json({items:found?[{id:videoId,snippet:{channelId:owner}}]:[]});
  if(url.pathname==='/youtube/v3/videos'&&method==='DELETE'){
   assert.equal(url.searchParams.get('id'),videoId);
   assert.equal(opts.body,undefined);
   if(networkFail)throw Error('Network interrupted');
   return status===204?new Response(null,{status:204}):json(status===403?{error:{code:403,message:'secret provider body'}}:{},status);
  }
  throw Error('Unexpected request');
 };
 const deletes=()=>seen.filter(r=>r[2]==='DELETE').length;
 try{
  assert.equal(remoteId('youtube',legacy),videoId);
  assert.equal(remoteId('youtube',explicit),videoId);
  assert.equal(remoteId('youtube',{url:'https://evil.example/watch?v='+videoId}),'');
  assert.equal(remoteId('youtube',{url:legacy.url+'&other=1'}),'');
  assert.equal(remoteId('youtube',{externalId:'bad/path'}),'');
  assert.equal(canDelete('youtube',legacy),true);
  assert.equal(canDelete('youtube',{...legacy,status:'failed'}),false);
  assert.equal(canDelete('youtube',{...legacy,deletion:{status:'reported'}}),false);
  assert.equal((await verifyYoutube()).ok,true);
  assert.equal((await checkYoutubeVideo(explicit)).status,'available');
  assert.equal((await deletePublished('youtube',legacy)).status,'deleted');
  assert.equal(deletes(),1);
  scope='https://www.googleapis.com/auth/youtube.upload';
  assert.match((await deletePublished('youtube',explicit)).note,/lacks a verified deletion-capable scope/);
  assert.equal(deletes(),1);
  scope='https://www.googleapis.com/auth/youtube.force-ssl';channel='UCwrong';
  assert.match((await deletePublished('youtube',explicit)).note,/does not match/);
  assert.equal(deletes(),1);
  channel='UCapproved';owner='UCother';
  assert.match((await deletePublished('youtube',explicit)).note,/could not verify/);
  assert.equal(deletes(),1);
  owner='UCapproved';found=false;
  assert.equal((await checkYoutubeVideo(explicit)).status,'not_found');
  assert.equal((await deletePublished('youtube',explicit)).status,'not_found');
  assert.equal(deletes(),1);
  found=true;status=403;
  const denied=await deletePublished('youtube',explicit);
  assert.equal(denied.status,'failed');assert.match(denied.note,/Permission denied/);assert.doesNotMatch(denied.note,/secret provider body/);
  status=200;
  assert.equal((await deletePublished('youtube',explicit)).status,'unconfirmed');
  networkFail=true;
  assert.equal((await deletePublished('youtube',explicit)).status,'unconfirmed');
 }finally{
  globalThis.fetch=oldFetch;
  if(prev===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prev;
  await unlink(file);await rmdir(dir);
 }
});
