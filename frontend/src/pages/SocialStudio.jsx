import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Upload, RefreshCw, Send, CircleCheck, Clock, FilePen, ExternalLink } from "lucide-react";
import { useLang, useT } from "../lib/i18n.jsx";
import { queueResult } from "./social-queue.js";
import "./social-studio.css";

const platforms = {
  youtube: ["YouTube", "LogiStrait", "https://studio.youtube.com/"],
  facebook: ["Facebook", "ULTEx", "https://business.facebook.com/"],
  instagram: ["Instagram", "@ult.ex", "https://business.facebook.com/"],
  tiktok: ["TikTok", "@ul.tex", "https://www.tiktok.com/tiktokstudio/upload"],
  linkedin: ["LinkedIn", "ULTEX Import -Export", "https://www.linkedin.com/"],
};
const base = "/api/social";
const zone = "Africa/Casablanca";
const date = (d, lang) => new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
const local = (d) => new Intl.DateTimeFormat("sv-SE", {timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(d)).replace(" ","T");
function iso(value) {
  const naive = Date.parse(value + "Z");
  if (!Number.isFinite(naive)) throw Error("Choose a valid date and time.");
  const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" });
  let n = naive;
  for (let i=0;i<3;i++) {
    const offset=f.formatToParts(new Date(n)).find(x=>x.type==="timeZoneName").value.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    n=naive-(offset?(+offset[2]*60+Number(offset[3]||0))*(offset[1]==="+"?1:-1):0)*60000;
  }
  if (local(n)!==value) throw Error("This time does not exist in Casablanca. Choose a different time.");
  return new Date(n).toISOString();
}
async function call(route, options={}) {
  const r = await fetch(base + route, { credentials:"same-origin", ...options });
  const b = await r.json().catch(()=>({}));
  if (!r.ok) throw Error(b.error || b.detail || "Request failed ("+r.status+")");
  return b;
}
const post = (route, payload={}) => call(route, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload) });
const mediaUrl = p => base+"/posts/"+p.id+"/media";
function Media({p,large=false}) {
  return p.media.type.startsWith("video/") ? <video className={large?"social-preview":"social-thumb"} src={mediaUrl(p)} controls={large} muted={!large} preload="metadata" playsInline/> : <img className={large?"social-preview":"social-thumb"} src={mediaUrl(p)} alt={p.media.name}/>;
}
function supported(x,p,connections) {
  if (!connections?.[x]?.configured) return false;
  const video=p.media.type.startsWith("video/");
  return x==="tiktok"?(["video/mp4","video/quicktime"].includes(p.media.type)||(["image/jpeg","image/webp"].includes(p.media.type)&&p.media.size<=20*1024*1024)):x==="youtube"||x==="instagram"?video:x==="facebook"&&(video||(["image/jpeg","image/png"].includes(p.media.type)&&p.media.size<=10*1024*1024));
}

