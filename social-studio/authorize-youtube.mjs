// Run deliberately on the trusted desktop, not on the production worker.
// Grants upload + deletion capability to the already approved channel.
import http from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const file=path.join(process.env.DATA_DIR||path.join(root,'private','data'),'youtube-oauth.json');
const scope='https://www.googleapis.com/auth/youtube.force-ssl';
const b64=n=>randomBytes(n).toString('base64url');
const state=b64(32),verifier=b64(48);
const challenge=createHash('sha256').update(verifier).digest('base64url');
async function json(url,options={}){
 const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw new Error('Google returned HTTP '+r.status+'.');
 return r.json();
}
async function main(){
 const current=JSON.parse(await readFile(file,'utf8'));
 if(!current.client_id||!current.channel_id)throw new Error('Existing desktop OAuth credentials and approved channel ID are required.');
 let resolveCode,rejectCode;
 const codePromise=new Promise((resolve,reject)=>{resolveCode=resolve;rejectCode=reject;});
 // Handle a rejection even if the callback arrives while the listener is starting.
 codePromise.catch(()=>{});
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname!=='/oauth2callback'||url.searchParams.get('state')!==state){res.writeHead(400);res.end('Invalid callback.');return;}
  res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
  const code=url.searchParams.get('code');
  if(!code){res.end('Authorization cancelled. Return to the terminal.');rejectCode(new Error('Google authorization cancelled.'));return;}
  res.end('Authorization response received. Return to the terminal for channel verification.');
  resolveCode(code);
 });
 const timeout=setTimeout(()=>rejectCode(new Error('Authorization timed out.')),300000);
 const tmp=file+'.reauthorize-'+b64(8);
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const redirect='http://127.0.0.1:'+server.address().port+'/oauth2callback';
  const query=new URLSearchParams({client_id:current.client_id,redirect_uri:redirect,response_type:'code',scope,access_type:'offline',prompt:'consent',state,code_challenge:challenge,code_challenge_method:'S256'});
  console.log('Open this authorization link on this PC and choose the existing LogiStrait channel:');
  console.log('https://accounts.google.com/o/oauth2/v2/auth?'+query);
  const code=await codePromise;
  const token=await json('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({code,client_id:current.client_id,client_secret:current.client_secret||'',redirect_uri:redirect,grant_type:'authorization_code',code_verifier:verifier})});
  if(!token.access_token||!token.refresh_token||!String(token.scope||'').split(/\s+/).includes(scope))throw new Error('Google did not grant the required scope and a new refresh token. Existing credentials unchanged.');
  const ch=await json('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true',{headers:{Authorization:'Bearer '+token.access_token}});
  if(ch.items?.length!==1||ch.items[0].id!==current.channel_id)throw new Error('The chosen Google account does not match the approved YouTube channel. Existing credentials unchanged.');
  const next={...current,refresh_token:token.refresh_token,scope:token.scope};
  await writeFile(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600,flag:'wx'});
  await rename(tmp,file);
  console.log('YouTube authorization refreshed for the approved channel. Upload and deletion scopes verified; credentials saved privately.');
 }finally{
  clearTimeout(timeout);
  server.close();
  await unlink(tmp).catch(()=>{});
 }
}
main().catch(e=>{console.error('Authorization failed:',e.message);process.exitCode=1;});