export default function SocialStudio() {
  const t=useT(), {lang}=useLang(), file=useRef(null);
  const [state,setState]=useState(null), [tab,setTab]=useState("queue"), [filter,setFilter]=useState("all");
  const [editor,setEditor]=useState(null), [handoff,setHandoff]=useState(null);
  const [verification,setVerification]=useState(null), [tiktokRemoval,setTikTokRemoval]=useState(null);
  const [busy,setBusy]=useState(false), [error,setError]=useState(""), [notice,setNotice]=useState("");
  const load=useCallback(async()=>{try{setState(await call("/state"));}catch(e){setError(e.message);}},[]);
  useEffect(()=>{load();const id=setInterval(load,15000);return()=>clearInterval(id);},[load]);
  const posts=state?.posts||[];
  function edit(p){setEditor({...p,when:local(p.when),mode:"manual",captions:{...p.captions}});setError("");setNotice("");}
  async function action(fn,message){setBusy(true);setError("");setNotice("");try{await fn();setNotice(message);await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function upload(e){const media=e.target.files?.[0];e.target.value="";if(!media)return;
    if(media.size>250*1024*1024){setError(t("Maximum file size is 250 MB."));return;}
    await action(async()=>{const p=await call("/new",{method:"POST",headers:{"X-Filename":encodeURIComponent(media.name),"Content-Type":"application/octet-stream"},body:media});setTab("queue");edit(p);},t("Media uploaded. Review your draft."));
  }
  function update(patch){setEditor(p=>({...p,...patch}));}
  async function save(approve){
    if(!editor)return;
    if(approve&&editor.mode==="live"&&!window.confirm(t("Confirm real publishing to the selected accounts at the scheduled time?")))return;
    await action(async()=>{
      const payload={title:editor.title,platforms:editor.platforms,captions:editor.captions,when:iso(editor.when),youtubePrivacy:editor.youtubePrivacy,tiktokPublic:editor.tiktokPublic===true,mode:editor.mode,consent:editor.mode==="live"};
      await post("/posts/"+editor.id+(approve?"/approve":""),payload);setEditor(null);
    },approve?t("Approval request completed. Check the queue."):t("Draft saved."));
  }
  async function removePublished(p,k){
    if(!window.confirm(t("Permanently delete this publication from the selected platform?")+" "+platforms[k][0]+" — "+p.title))return;
    await action(async()=>{
      const reply=await post("/posts/"+p.id+"/delete-published",{platform:k,confirm:true});
      if(!reply.ok){await load();throw Error(t(reply.result?.note||"Deletion failed."));}
    },t("Publication deleted from the platform."));
  }
  async function recordManualRemoval(p,k){
    if(!window.confirm(t("Confirm that you already removed this exact post on the official platform? This records your report only.")+" "+platforms[k][0]+" - "+p.title))return;
    await action(()=>post("/posts/"+p.id+"/manual-removal",{platform:k,confirm:true}),t("Manual removal recorded; not API verified."));
  }
  async function checkYoutubePost(p){
    await action(async()=>{const reply=await post("/posts/"+p.id+"/youtube-status");if(!reply.ok){await load();throw Error(t(reply.result.note));}},t("YouTube video ownership verified."));
  }
  async function verifyYoutube(){setVerification(null);await action(async()=>{setVerification(await post("/verify/youtube"));},t("Connection check completed."));}
  async function recordTikTokRemoval(p){
    if(!window.confirm(t("Confirm that you already removed this exact post in TikTok? This records your report only.")))return;
    await action(async()=>{await post("/posts/"+p.id+"/tiktok-manual-removal",{confirm:true});setTikTokRemoval(null);},t("Manual TikTok removal recorded; not API verified."));
  }
  async function verifyTikTok(){setVerification(null);await action(async()=>{setVerification(await post("/verify/tiktok"));},t("Connection check completed."));}
  async function verifyFacebook(){
    setVerification(null);
    await action(async()=>{setVerification(await post("/verify/facebook"));},t("Connection check completed."));
  }
  const stats=[["draft","Drafts",FilePen],["scheduled","Scheduled",CalendarDays],["dispatching","In progress",Clock],["submitted","Submitted",CircleCheck]];
  const shown=tab==="calendar"?posts.filter(p=>p.state!=="draft").sort((a,b)=>a.when.localeCompare(b.when)):posts.filter(p=>filter==="all"||p.state===filter);
  return <section className="social">
    <div className="social-heading"><div><h2>{t("Publishing workspace")}</h2><p>{t("Prepare, approve and schedule content across your channels.")}</p></div><div className="social-actions"><button className="btn" onClick={load}><RefreshCw size={15}/>{t("Refresh")}</button><button className="btn btn-primary" onClick={()=>file.current?.click()} disabled={busy||!state}><Upload size={16}/>{t("Upload content")}</button><input ref={file} type="file" accept=".mp4,.mov,.jpg,.jpeg,.png,.webp" hidden onChange={upload}/></div></div>
    {!!error&&<div role="alert" className="error-box">{error}</div>}
    {!!notice&&<div role="status" className="social-notice">{notice}</div>}
    {!state&&!error&&<div className="card card-pad">{t("Loading.")}</div>}
    {state&&<>
      <div className="social-banner"><span className={"social-dot "+(state.live?"live":"")}/><strong>{state.live?t("Live publishing available"):t("Review mode")}</strong><span>{state.live?t("Only explicitly approved live posts will be sent."):t("Approved content stays in the calendar until publishing is enabled.")}</span></div>
      <div className="social-tabs" aria-label={t("Social Studio")} >{[["queue","Publishing queue"],["calendar","Content calendar"],["accounts","Accounts & setup"]].map(([k,label])=><button key={k} className={tab===k?"active":""} onClick={()=>setTab(k)}>{t(label)}</button>)}</div>
      {tab==="accounts"?<div className="card card-pad"><h3>{t("Publishing accounts")}</h3>{Object.entries(platforms).map(([k,[label,account,url]])=><div className="social-account" key={k}><div className="social-channel-icon">{label.slice(0,2)}</div><div><strong>{label}</strong><div className="social-muted">{account} · {state.connections?.[k]?.method}</div></div><span className="social-tag">{state.connections?.[k]?.configured?t("Credentials configured"):t("Manual / not configured")}</span><a className="btn" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>{t("Open platform")}</a>{k==="tiktok"&&<button className="btn" disabled={busy} onClick={verifyTikTok}>{t("Check TikTok connection")}</button>}{k==="facebook"&&<button className="btn" disabled={busy} onClick={verifyFacebook}>{t("Check Facebook connection")}</button>}{k==="youtube"&&<button className="btn" disabled={busy} onClick={verifyYoutube}>{t("Check YouTube deletion authorization")}</button>}</div>)}{verification&&<div role="status" className={verification.ok?"social-notice":"error-box"}>{t(verification.note)}</div>}<p className="social-muted">{t("Configured credentials do not prove current access. Verify the accounts before enabling live publishing. Instagram direct publishing supports video Reels only. TikTok requires verified credentials and media ownership. LinkedIn remains manual.")}</p></div>:<>
        {tab==="queue"&&<div className="social-stats">{stats.map(([key,label,Icon])=><div className="card card-pad" key={key}><div className="social-stat-label"><Icon size={17}/>{t(label)}</div><strong>{posts.filter(p=>p.state===key).length}</strong></div>)}</div>}
        <div className="card card-pad"><div className="social-list-heading"><h3>{tab==="queue"?t("All posts"):t("Scheduled content")} {tab==="calendar"&&<small> ({zone})</small>}</h3>{tab==="queue"&&<select value={filter} aria-label={t("Filter posts")} onChange={e=>setFilter(e.target.value)}>{["all","draft","scheduled","dispatching","submitted","partial","failed","deleted"].map(s=><option key={s} value={s}>{t(s)}</option>)}</select>}</div>
          {!shown.length ? <div className="social-empty"><CalendarDays size={30}/><strong>{t("No posts to display")}</strong><p>{t("Upload an image or video to create your first draft.")}</p></div> : <div className="social-queue-list">
            {shown.map(p => <article className="social-post" key={p.id}>
              <header className="social-post-header">
                <Media p={p}/>
                <div className="social-post-body">
                  <h4>{p.title}</h4>
                  <div className="social-post-meta"><time dateTime={p.when}>{date(p.when,lang)}</time>{p.mode==="manual"&&<span>{t("Manual queue")}</span>}</div>
                </div>
                <span className={`social-post-state ${p.state === "failed" ? "error" : p.state === "deleted" ? "success" : "neutral"}`}>{t(p.state)}</span>
              </header>
              <div className="social-platform-list">
                {[...new Set([...p.platforms,...Object.keys(p.results||{})])].map(k=>{
                  const r=p.results?.[k], view=queueResult(k,r,p.state), label=platforms[k]?.[0]||k;
                  const liveResult=r?.status==="submitted"&&!["deleting","reported"].includes(r.deletion?.status);
                  const canAuto=liveResult&&["facebook","youtube"].includes(k)&&r.deletion?.status!=="unconfirmed"&&view.status!=="not_found"&&["submitted","partial","failed","deleted"].includes(p.state);
                  return <div className="social-platform-row" key={k}>
                    <div className="social-platform-info">
                      <div className="social-platform-heading"><span className={`social-platform-symbol platform-${k}`} aria-hidden="true">{label.slice(0,2)}</span><strong>{label}</strong><span className={`social-post-state ${view.tone}`}>{t(view.status)}</span></div>
                      {view.summary&&<p className="social-platform-summary">{t(view.summary)}</p>}
                      {!!view.details?.length&&<details className="social-diagnostics"><summary>{t("Technical details")}</summary><ul>{view.details.map((note,i)=><li key={i}>{t(note)}</li>)}</ul></details>}
                    </div>
                    <div className="social-platform-actions">
                      {r?.url&&r.status!=="deleted"&&r.deletion?.status!=="reported"&&<a className="btn social-compact" href={r.url} target="_blank" rel="noreferrer">{t("View post")} <ExternalLink size={13}/></a>}
                      {canAuto&&<button className="btn social-compact social-remove" disabled={busy} onClick={()=>removePublished(p,k)} aria-label={t("Delete on")+" "+label}>{t("Delete")}</button>}
                      {liveResult&&k==="youtube"&&<button className="btn social-compact" disabled={busy} onClick={()=>checkYoutubePost(p)}>{t("Check video")}</button>}
                      {liveResult&&k==="youtube"&&(["failed","not_found","unconfirmed"].includes(r.deletion?.status)||["failed","not_found"].includes(r.verification?.status))&&<><a className="btn social-compact" href="https://studio.youtube.com/" target="_blank" rel="noreferrer">{t("Open YouTube Studio")} <ExternalLink size={13}/></a><button className="btn social-compact" disabled={busy} onClick={()=>recordManualRemoval(p,k)}>{t("Mark manually removed")}</button></>}
                      {liveResult&&k==="instagram"&&<><a className="btn social-compact" href="https://www.instagram.com/ult.ex/" target="_blank" rel="noreferrer">{t("Delete on Instagram (manual)")} <ExternalLink size={13}/></a><button className="btn social-compact" disabled={busy} onClick={()=>recordManualRemoval(p,k)}>{t("Mark manually removed")}</button></>}
                      {liveResult&&k==="tiktok"&&<><button className="btn social-compact" disabled={busy} onClick={()=>action(()=>post("/posts/"+p.id+"/tiktok-status"),t("TikTok status checked."))}>{t("Check TikTok post status")}</button><button className="btn social-compact" disabled={busy} onClick={()=>setTikTokRemoval(p)}>{t("Delete on TikTok (manual)")}</button></>}
                      {p.state==="scheduled"&&p.mode==="manual"&&<button className="btn social-compact" onClick={()=>setHandoff({p,k})}>{t("Prepare")}</button>}
                    </div>
                  </div>;
                })}
              </div>
              {p.state==="draft"&&<footer className="social-post-footer"><button className="btn" disabled={busy} onClick={()=>edit(p)}>{t("Review / edit")}</button><button className="btn social-remove" disabled={busy} onClick={()=>window.confirm(t("Delete this draft?"))&&action(()=>post("/posts/"+p.id+"/delete"),t("Draft deleted."))}>{t("Delete")}</button></footer>}
              {p.state==="scheduled"&&<footer className="social-post-footer"><button className="btn" disabled={busy} onClick={()=>action(()=>post("/posts/"+p.id+"/revoke"),t("Returned to draft."))}>{t("Return to draft")}</button></footer>}
            </article>)}
          </div>}
        </div>
      </>}
    </>}
    {editor&&<div className="social-overlay" role="presentation"><section className="card social-dialog" role="dialog" aria-modal="true" aria-label={t("Review post")}><div className="social-list-heading"><h3>{t("Review post")}</h3><button className="btn" onClick={()=>setEditor(null)} disabled={busy}>{t("Close")}</button></div><Media p={editor} large/><label>{t("Title")}<input value={editor.title} maxLength={100} onChange={e=>update({title:e.target.value})}/></label><div className="social-label">{t("Publish to")}</div><div className="social-checks">{Object.keys(platforms).map(k=><label key={k}><input type="checkbox" checked={editor.platforms.includes(k)} disabled={k==="youtube"&&editor.media.type.startsWith("image/")} onChange={e=>update({platforms:e.target.checked?[...editor.platforms,k]:editor.platforms.filter(x=>x!==k),mode:"manual"})}/>{platforms[k][0]}</label>)}</div>
      {editor.platforms.map(k=><label key={k}>{platforms[k][0]} {t("caption")}<textarea rows={3} maxLength={k==="youtube"?5000:2200} value={editor.captions[k]||""} onChange={e=>update({captions:{...editor.captions,[k]:e.target.value}})}/></label>)}
      <label>{t("Scheduled date and time")} ({zone})<input type="datetime-local" value={editor.when} onChange={e=>update({when:e.target.value})}/></label>
      {editor.platforms.includes("youtube")&&<label>{t("YouTube visibility")}<select value={editor.youtubePrivacy||"private"} onChange={e=>update({youtubePrivacy:e.target.value})}>{["private","unlisted","public"].map(v=><option key={v}>{v}</option>)}</select></label>}
      {editor.platforms.includes("tiktok")&&<label className="social-consent"><input type="checkbox" checked={editor.tiktokPublic===true} onChange={e=>update({tiktokPublic:e.target.checked,mode:"manual"})}/>{t("TikTok: publish publicly to @ul.tex and disclose promotion of our own brand")}</label>}
      <label className="social-consent"><input type="checkbox" checked={editor.mode==="live"} disabled={!state?.live||!editor.platforms.length||(editor.platforms.includes("tiktok")&&!editor.tiktokPublic)||editor.platforms.some(k=>!supported(k,editor,state.connections))} onChange={e=>update({mode:e.target.checked?"live":"manual"})}/>{t("Approve real publishing at the scheduled time")}</label>
      <p className="social-muted">{t("Unchecked means manual calendar only. All selected channels must support direct publishing for live approval.")}</p>
      {!!error&&<div className="error-box" role="alert">{error}</div>}
      <div className="social-actions"><button className="btn" disabled={busy} onClick={()=>save(false)}>{t("Save draft")}</button><button className="btn btn-primary" disabled={busy} onClick={()=>save(true)}><Send size={15}/>{t("Approve & schedule")}</button></div></section></div>}
    {tiktokRemoval&&<div className="social-overlay"><section className="card social-dialog" role="dialog" aria-modal="true" aria-label={t("Delete on TikTok (manual)")}><div className="social-list-heading"><h3>{t("Delete on TikTok (manual)")}</h3><button className="btn" disabled={busy} onClick={()=>setTikTokRemoval(null)}>{t("Close")}</button></div><strong>{tiktokRemoval.title}</strong><p>{t("TikTok Business API does not provide post deletion. Open TikTok while signed in to @ul.tex, locate this exact post, and delete it using TikTok’s menu. Social Studio cannot verify the deletion automatically.")}</p><div className="social-actions"><a className="btn btn-primary" href={/^https:\/\/www\.tiktok\.com\/@ul\.tex\/(video|photo)\/\d+$/.test(tiktokRemoval.results?.tiktok?.url||"")?tiktokRemoval.results.tiktok.url:"https://www.tiktok.com/@ul.tex"} target="_blank" rel="noreferrer">{t("Open TikTok")} <ExternalLink size={15}/></a><button className="btn" disabled={busy||!/^\d+$/.test(tiktokRemoval.results?.tiktok?.postId||"")} onClick={()=>recordTikTokRemoval(tiktokRemoval)}>{t("Record manual removal")}</button></div>{!tiktokRemoval.results?.tiktok?.postId&&<p className="social-muted">{t("Check the post status first to obtain its exact TikTok ID.")}</p>}</section></div>}
    {handoff&&<div className="social-overlay"><section className="card social-dialog" role="dialog" aria-modal="true" aria-label={t("Manual publishing")}><div className="social-list-heading"><h3>{t("Prepare")} {platforms[handoff.k][0]}</h3><button className="btn" onClick={()=>setHandoff(null)}>{t("Close")}</button></div><p>{platforms[handoff.k][1]} · {date(handoff.p.when,lang)} ({zone})</p><p>{t("Download the media, copy the approved caption, then confirm the publication or scheduling on the official platform. Nothing has been sent automatically.")}</p><textarea readOnly rows={5} value={handoff.p.captions[handoff.k]||""}/><div className="social-actions"><button className="btn" onClick={()=>navigator.clipboard.writeText(handoff.p.captions[handoff.k]||"").then(()=>setNotice(t("Caption copied."))).catch(()=>setError(t("Copy the caption manually.")))}>{t("Copy caption")}</button><a className="btn" href={mediaUrl(handoff.p)} download={handoff.p.media.name}>{t("Download media")}</a><a className="btn btn-primary" href={platforms[handoff.k][2]} target="_blank" rel="noreferrer">{t("Open platform")} <ExternalLink size={15}/></a></div></section></div>}
  </section>;
}
