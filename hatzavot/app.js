// never inside someone else's page (click-jacking)
if(window.top!==window.self){document.documentElement.innerHTML="";throw new Error("framed");}
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
const STAGES=[
 {k:"new",l:"ממתין ל-PV",c:"var(--g1)"},
 {k:"ready",l:"מוכן לקבלן",c:"var(--g3)"},
 {k:"layout",l:"בהצבה",c:"var(--g2)"},
 {k:"approved",l:"מוכן להתקנה",c:"var(--g5)"},
 {k:"scheduled",l:"נקבע ביצוע",c:"var(--g6)"},
 {k:"installed",l:"הותקן",c:"var(--ok)"},
 {k:"done",l:"חזר מהשטח",c:"var(--ok)"},
 {k:"connected",l:"חובר",c:"var(--ok)"},
 {k:"incomplete",l:"חסר בתיק",c:"var(--g4)"},
 {k:"pool",l:"מאגר – טרם שובץ",c:"var(--g1)"}];
const SC=Object.fromEntries(STAGES.map(s=>[s.k,s]));
const CHECK=[["leaks","איטום הגג / נזילות קיימות"],["roofDamage","רעפים או משטח גג שבורים"],["panel","לוח חשמל ראשי תקין"],["grounding","הארקה קיימת ותקינה"],["meter","מיקום מונה / מונה ייצור"],["inverterSpot","מקום להתקנת ממיר"],["cableRoute","תוואי כבילה"],["access","גישה לגג (סולם / פתח)"],["shading","הצללות"]];
const INV=["SolarEdge","SolarEdge היברידי","SolarEdge + NEXIS","GoodWe","Huawei","Sungrow","אחר"];
const ROOF=["רעפים","בטון","איסכורית / פאנל מבודד","סככה","גג + פרגולה","אסבסט","קרקע","מבנה מסחרי","אחר"];
let db=null,assets=null,me=null,canWrite=null,isGuest=false,myNm="";
let rows=[],inbox=[],notifs=[],settings={};
let panel="office",stageF="all",openId=null,busy={};
try{panel=localStorage.getItem("hz_panel")||"";}catch(_){}

const now=()=>Date.now();
// a fault on this device goes to the server (each one once, 20 a session at most), so it is not lost on someone's phone
let errN=0;const errSeen=new Set(),logErr=(m,place)=>{try{const k=place+"|"+String(m).slice(0,120);if(errN>=20||errSeen.has(k)||!window.HZ||!HZ.logError||!role)return;errN++;errSeen.add(k);HZ.logError(m,place,($("ver")||{}).textContent||"");}catch(_){}};
addEventListener("error",e=>logErr((e.error&&e.error.stack)||((e.message||"")+(e.lineno?" @"+e.lineno+":"+e.colno:"")),"window"));
addEventListener("unhandledrejection",e=>{const x=e.reason;if(x&&(x.code==="conflict"||x.code==="permission_denied"))return;logErr((x&&(x.stack||x.message))||String(x),"promise");});
// a save, a file or a message that did not get through: what failed and why, never the content
const why=e=>((e&&e.code)||"")+" "+String(e&&(e.msg||e.message)||e||"").slice(0,200)+(navigator.onLine===false?" (offline)":"");
const fmtD=ts=>{if(!ts)return"";const d=new Date(ts);return d.getDate()+"."+(d.getMonth()+1)+"."+String(d.getFullYear()).slice(2);};
const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const parseIso=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?new Date(+m[1],+m[2]-1,+m[3]):null;};
const fmtIso=s=>{const d=parseIso(s);return d?d.getDate()+"."+(d.getMonth()+1):"";};
const telHref=p=>{let d=String(p||"").replace(/\D/g,"");if(d.startsWith("972"))d="0"+d.slice(3);return d?"tel:"+d:"";};
const mapUrl=r=>{const q=(r.roofGeo||"").trim()||[r.address].filter(Boolean).join(" ");return q?"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(q):"";};
const wazeUrl=r=>{const g=(r.roofGeo||"").match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);return g?"https://waze.com/ul?ll="+g[1]+","+g[2]+"&navigate=yes":(r.address?"https://waze.com/ul?q="+encodeURIComponent(r.address)+"&navigate=yes":"");};
const lays=r=>Array.isArray(r.layouts)?r.layouts:[];
const curLay=r=>{const l=lays(r);return l.length?l[l.length-1]:null;};
// שדרוג: החלטת המשרד גוברת, אחריה הזיהוי מפריוריטי (המשימה), ולבסוף סוג ההזמנה הישן
const isUpg=r=>!!(r&&(r.upgradeManual??r.upgradeAuto??(r.orderType==="upgrade")));
// one place that decides "PV approved" for the whole app: the mark, or the approval file that is in the file, or the approval registered in Priority (pvPri, by the scheduled task).
// pvOff = the office cancelled the mark by hand; it holds until someone marks again or a newer file is attached
const pvFix=r=>{if(r.pvApproved)return r;const f=r.pvFile&&r.pvFile.id?r.pvFile:null,p=r.pvPri&&r.pvPri.ref?r.pvPri:null;
  if(r.pvOff&&!(f&&(f.at||0)>r.pvOff))return r;if(!f&&!p)return r;
  return{...r,pvApproved:true,pvBy:p?"פריוריטי":"הקובץ שבתיק",pvAt:r.pvAt||(p&&p.at)||(f&&f.at)||null,pvRef:r.pvRef||(p?p.ref:"")};};
const UPG_SKIP=["אישור PV","קובץ אישור PV","בחירת אישור PV","מספר מונה","מונה ייצור (כן / לא)"];
const looksUpg=r=>!r.orderType&&r.upgradeManual==null&&r.upgradeAuto==null&&!r.pvApproved&&!r.pvRef&&!r.pvFile&&!r.sentToContractorAt&&/שדרוג|הגבהת|תוספת|הגדלת מערכת|הרחבת מערכת|החלפת (ממיר|פאנל)/.test((r.name||"")+" "+(r.notes||""));
const missing=r=>{const m=[];if(!r.address)m.push("כתובת");if(!r.meterNumber&&!isUpg(r))m.push("מונה");if(!r.inverter)m.push("ממיר");if(!r.soNumber)m.push("מס׳ פריוריטי");if(!(r.entryForm&&r.entryForm.submittedAt))m.push("טופס כניסה");return m;};
const READY_REQ=[["שם לקוח",r=>r.name],["טלפון",r=>r.phone],["כתובת / מיקום",r=>r.address||r.roofGeo],["אישור PV",r=>r.pvApproved],["קובץ אישור PV",r=>r.pvFile&&r.pvFile.id],["מספר מונה",r=>r.meterNumber],["מונה ייצור (כן / לא)",r=>r.hasProdMeter===true||r.hasProdMeter===false],["הספק AC",r=>r.acKw],["סוג ממיר",r=>r.inverter],["מס׳ הזמנה בפריוריטי",r=>r.soNumber],["תמונת גג",r=>(r.roofPhotos||[]).some(p=>p&&p.id)]];
const pvPending=r=>!isUpg(r)&&(r.pvCandidates||[]).filter(c=>c&&c.file).length>1&&!r.pvChoiceAt;
READY_REQ.push(["בחירת אישור PV",r=>!pvPending(r)]);
const OLD_STEPS=[["simReady","בוצעה הצבה"],["simApproved","הצבה אושרה ע״י הלקוח"],["otherCheck","בדיקה אחרת"]];
// a layout that is in the file says it by itself; the marks by hand are for layouts made outside the app. Approved means it was also made
const stepBy=(r,k)=>{const L=curLay(r),ap=!!(L&&L.status==="approved");return k==="simReady"?!!L||!!r.simApproved:k==="simApproved"?ap:false;};
// one answer for the whole app to "did the customer approve the layout": the version in the file, or the mark by hand. A newer version that was not approved yet cancels an older mark
const isAp=r=>{const L=curLay(r);return !!(L&&L.status==="approved")||(!!r.simApproved&&!(L&&(L.at||L.sentAt||0)>(r.simApprovedAt||0)));};
const stepOn=(r,k)=>k==="simApproved"?isAp(r):!!r[k]||stepBy(r,k);
// what the installation board says about this file: by the link, or by the order number
let bIdx=null,bIdxOf=null;
function boardOf(r){let L=[];try{L=installs;}catch(_){}if(bIdxOf!==L){bIdxOf=L;bIdx=new Map();const put=(k,i)=>{if(!k)return;const a=bIdx.get(k);if(!a)bIdx.set(k,[i]);else if(!a.includes(i))a.push(i);};L.forEach(i=>{if(i.clientId)put(i.clientId,i);else [i.soNumber,i.priSo,i.priNotesSo,(i.priSt||{}).so].forEach(x=>put(x,i));});}
  return [...new Set([...(bIdx.get(r.id)||[]),...(r.soNumber&&bIdx.get(r.soNumber)||[])])];}
const boardSt=r=>{const B=boardOf(r);return !B.length?"":B.some(i=>i.status==="inprogress")?"inprogress":B.every(i=>i.status==="done")?"done":B.some(i=>i.date)?"dated":"listed";};
const oldStepsHtml=(r,w,small)=>`<div class="oldsteps${small?" sm":""}" role="group" aria-label="הצבה">${OLD_STEPS.map(([k,l])=>`<button type="button" data-old="${k}" data-cid="${esc(r.id)}" aria-pressed="${stepOn(r,k)}" ${w&&!stepBy(r,k)?"":"disabled"}>${stepOn(r,k)?"✓ ":""}${l}${!small&&r[k+"At"]?" · "+fmtD(r[k+"At"]):""}</button>`).join("")}</div>`;
const MAN_SKIP=["אישור PV","קובץ אישור PV","מס׳ הזמנה בפריוריטי"];
const ADM_OPTS=["לקדם הצבה ללא PV"];
const PV_SKIP=["אישור PV","קובץ אישור PV","בחירת אישור PV"];
const admNoPv=r=>!!(r.adminNote&&r.adminNote.flag==="לקדם הצבה ללא PV");
const isNadav=()=>role==="manager";
const readyMissing=r=>READY_REQ.filter(x=>!x[1](r)&&!(r.manualOk&&MAN_SKIP.includes(x[0]))&&!(admNoPv(r)&&PV_SKIP.includes(x[0]))&&!(isUpg(r)&&UPG_SKIP.includes(x[0]))).map(x=>x[0]);
// ready to be sent for a layout: not when the customer has already approved one, or the work has begun
const isReady=r=>!!(isUpg(r)||r.pvApproved||r.manualOk||admNoPv(r))&&!r.sentToContractorAt&&!isAp(r)&&!["inprogress","done"].includes(boardSt(r))&&!readyMissing(r).length;
async function myName(){try{const ps=me&&me.id&&window.__user?await window.__user.profiles([me.id]):null;return ps&&ps[me.id]&&ps[me.id].name||"";}catch(_){return"";}}
const LAMP='<span class="lamp" title="מוכן להעברה לקבלן" aria-label="מוכן להעברה לקבלן"></span>';
// תיק שנקלט מדוח הרישוי של פריוריטי נשאר במאגר עד שכל חומרי "מוכן לקבלן" קיימים בו (המשימה המתוזמנת משלימה אותם מפריוריטי), או עד שמשבצים אותו בלוח ההתקנות / מעבירים אותו לקבלן
const inPool=r=>{if(!r.importedFrom||r.sentToContractorAt||r.execDate||r.workDoneAt||isAp(r))return false;return !!readyMissing(r).length&&!boardOf(r).length;};
/* פריוריטי בתוך התיק. pri {st,upd} נכתב בכל בוקר מהדוח של כל ההזמנות (pri_status.py), ותאריך החיבור מ"ת.חיבור מונים": בשורה בלוח, או priConn בתיק שאינו בלוח */
// sum {st, conn} נכתב בתיק ע"י השרת (hz_board_client) ומגיע גם לשטח: מקור אחד לתיק ולפאנל
const priOf=r=>(r.sum||{}).st||(r.pri||{}).st||(boardOf(r).map(i=>i.priSt||{}).find(p=>p.st&&p.so===r.soNumber)||{}).st||"";
const connAt=r=>(r.sum||{}).conn||(r.priConn||{}).at||boardOf(r).map(i=>i.meterConnAt||"").sort().pop()||"";
const isConn=r=>priOf(r)==="מחובר"||!!(connAt(r)&&connAt(r)<=iso(new Date())&&((r.board||{}).st||boardSt(r))!=="inprogress");
const isInst=r=>priOf(r)==="סיום התקנה"; // פריוריטי אומר שההתקנה הסתיימה, גם אם הלוח עוד לא
function stage(r){
  if(isConn(r))return"connected";
  if(r.workDoneAt)return"done";
  const B=boardSt(r);
  if(B==="done"||isInst(r))return"installed";
  if(r.execDate||B==="inprogress")return"scheduled";
  if(isAp(r))return B==="dated"?"scheduled":"approved";
  if(r.sentToContractorAt)return"layout";
  if(isUpg(r)||r.pvApproved||r.manualOk||admNoPv(r))return inPool(r)?"pool":"ready";
  return inPool(r)?"pool":"new";
}
const W=()=>canWrite!==false&&!!db;
let role=null,acc=null,allRows=[],accList=[],reqList=[],uNames={},subs=[];
const officeRole=()=>role==="manager"||role==="office"||role==="viewer";
const isOffice=()=>panel==="office"&&officeRole();
const ROLES=[["manager","מנהל – הכל, כולל משתמשים"],["office","משרד – גישה מלאה"],["viewer","משרד – צפייה בלבד"],["field","שטח – פאנל שטח בלבד"],["contractor","קבלן – רק תיקים שהועברו אליו"]];
// the server has already removed everything this user may not see
const DAY=864e5;
// every step is judged on its own: done = green, the next one to handle = orange, the rest = grey
const begun=r=>["inprogress","done"].includes(boardSt(r));
const STEPS=[
 [r=>r.pvApproved||isUpg(r),r=>r.pvApproved?"PV אושר":isUpg(r)?"שדרוג – ללא PV":"ממתין ל-PV"],
 [r=>r.sentToContractorAt||isReady(r)||isAp(r)||begun(r)||isConn(r),()=>"מוכן לקבלן"],
 [r=>r.sentToContractorAt||lays(r).length||isAp(r)||begun(r)||isConn(r),r=>begun(r)||isConn(r)?"הועבר לביצוע":r.sentToContractorAt||lays(r).length?"הועבר להצבה":isAp(r)?"בוצעה הצבה":"בהצבה"],
 [r=>isAp(r)||begun(r)||isConn(r),r=>isAp(r)||!(begun(r)||isConn(r))?"הצבה אושרה":"שלב ההצבה עבר"],
 [r=>r.execDate||["scheduled","installed","connected"].includes(stage(r)),r=>stage(r)==="approved"?"מוכן להתקנה":"נקבע ביצוע"],
 [r=>r.workDoneAt||["installed","connected"].includes(stage(r)),r=>isConn(r)?"חובר"+(connAt(r)?" "+fmtIso(connAt(r)):""):"העבודה הסתיימה"]];
// from the approval on, the step to handle is the installation, even when an early one (PV) is still open
function stepsHtml(r,small){const D=STEPS.map(([f])=>!!f(r)),ap=stage(r)==="approved",nx=ap?4:D.indexOf(false);return `<div class="steps${small?" sm":""}">${STEPS.map(([,l],i)=>`<span class="${D[i]?"ok":i===nx||(ap&&!i)?"now":""}">${D[i]?"✓ ":""}${l(r)}</span>`).join("")}</div>`;}
// של מי העבודה: אותו כלל כמו hz_client_visible בשרת. לשטח השרת כבר שולח רק את שלו; במשרד הפאנל מציג מה שכל אחד מהם רואה
let fWho="חגי";const FWHO=["חגי","ויקי"];
function fieldFor(r,me){const b=r.board||{},con=norm(r.contractor),q=r.docReq||{},ins=b.in||"";
  if(me==="חגי"&&q.at&&!q.off&&!q.doneAt)return true;if(/מוקפא|מבוטלת/.test(priOf(r)))return false;if(me===con||me===norm(r.measurer))return true;
  if(ins?!ins.includes(me):con)return false;
  return["inprogress","dated","done"].includes(b.st)||!!(r.execDate||r.sentToContractorAt||(r.adminNote||{}).flag||r.workRepAt||r.workDoneAt);}
const inField=r=>officeRole()?fieldFor(r,fWho):true;

/* ---------- matching ---------- */
const norm=s=>String(s||"").replace(/["'״׳\-–(),.]/g," ").replace(/\b(משפחת|מושב|קיבוץ|רחוב|רח)\b/g," ").replace(/\s+/g," ").trim();
const toks=s=>norm(s).split(" ").filter(t=>t.length>1);
function score(item,r){
  const a=toks(item.name),b=toks(r.name);
  let n=0;a.forEach(t=>{if(b.some(x=>x===t||(t.length>2&&(x.startsWith(t)||t.startsWith(x)))))n++;});
  let s=a.length?n/Math.max(a.length,Math.min(b.length,3)):0;
  const ta=toks(item.address),tb=toks(r.address);
  if(ta.length&&tb.length&&ta.some(t=>tb.includes(t)))s+=.35;
  const pa=String(item.phone||"").replace(/\D/g,"").slice(-9),pb=String(r.phone||"").replace(/\D/g,"").slice(-9);
  if(pa.length===9&&pa===pb)s+=1;
  if(item.meter&&r.meterNumber&&String(item.meter).trim()===String(r.meterNumber).trim())s+=1;
  return s;
}
const cands=item=>rows.map(r=>({r,s:score(item,r)})).filter(x=>x.s>=.4).sort((x,y)=>y.s-x.s).slice(0,4);
async function assignPv(item,rid){
  const r=rows.find(x=>x.id===rid);if(!r)return;
  const data={pvApproved:true,pvAt:item.date||now(),pvRef:item.ref||r.pvRef||"",pvSource:item.source||"",pvInboxId:item.id};
  if(item.file)data.pvFile=item.file;
  if(item.so&&!r.soNumber)data.soNumber=item.so;
  if(item.ac&&!r.acKw)data.acKw=item.ac;
  const it=inbox.find(x=>x.id===item.id),ops=[{op:"update",path:"clients/"+rid,data:{...data,updatedAt:now()},...(r._v?{ifVersion:r._v}:{})}];
  if(it)ops.push({op:"update",path:"pvInbox/"+item.id,data:{matched:rid,matchedAt:now()},...(it._v?{ifVersion:it._v}:{})});
  let ok=false;try{await db.batch(ops);ok=true;}catch(e){if(!e||e.code!=="conflict")toast("השמירה נכשלה – בדקו את החיבור ונסו שוב");}
  if(ok){
    await notify("pv_"+item.id,{type:"pv",to:"anna",clientId:rid,text:"התקבל אישור PV ל"+(r.name||"לקוח")+" – אפשר להעביר לקבלן להצבה"});
  }
}
let autoBusy=false;const autoN={}; // an automatic match that was not saved is tried 3 times, not for ever
async function autoMatch(){
  if(autoBusy||!W()||!isOffice())return;autoBusy=true;
  try{for(const it of inbox.filter(x=>!x.matched&&!x.dismissed&&!(autoN[x.id]>=3))){
    const c=cands(it);
    if(c.length&&!isUpg(c[0].r)&&c[0].s>=1&&(!c[1]||c[0].s-c[1].s>=.5)){autoN[it.id]=(autoN[it.id]||0)+1;await assignPv(it,c[0].r.id);}
  }}finally{autoBusy=false;}
}
async function notify(id,data){try{await db.collection("notifications").doc(id).set({read:false,sentAt:null,at:now(),...data});}catch(e){logErr(why(e),"notify "+(data&&data.type||""));}}

/* ---------- writes ---------- */
function toast(t,ok){let e=document.getElementById("toastBox");if(!e){e=document.createElement("div");e.id="toastBox";e.setAttribute("role","status");e.style.cssText="position:fixed;bottom:18px;inset-inline:0;margin:auto;width:max-content;max-width:90vw;background:#d32f2f;color:#fff;padding:10px 16px;border-radius:10px;z-index:99;font-weight:700;box-shadow:0 6px 20px rgba(0,0,0,.25)";document.body.appendChild(e);}e.style.background=ok?"#15803d":"#d32f2f";e.textContent=t;e.hidden=false;clearTimeout(e._t);e._t=setTimeout(()=>{e.hidden=true;},4000);}
async function patch(id,data,quiet){
  try{await db.collection("clients").doc(id).update({...data,updatedAt:now()});return true;}
  catch(err){logErr(why(err),"save "+Object.keys(data).slice(0,4).join(","));if(!quiet||err&&err.code==="permission_denied")toast(err&&err.code==="permission_denied"?"אין הרשאה לעדכן את השדה הזה":navigator.onLine===false?"אין קליטה – השינוי לא נשמר. נסו שוב כשהקליטה תחזור":"השמירה נכשלה – בדקו את החיבור ונסו שוב");return false;}
}
async function append(id,field,item){try{await db.doc("clients/"+id).append({[field]:[item],updatedAt:now()});return true;}catch(e){logErr(why(e),"append "+field);toast("השמירה נכשלה – בדקו את החיבור ונסו שוב");return false;}}
const TYPES={"pdf":"application/pdf","jpg":"image/jpeg","jpeg":"image/jpeg","png":"image/png","webp":"image/webp","gif":"image/gif","heic":"image/heic","heif":"image/heif","doc":"application/msword","docx":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","xls":"application/vnd.ms-excel","xlsx":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","dwg":"application/octet-stream","dxf":"application/octet-stream","skp":"application/octet-stream","zip":"application/zip","txt":"text/plain","csv":"text/csv"};
const DOCS=".pdf,image/*,.doc,.docx,.xls,.xlsx,.dwg,.dxf,.skp,.zip,.txt,.csv";
let pickCb=null;
function pick(accept,cb){const p=$("filePick");p.accept=accept;p.value="";pickCb=cb;p.click();}
$("filePick").addEventListener("change",e=>{const f=e.target.files&&e.target.files[0];const cb=pickCb;pickCb=null;if(f&&cb)cb(f);});
async function upload(file,imgOnly){
  const type=TYPES[(file.name.split(".").pop()||"").toLowerCase()]||file.type;
  if(!Object.values(TYPES).includes(type)||(imgOnly&&!/^image\//.test(type)))throw{msg:imgOnly?"אפשר לצרף רק תמונה":"סוג הקובץ לא נתמך. אפשר: PDF, תמונה, Word, Excel, DWG, ZIP"};
  if(file.size>50*1024*1024)throw{msg:"הקובץ גדול מדי (עד 50MB)"};
  let res;try{res=await assets.upload(file,{type});}catch(e){logErr(why(e)+" "+type+" "+Math.round(file.size/1024)+"KB","upload");throw e;}
  return{id:res.id,name:file.name,type:res.type||type,size:res.sizeBytes||file.size,at:now()};
}
async function withBusy(key,fn){busy[key]=true;renderFile();try{await fn();}catch(e){busy[key+"_err"]=(e&&e.msg)||"ההעלאה נכשלה, נסו שוב";}busy[key]=false;renderFile();setTimeout(()=>{delete busy[key+"_err"];},6000);}

/* ---------- header / pipeline ---------- */
// התראות כלליות: לכל משתמש משרד מהרגע שנוצר, וסימון "נקרא" לכל אחד בנפרד (rd_<user id>). to="anna" הוא השם הישן של "המשרד"
const nMine=n=>n.toUserId?!!me&&n.toUserId===me.id:n.to==="anna"||!n.to&&(!n.toRole||[].concat(n.toRole).includes(role));
// "כשהאפליקציה פתוחה": הודעה חדשה בפעמון קופצת מהמסך עצמו. מה שכבר היה בטעינה לא קופץ
let nSeen=null;
function openPush(){const old=nSeen;nSeen=new Set(notifs.map(n=>n.id));if(!old||!role||!HZ.push.open()||bellOff())return;
  notifs.filter(n=>!old.has(n.id)&&nMine(n)&&!nRead(n)&&now()-(n.at||0)<36e5).slice(-4).forEach(n=>HZ.push.show("RayOps",String(n.text||"הודעה חדשה").slice(0,180),n.clientId,n.id).catch(()=>{}));}
const nRead=n=>!!(n.read||me&&n["rd_"+me.id]),bellOff=()=>!!(me&&settings["bellOff_"+me.id]);
function renderPipe(){reqBar();if(isOffice()&&stageF==="comp")stageF="all";
  const cnt={};STAGES.forEach(s=>cnt[s.k]=0);
  rows.forEach(r=>{const s=stage(r);cnt[s]++;if(s!=="pool"&&s!=="connected"&&missing(r).length)cnt.incomplete++;});
  if(!isOffice()){const o=fPick(rows.filter(r=>inField(r))),n=k=>o.filter(r=>fSt(r)===k).length;if(!["done","comp"].includes(stageF))stageF="all";
    $("pipe").innerHTML=`<div class="seg fseg" role="group" aria-label="סינון תיקים">${[["all","לביצוע",n("all")],["comp","נדרשת השלמה",n("comp")],["done","הסתיימו",n("done")]].map(([k,l,c])=>`<button type="button" data-fseg="${k}" aria-pressed="${stageF===k}">${l} (${c})</button>`).join("")}</div>`;
    $("bellN").hidden=true;$("bellBtn").hidden=true;return;}
  $("pipe").innerHTML=STAGES.map(s=>`<button class="pst" type="button" data-stage="${s.k}" style="--c:${s.c}" aria-pressed="${stageF===s.k}"><b>${cnt[s.k]}</b><span>${s.l}</span></button>`).join("")+(()=>{const n=allRows.filter(r=>r.removedAt).length;return n?`<button class="pst" type="button" data-rmlist style="--c:var(--g4)"><b>${n}</b><span>תיקים שהוסרו</span></button>`:"";})();
  const unread=bellOff()?0:notifs.filter(n=>nMine(n)&&!nRead(n)).length;
  $("bellN").hidden=!unread;$("bellN").textContent=unread;
  $("bellBtn").hidden=!isOffice()||bellOff();
}
function renderPanelSwitch(){
  document.querySelectorAll("[data-panel]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.panel===panel));
  $("officeView").hidden=!isOffice();
  document.querySelector(".seg").hidden=!officeRole();
  $("usrBtn").hidden=!(role==="manager"&&isOffice());$("whoBtn").textContent="👤 "+(myNm||"החשבון שלי");
  
  document.querySelectorAll("[data-xs]").forEach(z=>{z.innerHTML=z.dataset.xs.split(",").map(q=>{const[a,l]=q.split(":");return xBtn(a,l);}).join("");});
  $("addBtn").hidden=!(W()&&isOffice());$("pvAddBtn").hidden=!(W()&&isOffice());$("setBtn").hidden=!(W()&&isOffice());
}

/* ---------- office: alerts ---------- */
const telDraft={};document.addEventListener("input",e=>{if((e.target.id||"").startsWith("tel_"))telDraft[e.target.id.slice(4)]=e.target.value;});
// "אתר בפריוריטי": the click is a request. The bot on the central computer answers within minutes;
// a client it cannot identify for certain waits for the sync job. Either one answers in
// phoneLookupDoneAt + phoneLookupError (empty when the number was found and saved) and agentName
const telWait=r=>!!r.phoneLookupAt&&!(r.phoneLookupDoneAt>=r.phoneLookupAt);
const telFindNote=r=>telWait(r)?(now()-r.phoneLookupAt<15*60e3?" · מאתר בפריוריטי, בדרך כלל תוך כמה דקות":" · לא אותר מיד, ייבדק בסבב הקרוב (8:39, 13:39, 19:39 בימים א׳–ה׳)"):r.phoneLookupDoneAt&&r.phoneLookupError?` · ${r.phoneLookupError} – ${r.agentName?`לפנות לסוכן ${r.agentName} שישיג את המספר`:"לפנות לסוכן שישיג את המספר (שם הסוכן לא רשום בהזמנה)"}`:"";
const telFindBtn=r=>`<button class="btn sm blue" type="button" data-telfind="${esc(r.id)}" ${telWait(r)?"disabled":""}>${telWait(r)?"✓ בטיפול":r.phoneLookupDoneAt&&r.phoneLookupError?"לאתר שוב בפריוריטי":"אתר בפריוריטי"}</button>`;
let alertsOpen=false;try{alertsOpen=localStorage.getItem("hz_alertsOpen")==="1";}catch(_){}
const ALERT_MIN=3;
function renderAlerts(){
  {const a=document.activeElement;if(a&&a.classList.contains("telin"))return;} // do not redraw under someone who is typing a number
  const A=[];
  rows.filter(r=>r.contactReqAt&&!telHref(r.phone)).sort((a,b)=>b.contactReqAt-a.contactReqAt).forEach(r=>A.push({r,c:"var(--bad)",t:`${r.contactReqByName||"השטח"} מבקש פרטי קשר – ${r.name}`,s:`${r.address||""} · חסר מספר נייד של הלקוח · התבקש ${fmtD(r.contactReqAt)}${telFindNote(r)}`,b:`${W()?`${telFindBtn(r)}<input class="telin" id="tel_${esc(r.id)}" type="tel" dir="ltr" inputmode="tel" placeholder="05X-XXXXXXX" aria-label="מספר נייד של ${esc(r.name)}" value="${esc(telDraft[r.id]||"")}"><button class="btn sm primary" type="button" data-telsave="${esc(r.id)}">שמירת המספר</button>`:""}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`}));
  rows.filter(r=>r.meterAsk&&r.meterAsk.at&&!r.meterAsk.doneAt).sort((a,b)=>b.meterAsk.at-a.meterAsk.at).forEach(r=>{const m=r.meterAsk;A.push({r,c:"var(--bad)",t:`מונה שונה באתר – ${r.name}`,s:`באתר ${m.site} · בהזמנה ${m.order||r.meterNumber||"אין"} · ${m.byName||"השטח"} ${fmtD(m.at)}`,b:`${W()?`<button class="btn sm primary" type="button" data-meterfix="site" data-cid="${esc(r.id)}">המונה באתר נכון – לעדכן בתיק</button><button class="btn sm" type="button" data-meterfix="order" data-cid="${esc(r.id)}">המונה שבהזמנה נכון</button>`:""}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`});});
  rows.filter(r=>repAt(r)&&finState(r)==="wait").sort((a,b)=>b.finAsk.at-a.finAsk.at).forEach(r=>A.push({r,c:"var(--g3)",t:`בקשה לסיום בלי השלמה – ${r.name}`,s:`${r.finAsk.byName||"השטח"} ${fmtD(r.finAsk.at)}: "${r.finAsk.reason}" · חסר: ${compMissing(r).map(x=>x[0]).join(", ")}`,b:`${canFin()?`<button class="btn sm ok" type="button" data-finok="${esc(r.id)}">אישור הסיום</button><button class="btn sm danger" type="button" data-finno="${esc(r.id)}">לא, להשלים</button>`:'<span class="hint">האישור של אנה</span>'}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`}));
  notifs.filter(n=>n.type==="waItem"&&n.item&&!n.doneAt).sort((a,b)=>b.at-a.at).forEach(n=>A.push({c:"var(--g4)",t:`${n.item.k==="layout"?"הצבה מאושרת":"תעודת ציוד"} מהקבוצה בלי תיק – ${n.who||"שם לא ברור"}`,s:n.text,b:W()?`<button class="btn sm primary" type="button" data-waas="${esc(n.id)}">שיוך לתיק</button>`:""}));
  {const G=priGaps(),n=Object.values(G).reduce((s,x)=>s+x.length,0);if(n)A.push({c:"var(--bad)",t:`${n} פערים בין האפליקציה לפריוריטי`,s:PG.filter(([k])=>G[k]).map(([k,l])=>`${l}: ${G[k].length}`).join(" · "),b:'<button class="btn sm primary" type="button" data-prigaps>לרשימה</button>'});}
  dupList().forEach(([a,b,w])=>A.push({c:"var(--bad)",t:`אולי כפילות בלוח – ${a.name}`,s:`${w} · ${a.name}: ${[a.date?fmtIso(a.date):"בלי תאריך",iKw(a)&&iKw(a)+" קו״ט"].filter(Boolean).join(", ")} | ${b.name}: ${[b.date?fmtIso(b.date):"בלי תאריך",iKw(b)&&iKw(b)+" קו״ט"].filter(Boolean).join(", ")}`,b:W()?`<button class="btn sm primary" type="button" data-dupyes="${esc(a.id)}|${esc(b.id)}">אותה התקנה – לאחד</button><button class="btn sm" type="button" data-dupno="${esc(a.id)}|${esc(b.id)}">לא, שתי התקנות</button><button class="btn sm" type="button" data-inst="${esc(a.id)}">פתיחה</button>`:""}));
  rows.filter(r=>picks(r).length&&!doneAt(r)).forEach(r=>{const i=pkOpen(r);if(i.length)A.push({r,c:"var(--bad)",t:`ציוד לא תואם – ${r.name}`,s:i.join(" · "),b:`${W()?`<button class="btn sm" type="button" data-pkok="${esc(r.id)}">בדקתי, תקין</button>`:""}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`});});
  rows.filter(r=>r.fieldDate&&!doneAt(r)&&["none","many"].includes(r.fieldDateBoard)&&!boardOf(r).some(i=>i.date===r.fieldDate)&&r.execDate===r.fieldDate).forEach(r=>A.push({r,c:"var(--g2)",t:`${r.fieldDateBy||"השטח"} נכנס ב-${fmtIso(r.fieldDate)} – ${r.name}`,s:r.fieldDateBoard==="many"?"יש כמה התקנות בלוח לתיק הזה, צריך לבחור לאיזו לרשום את התאריך":boardOf(r).length?"ההתקנה שבלוח כבר מסומנת כהסתיימה, ולכן התאריך לא נרשם בה":"ההזמנה עוד לא בלוח ההתקנות",b:`${W()?`<button class="btn sm primary" type="button" data-fileinst="${esc(r.id)}">${boardOf(r).length?"פתיחת ההתקנה":"שיבוץ בלוח"}</button>`:""}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`}));
  rows.filter(doneAt).sort((a,b)=>doneAt(b)-doneAt(a)).forEach(r=>{const p=priState(r);if(p.k==="ok")return;A.push({r,c:p.k==="none"||p.k==="err"?"var(--bad)":p.k==="wait"?"var(--g2)":"var(--ok)",t:`${p.t} – ${r.name}`,s:p.s,b:`${priBtn(r,p)}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`});});
  rows.filter(r=>stage(r)==="ready"&&!isReady(r)).forEach(r=>{const m=readyMissing(r),ok=!m.length;
    A.push({r,c:ok?"var(--ok)":"var(--g3)",lamp:ok,t:ok?`מוכן להעברה לקבלן – ${r.name}${admNoPv(r)?" (מנהל: לקדם הצבה ללא PV)":r.manualOk?" (אישור ידני)":""}`:pvPending(r)?`נדרשת בחירת אישור PV – ${r.name}`:(isUpg(r)?`הזמנת שדרוג – ${r.name}`:`PV מאושר – ${r.name}`),s:ok?`${r.address||""} · כל השדות והחומרים בתיק. ההעברה לקבלן ידנית – רק אנה או נדב`:`${r.address||""} · חסר להעברה לקבלן: ${m.join(", ")}`,mid:(ok?whenBtns(r):"")+oldStepsHtml(r,W(),true),b:`${ok?`<button class="btn sm primary" type="button" data-send="${esc(r.id)}" ${W()?"":"disabled"}>העברה לקבלן</button>`:""}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button>`});});
  {const un=inbox.filter(i=>!i.matched&&!i.dismissed&&!i.assignedTo);if(un.length)A.push({c:"var(--g4)",t:`${un.length} הזמנות PV בלי תיק ובלי מודד`,s:"מקבוצת Pv – לבחור למי לשלוח מדידה, לשייך לתיק או לפתוח תיק",b:`<button class="btn sm blue" type="button" data-goinbox>לרשימה</button>`});}
  rows.filter(looksUpg).forEach(r=>A.push({r,c:"var(--g4)",t:`האם זו הזמנת שדרוג? – ${r.name}`,s:`${r.address||""} · בשדרוג לא נדרשים PV ומספר מונה`,b:W()?`<button class="btn sm primary" type="button" data-upg="upgrade" data-cid="${esc(r.id)}">כן, שדרוג</button><button class="btn sm" type="button" data-upg="new" data-cid="${esc(r.id)}">לא, התקנה חדשה</button>`:""}));
  {const cq=notifs.filter(n=>n.to==="natali"&&!n.sentAt);if(cq.length)A.push({c:"var(--g6)",t:`${cq.length} אישורי קונסטרוקטור לנטלי ממתינים`,s:"שליחת המיילים מושהית עד אישור נדב",b:""});}
  const out=notifs.filter(n=>n.to==="amit"&&!n.sentAt);
  if(out.length)A.push({c:"var(--g6)",t:`${out.length} עדכונים לעמית ממתינים`,s:"שליחת המיילים מושהית עד אישור נדב",b:""});
  lastA=A;$("alertSum").textContent=A.length?A.length+" פריטים":"";
  const tg=$("alertToggle");tg.hidden=A.length<=ALERT_MIN;tg.textContent=alertsOpen?"צמצום ▴":`הרחבה (${A.length}) ▾`;tg.setAttribute("aria-expanded",alertsOpen);
  const AV=alertsOpen?A:A.slice(0,ALERT_MIN);
  $("alerts").innerHTML=A.length?AV.map(a=>`<div class="alert" style="--c:${a.c}"><div class="t"><b>${a.lamp?LAMP:""}${esc(a.t)}</b><span>${esc(a.s)}</span></div>${a.mid?`<div class="amid">${a.mid}</div>`:""}${a.b}</div>`).join("")+(!alertsOpen&&A.length>ALERT_MIN?`<button class="btn sm" type="button" data-alertmore style="justify-self:start">ועוד ${A.length-ALERT_MIN} פריטים – הצגת הכל</button>`:""):`<div class="empty">אין כרגע פריטים שדורשים טיפול.</div>`;
}
/* ---------- office: מוכן להתקנה – הלקוח אישר הצבה: בוחרים קבלן ומשבצים בלוח ההתקנות ---------- */
const instNames=(...x)=>[...new Set([...x,"חגי","ויקי",...String(settings.contractors||"").split(",").map(y=>y.trim()),...installs.map(i=>String(i.installer||"").trim())].filter(Boolean))];
const conSel=r=>{const c=String(r.contractor||(boardOf(r)[0]||{}).installer||"").trim();return `<label class="apc">קבלן<select data-apcon="${esc(r.id)}" ${W()?"":"disabled"}><option value="">לבחור קבלן</option>${instNames(c).map(n=>`<option ${n===c?"selected":""}>${esc(n)}</option>`).join("")}</select></label>`;};
const instBtn=r=>{const B=boardOf(r);return W()||B.length?`<button class="btn sm primary" type="button" data-fileinst="${esc(r.id)}">${B.length?"פרטי ההתקנה בלוח":"+ שיבוץ בלוח ההתקנות"}</button>`:"";};
function renderAppr(){
  if(document.activeElement&&document.activeElement.dataset.apcon)return;
  const R=rows.filter(r=>stage(r)==="approved").sort((a,b)=>apAt(a)-apAt(b));$("apprH").hidden=$("apprList").hidden=!R.length;
  $("apprSum").textContent=R.length===1?"תיק אחד":R.length+" תיקים";
  lastR=R;$("apprList").innerHTML=R.map(r=>{const B=boardOf(r)[0],bad=[!r.pvApproved&&!isUpg(r)?"אין אישור PV בתיק":"",!r.soNumber?"חסר מספר הזמנה":""].filter(Boolean);return `<div class="alert rdyrow" style="--c:var(--g5)"><div class="t"><b>${esc(r.name)}</b><span>${esc(r.address||"")}${r.soNumber?" · "+esc(r.soNumber):""}${apAt(r)?" · הצבה אושרה "+fmtD(apAt(r)):""}${B?" · בלוח: "+esc((ISC[B.status]||ISC.planned).l)+", בלי תאריך":""}${bad.length?` · <b style="color:var(--bad);display:inline">${bad.join(", ")}</b>`:""}</span></div><div class="amid">${conSel(r)}</div>${instBtn(r)}<button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button></div>`;}).join("");
}
const apAt=r=>{const L=curLay(r);return(L&&L.status==="approved"&&L.approvedAt)||r.simApprovedAt||0;};
async function setCon(el){const id=el.dataset.apcon,v=el.value,r=rows.find(x=>x.id===id);if(!r||!W())return;const prev=r.contractor||"";el.blur();
  const B=boardOf(r).filter(i=>!String(i.installer||"").trim());r.contractor=v;
  try{await HZ.batch([{op:"update",path:"clients/"+id,data:{contractor:v,updatedAt:now()}},...(v?B.map(i=>({op:"update",path:"installs/"+i.id,data:{installer:v,updatedAt:now()}})):[])]);toast(v?`הקבלן ${v} נקבע ל${r.name}`:"בחירת הקבלן בוטלה",true);}
  catch(_){const c=rows.find(x=>x.id===id);if(c)c.contractor=prev;toast("השמירה נכשלה – בדקו את החיבור ונסו שוב");}
  renderAppr();if(openId===id&&!sheetFocused())renderFile();}
/* ---------- office: מוכן למסירה – בחירה מרובה והעברה מרוכזת לקבלן ---------- */
const readySel=new Set(),inboxSel=new Set();
const WHEN_ERR="לא סומן מועד התקנה (מידית / עתידית)";
// צמצום הרשימה ותצוגת שורות / פאנלים – נשמר במכשיר של כל משתמש
let readyOpen=true,readyView="rows";try{readyOpen=localStorage.getItem("hz_readyOpen")!=="0";if(localStorage.getItem("hz_readyView")==="cards")readyView="cards";}catch(_){}
function renderReady(){
  {const a=document.activeElement;if(a&&a.id==="rCon")return;}
  const R=rows.filter(isReady).sort((a,b)=>(+b.order||0)-(+a.order||0)),w=W();
  [...readySel].forEach(id=>{if(!R.some(r=>r.id===id))readySel.delete(id);});
  $("readySum").textContent=R.length?R.length+" תיקים"+(R.some(isBackup)?" · הזמנות גיבוי: "+R.filter(isBackup).length:"")+(!readyOpen&&readySel.size?" · "+readySel.size+" נבחרו":""):"";
  $("readyCtl").hidden=!R.length;$("readyViews").hidden=!readyOpen;
  document.querySelectorAll("[data-rview]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.rview===readyView));
  {const tg=$("readyToggle");tg.textContent=readyOpen?"צמצום ▴":`הרחבה (${R.length}) ▾`;tg.setAttribute("aria-expanded",readyOpen);}
  $("readyList").className="alerts "+(readyView==="cards"?"rcards":"rrows");$("readyList").hidden=!!R.length&&!readyOpen;
  const n=readySel.size,cs=[...new Set(String(settings.contractors||"").split(",").map(x=>x.trim()).filter(Boolean))];
  $("readyBar").hidden=!R.length||!w||!readyOpen;
  $("readyBar").innerHTML=`<label class="ck"><input type="checkbox" data-rsall ${R.length&&n===R.length?"checked":""}> בחירת הכל</label><span class="hint">${n?n+" נבחרו":"לסמן תיקים להעברה"}</span><label class="f inl">קבלן<input id="rCon" list="rConL" placeholder="${esc(cs.join(", ")||"שם הקבלן")}" value="${esc(rConDraft)}"></label><datalist id="rConL">${cs.map(c=>`<option value="${esc(c)}">`).join("")}</datalist><button class="btn sm primary" type="button" data-rsend ${n?"":"disabled"}>העברה לקבלן${n?" ("+n+")":""}</button>`;
  $("readyList").innerHTML=R.length?R.map(r=>`<div class="alert rdyrow ${readySel.has(r.id)?"sel":""} ${isBackup(r)?"bk":""}" style="--c:var(--ok)">${backupBtn(r)}${w?`<input type="checkbox" class="rck" data-rsel="${esc(r.id)}" ${readySel.has(r.id)?"checked":""} aria-label="בחירת ${esc(r.name)}">`:""}<div class="t"><b>${LAMP}${esc(r.name)}${admNoPv(r)?" (מנהל: לקדם הצבה ללא PV)":r.manualOk?" (אישור ידני)":""} ${upgBtn("c",r,true)}</b><span>${esc(r.address||"")}${r.soNumber?" · "+esc(r.soNumber):""}${r.contractor?" · קבלן: "+esc(r.contractor):""}${String(r.agentName||"").trim()?" · סוכן: "+esc(String(r.agentName).trim()):""}${r.installWhen?"":` · <b style="color:var(--bad);display:inline">${WHEN_ERR}</b>`}</span></div><div class="amid">${whenBtns(r)}${oldStepsHtml(r,w,true)}</div><button class="btn sm" type="button" data-send="${esc(r.id)}" ${w?"":"disabled"}>העברה לקבלן</button><button class="btn sm" type="button" data-open="${esc(r.id)}">תיק</button></div>`).join(""):`<div class="empty">אין כרגע תיקים מוכנים למסירה.</div>`;
}
let rConDraft="";document.addEventListener("input",e=>{if(e.target.id==="rCon")rConDraft=e.target.value;});
let lastSend=null,lastPri=null;
async function undoBulk(kind){const L=kind==="send"?lastSend:lastPri;if(!L||!L.length)return;
  const ops=L.map(x=>({op:"update",path:(kind==="send"?"clients/":"pvInbox/")+x.id,data:x.prev}));
  try{for(let i=0;i<ops.length;i+=50)await db.batch(ops.slice(i,i+50));if(kind==="send")lastSend=null;else lastPri=null;closeMini();say2(kind==="send"?"ההעברה לקבלן בוטלה":"הבקשה לשיוך בוטלה");}
  catch(_){toast("הביטול נכשל – בדקו את החיבור ונסו שוב");}}
async function sendReady(ids,con){
  const nm=await myName(),ok=[],bad=[],ops=[];
  for(const id of ids){const r=rows.find(x=>x.id===id);if(!r)continue;
    if(!r.installWhen){bad.push(r);continue;}
    ok.push(r);ops.push({op:"update",path:"clients/"+id,data:{...(isUpg(r)&&r.orderType!=="upgrade"?{orderType:"upgrade"}:{}),sentToContractorAt:now(),sentToContractorBy:me&&me.id||null,sentToContractorByName:nm,contractor:con||r.contractor||"",updatedAt:now()}});}
  let fail=false;for(let i=0;i<ops.length;i+=50){try{await db.batch(ops.slice(i,i+50));}catch(_){fail=true;}}
  ok.forEach(r=>readySel.delete(r.id));
  lastSend=fail?null:ok.map(r=>({id:r.id,prev:{sentToContractorAt:r.sentToContractorAt||null,sentToContractorBy:r.sentToContractorBy||null,sentToContractorByName:r.sentToContractorByName||"",contractor:r.contractor||""}}));
  mini(`<div class="shead"><h2>העברה לקבלן</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
    ${fail?`<p style="color:var(--bad)"><b>השמירה נכשלה</b> – בדקו את החיבור ונסו שוב.</p>`:ok.length?`<p style="color:var(--ok)"><b>הועברו ${ok.length}:</b> ${esc(ok.map(r=>r.name).join(", "))}${con?" · קבלן "+esc(con):""}</p>`:""}
    ${bad.length?`<p style="color:var(--bad)"><b>לא הועברו ${bad.length} – ${WHEN_ERR}:</b></p><ul>${bad.map(r=>`<li>${esc(r.name)} <button class="btn sm" type="button" data-open="${esc(r.id)}" data-closemini>תיק</button></li>`).join("")}</ul><p class="hint">לסמן "התקנה מידית" או "התקנה עתידית" ולהעביר שוב.</p>`:""}
    <p class="hint">הסימון רק מתעד שהתיק הועבר. האפליקציה לא שולחת לקבלן כלום.</p>${lastSend&&lastSend.length?`<div class="actions"><button class="btn sm" type="button" data-undosend>ביטול ההעברה (${lastSend.length})</button><span></span></div>`:""}`,bad.length?"var(--bad)":"var(--ok)");
  await HZ.pull().catch(()=>{});
}
/* ---------- office: PV orders without a file (קבוצת Pv) ---------- */
// "שייך אוטומטית לפריוריטי": הבקשה נרשמת בהזמנה (priLookupAt). הסנכרון מחפש את ההזמנה בפריוריטי, ממלא so,
// פותח תיק (כמו "פתיחת תיק") ומשלים ממנו את הנתונים; תיק שכל הנתונים בו עובר לבד ל"מוכן למסירה".
// תשובה: priLookupDoneAt, ו-priLookupError כשלא נמצאה הזמנה ודאית
const priLookWait=i=>!!i.priLookupAt&&!(i.priLookupDoneAt>=i.priLookupAt);
const priLookTag=i=>priLookWait(i)?`<span class="tag">⏳ ממתין לשיוך בפריוריטי (${fmtD(i.priLookupAt)}) · בסבב הקרוב</span>`:i.priLookupDoneAt&&i.priLookupError?`<span class="tag miss">פריוריטי: ${esc(i.priLookupError)} (${fmtD(i.priLookupDoneAt)})</span>`:"";
async function autoPri(ids){
  const sel=ids.map(id=>inbox.find(x=>x.id===id)).filter(Boolean),has=sel.filter(i=>i.so),wait=sel.filter(i=>!i.so&&priLookWait(i)),go=sel.filter(i=>!i.so&&!priLookWait(i));
  let fail=false;const ops=go.map(i=>({op:"update",path:"pvInbox/"+i.id,data:{priLookupAt:now(),priLookupBy:me&&me.id||null,autoFile:true}}));
  for(let k=0;k<ops.length;k+=50){try{await db.batch(ops.slice(k,k+50));}catch(_){fail=true;}}
  if(!fail)go.forEach(i=>inboxSel.delete(i.id));has.forEach(i=>inboxSel.delete(i.id));
  lastPri=fail?null:go.map(i=>({id:i.id,prev:{priLookupAt:i.priLookupAt||null,priLookupBy:i.priLookupBy||null,autoFile:i.autoFile||null}}));
  mini(`<div class="shead"><h2>שיוך אוטומטי לפריוריטי</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
    ${has.length?`<p style="color:var(--g3)"><b>${has.length>1?"הזמנות כבר משויכות":"ההזמנה כבר משויכת"} – לא נדרש:</b> ${esc(has.map(i=>(i.name||"")+" ("+i.so+")").join(", "))}</p>`:""}
    ${wait.length?`<p class="hint"><b>כבר ממתינות לשיוך:</b> ${esc(wait.map(i=>i.name).join(", "))}</p>`:""}
    ${fail?`<p style="color:var(--bad)"><b>השמירה נכשלה</b> – בדקו את החיבור ונסו שוב.</p>`:go.length?`<p style="color:var(--ok)"><b>${go.length} נשלחו לשיוך:</b> ${esc(go.map(i=>i.name).join(", "))}</p><p class="hint">החיפוש בפריוריטי מתבצע בסבב הסנכרון הקרוב (8:39, 13:39, 19:39 בימים א׳–ה׳). כשתימצא הזמנה ודאית ייפתח לה תיק עם מספר ההזמנה, והנתונים יושלמו מפריוריטי. תיק שכל הנתונים בו קיימים יופיע ב"מוכן למסירה".</p><div class="actions"><button class="btn sm" type="button" data-undopri>ביטול הבקשה (${go.length})</button><span></span></div>`:""}`,"var(--g4)");
}
let itab="new";
const measurers=()=>String(settings.measurers||"חגי").split(",").map(x=>x.trim()).filter(Boolean).map(x=>{const [n,ph]=x.split(":").map(y=>(y||"").trim());return{name:n,phone:ph||""};});
let waOther={};
const waUrl=(ph,txt)=>(matchMedia("(pointer:fine)").matches?"https://web.whatsapp.com/send?phone="+ph+"&text=":"https://wa.me/"+ph+"?text=")+encodeURIComponent(txt);
const waPhone=p=>{let d=String(p||"").replace(/\D/g,"");if(d.startsWith("0"))d="972"+d.slice(1);return d;};
function waMsg(i){const nm=i.assignedTo&&!/\d/.test(i.assignedTo)?" "+i.assignedTo:"";return `היי${nm}, נא לתאם מדידה ללקוח:\n${i.name||""}${i.address?" – "+i.address:""}${i.phone?"\nטלפון: "+i.phone:""}${i.ref?"\nמספר PV: "+i.ref:""}${i.ac?"\nהספק: "+i.ac+" AC":""}\nתודה, אנה – מאורות`;}
function renderInbox(){
  const all=inbox.filter(i=>!i.matched&&!i.dismissed).sort((a,b)=>(b.date||b.at||0)-(a.date||a.at||0));
  const iw=qWords(),vis=iw.length?all.filter(i=>hasAll(hayInbox(i),iw)):all.filter(i=>itab==="sent"?!!i.assignedTo:!i.assignedTo);
  lastI=vis;$("inboxSum").textContent=all.length?`${all.filter(i=>!i.assignedTo).length} ממתינות · ${all.filter(i=>i.assignedTo).length} נשלחו`:"";
  [...inboxSel].forEach(id=>{if(!all.some(i=>i.id===id))inboxSel.delete(id);});
  {const n=inboxSel.size,vn=vis.filter(i=>inboxSel.has(i.id)).length;$("inboxBar").hidden=!vis.length||!W();
   $("inboxBar").innerHTML=`<label class="ck"><input type="checkbox" data-isall ${vis.length&&vn===vis.length?"checked":""}> בחירת הכל ברשימה</label><span class="hint">${n?n+" נבחרו":"לסמן הזמנות לשיוך"}</span><button class="btn sm blue" type="button" data-autopri ${n?"":"disabled"}>שייך אוטומטית לפריוריטי${n?" ("+n+")":""}</button>`;}
  document.querySelectorAll("[data-itab]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.itab===itab));
  const M=measurers(),w=W();
  $("inboxList").innerHTML=vis.length?vis.map(i=>{
    const who=M.find(m=>m.name===i.assignedTo),ph=waPhone(i.assignedPhone||(who&&who.phone));
    const wa=ph?waUrl(ph,waMsg(i)):"";const oth=waOther[i.id]||(i.assignedTo&&!who);
    return `<div class="alert ${inboxSel.has(i.id)?"sel":""}" id="ib_${esc(i.id)}" style="--c:${i.assignedTo?"var(--g6)":"var(--g4)"}">${w?`<input type="checkbox" class="rck" data-isel="${esc(i.id)}" ${inboxSel.has(i.id)?"checked":""} aria-label="בחירת ${esc(i.name||"")}">`:""}<div class="t"><b>${esc(i.name||"ללא שם")}${i.address?" · "+esc(i.address):""}</b><span>${i.ref?"PV "+esc(i.ref)+" · ":""}${i.ac?esc(i.ac)+" AC · ":""}${i.phone?(telHref(i.phone)?`<a href="${telHref(i.phone)}" dir="ltr">${esc(i.phone)}</a>`:esc(i.phone))+" · ":""}${fmtD(i.date||i.at)}${i.assignedTo?` · נשלח למדידה אצל ${esc(i.assignedTo)} ${fmtD(i.assignedAt)}${i.waAt?" · וואטסאפ נפתח "+fmtD(i.waAt):""}`:""}</span>${i.so||priLookTag(i)?`<span class="itags">${i.so?`<span class="tag ok">פריוריטי: ${esc(i.so)}</span>`:""}${priLookTag(i)}</span>`:""}</div>
      <div class="ibx">${w?`<select data-assignto="${esc(i.id)}" aria-label="למי נשלח לבצע מדידה"><option value="">למי לשלוח מדידה?</option>${M.map(m=>`<option ${m.name===i.assignedTo?"selected":""}>${esc(m.name)}</option>`).join("")}<option value="__other" ${oth?"selected":""}>✎ נייד אחר…</option></select>${oth?`<input type="tel" dir="ltr" inputmode="tel" id="wn_${esc(i.id)}" placeholder="מספר נייד 05X" value="${esc(i.assignedTo&&!who?(i.assignedPhone||""):"")}" style="width:9.5em"><input id="wnn_${esc(i.id)}" placeholder="שם (לא חובה)" value="${esc(i.assignedTo&&!who&&!/\d/.test(i.assignedTo)?i.assignedTo:"")}" style="width:8em"><button class="btn sm" type="button" data-waset="${esc(i.id)}">שמירה</button>`:""}`:""}
      ${wa?`<a class="btn sm ok" href="${esc(wa)}" target="_blank" rel="noopener" data-wa="${esc(i.id)}">וואטסאפ ל${esc(i.assignedTo)}</a>`:(i.assignedTo&&w?`<span class="hint">אין טלפון ל${esc(i.assignedTo)} – להוסיף בהגדרות</span>`:"")}
      ${i.file&&i.file.id?`<button class="btn sm" type="button" ${bidAttr(i.file,"אישור PV")}>צפייה באישור</button>`:""}${w?`<button class="btn sm blue" type="button" data-newfile="${esc(i.id)}">פתיחת תיק</button><button class="btn sm" type="button" data-match="${esc(i.id)}">שיוך לתיק קיים</button><button class="btn sm" type="button" data-dismiss="${esc(i.id)}" title="לא רלוונטי להצבות">הסתרה</button>`:""}</div></div>`;}).join(""):`<div class="empty">${iw.length?"אין הזמנת PV שמתאימה לחיפוש.":itab==="sent"?"אין הזמנות שנשלחו למדידה.":"אין הזמנות PV ממתינות."}</div>`;
}

/* ---------- office: installation board (לוח התקנות) ---------- */
const IST=[["planned","מתוכנן","#64748b"],["ready","מוכנות כספית / הוזמן ציוד","#f08a00"],["approved","מאושרת לביצוע","#1d6fe0"],["inprogress","בתהליך התקנה","#8b3fd9"],["done","התקנה הסתיימה","#16a34a"],["nofunding","אין מימון","#d32f2f"]];
const ISC=Object.fromEntries(IST.map(x=>[x[0],{l:x[1],c:x[2]}]));
let installs=[],instAll=[],bMonth=null;
const ym=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
const MONTHS=["ינואר","פברואר","מרץ","אפריל","מאי","יוני","יולי","אוגוסט","ספטמבר","אוקטובר","נובמבר","דצמבר"];
const inMonth=(i,m)=>(i.date&&i.date.slice(0,7)===m)||(!i.date&&i.month===m);
// סוג אתר: מה שנבחר בהתקנה, ואם לא נבחר – לפי סוג הגג בתיק המקושר
const SITE=["ביתי","מסחרי","חקלאי"],SITE_C={"ביתי":"#1d6fe0","מסחרי":"#f08a00","חקלאי":"#16a34a"};
// אופי הפרויקט (סוג המבנה) – מהשדה structure, ואם ריק – מ"סוג מבנה" שנקלט מפריוריטי בהערות, או מסוג הגג
const STRUCT=["בית","סככה","מחסן","חממה","לול","רפת","אורווה","מבנה חקלאי","מבנה מסחרי","מבנה ציבורי","מבנה תעשייתי","קרקע","אגרו סולארי","אחר"];
const projOf=r=>{if(!r)return"";if(r.structure)return String(r.structure);const m=String(r.notes||"").match(/סוג מבנה:\s*([^|\n]+)/);let v=m?m[1].trim():"";if(v)return v.split(/\.\s/)[0].trim();return({"סככה":"סככה","מבנה מסחרי":"מבנה מסחרי","קרקע":"קרקע"})[r.roof]||"";};
// ביתי רק על גג בית מגורים. כל מבנה אחר (מחסן, סככה, לול, חממה, קרקע...) – חקלאי או מסחרי. המשרד יכול לקבוע ידנית (siteClass).
const NOT_HOME=/מחסן|סככ|(^|[\s,(\-–/])לול|רפת|חממ|אורוו|מסחר|עסק|מפעל|תעשי|חקלא|ציבור|קרקע|חלקה|אגרו|פרגול|חני/;
const AGRI=/סככ|(^|[\s,(\-–/])לול|רפת|חממ|אורוו|חקלא|קרקע|אגרו|(^|\s)דיר(\s|$)/,BIZ=/מסחר|עסק|מפעל|תעשי|ציבור/;
const clsOf=r=>{if(!r)return{v:"",auto:false};if(r.siteClass)return{v:r.siteClass,auto:false};const p=projOf(r);if(!p)return{v:"",auto:true};
  const home=/^בית(\s|$|[+\-–])/.test(p)&&!NOT_HOME.test(p)&&!NOT_HOME.test(String(r.roofLocation||""))&&!["סככה","מבנה מסחרי","קרקע"].includes(r.roof);
  const agri=AGRI.test(p)||/חלקה/.test(p)||(!BIZ.test(p)&&(AGRI.test(String(r.roofLocation||""))||["סככה","קרקע"].includes(r.roof)));
  return{v:home?"ביתי":agri?"חקלאי":"מסחרי",auto:true};};
// תג ליד השם: בלי כפילות – "ביתי" במקום "בית · ביתי", "מסחרי + אגירה" במקום "מסחרי + אגירה · מסחרי"
const clsLabel=r=>{const p=projOf(r),c=clsOf(r).v;if(!p)return c;if(!c)return p;
  if(c==="ביתי"&&/^בית/.test(p))return "ביתי"+p.replace(/^בית(\s*מגורים)?/,"");
  if(c==="מסחרי"&&/^מסחרי/.test(p))return p;return p+" · "+c;};
const clsBadge=r=>{const t=clsLabel(r),c=clsOf(r).v;if(!t)return"";return `<span class="ptype ${c==="ביתי"?"home":c==="חקלאי"?"agri":c?"biz":""}" title="${esc(["אופי הפרויקט: "+(projOf(r)||"לא ידוע"),c].filter(Boolean).join(" · "))}">${esc(t)}</span>`;};
// שם הסוכן מפריוריטי, ליד שם הלקוח – בפאנל המשרד בלבד. ריק = לא מוצג
const agentTag=r=>{const a=isOffice()?String(r&&r.agentName||"").trim():"";return a?` <span class="ptype agent" title="שם הסוכן בפריוריטי">סוכן: ${esc(a)}</span>`:"";};
// דגל "הזמנת גיבוי" – המשרד מסמן ומבטל בלחיצה; לא מוצג בשטח
const isBackup=r=>!!(r&&r.backupOrder&&r.backupOrder.at);
const FLAG='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 22V3m0 1h13l-3 4.5L18 13H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><path class="ff" d="M5 4h13l-3 4.5L18 13H5z"/></svg>';
const backupBtn=r=>{if(!isOffice())return"";const on=isBackup(r),b=r.backupOrder||{};return `<button type="button" class="bkf" data-backup="${esc(r.id)}" aria-pressed="${on}" ${W()?"":"disabled"} title="${on?`סומן ${fmtD(b.at)}${b.byName?" · "+esc(b.byName):""} – לחיצה מבטלת`:"סימון כהזמנת גיבוי"}">${FLAG}<span>הזמנת גיבוי</span></button>`;};
let clsF="all";
// ---- שדרוג (עבודה אצל לקוח קיים, בלי PV ובלי מונה). הדגל הזהב מופיע ליד השם; לחיצה מדליקה או מכבה
let cliM=null,cliMo=null;const cliById=id=>{if(cliMo!==allRows){cliMo=allRows;cliM=new Map(allRows.map(r=>[r.id,r]));}return id&&cliM.get(id)||null;};
const isUpgI=i=>{if(!i)return false;const c=cliById(i.clientId);return!!(i.upgradeManual??(c?c.upgradeManual:null)??i.upgradeAuto??isUpg(c));};
const upgData=(v,file)=>({upgradeManual:v,upgradeManualBy:myNm||"",upgradeManualAt:now(),...(file?{orderType:v?"upgrade":"new"}:{})});
const upgTip=(x,on)=>x.upgradeManual!=null?`${x.upgradeManual?"סומן כשדרוג":"סומן שאינו שדרוג"} ידנית${x.upgradeManualBy?" ע״י "+x.upgradeManualBy:""}${x.upgradeManualAt?", "+fmtD(x.upgradeManualAt):""}`:on?(x.upgradeAuto?`זוהה אוטומטית מפריוריטי${x.upgradeAutoSo?" ("+x.upgradeAutoSo+")":""}`:"הזמנת שדרוג"):"סימון כהזמנת שדרוג";
const canUpg=()=>W()&&(role==="manager"||role==="office");
// k: "c" תיק, "i" התקנה. only = להציג רק כשדולק (בטבלאות)
const upgBtn=(k,x,only)=>{if(!isOffice()||!x||!x.id)return"";const on=k==="i"?isUpgI(x):isUpg(x);if(only&&!on)return"";return `<button type="button" class="upf" data-upf="${k}:${esc(x.id)}" aria-pressed="${on}" ${canUpg()?"":"disabled"} title="${esc(upgTip(x,on)+(canUpg()?on?" – לחיצה מבטלת":"":""))}">${FLAG}<span>שדרוג</span></button>`;};
const upgIco=i=>isUpgI(i)?`<i class="upi" title="${esc(upgTip(i,true))}" aria-label="שדרוג">${FLAG}</i>`:"";
let upF="",bUpF="";const upSeg=(cur,at,A,f)=>`<span class="upseg" role="group" aria-label="סינון שדרוגים">${[["","חדשות ושדרוגים",A.length],["only","שדרוגים בלבד",A.filter(f).length],["none","ללא שדרוגים",A.filter(x=>!f(x)).length]].map(([k,l,n])=>`<button type="button" ${at}="${k}" aria-pressed="${cur===k}">${l} (${n})</button>`).join("")}</span>`;
const bUpOk=i=>!bUpF||isUpgI(i)===(bUpF==="only");
const kwUp=l=>{const a=l.filter(isUpgI);return a.length?`<span class="kwup">${FLAG} מתוכם שדרוגים: <b>${kwF(kwSumOf(a))}</b> קו״ט <bdi>DC</bdi> (${a.length})</span>`:"";};
// לפי הספק DC: עד 25 קו״ט ביתי, מעל – מסחרי (מהתיק המקושר, ואם אין – מההספק המוערך בלוח)
const SITE_KW=25;
const siteOf=i=>{if(i.siteType)return{v:i.siteType,auto:false};const r=i.clientId&&allRows.find(x=>x.id===i.clientId);{const c=clsOf(r);if(c.v)return{v:c.v,auto:true};}if(i.structure){const c=clsOf({structure:i.structure});if(c.v)return{v:c.v,auto:true};}const k=parseFloat(r&&r.dcKw)||parseFloat(i.kw);return k>0?{v:k<=SITE_KW?"ביתי":"מסחרי",auto:true}:{v:"",auto:false};};
const BCOLS=[["name","שם לקוח"],["date","תאריך"],["site","סוג אתר"],["kw","הספק מוערך"],["panel","סוג פאנל"],["inverter","סוג ממיר"],["installer","מתקין"],["status","סטטוס"],["opsNotes","הערות תפעול"],["payStatus","סטטוס גבייה"]];
const BCOL_L=Object.fromEntries(BCOLS);
const bVal=(i,k)=>k==="site"?siteOf(i).v:k==="status"?(ISC[i.status]||ISC.planned).l:k==="date"?(i.date?fmtIso(i.date):""):String(i[k]??"").trim();
let bStat=null,bSort={k:null,dir:1},bFilt={},bMenuK=null;
function bFiltered(list){let a=list.filter(i=>Object.entries(bFilt).every(([k,v])=>v==null||bVal(i,k)===v));
  if(bSort.k){const k=bSort.k,num=k==="kw";a=a.slice().sort((x,y)=>{const p=k==="date"?(x.date||"9999"):bVal(x,k),q=k==="date"?(y.date||"9999"):bVal(y,k);return bSort.dir*(num?(parseFloat(p)||0)-(parseFloat(q)||0):String(p).localeCompare(String(q),"he"));});}
  return a;}
function showBMenu(k,btn){const m=$("bMenu");if(!m)return;if(bMenuK===k&&!m.hidden){m.hidden=true;bMenuK=null;return;}bMenuK=k;
  const list=installs.filter(i=>inMonth(i,ym(bMonth))),vals=[...new Set(list.map(i=>bVal(i,k)))].sort((a,b)=>a.localeCompare(b,"he"));
  m.innerHTML=`<b>${esc(BCOL_L[k])}</b><button type="button" data-bsort="1" data-k="${k}">▲ מיון עולה</button><button type="button" data-bsort="-1" data-k="${k}">▼ מיון יורד</button><hr>${vals.map(v=>`<button type="button" data-bfilt="${esc(v)}" data-k="${k}" aria-pressed="${bFilt[k]===v}">${esc(v||"(ריק)")} <span class="hint">${list.filter(i=>bVal(i,k)===v).length}</span></button>`).join("")}${bFilt[k]!=null?`<hr><button type="button" data-bfilt="__all" data-k="${k}">הצגת הכל</button>`:""}`;
  const wr=m.parentNode.getBoundingClientRect(),b=btn.getBoundingClientRect();m.style.top=(b.bottom-wr.top+4)+"px";m.style.insetInlineStart=Math.max(0,wr.right-b.right)+"px";m.hidden=false;}
// לחיצה על סטטוס באינדקס: כל ההתקנות בסטטוס הזה, מכל החודשים, עם קפיצה להתקנה
function renderBStat(execRows){const box=$("bStatList");if(!box)return;if(!bStat){box.hidden=true;box.innerHTML="";return;}
  const ex=bStat==="exec",st=ex?{l:"כניסה לביצוע מתיק",c:"#0e7490"}:ISC[bStat];
  const it=ex?execRows.map(r=>({id:r.id,name:r.name,date:r.execDate,who:r.contractor,kw:r.acKw,ex:1})):installs.filter(i=>(i.status||"planned")===bStat).map(i=>({id:i.id,name:i.name,date:i.date,month:i.month,who:i.installer,kw:i.kw,site:siteOf(i).v}));
  it.sort((a,b)=>(a.date||a.month||"9999").localeCompare(b.date||b.month||"9999"));
  box.style.setProperty("--c",st.c);box.hidden=false;
  box.innerHTML=`<div class="bsh"><b>${esc(st.l)}</b><span class="hint">${it.length} ${ex?"תיקים":"התקנות"} · לחיצה קופצת להתקנה בלוח</span><button class="btn sm" type="button" data-bstat="${bStat}" aria-label="סגירה">✕</button></div>${it.length?`<div class="bsl">${it.map(x=>`<button type="button" data-bjump="${esc(x.id)}" data-ex="${x.ex?1:""}"><b>${esc(x.name||"ללא שם")}</b><span>${x.date?fmtIso(x.date)+"."+x.date.slice(2,4):x.month?"חודש "+esc(x.month.slice(5)+"/"+x.month.slice(2,4))+" · ללא תאריך":"לא שובץ"}${x.who?" · "+esc(x.who):""}${x.kw?" · "+esc(x.kw)+" קו״ט":""}${x.site?" · "+esc(x.site):""}</span></button>`).join("")}</div>`:'<p class="hint">אין התקנות בסטטוס הזה.</p>'}`;}
function bJump(id,ex){const i=ex?null:installs.find(x=>x.id===id),r=ex?rows.find(x=>x.id===id):null,d=(i&&(i.date||i.month))||(r&&r.execDate)||"";
  if(d){const [y,m]=d.split("-");bMonth=new Date(+y,+m-1,1);}bFilt={};if(i){if(stKey(i)!=="inprogress")bOpen=true;bGrp[stKey(i)]=1;bSave();}renderBoard();
  const els=[...document.querySelectorAll(ex?`#bCal [data-open="${CSS.escape(id)}"]`:`#bCal [data-inst="${CSS.escape(id)}"],#bt_${CSS.escape(id)}`)];
  if(!els.length){if(i)showInstall(id);else if(r)openFile(id);return;}
  els[els.length-1].scrollIntoView({behavior:"smooth",block:"center"});els.forEach(e=>{e.classList.add("hit");setTimeout(()=>e.classList.remove("hit"),3500);});}
// רשימת ההתקנות של החודש: מקובצת לפי סטטוס, או הטבלה המלאה. הבחירה נשמרת במכשיר של כל משתמש
const BG_ORD=["inprogress","approved","ready","planned","nofunding","done"];
let bView="groups",bOpen=true,bGrp={inprogress:1,approved:1,ready:1};
try{if(localStorage.getItem("hz_bView")==="table")bView="table";bOpen=localStorage.getItem("hz_bOpen")!=="0";const g=JSON.parse(localStorage.getItem("hz_bGrp")||"null");if(g&&typeof g==="object")bGrp={...bGrp,...g};}catch(_){}
const bSave=()=>{try{localStorage.setItem("hz_bView",bView);localStorage.setItem("hz_bOpen",bOpen?"1":"0");localStorage.setItem("hz_bGrp",JSON.stringify(bGrp));}catch(_){}};
const stKey=i=>ISC[i.status]?i.status:"planned",kwSum=l=>Math.round(l.reduce((s,i)=>s+(parseFloat(i.kw)||0),0)*10)/10;
// "בתהליך התקנה" הוא רשימת עבודה פתוחה, לא רשימה של חודש: כל התקנה בסטטוס הזה, מכל החודשים, הוותיקה ראשונה, עד שהיא מסתיימת. מוצגת תמיד, בכל חודש ובכל תצוגה
const openWork=()=>installs.filter(i=>stKey(i)==="inprogress"&&bUpOk(i)).map(i=>{const d=parseIso(i.date);return{i,k:i.date||(i.month?i.month+"-99":"0000"),days:d?Math.floor((new Date().setHours(0,0,0,0)-d)/DAY):null};}).sort((a,b)=>a.k.localeCompare(b.k));
function openWorkHtml(){const L=openWork();if(!L.length)return"";const st=ISC.inprogress,op=bGrp.inprogress!==0,old=L.filter(x=>x.days>30).length,kw=kwSum(L.map(x=>x.i)),tbl=bView==="table"&&bOpen,m=ym(bMonth);
  return `<section class="bg bopen" style="--c:${st.c}"><button type="button" class="bgh" data-bgrp="inprogress" aria-expanded="${op}"><b>${esc(st.l)} – כל הפתוחות</b><span class="n">${L.length}</span><small>${kw?kw+" קו״ט · ":""}מכל החודשים, עד שמסתיימות</small>${kwUp(L.map(x=>x.i))}${old?`<span class="late">${old} פתוחות מעל 30 יום</span>`:""}<i aria-hidden="true">${op?"▴":"▾"}</i></button>${op?`<div class="bgr hd" aria-hidden="true"><span>שם לקוח</span><span>תאריך</span><span class="kw">הספק</span><span class="who">מתקין</span><span class="nt">הערות תפעול</span><span class="pay">סטטוס גבייה</span></div>`+L.map(({i,days})=>`<button type="button" class="bgr" data-inst="${esc(i.id)}" ${tbl&&inMonth(i,m)?"":`id="bt_${esc(i.id)}"`}><b title="${esc(i.name)}">${upgIco(i)}${esc(i.name||"ללא שם")}${finTag(i)}</b><span class="dy">${i.date?fmtIso(i.date)+"."+i.date.slice(2,4):i.month?esc(i.month.slice(5)+"/"+i.month.slice(2,4)):"לא שובץ"}<em class="${days>30?"r":days>14?"o":""}">${days===null?"בלי תאריך":days<0?"עתידית":days===0?"היום":days===1?"יום אחד":days+" ימים"}</em></span><span class="kw">${i.kw?esc(i.kw)+" קו״ט":"—"}</span><span class="who">${esc(i.installer||"—")}</span><span class="nt" title="${esc(i.opsNotes||"")}">${esc(i.opsNotes||"")}</span><span class="pay" title="${esc(i.payStatus||"")}">${esc(i.payStatus||"")}</span></button>`).join(""):""}</section>`;}
function bGroupsHtml(fl){
  return BG_ORD.filter(k=>k!=="inprogress").map(k=>[k,fl.filter(i=>stKey(i)===k)]).filter(([,l])=>l.length).map(([k,l])=>{const st=ISC[k],op=!!bGrp[k],kw=kwSum(l);
    return `<section class="bg" style="--c:${st.c}"><button type="button" class="bgh" data-bgrp="${k}" aria-expanded="${op}"><b>${esc(st.l)}</b><span class="n">${l.length}</span>${kw?`<small>${kw} קו״ט</small>`:""}<i aria-hidden="true">${op?"▴":"▾"}</i></button>${op?`<div class="bgr hd" aria-hidden="true"><span>שם לקוח</span><span>תאריך</span><span class="kw">הספק</span><span class="who">מתקין</span><span class="nt">הערות תפעול</span><span class="pay">סטטוס גבייה</span></div>`+l.map(i=>`<button type="button" class="bgr" data-inst="${esc(i.id)}" id="bt_${esc(i.id)}"><b title="${esc(i.name)}">${upgIco(i)}${esc(i.name||"ללא שם")}${finTag(i)}</b><span>${i.date?fmtIso(i.date):"לא שובץ"}</span><span class="kw">${i.kw?esc(i.kw)+" קו״ט":"—"}</span><span class="who">${esc(i.installer||"—")}</span><span class="nt" title="${esc(i.opsNotes||"")}">${esc(i.opsNotes||"")}</span><span class="pay" title="${esc(i.payStatus||"")}">${esc(i.payStatus||"")}</span></button>`).join(""):""}</section>`;}).join("")||`<div class="empty">אין התקנות שמתאימות לסינון</div>`;}
// סיכום חודשי: כמה קו״ט הותקן (סטטוס "התקנה הסתיימה") בכל חודש, לפי תאריך ההתקנה. מתעדכן עם כל שינוי בלוח
const kwF=n=>n.toLocaleString("he-IL",{maximumFractionDigits:1});
const kwNum=i=>parseFloat(String(i.kw??"").replace(/,/g,""))||0,kwSumOf=l=>l.reduce((s,i)=>s+kwNum(i),0);
const KCAT=[...SITE,"לא נקבע"],kcOf=i=>siteOf(i).v||"לא נקבע";
const kwSplit=l=>Object.fromEntries(KCAT.map(c=>{const a=l.filter(i=>kcOf(i)===c);return[c,{n:a.length,kw:kwSumOf(a)}];}));
function kwMonths(y,src){return MONTHS.map((n,k)=>{const m=y+"-"+String(k+1).padStart(2,"0"),a=(src||installs).filter(i=>inMonth(i,m)),d=a.filter(i=>i.status==="done"),o=a.filter(i=>i.status!=="done");
  return{n,m,c:a.length,dc:d.length,kw:kwSumOf(d),all:kwSumOf(a),open:kwSumOf(o),oc:o.length,cat:kwSplit(d),miss:d.filter(i=>!kwNum(i))};});}
let kwTab=false;try{kwTab=localStorage.getItem("hz_kwTab")==="1";}catch(_){}
const kcColor=c=>SITE_C[c]||"#64748b";
const kwChips=cat=>KCAT.filter(c=>cat[c].n).map(c=>`<span class="kwc" style="--c:${kcColor(c)}"><i></i>${c} <b>${kwF(cat[c].kw)}</b> קו״ט · ${cat[c].n}</span>`).join("");
function renderKw(){const box=$("bKw");if(!box)return;const y=bMonth.getFullYear(),cur=ym(bMonth),today=ym(new Date()),M=kwMonths(y);
  const x=M[bMonth.getMonth()],max=Math.max(1,...M.map(q=>q.kw)),sum=f=>M.reduce((s,q)=>s+f(q),0),yr=sum(q=>q.kw),yc=sum(q=>q.dc);
  const yCat=Object.fromEntries(KCAT.map(c=>[c,{n:sum(q=>q.cat[c].n),kw:sum(q=>q.cat[c].kw)}])),cols=KCAT.filter(c=>yCat[c].n);
  box.innerHTML=`<div class="kwh"><div><span>הותקן ב${x.n} ${y}</span><b>${kwF(x.kw)} <small>קו״ט</small></b><span>${x.dc===1?"התקנה אחת הסתיימה":x.dc+" התקנות הסתיימו"}${x.oc?` · <button type="button" class="kwo" data-kwopen="${x.m}">עוד ${x.oc} שלא הסתיימו, ${kwF(x.open)} קו״ט</button>`:""}</span><div class="kwcs">${kwChips(x.cat)}${kwUp(installs.filter(i=>inMonth(i,x.m)&&i.status==="done"))}</div>${x.miss.length?`<span class="kwm">בלי הספק רשום, לא נספרו: ${x.miss.map(i=>`<button type="button" data-inst="${esc(i.id)}">${esc(i.name||"ללא שם")}</button>`).join(" ")}</span>`:""}</div>
    <div class="kwy"><span>סה״כ ${y}</span><b>${kwF(yr)} <small>קו״ט</small></b><span>${yc} התקנות</span><div class="kwcs">${kwChips(yCat)}${kwUp(installs.filter(i=>i.status==="done"&&String(i.date||i.month||"").startsWith(y+"-")))}</div></div></div>
    <div class="kws">${M.map(q=>`<button type="button" data-kwm="${q.m}" aria-pressed="${q.m===cur}" class="${q.m===today?"now":""}" title="${q.n} ${y}: ${kwF(q.kw)} קו״ט, ${q.dc} התקנות שהסתיימו${KCAT.filter(c=>q.cat[c].n).map(c=>" · "+c+" "+kwF(q.cat[c].kw)).join("")}"><b>${q.kw?kwF(q.kw):"–"}</b><i style="height:${q.kw?Math.max(3,Math.round(q.kw/max*64)):0}px">${KCAT.filter(c=>q.cat[c].kw).map(c=>`<u style="flex:${q.cat[c].kw};background:${kcColor(c)}"></u>`).join("")}</i><span>${q.n}</span></button>`).join("")}</div>
    <div class="linkrow"><button class="btn sm" type="button" data-kwtab aria-expanded="${kwTab}">${kwTab?"הסתרת הטבלה ▴":"טבלה שנתית ▾"}</button><button class="btn sm" type="button" data-export="installs">⬇ ייצוא לאקסל</button></div>
    ${kwTab?`<div class="kwt"><table><thead><tr><th>חודש</th>${cols.map(c=>`<th style="--c:${kcColor(c)}">${c}</th>`).join("")}<th>סה״כ הותקן</th><th>התקנות</th><th>לא הסתיימו</th></tr></thead><tbody>${M.filter(q=>q.c).map(q=>`<tr><th>${q.n}</th>${cols.map(c=>`<td>${q.cat[c].n?`${kwF(q.cat[c].kw)} <small>(${q.cat[c].n})</small>`:"–"}</td>`).join("")}<td><b>${kwF(q.kw)}</b></td><td>${q.dc}</td><td>${q.oc?`<button type="button" class="kwo" data-kwopen="${q.m}" title="הצגת ההזמנות שלא הסתיימו">${kwF(q.open)} <small>(${q.oc})</small></button>`:"–"}</td></tr>`).join("")}</tbody><tfoot><tr><th>סה״כ</th>${cols.map(c=>`<td>${kwF(yCat[c].kw)} <small>(${yCat[c].n})</small></td>`).join("")}<td><b>${kwF(yr)}</b></td><td>${yc}</td><td>${sum(q=>q.oc)?`<button type="button" class="kwo" data-kwopen="${y}" title="הצגת ההזמנות שלא הסתיימו">${kwF(sum(q=>q.open))} <small>(${sum(q=>q.oc)})</small></button>`:"–"}</td></tr></tfoot></table><p class="hint">קו״ט, ובסוגריים מספר ההתקנות. "הותקן" = סטטוס "התקנה הסתיימה". לחיצה על מספר בעמודה "לא הסתיימו" מציגה את ההזמנות.</p></div>`:""}`;}
// ההתקנות שלא הסתיימו (חודש או שנה), עם מה שרשום בפריוריטי ואצל דרור, כדי לזהות מה כבר חובר ורק לא סומן
let oKey="",oF="all";const PRI_DONE=/^(מחובר|סיום התקנה)$/;
function oRows(){const D=new Map(),by={};for(const r of X.rows.values()){const m=r.meta||{};if(m.so&&m.st&&!by[m.so])by[m.so]=m.st;if((r.tab==="act"||r.tab==="meter")&&!xMoved(r)){const i=xInst2(r);if(i)D.set(i.id,(D.get(i.id)||[]).concat(r));}}
  return installs.filter(i=>i.status!=="done"&&(oKey.length===4?String(i.month||i.date||"").startsWith(oKey):inMonth(i,oKey))).map(i=>{const R=D.get(i.id)||[],a=R.filter(r=>r.tab==="act"),mt=R.some(r=>r.tab==="meter"),am=a.length===1&&(a[0].meta||{}).so&&!a[0].meta.nm?a[0].meta:null;
    const so=(i.priSt||{}).so||i.priSo||(am||{}).so||"",st=(i.priSt||{}).so===so&&(i.priSt||{}).st||by[so]||(am&&am.so===so?am.st:"")||"",nt=a.length===1?xv(a[0],"E"):"",dc=a.length===1?xv(a[0],"C"):"",sg=[];
    if(PRI_DONE.test(st))sg.push([2,"בפריוריטי: "+st]);if(dc===XDONE)sg.push([2,"אצל דרור: התקנה הסתיימה"]);if(/חובר|חיבור מונ/.test(nt))sg.push([1,"אצל דרור: "+nt.replace(/\s+/g," ").slice(0,60)]);if(mt)sg.push([1,'יש שורה בשם הזה ב"חובר מונה"']);
    return{i,so,st,dc,sg,w:Math.max(0,...sg.map(x=>x[0]))};}).sort((a,b)=>b.w-a.w||BG_ORD.indexOf(stKey(a.i))-BG_ORD.indexOf(stKey(b.i))||String(a.i.date||a.i.month||"9").localeCompare(String(b.i.date||b.i.month||"9")));}
const oFil=A=>[["all","הכול",()=>true],["chk","לבדוק אם חובר",x=>x.w>0],...BG_ORD.filter(k=>k!=="done").map(k=>[k,ISC[k].l,x=>stKey(x.i)===k]),["nop","לא אותרו בפריוריטי",x=>!x.so]].map(f=>[...f,A.filter(f[2]).length]).filter(f=>f[3]||f[0]==="all");
function openKw(){const A=oRows(),y=oKey.length===4,T=y?"שנת "+oKey:MONTHS[+oKey.slice(5)-1]+" "+oKey.slice(0,4),FL=oFil(A);
  if(!FL.some(f=>f[0]===oF))oF="all";const L=A.filter(FL.find(f=>f[0]===oF)[2]),kw=kwSumOf(L.map(x=>x.i));
  mini(`<div class="shead"><h2>לא הסתיימו – ${T}</h2>${xBtn("open")}<button class="btn sm" type="button" data-closemini>✕</button></div><div class="xfl">${FL.map(f=>`<button type="button" data-of="${f[0]}" class="${f[0]==="chk"?"r":""}" aria-pressed="${oF===f[0]}">${esc(f[1])}<b>${f[3]}</b></button>`).join("")}</div>
  <div class="xw"><table class="xt" id="oTbl" style="--c:#1d6fe0"><thead><tr><th>לקוח</th><th>${y?"חודש / ":""}תאריך</th><th>קו״ט</th><th>סטטוס בלוח</th><th>בפריוריטי</th><th>אצל דרור</th>${W()?"<th></th>":""}</tr></thead><tbody>${L.map(({i,so,st,dc,sg})=>`<tr><td class="xn"><button type="button" class="lnk" data-inst="${esc(i.id)}">${esc(i.name||"ללא שם")}</button>${upgBtn("i",i,true)}${finBtn(i)}${sg.map(x=>`<em class="${x[0]===2?"xcf":"xpe"}">${esc(x[1])}</em>`).join("")}</td><td>${i.date?fmtIso(i.date):y&&i.month?MONTHS[+i.month.slice(5)-1]:"לא שובץ"}</td><td>${kwNum(i)?kwF(kwNum(i)):"–"}</td><td>${xSt((ISC[i.status]||ISC.planned).l,(ISC[i.status]||ISC.planned).c)}</td><td>${so?`<b>${esc(st||"סטטוס לא ידוע")}</b><small>${esc(so)}</small>`:'<span class="hint">לא אותרה</span>'}</td><td>${esc(xStL(dc))||"–"}</td>${W()?`<td><button type="button" class="btn sm ok" data-odone="${esc(i.id)}">הסתיימה ✓</button></td>`:""}</tr>`).join("")}</tbody></table></div>
  <p class="hint">${L.length} התקנות${kw?" · "+kwF(kw)+" קו״ט":""}. "לבדוק אם חובר" = יש סימן בפריוריטי או אצל דרור שהמערכת חוברה או לקראת חיבור. הסטטוס מפריוריטי מתעדכן פעם ביום.</p>`,"#1d6fe0");$("miniSheet").classList.remove("narrow");}
document.addEventListener("click",async e=>{const g=s=>e.target.closest(s);let b;
  if((b=g("[data-kwopen]"))){oKey=b.dataset.kwopen;oF="all";openKw();return;}
  if((b=g("[data-of]"))){oF=b.dataset.of;openKw();return;}
  if((b=g("[data-odone]"))){if(!b.dataset.sure){b.dataset.sure="1";b.textContent="לאשר: הסתיימה?";setTimeout(()=>{if(b.isConnected&&!b.disabled){delete b.dataset.sure;b.textContent="הסתיימה ✓";}},5000);return;}
    b.disabled=true;const i=installs.find(x=>x.id===b.dataset.odone);if(await xBoardDone(i,'סומן "התקנה הסתיימה" מרשימת הלא־מסומנות',true)){toast(`${i.name||"ההתקנה"}: סומן "התקנה הסתיימה"`,true);const r=b.closest("tr");if(r)r.remove();}else{toast("הסימון לא נשמר. נסו שוב");b.disabled=false;delete b.dataset.sure;b.textContent="הסתיימה ✓";}}});
// ניווט צמוד ליומן: הרשימה מהחודש הראשון שיש בו התקנה ועד שנה קדימה. המסך נשאר במקום גם כשהסיכום שמעל היומן משנה גובה
function renderPick(){const s=$("bPick");if(!s||document.activeElement===s)return;const n=new Date(),L=installs.map(i=>(i.date||i.month||"").slice(0,7)).filter(x=>/^20\d\d-\d\d$/.test(x)).concat(ym(n),ym(bMonth)).sort();
  let [y,m]=L[0].split("-").map(Number),o="";const end=[ym(new Date(n.getFullYear(),n.getMonth()+12,1)),L[L.length-1]].sort().pop();
  for(let g=0;g<240;g++){const k=y+"-"+String(m).padStart(2,"0");if(k>end)break;o=`<option value="${k}">${MONTHS[m-1]} ${y}</option>`+o;if(++m>12){m=1;y++;}}s.innerHTML=o;s.value=ym(bMonth);}
function goMonth(d){const el=$("bNav"),y=el.getBoundingClientRect().top;bMonth=d;renderBoard();scrollBy(0,el.getBoundingClientRect().top-y);}
document.addEventListener("change",e=>{if(e.target.id!=="bPick")return;const [y,m]=e.target.value.split("-").map(Number);e.target.blur();goMonth(new Date(y,m-1,1));});
function renderBoard(){
  if(!bMonth){const d=new Date();bMonth=new Date(d.getFullYear(),d.getMonth(),1);}
  const m=ym(bMonth),t=iso(new Date());
  $("bLbl").textContent=MONTHS[bMonth.getMonth()]+" "+bMonth.getFullYear();
  renderPick();$("bAdd").hidden=!W();
  const execRows=rows.filter(r=>r.execDate&&!installs.some(i=>i.clientId===r.id&&i.date===r.execDate));
  $("bLegend").innerHTML=IST.map(([k,l,c])=>`<button type="button" class="lg" data-bstat="${k}" style="--c:${c}" aria-pressed="${bStat===k}"><span>${l}</span><b>${installs.filter(i=>(i.status||"planned")===k).length}</b></button>`).join("")+`<button type="button" class="lg exec" data-bstat="exec" style="--c:#0e7490" aria-pressed="${bStat==="exec"}"><span>כניסה לביצוע מתיק</span><b>${execRows.length}</b></button>`;
  loadBellUsers();renderBStat(execRows);renderFollow();renderBells();renderKw();renderClose();
  const first=new Date(bMonth),start=new Date(first);start.setDate(1-first.getDay());
  const last=new Date(bMonth.getFullYear(),bMonth.getMonth()+1,0),end=new Date(last);end.setDate(last.getDate()+(6-last.getDay()));
  const cells=[];for(let d=new Date(start);d<=end;d.setDate(d.getDate()+1))cells.push(new Date(d));
  const w=W();
  $("bCal").innerHTML=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"].map(x=>`<div class="wd">${x}</div>`).join("")+cells.map(d=>{const k=iso(d),out=ym(d)!==m;
    const its=installs.filter(i=>i.date===k&&bUpOk(i));
    const linked=new Set(its.map(i=>i.clientId).filter(Boolean));
    const ex=rows.filter(r=>r.execDate===k&&!linked.has(r.id));
    const html=its.map(i=>{const st=ISC[i.status]||ISC.planned;return `<button class="ich" type="button" data-inst="${esc(i.id)}" style="--c:${st.c}" title="${esc(i.name)} · ${esc(st.l)}${i.installer?" · "+esc(i.installer):""}">${upgIco(i)}${esc(i.name)}${i.installer?" · "+esc(i.installer):""}</button>`;}).join("")
      +ex.map(r=>`<button class="ich exec" type="button" data-open="${esc(r.id)}" style="--c:var(--g6)" title="כניסה לביצוע: ${esc(r.name)}">${esc(r.name)}${r.contractor?" · "+esc(r.contractor):""}</button>`).join("");
    return `<div class="mday ${out?"out":""} ${k===t?"today":""} ${html?"":"empty"}"><div class="dh"><span>${d.getDate()}${d.getDate()===1||out?"."+(d.getMonth()+1):""}</span>${w&&!out?`<button type="button" data-instadd="${k}" title="הוספת התקנה ל-${d.getDate()}.${d.getMonth()+1}" aria-label="הוספת התקנה">+</button>`:""}</div>${html}</div>`;}).join("");
  {const nd=installs.filter(i=>!i.date&&i.month===m&&bUpOk(i));$("bNoDate").hidden=!nd.length;$("bNoDate").innerHTML=nd.length?`<b>התקנות החודש בלי תאריך (${nd.length})</b><div>${nd.sort((a,b)=>String(a.name).localeCompare(String(b.name),"he")).map(i=>{const st=ISC[i.status]||ISC.planned;return `<button class="ich" type="button" data-inst="${esc(i.id)}" style="--c:${st.c}" title="${esc(i.name)} · ${esc(st.l)}">${upgIco(i)}${esc(i.name||"ללא שם")}</button>`;}).join("")}</div>`:"";}
  $("bUp").innerHTML=upSeg(bUpF,"data-bupf",installs.filter(i=>inMonth(i,m)),isUpgI);
  const list=installs.filter(i=>inMonth(i,m)&&bUpOk(i)).sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999")||(a.order||0)-(b.order||0));
  const kw=list.reduce((s,i)=>s+(parseFloat(i.kw)||0),0);
  const fl=lastB=bFiltered(list),kw2=fl.reduce((s,i)=>s+(parseFloat(i.kw)||0),0),fk=Object.keys(bFilt).filter(k=>bFilt[k]!=null);
  const bctl=`<h3 class="sec-h bctl">התקנות החודש <small>${list.length} התקנות</small><span class="calnav">${bOpen?`<span class="rviews" role="group" aria-label="תצוגת הרשימה"><button class="btn sm" type="button" data-bview="groups" aria-pressed="${bView==="groups"}">מקובץ</button><button class="btn sm" type="button" data-bview="table" aria-pressed="${bView==="table"}">טבלה מלאה</button></span>`:""}<button class="btn sm" type="button" data-btoggle aria-expanded="${bOpen}">${bOpen?"צמצום ▴":`הרחבה (${list.length}) ▾`}</button></span></h3>`;
  const foot=`<p class="hint">${fk.length?`מוצגות ${fl.length} מתוך ${list.length} · מסונן לפי ${fk.map(k=>`${BCOL_L[k]}: ${esc(bFilt[k]||"ריק")}`).join(", ")} <button class="btn sm" type="button" data-bfclear>ניקוי סינון</button> · `:""}${list.length} התקנות בחודש · סה״כ הספק מוערך ${Math.round((fk.length?kw2:kw)*10)/10} קו״ט${fk.length?" (מהמוצגות)":""}</p>`;
  const ow=openWorkHtml(),inp=list.filter(i=>stKey(i)==="inprogress").length;
  if(list.length&&!bOpen){$("bTable").innerHTML=ow+bctl;return;}
  if(list.length&&bView==="groups"){$("bTable").innerHTML=ow+bctl+(inp?`<p class="hint">${inp===1?"התקנה אחת של החודש נמצאת":inp+" מהתקנות החודש נמצאות"} בתהליך ומופיעות ברשימה הפתוחה שלמעלה.</p>`.replace(inp===1?"ומופיעות":"~",inp===1?"ומופיעה":"~"):"")+(fl.some(i=>stKey(i)!=="inprogress")?bGroupsHtml(fl):"")+foot;return;}
  $("bTable").innerHTML=ow+(list.length?bctl+`<div class="bwrap"><table class="btab"><thead><tr>${BCOLS.map(([k,l])=>`<th><button type="button" class="thb ${bFilt[k]!=null?"on":""}" data-bcol="${k}" aria-haspopup="menu" title="מיון וסינון לפי ${l}">${l} <span aria-hidden="true">${bSort.k===k?(bSort.dir>0?"▲":"▼"):bFilt[k]!=null?"⏷":"⌄"}</span></button></th>`).join("")}</tr></thead><tbody>${fl.map(i=>{const st=ISC[i.status]||ISC.planned,stp=siteOf(i);return `<tr data-inst="${esc(i.id)}" id="bt_${esc(i.id)}" style="--c:${st.c}"><td>${upgBtn("i",i,true)}<b>${esc(i.name)}</b>${finBtn(i)}${i.clientId?' <span class="hint">· תיק</span>':""}</td><td>${i.date?fmtIso(i.date):'<span class="hint">לא שובץ</span>'}</td><td>${stp.v?`<span class="stype ${stp.v==="מסחרי"?"com":stp.v==="חקלאי"?"agri":"home"}">${esc(stp.v)}</span>${stp.auto?' <span class="hint">(אוטומטי)</span>':""}`:'<span class="hint">—</span>'}</td><td>${esc(i.kw||"")}</td><td>${esc(i.panel||"")}</td><td>${esc(i.inverter||"")}</td><td>${esc(i.installer||"")}</td><td style="color:${st.c};font-weight:700">${esc(st.l)}</td><td>${esc(i.opsNotes||"")}${i.opsNotes?` <span class="hint">(${fmtD(i.opsNotesAt||i.createdAt)})</span>${i.priNotesSyncedAt&&i.priNotesSynced===i.opsNotes?` <span class="hint" title="הועבר להערות רישוי בפריוריטי">✓ פריוריטי</span>`:""}`:""}</td><td>${esc(i.payStatus||"")}</td></tr>`;}).join("")||`<tr><td colspan="${BCOLS.length}" style="text-align:center">אין התקנות שמתאימות לסינון</td></tr>`}</tbody></table></div><div class="bmenu" id="bMenu" hidden role="menu"></div>`+foot:`<div class="empty">אין התקנות בחודש הזה.${w?" אפשר להוסיף עם הכפתור + ליד היום או \"+ התקנה\".":""}</div>`);
}
// אחרי "התקנה הסתיימה": התקנת מפסק, ורק כשבוצע – תיאום בודק פרטי. כל סימון נשמר מיד ונרשם בלוג ההתקנה
const FOL=[["breaker","יש להתקין מפסק"],["inspector","יש לתאם בודק פרטי"]];
const folDone=(i,k)=>!!(i&&i[k]&&i[k].at),folOpen=i=>stKey(i)==="done"&&!i.hist&&!(folDone(i,"breaker")&&folDone(i,"inspector"));
const folRows=i=>FOL.filter(([k])=>k==="breaker"||folDone(i,"breaker")).map(([k,l])=>{const on=folDone(i,k),x=i[k]||{};
  return `<div class="folr ${on?"ok":""}"><b>${l}</b>${on?`<small>${fmtD(x.at)}${x.byName?" · "+esc(x.byName):""}</small>`:""}<span class="yn2" role="group" aria-label="${l}"><button type="button" data-fol="${k}" data-iid="${esc(i.id)}" data-v="1" aria-pressed="${on}" ${W()?"":"disabled"}>בוצע</button><button type="button" data-fol="${k}" data-iid="${esc(i.id)}" data-v="" aria-pressed="${!on}" ${W()?"":"disabled"}>לא בוצע</button></span></div>`;}).join("");
let folF="";const folNeed=i=>folDone(i,"breaker")?"inspector":"breaker";let folShow=true;try{folShow=localStorage.getItem("hz_folShow")!=="0";}catch(_){}
function renderFollow(){const box=$("bFollow");if(!box)return;const L=installs.filter(folOpen).sort((a,b)=>(b.date||b.month||"").localeCompare(a.date||a.month||""));
  box.hidden=!L.length;if(!L.length){box.innerHTML="";return;}
  const n=L.filter(i=>folNeed(i)==="breaker").length,V=folF?L.filter(i=>folNeed(i)===folF):L,y=box.querySelector(".foll"),top=y?y.scrollTop:0;
  box.innerHTML=`<div class="bsh"><b>השלמות אחרי התקנה</b>${folShow?`<span class="folf" role="group" aria-label="סינון ההשלמות">${[["","הכול",L.length],["breaker","צריך מפסק",n],["inspector","צריך בודק פרטי",L.length-n]].map(([k,l,c])=>`<button type="button" class="btn sm" data-folf="${k}" aria-pressed="${folF===k}">${l} <b>${c}</b></button>`).join("")}</span>`:`<span class="hint">${n} צריכות מפסק · ${L.length-n} צריכות בודק פרטי</span>`}<button class="btn sm" type="button" data-foltoggle aria-expanded="${folShow}">${folShow?"צמצום ▴":`הרחבה (${L.length}) ▾`}</button></div>${folShow?`<div class="foll">${V.length?"":`<p class="hint">${folF==="breaker"?"אין התקנות שצריכות מפסק.":"אין התקנות שצריכות בודק פרטי."}</p>`}${V.map(i=>`<div class="foli"><button type="button" class="foln" data-inst="${esc(i.id)}"><b>${esc(i.name||"ללא שם")}</b><span>${i.date?fmtIso(i.date)+"."+i.date.slice(2,4):"ללא תאריך"}${i.installer?" · "+esc(i.installer):""}</span></button><div class="folx">${folRows(i)}</div></div>`).join("")}</div>`:""}`;
  const z=box.querySelector(".foll");if(z)z.scrollTop=top;}
function drawMiniFol(){const b=$("iFol");if(!b)return;const i=installs.find(x=>x.id===b.dataset.iid);b.hidden=!i||i.hist||$("iStatus").value!=="done";b.innerHTML=i?folRows(i):"";}
const folBusy=new Set();
async function setFol(id,k,on){const i=installs.find(x=>x.id===id),key=id+k;if(!i||!W()||folBusy.has(key)||folDone(i,k)===on)return;folBusy.add(key);
  const prev=i[k]||null,v=on?{at:now(),by:me&&me.id||null,byName:myNm}:null,draw=()=>{renderFollow();drawMiniFol();};i[k]=v;draw();
  try{await HZ.batch([{op:"update",path:"installs/"+id,data:{[k]:v}},{op:"append",path:"installs/"+id,data:{log:[{at:now(),by:myNm||"",text:(k==="breaker"?"התקנת מפסק":"תיאום בודק פרטי")+": "+(on?"בוצע":"לא בוצע")}]}}]);}
  catch(_){const c=installs.find(x=>x.id===id);if(c)c[k]=prev;draw();toast("הסימון לא נשמר, נסו שוב.");}finally{folBusy.delete(key);}}
// פעמון ליד "הערות תפעול", אחד לכל משתמש משרד: שומר את ההערה ושולח לו התראה עם מה שנוסף מבחינתו. כל עוד לא סומן "טופל" השרת מזכיר לו כל 24 שעות.
// הפעמון של נדב נשמר ב-opsBell, ושל כל משתמש אחר ב-bell_<מזהה>, כדי ששני אנשים שלוחצים יחד לא ידרסו זה את זה
let bellUsers=[],bellUsersAt=0;
async function loadBellUsers(force){if(!isOffice()||(!force&&now()-bellUsersAt<3e5))return;bellUsersAt=now();try{bellUsers=await HZ.bellUsers();renderBells();drawBellBtns();}catch(_){bellUsersAt=0;}}
const shortNm=n=>{const f=String(n||"").trim().split(/\s+/)[0]||"";return bellUsers.filter(u=>String(u.name).trim().split(/\s+/)[0]===f).length>1?n:f;};
const bellKey=u=>u.main?"opsBell":"bell_"+u.id;
const bellWho=k=>{const u=bellUsers.find(x=>bellKey(x)===k);return u?shortNm(u.name):k==="opsBell"?"נדב":"משתמש משרד";};
const bellMine=k=>{const u=me&&bellUsers.find(x=>x.id===me.id);return!!u&&bellKey(u)===k;};
const bellsOf=i=>Object.keys(i||{}).filter(k=>(k==="opsBell"||/^bell_[0-9a-f-]{36}$/.test(k))&&i[k]&&i[k].at).map(k=>({k,...i[k],to:(i[k].toName&&!bellUsers.length)?i[k].toName:bellWho(k)})).sort((a,b)=>b.at-a.at);
const bellsOpen=i=>bellsOf(i).filter(b=>!b.doneAt);
const newLines=(t,base)=>{const had=new Set(String(base||"").split("\n").map(x=>x.trim()));return String(t||"").split("\n").map(x=>x.trim()).filter(x=>x&&!had.has(x)).join("\n");};
const doneBtn=(id,k)=>W()?`<span class="yn2"><button type="button" class="okb" data-belldone="${esc(id)}" data-bk="${esc(k)}">סימון טופל</button></span>`:"";
const bellRow=(i,b)=>`<div class="folr ${b.doneAt?"ok":""}"><b>${b.doneAt?`${esc(b.to)} – טופל`:`🔔 ממתין לטיפול ${esc(b.to)}`}</b><small>${b.doneAt?`${fmtD(b.doneAt)}${b.doneBy?" · "+esc(b.doneBy):""}`:`נשלח ${fmtD(b.at)}${b.byName?" · "+esc(b.byName):""}`}</small>${b.doneAt?"":doneBtn(i.id,b.k)}</div>`;
let bellShow=true;try{bellShow=localStorage.getItem("hz_bellShow")!=="0";}catch(_){}
function renderBells(){drawMiniBell();const box=$("bBells");if(!box)return;const L=installs.flatMap(i=>bellsOpen(i).map(b=>({i,b}))).sort((x,y)=>bellMine(y.b.k)-bellMine(x.b.k)||x.b.at-y.b.at);box.hidden=!L.length;if(!L.length){box.innerHTML="";return;}
  const by={};L.forEach(x=>{by[x.b.to]=(by[x.b.to]||0)+1;});
  box.innerHTML=`<div class="bsh"><b>🔔 הערות שממתינות לטיפול</b><span class="hint">${Object.entries(by).map(([n,c])=>`${esc(n)} ${c}`).join(" · ")} · תזכורת כל 24 שעות עד סימון טופל</span><button class="btn sm" type="button" data-belltoggle aria-expanded="${bellShow}">${bellShow?"צמצום ▴":`הרחבה (${L.length}) ▾`}</button></div>${bellShow?`<div class="foll">${L.map(({i,b})=>`<div class="foli"><button type="button" class="foln" data-inst="${esc(i.id)}"><b>${esc(i.name||"ללא שם")}</b><span>${fmtD(b.at)}${b.byName?" · מאת "+esc(b.byName):""}</span></button><div class="folr"><span class="bto ${bellMine(b.k)?"me":""}">${esc(b.to)}</span><span class="bnote">${esc(b.added||"")}</span>${doneBtn(i.id,b.k)}</div></div>`).join("")}</div>`:""}`;}
function drawMiniBell(){const b=$("iBell");if(!b)return;const i=installs.find(x=>x.id===b.dataset.iid),L=i?bellsOf(i):[];b.innerHTML=L.filter(x=>!x.doneAt).concat(L.filter(x=>x.doneAt)).map(x=>bellRow(i,x)).join("");b.hidden=!b.innerHTML;drawBellBtns();}
let bellBusy=false;
function drawBellBtns(){const z=$("bellBtns");if(!z)return;const i=installs.find(x=>x.id===z.dataset.iid);if(!i)return;const on=new Set(bellsOpen(i).map(b=>b.k));
  z.innerHTML=bellUsers.map(u=>{const k=bellKey(u),n=shortNm(u.name);return `<button type="button" class="opsb ${on.has(k)?"on":""}" data-opsbell="${esc(i.id)}" data-bu="${esc(u.id)}" ${bellBusy?"disabled":""} title="שומר את ההערה ושולח ל${esc(n)} התראה עם התוספת. תזכורת כל 24 שעות עד סימון טופל${on.has(k)?". כבר ממתין לטיפולו":""}">🔔 ${esc(n)}</button>`;}).join("");}
const setBell=(id,k,v)=>{const c=installs.find(x=>x.id===id);if(c)c[k]=v;renderBells();}; // הרשימה מתחלפת בזמן השמירה, לכן מאתרים שוב
const bellWrite=(id,k,v,text)=>HZ.batch([{op:"update",path:"installs/"+id,data:{[k]:v}},{op:"append",path:"installs/"+id,data:{log:[{at:now(),by:myNm||"",text}]}}]);
async function opsBell(btn){const id=btn.dataset.opsbell,u=bellUsers.find(x=>x.id===btn.dataset.bu),i=installs.find(x=>x.id===id),el=$("iOps");if(!i||!u||!el||!W()||bellBusy)return;
  const n=shortNm(u.name),k=bellKey(u),say=(t,bad)=>{const m=$("opsMsg");if(m&&$("iOps")===el){m.textContent=t;m.classList.toggle("err",!!bad);}else if(bad)toast(t);},text=el.value.trim(),old=i.opsNotes||"",b=i[k]||{},open=!!b.at&&!b.doneAt;
  if(!text){say("אין הערה לשליחה",true);el.focus();return;}
  const add=b.at?newLines(text,b.text):newLines(text,old);
  if(open&&!add){say(`אין תוספת. ההערה כבר ממתינה ל${n}.`,true);return;}
  bellBusy=true;drawBellBtns();say("שולח…");let saved=false;
  try{if(text!==old){await db.collection("installs").doc(id).update({opsNotes:text,opsNotesAt:now(),updatedAt:now(),updatedBy:me&&me.id||null});i.opsNotes=text;}saved=true;
    const v={at:now(),byName:myNm||"",toName:n,text,added:[open?b.added:"",add].filter(Boolean).join("\n")||text};
    await bellWrite(id,k,v,`פעמון ל${n}: `+(add||text).slice(0,300));setBell(id,k,v);
    const ls=await HZ.bellUsers().catch(()=>null);if(ls)bellUsers=ls;const c=ls&&ls.find(x=>x.id===u.id);
    say(!c?"נרשם, אבל לא ניתן לוודא שההתראה יצאה":c.device?`נשלחה התראה ל${n}`:`נרשם, אבל ל${n} אין מכשיר עם התראות פעילות`,!c||!c.device);
  }catch(_){say(saved?"ההערה נשמרה, אבל ההתראה לא נשלחה. נסו שוב.":"ההערה לא נשמרה ולא נשלחה. נסו שוב.",true);}
  finally{bellBusy=false;drawBellBtns();}}
async function bellDone(btn){const id=btn.dataset.belldone,k=btn.dataset.bk,i=installs.find(x=>x.id===id),b=i&&i[k];if(!b||!b.at||b.doneAt||!W()||btn.disabled)return;btn.disabled=true;
  const v={...b,doneAt:now(),doneBy:myNm||""};
  try{await bellWrite(id,k,v,`הערת תפעול של ${bellWho(k)} סומנה כטופלה`);setBell(id,k,v);const m=$("opsMsg");if(m)m.textContent="";}catch(_){btn.disabled=false;toast("הסימון לא נשמר, נסו שוב.");}}
// קישור התקנה לתיק: קודם לפי מספר הזמנה, אחר כך לפי שם זהה (בלי גרשיים, מקפים ורווחים). רק כשיש תיק אחד מתאים
const sqName=x=>String(x||"").replace(/["'״׳`´’\-–—().,/\s]/g,"").replace(/^משפחת/,"");
const sosOf=r=>[r.soNumber,...String(r.soNumbersAll||"").split(/[^A-Za-z0-9]+/)].filter(x=>/^SO\d+$/.test(x||""));
function fileFor(i,name){const so=i&&(i.soNumber||i.priSo||i.priNotesSo);if(so){const m=allRows.filter(r=>sosOf(r).includes(so));if(m.length===1)return{r:m[0],n:1};}
  const q=sqName(name),m=q?rows.filter(r=>sqName(r.name)===q):[];return{r:m.length===1?m[0]:null,n:m.length};}
function showInstall(id,pre){
  const i=id?installs.find(x=>x.id===id):{status:"planned",...(pre||{})};if(!i)return;
  const w=W(),ro=w?"":"readonly";
  const inst=[...new Set(["חגי","ויקי",...String(settings.contractors||"").split(",").map(x=>x.trim()).filter(Boolean),...installs.map(x=>x.installer).filter(Boolean)])];
  const cl=i.clientId?allRows.find(r=>r.id===i.clientId):null,fnd=cl?{r:null,n:0}:fileFor(i,i.name),sel=(cl||fnd.r||{}).id;
  mini(`<div class="shead"><h2>${id?"התקנה – "+esc(i.name||""):"התקנה חדשה"}</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  ${id&&isOffice()?`<div class="linkrow ibar">${upgBtn("i",i)}${finOpen(i)?finBtn(i):canUpg()?`<button type="button" class="btn sm" data-fin="i:${esc(id)}">סימון "לבירור מול כספים"</button>`:""}</div>`:""}
  <div class="grid">
    <label class="f">שם לקוח<input id="iName" value="${esc(i.name||"")}" list="iClients" ${ro}></label>
    <label class="f">תאריך התקנה<input id="iDate" type="date" value="${esc(i.date||"")}" ${ro}></label>
    <label class="f">הספק מוערך (קו״ט)<input id="iKw" inputmode="decimal" value="${esc(i.kw||"")}" ${ro}></label>
    <label class="f">סוג פאנל<input id="iPanel" value="${esc(i.panel||"")}" ${ro}></label>
    <label class="f">סוג ממיר<input id="iInv" value="${esc(i.inverter||"")}" ${ro}></label>
    <label class="f">ביתי / מסחרי / חקלאי<select id="iSite" ${w?"":"disabled"}><option value="">${(()=>{const a=siteOf({...i,siteType:""}).v;return a?"אוטומטי – "+esc(a):"לא נקבע";})()}</option>${SITE.map(x=>`<option ${x===i.siteType?"selected":""}>${x}</option>`).join("")}</select></label>
    <label class="f">מתקין<input id="iInst" value="${esc(i.installer||"")}" list="iInstL" ${ro}></label>
    <label class="f">סטטוס<select id="iStatus" ${w?"":"disabled"}>${IST.map(([k,l])=>`<option value="${k}" ${k===(i.status||"planned")?"selected":""}>${l}</option>`).join("")}</select></label>
    ${id?`<div class="full folm" id="iFol" data-iid="${esc(id)}" hidden></div>`:""}
    <label class="f">חודש (אם אין עדיין תאריך)<input id="iMonth" type="month" value="${esc(i.month||(i.date||"").slice(0,7)||ym(bMonth||new Date()))}" ${ro}></label>
    <div class="f full"><div class="opsh"><label for="iOps">הערות תפעול</label>${w&&id?`<span class="hint">עדכון:</span><span id="bellBtns" class="opsbs" role="group" aria-label="שליחת ההערה למשתמש משרד" data-iid="${esc(id)}"></span>`:""}<span class="hint" id="opsMsg" role="status"></span></div><textarea id="iOps" ${ro}>${esc(i.opsNotes||"")}</textarea>${id?`<div id="iBell" data-iid="${esc(id)}" style="margin-top:6px" hidden></div>`:""}</div>
    <label class="f full">סטטוס גבייה<input id="iPay" value="${esc(i.payStatus||"")}" ${ro}></label>
    <label class="f full">קישור לתיק<select id="iClient" ${w?"":"disabled"}><option value="">ללא תיק</option>${rows.concat([cl||fnd.r].filter(r=>r&&r.removedAt)).sort((a,b)=>String(a.name).localeCompare(String(b.name),"he")).map(r=>`<option value="${esc(r.id)}" ${r.id===sel?"selected":""}>${esc(r.name)}${r.address?" · "+esc(r.address):""}${r.soNumber?" · "+esc(r.soNumber):""}${r.removedAt?" (הוסר מהרשימה)":""}</option>`).join("")}</select>${fnd.r?'<span class="hint">התיק זוהה אוטומטית. הקישור יישמר בלחיצה על שמירה.</span>':!cl&&fnd.n>1?`<span class="hint">יש ${fnd.n} תיקים בשם הזה. צריך לבחור לפי מספר ההזמנה.</span>`:""}</label>
  </div>
  <datalist id="iClients">${rows.map(r=>`<option value="${esc(r.name)}">`).join("")}</datalist><datalist id="iInstL">${inst.map(x=>`<option value="${esc(x)}">`).join("")}</datalist>
  ${id?xlInstBox(i,cl):""}
  ${Array.isArray(i.log)&&i.log.length?`<section class="blk"><h3>לוג ההתקנה</h3>${i.log.map(x=>`<p style="margin:4px 0">${esc(x.text||"")} <span class="hint">· נרשם ${fmtD(x.at)}${x.by?" · "+esc(x.by):""}</span></p>`).join("")}</section>`:""}
  ${id?instAll.filter(x=>x.dupOf===id).map(x=>`<div class="linkrow"><span class="hint">אוחדה עם שורה כפולה: ${esc(x.name||"")}${x.date?" "+fmtIso(x.date):""}${x.dupByName?" · "+esc(x.dupByName):""}</span>${w&&isOffice()?`<button class="btn sm" type="button" data-dupsplit="${esc(x.id)}">הפרדה</button>`:""}</div>`).join(""):""}
  <p class="hint">תיק מקושר עם תאריך – תאריך הכניסה לביצוע בתיק מתעדכן גם הוא.</p>
  <div class="actions">${w&&id?`<button class="btn sm danger" type="button" data-instdelask>מחיקה</button><span id="iDelZone"></span>`:"<span></span>"}${cl?`<button class="btn sm" type="button" data-open="${esc(cl.id)}" data-closemini>פתיחת התיק</button>`:""}${w?`<button class="btn primary" type="button" data-instsave="${esc(id||"")}">שמירה</button>`:""}</div><p class="hint" id="iMsg"></p>`,(ISC[i.status||"planned"]||ISC.planned).c);drawMiniFol();drawMiniBell();
}
document.addEventListener("change",e=>{if(e.target.dataset&&e.target.dataset.apcon)setCon(e.target);if(e.target.id==="iStatus")$("miniSheet").style.setProperty("--c",(ISC[e.target.value]||ISC.planned).c);if(e.target.id==="iStatus")drawMiniFol();});
// שורות פתוחות בלוח בלי תיק, שנראות כמו הלקוח הזה: כתיב דומה (מצוינים / מצויינים), או אותו הספק עם מילה משותפת
const simN=s=>norm(s).replace(/יי/g,"י").replace(/וו/g,"ו").split(" ").filter(t=>t.length>1);
function simInst(r){const T=simN(r.name),kw=+r.dcKw||0;if(!T.length)return[];
  return installs.filter(i=>!i.clientId&&i.status!=="done").map(i=>{const Y=simN(i.name),n=T.filter(t=>Y.includes(t)).length,k=kw&&Math.abs((+i.kw||0)-kw)<.1;return{i,n,k,ok:n>=2||(n&&k)};}).filter(x=>x.ok).sort((a,b)=>(b.k-a.k)||(b.n-a.n)).slice(0,5);}
function simBox(r,S){mini(`<div class="shead"><h2>זו אולי אותה התקנה</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b>${r.dcKw?` · ${esc(r.dcKw)} קו״ט`:""}</p><p class="hint">בלוח כבר יש ${S.length===1?"שורה דומה":"שורות דומות"} בלי תיק. חיבור לשורה קיימת מונע רישום כפול.</p>${S.map(({i,k})=>`<button type="button" class="simb" data-simlink="${esc(i.id)}" data-cid="${esc(r.id)}"><b>${esc(i.name)}</b><span>${[i.date?fmtIso(i.date):"בלי תאריך",i.kw&&i.kw+" קו״ט"+(k?" – אותו הספק":""),(ISC[i.status]||ISC.planned).l,i.installer].filter(Boolean).map(esc).join(" · ")}</span></button>`).join("")}<div class="actions"><span></span><button class="btn sm" type="button" data-fileinst="${esc(r.id)}" data-sure="1">לא, זו התקנה נוספת</button></div>`,"var(--g3)");}
document.addEventListener("click",async e=>{const b=e.target.closest&&e.target.closest("[data-simlink]");if(!b||!W()||!isOffice())return;const i=installs.find(x=>x.id===b.dataset.simlink),r=rows.find(x=>x.id===b.dataset.cid);if(!i||!r)return;b.disabled=true;
  try{await db.collection("installs").doc(i.id).update({clientId:r.id,...(!i.date&&r.execDate?{date:r.execDate,month:r.execDate.slice(0,7)}:{}),updatedAt:now(),updatedBy:me&&me.id||null});await HZ.pull().catch(()=>{});say2("השורה חוברה לתיק");showInstall(i.id);}catch(er){logErr(why(er),"link install");toast("החיבור לא נשמר, נסו שוב");b.disabled=false;}});
/* ---------- בדיקה מול פריוריטי ---------- */
let priSync={};
function priTag(r){const p=priOf(r),c=connAt(r),k=isConn(r);if(!p&&!c)return"";
  return k&&p!=="מחובר"?`<span class="tag miss">חובר ${fmtIso(c)}, ובפריוריטי עדיין "${esc(p||"לא ידוע")}"</span>`:`<span class="tag ${k?"ok":""}"><i>סטטוס בפריוריטי:</i> ${esc(p||"לא ידוע")}</span>${c&&!k?`<span class="tag"><i>חיבור מונים:</i> ${fmtIso(c)}</span>`:""}`;}
const PRK={"PV לא שולם":0,"PV שולם":1,"מוכנות כספית":2,"מאושרת לבצוע":3,"מאושרת לביצוע":3,"התקנה":4,"סיום התקנה":5,"מחובר":6};
const PG=[["notClosed","חובר, ובפריוריטי עוד לא נסגר","לעדכן בפריוריטי לסטטוס \"מחובר\""],["notBoard","בהתקנה או הסתיים בפריוריטי, ואין שורה בלוח","לפתוח שורה בלוח, או לתקן את הסטטוס בפריוריטי"],["ahead","בלוח מתקדם יותר מאשר בפריוריטי","לקדם את הסטטוס בפריוריטי"],["behind","בפריוריטי הסתיים, ובלוח עדיין לא","לבדוק ולסגור בלוח"],["stop","מוקפא או מבוטל בפריוריטי, והתיק פעיל","להסיר את התיק, או להחזיר את ההזמנה בפריוריטי"],["noSo","בלי מספר הזמנה, ולכן אי אפשר לבדוק","להוסיף מספר הזמנה לתיק"]];
function priGap(r){const p=priOf(r),b=boardSt(r),n=PRK[p];if(!r.soNumber)return"noSo";if(!p)return"";if(isConn(r))return p==="מחובר"?"":"notClosed";
  if(/מוקפא|מבוטלת/.test(p))return"stop";if(n===undefined)return"";if(n>=4&&!b)return"notBoard";if(n>=5&&b!=="done")return"behind";if(b==="done"&&n<5||b==="inprogress"&&n<4)return"ahead";return"";}
const priGaps=()=>{const o={};rows.forEach(r=>{const g=priGap(r);if(g)(o[g]=o[g]||[]).push(r);});return o;};
function showGaps(){const G=priGaps(),t=priSync.at;mini(`<div class="shead"><h2>בדיקה מול פריוריטי</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint" ${t&&now()-t>2*DAY?'style="color:var(--bad)"':""}>${t?`הסטטוסים נקראו מפריוריטי ב-${fmtD(t)} ${new Date(t).toTimeString().slice(0,5)}. מתעדכן בכל יום עבודה בבוקר.${now()-t>2*DAY?" הקריאה מתעכבת.":""}`:"הסטטוסים עוד לא נקראו מפריוריטי."}</p>${PG.filter(([k])=>G[k]).map(([k,l,f],i)=>`<details class="insd" ${i<2?"open":""}><summary>${l} (${G[k].length})</summary><p class="hint">${f}</p>${G[k].map(r=>`<button type="button" class="simb" data-open="${esc(r.id)}" data-closemini><b>${esc(r.name||"ללא שם")}</b><span>${[r.soNumber,priOf(r)&&"בפריוריטי: "+priOf(r),connAt(r)&&"חיבור מונים "+fmtIso(connAt(r)),boardOf(r)[0]&&"בלוח: "+(ISC[boardOf(r)[0].status]||ISC.planned).l].filter(Boolean).map(esc).join(" · ")}</span></button>`).join("")}</details>`).join("")||"<p>אין פערים. כל התיקים תואמים לפריוריטי.</p>"}`,"var(--g2)");}
document.addEventListener("click",e=>{if(e.target.closest&&e.target.closest("[data-prigaps]")&&isOffice())showGaps();});
/* ---------- כפילויות בלוח ---------- */
// שתי שורות הן כנראה אותה התקנה: אותו תיק או אותו מספר הזמנה, או שם דומה עם אותו הספק. לשתיהן מספרי הזמנה שונים – לא כפילות. שורה פתוחה אחת לפחות
const DSKIP=new Set(["מסלול","ירוק","חיובית","חלקית","מתחם","חלקה","משק","תוספת","אגירה","סככה","סככת","סכבה","גג","בעמ","בטון","רעפים","אסכורית","מושב","קיבוץ"]);
const dTok=s=>simN(s).filter(t=>!DSKIP.has(t)&&!/^\d+$/.test(t));
const iSos=i=>{const c=cliById(i.clientId);return[i.soNumber,i.priSo,i.priNotesSo,(i.priSt||{}).so,c&&c.soNumber].filter(Boolean);};
const iKw=i=>+i.kw||+((cliById(i.clientId)||{}).dcKw)||0,iDay=i=>Date.parse(i.date||(i.month?i.month+"-15":""))/DAY;
const notDup=(a,b)=>(a.notDup||[]).includes(b.id)||(b.notDup||[]).includes(a.id);
function dupWhy(a,b){if(a.status==="done"&&b.status==="done"||notDup(a,b))return"";
  if(a.clientId&&a.clientId===b.clientId)return"אותו תיק";const X=iSos(a),Y=iSos(b);if(X.some(s=>Y.includes(s)))return"אותו מספר הזמנה";if(X.length&&Y.length)return"";
  const d=Math.abs(iDay(a)-iDay(b));if(d>120)return"";const p=dTok(a.name),q=dTok(b.name),n=p.filter(t=>q.includes(t)).length,k=iKw(a),l=iKw(b);
  if(!n)return"";if(k&&l)return n>=2&&Math.abs(k-l)<.1?"שם דומה ואותו הספק":"";const u=s=>(String(s).match(/\d+/g)||[]).join();if(u(a.name)!==u(b.name))return"";return n>=2||(n===p.length&&n===q.length)?"שם דומה, וחסר הספק להשוואה":"";}
function dupPairs(){const L=installs.filter(i=>i.name),o=[];for(let x=0;x<L.length;x++)for(let y=x+1;y<L.length;y++){if(L[x].status==="done"&&L[y].status==="done")continue;const w=dupWhy(L[x],L[y]);if(w)o.push([L[x],L[y],w]);}return o;}
let dupC=null,dupK=null;const dupList=()=>{if(dupK!==installs||dupC===null||dupC.r!==allRows){dupK=installs;dupC={r:allRows,l:dupPairs()};}return dupC.l;};
// השורה שנשארת: זו שמהאקסל של דרור (הסנכרון מכיר אותה), ואחר כך המלאה יותר
const dupKeep=(a,b)=>{const s=i=>(/אקסל/.test(i.source||"")?100:0)+["date","kw","panel","inverter","installer","opsNotes","payStatus","clientId"].filter(k=>i[k]).length;return s(b)>s(a)?[b,a]:[a,b];};
const iLine=i=>[i.date?fmtIso(i.date):"בלי תאריך",iKw(i)&&iKw(i)+" קו״ט",(ISC[i.status]||ISC.planned).l,i.installer,iSos(i)[0],i.payStatus].filter(Boolean).map(esc).join(" · ");
function dupFill(k,o){const u={};for(const f of["date","kw","panel","inverter","installer","opsNotes","payStatus","clientId"])if(!k[f]&&o[f])u[f]=o[f];if(u.date)u.month=u.date.slice(0,7);return u;}
// איחוד: שום שורה לא נמחקת. הכפולה מסומנת dupOf ומוסתרת, ואפשר להפריד בחזרה מתוך ההתקנה
async function dupMerge(a,b){const[k,o]=dupKeep(a,b),u=dupFill(k,o),t=now(),h={updatedAt:t,updatedBy:me&&me.id||null};
  await HZ.batch([{op:"update",path:"installs/"+k.id,data:{...u,...h}},{op:"append",path:"installs/"+k.id,data:{log:[{at:t,by:myNm||"",text:`אוחדה עם שורה כפולה: ${o.name||""}${o.date?" "+fmtIso(o.date):""}`}]}},{op:"update",path:"installs/"+o.id,data:{dupOf:k.id,dupAt:t,dupByName:myNm||"",...h}}]);
  if(u.date){const r=cliById(k.clientId||u.clientId);if(r&&r.execDate!==u.date)await patch(r.id,{execDate:u.date});}await HZ.pull().catch(()=>{});return k.id;}
async function dupNo(a,b){await HZ.batch([{op:"update",path:"installs/"+a.id,data:{notDup:[...new Set([...(a.notDup||[]),b.id])],updatedAt:now()}}]);await HZ.pull().catch(()=>{});}
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;if(!isOffice()||!W())return;
  if((b=g("[data-dupyes],[data-dupno]"))){const y=b.hasAttribute("data-dupyes"),[p,q]=(y?b.dataset.dupyes:b.dataset.dupno).split("|").map(x=>installs.find(i=>i.id===x));if(!p||!q)return;b.disabled=true;
    try{if(y){await dupMerge(p,q);say2("השורות אוחדו. אפשר להפריד מתוך ההתקנה");}else await dupNo(p,q);}catch(er){logErr(why(er),"dup");toast("לא נשמר, נסו שוב");b.disabled=false;}return;}
  if((b=g("[data-dupsplit]"))){const o=instAll.find(i=>i.id===b.dataset.dupsplit);if(!o)return;b.disabled=true;
    try{await HZ.batch([{op:"update",path:"installs/"+o.id,data:{dupOf:null,notDup:[...new Set([...(o.notDup||[]),o.dupOf])],updatedAt:now()}}]);await HZ.pull().catch(()=>{});closeMini();say2("השורות הופרדו");}catch(er){logErr(why(er),"dup split");toast("לא נשמר, נסו שוב");b.disabled=false;}return;}
  if((b=g("[data-dupuse]"))){const i=installs.find(x=>x.id===b.dataset.dupuse),d=dupDraft;if(!i||!d)return;b.disabled=true;
    try{const u=dupFill(i,d);await db.collection("installs").doc(i.id).update({...u,updatedAt:now(),updatedBy:me&&me.id||null});if(u.date||i.date){const r=cliById(u.clientId||i.clientId),v=u.date||i.date;if(r&&r.execDate!==v)await patch(r.id,{execDate:v});}dupDraft=null;await HZ.pull().catch(()=>{});say2("הפרטים נוספו לשורה הקיימת");showInstall(i.id);}catch(er){logErr(why(er),"dup use");toast("לא נשמר, נסו שוב");b.disabled=false;}return;}
  if((b=g("[data-dupnew]"))&&dupDraft){b.disabled=true;const d=dupDraft;dupDraft=null;await putInstall(null,d);}});
let dupDraft=null;
function dupAsk(d,L){dupDraft={...d,notDup:L.map(x=>x[0].id)};mini(`<div class="shead"><h2>כבר יש שורה כזאת בלוח</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(d.name)}</b></p><p class="hint">לחיצה על שורה קיימת מוסיפה לה את הפרטים החדשים, בלי לפתוח שורה כפולה.</p>${L.map(([i,w])=>`<button type="button" class="simb" data-dupuse="${esc(i.id)}"><b>${esc(i.name)}</b><span>${iLine(i)}</span><span>${w}</span></button>`).join("")}<div class="actions"><span></span><button class="btn sm" type="button" data-dupnew>לא, זו התקנה נוספת</button></div><p class="hint" id="iMsg"></p>`,"var(--g3)");}
async function saveInstall(id){
  const v=x=>($(x)||{}).value?.trim?.()??"";
  let clientId=v("iClient");const name=v("iName");
  if(!name){$("iName").focus();return;}
  {const o=id&&installs.find(x=>x.id===id);if(!clientId&&!(o&&o.clientId)&&!(o&&fileFor(o,o.name).r)){const f=fileFor(o,name).r;if(f)clientId=f.id;}} // מי שבחר "ללא תיק" – נשאר בלי תיק
  const date=v("iDate"),d={name,date,month:date?date.slice(0,7):v("iMonth"),kw:v("iKw"),panel:v("iPanel"),inverter:v("iInv"),installer:v("iInst"),status:v("iStatus")||"planned",siteType:v("iSite")||null,opsNotes:v("iOps"),payStatus:v("iPay"),clientId:clientId||null,updatedAt:now(),updatedBy:me&&me.id||null};
  {const old=id?installs.find(x=>x.id===id):null;if(!old||(old.opsNotes||"")!==d.opsNotes)d.opsNotesAt=d.opsNotes?now():null;}
  if(!id){const t={...d,id:"new"},L=installs.filter(i=>i.status!=="done").map(i=>[i,dupWhy(t,i)]).filter(x=>x[1]).slice(0,5);if(L.length){dupAsk(d,L);return;}}
  await putInstall(id,d);}
async function putInstall(id,d){const clientId=d.clientId,date=d.date;
  try{if(id)await db.collection("installs").doc(id).update(d);else await db.collection("installs").add({...d,createdAt:now(),createdBy:me&&me.id||null});
    if(clientId&&date){const r=rows.find(x=>x.id===clientId);if(r&&r.execDate!==date)await patch(clientId,{execDate:date,...(d.installer&&!r.contractor?{contractor:d.installer}:{})});}
    closeMini();}catch(_){$("iMsg").textContent="השמירה נכשלה, נסו שוב.";}
}
/* ---------- list ---------- */
const nq=x=>String(x||"").toLowerCase().replace(/["'״׳`]/g,"").replace(/(\d)[\s\-]+(?=\d)/g,"$1");
const qWords=()=>nq($("q").value.trim()).split(/\s+/).filter(Boolean);
const hasAll=(h,w)=>w.every(x=>h.includes(x));
const digits=p=>nq(String(p||"").replace(/\D/g,""));
const hayClient=r=>nq([r.name,projOf(r),clsOf(r).v,r.address,r.phone,r.meterNumber,r.notes,r.pvRef,r.soNumber,r.soNumbersAll,r.contractNo,r.ownerId,r.billName,r.measurer,r.contractor,...(r.pvCandidates||[]).map(c=>c&&c.ref)].join(" "))+" "+digits(r.phone);
const hayInbox=i=>nq([i.name,i.address,i.phone,i.ref,i.so,i.meter,i.assignedTo].join(" "))+" "+digits(i.phone);
const hayInst=i=>nq([i.name,i.soNumber,i.installer,i.opsNotes,i.payStatus,i.panel,i.inverter].join(" "));
let qSel=0;
function renderQRes(){const box=$("qRes"),q=$("q").value.trim(),w=qWords();if(!w.length){box.hidden=true;box.innerHTML="";return;}
  const G=[["תיקים",rows.filter(r=>hasAll(hayClient(r),w)).map(r=>{const st=SC[stage(r)];return{a:`data-open="${esc(r.id)}"`,t:r.name,s:[r.address,r.phone,r.pvRef?"PV "+r.pvRef:"",r.soNumber,st?st.l:""]};})]];
  if(officeRole()){
    G.push(["הזמנות PV בלי תיק",inbox.filter(i=>!i.matched&&hasAll(hayInbox(i),w)).map(i=>({a:`data-ihit="${esc(i.id)}"`,t:i.name,s:[i.address,i.ref?"PV "+i.ref:"",i.so,i.dismissed?"הוסתרה":i.assignedTo?"נשלחה למדידה – "+i.assignedTo:"ממתינה"]}))]);
    G.push(["לוח התקנות",installs.filter(i=>hasAll(hayInst(i),w)).map(i=>({a:`data-inst="${esc(i.id)}"`,t:i.name,s:[i.date?fmtIso(i.date):"לא שובץ",i.installer,(ISC[i.status]||ISC.planned).l]}))]);
  }
  const shown=G.reduce((n,g)=>n+Math.min(g[1].length,8),0);qSel=Math.min(qSel,Math.max(shown-1,0));let k=0;
  box.innerHTML=shown?G.filter(g=>g[1].length).map(([l,h])=>`<div class="grp">${l} (${h.length})</div>`+h.slice(0,8).map(x=>{const i=k++;return `<button type="button" role="option" class="${i===qSel?"on":""}" ${x.a} data-qhit><b>${esc(x.t||"ללא שם")}</b><span>${esc(x.s.filter(Boolean).join(" · "))}</span></button>`;}).join("")+(h.length>8?`<div class="none">ועוד ${h.length-8} – לחדד את החיפוש</div>`:"")).join(""):`<div class="none">לא נמצא דבר שמתאים ל״${esc(q)}״</div>`;
  box.hidden=false;}
function goInbox(id){const i=inbox.find(x=>x.id===id);if(!i)return;if(i.dismissed){showMatch(id);return;}
  $("q").value="";$("qRes").hidden=true;panel="office";itab=i.assignedTo?"sent":"new";renderAll();
  const el=document.getElementById("ib_"+id);if(el){el.classList.add("hit");el.scrollIntoView({block:"center"});setTimeout(()=>el.classList.remove("hit"),4000);}}
function renderList(){if(isOffice()&&stageF==="comp")stageF="all";
  const q=$("q").value.trim();
  const words=qWords();
  let vis=rows.filter(r=>!words.length||hasAll(hayClient(r),words));
  if(!isOffice()&&!words.length)vis=vis.filter(inField);
  if(isOffice()&&upF)vis=vis.filter(r=>isUpg(r)===(upF==="only"));
  if(isOffice()&&clsF!=="all")vis=vis.filter(r=>(clsOf(r).v||"none")===clsF);
  if(words.length){}else if(!isOffice())vis=vis.filter(r=>fSt(r)===stageF);else if(stageF==="incomplete")vis=vis.filter(r=>!["pool","connected"].includes(stage(r))&&missing(r).length);else if(stageF!=="all")vis=vis.filter(r=>stage(r)===stageF);
  const ord={ready:0,approved:1,layout:2,scheduled:3,new:4,installed:5,done:6,connected:7,pool:8};
  const wr=r=>r.installWhen==="now"?0:r.installWhen==="future"?2:1;
  if(!isOffice())vis.sort((a,b)=>wr(a)-wr(b)||String(a.execDate||"9999").localeCompare(String(b.execDate||"9999"))||(+b.order||0)-(+a.order||0));else
  vis.sort((a,b)=>(ord[stage(a)]-ord[stage(b)])||((+b.order||0)-(+a.order||0)));
  $("listTitle").firstChild.textContent=(!isOffice()?(words.length?"תוצאות חיפוש ":stageF==="done"?"עבודות שהסתיימו ":stageF==="comp"?"נדרשת השלמה ":"תיקים לביצוע "):stageF==="all"?"כל התיקים ":SC[stageF].l+" ");
  $("listSum").textContent=(n=>n===1?"תיק אחד":n+" תיקים")((!isOffice()&&!words.length?fPick(vis):vis).length)+(isOffice()&&stageF!=="all"?" · לחיצה נוספת על השלב מבטלת את הסינון":"");
  {const cb=$("clsBar");if(cb){cb.hidden=!isOffice();$("xCliBtn").hidden=!isOffice();if(isOffice()){const base=rows.filter(r=>!words.length||hasAll(hayClient(r),words)),n=k=>base.filter(r=>(clsOf(r).v||"none")===k).length;
    cb.innerHTML=[["all","הכל",base.length],["ביתי","ביתי",n("ביתי")],["מסחרי","מסחרי",n("מסחרי")],["חקלאי","חקלאי",n("חקלאי")],["none","לא ידוע",n("none")]].map(([k,l,c])=>`<button type="button" data-cls="${k}" aria-pressed="${clsF===k}">${l} (${c})</button>`).join("")+upSeg(upF,"data-upsf",base,isUpg);}}}
  {const all=isOffice()||words.length?null:vis;if(all)vis=fPick(vis);if(all)fBar(all,vis);else{$("fBar").hidden=true;$("fMapBox").hidden=true;}}
  lastVis=vis;
  if(!vis.length){const fo=!isOffice()&&!words.length&&fOn();$("list").innerHTML=`<div class="empty">${fo&&FM.rad&&!myPos?(posBusy?"מאתר את המיקום שלך…":"הרדיוס נמדד מהמיקום שלך, והמיקום עוד לא אותר."):fo?"אין הזמנות שמתאימות לסינון."+(FM.rad?" אפשר להגדיל את הרדיוס.":""):!isOffice()&&stageF==="comp"?"אין הזמנות שמחכות להשלמה.":rows.length?"אין תיקים שמתאימים לסינון.":"עדיין אין תיקים."}${fo?`<div style="margin-top:10px">${FM.rad&&myPos?`<button class="btn sm" type="button" data-fkm="${Math.min(500,FM.km*2)}">להגדיל ל-${Math.min(500,FM.km*2)} ק״מ</button> `:""}${FM.rad&&!myPos&&!posBusy?'<button class="btn sm" type="button" data-fagain>לנסות שוב</button> ':""}<button class="btn sm primary" type="button" data-fclear>ניקוי הסינון</button></div>`:""}</div>`;return;}
  if(!isOffice()){$("list").innerHTML=vis.map(fieldCard).join("");return;}
  const LIM=listAll||words.length?vis.length:40,more=vis.length-LIM;
  $("list").innerHTML=vis.slice(0,LIM).map(r=>{
    const s=SC[stage(r)],L=curLay(r),m=missing(r),nav=wazeUrl(r);
    const field=!isOffice();
    return `<article class="card ${isBackup(r)?"bk":""}" style="--c:${s.c}">
      <div class="flgs">${backupBtn(r)}${upgBtn("c",r)}</div>
      <div class="top"><div><h3 class="name">${isReady(r)?LAMP:""}${esc(r.name)} ${clsBadge(r)}${agentTag(r)}</h3><div class="addr">${esc(r.address||"כתובת לא צוינה")}</div></div><span class="chip" style="--c:${s.c}">${s.l}</span></div>
      <div class="meta">
        ${isUpg(r)&&!r.pvApproved?`<span class="tag ok">שדרוג – ללא PV ומונה</span>`:`<span class="tag ${r.pvApproved?"ok":""}">${r.pvApproved?"✓ PV מאושר":"PV: ממתין"}</span>`}${r.soNumber?`<span class="tag"><i>פריוריטי:</i> ${esc(r.soNumber)}</span>`:(isOffice()?`<span class="tag miss">אין מס׳ הזמנה בפריוריטי</span>`:"")}
        ${isOffice()?priTag(r):""}${r.meterNumber?`<span class="tag"><i>מונה:</i> ${esc(r.meterNumber)}</span>`:""}
        ${r.acKw?`<span class="tag"><i>AC:</i> ${esc(r.acKw)} קו"ט</span>`:""}
        ${r.inverter?`<span class="tag"><i>ממיר:</i> ${esc(r.inverter)}</span>`:""}
        ${L?`<span class="tag ${L.status==="approved"?"ok":""}">הצבה v${lays(r).length}${L.status==="approved"?" ✓":""}</span>`:""}
        ${r.execDate?`<span class="tag ok">ביצוע ${fmtIso(r.execDate)}</span>`:""}${repAt(r)?`<span class="tag miss">השטח סיים, נדרשת השלמה: ${esc(compMissing(r).map(x=>x[0]).join(", "))}</span>`:""}
        ${isReady(r)?`<span class="tag ok">מוכן להעברה לקבלן</span>`:""}
        ${isOffice()&&(r.pvApproved||isUpg(r))&&!r.sentToContractorAt&&!isReady(r)&&!isAp(r)&&!begun(r)&&!isConn(r)?`<span class="tag miss">חסר להעברה: ${esc(readyMissing(r).join(", "))}</span>`:""}
        ${r.sentToContractorAt?`<span class="tag ok">הועבר לקבלן ${fmtD(r.sentToContractorAt)}${r.contractor?" · "+esc(r.contractor):""}</span>`:""}
        ${isOffice()&&m.length&&!r.pvApproved&&!isUpg(r)?`<span class="tag miss">חסר: ${esc(m.join(", "))}</span>`:""}
      </div>
      ${stage(r)==="connected"||stage(r)==="installed"?"":whenBtns(r)}
      ${stepsHtml(r,true)}
      ${oldStepsHtml(r,W(),true)}
      <div class="foot"><button class="btn sm blue" type="button" data-open="${esc(r.id)}">פתיחת תיק</button>
        ${field&&nav?`<a class="btn sm" href="${esc(nav)}" target="_blank" rel="noopener">ניווט</a>`:""}
        ${field?`<button class="btn sm" type="button" data-open="${esc(r.id)}" data-jump="report">${r.preRoof&&r.preRoof.at?"✓ דוח טרום־גג":"דוח טרום־גג"}</button>`:""}
        ${r.phone&&telHref(r.phone)?`<a class="btn sm" href="${telHref(r.phone)}" dir="ltr">${esc(r.phone)}</a>`:""}
        ${isOffice()&&W()?`<button class="btn sm" type="button" data-docreq="${esc(r.id)}">${reqOpen(r)?"📄 ממתין לחגי":"📄 מסמכים מחגי"}</button>`:""}
        ${isOffice()&&W()?`<button class="btn sm" type="button" data-rmfile="${esc(r.id)}" style="color:var(--bad);margin-inline-start:auto">הסרת תיק</button>`:""}
      </div></article>`;}).join("")+(more>0?`<button class="btn" type="button" data-listall style="grid-column:1/-1">הצגת כל ${vis.length} התיקים (עוד ${more})</button>`:"");
}
let listAll=false,lastR=[],lastVis=[],lastB=[],lastA=[],lastI=[];
// news from the server is drawn once, and never between press and release (the press would be lost)
let soon=false,press=0;addEventListener("pointerdown",()=>{press=Date.now();},true);for(const ev of["pointerup","pointercancel"])addEventListener(ev,()=>setTimeout(()=>{press=0;},30),true);
// what changed decides what is drawn again: a change on the installation board does not redraw the list of files
let dirty=new Set();
const drawSoon=()=>{if(press&&Date.now()-press<1500){setTimeout(drawSoon,60);return;}soon=false;const d=dirty;dirty=new Set();if(!role)return;
  try{
  if(d.has("clients")||!isOffice()){renderAll();return;}
  renderPipe();if(d.has("inbox")){renderInbox();renderAlerts();}if(d.has("notifs"))renderAlerts();if(d.has("installs")){renderBoard();if(X.tab&&!$("xlBox").querySelector(".xin"))drawXl();}
  if(openId&&!sheetFocused()&&(d.has("installs")||d.has("notifs")))renderFile();if($("q").value.trim())renderQRes();
  }catch(e){console.error(e);logErr(e&&e.stack||e,"render");}},
  renderSoon=k=>{dirty.add(k||"clients");if(soon)return;soon=true;queueMicrotask(drawSoon);};
function renderAll(){xIx=null;renderPanelSwitch();renderPipe();renderXl();if(isOffice()){renderAppr();renderReady();renderAlerts();renderInbox();renderBoard();}renderList();if(openId&&!sheetFocused())renderFile();}
const sheetFocused=()=>{const a=document.activeElement;return a&&$("fileSheet").contains(a)&&/INPUT|TEXTAREA|SELECT/.test(a.tagName);};

/* ---------- file (תיק) ---------- */
const fld=(k,label,r,o={})=>{
  const v=r[k]??"",ro=!W()||(o.office&&!isOffice()&&!o.fieldEdit);
  if(o.select){return `<label class="f ${o.full?"full":""}">${label}<select data-f="${k}" ${ro?"disabled":""}><option value="">לא נקבע</option>${o.select.map(x=>`<option ${x===v?"selected":""}>${esc(x)}</option>`).join("")}${v&&!o.select.includes(v)?`<option selected>${esc(v)}</option>`:""}</select></label>`;}
  if(o.area)return `<label class="f ${o.full?"full":""}">${label}<textarea data-f="${k}" ${ro?"readonly":""} placeholder="${esc(o.ph||"")}">${esc(v)}</textarea></label>`;
  return `<label class="f ${o.full?"full":""}">${label}<input data-f="${k}" value="${esc(v)}" ${ro?"readonly":""} ${o.type?`type="${o.type}"`:""} ${o.ltr?'dir="ltr"':""} placeholder="${esc(o.ph||"")}" ${o.num?'inputmode="decimal"':""}></label>`;
};
const fileLink=(f,label,path)=>f&&f.id?`<div class="filebox"><b>${esc(label)}:</b><a href="#" data-bhref="${esc(f.id)}" target="_blank" rel="noopener" ${path?`data-docview="${esc(path)}" data-doclabel="${esc(label)}"`:bidAttr(f,label)}>${esc(f.name||"קובץ")}</a><span class="hint">${fmtD(f.at)}</span></div>`:"";
function docAt(r,path){if(!r)return null;if(path.startsWith("pvCand:")){const c=(r.pvCandidates||[])[+path.slice(7)];return c&&c.file||null;}return r[path]||null;}
const PDFJS="lib/";
let pdfLib=null,docRun=0,docZoom=1,docPdf=null;
const loadPdf=()=>pdfLib||(pdfLib=new Promise((ok,no)=>{const x=document.createElement("script");x.src=PDFJS+"pdf.min.js";
  x.onload=()=>{if(!window.pdfjsLib){pdfLib=null;no(new Error("pdf"));return;}window.pdfjsLib.GlobalWorkerOptions.workerSrc=PDFJS+"pdf.worker.min.js";ok(window.pdfjsLib);};
  x.onerror=()=>{pdfLib=null;no(new Error("pdf"));};document.head.appendChild(x);}));
const isImg=f=>/^image\/(?!hei[cf])/.test(f.type||"")||(!f.type&&/\.(png|jpe?g|webp|gif)$/i.test(f.name||""));
const isPdf=f=>/pdf/i.test(f.type||"")||/\.pdf$/i.test(f.name||"");
function closeDoc(){docRun++;$("docDlg").hidden=true;$("docSheet").innerHTML="";if(docPdf){try{docPdf.destroy();}catch(_){}docPdf=null;}}
async function paintPdf(run){
  const box=$("docBox");if(!box||!docPdf)return;box.innerHTML="";
  const w=Math.max(260,box.clientWidth-16)*docZoom,dpr=Math.min(2,window.devicePixelRatio||1);
  for(let n=1;n<=docPdf.numPages;n++){
    const pg=await docPdf.getPage(n);if(run!==docRun)return;
    const base=pg.getViewport({scale:1}),vp=pg.getViewport({scale:w/base.width*dpr}),c=document.createElement("canvas");
    c.width=vp.width;c.height=vp.height;c.style.width=w+"px";c.setAttribute("role","img");c.setAttribute("aria-label","עמוד "+n+" מתוך "+docPdf.numPages);
    box.appendChild(c);await pg.render({canvasContext:c.getContext("2d"),viewport:vp}).promise;if(run!==docRun)return;
  }
}
async function showFile(f,label,o={}){
  if(!f||!f.id)return;
  const run=++docRun;docZoom=1;if(docPdf){try{docPdf.destroy();}catch(_){}docPdf=null;}
  const url=await HZ.url(f.id);if(run!==docRun)return;if(!url){toast("אין גישה לקובץ, או שאין חיבור");return;}const dl=url+"&download="+encodeURIComponent(f.name||"file"),img=isImg(f),pdf=isPdf(f),path=o.path||"";
  $("docSheet").innerHTML=`<div class="shead"><h2>${esc(label||"מסמך")} – <bdi>${esc(f.name||"")}</bdi></h2><button class="btn sm" type="button" data-closedoc aria-label="סגירה">✕</button></div>
  <div class="docbox" id="docBox" tabindex="0">${img?`<img src="${esc(url)}" alt="${esc(f.name||"")}">`:pdf?"<p>טוען את המסמך…</p>":"<p>אין תצוגה מקדימה לסוג הקובץ הזה. לחצו על \"הורדה\" ופתחו אותו בתוכנה המתאימה במכשיר.</p>"}</div>
  <div class="actions"><a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">פתיחה בחלון חדש</a><a class="btn sm" href="${esc(dl)}" rel="noopener">הורדה</a>${pdf?`<span class="zoom"><button class="btn sm" type="button" data-zoom="-1" aria-label="הקטנה">−</button><button class="btn sm" type="button" data-zoom="1" aria-label="הגדלה">+</button></span>`:""}${path&&isOffice()&&W()?(o.confirm?`<span class="hint" style="color:var(--bad)">למחוק את הנספח מהתיק?</span><button class="btn sm" type="button" data-docview="${esc(path)}" data-doclabel="${esc(label||"")}">ביטול</button><button class="btn sm" type="button" style="background:var(--bad);color:#fff" data-docdel2="${esc(path)}">כן, למחוק</button>`:`<button class="btn sm" type="button" style="color:var(--bad)" data-docdel="${esc(path)}" data-doclabel="${esc(label||"")}">🗑 מחיקת הנספח</button>`):""}</div>`;
  $("docDlg").hidden=false;
  if(!pdf)return;
  try{
    const [lib,res]=await Promise.all([loadPdf(),fetch(url)]);if(!res.ok)throw new Error("http");
    const data=new Uint8Array(await res.arrayBuffer());if(run!==docRun)return;
    const doc=await lib.getDocument({data,isEvalSupported:false}).promise;if(run!==docRun){doc.destroy();return;}
    docPdf=doc;await paintPdf(run);
  }catch(_){if(run===docRun&&$("docBox"))$("docBox").innerHTML="<p>לא ניתן להציג את המסמך כאן. אפשר לנסות \"פתיחה בחלון חדש\".</p>";}
}
function showDoc(path,label,confirm){const r=rows.find(x=>x.id===openId);showFile(docAt(r,path),label,{path,confirm});}
const bidAttr=(f,label)=>`data-bid="${esc(f.id)}" data-bname="${esc(f.name||"")}" data-btype="${esc(f.type||"")}" data-doclabel="${esc(label||"")}"`;
const upBtn=(key,label,attr)=>assets&&W()?`<button class="btn sm" type="button" ${attr} ${busy[key]?"disabled":""}>${busy[key]?"מעלה…":label}</button>${busy[key+"_err"]?`<span class="hint" style="color:var(--bad)">${esc(busy[key+"_err"])}</span>`:""}`:"";
function photoStrip(r,field,label){
  const ph=(Array.isArray(r[field])?r[field]:[]).filter(p=>p&&p.id);
  const k=field+r.id;
  const add=assets&&W()?`<button class="addph" type="button" data-addphoto="${esc(field)}" ${busy[k]?"disabled":""}>${busy[k]?"מעלה…":"+ "+label}</button>`:"";
  return `<div class="photos">${ph.map((p,i)=>`<button class="th" type="button" data-photo="${esc(field)}" data-i="${i}" title="${esc(p.name||"")}"><img data-bsrc="${esc(p.id)}" alt="${esc(label)}" loading="lazy"></button>`).join("")}${add}${!ph.length&&!add?'<span class="hint">אין תמונות</span>':""}</div>`;
}
// הערת מנהל שעוד לא נשמרה נשארת גם כשהתיק מצויר מחדש, עד שהשמירה מצליחה
let admDraft=null;
for(const ev of["input","change"])document.addEventListener(ev,e=>{if(openId&&(e.target.id==="admText"||e.target.id==="admFlag"))admDraft={id:openId,text:$("admText").value,flag:$("admFlag").value};});
function renderFile(){
  const r=rows.find(x=>x.id===openId)||(isOffice()?allRows.find(x=>x.id===openId):null); // תיק שהוסר נפתח מההתקנה, לצפייה
  if(!r){$("fileDlg").hidden=true;openId=null;return;}
  if(!isOffice()){renderField(r);return;}
  const st=stage(r),s=SC[st],w=W(),off=isOffice();
  const order=["new","ready","layout","approved","scheduled","installed","done","connected"],ci=order.indexOf(st);
  const L=lays(r),P=r.preRoof||{},items=P.items||{};
  const map=mapUrl(r),nav=wazeUrl(r),EF=r.entryForm||{};
  $("fileSheet").style.setProperty("--c",s.c);
  $("fileSheet").innerHTML=`
  <div class="shead"><div><h2 id="fTitle">${esc(r.name||"תיק חדש")} ${clsBadge(r)}${agentTag(r)}</h2>${backupBtn(r)} ${upgBtn("c",r)}<div class="addr">${esc(r.address||"")}${r.order?" · #"+esc(r.order):""}</div></div><button class="btn sm" type="button" data-close>✕ סגירה</button></div>
  ${stepsHtml(r)}
  ${off&&st==="approved"?`<section class="blk" id="sec-inst" style="border-inline-start:4px solid var(--g5)"><h3>מוכן להתקנה <span class="chip" style="--c:var(--ok)">הצבה אושרה${apAt(r)?" "+fmtD(apAt(r)):""}</span></h3><div class="linkrow">${conSel(r)}${instBtn(r)}</div></section>`:""}

  ${(()=>{const A=r.adminNote||{},nd=isNadav()&&w&&off,D=admDraft&&admDraft.id===r.id?admDraft:{text:A.text||"",flag:A.flag||""};return off&&(nd||A.text||A.flag)?`<section class="blk" id="sec-admin" style="border-inline-start:4px solid var(--g4)"><h3>הערת מנהל ${A.at?`<span class="hint">${fmtD(A.at)}${A.byName?" · "+esc(A.byName):""}</span>`:""}</h3>
    ${nd?`<label class="f full"><textarea id="admText" placeholder="הערת מנהל לתיק">${esc(D.text)}</textarea></label><label class="f full">פעולה<select id="admFlag"><option value="">—</option>${ADM_OPTS.map(o=>`<option ${D.flag===o?"selected":""}>${esc(o)}</option>`).join("")}</select></label><div class="linkrow"><button class="btn sm primary" type="button" data-admsave>שמירת הערת מנהל</button><span class="hint">רק נדב יכול לשנות</span></div>`
    :`${A.text?`<p style="margin:4px 0;white-space:pre-wrap">${esc(A.text)}</p>`:""}${A.flag?`<span class="tag ok">${esc(A.flag)}</span>`:""}<p class="hint">רק נדב יכול לשנות.</p>`}</section>`:"";})()}
  <section class="blk"><h3>פרטי לקוח ומיקום</h3><div class="grid">
    ${fld("name","שם לקוח",r,{office:1})}${fld("phone","טלפון",r,{office:1,ltr:1})}
    ${off?fld("contactName","איש קשר (אם שונה משם הלקוח)",r,{office:1,ph:"מוצג לשטח ליד הטלפון"}):""}
    ${fld("address","כתובת",r,{office:1,full:1})}
    ${fld("roofLocation","מיקום הגג הרלוונטי",r,{full:1,area:1,ph:"איזה גג / מבנה, צד, הערות גישה",fieldEdit:1})}
    ${fld("roofGeo","נ״צ או כתובת לניווט",r,{ltr:1,ph:"31.668, 34.571",fieldEdit:1})}
    ${fld("roof","סוג גג",r,{select:ROOF,fieldEdit:1})}${off?fld("measurer","נשלח למדידה אצל",r,{office:1}):""}
    ${off?`<label class="f">אופי הפרויקט<select data-f="structure" ${W()?"":"disabled"}><option value="">${(()=>{const a=projOf({...r,structure:""});return a?"מפריוריטי – "+esc(a):"לא נקבע";})()}</option>${STRUCT.map(x=>`<option ${x===r.structure?"selected":""}>${x}</option>`).join("")}${r.structure&&!STRUCT.includes(r.structure)?`<option selected>${esc(r.structure)}</option>`:""}</select></label>`:""}
    ${off?`<label class="f">ביתי / מסחרי / חקלאי<select data-f="siteClass" ${W()?"":"disabled"}><option value="">${(()=>{const a=clsOf({...r,siteClass:""}).v;return a?"אוטומטי – "+esc(a):"לא ידוע (חסר אופי הפרויקט)";})()}</option>${SITE.map(x=>`<option ${x===r.siteClass?"selected":""}>${x}</option>`).join("")}</select></label>`:""}
    ${off?fld("notes","הערות משרד (השטח לא רואה)",r,{full:1,area:1,office:1}):""}
    ${off||r.fieldNote?fld("fieldNote",off?"הערה לשטח (מוצגת בפאנל השטח)":"הערה מהמשרד",r,{full:1,area:1,office:1}):""}
  </div><div class="linkrow">${map?`<a href="${esc(map)}" target="_blank" rel="noopener">📍 מפה</a>`:""}${nav?`<a href="${esc(nav)}" target="_blank" rel="noopener">🚗 ניווט בוויז</a>`:""}${r.phone&&telHref(r.phone)?`<a href="${telHref(r.phone)}" dir="ltr">${esc(r.phone)}</a>`:""}</div></section>

  <section class="blk"><h3>נתוני הזמנה וחשמל <span class="chip" style="--c:${r.pvApproved||isUpg(r)?"var(--ok)":"var(--g1)"}">${r.pvApproved?"PV מאושר "+(r.pvAt?fmtD(r.pvAt):"")+(r.pvBy?" · לפי "+r.pvBy:""):isUpg(r)?"שדרוג – לא נדרש PV":"ממתין ל-PV"}</span></h3><div class="grid">
    <div class="full">${off?whenBtns(r):""}</div>
    <label class="f full">סוג הזמנה<select data-ordertype ${off&&w?"":"disabled"}><option value="new" ${isUpg(r)?"":"selected"}>התקנה חדשה – נדרשים אישור PV ומספר מונה</option><option value="upgrade" ${isUpg(r)?"selected":""}>שדרוג / תוספת למערכת קיימת – ללא PV וללא מונה</option></select></label>
    ${fld("meterNumber","מספר מונה שעליו נרשמה ההזמנה",r,{office:1,ltr:1})}
    ${fld("acKw","הספק AC (קו״ט)",r,{office:1,num:1})}
    ${fld("dcKw","הספק DC (קו״ט)",r,{office:1,num:1})}
    ${fld("pvRef","מספר אישור / בקשה PV",r,{office:1,ltr:1})}
    ${fld("inverter","סוג ממיר (מההסכם)",r,{select:INV,office:1})}
    ${fld("connection","גודל חיבור",r,{office:1,ph:"3*25"})}
    ${off?fld("ownerId","ת״ז / ח״פ בעל הנכס",r,{office:1,ltr:1})+fld("gushHelka","גוש וחלקה",r,{office:1})+fld("billName","שם בחשבון החשמל",r,{office:1})+fld("contractNo","מס׳ חוזה",r,{office:1,ltr:1})+fld("increaseNo","מס׳ הגדלה",r,{office:1,ltr:1})+fld("connIncrease","גודל חיבור להגדלה",r,{office:1}):""}
    ${fld("panelsAc3","הספק פאנלים (AC*3)",r,{office:1,num:1})}${fld("storageKw","קיבולת אגירה",r,{office:1})}
  </div>
  <div class="linkrow">
    ${fileLink(r.pvFile,"אישור PV","pvFile")}${off?upBtn("pv"+r.id,r.pvFile?"החלפת אישור PV":"📎 צירוף אישור PV",'data-up="pvFile"'):""}
    ${off&&w&&!r.pvApproved?`<button class="btn sm ok" type="button" data-pvok>סימון PV מאושר</button>`:""}
    ${off&&w&&r.pvApproved?`<button class="btn sm" type="button" data-pvundo>ביטול סימון PV</button>`:""}
  </div>
  ${off&&(r.pvCandidates||[]).filter(c=>c&&c.file).length>1?`<div class="pvpick" style="border:2px solid ${r.pvChoiceAt?"var(--ok)":"var(--g3)"};border-radius:10px;padding:8px 10px;margin:8px 0"><b>${r.pvChoiceAt?"אישור ה־PV של התיק נבחר":"נמצאו "+r.pvCandidates.length+" אישורי PV לתיק – הבחירה של אנה"}</b>${r.pvChoiceAt?`<span class="hint"> · נבחר ${esc(r.pvChoiceRef||"")} ${fmtD(r.pvChoiceAt)}${r.pvChoiceByName?" ע״י "+esc(r.pvChoiceByName):""}</span>`:""}${r.pvCandidates.map((c,i)=>!c||!c.file?"":`<div class="linkrow">${fileLink(c.file,"PV "+(c.ref||i+1),"pvCand:"+i)}${off&&w?(r.pvChoiceAt&&r.pvChoiceRef===c.ref?`<span class="tag ok">✓ הנבחר</span>`:`<button class="btn sm ${r.pvChoiceAt?"":"primary"}" type="button" data-pvpick="${i}">בחירה כאישור התיק</button>`):""}</div>`).join("")}</div>`:""}
  ${off?`<div class="linkrow">${fileLink(r.merkazFile,"טופס מרכז (מפריוריטי)","merkazFile")}${r.merkazCheckedAt&&!r.merkazFile?`<span class="hint">טופס מרכז לא נמצא בנספחי פריוריטי (נבדק ${fmtD(r.merkazCheckedAt)})</span>`:""}</div>
  ${r.merkazFile&&r.merkazFile.id?`<div class="linkrow">${r.merkazFieldFile&&r.merkazFieldFile.id&&r.merkazFieldFile.src===r.merkazFile.id?fileLink(r.merkazFieldFile,"מה שהשטח רואה"):`<span class="hint">${mzBusy===r.id?"מכין עותק לשטח ללא מחירים…":"העותק לשטח (ללא מחירים) עוד לא הוכן"}</span>`}${w?`<button class="btn sm" type="button" data-mzmake ${mzBusy?"disabled":""}>${r.merkazFieldFile?"הכנה מחדש":"הכנת עותק לשטח"}</button>`:""}${r.merkazFieldError?`<span class="hint" style="color:var(--bad)">${esc(r.merkazFieldError)}</span>`:""}</div>`:""}
  <div class="linkrow">${fileLink(r.agreementFile,"הסכם","agreementFile")}${upBtn("ag"+r.id,r.agreementFile?"החלפת הסכם":"📎 צירוף הסכם",'data-up="agreementFile"')}</div>`:""}
  </section>

  ${off?`<section class="blk" id="sec-ready"><h3>${isReady(r)?LAMP:""}מוכנות להעברה לקבלן <span class="chip" style="--c:${r.sentToContractorAt?"var(--g2)":isReady(r)||isAp(r)||begun(r)?"var(--ok)":"var(--g3)"}">${r.sentToContractorAt?"הועבר "+fmtD(r.sentToContractorAt):isAp(r)?"הצבה כבר אושרה":begun(r)?"כבר בהתקנה":isReady(r)?"מוכן":readyMissing(r).length+" חסרים"}</span></h3>
    <div class="rdy">${READY_REQ.filter(x=>!(isUpg(r)&&UPG_SKIP.includes(x[0]))).map(([l,f])=>`<span class="tag ${f(r)?"ok":"miss"}">${f(r)?"✓":"✗"} ${esc(l)}</span>`).join("")}</div>
    <div class="linkrow" ${isUpg(r)?"hidden":""}><span class="hint">מונה ייצור לפי תשובת המחלק:</span><span class="yn">${[["כן",true],["לא",false]].map(([l,v])=>`<button type="button" data-prod="${v}" aria-pressed="${r.hasProdMeter===v}" ${off&&w?"":"disabled"}>${l}</button>`).join("")}</span>${r.meterVerify?`<span class="tag miss">מספר המונה מכתב יד – לאמת בשטח</span>`:""}${r.meterSource?`<span class="hint">מונה לפי ${esc(r.meterSource)}</span>`:""}</div>
    <p class="hint" style="margin:6px 0 0">ההעברה לקבלן ידנית בלבד – אנה או נדב בוחרים מתי. האפליקציה לא שולחת לקבלן כלום.</p>
    ${off&&w&&!r.sentToContractorAt&&!isAp(r)&&!begun(r)?(r.manualOk?`<div class="linkrow"><span class="tag ok">✓ אושר ידנית לשליחה לקבלן להצבה ${fmtD(r.manualOk.at)}${r.manualOk.byName?" ע״י "+esc(r.manualOk.byName):""}${r.manualOk.missing&&r.manualOk.missing.length?" · למרות שחסר: "+esc(r.manualOk.missing.join(", ")):""}</span><button class="btn sm" type="button" data-manundo>ביטול אישור ידני</button></div>`:(()=>{const mm=READY_REQ.filter(x=>MAN_SKIP.includes(x[0])&&!x[1](r)&&!(isUpg(r)&&UPG_SKIP.includes(x[0]))).map(x=>x[0]);return mm.length?`<div class="linkrow"><span class="hint">חסר: ${esc(mm.join(", "))}.</span><button class="btn sm ok" type="button" data-manok>כן – לשלוח לקבלן לביצוע הצבה (אישור ידני)</button></div>`:"";})()):""}
    ${off&&w?`<div class="linkrow">${r.sentToContractorAt?`<span class="tag ok">הועבר לקבלן ${fmtD(r.sentToContractorAt)}${r.contractor?" · "+esc(r.contractor):""}${r.sentToContractorByName?" · ע״י "+esc(r.sentToContractorByName):""}</span><button class="btn sm" type="button" data-unsend>ביטול העברה</button>`:((isUpg(r)||r.pvApproved||r.manualOk||admNoPv(r))&&!isAp(r)&&!begun(r)?`<button class="btn sm primary" type="button" data-send="${esc(r.id)}">העברה לקבלן להצבה</button>`:"")}<button class="btn sm" type="button" data-rmfile style="margin-inline-start:auto;color:var(--bad)">הסרת תיק</button></div>`:""}
  </section>

  ${doneAt(r)?(()=>{const p=priState(r);return `<section class="blk" style="border-inline-start:4px solid ${p.k==="none"||p.k==="err"?"var(--bad)":"var(--ok)"}"><h3>${esc(p.t)}</h3><p class="hint" style="margin:0 0 8px;font-size:14px">${esc(p.s)}</p>${priBtn(r,p)}</section>`;})():""}
  <section class="blk" id="sec-priority"><h3>פריוריטי ${r.soNumber?(()=>{const m=priMaterials(r),p=m.filter(x=>!x.done).length;return `<span class="chip" style="--c:${p?"var(--g3)":"var(--ok)"}">${p?p+" ממתינים להעלאה":"הכל הועלה"}</span>`;})():""}</h3>
    <div class="grid">${fld("soNumber","מספר הזמנה מזהה בפריוריטי",r,{office:1,ltr:1,ph:"ימולא אוטומטית מפריוריטי"})}</div>
    ${!r.soNumber?`<p class="hint" style="margin:6px 0 0">${r.soError?`<b style="color:var(--bad)">לא זוהתה הזמנה בפריוריטי:</b> ${esc(r.soError)}${r.soCheckedAt?" (נבדק "+fmtD(r.soCheckedAt)+")":""} – אפשר להזין ידנית.`:`המזהה ימולא אוטומטית בסבב הסנכרון הבא (8:39, 13:39, 19:39 בימים א׳–ה׳) לפי מספר ה־PV או שם הלקוח.`}</p>`:""}${r.soNumbersAll?`<p class="hint" style="margin:4px 0 0">כל ההזמנות של הלקוח: ${esc(r.soNumbersAll)}</p>`:""}
    ${r.soNumber?`<p class="hint" style="margin:8px 0 6px">אחרי לחיצה על "עדכן פריוריטי" החומרים עולים לנספחי ההזמנה בסבב הסנכרון הקרוב (8:39, 13:39, 19:39 בימים א׳–ה׳). כל קובץ עולה פעם אחת.</p>
    <ul class="elog" style="list-style:none;padding:0;margin:0">${priMaterials(r).map(x=>`<li>${x.done?`<b style="color:var(--ok)">✓</b> ${esc(x.label)} <span>· הועלה ${fmtD(x.done)}</span>`:`<b style="color:var(--g3)">○</b> ${esc(x.label)} <span>· ממתין</span>`}</li>`).join("")||'<li><span>אין עדיין חומרים בתיק</span></li>'}</ul>
    ${r.priorityError?`<p class="hint" style="color:var(--bad)">תקלה בהעלאה האחרונה: ${esc(r.priorityError)}</p>`:""}
    ${off&&w?`<div class="linkrow"><button class="btn sm" type="button" data-prinow>${r.priorityRequestedAt&&(!r.priorityLastRun||r.priorityLastRun<r.priorityRequestedAt)?"✓ ממתין לסבב הקרוב":"עדכן פריוריטי"}</button></div>`:""}`:'<p class="hint" style="margin:6px 0 0">אחרי הזנת מספר ההזמנה, החומרים יעלו לנספחים בפריוריטי.</p>'}
  </section>`:""}

  ${off?pkBlock(r):""}
  ${off?`<section class="blk" id="sec-docs"><h3>מסמכים חתומים (חגי) ${issued(r).length?`<span class="chip" style="--c:var(--ok)">${issued(r).length}</span>`:""}</h3>${issued(r).map(d=>`<div class="linkrow">${fileLink({...d.file,at:d.at},d.label)}<span class="hint">${esc(d.byName||"")}${d.eyal?" · סומן: אייל ביצע ובדק":""}</span></div>`).join("")||'<p class="hint">עוד לא הונפקו.</p>'}${reqOpen(r)?`<p class="note"><b>ממתין לחגי:</b> ${esc(reqLeft(r).join(", "))} · ביקש/ה ${esc(r.docReq.byName||"")} ${fmtD(r.docReq.at)}</p>`:""}${w?`<div class="linkrow"><button class="btn sm primary" type="button" data-docreq="${esc(r.id)}">📄 ${reqOpen(r)?"שליחת בקשה חדשה":"בקשת מסמכים מחגי"}</button>${reqOpen(r)?`<button class="btn sm" type="button" data-docreqoff="${esc(r.id)}">ביטול הבקשה</button>`:""}</div>`:""}</section>`:""}
  <section class="blk" id="sec-entry"><h3>טופס כניסה לפרויקט <span class="chip" style="--c:${EF.submittedAt?"var(--ok)":EF.savedAt?"var(--g3)":"var(--g1)"}">${EF.submittedAt?"הוגש "+fmtD(EF.submittedAt):EF.savedAt?"טיוטה "+fmtD(EF.savedAt):"לא מולא"}</span></h3>
    <p class="hint" style="margin:0 0 8px">טופס מתקן – טרם ביצוע: בעל הנכס, פרטי מערכת וחשבון חשמל. נשמר עם לוג שינויים.</p>
    <div class="linkrow"><button class="btn sm blue" type="button" data-ef>${EF.savedAt?"פתיחת הטופס":"מילוי הטופס"}</button>${EF.savedAt?`<button class="btn sm" type="button" data-efcopy>העתקת הטופס כטקסט</button>`:""}</div>
    ${conFile(r)?`<div class="linkrow">${fileLink(conFile(r),"אישור קונסטרוקטור")}<span class="hint">${esc(EF.constructorBy||"")}${off&&conState(r)?" · "+esc(conState(r)):""}</span></div>`:""}
    ${off?`<div id="efLogBox">${efLogHtml()}</div>`:""}
  </section>

  <section class="blk"><h3>תמונות גג</h3>${photoStrip(r,"roofPhotos","תמונת גג")}</section>

  <section class="blk" id="sec-report"><h3>דוח טרום עלייה לגג ${P.at?`<span class="chip" style="--c:var(--ok)">הוגש ${fmtD(P.at)}</span>`:""}</h3>
    <p class="hint" style="margin:0 0 8px">מצב התשתיות באתר לפני תחילת עבודה. מתועד עם תמונות כדי למנוע ויכוחים על נזילות, לוחות לא תקינים וכו׳.</p>
    <div class="chk">${CHECK.map(([k,l])=>`<span class="lbl">${l}</span><span class="tri">${[["ok","תקין"],["issue","בעיה"],["na","לא רלוונטי"]].map(([v,t])=>`<button type="button" data-chk="${k}" data-v="${v}" aria-pressed="${items[k]===v}" ${w?"":"disabled"}>${t}</button>`).join("")}</span>`).join("")}</div>
    <div class="grid" style="margin-top:10px"><label class="f full">ממצאים והערות<textarea data-rep="notes" ${w?"":"readonly"} placeholder="למשל: רטיבות בתקרה בחדר השינה, לוח ללא פחת">${esc(P.notes||"")}</textarea></label></div>
    <div style="margin-top:8px">${photoStrip(r,"reportPhotos","תמונת תיעוד")}</div>
    ${w?`<div class="linkrow"><button class="btn sm ok" type="button" data-repsubmit>${P.at?"עדכון הגשת הדוח":"הגשת הדוח"}</button></div>`:""}
  </section>

  <section class="blk" id="sec-layout"><h3>הצבה ${L.length?`<span class="chip" style="--c:${curLay(r).status==="approved"?"var(--ok)":"var(--g2)"}">גרסה ${L.length} · ${curLay(r).status==="approved"?"אושרה ע״י הלקוח":curLay(r).status==="sent"?"טרם אושרה":"טיוטה"}</span>`:""}</h3>
    ${L.length?L.map((l,i)=>`<div class="lay ${i===L.length-1?"cur":"old"}"><div class="row"><b>גרסה ${i+1}</b>${l.panels?`<span class="tag">${esc(l.panels)} פאנלים</span>`:""}${l.panelType?`<span class="tag">${esc(l.panelType)}</span>`:""}${l.inverter?`<span class="tag">${esc(l.inverter)}</span>`:""}${l.kw?`<span class="tag">${esc(l.kw)} קו״ט</span>`:""}<span class="tag ${l.status==="approved"?"ok":""}">${l.status==="approved"?"✓ אושרה "+fmtD(l.approvedAt)+(l.approvedBy?" · "+esc(l.approvedBy):""):l.status==="sent"?"טרם אושרה ע״י הלקוח":"טיוטה"}</span></div>
      ${l.note?`<div class="hint" style="font-size:14px">${esc(l.note)}</div>`:""}
      ${l.file&&l.file.id?`<div class="row"><a href="#" data-bhref="${esc(l.file.id)}" target="_blank" rel="noopener" ${bidAttr(l.file,"הצבה")} style="color:var(--blue);font-weight:700">${esc(l.file.name||"קובץ הצבה")}</a></div>`:""}
      ${i===L.length-1&&w&&l.status!=="approved"?`<div class="row">${l.status!=="sent"?`<button class="btn sm" type="button" data-laysent>נשלחה ללקוח</button>`:""}<button class="btn sm ok" type="button" data-layok>אושרה ע״י הלקוח</button></div>`:""}
    </div>`).join(""):'<p class="hint">עדיין לא הועלתה הצבה.</p>'}
    ${w&&assets?`<div class="grid" style="margin-top:8px">
      <label class="f">מספר פאנלים<input id="nlPanels" inputmode="numeric" value="${esc(curLay(r)?.panels||"")}"></label>
      <label class="f">הספק (קו״ט)<input id="nlKw" inputmode="decimal" value="${esc(curLay(r)?.kw||"")}"></label>
      <label class="f full">${L.length?"מה השתנה (הוספה / הסרה של פאנלים)":"הערה להצבה"}<input id="nlNote" placeholder="${L.length?"למשל: הוסרו 4 פאנלים בצד צפון בגלל הצללה":""}"></label>
    </div><div class="linkrow">${upBtn("lay"+r.id,L.length?"📐 העלאת הצבה מתוקנת":"📐 העלאת הצבה",'data-up="layout"')}</div>`:""}
  </section>

  <section class="blk"><h3>כניסה לביצוע</h3><div class="grid">
    ${fld("execDate","תאריך כניסה לביצוע",r,{type:"date",office:1})}${fld("contractor","קבלן",r,{office:1,ph:settings.contractors||""})}
  </div><div class="linkrow">${r.execDate?`<span class="tag ok">נעוץ בלוח: ${fmtIso(r.execDate)}</span>`:""}${(()=>{const ex=off&&boardOf(r)[0];return ex?`<span class="tag" style="border-inline-start:4px solid ${(ISC[ex.status]||ISC.planned).c}">בלוח ההתקנות: ${esc((ISC[ex.status]||ISC.planned).l)}${ex.date?" · "+fmtIso(ex.date):""}</span>`:"";})()}${off?`<button class="btn sm" type="button" data-fileinst>${boardOf(r).length?"פרטי ההתקנה בלוח":"+ שיבוץ בלוח ההתקנות"}</button>`:""}</div></section>

  <section class="blk" id="sec-measure"><h3>סטטוס ההצבה <span class="chip" style="--c:${stepOn(r,"simApproved")?"var(--ok)":stepOn(r,"simReady")?"var(--g2)":"var(--g1)"}">${stepOn(r,"simApproved")?"אושרה":stepOn(r,"simReady")?"בוצעה":"טרם בוצעה"}</span></h3>
    ${oldStepsHtml(r,w,false)}
    ${r.measured?`<p class="hint">נמדד${r.measuredAt?" ב־"+fmtD(r.measuredAt):""}</p>`:""}
    ${off&&r.otherText?`<p class="hint" style="font-size:14px">${esc(r.otherText)}</p>`:""}
    <div class="linkrow">${fileLink(r.measureFile,"מדידה סופית","measureFile")}${upBtn("mf"+r.id,r.measureFile?"החלפת קובץ מדידה":"📎 קובץ מדידה",'data-up="measureFile"')}</div>
  </section>

  ${off&&w?`<div class="actions"><button class="btn danger sm" type="button" data-delask>מחיקת התיק</button><span id="delZone"></span></div>`:""}`;
  if(r.removedAt){const F=$("fileSheet");F.querySelectorAll("input,select,textarea,button:not([data-close]):not([data-photo]):not([data-docview]):not([data-bid])").forEach(e=>{e.disabled=true;});
    F.querySelector(".shead").insertAdjacentHTML("afterend",`<div class="folr" style="margin:8px 0"><b>התיק הוסר מהרשימה</b><small>${fmtD(r.removedAt)}${r.removedByName?" · "+esc(r.removedByName):""}${r.removedReason?" · "+esc(r.removedReason):""} · מוצג לצפייה בלבד</small>${w?`<span class="yn2"><button type="button" class="okb" data-unrm="${esc(r.id)}">החזרת התיק</button></span>`:""}</div>`);}
}
function openFile(id,jump){openId=id;fAsk="";fEditLay=false;fLayFile=null;fLay={};watchEfLog(id);$("fileDlg").hidden=false;renderFile();$("fileSheet").scrollTop=0;if(jump){const el=$("sec-"+jump);if(el)el.scrollIntoView({block:"start"});}}
function closeFile(){$("fileDlg").hidden=true;openId=null;}


/* ---------- פאנל שטח: מפת ניווט, נפות ורדיוס ---------- */
// טבלת היישובים והנפות זהה לזו של "תאום טכני"
const NAFA_TOWNS = {
    "שפלה": ["חצב", "באר טוביה", "תלמים", "תלמי מנשה", "ניר ישראל", "קדרון", "בן זכאי", "זיקים", "אשקלון", "קריית גת", "יכיני", "מנוחה", "בני ראם", "עזריקם", "גאליה", "הודיה", "ברכיה", "גני טל", "יד בנימין", "ניר בנים", "אביגדור", "בית עזרא", "עוזה", "שתולים", "שדה עוזיהו", "זבדיאל", "נועם", "נוגה", "אחוזם", "שדה דוד", "עגור", "חמד", "פדיה", "אורות", "גן הדרום", "גני יוחנן", "בית חנן", "תלמי יחיאל", "כנות", "גבעתי", "מבקיעים", "אשדוד", "קריית מלאכי", "גדרה", "יבנה"],
    "נגב": ["מושב נווה", "ישע", "כפר מימון", "שדה ניצן", "פריגן", "פרי גן", "דקל", "שרשרת", "מסלול", "שדי אברהם", "מבטחים", "יושיביה", "עין יהב", "תקומה", "פדויים", "פטיש", "זרועה", "אורים", "פעמי תשז", "רנן", "גילת", "עין הבשור", "כמהין", "בני נצרים", "תלמי יוסף", "בית הגדי", "יבול", "בטחה", "יתד", "רהט", "אשכול", "אילת", "באר שבע", "אופקים", "נתיבות", "שדרות", "דימונה", "ירוחם", "ערד", "מצפה רמון"],
    "איילון": ["עזריה", "משמר איילון", "בני עטרות", "ישרש", "מודיעין עילית", "מצליח", "רמלה", "לוד", "מודיעין", "שוהם"],
    "ירושלים": ["ירושלים", "מעלה אדומים", "שורש", "דולב", "חמרה", "אבן ספיר", "בית שמש", "מבשרת ציון"],
    "שרון": ["איתמר", "אריאל", "טירה", "רעננה", "הרצליה", "נתניה", "כפר סבא", "הוד השרון", "טייבה", "קלנסווה"],
    "דן": ["תל אביב", "רמת גן", "בני ברק", "חולון", "בת ים", "ראשון לציון", "פתח תקווה"],
    "חיפה": ["מגדים", "צרופה", "חיפה", "טירת כרמל"],
    "עמקים": ["מיטב", "ערערה", "עפולה", "יקנעם", "בית שאן", "אום אל-פחם"],
    "גליל וגולן": ["מעונה", "שומרה", "נטועה", "גורן", "עבדון", "טמרה", "שזור", "דובב", "אבן מנחם", "כרמיאל", "צפת", "טבריה", "נהריה", "שלומי", "מעלות", "קצרין", "קריית שמונה", "סחנין"]
};
const NAFA_ORDER=Object.keys(NAFA_TOWNS);
const normTown=x=>String(x||"").replace(/קרית/g,"קריית").replace(/["'״׳]/g,"").replace(/[\-–,]/g," ").replace(/([א-ת])(\d)/g,"$1 $2").replace(/(\d)([א-ת])/g,"$1 $2").replace(/\s+/g," ").trim();
const NAFA_INDEX=(()=>{const m=[];Object.entries(NAFA_TOWNS).forEach(([n,ts])=>ts.forEach(t=>m.push([normTown(t),n])));return m.sort((a,b)=>b[0].length-a[0].length);})();
const townHit=a=>{const h=" "+normTown(String(a||"").replace(/\([^)]*\)/g," "))+" ";return NAFA_INDEX.find(([t])=>h.includes(" "+t+" "));};
function townOf(a){const k=townHit(a);if(k)return k[0];
  let s=String(a||"").replace(/\([^)]*\)/g," ").replace(/[-–]?\s*(גוש|חלקה|מגרש)[\s\S]*$/," ").replace(/משק\s*\d+[א-ת]?/g," ").replace(/(^|\s)(מושב|קיבוץ)\s+/g," ").trim().replace(/[,،]\s*$/,"");
  if(s.includes(","))s=s.split(",").map(x=>x.trim()).filter(Boolean).pop()||"";
  s=s.replace(/["'״׳]/g,"").replace(/\s*\d[\d\/\-]*\s*[א-ת]?\s*$/,"").replace(/^\d+\s*/,"").trim();const m=s.match(/\d+\s+([^\d]+)$/);return (m?m[1]:s).trim();}
const geoXY=t=>{const g=String(t||"").match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);return g?{lat:+g[1],lng:+g[2]}:null;};
const GEOK="hz_geo";let geoMem={};try{geoMem=JSON.parse(localStorage.getItem(GEOK)||"{}")||{};}catch(_){}
const geoKeep=()=>{try{localStorage.setItem(GEOK,JSON.stringify(geoMem));}catch(_){}};
// מיקום של תיק: נעיצה מדויקת, ואם אין – לפי הכתובת (רחוב או יישוב)
function posOf(r){const x=geoXY(r.roofGeo);if(x)return{...x,lvl:"pin"};const a=String(r.address||"").trim();if(!a)return null;if(r.geo&&r.geo.q===a&&isFinite(r.geo.lat)&&isFinite(r.geo.lng))return r.geo;const m=geoMem[a];return m&&m.lat?m:null;}
function nafaOf(r){const k=townHit(r.address);if(k)return k[1];const p=posOf(r);if(!p)return"לא ידוע";const{lat,lng}=p;
  return lat<31.45?"נגב":lat<31.85?(lng>34.9?"ירושלים":"שפלה"):lat<32?(lng>34.85?"איילון":"דן"):lat<32.15?"דן":lat<32.45?"שרון":lat<32.72?(lng>35.05?"עמקים":"חיפה"):lng<35.1&&lat<32.9?"חיפה":"גליל וגולן";}
const kmOf=(a,b)=>{const R=d=>d*Math.PI/180,x=Math.sin(R(b.lat-a.lat)/2)**2+Math.cos(R(a.lat))*Math.cos(R(b.lat))*Math.sin(R(b.lng-a.lng)/2)**2;return 12742*Math.asin(Math.sqrt(x));},kmT=v=>v<10?v.toFixed(1):String(Math.round(v));
// סיכה על המקום, בלי מסלול. באייפון נפתחות המפות של אפל, ובשאר המכשירים גוגל
const pinUrl=r=>{const x=geoXY(r.roofGeo),a=String(r.address||"").trim();if(!x&&!a)return"";
  if(iPhone)return"https://maps.apple.com/?"+(x?`ll=${x.lat},${x.lng}&q=`+encodeURIComponent(a||"האתר"):"q="+encodeURIComponent(a));
  return"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(x?x.lat+","+x.lng:a);};
const pinName=()=>iPhone?"מפות":"גוגל מפות",pinApx=r=>{if(geoXY(r.roofGeo))return false;const p=posOf(r);return p?p.lvl==="town":!/\d/.test(r.address||"");};
// העדפות התצוגה נשמרות במכשיר. ברירת המחדל לרדיוס: 30 ק"מ
const FM=(()=>{try{return{map:false,naf:[],rad:false,km:30,...JSON.parse(localStorage.getItem("hz_fmap")||"{}")};}catch(_){return{map:false,naf:[],rad:false,km:30};}})();
const fmKeep=()=>{try{localStorage.setItem("hz_fmap",JSON.stringify(FM));}catch(_){}};
let myPos=null,posErr="",posBusy=false;
function findMe(){if(posBusy)return;if(!navigator.geolocation){posErr="המכשיר לא מאפשר איתור מיקום";renderList();return;}posBusy=true;posErr="";
  navigator.geolocation.getCurrentPosition(p=>{posBusy=false;myPos={lat:p.coords.latitude,lng:p.coords.longitude,at:now()};renderList();renderPipe();},e=>{posBusy=false;posErr=e.code===1?"אין הרשאה למיקום. לאשר מיקום לאתר בהגדרות הדפדפן ולנסות שוב":"המיקום לא אותר, נסו שוב";renderList();},{enableHighAccuracy:true,timeout:15000,maximumAge:60000});}
// כתובת → נקודה, דרך OpenStreetMap (נשלחת הכתובת בלבד, בלי שם). בקשה אחת לשנייה, ונשמר בתיק כדי שלא יחפשו שוב
let geoRun=false;const geoTried=new Set();
async function geoAsk(q,town){const r=await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=il,ps&accept-language=he"+(town?"&featureType=settlement":"")+"&q="+encodeURIComponent(q),{referrerPolicy:"origin"});if(!r.ok)throw new Error("geo "+r.status);const j=await r.json();await new Promise(x=>setTimeout(x,1100));return j&&j[0]?{lat:+(+j[0].lat).toFixed(6),lng:+(+j[0].lon).toFixed(6)}:null;}
async function geoQueue(){if(geoRun||!db)return;geoRun=true;let n=0;
  try{for(;;){const r=rows.find(r=>inField(r)&&!doneAt(r)&&r.address&&!posOf(r)&&!geoTried.has(r.id));if(!r)break;geoTried.add(r.id);const a=String(r.address).trim(),t=townOf(a);if(!t)continue;
      let g=geoMem["town:"+t];if(!g){g=await geoAsk(t,true)||await geoAsk(t);if(g){geoMem["town:"+t]=g;}}
      if(!g)continue;let best={...g,lvl:"town"};
      const st=a.replace(/\([^)]*\)/g," ").replace(/[-–]?\s*(גוש|חלקה|מגרש)[\s\S]*$/," ").trim();
      if(/\d/.test(st)&&!/משק/.test(st)){const x=await geoAsk(st);if(x&&kmOf(x,g)<8)best={...x,lvl:"street"};}
      geoMem[a]=best;geoKeep();if(W())await patch(r.id,{geo:{...best,q:a}},true);
      if(++n%3===0)renderSoon("clients");}}
  catch(e){logErr(why(e),"geo");}finally{geoRun=false;if(n)renderSoon("clients");}}
const fOpen=()=>rows.filter(r=>inField(r)&&!doneAt(r)&&!bDone(r));
const fOn=()=>FM.naf.length>0||FM.rad||fNoLoc;let fNoLoc=false; // fNoLoc: רק תיקים שמיקומם לא ידוע
function fPick(vis){ // סינון נפה ורדיוס, למפה ולרשימה יחד. תיק שמיקומו לא ידוע לא נספר ברדיוס, ומוצג בכפתור נפרד
  if(fNoLoc)return vis.filter(r=>!posOf(r));
  if(FM.naf.length)vis=vis.filter(r=>FM.naf.includes(nafaOf(r)));
  if(FM.rad)vis=myPos?vis.map(r=>{const p=posOf(r);return[r,p?kmOf(myPos,p):1e9];}).filter(x=>x[1]<=FM.km).sort((a,b)=>a[1]-b[1]).map(x=>x[0]):[];
  return vis;}
function fBar(all,vis){const b=$("fBar"),on=!isOffice();b.hidden=!on;if(!on){$("fMapBox").hidden=true;return;}
  const f=document.activeElement;if(!(f&&f.id==="fKm")){const cnt={};all.forEach(r=>{const n=nafaOf(r);cnt[n]=(cnt[n]||0)+1;});const N=[...NAFA_ORDER,"לא ידוע"].filter(n=>cnt[n]||FM.naf.includes(n));
    b.innerHTML=`${officeRole()?`<div class="fbr upseg" role="group" aria-label="הפאנל של מי"><span class="hint">הפאנל של:</span>${FWHO.map(n=>`<button type="button" data-fwho="${n}" aria-pressed="${fWho===n}">${n}</button>`).join("")}</div>`:""}<div class="fbr"><span class="upseg" role="group" aria-label="תצוגה"><button type="button" data-fmap="0" aria-pressed="${!FM.map}">רשימה</button><button type="button" data-fmap="1" aria-pressed="${FM.map}">🗺 מפה</button></span>
      <span class="frad"><button type="button" class="btn sm tgl" data-frad aria-pressed="${FM.rad}">📍 סביבי</button><label>רדיוס <input id="fKm" type="number" inputmode="numeric" min="1" max="500" value="${FM.km}"> ק״מ</label></span></div>
      ${N.length>1||FM.naf.length?`<div class="fbr upseg" role="group" aria-label="סינון לפי נפה"><button type="button" data-fnaf="" aria-pressed="${!FM.naf.length}">כל הנפות (${all.length})</button>${N.map(n=>`<button type="button" data-fnaf="${esc(n)}" aria-pressed="${FM.naf.includes(n)}">${esc(n)} (${cnt[n]||0})</button>`).join("")}</div>`:""}
      ${fOn()?`<div class="fst" role="status"><span>${FM.rad&&!myPos?posBusy?"מאתר את המיקום שלך…":esc(posErr||"המיקום לא אותר"):fNoLoc?`${vis.length} הזמנות בלי מיקום`:`מוצגות <b>${vis.length}</b> מתוך ${all.length}${FM.naf.length?" · נפת "+esc(FM.naf.join(", ")):""}${FM.rad?` · עד ${FM.km} ק״מ ממך`:""}`}</span><button type="button" class="btn sm" data-fclear>✕ ניקוי הסינון</button></div>`:""}
      ${(()=>{const n=FM.rad&&!fNoLoc?all.filter(r=>!posOf(r)).length:0;return n?`<button type="button" class="fnl" data-fnoloc>${n===1?"הזמנה אחת":n+" הזמנות"} בלי מיקום ידוע – להצגה</button>`:"";})()}${geoRun?'<p class="hint">מאתר כתובות…</p>':""}`;}
  $("fMapBox").hidden=!FM.map;if(FM.map)drawMap(vis);
  if((FM.map||FM.rad)&&all.some(r=>r.address&&!posOf(r)&&!geoTried.has(r.id)))geoQueue();
  if(FM.rad&&!myPos&&!posBusy&&!posErr)findMe();}
let lfP=null;const leaf=()=>lfP||(lfP=new Promise((ok,no)=>{const c=document.createElement("link");c.rel="stylesheet";c.href="lib/leaflet.css";document.head.appendChild(c);const s=document.createElement("script");s.src="lib/leaflet.js";s.onload=()=>ok(window.L);s.onerror=()=>{lfP=null;no(new Error("leaflet"));};document.head.appendChild(s);}));
const tiles=(L,m)=>(m.attributionControl.setPrefix(false),L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap",referrerPolicy:"origin"}).addTo(m));
let fM=null,fLy=null,fSig="",fStops=[];
async function drawMap(vis){let L;try{L=await leaf();}catch(_){$("fMapNote").textContent="המפה לא נטענה, בדקו את החיבור";return;}
  if(!fM){fM=L.map($("fMap")).setView([31.6688,34.5742],9);tiles(L,fM);fLy=L.layerGroup().addTo(fM);}setTimeout(()=>fM.invalidateSize(),60);
  const P=vis.map(r=>({r,p:posOf(r)})).filter(x=>x.p),none=vis.length-P.length,out=[];let cur=myPos,left=P.slice();
  while(left.length){let bi=0,bd=1e9;if(cur)left.forEach((x,i)=>{const d=kmOf(cur,x.p);if(d<bd){bd=d;bi=i;}});const n=left.splice(bi,1)[0];out.push({...n,leg:cur?bd:0});cur=n.p;}
  fStops=out;$("fMapNote").innerHTML=`${out.length} עצירות לפי סדר הקרבה${myPos?" מהמיקום שלך":""}${none?` · ${none} בלי מיקום ידוע`:""}`;$("fRoute").hidden=!out.length;
  const sig=JSON.stringify([out.map(x=>[x.r.id,x.p.lat,x.p.lng,x.p.lvl]),myPos&&[myPos.lat,myPos.lng],FM.rad&&FM.km]);if(sig===fSig)return;fSig=sig;fLy.clearLayers();const seen={},pts=[];
  out.forEach((x,i)=>{const k=x.p.lat.toFixed(4)+","+x.p.lng.toFixed(4),q=seen[k]=(seen[k]||0)+1,an=(q-1)*Math.PI/3,of=q===1?0:.0009*Math.ceil((q-1)/6),ll=[x.p.lat+of*Math.cos(an),x.p.lng+of*Math.sin(an)],r=x.r,nav=wazeUrl(r),gm=pinUrl(r),tel=telHref(r.phone);
    L.marker(ll,{title:r.name||"",icon:L.divIcon({className:"",iconSize:[30,30],iconAnchor:[15,15],html:`<div class="mpin ${x.p.lvl==="pin"?"":"apx"} ${siteDone(r)||curLay(r)?"wk":""}">${i+1}</div>`})}).bindPopup(`<div class="mpop"><b>${i+1}. ${esc(r.name)}</b><span>${esc(r.address||"")}</span><span>נפת ${esc(nafaOf(r))}${myPos?" · "+kmT(kmOf(myPos,x.p))+" ק״מ ממך":""}${x.p.lvl==="pin"?" · מיקום מדויק":x.p.lvl==="street"?" · לפי הרחוב":" · משוער, לפי היישוב"}</span><div class="mbt"><button class="btn sm primary" type="button" data-open="${esc(r.id)}">ביצוע דיווח</button><a class="btn sm" href="${esc(nav)}" target="_blank" rel="noopener">וויז</a><a class="btn sm" href="${esc(gm)}" target="_blank" rel="noopener">${pinName()}</a>${tel?`<a class="btn sm" href="${tel}">חיוג</a>`:""}${waBtn(r,"sm")}</div></div>`,{minWidth:210}).addTo(fLy);pts.push(ll);});
  if(myPos){L.marker([myPos.lat,myPos.lng],{icon:L.divIcon({className:"",iconSize:[22,22],iconAnchor:[11,11],html:'<div class="mme"></div>'})}).bindPopup("המיקום שלי").addTo(fLy);if(FM.rad){const c=L.circle([myPos.lat,myPos.lng],{radius:FM.km*1000,color:"#1b3a8a",weight:1.5,fillOpacity:.05,interactive:false}).addTo(fLy);if(!pts.length){fM.fitBounds(c.getBounds());return;}}}
  const line=myPos?[[myPos.lat,myPos.lng],...pts]:pts;if(line.length>1)L.polyline(line,{color:"#f7941d",weight:4,opacity:.85,dashArray:"8 6",interactive:false}).addTo(fLy);
  if(line.length)fM.fitBounds(L.latLngBounds(line),{padding:[34,34],maxZoom:14});}
// גוגל מקבלת עד 9 עצירות ביניים ויעד
function routeUrl(){const S=fStops.slice(0,10).map(x=>{const g=geoXY(x.r.roofGeo);return g?g.lat+","+g.lng:x.p.lvl==="pin"?x.p.lat+","+x.p.lng:x.r.address;});if(!S.length)return"";const d=S.pop();return"https://www.google.com/maps/dir/?api=1&travelmode=driving&destination="+encodeURIComponent(d)+(S.length?"&waypoints="+encodeURIComponent(S.join("|")):"");}
document.addEventListener("click",e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if(g("[data-fclear]")){FM.naf=[];FM.rad=false;fNoLoc=false;posErr="";fmKeep();renderList();renderPipe();return;}
  if((b=g("[data-fwho]"))){fWho=b.dataset.fwho;renderList();renderPipe();return;}
  if(g("[data-fnoloc]")){fNoLoc=true;renderList();renderPipe();return;}
  if(g("[data-fagain]")){posErr="";findMe();renderList();return;}
  if((b=g("[data-fkm]"))){FM.km=+b.dataset.fkm;fmKeep();renderList();renderPipe();return;}
  if((b=g("[data-fmap]"))){FM.map=b.dataset.fmap==="1";fmKeep();if(FM.map&&!myPos)findMe();renderList();return;}
  if(g("[data-frad]")){FM.rad=!FM.rad;fNoLoc=false;posErr="";fmKeep();if(FM.rad)findMe();renderList();renderPipe();return;}
  if((b=g("[data-fnaf]"))){const n=b.dataset.fnaf;FM.naf=!n?[]:FM.naf.includes(n)?FM.naf.filter(x=>x!==n):[...FM.naf,n];fNoLoc=false;fmKeep();renderList();renderPipe();return;}
  if(g("[data-froute]")){const u=routeUrl();if(u)window.open(u,"_blank","noopener");if(fStops.length>10)toast("גוגל מקבלת עד 10 עצירות – נפתחו 10 הקרובות");return;}
  if((b=g("[data-pinat]"))){pinBox(b.dataset.pinat);return;}});
document.addEventListener("change",e=>{if(e.target.id!=="fKm")return;const v=Math.min(500,Math.max(1,Math.round(+e.target.value||30)));FM.km=v;e.target.value=v;e.target.blur();FM.rad=true;fNoLoc=false;fmKeep();if(!myPos)findMe();renderList();renderPipe();});
// נעיצת המיקום המדויק של האתר
let pM=null;
async function pinBox(id){const r=rows.find(x=>x.id===id);if(!r||!W())return;const x=geoXY(r.roofGeo),p=x||posOf(r);
  mini(`<div class="shead"><h2>נעיצת המיקום המדויק</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint"><b>${esc(r.name)}</b>${r.address?" · "+esc(r.address):""}<br>לגעת במפה או לגרור את הסיכה לגג. וויז והמפות יובילו לנקודה הזאת.</p>
  <div id="pMap" class="fmap"></div><div class="linkrow"><button class="btn sm" type="button" id="pMe">📍 אני עומד באתר</button><span class="hint" id="pMsg" role="status">${x?"יש כבר נעיצה":p?"הסיכה במיקום משוער":"המיקום לא ידוע"}</span></div><div class="actions"><button class="btn sm" type="button" data-closemini>ביטול</button><button class="btn primary" type="button" id="pOk" disabled>שמירת המיקום</button></div>`,"#1b3a8a");
  let L;try{L=await leaf();}catch(_){$("pMsg").textContent="המפה לא נטענה, בדקו את החיבור";return;}if(!$("pMap"))return;if(pM){try{pM.remove();}catch(_){}}
  const c=p||myPos||{lat:31.6688,lng:34.5742};pM=L.map($("pMap")).setView([c.lat,c.lng],x?18:p?(p.lvl==="town"?14:17):10);tiles(L,pM);
  const mk=L.marker([c.lat,c.lng],{draggable:true,icon:L.divIcon({className:"",iconSize:[34,34],iconAnchor:[17,32],html:'<div class="mdrop">📍</div>'})}).addTo(pM);let pt=null;
  const set=(ll,t)=>{pt=ll;mk.setLatLng(ll);$("pOk").disabled=false;$("pMsg").textContent=t||"הנקודה סומנה, נשאר לשמור";};
  pM.on("click",e=>set(e.latlng));mk.on("dragend",()=>set(mk.getLatLng()));setTimeout(()=>pM.invalidateSize(),80);
  $("pMe").onclick=()=>{$("pMsg").textContent="מאתר…";navigator.geolocation?navigator.geolocation.getCurrentPosition(g=>{if(!$("pMap"))return;const ll=L.latLng(g.coords.latitude,g.coords.longitude);myPos={lat:ll.lat,lng:ll.lng,at:now()};pM.setView(ll,18);set(ll,`סומן המיקום שלך, בדיוק של כ-${Math.round(g.coords.accuracy)} מטר`);},()=>{if($("pMsg"))$("pMsg").textContent="המיקום לא אותר. לאשר מיקום בדפדפן, או לסמן על המפה";},{enableHighAccuracy:true,timeout:15000}):0;};
  $("pOk").onclick=async()=>{if(!pt)return;$("pOk").disabled=true;if(await patch(id,{roofGeo:pt.lat.toFixed(6)+", "+pt.lng.toFixed(6)})){await HZ.pull().catch(()=>{});closeMini();say2("המיקום המדויק נשמר");if(openId===id)renderFile();renderList();}else $("pOk").disabled=false;};}

/* ---------- מונה באתר מול המונה שבהזמנה ---------- */
const mNorm=v=>String(v||"").replace(/\D/g,"").replace(/^0+/,"");
const mState=(r,v)=>!mNorm(v)?"":!mNorm(r.meterNumber)?"unk":mNorm(v)===mNorm(r.meterNumber)?"ok":"bad";
function mInfo(r,v){const s=mState(r,v),a=r.meterAsk||{},same=a.at&&mNorm(a.site)===mNorm(v);
  if(s==="ok")return'<span class="mt ok">✓ זהה למונה שבהזמנה</span>';if(s==="unk")return'<span class="mt">אין בהזמנה מספר מונה להשוואה</span>';
  if(s!=="bad")return chkPhotos(r,"meter").length?'<span class="mt">צולם, ולא הוקלד מספר – ההשוואה להזמנה לא נעשתה</span>':"";
  return`<span class="mt bad">✕ שונה מהמונה שבהזמנה (<bdi dir="ltr">${esc(r.meterNumber)}</bdi>)</span>${same&&!a.doneAt?`<span class="mt wait">נשלח לבירור במשרד ${fmtD(a.at)}</span>`:same&&a.result==="order"?'<span class="mt wait">המשרד בדק: המונה שבהזמנה הוא הנכון. לבדוק שוב באתר</span>':W()?'<span class="mt wait">אפשר להמשיך ולדווח. הבירור יישלח למשרד עם הדיווח</span><button class="btn sm" type="button" data-meterask>שליחה לבירור עכשיו</button>':""}`;}
function mDraw(r,v){const i=document.querySelector('[data-fef="siteMeter"]'),b=$("mBox");if(i){const s=mState(r,v);i.classList.toggle("mok",s==="ok");i.classList.toggle("mbad",s==="bad");}if(b)b.innerHTML=mInfo(r,v);}
document.addEventListener("input",e=>{const i=e.target.closest&&e.target.closest('[data-fef="siteMeter"]');if(!i||!openId)return;const r=rows.find(x=>x.id===openId);if(r)mDraw(r,i.value);});
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if((b=g("[data-meterask]"))){const id=openId,r=rows.find(x=>x.id===id),v=(document.querySelector('[data-fef="siteMeter"]')||{}).value||"";if(!r||!W()||mState(r,v)!=="bad")return;b.disabled=true;
    if(await patch(id,{meterAsk:{site:v.trim(),at:now(),byName:myNm||"",order:r.meterNumber||""}})){await notify("meter_"+id+"_"+now(),{type:"meter",to:"anna",clientId:id,text:`מונה שונה באתר – ${r.name||""}: באתר ${v.trim()}, בהזמנה ${r.meterNumber}`});await HZ.pull().catch(()=>{});say2("נשלח לבירור במשרד");const q=rows.find(x=>x.id===id);if(q&&openId===id)mDraw(q,v);}else b.disabled=false;return;}
  if((b=g("[data-meterfix]"))&&isOffice()&&W()){const[res,id]=[b.dataset.meterfix,b.dataset.cid],r=rows.find(x=>x.id===id);if(!r||!r.meterAsk)return;b.disabled=true;
    if(await patch(id,{meterAsk:{...r.meterAsk,doneAt:now(),doneByName:myNm||"",result:res},...(res==="site"?{meterNumber:r.meterAsk.site}:{})})){await HZ.pull().catch(()=>{});say2(res==="site"?"מספר המונה בתיק עודכן":"השטח יראה שהמונה שבהזמנה נכון");}else b.disabled=false;}});

/* ---------- פאנל שטח: כרטיס עם 3 כפתורים, ומסך "ביצוע דיווח" אחד לפי סדר העבודה ---------- */
const ICO={nav:'<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 2 4 21l8-4 8 4z"/></svg>',tel:'<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.4.6 3.6.1.3 0 .7-.2 1z"/></svg>'};
// שיחת וואטסאפ עם הלקוח, ריקה. מספר קווי – הכפתור אפור
const mobOf=p=>{const m=String(p||"").replace(/[\s\-().]/g,"").match(/(?:\+?972|0)(5\d{8})(?!\d)/);return m?"972"+m[1]:"";};
const WAI='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1.3-4A8.3 8.3 0 1 1 8.500 19z"/><path d="M8.500 9.500c.4 3 3 5.500 6 6l1.300-1.600-2.300-1.200-.9.9a6 6 0 0 1-2.300-2.300l.9-.9-1.100-2.300z" fill="currentColor" stroke="none"/></svg>';
function waBtn(r,sz){const m=mobOf(r.phone),c="btn wa"+(sz?" "+sz:""),l=(sz?"":WAI+" ")+(sz?"וואטסאפ":"פתיחת וואטסאפ");
  return m?`<a class="${c}" href="${(matchMedia("(pointer:fine)").matches?"https://web.whatsapp.com/send?phone=":"https://wa.me/")+m}" target="_blank" rel="noopener">${l}</a>`
    :telHref(r.phone)?`<button class="${c}" type="button" disabled title="מספר קווי, בלי וואטסאפ">${l}</button>`:`<button class="${c}" type="button" data-notelb="${esc(r.id)}">${l}</button>`;}
const doneAt=r=>r.workDoneAt||0;
/* דווח סיום וחסרים חומרים: "נדרשת השלמה". השרת (hz_full) מעביר ל"הסתיימו" רק הזמנה מלאה, או אחרי אישור של אנה */
const repAt=r=>doneAt(r)?0:r.workRepAt||0;
const bDone=r=>!doneAt(r)&&(isConn(r)||!repAt(r)&&((r.board||{}).st==="done"||isInst(r))); // הלוח אומר שההתקנה הסתיימה, גם בלי דיווח מהשטח
const fSt=r=>doneAt(r)||bDone(r)?"done":repAt(r)?"comp":"all";
function compMissing(r){const ef=r.entryForm||{},U=isUpg(r),c=curLay(r),rep=k=>(r.reportPhotos||[]).some(p=>p&&p.id&&p.item===k),m=[];
  if(!siteDone(r))m.push(["טופס כניסה לאתר","st2"]);else formLeft(r).forEach(x=>m.push([x,"st2"]));if(mBad(r))m.push(["מספר המונה באתר שונה מההזמנה","st2"]);if(!efPhList(ef,"panelPhotos").length&&!rep("panel"))m.push(["תמונה של לוח החשמל","st2"]);
  if(!U&&!efPhList(ef,"meterPhoto").length&&!rep("meter"))m.push(["תמונה של המונה","st2"]);if(!U&&needProd(r,ef)&&!efPhList(ef,"prodMeterPhoto").length)m.push(["תמונה של מיקום מונה הייצור","st2"]);
  if((r.board||{}).lay0)return m; // כבר בהתקנה, או ששולמו 90%: שלב ההצבה עבר
  if(!c||!c.file||!c.file.id)m.push(["קובץ הצבה","st3"]);else if(layLeft(c).length)m.push(["פרטי ההצבה: "+layLeft(c).join(", "),"st3"]);if(!c||c.status!=="approved")m.push(["אישור הלקוח להצבה","st3"]);return m;}
/* שדה חסר או לא תואם לא עוצר דיווח. טופס או הצבה שנשלחו חלקיים מסומנים partial, וההזמנה לא תעבור ל"הסתיימו" עד שיושלמו (גם בשרת, hz_full) */
const formLeft=r=>(r.entryForm||{}).partial?siteMissing(r).filter(x=>!/^מונה באתר/.test(x)):[];
const layLeft=c=>c&&c.partial?[["panelType","סוג פאנל"],["panels","מספר פאנלים"]].filter(([k])=>!c[k]).map(x=>x[1]):[];
const mBad=r=>mState(r,efNow(r).siteMeter)==="bad";
// מונה שונה: הבירור נשלח למשרד לבד עם הדיווח, פעם אחת לכל מספר
function meterUp(r){const v=String(efNow(r).siteMeter||"").trim().slice(0,40),a=r.meterAsk||{};return mBad(r)&&!(a.at&&mNorm(a.site)===mNorm(v))?{meterAsk:{site:v,at:now(),byName:myNm||"",order:r.meterNumber||""}}:{};}
const meterSay=(id,r,u)=>u.meterAsk?notify("meter_"+id+"_"+now(),{type:"meter",to:"anna",clientId:id,text:`מונה שונה באתר – ${r.name||""}: באתר ${u.meterAsk.site}, בהזמנה ${r.meterNumber}`}):null;
const canFin=()=>W()&&(role==="manager"||/^אנה/.test(myNm||""));
function finState(r){const a=r.finAsk;return!a?"":a.result==="no"?"no":a.result==="ok"?"ok":"wait";}
// "בקשה לסיום בלי השלמה" (השטח) והתשובה של אנה (המשרד)
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if((b=g("[data-finask]"))){const r=rows.find(x=>x.id===b.dataset.finask);if(!r||!W())return;
    mini(`<div class="shead"><h2>בקשה לסיום בלי השלמה</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b><br><span class="hint">חסר: ${esc(compMissing(r).map(x=>x[0]).join(", "))}</span></p><label class="f">למה אי אפשר להשלים?<textarea id="finR" rows="3" maxlength="400" placeholder="למשל: הלקוח לא נמצא, אין גישה ללוח"></textarea></label><p class="hint" id="finM" role="alert"></p><button class="btn primary fwide" type="button" data-finsend="${esc(r.id)}">שליחה לאנה</button>`,"#f08a00");return;}
  if((b=g("[data-finsend]"))){const id=b.dataset.finsend,r=rows.find(x=>x.id===id),t=$("finR").value.trim();if(!r)return;if(t.length<2){$("finM").textContent="לכתוב סיבה קצרה";$("finR").focus();return;}b.disabled=true;
    if(await patch(id,{finAsk:{reason:t,at:now(),byName:myNm}})){await notify("fin_"+id+"_"+now(),{type:"finAsk",to:"anna",clientId:id,text:`בקשה לסיום בלי השלמה – ${r.name||""}: ${t}`.slice(0,290)});await HZ.pull().catch(()=>{});closeMini();say2("הבקשה נשלחה לאנה");if(openId===id)renderFile();}else b.disabled=false;return;}
  if((b=g("[data-finok]"))&&canFin()){const id=b.dataset.finok,r=rows.find(x=>x.id===id);if(!r||!r.finAsk)return;b.disabled=true;if(await patch(id,{finAsk:{...r.finAsk,result:"ok"}})){await HZ.pull().catch(()=>{});say2("הסיום אושר, וההזמנה עברה להסתיימו");}else b.disabled=false;return;}
  if((b=g("[data-finno]"))&&canFin()){const r=rows.find(x=>x.id===b.dataset.finno);if(!r)return;
    mini(`<div class="shead"><h2>הסיום לא מאושר</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b></p><label class="f">הערה לשטח: מה צריך להשלים<textarea id="finN" rows="3" maxlength="400"></textarea></label><button class="btn primary fwide" type="button" data-finnosend="${esc(r.id)}">שליחה לשטח</button>`,"var(--bad)");return;}
  if((b=g("[data-finnosend]"))&&canFin()){const id=b.dataset.finnosend,r=rows.find(x=>x.id===id);if(!r||!r.finAsk)return;b.disabled=true;if(await patch(id,{finAsk:{...r.finAsk,result:"no",note:$("finN").value.trim()}})){await HZ.pull().catch(()=>{});closeMini();say2("ההערה נשלחה לשטח");}else b.disabled=false;return;}
  // "מתי נכנסים?"
  if((b=g("[data-enter]"))){const r=rows.find(x=>x.id===b.dataset.enter);if(!r||!W())return;const D=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d);};
    mini(`<div class="shead"><h2>מתי נכנסים?</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b>${r.address?" · "+esc(r.address):""}</p><div class="linkrow">${[["היום",0],["מחר",1],["מחרתיים",2]].map(([l,n])=>`<button class="btn sm" type="button" data-entd="${D(n)}">${l}</button>`).join("")}</div><label class="f">תאריך הכניסה<input type="date" id="entD" min="${D(0)}" value="${esc(r.execDate>=D(0)?r.execDate:"")}"></label><p class="hint" id="entM" role="alert">התאריך יתעדכן בלוח ההתקנות, ואנה תקבל התראה.</p><button class="btn primary fwide" type="button" data-entsave="${esc(r.id)}">שמירת המועד</button>`,"var(--g2)");return;}
  if((b=g("[data-entd]"))){$("entD").value=b.dataset.entd;return;}
  if((b=g("[data-entsave]"))){const id=b.dataset.entsave,r=rows.find(x=>x.id===id),v=$("entD").value;if(!r)return;if(!parseIso(v)||v<iso(new Date())){$("entM").textContent="לבחור תאריך, מהיום והלאה";$("entM").style.color="var(--bad)";return;}b.disabled=true;
    let ok;if(officeRole()){const L=boardOf(r).filter(i=>i.status!=="done");ok=await patch(id,{fieldDate:v,fieldDateAt:now(),fieldDateBy:myNm,execDate:v,fieldDateBoard:L.length===1?"ok":L.length?"many":"none"});
      if(ok&&L.length===1&&L[0].date!==v)try{await HZ.batch([{op:"update",path:"installs/"+L[0].id,data:{date:v,month:v.slice(0,7),updatedAt:now(),updatedBy:me.id}},{op:"append",path:"installs/"+L[0].id,data:{log:[{at:now(),by:myNm,text:"מועד הכניסה נקבע מפאנל השטח: "+fmtIso(v)}]}}]);}catch(er){logErr(why(er),"enter date");toast("התאריך נשמר בתיק, אבל לא בלוח. נסו שוב");}}
    else ok=await patch(id,{fieldDate:v});
    if(ok){await notify("ent_"+id+"_"+now(),{type:"enter",to:"anna",clientId:id,text:`${myNm||"השטח"} נכנס להתקנה ב-${fmtIso(v)} – ${r.name||""}`});await HZ.pull().catch(()=>{});closeMini();say2("המועד נשמר, והמשרד עודכן");if(openId===id)renderFile();}else b.disabled=false;return;}
  if((b=g("[data-jumpst]"))){const x=$(b.dataset.jumpst);if(x)x.scrollIntoView({behavior:"smooth",block:"start"});}});
const enterBtn=r=>W()&&fSt(r)==="all"?`<button class="btn" type="button" data-enter="${esc(r.id)}">📅 ${r.execDate?"כניסה ב-"+fmtIso(r.execDate):"מתי נכנסים?"}</button>`:"";
const FD={};                                   // what this phone typed and the server may not have returned yet
const fdOf=id=>FD[id]||(FD[id]={ef:{},pre:{},photos:[]});
const efNow=r=>({...(r.entryForm||{}),...fdOf(r.id).ef});
const preNow=r=>{const p=r.preRoof||{},d=fdOf(r.id).pre;return{...p,...d,items:{...(p.items||{}),...(d.items||{})}};};
// no signal on the roof: what was marked stays on the phone (also after closing the app) and is sent when the signal is back
const FDK=()=>"hz_fd_"+(me&&me.id||"");
function fdSave(){try{const keep={};for(const [id,d] of Object.entries(FD))if(d.pending)keep[id]={ef:d.ef,pre:d.pre,pending:d.pending};localStorage.setItem(FDK(),JSON.stringify(keep));}catch(_){}}
function fdLoad(){try{const x=JSON.parse(localStorage.getItem(FDK())||"{}");for(const [id,d] of Object.entries(x))FD[id]={ef:d.ef||{},pre:d.pre||{},photos:[],pending:d.pending||1};}catch(_){}}
async function fdSend(r,what){const D=fdOf(r.id),up={};if(what!=="pre"&&Object.keys(D.ef).length)up.entryForm=efNow(r);if(what!=="ef"&&(Object.keys(D.pre).length))up.preRoof=preNow(r);
  if(!Object.keys(up).length)return true;const ok=await patch(r.id,up,true);
  if(ok){if(D.pending){delete D.pending;fdSave();}delete D.n;delete D.next;}else{D.pending=now();fdSave();D.n=(D.n||0)+1;const w=Math.min(1800e3,30e3*2**(D.n-1));D.next=now()+w;fdPlan(w);if(D.n<3)toast(navigator.onLine===false?"אין קליטה – הסימונים נשמרו בטלפון ויישלחו כשהקליטה תחזור":"השמירה נכשלה – הסימונים נשמרו בטלפון וננסה שוב");}
  return ok;}
const efSend=r=>fdSend(r,"ef"),preSend=r=>fdSend(r,"pre");
let fdBusy=false,fdT=null;
// a failed sending is tried again after half a minute, then 1, 2, 4… up to half an hour; at once when the signal is back
function fdPlan(w){if(fdT)return;fdT=setTimeout(()=>{fdT=null;fdRetry();},w+500);}
async function fdRetry(all){if(fdBusy||!db||!W()||navigator.onLine===false)return;fdBusy=true;
  try{for(const [id,d] of Object.entries(FD)){if(!d.pending)continue;if(!all&&d.next>now()){fdPlan(d.next-now());continue;}const r=rows.find(x=>x.id===id);if(r)await fdSend(r);}}finally{fdBusy=false;}}
addEventListener("online",()=>setTimeout(()=>fdRetry(true),1500));
function chkPhotos(r,k){const ef=efNow(r),rep=(r.reportPhotos||[]).filter(p=>p&&p.id&&p.item===k);
  return k==="panel"?[...efPhList(ef,"panelPhotos"),...rep]:k==="meter"?[...efPhList(ef,"meterPhoto"),...rep]:k==="prod"?efPhList(ef,"prodMeterPhoto"):rep;}
function siteMissing(r){const P=preNow(r),ef=efNow(r),m=[],U=isUpg(r),left=CHECK.filter(([k])=>!(P.items||{})[k]).length;
  if(left)m.push(left===1?"בדיקה אחת שלא סומנה":left+" בדיקות שלא סומנו");
  if(!U){if(!ef.siteMeter&&!chkPhotos(r,"meter").length)m.push("מונה באתר: מספר או תמונה");if(!ef.prodMeter&&r.hasProdMeter==null)m.push("האם יש מונה ייצור");}
  return m;}
const siteDone=r=>!!((r.entryForm||{}).submittedAt&&(r.preRoof||{}).at);
const layState=l=>!l?["אין הצבה","var(--g1)"]:l.status==="approved"?["אושרה ע״י הלקוח","var(--ok)"]:["טרם אושרה","var(--g3)"];
const WHEN={now:["התקנה מידית","#b91c1c","#fee2e2"],future:["התקנה עתידית","#1d4ed8","#dbeafe"]};
const whenTag=r=>WHEN[r.installWhen]?`<span class="when" style="color:${WHEN[r.installWhen][1]};background:${WHEN[r.installWhen][2]};border-color:${WHEN[r.installWhen][1]}">${WHEN[r.installWhen][0]}</span>`:"";
// the field panel only shows it, whoever is looking; it is set in the office panel. Always there, also when the office has not decided yet
const whenField=r=>doneAt(r)?whenTag(r):whenTag(r)||'<span class="tag">מועד התקנה: המשרד טרם קבע</span>';
const whenBtns=r=>`<div class="linkrow" role="group" aria-label="מועד ההתקנה"><span class="hint">מועד התקנה (מוצג לקבלן):</span><span class="yn when2">${Object.entries(WHEN).map(([k,x])=>`<button type="button" data-when="${k}" data-cid="${esc(r.id)}" aria-pressed="${r.installWhen===k}" style="--wc:${x[1]}" ${W()?"":"disabled"}>${x[0]}</button>`).join("")}</span></div>`;
// the contractor works by the PV approval, so it is always there. Two approvals and no choice yet: both are shown, marked as such
// טופס מרכז לשטח: עותק כתמונה, עם הסתרת אזור "תשלום והערות" (מחיר לקילוואט, מקדמה). השטח לא מקבל את המקור
function merkazBlock(r){return r.merkazFieldFile&&r.merkazFieldFile.id?`<div class="linkrow">${fileLink(r.merkazFieldFile,"טופס מרכז")}<span class="hint">ללא מחירים</span></div>`:"";}
function pvBlock(r){if(isUpg(r)&&!r.pvFile)return"";const c=(r.pvCandidates||[]).filter(x=>x&&x.file);
  if(c.length>1&&!r.pvChoiceAt)return `<p class="note" style="margin:10px 0 0"><b>${c.length} אישורי PV לתיק.</b> המשרד עוד לא בחר איזה מהם קובע.</p>${c.map(x=>`<div class="linkrow">${fileLink(x.file,"PV "+(x.ref||""))}</div>`).join("")}`;
  return `<div class="linkrow">${r.pvFile?fileLink(r.pvFile,"אישור PV"):`<span class="tag">${r.pvApproved?"PV אושר, הקובץ עוד לא צורף":"אין עדיין אישור PV"}</span>`}</div>`;}
function fieldCard(r){
  const nav=wazeUrl(r),tel=telHref(r.phone),d=doneAt(r),p=bDone(r)?0:repAt(r),fs=finState(r),L=curLay(r),c=d?"var(--ok)":p?"var(--g3)":siteDone(r)||L?"var(--g2)":"var(--sun)";
  const noTel=!tel&&!d&&!p;
  return `<article class="card fcard ${noTel?"notel":""}" style="--c:${c}" ${noTel?`data-notel="${esc(r.id)}"`:""}><div class="top"><div><h3 class="name">${esc(r.name)} ${clsBadge(r)}</h3>${contactLines(r,nav,tel)}</div>${d?`<span class="chip" style="--c:${c}">נשלח למשרד</span>`:bDone(r)?`<span class="chip" style="--c:var(--ok)">${isConn(r)?"חובר"+(connAt(r)?" "+fmtIso(connAt(r)):""):isInst(r)&&(r.board||{}).st!=="done"?"הסתיימה לפי פריוריטי":"הסתיימה לפי הלוח"}</span>`:p?`<span class="chip" style="--c:${c}">${fs==="wait"?"ממתין לאנה":"נדרשת השלמה"}</span>`:`<button class="neon" type="button" data-open="${esc(r.id)}"><i aria-hidden="true"></i>${siteDone(r)||L?"בעבודה":"לביצוע"}</button>`}</div>
    ${d?`<p class="hint" style="margin:0">התיק נשאר אצלך ואפשר לעדכן אותו.</p>`:""}${FD[r.id]&&FD[r.id].pending?`<p class="hint" style="margin:0;color:var(--bad)">⏳ סימונים שמורים בטלפון ממתינים לקליטה</p>`:""}
    ${p?`<div class="cmis"><b>חסר:</b> ${esc(compMissing(r).map(x=>x[0]).join(", ")||"הכול הושלם, ממתין לעדכון")}${fs==="no"?`<br><b>אנה:</b> ${esc(r.finAsk.note||"הסיום לא אושר, צריך להשלים")}`:fs==="wait"?`<br><b>הבקשה שלך:</b> ${esc(r.finAsk.reason)}`:""}</div>`:""}
    ${!d||r.execDate||isUpg(r)||r.installWhen?`<div class="meta">${whenField(r)}${noTel?`<span class="tag">${r.contactReqAt?"ביקשת מספר נייד "+fmtD(r.contactReqAt):"חסר מספר נייד"}</span>`:""}${r.execDate?`<span class="tag"><i>תאריך ביצוע:</i> ${fmtIso(r.execDate)}</span>`:""}${isUpg(r)?'<span class="tag">שדרוג</span>':""}${picks(r).length&&!d&&pkMine(r)?`<span class="tag ok">🚚 ציוד: ${esc(picks(r).map(p=>p.wh).filter(Boolean)[0]||"מוכן למשיכה")}</span>`:""}${reqOpen(r)&&isHagai()?'<span class="tag miss">📄 המשרד מבקש מסמכים</span>':""}${!d&&FM.rad&&myPos?`<span class="tag">${posOf(r)?kmT(kmOf(myPos,posOf(r)))+" ק״מ ממך":"מיקום לא ידוע"}</span>`:""}</div>`:""}
    ${!d&&!p&&siteDone(r)&&(formLeft(r).length||mBad(r))?`<p class="hint" style="margin:0;color:var(--warnT,#b45309)"><b>להשלים בטופס:</b> ${esc([...formLeft(r),...(mBad(r)?["מונה שונה מההזמנה"]:[])].join(", "))}</p>`:""}
    <div class="steps sm">${[["טופס כניסה",siteDone(r)&&!formLeft(r).length],[(r.board||{}).lay0&&(L||{}).status!=="approved"?"שלב ההצבה עבר":"הצבה אושרה",(L||{}).status==="approved"||!!(r.board||{}).lay0],["העבודה הסתיימה",d||p||bDone(r)]].map(([l,o])=>`<span class="${o?"ok":""}">${o?"✓ ":""}${l}</span>`).join("")}</div>
    <div class="f2 fc2"><button class="btn primary" type="button" data-open="${esc(r.id)}">${p?"השלמת החסר":"ביצוע דיווח"}</button>
      ${nav?`<a class="btn" href="${esc(nav)}" target="_blank" rel="noopener">${ICO.nav} ניווט</a>`:`<button class="btn" type="button" disabled>${ICO.nav} אין כתובת</button>`}
      ${tel?`<a class="btn" href="${tel}">${ICO.tel} חיוג</a>`:`<button class="btn" type="button" ${d?"disabled":`data-notelb="${esc(r.id)}"`}>${ICO.tel} אין מספר</button>`}${waBtn(r)}${p&&W()&&fs!=="wait"?`<button class="btn full" type="button" data-finask="${esc(r.id)}">בקשה לסיום בלי השלמה</button>`:enterBtn(r)?enterBtn(r).replace('class="btn"','class="btn full"'):""}</div></article>`;
}
// כתובת שנפתחת בוויז, ואיש קשר + מספר שנפתחים בחייגן – מתחת לשם הלקוח
function contactLines(r,nav,tel){const who=r.contactName||r.name||"";
  return `${nav?`<a class="addr cl" href="${esc(nav)}" target="_blank" rel="noopener" title="ניווט בוויז">📍 ${esc(r.address||r.roofGeo||"")}</a>`:`<div class="addr">כתובת לא צוינה</div>`}
    ${tel?`<a class="addr cl" href="${tel}" title="חיוג ל${esc(who)}">📞 ${who?esc(who)+" · ":""}<bdi dir="ltr">${esc(r.phone)}</bdi></a>`:""}`;}
function askPhone(id){const r=rows.find(x=>x.id===id);if(!r)return;const a=r.contactReqAt;
  mini(`<div class="shead"><h2>חסר מספר נייד של הלקוח</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b>${r.address?" · "+esc(r.address):""}</p>${a?`<p class="hint">הבקשה נשלחה למשרד ב-${fmtD(a)} בשעה ${new Date(a).toTimeString().slice(0,5)}. כשהמספר יתווסף, כפתור החיוג יופעל.</p>`:'<p class="hint">אפשר לבקש מהמשרד להשלים את המספר.</p>'}${W()?`<button class="btn ${a?"":"primary"} fwide" type="button" data-askphone="${esc(id)}">${a?"לבקש שוב":"בקש מהמשרד"}</button>`:""}`,"#94a3b8");}
document.addEventListener("click",async e=>{
  if(e.target.closest("[data-signew]")){const c=$("sigPad"),o=$("sigOld");if(o)o.remove();if(c){c.hidden=false;sigStrokes=[];sigWire();}e.target.closest("[data-signew]").textContent="ניקוי";return;}
  const cg=e.target.closest("[data-congo]");if(cg&&W()&&CON_ENABLED){await conGo(cg.dataset.congo,cg);return;}
  const ab=e.target.closest("[data-askphone]");if(ab){const id=ab.dataset.askphone,r=rows.find(x=>x.id===id);if(!r)return;ab.disabled=true;
    if(await patch(id,{contactReqAt:now()})){await notify("contact_"+id+"_"+now(),{type:"contact",to:"anna",clientId:id,text:`${myNm} מבקש פרטי קשר של הלקוח ${r.name||""}`});await HZ.pull().catch(()=>{});closeMini();say2("הבקשה נשלחה למשרד");}else ab.disabled=false;return;}
  const b=e.target.closest("[data-notelb]");if(b){askPhone(b.dataset.notelb);return;}
  const c=e.target.closest("[data-notel]");if(c&&!e.target.closest("button,a"))askPhone(c.dataset.notel);
  const tf=e.target.closest("[data-telfind]");if(tf&&isOffice()&&W()){tf.disabled=true;if(await patch(tf.dataset.telfind,{phoneLookupAt:now()})){await HZ.pull().catch(()=>{});say2("הבקשה נרשמה – המספר יגיע בדרך כלל תוך כמה דקות");}else tf.disabled=false;return;}
  const sv=e.target.closest("[data-telsave]");if(sv&&isOffice()&&W()){const i=$("tel_"+sv.dataset.telsave),v=i.value.trim(),n=v.replace(/\D/g,"");if(n.length<9){i.focus();toast("להזין מספר טלפון מלא");return;}
    sv.disabled=true;if(await patch(sv.dataset.telsave,{phone:n.length===10?n.slice(0,3)+"-"+n.slice(3):v}))await HZ.pull().catch(()=>{});else sv.disabled=false;}
});
function say2(t){toast(t);const b=$("toastBox");b.style.background="#15803d";setTimeout(()=>{b.style.background="#d32f2f";},4000);}
let fEditLay=false;
function renderField(r){
  const w=W(),P=preNow(r),it=P.items||{},ef=efNow(r),L=lays(r),cur=curLay(r),U=isUpg(r),nav=wazeUrl(r),tel=telHref(r.phone),ro=w?"":"readonly",dis=w?"":"disabled",d=doneAt(r);
  const row=(l,v)=>v===""||v==null?"":`<div><dt>${l}</dt><dd>${esc(v)}</dd></div>`;
  const thumbs=ps=>ps.map(p=>`<a class="th" href="#" data-bhref="${esc(p.id)}" target="_blank" rel="noopener" ${bidAttr({...p,type:"image/jpeg"},"תמונה")}><img data-bsrc="${esc(p.id)}" alt="" loading="lazy"></a>`).join("");
  const cam=(k,l)=>w?`<button class="addph" type="button" data-fph="${k}" aria-label="הוספת תמונה – ${esc(l)}">${busy["f_"+k]?"מעלה…":"📷 תמונה"}</button>`:"";
  const step=(n,t,chip,c,body,id)=>`<section class="blk fstep ${n===1||c==="var(--ok)"?"okstep":""}" id="${id}"><h3><span class="num">${n===1||c==="var(--ok)"?"✓":n}</span>${t}${chip?`<span class="chip" style="--c:${c}">${chip}</span>`:""}</h3>${body}</section>`;
  const sd=siteDone(r),fl=sd?[...formLeft(r),...(mBad(r)?["מספר המונה שונה מההזמנה"]:[])]:[],showForm=w&&(!L.length||fEditLay),b=cur||{};
  $("fileSheet").style.setProperty("--c",d?"var(--ok)":"var(--sun)");
  $("fileSheet").innerHTML=`<div class="shead"><div><h2 id="fTitle">${esc(r.name||"")}</h2><div class="addr">ביצוע דיווח ${whenField(r)}</div></div><button class="btn sm" type="button" data-close>✕ סגירה</button></div>
  ${step(1,"פרטי הלקוח","","",`${r.fieldNote?`<p class="note" style="white-space:pre-wrap"><b>הערה מהמשרד:</b> ${esc(r.fieldNote)}</p>`:""}
    <dl class="fdl">${row("כתובת",r.address)}${row("איש קשר",r.contactName&&r.contactName!==r.name?r.contactName:"")}${row("טלפון",r.phone)}${row("מיקום הגג",r.roofLocation)}${row("סוג גג",r.roof)}${row("סוג הזמנה",U?"שדרוג":"התקנה חדשה")}${row("הספק AC",r.acKw&&r.acKw+" קו״ט")}${row("הספק DC",r.dcKw&&r.dcKw+" קו״ט")}${row("ממיר",r.inverter)}${row("אגירה",r.storageKw)}${row("גודל חיבור",r.connection)}${row("מונה שבהזמנה",r.meterNumber)}${row("מונה ייצור",r.hasProdMeter===true?"נדרש":r.hasProdMeter===false?"לא נדרש":"")}${row("מס׳ PV",r.pvRef)}${row("תאריך ביצוע",fmtIso(r.execDate))}</dl>
    ${r.meterVerify?'<p class="hint" style="color:var(--bad)">מספר המונה נרשם מכתב יד – לאמת באתר.</p>':""}
    <div class="f2">${nav?`<a class="btn" href="${esc(nav)}" target="_blank" rel="noopener">${ICO.nav} וויז</a><a class="btn" href="${esc(pinUrl(r))}" target="_blank" rel="noopener">📌 ${pinName()}${pinApx(r)?'<small>מיקום משוער</small>':""}</a>`:""}${w?`<button class="btn" type="button" data-pinat="${esc(r.id)}">📍 ${geoXY(r.roofGeo)?"עדכון המיקום המדויק":"נעיצת מיקום מדויק"}</button>`:""}${tel?`<a class="btn" href="${tel}">${ICO.tel} חיוג</a>`:""}${waBtn(r)}${enterBtn(r)}</div>${geoXY(r.roofGeo)?'<p class="hint" style="margin:6px 0 0;color:var(--ok)">✓ ננעץ מיקום מדויק, והניווט מוביל אליו</p>':""}
    ${(r.roofPhotos||[]).some(p=>p&&p.id)?`<p class="hint" style="margin:10px 0 4px">תמונות הגג</p><div class="efph">${thumbs(r.roofPhotos.filter(p=>p&&p.id))}</div>`:""}
    ${pvBlock(r)}${merkazBlock(r)}<div class="linkrow">${fileLink(r.measureFile,"מדידה")}</div>`,"st1")}${pkBlock(r)}
  ${step(2,"טופס כניסה לאתר",sd?(fl.length?"הוגש חלקי ":"הוגש ")+fmtD(r.entryForm.submittedAt):"לא הוגש",sd&&!fl.length?"var(--ok)":"var(--g3)",`
    ${fl.length?`<div class="cmis"><b>נשאר להשלים:</b> ${esc(fl.join(", "))}</div>`:""}${CHECK.map(([k,l])=>`<div class="fchk ${it[k]==="issue"?"bad":""}"><div class="lbl">${l}</div><div class="tri">${[["ok","תקין"],["issue","בעיה"],["na","לא רלוונטי"]].map(([v,t])=>`<button type="button" data-fchk="${k}" data-v="${v}" aria-pressed="${it[k]===v}" ${dis}>${t}</button>`).join("")}</div><div class="efph">${thumbs(chkPhotos(r,k))}${cam(k,l)}</div></div>`).join("")}
    <div class="grid" style="margin-top:12px">
      <div class="f mwrap"><label class="f">מס׳ מונה באתר${U?" (לא חובה)":""}<input data-fef="siteMeter" class="${({ok:"mok",bad:"mbad"})[mState(r,ef.siteMeter)]||""}" dir="ltr" inputmode="numeric" value="${esc(ef.siteMeter||"")}" ${ro}></label><div id="mBox" role="status">${mInfo(r,ef.siteMeter)}</div><div class="efph">${thumbs(chkPhotos(r,"meter"))}${cam("meter","מונה")}</div></div>
      <div class="f" style="font-size:13px;color:var(--muted)">יש מונה ייצור?<br><span class="yn">${["כן","לא"].map(o=>`<button type="button" data-fyn="${o}" aria-pressed="${(ef.prodMeter||(r.hasProdMeter===true?"כן":r.hasProdMeter===false?"לא":""))===o}" ${dis}>${o}</button>`).join("")}</span></div>
      <label class="f full">תקשורת באתר<input data-fef="comm" value="${esc(ef.comm||"")}" placeholder="למשל: אינטרנט ליד הלוח, נדרש ראוטר" ${ro}></label>
      <label class="f full">ממצאים והערות<textarea data-fpre="notes" placeholder="למשל: רטיבות בתקרה בחדר השינה, לוח ללא פחת" ${ro}>${esc(P.notes||"")}</textarea></label></div>
    ${!U&&needProd(r,ef)?`<p class="hint" style="margin:10px 0 4px">מיקום מונה הייצור</p><div class="efph">${thumbs(chkPhotos(r,"prod"))}${cam("prod","מונה ייצור")}</div>`:""}
    ${w?`<button class="btn blue fwide" type="button" data-fsite>${sd?"עדכון הטופס":"הגשת הטופס"}</button><div class="hint" id="fSiteMsg" role="status">${fAsk==="site"?siteAsk(r):"הסימונים נשמרים מיד. אפשר להגיש גם אם חסרים פרטים או תמונות, ולהשלים אחר כך."}</div>`:""}
    ${conMine(r)||conFile(r)?`<div class="conf"><b>אישור קונסטרוקטור</b> <span class="hint">אופציונלי – להזמנה זו בלבד</span>${conFile(r)?`<div class="linkrow">${fileLink(conFile(r),"אישור קונסטרוקטור")}<span class="hint">${esc(r.entryForm.constructorBy||"")}</span></div>`:""}${w&&conMine(r)?`<button class="btn fwide" type="button" ${CON_ENABLED?"data-fcon":"disabled aria-disabled=\"true\""}>📄 ${conFile(r)?"הפקה מחדש של אישור הקונסטרוקטור":"צירוף אישור קונסטרוקטור להזמנה זו בלבד"}</button>${CON_ENABLED?"":'<span class="hint">האפשרות עוד לא פעילה – תופעל בהמשך</span>'}`:""}</div>`:""}`,"st2")}
  ${step(3,"הצבה",L.length?`גרסה ${L.length} · ${layState(cur)[0]}`:"לא הועלתה",layState(cur)[1],`
    ${cur?`<div class="lay cur"><dl class="fdl">${row("סוג פאנל",cur.panelType)}${row("מספר פאנלים",cur.panels)}${row("הספק",cur.kw&&cur.kw+" קו״ט")}${row("ממיר",cur.inverter)}${row("הערה",cur.note)}${row("אושרה",cur.status==="approved"?fmtD(cur.approvedAt)+(cur.approvedBy?" · "+cur.approvedBy:""):"")}</dl>${cur.file?fileLink(cur.file,"קובץ הצבה"):'<span class="hint">לא צורף קובץ</span>'}</div>
      ${w?`<div class="f3 lay3"><button class="btn ${cur.status==="approved"?"ok":""}" type="button" data-fst="approved" aria-pressed="${cur.status==="approved"}">${cur.status==="approved"?"✓ ":""}הצבה אושרה ע״י הלקוח</button><button class="btn ${cur.status!=="approved"?"wait":""}" type="button" data-fst="sent" aria-pressed="${cur.status!=="approved"}">הצבה טרם אושרה</button><button class="btn" type="button" data-fnew aria-expanded="${fEditLay}">עדכון הצבה</button></div>${cur.status==="approved"?`<button class="btn wa fwide" type="button" data-lshare="${esc(r.id)}">${WAI} שיתוף ההצבה המאושרת לקבוצה</button>`:""}`:""}`:""}
    ${showForm?`<div class="grid" style="margin-top:10px">${cur?'<p class="full" style="margin:0"><b>הצבה מעודכנת</b> <span class="hint">– הגרסה הקודמת נשמרת</span></p>':""}
      <label class="f">סוג פאנל<input id="flType" value="${esc(fLay.flType??b.panelType??"")}" placeholder="למשל: AIKO 670"></label><label class="f">סוג ממיר<input id="flInv" list="flInvL" value="${esc(fLay.flInv??(b.inverter||r.inverter||""))}"></label>
      <label class="f">מספר פאנלים<input id="flN" inputmode="numeric" value="${esc(fLay.flN??b.panels??"")}"></label><label class="f">הספק כולל (קו״ט)<input id="flKw" inputmode="decimal" value="${esc(fLay.flKw??b.kw??"")}"></label>
      <label class="f full">${cur?"מה השתנה":"הערה"}<input id="flNote" value="${esc(fLay.flNote??"")}" placeholder="${cur?"למשל: הוסרו 4 פאנלים בצד צפון":""}"></label><datalist id="flInvL">${INV.map(x=>`<option value="${esc(x)}">`).join("")}</datalist></div>
      <div class="linkrow"><button class="btn" type="button" data-flfile>📎 צירוף קובץ הצבה</button><span class="hint" id="flFileL">${fLayFile?esc(fLayFile.name):"PDF, תמונה או שרטוט"}</span></div>
      <button class="btn blue fwide" type="button" data-flsave>${cur?"שמירת ההצבה המעודכנת":"שמירת ההצבה"}</button><div class="hint" id="flMsg" role="alert">${fAsk==="lay"?layAsk(r):""}</div>`:""}
    ${L.length>1?`<details class="hist"><summary>גרסאות קודמות (${L.length-1})</summary>${L.slice(0,-1).map((l,i)=>`<div class="linkrow"><b>גרסה ${i+1}</b>${l.panels?`<span class="tag">${esc(l.panels)} פאנלים</span>`:""}${l.file?fileLink(l.file,"קובץ"):""}</div>`).reverse().join("")}</details>`:""}`,"st3")}
  ${step(4,"סיום עבודה",d?"דווח "+fmtD(d):repAt(r)?"נדרשת השלמה":"",d?"var(--ok)":repAt(r)?"var(--g3)":"",repAt(r)?`<p style="margin:0 0 6px"><b>הסיום דווח ב-${fmtD(repAt(r))}, וההזמנה בלשונית "נדרשת השלמה".</b> כשהכול יושלם היא תעבור לבד ל"הסתיימו".</p><div class="cmis"><b>נשאר להשלים:</b>${compMissing(r).map(([l,s])=>`<button type="button" class="cmb" data-jumpst="${s}">${l} ←</button>`).join("")}</div>${finState(r)==="wait"?`<p class="hint">הבקשה לסיום בלי השלמה נשלחה לאנה ב-${fmtD(r.finAsk.at)}: "${esc(r.finAsk.reason)}". ממתין לתשובה.</p>`:finState(r)==="no"?`<p class="note"><b>אנה לא אישרה:</b> ${esc(r.finAsk.note||"צריך להשלים את החסר")}</p>`:""}${w?`${finState(r)!=="wait"?`<button class="btn wait fwide" type="button" data-finask="${esc(r.id)}">בקשה לסיום בלי השלמה</button>`:""}<button class="btn sm" type="button" data-fundo style="margin-top:8px">ביטול הדיווח</button>`:""}`
     :d?`<p style="margin:0 0 8px"><b>העבודה דווחה כהושלמה והתיק חזר למשרד.</b><br>אפשר לעדכן ולהשלים כאן. התיק נשאר ברשימה שלך, בלשונית "הסתיימו".</p>${w?'<button class="btn sm" type="button" data-fundo>ביטול הדיווח</button>':""}`
     :w?`<button class="btn ok fwide" type="button" data-fdone>דיווח סיום עבודה</button><div id="fDoneBox" role="status">${fAsk==="done"?doneAsk(r):""}</div>`:'<p class="hint">עוד לא דווח סיום.</p>',"st4")}${docBlock(r)}`;
}
let fLayFile=null,fLay={};
// שאלת האישור הפתוחה (site / lay / done). נשמרת כאן כי המסך נבנה מחדש אחרי כל שמירה ברקע, ובלי זה השאלה נעלמה לפני הלחיצה
let fAsk="";
function siteAsk(r){const m=siteMissing(r),x=[...(m.length?["חסר: "+m.join(", ")]:[]),...(mBad(r)?["מספר המונה שונה מההזמנה, והבירור יישלח למשרד"]:[])];
  return x.length?`<span class="cmis" style="display:block"><b>אפשר להגיש גם כך.</b> ${esc(x.join(". "))}. ההזמנה לא תעבור ל"הסתיימו" עד שזה יושלם.</span><button class="btn wait fwide" type="button" data-fsite="go">הגשה בכל זאת</button>`:"הכול מלא, אפשר להגיש.";}
function layMiss(r){const v=(k,d)=>fLay[k]??d??"",b=curLay(r)||{};return[[v("flType",b.panelType),"סוג פאנל"],[v("flN",b.panels),"מספר פאנלים"],[fLayFile||b.file,"קובץ הצבה"]].filter(x=>!x[0]).map(x=>x[1]);}
const layAsk=r=>layMiss(r).length?`<span class="cmis" style="display:block"><b>אפשר לשמור גם כך.</b> חסר: ${esc(layMiss(r).join(", "))}. ההזמנה לא תעבור ל"הסתיימו" עד שזה יושלם.</span><button class="btn wait fwide" type="button" data-flsave="go">שמירה בכל זאת</button>`:"";
function doneAsk(r){const m=compMissing(r).map(x=>x[0]);return`<p style="margin:10px 0 6px">לדווח שהעבודה אצל ${esc(r.name)} הסתיימה?</p>${m.length?`<div class="cmis"><b>אפשר לדווח גם כך. ההזמנה תעבור ל"נדרשת השלמה".</b> חסר: ${esc(m.join(", "))}. אפשר להשלים אחר כך.${mBad(r)?" הבירור על המונה יישלח למשרד.":""}</div>`:""}<button class="btn ok fwide" type="button" data-fdoneyes>כן, העבודה הסתיימה</button>`;}
document.addEventListener("input",e=>{if(/^fl(Type|Inv|N|Kw|Note)$/.test(e.target.id||""))fLay[e.target.id]=e.target.value;});
function pickMany(cb){const p=$("filePick");p.accept="image/*";p.multiple=true;p.value="";pickCb=null;p.onchange=()=>{const fs=[...p.files];p.multiple=false;p.onchange=null;if(fs.length)cb(fs);};p.click();}
async function addFieldPhotos(id,k,fs){
  busy["f_"+k]=true;renderFile();
  try{for(const f of fs){const u=await upload(f,true),lbl=k==="prod"?"מונה ייצור":(CHECK.find(c=>c[0]===k)||["",""])[1],ph={id:u.id,name:lbl,at:now(),item:k},r=rows.find(x=>x.id===id);if(!r)return;const D=fdOf(id);
    if(k==="panel"){D.ef.panelPhotos=[...efPhList(efNow(r),"panelPhotos"),ph];await efSend(r);}
    else if(k==="prod"||(k==="meter"&&!efPhList(efNow(r),"meterPhoto").length)){D.ef[k==="prod"?"prodMeterPhoto":"meterPhoto"]=ph;await efSend(r);}
    else await append(id,"reportPhotos",{...ph,source:"app"});}
  }catch(e){toast((e&&e.msg)||"ההעלאה נכשלה – בדקו את החיבור ונסו שוב");}
  busy["f_"+k]=false;await HZ.pull().catch(()=>{});if(openId===id)renderFile();
}
// the two forms of the old app are kept as they were (entryForm + preRoof), so the office and Priority get the same documents
function submitData(r){const ef=efNow(r),P=preNow(r),t=now(),c=curLay(r)||{};
  ef.date=ef.date||iso(new Date());if(!ef.prodMeter&&r.hasProdMeter!=null)ef.prodMeter=r.hasProdMeter?"כן":"לא";
  ef.mainPanel=P.items.panel==="issue"?"לא תקין":P.items.panel==="ok"?"תקין":ef.mainPanel||"";ef.notes=P.notes||"";
  if(c.panelType)ef.panelType=c.panelType;if(c.inverter||r.inverter)ef.inverterType=c.inverter||r.inverter;
  Object.assign(ef,{savedAt:t,submittedAt:t,submittedBy:me.id});if(siteMissing(r).length)ef.partial=true;else delete ef.partial;
  if(officeRole()){ef.snapshot={...Object.fromEntries(EF_AUTO.map(([k,,,src])=>[k,efAutoVal(r,src)])),...Object.fromEntries(EF_SITE.map(([k])=>[k,ef[k]??""])),panelPhotos:efPhList(ef,"panelPhotos").length,meterPhoto:!!efPhList(ef,"meterPhoto").length,prodMeterPhoto:!!efPhList(ef,"prodMeterPhoto").length};}
  return{entryForm:ef,preRoof:{...P,at:t,by:me.id}};}
document.addEventListener("change",async e=>{const i=e.target.closest("[data-fef],[data-fpre]");if(!i||!openId||!W())return;const r=rows.find(x=>x.id===openId);if(!r)return;
  if(i.dataset.fef){fdOf(r.id).ef[i.dataset.fef]=i.value.trim();await efSend(r);}else{fdOf(r.id).pre[i.dataset.fpre]=i.value;await preSend(r);}});
document.addEventListener("click",async e=>{
  const q=s=>e.target.closest(s);if(!openId||isOffice()||!W())return;const id=openId,r=rows.find(x=>x.id===id);if(!r)return;let b;
  if((b=q("[data-fchk]"))){const D=fdOf(id),k=b.dataset.fchk,v=preNow(r).items[k]===b.dataset.v?null:b.dataset.v;D.pre.items={...(D.pre.items||{}),[k]:v};
    b.parentNode.querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.v===v));b.closest(".fchk").classList.toggle("bad",v==="issue");await preSend(r);return;}
  if((b=q("[data-fyn]"))){fdOf(id).ef.prodMeter=b.dataset.fyn;renderFile();await efSend(r);return;}
  if((b=q("[data-fph]"))){const k=b.dataset.fph;if(!busy["f_"+k])pickMany(fs=>addFieldPhotos(id,k,fs));return;}
  if((b=q("[data-fsite]"))){const m=siteMissing(r);if((m.length||mBad(r))&&b.dataset.fsite!=="go"){fAsk="site";$("fSiteMsg").innerHTML=siteAsk(r);return;}
    const mu=meterUp(r);fAsk="";b.disabled=true;if(await patch(id,{...submitData(r),...mu})){await meterSay(id,r,mu);delete FD[id];fdSave();try{await db.collection("clients/"+id+"/entryLog").add({at:now(),by:me.id,action:"submit",changes:{}});}catch(_){}
      await notify("ef_"+id+"_"+now(),{type:"entryForm",to:"anna",clientId:id,text:("הוגש טופס כניסה לאתר – "+(r.name||"")+(m.length?" · חסר: "+m.join(", "):"")).slice(0,290)});await HZ.pull().catch(()=>{});}renderFile();return;}
  if(q("[data-fcon]")){if(CON_ENABLED)showConstructor(id);return;}
  if(q("[data-fnew]")){fEditLay=!fEditLay;fLayFile=null;fLay={};renderFile();return;}
  if(q("[data-flfile]")){pick(DOCS,f=>{fLayFile=f;$("flFileL").textContent=f.name;});return;}
  if((b=q("[data-flsave]"))){const v=x=>$(x).value.trim(),l={panelType:v("flType"),inverter:v("flInv"),panels:v("flN"),kw:v("flKw"),note:v("flNote"),status:"sent",at:now(),sentAt:now()},miss=[];
    if(!l.panelType)miss.push("סוג פאנל");if(!l.panels)miss.push("מספר פאנלים");if(!fLayFile&&!(curLay(r)||{}).file)miss.push("קובץ הצבה");
    if(!fLayFile&&![l.panelType,l.panels,l.kw,l.note].some(Boolean)){$("flMsg").textContent="ההצבה ריקה. למלא פרט אחד לפחות, או לצרף קובץ.";$("flMsg").style.color="var(--bad)";return;}
    if(miss.length&&b.dataset.flsave!=="go"){fAsk="lay";$("flMsg").innerHTML=layAsk(r);return;}
    if(miss.length)l.partial=true;fAsk="";b.disabled=true;b.textContent="שומר…";try{if(fLayFile)l.file=await upload(fLayFile);else if((curLay(r)||{}).file)l.file=curLay(r).file;
      if(await append(id,"layouts",l)){fLayFile=null;fLay={};fEditLay=false;await HZ.pull().catch(()=>{});renderFile();return;}}catch(er){$("flMsg").textContent=(er&&er.msg)||"ההעלאה נכשלה, נסו שוב";$("flMsg").style.color="var(--bad)";}
    b.disabled=false;b.textContent="שמירת ההצבה";return;}
  if((b=q("[data-fst]"))){const L=lays(r).slice(),n=L.length,ap=b.dataset.fst==="approved";if(!n||(L[n-1].status==="approved")===ap)return;
    L[n-1]={...L[n-1],status:b.dataset.fst,approvedAt:ap?now():null,approvedBy:ap?"דווח ע״י "+myNm:""};
    if(await patch(id,{layouts:L})){if(ap)await notify("lay_"+id+"_v"+n+"_"+now(),{type:"layoutApproved",to:"amit",clientId:id,text:`הצבה גרסה ${n} אושרה ע״י הלקוח: ${r.name} · ${r.address||""}${L[n-1].panels?" · "+L[n-1].panels+" פאנלים":""}${L[n-1].kw?" · "+L[n-1].kw+" קו״ט":""}`});await HZ.pull().catch(()=>{});renderFile();}return;}
  if((b=q("[data-fdone]"))){fAsk="done";$("fDoneBox").innerHTML=doneAsk(r);return;}
  if((b=q("[data-fdoneyes]"))){b.disabled=true;fAsk="";const full=!compMissing(r).length,up=full?{workDoneAt:now(),workDoneByName:myNm}:{workRepAt:now(),...(officeRole()?{workRepByName:myNm}:{})};if(siteDone(r))Object.assign(up,submitData(r));const mu=meterUp(r);Object.assign(up,mu);
    if(await patch(id,up)){await meterSay(id,r,mu);delete FD[id];fdSave();await HZ.pull().catch(()=>{});const q2=rows.find(x=>x.id===id)||r;if(doneAt(q2))await notify("done_"+id+"_"+now(),{type:"workDone",to:"anna",clientId:id,text:"תיק לקוח חזר – "+(r.name||"")+". העבודה הסתיימה"});else say2("הסיום דווח. ההזמנה בלשונית \"נדרשת השלמה\"");renderFile();}else b.disabled=false;return;}
  if(q("[data-fundo]")){if(await patch(id,{workDoneAt:null,workDoneByName:null,workRepAt:null,...(officeRole()?{workRepByName:null,finAsk:null}:{})})){await HZ.pull().catch(()=>{});renderFile();}return;}
});

/* ---------- מסמכים חתומים: חגי מנפיק, והשרת (rayops-docs) ממלא וחותם ---------- */
const DOCK=[["con","אישור קונסטרוקטור"],["elec","הצהרת חשמלאי מבצע"],["eng","הצהרת מהנדס חשמל"],["insp","טופס הגשת מתקן לבדיקה"]];
const isHagai=()=>!!me&&!officeRole()&&norm(me.contractor)===norm("חגי");
const issued=r=>(Array.isArray(r.issuedDocs)?r.issuedDocs:[]).slice().sort((a,b)=>b.at-a.at);
const reqOpen=r=>!!(r.docReq&&r.docReq.at&&!r.docReq.doneAt&&!r.docReq.off);
const reqKinds=r=>reqOpen(r)&&Array.isArray(r.docReq.kinds)?r.docReq.kinds.filter(k=>!issued(r).some(d=>d.kind===k&&d.at>=r.docReq.at)):[];
const reqLeft=r=>Array.isArray((r.docReq||{}).kinds)?DOCK.filter(([k])=>reqKinds(r).includes(k)).map(x=>x[1]):[(r.docReq||{}).text||""].filter(Boolean);
function reqBar(){let b=$("reqBar");if(!b)return;const L=isHagai()?rows.filter(reqOpen).sort((a,c)=>c.docReq.at-a.docReq.at):[];b.hidden=!L.length;b.innerHTML=L.length?`<b>📄 המשרד מבקש מסמכים ${L.length===1?"להזמנה אחת":"ל-"+L.length+" הזמנות"}</b>${L.map(r=>`<button type="button" data-open="${esc(r.id)}" data-jumpdoc><span><b>${esc(r.name)}</b>${r.address?" · "+esc(r.address):""}</span><small>${esc(reqLeft(r).join(", "))}</small></button>`).join("")}`:"";}
function docBlock(r){const L=issued(r),hg=isHagai();if(!hg&&!L.length&&!officeRole())return"";
  return`<section class="blk fstep" id="st5"><h3><span class="num">📄</span>מסמכים חתומים${L.length?`<span class="chip" style="--c:var(--ok)">${L.length===1?"מסמך אחד הונפק":L.length+" הונפקו"}</span>`:""}</h3>${reqOpen(r)?`<p class="note"><b>המשרד מבקש:</b> ${esc(reqLeft(r).join(", "))}${r.docReq.byName?" · "+esc(r.docReq.byName):""} ${fmtD(r.docReq.at)}</p>`:""}
    ${L.map(d=>`<div class="linkrow"><b>${esc(d.label)}</b><span class="hint">${fmtD(d.at)} · ${esc(d.byName||"")}</span>${hg?`<button class="btn sm" type="button" data-docget="${d.at}:${esc(d.kind)}">פתיחה</button>`:""}</div>`).join("")||'<p class="hint" style="margin:0 0 6px">עוד לא הונפקו מסמכים להזמנה הזאת.</p>'}
    ${hg&&W()?`<button class="btn blue fwide" type="button" data-docnew="${esc(r.id)}">הנפקת מסמכים חתומים</button>`:hg?"":'<p class="hint">רק חגי מנפיק את המסמכים.</p>'}</section>`;}
let DC=null; // the open window: what the server said, and what was typed
const DERR={not_linked:"ההזמנה עוד לא משויכת לחגי. המשרד יכול לשלוח בקשת מסמכים מהתיק, או לבחור את חגי כקבלן או כמתקין.",not_allowed:"רק חגי יכול להנפיק את המסמכים.",eyal:"צריך לסמן שאייל ביצע ובדק את המתקן.",seen:"צריך תאריך של הבדיקה בשטח, שכבר עבר.",none:"לבחור לפחות מסמך אחד.",failed:"ההנפקה נכשלה ושום מסמך לא נשמר. נסו שוב."};
async function docOpen(id){const r=rows.find(x=>x.id===id);if(!r)return;const head=`<div class="shead"><h2>הנפקת מסמכים</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p style="margin:0 0 8px"><b>${esc(r.name)}</b></p>`;
  DC=null;mini(head+'<p class="hint" role="status">טוען את פרטי ההזמנה…</p>',"var(--g2)");let x;try{x=await HZ.docs({action:"check",client:id});}catch(e){logErr(why(e),"docs check");x={error:"net"};}
  if($("miniDlg").hidden)return;if(!x.ok){mini(head+`<p class="note">${DERR[x.error]||"אין חיבור לשרת כרגע. נסו שוב."}</p>`,"var(--g2)");return;}
  DC={id,x,kinds:new Set(reqKinds(rows.find(z=>z.id===id)||{})),v:{},eyal:false,seen:iso(new Date()),head};docDraw();}
function docDraw(msg){const sc=msg?1e6:$("miniSheet").scrollTop;const{x,kinds,v,head}=DC,need=[...new Set(x.docs.filter(d=>kinds.has(d.kind)).flatMap(d=>d.missing))],F={con:["address"],elec:["address","kw"],eng:["address","kw"],insp:["city","street","num","pvRef","contractNo","ownerId","meterNumber","connection"]},
  show=[...new Set([...kinds].flatMap(k=>F[k]))],ey=x.docs.some(d=>d.eyal&&kinds.has(d.kind));
  mini(head+`<div class="dkb"><button type="button" class="btn sm tgl" data-dockall aria-pressed="${kinds.size===4}">כל המסמכים</button>${x.docs.map(d=>`<button type="button" class="btn tgl dk" data-dock="${d.kind}" aria-pressed="${kinds.has(d.kind)}"><span>${esc(d.label)}</span>${x.issued.some(i=>i.kind===d.kind)?"<small>כבר הונפק</small>":""}</button>`).join("")}</div>
    ${show.length?`<h3 class="dh">הפרטים שייכנסו למסמכים</h3><p class="hint" style="margin:0 0 6px">מולאו מהתיק. לבדוק ולתקן לפני ההנפקה.</p><div class="grid">${show.map(k=>{const f=x.fields[k],miss=need.includes(k)&&!v[k];return`<label class="f ${k==="address"?"full":""}">${esc(f.label)}${k==="ownerId"&&f.have?' <span style="color:var(--ok)">✓ קיים בתיק</span>':miss?' <b style="color:var(--bad)">חסר</b>':""}<input data-docf="${k}" value="${esc(v[k]??f.v)}" class="${miss?"mbad":""}" ${/^(kw|pvRef|contractNo|ownerId|meterNumber|connection)$/.test(k)?'dir="ltr"':""} ${k==="ownerId"&&f.have?'placeholder="להשאיר ריק אם נכון"':""}></label>`;}).join("")}</div>`:""}
    ${x.zero&&kinds.has("eng")?'<p class="hint">בהצהרת המהנדס יופיע: "היברידי ללא הזרמה לרשת 0".</p>':""}
    ${kinds.has("con")?`<label class="f" style="margin-top:10px">תאריך הבדיקה שלך בשטח<input type="date" data-docseen max="${iso(new Date())}" value="${DC.seen}"></label>`:""}
    ${ey?`<label class="ck ey"><input type="checkbox" data-doceyal ${DC.eyal?"checked":""}> <b>אייל ביצע ובדק את המתקן הזה</b></label>`:""}
    <p class="hint" id="docM" role="alert" style="color:var(--bad)">${esc(msg||"")}</p><button class="btn primary fwide" type="button" data-docgo ${kinds.size?"":"disabled"}>${kinds.size>1?`הנפקת ${kinds.size} מסמכים`:"הנפקת המסמך"}</button><p class="hint">המסמכים נשמרים בתיק, ונטלי ואנה מקבלות התראה ומייל.</p>`,"var(--g2)");if(document.activeElement)document.activeElement.blur();$("miniSheet").scrollTop=sc;}
document.addEventListener("input",e=>{const i=e.target;if(DC&&i.dataset&&i.dataset.docf)DC.v[i.dataset.docf]=i.value.trim();});
document.addEventListener("change",e=>{const i=e.target;if(!DC||!i.dataset)return;if("doceyal"in i.dataset)DC.eyal=i.checked;if("docseen"in i.dataset)DC.seen=i.value;});
document.addEventListener("click",e=>{const j=e.target.closest&&e.target.closest("[data-jumpdoc]");if(j)setTimeout(()=>{const x=$("st5");if(x)x.scrollIntoView({block:"start"});},350);});
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if((b=g("[data-docnew]"))){docOpen(b.dataset.docnew);return;}
  if((b=g("[data-dockall]"))&&DC){DC.kinds=DC.kinds.size===4?new Set():new Set(DOCK.map(x=>x[0]));docDraw();return;}
  if((b=g("[data-dock]"))&&DC){const k=b.dataset.dock;DC.kinds.has(k)?DC.kinds.delete(k):DC.kinds.add(k);docDraw();return;}
  if((b=g("[data-docgo]"))&&DC){const D=DC,vals={};for(const[k,x]of Object.entries(D.v))if(x!==D.x.fields[k].v&&!(k==="ownerId"&&!x))vals[k]=x;b.disabled=true;b.textContent="מנפיק…";let x;
    try{x=await HZ.docs({action:"issue",client:D.id,kinds:[...D.kinds],vals,eyal:D.eyal,seen:D.seen});}catch(er){logErr(why(er),"docs issue");x={error:"net"};}
    if(!x.ok){if(DC===D)docDraw(x.error==="missing"?"חסר או לא תקין: "+x.missing.map(k=>(D.x.fields[k]||{label:k==="name"?"שם הלקוח":k}).label).join(", ")+". שום מסמך לא הונפק.":x.error==="long"?"אחד הפרטים ארוך מדי למקום שלו במסמך. לקצר ולנסות שוב.":DERR[x.error]||"אין תשובה מהשרת. לפני ניסיון נוסף, לסגור ולבדוק אם המסמכים כבר מופיעים בתיק.");return;}
    DC=null;HZ.users("push_flush").catch(()=>{});await HZ.pull().catch(()=>{});if(openId===D.id)renderFile();
    mini(D.head+`<p><b style="color:var(--ok)">✓ ${x.docs.length===1?"המסמך הונפק":x.docs.length+" מסמכים הונפקו"} ונשמרו בתיק.</b></p>${x.docs.map(d=>`<div class="linkrow"><b>${esc(d.label)}</b><button class="btn sm" type="button" data-docfile="${esc(d.file)}" data-cid="${esc(D.id)}">פתיחה</button></div>`).join("")}<p class="hint">נטלי ואנה קיבלו התראה באפליקציה. ${x.mail==="sent"?"גם המייל נשלח אליהן.":"המייל אליהן ממתין ויישלח אוטומטית."}</p>`,"var(--ok)");return;}
  if((b=g("[data-docfile],[data-docget]"))){const w=window.open("","_blank");b.disabled=true;let u="";try{let id=b.dataset.docfile,c=b.dataset.cid||openId;if(!id){const[at,k]=b.dataset.docget.split(":"),x=await HZ.docs({action:"check",client:c});id=((x.issued||[]).find(i=>String(i.at)===at&&i.kind===k)||{}).file;}if(id)u=(await HZ.docs({action:"get",client:c,file:id})).url||"";}catch(er){logErr(why(er),"docs get");}
    b.disabled=false;if(u&&w)w.location=u;else{if(w)w.close();if(u)location.href=u;else toast("המסמך לא נפתח, נסו שוב");}return;}
  // המשרד מבקש מחגי
  if((b=g("[data-docreq]"))&&isOffice()&&W()){const r=rows.find(x=>x.id===b.dataset.docreq);if(!r)return;mini(`<div class="shead"><h2>בקשת מסמכים מחגי</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b></p><div class="dkb"><button type="button" class="btn sm" data-dreqall>סימון הכול</button>${DOCK.map(([k,l])=>`<label class="ck"><input type="checkbox" data-dreq="${k}"> ${l}${issued(r).some(d=>d.kind===k)?' <span class="hint">כבר הונפק</span>':""}</label>`).join("")}</div><p class="hint" id="drM" role="alert"></p><button class="btn primary fwide" type="button" data-docreqgo="${esc(r.id)}">שליחת הבקשה</button>`,"var(--g2)");return;}
  if(g("[data-dreqall]")){document.querySelectorAll("[data-dreq]").forEach(x=>{x.checked=true;});$("drM").textContent="";return;}
  if(g("[data-dreq]"))$("drM").textContent="";
  if((b=g("[data-docreqoff]"))&&isOffice()&&W()){const r=rows.find(x=>x.id===b.dataset.docreqoff);if(!r||!r.docReq)return;b.disabled=true;if(await patch(r.id,{docReq:{...r.docReq,off:now(),offBy:myNm}}))await HZ.pull().catch(()=>{});else b.disabled=false;return;}
  if((b=g("[data-docreqgo]"))&&isOffice()&&W()){const L=[...document.querySelectorAll("[data-dreq]:checked")].map(x=>x.dataset.dreq);if(!L.length){$("drM").textContent="לבחור לפחות מסמך אחד";return;}b.disabled=true;if(await patch(b.dataset.docreqgo,{docReq:{at:now(),byName:myNm,kinds:L,text:DOCK.filter(x=>L.includes(x[0])).map(x=>x[1]).join(", ")}})){await HZ.pull().catch(()=>{});closeMini();say2("הבקשה נשלחה לחגי");}else b.disabled=false;}});

/* ---------- ציוד למשיכה: מהתעודות שבקבוצת הוואטסאפ ---------- */
const PKT={panel:"פאנלים",inverter:"ממיר",optimizer:"אופטימייזרים",storage:"אגירה",other:"ציוד"};
const picks=r=>(Array.isArray(r.pickups)?r.pickups:[]).filter(p=>p&&p.id&&!p.off);
const pkMine=r=>isOffice()||officeRole()||!me||!me.contractor||[r.contractor,r.measurer].every(x=>!x)||[r.contractor,r.measurer].some(x=>norm(x)===norm(me.contractor));
const pkSum=r=>{const o={panels:0,w:0,known:true};picks(r).forEach(p=>(p.items||[]).forEach(i=>{if(i.t!=="panel")return;o.panels+=+i.qty||0;if(i.w)o.w+=(+i.qty||0)*i.w;else o.known=false;}));return o;};
// מה לא מסתדר בין הציוד, ההצבה והתיק
function pkIssues(r){const P=picks(r),m=[];if(!P.length)return m;const L=curLay(r),s=pkSum(r),ck=P.flatMap(p=>(p.items||[]).filter(i=>i.check)),last=Math.max(...P.map(p=>p.at||0));
  if(ck.length)m.push(ck.length===1?"פרט אחד בתעודה לא נקרא בבירור":ck.length+" פרטים בתעודה לא נקראו בבירור");
  if(L&&s.panels&&+L.panels&&+L.panels!==s.panels)m.push(`בתעודה ${s.panels} פאנלים, ובהצבה ${L.panels}`);
  if(L&&L.panelType&&s.panels){const w=(String(L.panelType).match(/\b([3-9]\d{2})\b/)||[])[1],W2=new Set(P.flatMap(p=>(p.items||[]).filter(i=>i.t==="panel"&&i.w).map(i=>String(i.w))));if(w&&W2.size&&!W2.has(w))m.push(`בתעודה פאנל ${[...W2].join(", ")} ואט, ובהצבה ${w}`);}
  if(L&&(L.at||0)>last)m.push("ההצבה עודכנה אחרי שהציוד הוזמן");
  if(s.known&&s.w&&+r.dcKw&&Math.abs(s.w/1000-r.dcKw)>.5)m.push(`לפי הציוד ${(s.w/1000).toFixed(2)} קו״ט, ובתיק ${r.dcKw}`);return m;}
const pkOpen=r=>{const i=pkIssues(r);return i.length&&!(r.pkOk&&r.pkOk.t===i.join("|"))?i:[];};
function pkBlock(r){const P=picks(r);if(!P.length||!pkMine(r))return"";const off=isOffice(),is=off?pkOpen(r):[];
  return`<section class="blk pk" id="st6"><h3>🚚 ציוד למשיכה</h3>${is.length?`<div class="cmis"><b style="color:var(--bad)">ציוד לא תואם:</b> ${esc(is.join(" · "))}${W()?`<br><button class="btn sm" type="button" data-pkok="${esc(r.id)}" style="margin-top:6px">בדקתי, תקין</button>`:""}</div>`:""}
    ${P.map(p=>`<div class="pkc"><div class="pkw"><b>${esc(p.wh||"המחסן לא צוין")}</b>${p.addr?`<a class="btn sm" href="https://waze.com/ul?q=${encodeURIComponent(p.addr)}&navigate=yes" target="_blank" rel="noopener">${ICO.nav} ניווט</a>`:""}</div>${p.addr||p.hours||p.date?`<p class="hint" style="margin:2px 0 6px">${[p.addr,p.hours&&"שעות "+p.hours,p.date&&"איסוף "+fmtIso(p.date)].filter(Boolean).map(esc).join(" · ")}</p>`:""}
      ${(p.items||[]).length?`<ul class="pkl">${p.items.map((i,n)=>`<li><b>${esc(i.qty??"?")}</b><span>${PKT[i.t]||"ציוד"}${i.name?" – "+esc(i.name):""}${i.model?`<bdi dir="ltr">${esc(i.model)}</bdi>`:""}${i.check?'<em>לבדיקה מול התמונה</em>':""}</span></li>`).join("")}</ul>`:""}
      <div class="linkrow">${p.file&&p.file.id?fileLink({...p.file,at:p.at},"תמונת התעודה"):""}${p.supplierNo?`<span class="hint">מס׳ אצל הספק <bdi dir="ltr">${esc(p.supplierNo)}</bdi></span>`:""}${off&&W()?`<button class="btn sm" type="button" data-pkedit="${esc(r.id)}:${esc(p.id)}">תיקון</button>`:""}</div></div>`).join("")}</section>`;}
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if((b=g("[data-pkok]"))&&isOffice()&&W()){const r=rows.find(x=>x.id===b.dataset.pkok);if(!r)return;b.disabled=true;if(await patch(r.id,{pkOk:{t:pkIssues(r).join("|"),at:now(),byName:myNm}}))await HZ.pull().catch(()=>{});else b.disabled=false;return;}
  if((b=g("[data-pkedit]"))&&isOffice()&&W()){const[id,pid]=b.dataset.pkedit.split(":"),r=rows.find(x=>x.id===id),p=r&&picks(r).find(x=>x.id===pid);if(!p)return;
    mini(`<div class="shead"><h2>תיקון פרטי הציוד</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p><b>${esc(r.name)}</b></p>${p.file?fileLink(p.file,"תמונת התעודה"):""}<label class="f">מחסן<input data-pw="wh" value="${esc(p.wh||"")}"></label><label class="f">כתובת המחסן<input data-pw="addr" value="${esc(p.addr||"")}"></label>${(p.items||[]).map((i,n)=>`<div class="pke" data-pi="${n}"><label class="f">סוג<select data-p="t">${Object.entries(PKT).map(([k,l])=>`<option value="${k}" ${k===i.t?"selected":""}>${l}</option>`).join("")}</select></label><label class="f">כמות<input data-p="qty" inputmode="numeric" value="${esc(i.qty??"")}"></label><label class="f full">תיאור<input data-p="name" value="${esc(i.name||"")}"></label><label class="f">דגם<input data-p="model" dir="ltr" value="${esc(i.model||"")}"></label><label class="f">ואט (לפאנל)<input data-p="w" inputmode="numeric" value="${esc(i.w||"")}"></label></div>`).join("")}<div class="actions"><button class="btn sm danger" type="button" data-pkdel="${esc(id)}:${esc(pid)}">הסרת התעודה מהתיק</button><button class="btn primary" type="button" data-pksave="${esc(id)}:${esc(pid)}">שמירה</button></div>`,"var(--g3)");return;}
  if((b=g("[data-pksave],[data-pkdel]"))&&isOffice()&&W()){const del=!!b.dataset.pkdel,[id,pid]=(b.dataset.pkdel||b.dataset.pksave).split(":"),r=rows.find(x=>x.id===id);if(!r)return;if(del&&!b.dataset.sure){b.dataset.sure=1;b.textContent="כן, להסיר";return;}b.disabled=true;
    const L=r.pickups.map(p=>p.id!==pid?p:del?{...p,off:now(),offBy:myNm}:{...p,wh:document.querySelector('[data-pw="wh"]').value.trim(),addr:document.querySelector('[data-pw="addr"]').value.trim(),editedAt:now(),editedBy:myNm,items:(p.items||[]).map((i,n)=>{const v=k=>document.querySelector(`[data-pi="${n}"] [data-p="${k}"]`).value.trim(),{check,...o}=i;return{...o,t:v("t"),qty:+v("qty")||null,name:v("name"),model:v("model"),w:+v("w")||null};})});
    if(await patch(id,{pickups:L})){await HZ.pull().catch(()=>{});closeMini();}else b.disabled=false;return;}
  // תמונה מהקבוצה שלא נמצא לה תיק ודאי
  if((b=g("[data-waas]"))&&isOffice()){const n=notifs.find(x=>x.id===b.dataset.waas);if(!n)return;mini(`<div class="shead"><h2>${n.item&&n.item.k==="layout"?"שיוך הצבה מאושרת":"שיוך תעודת ציוד"}</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p>${esc(n.text)}</p>${n.item&&n.item.file?fileLink(n.item.file,"התמונה מהקבוצה"):""}<label class="f">חיפוש התיק<input id="waQ" data-n="${esc(n.id)}" value="${esc(n.who||"")}" placeholder="שם, יישוב או מספר הזמנה"></label><div id="waR"></div><div class="actions"><button class="btn sm" type="button" data-wano="${esc(n.id)}">לא רלוונטי</button></div>`,"var(--g4)");waDraw();return;}
  if((b=g("[data-wano]"))&&isOffice()&&W()){b.disabled=true;await db.collection("notifications").doc(b.dataset.wano).update({doneAt:now(),doneBy:myNm});await HZ.pull().catch(()=>{});closeMini();return;}
  if((b=g("[data-wago]"))&&isOffice()&&W()){const n=notifs.find(x=>x.id===b.dataset.n),r=rows.find(x=>x.id===b.dataset.wago);if(!n||!n.item||!r)return;b.disabled=true;const{k,...it}=n.item;
    if(await append(r.id,k==="layout"?"layouts":"pickups",it)){if(k==="layout")await patch(r.id,{simReady:true,simApproved:true,simApprovedAt:it.approvedAt||now()});await db.collection("notifications").doc(n.id).update({doneAt:now(),doneBy:myNm});await HZ.pull().catch(()=>{});closeMini();say2("שויך לתיק של "+r.name);}else b.disabled=false;return;}
  // חגי משתף לקבוצה הצבה שאושרה באפליקציה
  if((b=g("[data-lshare]"))){const r=rows.find(x=>x.id===b.dataset.lshare),L=r&&curLay(r);if(!L)return;const text=`${r.name||""} – מאושר`;b.disabled=true;
    try{let fs=null;if(L.file&&L.file.id&&navigator.canShare){const u=await HZ.url(L.file.id),bl=await(await fetch(u)).blob(),ex={"image/png":".png","application/pdf":".pdf"}[bl.type]||".jpg",f=new File([bl],"הצבה"+ex,{type:bl.type||"image/jpeg"});if(navigator.canShare({files:[f],text}))fs=[f];}
      if(navigator.share)await navigator.share(fs?{files:fs,text}:{text});else window.open("https://web.whatsapp.com/send?text="+encodeURIComponent(text),"_blank","noopener");}catch(er){if(er.name!=="AbortError"){logErr(why(er),"share");toast("השיתוף לא נפתח, נסו שוב");}}b.disabled=false;}});
function waDraw(){const i=$("waQ"),d=$("waR");if(!i||!d)return;const w=nq(i.value).split(" ").filter(Boolean),L=w.length?rows.filter(r=>hasAll(hayClient(r),w)).slice(0,8):[];d.innerHTML=L.map(r=>`<div class="cand"><span><b>${esc(r.name)}</b> · ${esc(r.address||"")}${r.soNumber?" · "+esc(r.soNumber):""}</span><button class="btn sm blue" type="button" data-wago="${esc(r.id)}" data-n="${esc(i.dataset.n)}">שיוך</button></div>`).join("")||'<p class="hint">לא נמצא תיק. לנסות חלק מהשם.</p>';}
document.addEventListener("input",e=>{if(e.target.id==="waQ")waDraw();});

/* ---------- משרד: תיק חזר → עדכן פריוריטי ---------- */
function priState(r){ // what the office sees about the Priority update of a returned file
  const left=priMaterials(r).filter(x=>!x.done).length,asked=r.priorityRequestedAt||0,ran=r.priorityLastRun||0;
  if(asked&&!r.soNumber)return{k:"none",t:"לקוח טרם הוקם בפריוריטי",s:ran>=asked||(r.soCheckedAt||0)>=asked?`נבדק ${fmtD(Math.max(ran,r.soCheckedAt||0))}. אחרי הקמת ההזמנה ללחוץ שוב, או להזין את מספר ההזמנה בתיק`:"אין בתיק מספר הזמנה. המערכת תחפש שוב בסבב הקרוב; אפשר גם להזין את המספר בתיק"};
  if(asked>=doneAt(r)&&asked){
    if(!left)return{k:"ok",t:"עודכן בפריוריטי",s:"כל הקבצים נמצאים בנספחי ההזמנה "+r.soNumber};
    if(ran>=asked&&!r.priorityError)return{k:"new",t:"עדכון מהשטח בתיק שחזר",s:`${left} קבצים חדשים עוד לא בפריוריטי`};
    if(ran>=asked&&r.priorityError)return{k:"err",t:"העדכון בפריוריטי לא הושלם",s:r.priorityError};
    return{k:"wait",t:"ממתין להעלאה לפריוריטי",s:`${left} קבצים יעלו להזמנה ${r.soNumber} בסבב הקרוב (8:39, 13:39, 19:39 בימים א׳–ה׳)`};}
  return{k:"new",t:"תיק לקוח חזר",s:`${r.workDoneByName?String(r.workDoneByName)+" דיווח":"דווח"} סיום עבודה ${fmtD(doneAt(r))}`};
}
const priBtn=(r,s)=>W()&&s.k!=="ok"&&s.k!=="wait"?`<button class="btn sm primary" type="button" data-pri="${esc(r.id)}">עדכן פריוריטי</button>`:"";
async function askPriority(id){const r=rows.find(x=>x.id===id);if(!r)return;
  if(!await patch(id,{priorityRequestedAt:now()}))return;
  mini(r.soNumber?`<div class="shead"><h2>הבקשה נרשמה</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p>${priMaterials(r).filter(x=>!x.done).length} קבצים של <b>${esc(r.name)}</b> יעלו לנספחי ההזמנה <bdi>${esc(r.soNumber)}</bdi> בסבב הסנכרון הקרוב (8:39, 13:39, 19:39 בימים א׳–ה׳).</p><p class="hint">כשההעלאה תסתיים, התיק יסומן כאן "עודכן בפריוריטי".</p>`
   :`<div class="shead"><h2>לקוח טרם הוקם</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p>ל<b>${esc(r.name)}</b> אין הזמנה מזוהה בפריוריטי, ולכן הקבצים לא יעלו.</p>${r.soError?`<p class="hint">${esc(r.soError)}</p>`:""}<p class="hint">אם ההזמנה כבר הוקמה, אפשר להזין את המספר בתיק. אם לא, המערכת תחפש אותה שוב בסבב הקרוב.</p><div class="actions"><span></span><button class="btn blue" type="button" data-open="${esc(id)}" data-closemini data-jump="priority">פתיחת התיק</button></div>`,r.soNumber?"var(--ok)":"var(--bad)");
}

/* ---------- טופס כניסה לפרויקט (טופס מתקן – טרם ביצוע) ---------- */
// [key, label, type, source]: source = client field (auto-filled, office edits) or "site" (field technician fills)
const EF_SECTIONS=[
 ["",[["date","תאריך","date","site"],["prodMeter","מונה ייצור","yn","site"],["siteMeter","מס׳ מונה באתר","ltr","site"],["mainPanel","לוח חשמל ראשי","ok","site"]]],
 ["בעל הנכס",[["owner","בעל הנכס","","name"],["ownerId","ת״ז / ח״פ (יצרן – בעל הנכס)","ltr","ownerId"],["mobile","טלפון נייד","ltr","phone"],["location","כתובת / קישור למיקום","","address"],["gushHelka","גוש וחלקה","","gushHelka"]]],
 ["פרטי מערכת",[["acApproved","הספק מערכת שאושר (AC)","num","acKw"],["dc","הספק מערכת (DC)","num","dcKw"],["pvOrder","מס׳ הזמנה PV","ltr","pvRef"],["panelType","סוג פאנל באתר","","site"],["inverterType","סוג ממיר באתר","","site"],["comm","תקשורת","","site"],["panelsAc3","הספק פאנלים (AC*3)","num","panelsAc3"],["storage","קיבולת מתקן אגירה","","storageKw"]]],
 ["חשבון חשמל",[["billName","שם הרשום בחשבון חשמל (צרכן)","","billName"],["contract","מס׳ חוזה","ltr","contractNo"],["consMeter","מס׳ מונה צריכה שעליו בוצע רישום","ltr","meterNumber"],["connExisting","גודל חיבור קיים","","connection"],["increaseNo","מס׳ הגדלה","ltr","increaseNo"],["connIncrease","גודל חיבור להגדלה","","connIncrease"]]],
 ["",[["notes","הערות מהשטח","area","site"]]]];
const EF_OFFICE=["ownerId","gushHelka","billName","contract","increaseNo","connIncrease"];
const efShow=k=>isOffice()||!EF_OFFICE.includes(k);
const EF_FIELDS=EF_SECTIONS.flatMap(x=>x[1]);
const EF_AUTO=EF_FIELDS.filter(f=>f[3]!=="site"),EF_SITE=EF_FIELDS.filter(f=>f[3]==="site");
const EF_LABEL=Object.fromEntries(EF_FIELDS.map(f=>[f[0],f[1]]));
EF_LABEL.tourFile="טופס סיור טכני";EF_LABEL.constructorFile="אישור קונסטרוקטור";EF_LABEL.panelPhotos="תמונות לוח ראשי";EF_LABEL.meterPhoto="צילום מונה באתר";EF_LABEL.prodMeterPhoto="מיקום מונה ייצור";
const efPhList=(ef,k)=>k==="panelPhotos"?(Array.isArray(ef.panelPhotos)?ef.panelPhotos.filter(p=>p&&p.id):[]):(ef[k]&&ef[k].id?[ef[k]]:[]);
const needProd=(r,d)=>(d&&d.prodMeter)?d.prodMeter==="כן":r.hasProdMeter===true;
function efPhotosHtml(r){const ef=r.entryForm||{},w=W()&&assets,pp=efPhList(ef,"panelPhotos");
  const th=p=>`<a class="th" href="#" data-bhref="${esc(p.id)}" target="_blank" rel="noopener" title="${esc(p.name||"")}" ${bidAttr({...p,type:p.type||"image/jpeg"},"תמונה")}><img data-bsrc="${esc(p.id)}" alt="" loading="lazy"></a>`;
  const btn=(k,l)=>w?`<button class="addph" type="button" data-efph="${k}" style="width:84px;height:64px">${busy["ef_"+k]?"מעלה…":l}</button>`:"";
  const one=(k,l,lbl)=>{const x=efPhList(ef,k);return `<div class="efsec">${lbl}</div><div class="efph">${x.map(th).join("")}${btn(k,x.length?"החלפה":"+ "+l)}${!x.length&&!w?'<span class="hint">לא צורף</span>':""}</div>`;};
  return `<div class="efsec">לוח חשמל ראשי – תמונות</div><div class="efph">${pp.map(th).join("")}${btn("panelPhotos",pp.length>=5?"+ עוד תמונה":"+ תמונה")}<span class="hint">${pp.length}/5 ${pp.length>=5?"· אפשר להוסיף עוד":""}</span></div>
  ${one("meterPhoto","צילום","צילום מונה באתר")}
  <div id="efProdBox" ${needProd(r,efDraft)?"":"hidden"}>${one("prodMeterPhoto","תמונה","מיקום מונה ייצור – תמונה (לפי תשובת המחלק)")}</div>`;}
let efLog=[],efLogUnsub=null,efLogFor=null,efDraft=null,efFor=null,efNames={};
const efAutoVal=(r,src)=>src==="address"?(r.address||r.roofGeo||""):String(r[src]??"");
function efValues(r){const f=r.entryForm||{},v={};EF_AUTO.forEach(([k,,,src])=>v[k]=efAutoVal(r,src));EF_SITE.forEach(([k])=>v[k]=f[k]??"");
  if(!v.date)v.date=iso(new Date());if(!v.inverterType&&r.inverter)v.inverterType=r.inverter;if(!v.prodMeter&&(r.hasProdMeter===true||r.hasProdMeter===false))v.prodMeter=r.hasProdMeter?"כן":"לא";return v;}
const efMissingAuto=r=>EF_AUTO.filter(([k,,,src])=>efShow(k)&&!(isUpg(r)&&["pvRef","meterNumber"].includes(src))&&!efAutoVal(r,src)&&!["storageKw","increaseNo","connIncrease","panelsAc3"].includes(src)).map(f=>f[1]);
function watchEfLog(id){
  if(efLogFor===id)return;
  if(efLogUnsub){try{efLogUnsub();}catch(_){}}efLog=[];efLogFor=id;
  if(!db||!id)return;
  try{efLogUnsub=db.collection("clients/"+id+"/entryLog").orderBy("at").onSnapshot(s=>{efLog=s.docs.map(x=>({id:x.id,...x.data()}));resolveNames();},()=>{});}catch(_){}
}
async function resolveNames(){
  const ids=[...new Set(efLog.map(l=>l.by).filter(Boolean))];
  if(ids.length&&window.__user){try{const ps=await window.__user.profiles(ids);ids.forEach(i=>efNames[i]=ps[i]&&ps[i].name||"");}catch(_){}}
  const b=$("efLogBox");if(b)b.innerHTML=efLogHtml();
}
function efLogHtml(){
  if(!efLog.length)return"";
  const rows=efLog.slice(-8).reverse().map(l=>{
    const who=l.by?(efNames[l.by]||"משתמש"):"סנכרון אוטומטי",ch=Object.keys(l.changes||{});
    const what=l.action==="submit"?"הגיש את הטופס":l.action==="auto"?"מילא נתונים אוטומטית"+(l.source?" מ"+esc(l.source):""):"שמר טיוטה";
    const det=ch.slice(0,6).map(k=>{const [a,b]=l.changes[k]||[];return `${esc(EF_LABEL[k]||k)}: ${a?esc(a)+" ← ":""}${esc(b||"(נמחק)")}`;}).join(" · ");
    return `<li><b>${fmtD(l.at)} ${new Date(l.at).toTimeString().slice(0,5)}</b> · ${esc(who)} ${what}${det?`<br><span>${det}${ch.length>6?" · ועוד "+(ch.length-6):""}</span>`:""}</li>`;}).join("");
  return `<div class="elog"><b>לוג הטופס</b> <span>(${efLog.length} פעולות)</span><ul style="margin:6px 0 0;padding-inline-start:18px">${rows}</ul></div>`;
}
function showEntryForm(id){
  const r=rows.find(x=>x.id===id);if(!r)return;
  efFor=id;const v=efValues(r);efDraft={...v,tourFile:(r.entryForm||{}).tourFile||null};
  const w=W(),off=isOffice(),miss=efMissingAuto(r);
  const inp=(f)=>{const [k,l,t,src]=f,val=v[k]??"",auto=src!=="site",ro=!w||(auto&&!off);
    const tag=auto?` <span class="hint">· אוטומטי${val?"":" – חסר"}</span>`:` <span class="hint" style="color:var(--g3)">· פרטים מאתר הלקוח</span>`;
    if(t==="yn"||t==="ok")return `<label class="f">${l}${tag}<span class="yn">${(t==="ok"?["תקין","לא תקין"]:["כן","לא"]).map(o=>`<button type="button" data-yn="${k}" data-v="${o}" aria-pressed="${val===o}" ${ro?"disabled":""}>${o}</button>`).join("")}</span></label>`;
    if(t==="area")return `<label class="f full">${l}${tag}<textarea data-ef-f="${k}" ${ro?"readonly":""}>${esc(val)}</textarea></label>`;
    return `<label class="f">${l}${tag}<input data-ef-f="${k}" value="${esc(val)}" ${t==="date"?'type="date"':""} ${t==="ltr"||t==="num"?'dir="ltr"':""} ${t==="num"?'inputmode="decimal"':""} ${ro?"readonly":""}></label>`;};
  mini(`<div class="shead"><div><h2>טופס מתקן – טרם ביצוע</h2><div class="addr">${esc(r.name||"")} · ${esc(r.address||"")}</div></div><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p class="hint">שדות "אוטומטי" מתמלאים מנתוני התיק והסנכרון${off?" (במשרד אפשר לתקן אותם)":""}. איש השטח ממלא רק את השדות "פרטים מאתר הלקוח".${miss.length?` <b style="color:var(--bad)">חסרים נתונים: ${esc(miss.join(", "))}</b>`:""}</p>
  ${EF_SECTIONS.map(([t,fs])=>[t,fs.filter(f=>efShow(f[0]))]).filter(x=>x[1].length).map(([t,fs])=>`${t?`<div class="efsec">${t}</div>`:""}<div class="grid" style="margin-top:6px">${fs.map(inp).join("")}</div>`).join("")}
  <div id="efPh">${efPhotosHtml(r)}</div>
  <div class="efsec">טופס סיור טכני</div>
  <div class="linkrow">${fileLink(efDraft.tourFile,"סיור טכני")}${assets&&w?`<button class="btn sm" type="button" id="efTour">${efDraft.tourFile?"החלפת קובץ":"📎 צירוף טופס סיור טכני (אם בוצע)"}</button><span class="hint" id="efTourLbl"></span>`:""}</div>
  ${w?`<div class="actions"><button class="btn" type="button" id="efSave">שמירה</button><button class="btn ok" type="button" id="efSubmit">${r.entryForm&&r.entryForm.submittedAt?"עדכון הטופס שהוגש":"הגשת הטופס"}</button></div><p class="hint" id="efMsg"></p>`:""}
  ${off?efLogHtml():""}`,"var(--sun)");
  $("miniSheet").style.maxWidth="760px";
}
function efCollect(){document.querySelectorAll("[data-ef-f]").forEach(i=>{efDraft[i.dataset.efF]=i.value.trim();});return efDraft;}
async function efSave(action){
  const id=efFor,r=rows.find(x=>x.id===id);if(!r)return;
  const prevV=efValues(r),prev=r.entryForm||{},d={...efCollect()},changes={},upd={},ef={...prev};
  EF_SITE.forEach(([k])=>{ef[k]=d[k]??"";});
  if(isOffice())EF_AUTO.forEach(([k,,,src])=>{if((d[k]??"")!==prevV[k]){upd[src==="address"?"address":src]=d[k];}});
  ef.tourFile=d.tourFile||null;
  EF_FIELDS.forEach(([k])=>{const a=String(prevV[k]??""),b=String(d[k]??"");if(a!==b)changes[k]=[a,b];});
  if(((prev.tourFile&&prev.tourFile.id)||"")!==((ef.tourFile&&ef.tourFile.id)||""))changes.tourFile=[(prev.tourFile&&prev.tourFile.name)||"",(ef.tourFile&&ef.tourFile.name)||""];
  if(action==="save"&&!Object.keys(changes).length&&prev.savedAt){$("efMsg").textContent="אין שינויים לשמירה.";return;}
  ef.savedAt=now();ef.savedBy=me&&me.id||null;
  if(action==="submit"){const need=[],U=isUpg(r);if(!U&&!d.prodMeter)need.push("מונה ייצור");if(!U&&!d.siteMeter)need.push("מספר מונה באתר");if(!d.mainPanel)need.push("לוח ראשי תקין / לא תקין");
    if(!efPhList(prev,"panelPhotos").length)need.push("תמונת לוח ראשי");if(!U&&!efPhList(prev,"meterPhoto").length)need.push("צילום מונה באתר");if(d.prodMeter==="כן"&&!efPhList(prev,"prodMeterPhoto").length)need.push("תמונת מיקום מונה ייצור");
    if(need.length){$("efMsg").textContent="לפני הגשה חסר: "+need.join(", ")+".";return;}
    ef.submittedAt=now();ef.submittedBy=me&&me.id||null;ef.snapshot={...Object.fromEntries(EF_FIELDS.map(([k])=>[k,d[k]??""])),panelPhotos:efPhList(prev,"panelPhotos").length,meterPhoto:!!efPhList(prev,"meterPhoto").length,prodMeterPhoto:!!efPhList(prev,"prodMeterPhoto").length};}
  if(isOffice()&&!r.inverter&&d.inverterType)upd.inverter=d.inverterType;
  if(await patch(id,{entryForm:ef,...upd})){
    try{await db.collection("clients/"+id+"/entryLog").add({at:now(),by:me&&me.id||null,action,changes});}catch(_){}
    if(action==="submit")await notify("ef_"+id+"_"+now(),{type:"entryForm",to:"anna",clientId:id,text:"הוגש טופס כניסה לפרויקט – "+(r.name||"")});
    $("efMsg").textContent=action==="submit"?"הטופס הוגש ונשמר בלוג.":"נשמר.";
    if(action==="submit")setTimeout(closeMini,700);
  }else $("efMsg").textContent="השמירה נכשלה, נסו שוב.";
}
function efText(r){const f=efValues(r);return["טופס מתקן – טרם ביצוע","לקוח: "+(r.name||""),...EF_SECTIONS.flatMap(([t,fs])=>[t?"\n"+t+":":"",...fs.map(([k,l])=>f[k]&&efShow(k)?l+": "+f[k]:"")]).filter(Boolean),(r.entryForm||{}).tourFile?"טופס סיור טכני: מצורף":"",(()=>{const ef=r.entryForm||{},n=efPhList(ef,"panelPhotos").length;return n?"תמונות לוח ראשי: "+n:"";})(),efPhList(r.entryForm||{},"meterPhoto").length?"צילום מונה באתר: מצורף":"",efPhList(r.entryForm||{},"prodMeterPhoto").length?"מיקום מונה ייצור: מצורף":""].filter(Boolean).join("\n");}

/* ---------- טופס מרכז לשטח (ללא מחירים) ---------- */
// אזור "תשלום והערות" בתבנית טופס המרכז: מ־80% עד 97.5% מגובה העמוד הראשון, לכל הרוחב
const MZ_HIDE=[.802,.975];
let mzBusy=null;const mzTried=new Set();
async function merkazToField(r,force){
  const f=r.merkazFile;if(!f||!f.id)return;mzBusy=r.id;if(openId===r.id)renderFile();
  try{
    const url=await HZ.url(f.id);if(!url)throw new Error("url");
    const res=await fetch(url);if(!res.ok)throw new Error("http");const buf=await res.arrayBuffer();
    const c=document.createElement("canvas"),x=c.getContext("2d");
    if(isPdf(f)){const lib=await loadPdf(),doc=await lib.getDocument({data:new Uint8Array(buf),isEvalSupported:false}).promise;
      try{const pg=await doc.getPage(1),b=pg.getViewport({scale:1}),vp=pg.getViewport({scale:Math.min(3,1800/b.width)});c.width=vp.width;c.height=vp.height;x.fillStyle="#fff";x.fillRect(0,0,c.width,c.height);await pg.render({canvasContext:x,viewport:vp}).promise;}finally{doc.destroy();}}
    else{const im=await createImageBitmap(new Blob([buf],{type:f.type||"image/jpeg"}));const k=Math.min(1,1800/im.width);c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);x.fillStyle="#fff";x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);}
    const y0=Math.round(c.height*MZ_HIDE[0]),y1=Math.round(c.height*MZ_HIDE[1]);
    x.fillStyle="#eef1f6";x.fillRect(0,y0,c.width,y1-y0);x.strokeStyle="#94a3b8";x.lineWidth=Math.max(2,c.width/400);x.strokeRect(x.lineWidth,y0,c.width-2*x.lineWidth,y1-y0);
    x.fillStyle="#475569";x.font=`700 ${Math.round(c.width/28)}px Heebo, Arial, sans-serif`;x.textAlign="center";x.textBaseline="middle";x.direction="rtl";x.fillText("פרטי תשלום – מוסתר",c.width/2,(y0+y1)/2);
    const blob=await new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error("blob")),"image/jpeg",.88));
    const u=await assets.upload(blob,{type:"image/jpeg"});
    const cur=rows.find(x=>x.id===r.id)||r;if(cur.merkazFieldFile&&cur.merkazFieldFile.src===f.id&&!force)return; // another office screen made it meanwhile
    await db.batch([{op:"update",path:"clients/"+r.id,data:{merkazFieldFile:{id:u.id,name:"טופס מרכז ללא מחירים - "+(r.name||"")+".jpg",type:"image/jpeg",size:u.sizeBytes||blob.size,at:now(),src:f.id},merkazFieldError:null,updatedAt:now()},...(cur._v?{ifVersion:cur._v}:{})}]).catch(e=>{if(!e||e.code!=="conflict")throw e;});
  }catch(e){await patch(r.id,{merkazFieldError:"לא ניתן להכין עותק לשטח מהקובץ הזה ("+fmtD(now())+")"});}
  finally{mzBusy=null;}if(openId===r.id)renderFile();
}
// במשרד, ברקע: כל טופס מרכז שאין לו עדיין עותק לשטח
let mzRun=false;
async function merkazQueue(){if(mzRun||!W()||!officeRole()||role==="viewer")return;mzRun=true;
  try{for(;;){const r=rows.find(r=>r.merkazFile&&r.merkazFile.id&&!(r.merkazFieldFile&&r.merkazFieldFile.src===r.merkazFile.id)&&!r.merkazFieldError&&!mzTried.has(r.id+r.merkazFile.id));if(!r)break;
    mzTried.add(r.id+r.merkazFile.id);await merkazToField(r);await new Promise(x=>setTimeout(x,1500));}}finally{mzRun=false;}}

/* ---------- אישור קונסטרוקטור ---------- */
// בפאנל השטח, כפתור אופציונלי בתיק: "צירוף אישור קונסטרוקטור להזמנה זו בלבד". חגי חותם על המסך,
// ונוצר PDF עם פרטי ההזמנה והלקוח והחתימה הדיגיטלית שלו. הקובץ נשמר בתיק (entryForm.constructorFile),
// עולה לנספחי פריוריטי עם שאר החומרים, ונכנס לתור למייל לנטלי (notifications/constructor_<תיק>_<at>, to:"natali")
// רק כשמצב השליחה האוטומטית פעיל. המייל עצמו יוצא מסבב הסנכרון, כששליחת המיילים פעילה.
// כבוי עד הוראה של נדב: הכפתור בשטח ומצב השליחה האוטומטית מוצגים אפורים. הפעלה = שינוי ל-true בגרסה הבאה
const CON_ENABLED=false;
const conBy=()=>String(settings.constructorFor||"חגי").trim();
const conMine=r=>{const b=norm(conBy());return !!b&&([r.measurer,r.contractor].some(x=>norm(x)===b)||norm(myNm).split(" ").includes(b));};
const conOn=()=>CON_ENABLED&&!!settings.constructorAuto;
const conFile=r=>{const f=(r.entryForm||{}).constructorFile;return f&&f.id?f:null;};
const conId=r=>"constructor_"+r.id+"_"+((r.entryForm||{}).constructorAt||0);
const CON_TEXT="הריני לאשר כי ביקרתי באתר ובדקתי את המבנה המפורט מעלה, וכי לפי בדיקתי המבנה מתאים לשאת את מערכת האנרגיה הסולארית המתוכננת בו, בהתאם לפרטי ההזמנה.";
function conDetails(r){const L=curLay(r)||{},ef=r.entryForm||{};
  return [["שם הלקוח",r.name],["כתובת האתר",r.address||r.roofGeo],["טלפון",r.phone],["מס׳ הזמנה בפריוריטי",r.soNumber],["מס׳ אישור PV",r.pvRef],["הספק AC (קו״ט)",r.acKw],["הספק DC (קו״ט)",L.kw||r.dcKw],
    ["מספר פאנלים",L.panels],["סוג פאנל",L.panelType||ef.panelType],["סוג ממיר",L.inverter||ef.inverterType||r.inverter],["אגירה",r.storageKw],["סוג גג",r.roof],["מיקום הגג",r.roofLocation]].filter(x=>x[1]!=null&&String(x[1]).trim()!=="");}
let conRun=false;
async function constructorQueue(){if(conRun||!conOn()||!W()||!officeRole()||role==="viewer")return;conRun=true;
  try{const from=+settings.constructorAutoAt||0;
    for(const r of rows.filter(r=>conFile(r)&&(r.entryForm.constructorAt||0)>=from)){const id=conId(r);if(notifs.some(n=>n.id===id))continue;
      try{if((await db.doc("notifications/"+id).get()).exists)continue;}catch(_){continue;}
      await notify(id,{type:"constructor",to:"natali",clientId:r.id,text:"אישור קונסטרוקטור – "+(r.name||"")+(r.soNumber?" ("+r.soNumber+")":""),email:settings.nataliEmail||"",fileId:conFile(r).id,fileName:conFile(r).name||"",signedBy:r.entryForm.constructorBy||""});}}
  finally{conRun=false;}}
const conState=r=>{if(!conFile(r))return"";const n=notifs.find(x=>x.id===conId(r));return n?(n.sentAt?"נשלח לנטלי "+fmtD(n.sentAt):"ממתין לשליחה לנטלי"):!conOn()?"השליחה האוטומטית לנטלי כבויה":"";};
// חתימה: מצוירת על המסך פעם אחת ונשמרת במכשיר הזה בלבד
const SIGK=()=>"hz_sig_"+(me&&me.id||"");
const sigGet=()=>{try{return localStorage.getItem(SIGK())||"";}catch(_){return"";}};
let sigStrokes=[],sigDirty=false;
function showConstructor(id){const r=rows.find(x=>x.id===id);if(!r)return;const old=sigGet();sigStrokes=[];sigDirty=false;
  mini(`<div class="shead"><h2>אישור קונסטרוקטור – להזמנה זו בלבד</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p class="hint">האישור יצורף לתיק של <b>${esc(r.name||"")}</b> בלבד, ויעלה עם שאר החומרים לנספחי ההזמנה בפריוריטי.</p>
  <dl class="fdl">${conDetails(r).map(([l,v])=>`<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
  <p style="margin:10px 0;font-size:14px">${esc(CON_TEXT)}</p>
  <div class="efsec">חתימה – ${esc(myNm||"")}</div>
  <div class="sigbox">${old?`<img id="sigOld" src="${esc(old)}" alt="החתימה השמורה">`:""}<canvas id="sigPad" width="900" height="300" ${old?"hidden":""} aria-label="אזור חתימה"></canvas></div>
  <div class="linkrow"><button class="btn sm" type="button" data-signew>${old?"חתימה חדשה":"ניקוי"}</button><span class="hint">${old?"החתימה השמורה במכשיר הזה":"לחתום עם האצבע בתוך המסגרת"}</span></div>
  <label class="ck" style="margin-top:10px"><input type="checkbox" id="conOk"> אני מאשר את הפרטים ואת החתימה</label>
  <div class="actions"><span></span><button class="btn ok" type="button" data-congo="${esc(id)}">הפקת האישור וצירוף להזמנה</button></div><p class="hint" id="conMsg" role="status"></p>`,"var(--g5)");
  $("miniSheet").style.maxWidth="640px";sigWire();}
function sigWire(){const c=$("sigPad");if(!c)return;const x=c.getContext("2d");let cur=null;
  const pt=e=>{const b=c.getBoundingClientRect();return[(e.clientX-b.left)*c.width/b.width,(e.clientY-b.top)*c.height/b.height];};
  const draw=()=>{x.clearRect(0,0,c.width,c.height);x.strokeStyle="#0b2a6f";x.lineWidth=5;x.lineCap="round";x.lineJoin="round";for(const s of sigStrokes){x.beginPath();s.forEach((q,k)=>k?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1]));if(s.length===1)x.lineTo(s[0][0]+.1,s[0][1]);x.stroke();}};
  c.onpointerdown=e=>{e.preventDefault();c.setPointerCapture(e.pointerId);cur=[pt(e)];sigStrokes.push(cur);sigDirty=true;draw();};
  c.onpointermove=e=>{if(!cur)return;cur.push(pt(e));draw();};c.onpointerup=c.onpointercancel=()=>{cur=null;};draw();}
// עמוד A4 כתמונה, עטוף ב-PDF (ללא ספריות): JPEG בתוך PDF של עמוד אחד
function jpegPdf(jpg,w,h){const E=new TextEncoder(),parts=[],off=[];let n=0;const put=b=>{b=typeof b==="string"?E.encode(b):b;parts.push(b);n+=b.length;};
  const obj=(i,...body)=>{off[i]=n;put(i+" 0 obj\n");body.forEach(put);put("\nendobj\n");};
  put("%PDF-1.4\n");const W=595.28,H=841.89,cnt=`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");obj(2,"<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  obj(4,`<< /Length ${cnt.length} >>\nstream\n${cnt}\nendstream`);
  obj(5,`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`,jpg,"\nendstream");
  const x=n;put(`xref\n0 6\n0000000000 65535 f \n${[1,2,3,4,5].map(i=>String(off[i]).padStart(10,"0")+" 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts,{type:"application/pdf"});}
const loadImg=src=>new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=src;});
async function conPdf(r,sigUrl){
  const W=1240,H=1754,c=document.createElement("canvas");c.width=W;c.height=H;const x=c.getContext("2d"),M=90,F="Heebo, Arial, sans-serif";
  try{await document.fonts.load("700 30px Heebo");}catch(_){}
  x.fillStyle="#fff";x.fillRect(0,0,W,H);x.direction="rtl";x.textAlign="right";x.textBaseline="alphabetic";
  try{const lg=await loadImg("logo.png"),lh=110,lw=lg.width*lh/lg.height;x.drawImage(lg,M,M-20,lw,lh);}catch(_){}
  const d=new Date();x.fillStyle="#0b2a6f";x.font=`700 54px ${F}`;x.fillText("אישור קונסטרוקטור",W-M,M+50);
  x.fillStyle="#475569";x.font=`400 26px ${F}`;x.fillText("תאריך: "+d.getDate()+"."+(d.getMonth()+1)+"."+d.getFullYear(),W-M,M+95);
  x.strokeStyle="#f08a00";x.lineWidth=5;x.beginPath();x.moveTo(M,M+125);x.lineTo(W-M,M+125);x.stroke();
  let y=M+190;x.fillStyle="#0b2a6f";x.font=`700 32px ${F}`;x.fillText("פרטי ההזמנה והלקוח",W-M,y);y+=24;
  for(const [l,v] of conDetails(r)){y+=58;x.fillStyle="#f1f5fb";x.fillRect(M,y-40,W-2*M,52);x.fillStyle="#475569";x.font=`700 26px ${F}`;x.fillText(l,W-M-16,y-6);
    x.fillStyle="#0f172a";x.font=`400 28px ${F}`;x.fillText(String(v),W-M-330,y-6);}
  y+=100;x.fillStyle="#0f172a";x.font=`400 30px ${F}`;
  {const words=CON_TEXT.split(" ");let line="";for(const w of words){const t=line?line+" "+w:w;if(x.measureText(t).width>W-2*M&&line){x.fillText(line,W-M,y);y+=46;line=w;}else line=t;}if(line)x.fillText(line,W-M,y);}
  y+=110;x.fillStyle="#0b2a6f";x.font=`700 30px ${F}`;x.fillText("חתימת "+(myNm||""),W-M,y);
  try{const sg=await loadImg(sigUrl),sw=520,sh=sg.height*sw/sg.width;x.drawImage(sg,W-M-sw,y+20,sw,sh);x.strokeStyle="#94a3b8";x.lineWidth=2;x.beginPath();x.moveTo(W-M-sw,y+30+sh);x.lineTo(W-M,y+30+sh);x.stroke();y+=sh+80;}catch(_){y+=80;}
  x.fillStyle="#64748b";x.font=`400 22px ${F}`;x.fillText(`נחתם דיגיטלית באפליקציית הצבות · ${myNm||""} · ${d.getDate()}.${d.getMonth()+1}.${d.getFullYear()} ${d.toTimeString().slice(0,5)}`,W-M,y);
  x.fillText("מאורות אנרגיה מתחדשת",W-M,H-M);
  const jb=await new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error("blob")),"image/jpeg",.9));
  return jpegPdf(new Uint8Array(await jb.arrayBuffer()),W,H);}
async function conGo(id,btn){const r=rows.find(x=>x.id===id);if(!r)return;const m=$("conMsg");
  if(!$("conOk").checked){m.textContent="לסמן שהפרטים והחתימה מאושרים";m.style.color="var(--bad)";return;}
  let sig=sigGet();const pad=$("sigPad");
  if(pad&&!pad.hidden){if(!sigStrokes.length){m.textContent="לחתום בתוך המסגרת";m.style.color="var(--bad)";return;}sig=pad.toDataURL("image/png");try{localStorage.setItem(SIGK(),sig);}catch(_){}}
  btn.disabled=true;m.style.color="";m.textContent="מפיק את האישור…";
  try{const pdf=await conPdf(r,sig),u=await assets.upload(pdf,{type:"application/pdf"}),t=now();
    const f={id:u.id,name:"אישור קונסטרוקטור - "+(r.name||"")+".pdf",type:"application/pdf",size:u.sizeBytes||pdf.size,at:t};
    const ef={...(r.entryForm||{}),...fdOf(id).ef,constructorFile:f,constructorAt:t,constructorBy:myNm||""};
    if(!await patch(id,{entryForm:ef}))throw new Error("save");
    try{await db.collection("clients/"+id+"/entryLog").add({at:t,by:me&&me.id||null,action:"save",changes:{constructorFile:["",f.name]}});}catch(_){}
    await notify("con_"+id+"_"+t,{type:"entryForm",to:"anna",clientId:id,text:"צורף אישור קונסטרוקטור – "+(r.name||"")});
    await HZ.pull().catch(()=>{});closeMini();say2("אישור הקונסטרוקטור צורף להזמנה");if(openId===id)renderFile();
  }catch(_){btn.disabled=false;m.textContent="ההפקה נכשלה – בדקו את החיבור ונסו שוב";m.style.color="var(--bad)";}}

/* ---------- materials for Priority attachments ---------- */
function priMaterials(r){
  const up=r.priorityUploads||{},M=[];
  const add=(key,label)=>M.push({key,label,done:up[key]&&up[key].at||0});
  if(r.pvFile&&r.pvFile.id)add(r.pvFile.id,"אישור PV");
  if(r.agreementFile&&r.agreementFile.id)add(r.agreementFile.id,"הסכם");
  (r.roofPhotos||[]).filter(p=>p&&p.id).forEach((p,i)=>add(p.id,"תמונת גג "+(i+1)+(p.name?" – "+p.name:"")));
  lays(r).forEach((l,i)=>{if(l.file&&l.file.id)add(l.file.id,"הצבה גרסה "+(i+1)+(l.status==="approved"?" (מאושרת)":""));});
  (r.issuedDocs||[]).filter(d=>d&&d.file&&d.file.id).forEach(d=>add(d.file.id,d.label+" "+fmtD(d.at)));picks(r).filter(p=>p.file&&p.file.id).forEach(p=>add(p.file.id,"תעודת ציוד "+fmtD(p.at)));
  const EF=r.entryForm||{};
  if(EF.submittedAt&&(doneAt(r)||!formLeft(r).length))add("entryForm@"+EF.submittedAt,"טופס כניסה לפרויקט (PDF)");
  if(EF.tourFile&&EF.tourFile.id)add(EF.tourFile.id,"טופס סיור טכני");
  if(EF.constructorFile&&EF.constructorFile.id)add(EF.constructorFile.id,"אישור קונסטרוקטור");
  efPhList(EF,"panelPhotos").forEach((p,i)=>add(p.id,"לוח ראשי – תמונה "+(i+1)));
  efPhList(EF,"meterPhoto").forEach(p=>add(p.id,"צילום מונה באתר"));
  efPhList(EF,"prodMeterPhoto").forEach(p=>add(p.id,"מיקום מונה ייצור"));
  const P=r.preRoof||{};
  if(P.at&&(doneAt(r)||!formLeft(r).length))add("preRoof@"+P.at,"דוח טרום עלייה לגג (PDF)");
  (r.reportPhotos||[]).filter(p=>p&&p.id).forEach((p,i)=>add(p.id,"תמונת תיעוד "+(i+1)));
  if(r.measureFile&&r.measureFile.id)add(r.measureFile.id,"קובץ מדידה");
  return M;
}

/* ---------- ייצוא לאקסל ---------- */
// קובץ אקסל אמיתי (xlsx), נבנה בדפדפן בלי ספרייה ובלי לשלוח נתונים החוצה. גיליון מימין לשמאל, כותרת קפואה וסינון
const XT=new TextEncoder(),crcT=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function zipStore(files){const out=[],cen=[];let off=0;const u=(n,l)=>{const b=new Uint8Array(l);for(let i=0;i<l;i++)b[i]=(n>>>(8*i))&255;return b;};
  for(const [name,txt] of files){const d=XT.encode(txt),nm=XT.encode(name);let c=0xFFFFFFFF;for(let i=0;i<d.length;i++)c=crcT[(c^d[i])&255]^(c>>>8);c=(c^0xFFFFFFFF)>>>0;
    const h=[u(20,2),u(0x0800,2),u(0,2),u(0,2),u(0x21,2),u(c,4),u(d.length,4),u(d.length,4),u(nm.length,2),u(0,2)];
    out.push(u(0x04034b50,4),...h,nm,d);cen.push([u(0x02014b50,4),u(20,2),...h,u(0,2),u(0,2),u(0,2),u(0,4),u(off,4),nm]);off+=30+nm.length+d.length;}
  const cs=off;let cl=0;cen.forEach(c=>c.forEach(b=>{out.push(b);cl+=b.length;}));out.push(u(0x06054b50,4),u(0,2),u(0,2),u(files.length,2),u(files.length,2),u(cl,4),u(cs,4),u(0,2));
  return new Blob(out,{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});}
const xcol=n=>{let s="";for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
const xesc=v=>String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").slice(0,32000);
const xdate=v=>{if(!v)return null;const m=typeof v==="string"&&v.match(/^(\d{4})-(\d\d)-(\d\d)/);const d=m?new Date(+m[1],+m[2]-1,+m[3]):new Date(typeof v==="number"?v:Date.parse(v));return isNaN(d)?null:Math.round((Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-Date.UTC(1899,11,30))/864e5);};
// sheet: {name, cols:[{l,t:"s"|"n"|"d",w}], rows:[[...]], total:[...]|null}
function xlsxBlob(sheets){
  const fills=["FF14213D","FFE8EEF9"],ST={h:1,d:2,n:3,s:4,ts:5,tn:6};
  const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.0##"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map(c=>`<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD5DCE8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1" readingOrder="2"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top" wrapText="1" readingOrder="2"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" readingOrder="2"/></xf><xf numFmtId="165" fontId="2" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf><xf numFmtId="3" fontId="2" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const cell=(v,t,r,c,tot)=>{const ref=xcol(c)+r;if(v===null||v===undefined||v==="")return tot?`<c r="${ref}" s="${ST.ts}"/>`:"";
    if(t==="n"){const n=typeof v==="number"?v:/^\s*-?[\d,]*\.?\d+\s*$/.test(v)?parseFloat(String(v).replace(/,/g,"")):NaN;if(!isNaN(n))return `<c r="${ref}" s="${(tot?ST.tn:ST.n)+(Number.isInteger(n)?(tot?2:4):0)}"><v>${n}</v></c>`;}
    if(t==="d"){const d=xdate(v);if(d!==null)return `<c r="${ref}" s="${ST.d}"><v>${d}</v></c>`;}
    return `<c r="${ref}" s="${tot?ST.ts:ST.s}" t="inlineStr"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;};
  const sh=sheets.map(s=>{const n=s.cols.length,last=xcol(n-1),w=s.cols.map((c,j)=>c.t==="d"?12:Math.min(c.w||45,Math.max(9,Math.ceil(c.l.length*.75)+3,...s.rows.slice(0,400).map(r=>Math.max(...String(r[j]??"").split("\n").map(x=>x.length))+2))));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${s.rows.length+1+(s.total?1:0)}"/><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${w.map((x,j)=>`<col min="${j+1}" max="${j+1}" width="${x}" customWidth="1"/>`).join("")}</cols><sheetData><row r="1" ht="32" customHeight="1">${s.cols.map((c,j)=>`<c r="${xcol(j)}1" s="1" t="inlineStr"><is><t>${xesc(c.l)}</t></is></c>`).join("")}</row>${s.rows.map((r,i)=>`<row r="${i+2}">${r.map((v,j)=>cell(v,s.cols[j].t,i+2,j)).join("")}</row>`).join("")}${s.total?`<row r="${s.rows.length+2}">${s.total.map((v,j)=>cell(v,typeof v==="number"?"n":"s",s.rows.length+2,j,1)).join("")}</row>`:""}</sheetData><autoFilter ref="A1:${last}${Math.max(2,s.rows.length+1)}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;});
  return zipStore([["[Content_Types].xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sh.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s,i)=>`<sheet name="${xesc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")}</sheets><definedNames>${sheets.map((s,i)=>`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${s.name}'!$A$1:$${xcol(s.cols.length-1)}$${Math.max(2,s.rows.length+1)}</definedName>`).join("")}</definedNames></workbook>`],
    ["xl/_rels/workbook.xml.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sh.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("")}<Relationship Id="rId${sh.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml",styles],...sh.map((x,i)=>["xl/worksheets/sheet"+(i+1)+".xml",x])]);}
const yn=v=>v===true?"כן":v===false?"לא":"",has=f=>f&&f.id?"יש":"",cliOf=i=>i.clientId?allRows.find(r=>r.id===i.clientId)||{}:{},whenL=v=>v?(WHEN[v]||[v])[0]:"";
// [מפתח, כותרת, סוג, ערך, כבוי כברירת מחדל]
const XC={installs:[["name","שם לקוח","s",i=>i.name],["date","תאריך התקנה","d",i=>i.date],["month","חודש","s",i=>{const m=(i.date||i.month||"").slice(0,7);return m?m.slice(5)+"/"+m.slice(0,4):"";}],["site","ביתי / מסחרי / חקלאי","s",i=>siteOf(i).v],["struct","סוג מבנה","s",i=>projOf(cliOf(i))||i.structure||""],["kw","הספק (קו״ט)","n",i=>i.kw],["status","סטטוס","s",i=>(ISC[i.status]||ISC.planned).l],["installer","מתקין","s",i=>i.installer],["panel","סוג פאנל","s",i=>i.panel],["inverter","סוג ממיר","s",i=>i.inverter],["opsNotes","הערות תפעול","s",i=>i.opsNotes],["payStatus","סטטוס גבייה","s",i=>i.payStatus],["so","הזמנה בפריוריטי","s",i=>i.soNumber||i.priSo||i.priNotesSo||cliOf(i).soNumber],["cli","תיק מקושר","s",i=>cliOf(i).name],["addr","כתובת","s",i=>cliOf(i).address||i.address],["phone","טלפון","s",i=>cliOf(i).phone],["agent","סוכן","s",i=>cliOf(i).agentName],["pv","מספר PV","s",i=>cliOf(i).pvRef],["breaker","מפסק הותקן","d",i=>i.breaker&&i.breaker.at],["inspector","בודק פרטי תואם","d",i=>i.inspector&&i.inspector.at],["bell","ממתין לטיפול של","s",i=>bellsOpen(i).map(b=>b.to+": "+(b.added||"")).join("\n")],["upg","שדרוג","s",i=>isUpgI(i)?"כן":"לא"],["priSt","סטטוס בפריוריטי","s",i=>(i.priSt||{}).st],["meterConnAt","תאריך חיבור מונים","d",i=>i.meterConnAt],["kwAc","הספק AC","n",i=>i.kwAc],["source","מקור","s",i=>i.source],["log","לוג","s",i=>(i.log||[]).map(x=>fmtD(x.at)+" "+(x.by||"")+": "+(x.text||"")).join("\n")],["createdAt","נוצר","d",i=>i.createdAt],["updatedAt","עודכן ידנית","d",i=>i.updatedAt]],
clients:[["name","שם לקוח","s",r=>r.name],["stage","שלב","s",r=>r.removedAt?"הוסר":inPool(r)?"מאגר":(SC[stage(r)]||{}).l],["site","ביתי / מסחרי / חקלאי","s",r=>clsOf(r).v],["struct","סוג מבנה","s",r=>projOf(r)],["contactName","איש קשר","s",r=>r.contactName],["phone","טלפון","s",r=>r.phone],["address","כתובת","s",r=>r.address],["roofLocation","מיקום הגג","s",r=>r.roofLocation],["roof","סוג גג","s",r=>r.roof],["gushHelka","גוש וחלקה","s",r=>r.gushHelka],["agentName","סוכן","s",r=>r.agentName],["soNumber","הזמנה בפריוריטי","s",r=>r.soNumber],["soNumbersAll","כל ההזמנות","s",r=>r.soNumbersAll],["orderType","סוג הזמנה","s",r=>isUpg(r)?"שדרוג":"חדשה"],["backup","הזמנת גיבוי","s",r=>r.backupOrder&&r.backupOrder.at?"כן":""],["pvApproved","PV אושר","s",r=>yn(!!r.pvApproved)],["pvRef","מספר PV","s",r=>r.pvRef],["pvAt","תאריך PV","d",r=>r.pvAt],["acKw","הספק AC","n",r=>r.acKw],["dcKw","הספק DC","n",r=>r.dcKw],["inverter","סוג ממיר","s",r=>r.inverter],["panelsAc3","הספק פאנלים","s",r=>r.panelsAc3],["storageKw","אגירה","s",r=>r.storageKw],["meterNumber","מספר מונה","s",r=>r.meterNumber],["meterSource","מקור מספר המונה","s",r=>r.meterSource],["hasProdMeter","מונה ייצור","s",r=>yn(r.hasProdMeter)],["connection","גודל חיבור","s",r=>r.connection],["connIncrease","חיבור להגדלה","s",r=>r.connIncrease],["increaseNo","מס׳ הגדלה","s",r=>r.increaseNo],["billName","שם בחשבון חשמל","s",r=>r.billName],["contractNo","מס׳ חוזה","s",r=>r.contractNo],["ownerId","ת״ז / ח״פ","s",r=>r.ownerId,1],["missing","חסר למסירה לקבלן","s",r=>{try{return readyMissing(r).map(x=>typeof x==="string"?x:x&&(x.l||x[1]||x[0])||"").join(", ");}catch(_){return"";}}],["installWhen","מועד התקנה","s",r=>whenL(r.installWhen)],["measurer","נשלח למדידה אצל","s",r=>r.measurer],["measuredAt","נמדד","d",r=>r.measuredAt],["contractor","קבלן","s",r=>r.contractor],["sent","הועבר לקבלן","d",r=>r.sentToContractorAt],["execDate","כניסה לביצוע","d",r=>r.execDate],["workDoneAt","העבודה הסתיימה","d",r=>r.workDoneAt],["layouts","גרסאות הצבה","n",r=>(r.layouts||[]).length||""],["pvFile","קובץ PV","s",r=>has(r.pvFile)],["agreementFile","הסכם","s",r=>has(r.agreementFile)],["merkazFile","טופס מרכז","s",r=>has(r.merkazFile)],["roofPhotos","תמונות גג","n",r=>(r.roofPhotos||[]).length||""],["entry","טופס כניסה הוגש","d",r=>r.entryForm&&r.entryForm.submittedAt],["admin","הערת מנהל","s",r=>r.adminNote&&[r.adminNote.text,r.adminNote.flag].filter(Boolean).join(" · ")],["notes","הערות משרד","s",r=>r.notes],["fieldNote","הערת שטח","s",r=>r.fieldNote],["priErr","הערות פריוריטי","s",r=>[r.soError,r.phoneLookupError,r.priorityError].filter(Boolean).join(" · ")],["priRun","הועלה לפריוריטי","d",r=>r.priorityLastRun],["board","בלוח ההתקנות","s",r=>installs.filter(i=>i.clientId===r.id).map(i=>(ISC[i.status]||ISC.planned).l+(i.date?" "+fmtIso(i.date):"")).join(", ")],["createdAt","נפתח","d",r=>r.createdAt],["removed","הוסר","d",r=>r.removedAt],["removedWhy","סיבת הסרה","s",r=>r.removedReason]],
pv:[["ref","מספר PV","s",p=>p.ref],["name","שם","s",p=>p.name],["address","כתובת","s",p=>p.address],["phone","טלפון","s",p=>p.phone],["ac","הספק AC","n",p=>p.ac],["so","הזמנה בפריוריטי","s",p=>p.so],["date","תאריך","d",p=>p.date||p.at],["state","מצב","s",p=>p.matched?"שויך לתיק":p.assignedTo?"נשלח למדידה":"ממתין"],["cli","תיק","s",p=>{const r=p.matched&&allRows.find(x=>x.id===p.matched);return r?r.name:"";}],["assignedTo","נשלח למדידה אצל","s",p=>p.assignedTo],["assignedAt","נשלח בתאריך","d",p=>p.assignedAt],["prod","מונה ייצור","s",p=>yn(p.hasProdMeter)],["source","מקור","s",p=>p.source],["err","הערת שיוך","s",p=>p.priLookupError]]};
const XN={sum:"סיכום חודשי",installs:"התקנות",clients:"תיקים",pv:"הזמנות PV"};
let xs=null;
const xsNew=k=>{let off={};try{off=JSON.parse(localStorage.getItem("hz_xoff")||"{}")||{};}catch(_){}const o=Object.fromEntries(Object.keys(XC).map(t=>[t,new Set(Array.isArray(off[t])?off[t]:XC[t].filter(c=>c[4]).map(c=>c[0]))]));
  return{on:new Set(k==="clients"?["clients"]:["sum","installs"]),from:new Date().getFullYear()+"-01",to:new Date().getFullYear()+"-12",site:"",status:"",who:"",stage:"",agent:"",q:"",rm:false,off:o};};
const xInst=()=>installs.filter(i=>{const m=(i.date||i.month||"").slice(0,7);return(!xs.from||!m||m>=xs.from)&&(!xs.to||!m||m<=xs.to)&&(!xs.site||(siteOf(i).v||"-")===xs.site)&&(!xs.status||(i.status||"planned")===xs.status)&&(!xs.who||(i.installer||"").trim()===xs.who)&&(!xs.agent||(cliOf(i).agentName||"")===xs.agent)&&(!xs.q||hasAll(nq([i.name,i.opsNotes,i.payStatus,i.panel,i.inverter,cliOf(i).address].join(" ")),nq(xs.q).split(/\s+/).filter(Boolean)));}).sort((a,b)=>(a.date||(a.month||"9999")+"-99").localeCompare(b.date||(b.month||"9999")+"-99")||(a.order||0)-(b.order||0));
const xCli=()=>(xs.rm?allRows:rows).filter(r=>(!xs.site||(clsOf(r).v||"-")===xs.site)&&(!xs.agent||(r.agentName||"")===xs.agent)&&(!xs.stage||(xs.stage==="pool"?inPool(r):!inPool(r)&&stage(r)===xs.stage))&&(!xs.q||hasAll(hayClient(r),nq(xs.q).split(/\s+/).filter(Boolean))));
const xPv=()=>inbox.filter(p=>!xs.q||hasAll(nq([p.name,p.address,p.ref,p.so].join(" ")),nq(xs.q).split(/\s+/).filter(Boolean)));
const xRows={installs:()=>xInst(),clients:()=>xCli(),pv:()=>xPv()};
function xSheet(k){const cols=XC[k].filter(c=>!xs.off[k].has(c[0])),L=xRows[k](),out={name:XN[k],cols:cols.map(c=>({l:c[1],t:c[2],w:["notes","log","opsNotes","admin"].includes(c[0])?60:0})),rows:L.map(x=>cols.map(c=>{const v=c[3](x);return v===undefined?null:v;})),total:null};
  if(k==="installs"&&L.length){const j=cols.findIndex(c=>c[0]==="kw");if(j>0){out.total=cols.map(()=>null);out.total[0]=`סה״כ ${L.length} התקנות`;out.total[j]=Math.round(kwSumOf(L)*100)/100;}}return out;}
function xSum(){const L=xInst(),ys=[...new Set(L.map(i=>(i.date||i.month||"").slice(0,4)).filter(Boolean))].sort(),r2=n=>Math.round(n*100)/100;
  const M=ys.flatMap(y=>kwMonths(+y,L).filter(q=>q.c).map(q=>[q.m.slice(5)+"/"+y,...KCAT.flatMap(c=>[r2(q.cat[c].kw),q.cat[c].n]),r2(q.kw),q.dc,r2(q.open),q.oc,r2(q.all),q.c]));
  const cols=[{l:"חודש",t:"s"},...KCAT.flatMap(c=>[{l:c+" – קו״ט שהותקן",t:"n"},{l:c+" – התקנות",t:"n"}]),{l:"סה״כ הותקן (קו״ט)",t:"n"},{l:"התקנות שהסתיימו",t:"n"},{l:"לא הסתיימו (קו״ט)",t:"n"},{l:"התקנות שלא הסתיימו",t:"n"},{l:"סה״כ בלוח (קו״ט)",t:"n"},{l:"סה״כ התקנות",t:"n"}];
  return{name:XN.sum,cols,rows:M,total:M.length?cols.map((_,j)=>j?r2(M.reduce((s,r)=>s+r[j],0)):"סה״כ"):null};}
function showExport(k){xs=xsNew(k);mini("");$("miniSheet").classList.remove("narrow");drawExport();}
function drawExport(){const op=(v,l,cur)=>`<option value="${esc(v)}" ${v===cur?"selected":""}>${esc(l)}</option>`,uq=a=>[...new Set(a.map(x=>String(x||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"he")),I=xs.on.has("installs")||xs.on.has("sum"),C=xs.on.has("clients");
  const keep=$("miniSheet").scrollTop,open=[...document.querySelectorAll("#miniSheet details[open]")].map(d=>d.dataset.xd);
  $("miniSheet").innerHTML=`<div class="shead"><h2>ייצוא לאקסל</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <section class="blk"><h3>מה לייצא</h3><div class="xpick">${Object.entries(XN).map(([t,l])=>`<label><input type="checkbox" data-xon="${t}" ${xs.on.has(t)?"checked":""}> ${l}${t==="sum"?"":` <b>(${xRows[t]().length})</b>`}</label>`).join("")}</div><p class="hint">כל בחירה היא גיליון נפרד באותו קובץ.</p></section>
  <section class="blk"><h3>סינון</h3><div class="grid">
    ${I?`<label class="f">מחודש<input type="month" data-xf="from" value="${xs.from}"></label><label class="f">עד חודש<input type="month" data-xf="to" value="${xs.to}"></label>
    <label class="f">סטטוס התקנה<select data-xf="status">${op("","הכול",xs.status)}${IST.map(([a,b])=>op(a,b,xs.status)).join("")}</select></label><label class="f">מתקין<select data-xf="who">${op("","הכול",xs.who)}${uq(installs.map(i=>i.installer)).map(x=>op(x,x,xs.who)).join("")}</select></label>`:""}
    ${I||C?`<label class="f">ביתי / מסחרי / חקלאי<select data-xf="site">${op("","הכול",xs.site)}${SITE.map(x=>op(x,x,xs.site)).join("")}${op("-","לא נקבע",xs.site)}</select></label><label class="f">סוכן<select data-xf="agent">${op("","הכול",xs.agent)}${uq(rows.map(r=>r.agentName)).map(x=>op(x,x,xs.agent)).join("")}</select></label>`:""}
    ${C?`<label class="f">שלב התיק<select data-xf="stage">${op("","הכול",xs.stage)}${STAGES.map(x=>op(x.k,x.l,xs.stage)).join("")}</select></label><label class="xchk"><input type="checkbox" data-xrm ${xs.rm?"checked":""}> כולל תיקים שהוסרו</label>`:""}
    <label class="f full">חיפוש חופשי<input type="search" data-xf="q" value="${esc(xs.q)}" placeholder="שם, יישוב, הערה"></label></div></section>
  ${Object.keys(XC).filter(t=>xs.on.has(t)).map(t=>`<details class="blk xcols" data-xd="${t}" ${open.includes(t)?"open":""}><summary><b>עמודות – ${XN[t]}</b> <span class="hint">${XC[t].length-xs.off[t].size} מתוך ${XC[t].length}</span></summary><div class="linkrow"><button class="btn sm" type="button" data-xall="${t}">בחירת הכול</button><button class="btn sm" type="button" data-xnone="${t}">ניקוי</button></div><div class="xpick c3">${XC[t].map(c=>`<label><input type="checkbox" data-xc="${c[0]}" data-xt="${t}" ${xs.off[t].has(c[0])?"":"checked"}> ${esc(c[1])}</label>`).join("")}</div></details>`).join("")}
  <div class="actions"><span class="hint" id="xMsg" role="status"></span><button class="btn primary" type="button" data-xgo ${xs.on.size?"":"disabled"}>⬇ הורדת קובץ אקסל</button></div>`;$("miniSheet").scrollTop=keep;}
function goExport(btn){const say=t=>{const m=$("xMsg");if(m)m.textContent=t;};
  const bad=Object.keys(XC).find(t=>xs.on.has(t)&&xs.off[t].size>=XC[t].length);if(bad){say(`לא נבחרו עמודות בגיליון "${XN[bad]}"`);return;}
  btn.disabled=true;try{try{localStorage.setItem("hz_xoff",JSON.stringify(Object.fromEntries(Object.entries(xs.off).map(([k,v])=>[k,[...v]]))));}catch(_){}
    const S=[];if(xs.on.has("sum"))S.push(xSum());for(const k of Object.keys(XC))if(xs.on.has(k))S.push(xSheet(k));
    const a=document.createElement("a"),u=URL.createObjectURL(xlsxBlob(S));a.href=u;a.download=`הצבות והתקנות - ${iso(new Date()).split("-").reverse().join(".")}.xlsx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),6e4);say("הקובץ ירד.");
  }catch(e){console.error(e);say("הייצוא נכשל, נסו שוב.");}finally{btn.disabled=false;}}
document.addEventListener("change",e=>{const t=e.target,d=t.dataset||{};if(!xs||!t.closest("#miniSheet"))return;
  if(d.xon){t.checked?xs.on.add(d.xon):xs.on.delete(d.xon);drawExport();}else if(d.xf){xs[d.xf]=t.value;drawExport();}else if("xrm" in d){xs.rm=t.checked;drawExport();}else if(d.xc){t.checked?xs.off[d.xt].delete(d.xc):xs.off[d.xt].add(d.xc);drawExport();}});

// ייצוא של מסך אחד: בדיוק השורות שמוצגות אחרי הסינון והחיפוש, עם עמודות מזהות
const canX=()=>isOffice()&&(role==="manager"||role==="office"),xCol=(k,...ks)=>ks.map(x=>XC[k].find(c=>c[0]===x)).filter(Boolean),X1=(l,t,f)=>[l,l,t,f];
function xFileOut(screen,filt,cols,L){if(!L.length){toast("אין שורות לייצוא");return;}try{const cl=x=>String(x).replace(/[\\/:*?"<>|\n]+/g," ").replace(/\s+/g," ").trim().slice(0,60),a=document.createElement("a"),u=URL.createObjectURL(xlsxBlob([{name:cl(screen).replace(/[\[\]']/g,"").slice(0,28),cols:cols.map(c=>({l:c[1],t:c[2],w:60})),rows:L.map(x=>cols.map(c=>{const v=c[3](x);return v===undefined?null:v;})),total:null}]));
  a.href=u;a.download=`${cl(screen)} - ${cl(filt||"הכול")} - ${iso(new Date())}.xlsx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),6e4);toast(`הקובץ ירד: ${L.length} שורות`,true);}catch(e){logErr(why(e),"export "+screen);toast("הייצוא נכשל, נסו שוב");}}
const XCLI=()=>[...xCol("clients","name","stage","site","struct","contactName","phone","address","agentName","soNumber","pvApproved","pvRef","acKw","dcKw","inverter","meterNumber","contractor","sentToContractorAt","execDate","backup"),X1("שדרוג","s",r=>isUpg(r)?"כן":"לא"),X1("מזהה תיק","s",r=>r.id)];
const XINS=()=>[...xCol("installs","name","date","month","site","kw","panel","inverter","installer","status","opsNotes","payStatus","so","priSt","meterConnAt","upg"),X1("תיק מקושר","s",i=>cliOf(i).name),X1("מזהה תיק","s",i=>i.clientId),X1("מזהה התקנה","s",i=>i.id)];
const upL=f=>f==="only"?"שדרוגים בלבד":f==="none"?"ללא שדרוגים":"",fJoin=(...a)=>a.filter(Boolean).join(", ");
function xOut(k){if(!canX())return;const q=$("q").value.trim(),mL=bMonth?MONTHS[bMonth.getMonth()]+" "+bMonth.getFullYear():"";
  if(k==="list")return xFileOut(stageF==="all"?"כל התיקים":(SC[stageF]||{}).l||"תיקים",fJoin(q&&"חיפוש "+q,clsF!=="all"&&(clsF==="none"?"סוג לא ידוע":clsF),upL(upF)),XCLI(),lastVis);
  if(k==="ready")return xFileOut("מוכן לקבלן","",XCLI(),rows.filter(isReady));
  if(k==="appr")return xFileOut("מוכן להתקנה","",XCLI(),lastR);
  if(k==="month")return xFileOut("לוח ההתקנות",fJoin(mL,upL(bUpF),...Object.keys(bFilt).filter(f=>bFilt[f]!=null).map(f=>BCOL_L[f]+" "+(bFilt[f]||"ריק"))),XINS(),lastB);
  if(k==="allm")return xFileOut("לוח ההתקנות",fJoin("כל החודשים",upL(bUpF)),XINS(),installs.filter(bUpOk).sort((a,b)=>String(a.date||a.month||"9").localeCompare(String(b.date||b.month||"9"))));
  if(k==="inbox")return xFileOut("תיבת PV",fJoin(itab==="sent"?"נשלחו למדידה":"ממתינות",q&&"חיפוש "+q),[...XC.pv,X1("מזהה","s",p=>p.id)],lastI);
  if(k==="alerts")return xFileOut("דורש טיפול","",[X1("נושא","s",a=>a.t),X1("פירוט","s",a=>a.s),X1("לקוח","s",a=>(a.r||{}).name),X1("הזמנה בפריוריטי","s",a=>(a.r||{}).soNumber),X1("שלב","s",a=>a.r?(SC[stage(a.r)]||{}).l:""),X1("שדרוג","s",a=>a.r?isUpg(a.r)?"כן":"לא":""),X1("מזהה תיק","s",a=>(a.r||{}).id)],lastA);
  if(k==="bell")return xFileOut("התראות","",[X1("תאריך","d",n=>n.at),X1("התראה","s",n=>n.text),X1("נקראה","s",n=>nRead(n)?"כן":"לא"),X1("לקוח","s",n=>(cliById(n.clientId)||{}).name),X1("הזמנה בפריוריטי","s",n=>(cliById(n.clientId)||{}).soNumber),X1("שדרוג","s",n=>isUpg(cliById(n.clientId))?"כן":"לא"),X1("מזהה תיק","s",n=>n.clientId)],notifs.filter(nMine).sort((a,b)=>b.at-a.at));
  if(k==="open"){const L=oRows(),F=oFil(L).find(f=>f[0]===oF)||oFil(L)[0];return xFileOut("לא הסתיימו",fJoin(oKey,F[1]),[X1("שם לקוח","s",x=>x.i.name),X1("תאריך","d",x=>x.i.date),X1("חודש","s",x=>x.i.month),X1("הספק (קו״ט)","n",x=>x.i.kw),X1("סטטוס בלוח","s",x=>(ISC[x.i.status]||ISC.planned).l),X1("הזמנה בפריוריטי","s",x=>x.so),X1("סטטוס בפריוריטי","s",x=>x.st),X1("אצל דרור","s",x=>xStL(x.dc)),X1("לבדיקה","s",x=>x.sg.map(y=>y[1]).join("\n")),X1("שדרוג","s",x=>isUpgI(x.i)?"כן":"לא"),X1("מזהה תיק","s",x=>x.i.clientId),X1("מזהה התקנה","s",x=>x.i.id)],L.filter(F[2]));}
  if(k==="close"||k==="cwait")return xFileOut(k==="close"?"חוברו ולא נסגרו":"ממתינות לחיבור מונים","",XCLO,closeL(k==="cwait"));
  if(k==="tab"){const t=X.tab,T=X.tabs[t]||{cols:[]},c=T.cols.filter(c=>c.l||[...X.rows.values()].some(r=>r.tab===t&&xv(r,c.k)));return xFileOut(XTB.find(x=>x[0]===t)[1],fJoin((XF[X.f[t]||"all"]||["הכול"])[0],XKT.includes(t)&&X.k&&(X.k==="-"?"סוג לא ידוע":X.k),X.c&&xCn(X.c),X.q&&"חיפוש "+X.q),[...c.map(c=>X1(c.l||"עמודה "+c.k,"s",r=>xShow(xv(r,c.k)))),X1("הזמנה בפריוריטי","s",r=>(r.meta||{}).so),X1("סטטוס בפריוריטי","s",r=>(r.meta||{}).st),X1("צבע השורה","s",r=>xCn(xRc(r)))],xList());}}
const xBtn=(k,l)=>canX()?`<button class="btn sm" type="button" data-xout="${k}">⬇ ${l||"אקסל"}</button>`:"";

/* ---------- חוברו ולא נסגרו בפריוריטי, ולבירור מול כספים ---------- */
// priClose נכתב במשימה היומית: הזמנות "סיום התקנה" בפריוריטי, כולל כאלה שאינן בלוח
let priClose={};const dayN=d=>{const t=parseIso(d);return t?Math.max(0,Math.floor((new Date().setHours(0,0,0,0)-t)/DAY)):null;};
function closeRows(){const A=installs.filter(i=>{const st=(i.priSt||{}).st||"";return st&&st!=="מחובר"&&(i.status==="done"||i.meterConnAt||st==="סיום התקנה");}).map(i=>({i,id:"i:"+i.id,name:i.name,so:i.priSt.so||i.priSo||"",st:i.priSt.st,bs:(ISC[i.status]||ISC.planned).l,conn:i.meterConnAt||"",from:i.meterConnAt||(i.status==="done"?i.date:""),month:String(i.date||i.month||"").slice(0,7),who:i.installer||"",kw:i.kw,up:isUpgI(i)}));
  const has=new Set(installs.flatMap(i=>[i.priSo,i.soNumber,(i.priSt||{}).so,(cliById(i.clientId)||{}).soNumber]).filter(Boolean));
  for(const o of priClose.orders||[])if(!has.has(o.so))A.push({i:null,id:"o:"+o.so,name:o.name+(o.det?" – "+o.det:""),so:o.so,st:o.st,bs:"לא בלוח",conn:o.conn||"",from:o.conn||o.upd||"",month:"",who:"",kw:o.kw||"",ac:o.ac||"",up:!!o.upg});
  return A.map(x=>({...x,wait:!x.conn||x.conn>iso(new Date()),days:x.conn&&x.conn<=iso(new Date())?dayN(x.conn):null})).sort((a,b)=>(b.days??-1)-(a.days??-1)||String(a.conn||"9").localeCompare(String(b.conn||"9")));}
// חובר = "ת.חיבור מונים" בפריוריטי כבר עבר. בלי תאריך או עם תאריך עתידי – ממתין לחיבור, ולא עניין לכספים
let cW=false;const closeL=w=>closeRows().filter(x=>x.wait===!!w);
const XCLO=[X1("לקוח","s",x=>x.name),X1("הזמנה בפריוריטי","s",x=>x.so),X1("סטטוס בפריוריטי","s",x=>x.st),X1("סטטוס בלוח","s",x=>x.bs),X1("תאריך חיבור מונים","d",x=>x.conn),X1("חודש בלוח","s",x=>x.month?x.month.slice(5)+"/"+x.month.slice(0,4):""),X1("מתקין","s",x=>x.who),X1("קו״ט DC","n",x=>x.kw),X1("שדרוג","s",x=>x.up?"כן":"לא"),X1("ימים מהחיבור","n",x=>x.days),X1("לבירור מול כספים","s",x=>x.i&&finOpen(x.i)?x.i.finCheck.text:"")];
const finOpen=i=>!!(i&&i.finCheck&&i.finCheck.at&&!i.finCheck.doneAt);
const finTag=i=>finOpen(i)?'<em class="fint">לבירור מול כספים</em>':"";
const finBtn=i=>finOpen(i)?`<button type="button" class="finb" data-fin="i:${esc(i.id)}" title="${esc(i.finCheck.text||"")}">✉ לבירור מול כספים${i.finCheck.mailAt?" · הוכן מייל "+fmtD(i.finCheck.mailAt):""}</button>`:"";
function renderClose(){const b=$("bClose");if(!b)return;if(!isOffice()){b.hidden=true;return;}const C=closeL(),Z=closeL(true),F=installs.filter(finOpen);b.hidden=!C.length&&!F.length&&!Z.length;
  b.innerHTML=(C.length||Z.length?`<div class="bsh"><b>חוברו – לא נסגרו בפריוריטי</b><span class="n">${C.length}</span><span class="hint">הסטטוס בפריוריטי עוד לא "מחובר"</span><span class="calnav">${Z.length?`<button class="btn sm" type="button" data-closelist="w">ממתינות לחיבור (${Z.length})</button>`:""}<button class="btn sm" type="button" data-closelist>הצגה</button>${xBtn("close","ייצוא לאקסל")}</span></div>`:"")+(F.length?`<div class="finl"><b>לבירור מול כספים (${F.length})</b>${F.map(i=>`<button type="button" class="finb" data-fin="i:${esc(i.id)}" title="${esc(i.finCheck.text||"")}">✉ ${esc(i.name)}</button>`).join("")}</div>`:"");}
function showClose(w){cW=!!w;const L=closeL(cW);mini(`<div class="shead"><h2>${cW?"התקנה הסתיימה – ממתינות לחיבור מונים":"חוברו – לא נסגרו בפריוריטי"} (${L.length})</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint">${cW?`אין עדיין "ת.חיבור מונים" בפריוריטי, או שהתאריך עוד לא הגיע. כשהתאריך יעבור, ההזמנה תעבור לרשימת "חוברו – לא נסגרו".`:`"ת.חיבור מונים" בפריוריטי כבר עבר, אבל ההזמנה עוד לא בסטטוס "מחובר". מתעדכן פעם ביום.`}</p>
  <div class="linkrow"><span class="upseg"><button type="button" data-closelist aria-pressed="${!cW}">חוברו (${closeL().length})</button><button type="button" data-closelist="w" aria-pressed="${cW}">ממתינות לחיבור (${closeL(true).length})</button></span>${xBtn(cW?"cwait":"close","ייצוא לאקסל")}${L.length&&!cW?'<button class="btn sm" type="button" data-fin="all">✉ מייל לכספים על כל הרשימה</button>':""}</div>
  <div class="xw"><table class="xt" id="cTbl" style="--c:#b45309"><thead><tr><th>לקוח</th><th>בפריוריטי</th><th>בלוח</th><th>חיבור מונים</th><th>חודש</th><th>מתקין</th><th>קו״ט</th><th>ימים</th><th></th></tr></thead><tbody>${L.map(x=>`<tr><td class="xn">${x.i?`<button type="button" class="lnk" data-inst="${esc(x.i.id)}">${esc(x.name||"ללא שם")}</button>${upgBtn("i",x.i,true)}`:`<b>${esc(x.name)}</b>${x.up?`<i class="upi" title="שדרוג">${FLAG}</i>`:""}`}</td><td><b>${esc(x.st)}</b><small>${esc(x.so)}</small></td><td>${esc(x.bs)}</td><td>${x.conn?fmtIso(x.conn)+"."+x.conn.slice(2,4):"–"}</td><td>${x.month?x.month.slice(5)+"/"+x.month.slice(2,4):"–"}</td><td>${esc(x.who||"–")}</td><td>${x.kw?kwF(parseFloat(x.kw)):x.ac?kwF(parseFloat(x.ac))+" AC":"–"}</td><td>${x.days??"–"}</td><td>${cW?"":`<button type="button" class="finb" data-fin="${esc(x.id)}">✉ לכספים</button>`}</td></tr>`).join("")}</tbody></table></div>`,"#b45309");$("miniSheet").classList.remove("narrow");}
// הכנת מייל למחלקת הכספים. האפליקציה רק מכינה: השליחה נעשית בתוכנת המייל, אחרי שהמשתמש קרא
let finK="";const finTo=()=>settings.amitEmail||"";
function finMail(k){const sig="\n\nתודה,\n"+(myNm||"")+"\nמאורות אנרגיה מתחדשת",day=d=>d?fmtIso(d)+"."+d.slice(0,4):"";
  if(k==="all"){const L=closeL();return{sub:`לבירור: ${L.length} הזמנות שחוברו ולא נסגרו בפריוריטי`,body:`שלום,\n\nבבדיקה שלנו נמצאו ${L.length} הזמנות שחיבור המונים בהן כבר בוצע, אבל בפריוריטי הן עוד לא בסטטוס "מחובר". בלי הסגירה הדוחות שלנו לא תואמים למה שבוצע.\n\nנשמח שתבדקו מה מעכב כל אחת, ותעדכנו את הסטטוס או תכתבו לנו מה חסר:\n\n${L.map(x=>`• ${x.name} – ${x.so} – ${x.st}${x.conn?" – חובר "+day(x.conn):""}`).join("\n")}${sig}`};}
  const c=closeRows().find(x=>x.id===k),i=k.startsWith("i:")?installs.find(x=>x.id===k.slice(2)):null,f=i&&i.finCheck||{},so=c&&c.so||i&&((i.priSt||{}).so||i.priSo||i.soNumber||(cliById(i.clientId)||{}).soNumber)||"",nm=c&&c.name||i&&i.name||"",kw=i&&i.kw;
  const facts=[`לקוח: ${nm}`,so&&`הזמנה: ${so}`,(c||i&&i.priSt)&&`סטטוס בפריוריטי: ${c?c.st:i.priSt.st}`,i&&`סטטוס בלוח ההתקנות: ${(ISC[i.status]||ISC.planned).l}`,(c&&c.conn||i&&i.meterConnAt)&&`חיבור מונים: ${day(c&&c.conn||i.meterConnAt)}`,kw&&`הספק שרשום אצלנו: ${kw} קו״ט DC`].filter(Boolean).join("\n");
  const why=finOpen(i)&&f.text?f.text:c?`${c.wait?"ההתקנה הסתיימה":"ההתקנה הסתיימה והמונים חוברו"}, אבל ההזמנה בפריוריטי עוד בסטטוס "${c.st}".`:"",ask=finOpen(i)&&f.ask?f.ask:finOpen(i)&&f.text?"נשמח שתבדקו ותעדכנו אותנו מה נכון.":"נשמח שתבדקו מה מעכב את הסגירה, ותעדכנו את הסטטוס או תכתבו לנו מה חסר.";
  return{sub:`לבירור: ${nm}${so?" · הזמנה "+so:""}`,body:`שלום,\n\n${why?"יש לנו שאלה על ההזמנה הבאה, ואנחנו רוצים לוודא שהרישום בפריוריטי תואם למה שבוצע.":"נשמח לעזרה בבירור של ההזמנה הבאה."}\n\n${facts}\n\n${why?"מה מצאנו: "+why+"\n":""}${ask}${sig}`};}
function finBox(k){finK=k;const i=k.startsWith("i:")?installs.find(x=>x.id===k.slice(2)):null,f=i&&i.finCheck||{},on=finOpen(i),m=finMail(k),w=canUpg();
  mini(`<div class="shead"><h2>לבירור מול כספים</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  ${i?`<label class="f full">מה לבירור – ${esc(i.name||"")}<textarea id="fWhy" rows="2" ${w?"":"readonly"} placeholder="למשל: ההספק שחויב שונה מההספק שרשום בהזמנה">${esc(on?f.text||"":"")}</textarea></label><div class="linkrow">${w?`<button class="btn sm ${on?"":"primary"}" type="button" data-finsave>${on?"עדכון הסימון":"סימון לבירור"}</button>${on?'<button class="btn sm ok" type="button" data-findone>טופל – הסרת הסימון</button>':""}`:""}${on?`<span class="hint">סומן ${fmtD(f.at)}${f.by?" · "+esc(f.by):""}${f.mailAt?" · הוכן מייל "+fmtD(f.mailAt)+(f.mailBy?" · "+esc(f.mailBy):""):""}</span>`:""}</div>`:""}
  <section class="blk"><h3>המייל לכספים</h3><label class="f full">אל<input id="fTo" dir="ltr" value="${esc(finTo())}"></label><label class="f full">נושא<input id="fSub" value="${esc(m.sub)}"></label><label class="f full">תוכן<textarea id="fBody" rows="13">${esc(m.body)}</textarea></label>
  <div class="actions"><button class="btn sm" type="button" data-fingo="copy">העתקה</button><span class="linkrow"><button class="btn sm" type="button" data-fingo="app">פתיחה בתוכנת המייל</button><button class="btn primary" type="button" data-fingo="web">פתיחה באאוטלוק</button></span></div><p class="hint">המייל נפתח מוכן, ונשלח רק אחרי שלוחצים "שליחה" בתוכנת המייל.${finTo()?"":" כתובת הכספים לא מוגדרת בהגדרות."}</p></section>`,"#b45309");const a=document.activeElement;if(a&&a.id==="fWhy"&&on)a.blur();}
async function finSet(id,f,text){const i=installs.find(x=>x.id===id);if(!i||!canUpg())return false;try{await HZ.batch([{op:"update",path:"installs/"+id,data:{finCheck:f,updatedAt:now(),...(text?{log:[...(i.log||[]),{at:now(),by:myNm||"",text}]}:{})}}]);await HZ.pull().catch(()=>{});return true;}catch(e){logErr(why(e),"finCheck");toast("השמירה נכשלה, נסו שוב");return false;}}
document.addEventListener("change",async e=>{const c=e.target;if(!c.dataset||!c.dataset.bellon)return;c.disabled=true;try{await db.collection("settings").doc("main").update({["bellOff_"+c.dataset.bellon]:c.checked?null:true});}catch(_){c.checked=!c.checked;toast("השינוי לא נשמר, נסו שוב");}c.disabled=false;});
// בשלב הלכידה, כדי שלחיצה על דגל בתוך שורה לא תפתח גם את השורה
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;const own=()=>{e.stopPropagation();e.preventDefault();};
  if((b=g("[data-upf]"))){own();if(!canUpg()||b.dataset.busy)return;const[k,id]=[b.dataset.upf[0],b.dataset.upf.slice(2)],L=k==="i"?installs:allRows,x=L.find(y=>y.id===id);if(!x)return;const v=!(k==="i"?isUpgI(x):isUpg(x)),d=upgData(v,k==="c"),old=Object.fromEntries(Object.keys(d).map(q=>[q,x[q]]));
    Object.assign(x,d);document.querySelectorAll(`[data-upf="${k}:${CSS.escape(id)}"]`).forEach(z=>{z.setAttribute("aria-pressed",v);z.title=upgTip(x,v);z.dataset.busy="1";});
    let ok;if(k==="c")ok=await patch(id,d);else try{await db.collection("installs").doc(id).update({...d,updatedAt:now()});ok=true;}catch(er){ok=false;toast("הסימון לא נשמר, נסו שוב");}
    if(!ok)Object.assign(x,old);document.querySelectorAll(`[data-upf="${k}:${CSS.escape(id)}"]`).forEach(z=>{delete z.dataset.busy;z.setAttribute("aria-pressed",k==="i"?isUpgI(x):isUpg(x));});renderBoard();if(k==="c"){renderReady();renderList();if(openId===id&&!sheetFocused())renderFile();}return;}
  if((b=g("[data-xout]"))){own();xOut(b.dataset.xout);return;}
  if((b=g("[data-upsf]"))){own();upF=b.dataset.upsf;listAll=false;renderList();return;}
  if((b=g("[data-bupf]"))){own();bUpF=b.dataset.bupf;renderBoard();return;}
  if((b=g("[data-closelist]"))){own();showClose(b.dataset.closelist==="w");return;}
  if((b=g("[data-fin]"))){own();finBox(b.dataset.fin);return;}
  if((b=g("[data-finsave]"))){own();const t=$("fWhy").value.trim();if(!t){$("fWhy").focus();toast("לכתוב מה לבירור");return;}b.disabled=true;const id=finK.slice(2),i=installs.find(x=>x.id===id),o=finOpen(i)?i.finCheck:{};if(await finSet(id,{...o,at:o.at||now(),by:o.by||myNm||"",text:t,ask:o.text===t?o.ask||null:null,doneAt:null},"סומן לבירור מול כספים: "+t)){renderBoard();finBox(finK);}else b.disabled=false;return;}
  if((b=g("[data-findone]"))){own();b.disabled=true;const id=finK.slice(2),i=installs.find(x=>x.id===id);if(await finSet(id,{...i.finCheck,doneAt:now(),doneBy:myNm||""},"הבירור מול כספים טופל")){closeMini();renderBoard();}else b.disabled=false;return;}
  if((b=g("[data-fingo]"))){own();const to=$("fTo").value.trim(),sub=$("fSub").value.trim(),body=$("fBody").value,k=b.dataset.fingo,E=encodeURIComponent,q=`subject=${E(sub)}&body=${E(body.replace(/\n/g,"\r\n"))}`;
    if(k==="copy"){try{await navigator.clipboard.writeText(`${sub}\n\n${body}`);toast("המייל הועתק",true);}catch(_){$("fBody").select();toast("סמנו והעתיקו ידנית");}}
    else{const u=k==="web"?`https://outlook.office.com/mail/deeplink/compose?to=${E(to)}&${q}`:`mailto:${E(to).replace(/%40/g,"@")}?${q}`;
      // קישור ארוך מדי נחתך בתוכנת המייל: מעתיקים את התוכן, ופותחים מייל עם הנושא בלבד
      if(u.length>(k==="web"?7500:1900)){try{await navigator.clipboard.writeText(body);}catch(_){}toast("התוכן ארוך: הוא הועתק, ויש להדביק אותו במייל שנפתח",true);const h=`subject=${E(sub)}`;k==="web"?window.open(`https://outlook.office.com/mail/deeplink/compose?to=${E(to)}&${h}`,"_blank","noopener"):location.href=`mailto:${to}?${h}`;}
      else if(k==="web")window.open(u,"_blank","noopener");else location.href=u;}
    if(finK.startsWith("i:")){const i=installs.find(x=>x.id===finK.slice(2));if(finOpen(i)&&await finSet(i.id,{...i.finCheck,mailAt:now(),mailBy:myNm||""}))renderBoard();}return;}
},true);

/* ---------- mini dialogs ---------- */
function mini(html,c){$("miniSheet").classList.add("narrow");$("miniSheet").style.setProperty("--c",c||"var(--sun)");$("miniSheet").innerHTML=html;$("miniDlg").hidden=false;const f=$("miniSheet").querySelector("input,textarea,select");if(f)f.focus();}
const closeMini=()=>{$("miniDlg").hidden=true;};
function showBell(){
  const list=notifs.filter(nMine).sort((a,b)=>b.at-a.at).slice(0,40);
  const out=notifs.filter(n=>n.to==="amit").sort((a,b)=>b.at-a.at).slice(0,10);
  mini(`<div class="shead"><h2>התראות</h2>${xBtn("bell")}<button class="btn sm" type="button" data-closemini>✕</button></div>
  ${list.length?list.map(n=>`<div class="notif ${nRead(n)?"":"unread"}"><div class="t"><b>${esc(n.text)}</b><span>${fmtD(n.at)}</span></div>${n.clientId?`<button class="btn sm" type="button" data-open="${esc(n.clientId)}" data-closemini>תיק</button>`:""}</div>`).join(""):'<p class="empty" style="color:var(--muted)">אין התראות.</p>'}
  ${out.length?`<h3 style="margin:16px 0 4px;font-size:15px">עדכונים לעמית</h3>${out.map(n=>`<div class="notif"><div class="t">${esc(n.text)}<span>${n.sentAt?"נשלח "+fmtD(n.sentAt):"ממתין לשליחה"}</span></div></div>`).join("")}`:""}
  ${W()?`<div class="actions"><button class="btn sm" type="button" data-readall>סימון הכל כנקרא</button></div>`:""}`);
}
function showPvAdd(){
  mini(`<div class="shead"><h2>אישור PV חדש</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p class="hint">המערכת תחפש את התיק לפי שם, כתובת, טלפון או מונה ותשייך אוטומטית כשההתאמה ודאית.</p>
  <div class="grid">
    <label class="f">שם לקוח<input id="piName"></label><label class="f">כתובת / יישוב<input id="piAddr"></label>
    <label class="f">טלפון<input id="piPhone" dir="ltr"></label><label class="f">מספר מונה<input id="piMeter" dir="ltr"></label>
    <label class="f">הספק AC<input id="piAc" inputmode="decimal"></label><label class="f">מספר אישור / בקשה<input id="piRef" dir="ltr"></label>
  </div>
  <div class="linkrow"><button class="btn sm" type="button" id="piFileBtn">📎 צירוף קובץ אישור</button><span class="hint" id="piFileLbl"></span></div>
  <div class="actions"><span></span><button class="btn primary" type="button" id="piSave">שמירה ושיוך</button></div>`,"var(--g4)");
}
function showMatch(id){
  const it=inbox.find(x=>x.id===id);if(!it)return;
  const c=cands(it);
  mini(`<div class="shead"><h2>שיוך אישור PV</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p><b>${esc(it.name||"")}</b> · ${esc(it.address||"")}${it.meter?" · מונה "+esc(it.meter):""}${it.ac?" · "+esc(it.ac)+" AC":""}</p>
  ${it.file&&it.file.id?`<p><a href="#" data-bhref="${esc(it.file.id)}" target="_blank" rel="noopener" ${bidAttr(it.file,"אישור PV")}>פתיחת קובץ האישור</a></p>`:""}
  <h3 style="font-size:15px;margin:10px 0 0">התאמות מוצעות</h3>
  ${c.length?c.map(x=>`<div class="cand"><span><b>${esc(x.r.name)}</b> · ${esc(x.r.address||"")}</span><button class="btn sm blue" type="button" data-assign="${esc(x.r.id)}" data-item="${esc(it.id)}">שיוך</button></div>`).join(""):'<p class="hint">לא נמצאה התאמה. חפשו תיק:</p>'}
  <label class="f" style="margin-top:10px">חיפוש תיק אחר<input id="mSearch" data-item="${esc(it.id)}" placeholder="שם או יישוב"></label><div id="mRes"></div>
  <div class="actions"><button class="btn sm danger" type="button" data-dismiss="${esc(it.id)}">התעלמות מהאישור</button></div>`,"var(--g4)");
}
const UERR={weak_password:"הסיסמה חייבת להיות באורך 8 תווים לפחות",bad_login:"שם משתמש באנגלית (אותיות, ספרות, נקודה) או כתובת מייל",already_exists:"המשתמש כבר קיים",self:"אי אפשר לחסום או להוריד הרשאה מעצמך",shared_account:"shared",not_allowed:"אין הרשאה"};
let uList=[];
const EYE='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const pwField=(id,l,ac)=>`<label class="f" style="margin-bottom:10px" for="${id}">${l}<span class="pwbox"><input id="${id}" type="password" dir="ltr" autocomplete="${ac}" autocapitalize="none" spellcheck="false"><button type="button" data-eye="${id}" aria-pressed="false" aria-label="הצגת הסיסמה" title="הצגת הסיסמה">${EYE}</button></span></label>`;
document.addEventListener("click",e=>{const b=e.target.closest("[data-eye]");if(!b)return;e.preventDefault();const i=$(b.dataset.eye),show=i.type==="password";i.type=show?"text":"password";b.setAttribute("aria-pressed",show);b.setAttribute("aria-label",show?"הסתרת הסיסמה":"הצגת הסיסמה");i.focus();});
async function showUsers(){
  if(role!=="manager")return;
  mini(`<div class="shead"><h2>ניהול משתמשים</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p>טוען…</p>`,"var(--g2)");
  try{uList=(await HZ.users("list")).users;}catch(_){$("miniSheet").insertAdjacentHTML("beforeend",'<p class="hint" style="color:var(--bad)">רשימת המשתמשים לא נטענה. בדקו את החיבור ונסו שוב.</p>');return;}
  const cs=[...new Set([...String(settings.contractors||"").split(",").map(x=>x.trim()),...allRows.map(r=>String(r.contractor||"").trim())].filter(Boolean))];
  const sel=v=>`<label class="f">הרשאה<select data-urole>${ROLES.map(([k,l])=>`<option value="${k}" ${v===k?"selected":""}>${l}</option>`).join("")}</select></label>`;
  mini(`<div class="shead"><h2>ניהול משתמשים</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <h3 style="font-size:16px;margin:12px 0 0">משתמש חדש</h3>
  <div class="urow" data-urow=""><label class="f">שם מלא<input data-uname autocomplete="off"></label><label class="f">שם משתמש או מייל<input data-ulogin dir="ltr" autocomplete="off" autocapitalize="none"></label>
    ${sel("field")}<label class="f">שם הקבלן (רק להרשאת קבלן)<input data-ucon list="uCons"></label>
    <label class="f full">סיסמה ראשונית (8 תווים ומעלה)<input data-upw dir="ltr" type="text" autocomplete="new-password"></label>
    <div class="full linkrow"><button class="btn sm ok" type="button" data-uact="add">הוספת משתמש</button><span class="hint" data-umsg role="status">בכניסה הראשונה המשתמש יתבקש לבחור סיסמה משלו.</span></div></div>
  <h3 style="font-size:16px;margin:16px 0 0">משתמשים (${uList.length})</h3>
  ${uList.map(x=>`<div class="urow ${x.active?"":"off"}" data-urow="${esc(x.user_id)}"><div class="full"><b>${esc(x.display_name)}</b> <span class="hint" dir="ltr">${esc(x.login)}</span> ${x.active?'<span class="tag ok">פעיל</span>':'<span class="tag miss">מוקפא</span>'}${x.last_seen?` <span class="hint">כניסה אחרונה ${fmtD(Date.parse(x.last_seen))}</span>`:' <span class="hint">עוד לא נכנס</span>'}</div>
    <label class="f">שם מלא<input data-uname value="${esc(x.display_name)}"></label>${sel(x.role)}
    <label class="f full">שם הקבלן (כמו בתיק, רק להרשאת קבלן)<input data-ucon list="uCons" value="${esc(x.contractor||"")}"></label>
    <div class="full linkrow"><button class="btn sm ok" type="button" data-uact="save">שמירה</button>${x.user_id===me.id?"":`<button class="btn sm" type="button" data-uact="${x.active?"freeze":"unfreeze"}">${x.active?"הקפאה":"הפעלה מחדש"}</button><button class="btn sm danger" type="button" data-uact="remove">הסרה</button>`}</div>
    ${X.ok&&/manager|office/.test(x.role)?`<label class="ck full"><input type="checkbox" data-xled="${esc(x.user_id)}" disabled> עריכת לשוניות סטטוס הפרויקטים</label>`:""}${/manager|office/.test(x.role)?`<label class="ck full"><input type="checkbox" data-bellon="${esc(x.user_id)}" ${settings["bellOff_"+x.user_id]?"":"checked"}> פעמון התראות (מופעל אוטומטית לכל משתמש משרד)</label>`:""}<label class="f">סיסמה חדשה<input data-upw dir="ltr" type="text" autocomplete="new-password"></label><div class="linkrow"><button class="btn sm" type="button" data-uact="pw">החלפת סיסמה</button>${x.user_id===me.id?"":`<button class="btn sm primary" type="button" data-uact="newpw">שכח סיסמה? סיסמה חדשה למסירה</button>`}</div>
    <span class="hint full" data-umsg role="status"></span></div>`).join("")}
  <datalist id="uCons">${cs.map(c=>`<option value="${esc(c)}">`).join("")}</datalist>`,"var(--g2)");
  $("miniSheet").classList.remove("narrow");
  if(X.ok)HZ.xl.editor(null,false).then(L=>document.querySelectorAll("[data-xled]").forEach(c=>{c.checked=L.includes(c.dataset.xled);c.disabled=false;c.onchange=async()=>{c.disabled=true;try{await HZ.xl.editor(c.dataset.xled,c.checked);}catch(e){c.checked=!c.checked;toast("ההרשאה לא נשמרה, נסו שוב");}c.disabled=false;};})).catch(()=>{});
}
// בלי אותיות וספרות שמתבלבלים ביניהן
const newPw=()=>{const C="abcdefghjkmnpqrstuvwxyz23456789",a=crypto.getRandomValues(new Uint32Array(10));return[...a].map(n=>C[n%C.length]).join("").replace(/^(.{5})/,"$1-");};
async function userAct(btn){
  const el=btn.closest("[data-urow]"),id=el.dataset.urow,m=el.querySelector("[data-umsg]"),g=k=>(el.querySelector(`[data-${k}]`)||{}).value?.trim()||"",act=btn.dataset.uact,x=uList.find(u=>u.user_id===id);
  const say=(t,bad)=>{m.textContent=t;m.style.color=bad?"var(--bad)":"var(--ok)";};
  const ro=g("urole"),con=g("ucon"),name=g("uname"),pw=g("upw");
  if(["add","save"].includes(act)&&!name)return say("להזין שם מלא",1);
  if(["add","save"].includes(act)&&ro==="contractor"&&!con)return say("לקבלן חייבים להזין שם, כמו שהוא רשום בתיקים",1);
  if(act==="remove"&&!btn.dataset.sure){btn.dataset.sure=1;btn.textContent="כן, להסיר";return say("להסיר את המשתמש מהאפליקציה?",1);}
  btn.disabled=true;
  try{
    if(act==="add"){const r=await HZ.users("add",{login:g("ulogin"),name,role:ro,contractor:con,password:pw});await showUsers();
      const n=$("miniSheet").querySelector('[data-urow=""] [data-umsg]');n.textContent=r.existing?`${name} נוסף. למייל הזה כבר יש חשבון באפליקציות מאורות, ולכן נכנסים עם הסיסמה הקיימת.`:`${name} נוסף. אפשר למסור לו את שם המשתמש והסיסמה.`;n.style.color="var(--ok)";return;}
    if(act==="newpw"){const p=newPw();await HZ.users("set_password",{user_id:id,password:p,shared_ok:!!btn.dataset.sure});delete btn.dataset.sure;btn.textContent="יצירת סיסמה נוספת";m.style.color="";
      const L=String(x.login||"").replace(/@hatzavot\.invalid$/,""),t=`שלום ${x.display_name}, נוצרה לך סיסמה חדשה ל-RayOps.\nקישור: ${location.origin+location.pathname}\nשם משתמש: ${L}\nסיסמה זמנית: ${p}\nבכניסה הראשונה צריך לבחור סיסמה משלך.`;
      m.innerHTML=`<span class="npw"><b dir="ltr">${esc(p)}</b><span>הסיסמה הקודמת כבר לא פועלת. החדשה מוצגת רק עכשיו.</span><span class="linkrow"><button class="btn sm" type="button" data-npcopy>העתקת ההודעה</button><a class="btn sm wa" href="https://wa.me/?text=${encodeURIComponent(t)}" target="_blank" rel="noopener">שליחה בוואטסאפ</a></span></span>`;m.querySelector("[data-npcopy]").onclick=async z=>{try{await navigator.clipboard.writeText(t);z.target.textContent="✓ הועתק";}catch(_){toast("ההעתקה לא הצליחה");}};}
    else if(act==="pw"){await HZ.users("set_password",{user_id:id,password:pw,shared_ok:!!btn.dataset.sure});delete btn.dataset.sure;btn.textContent="החלפת סיסמה";say(id===me.id?"הסיסמה הוחלפה":"הסיסמה הוחלפה. בכניסה הבאה הוא יתבקש לבחור סיסמה משלו");}
    else if(act==="remove"){await HZ.users("remove",{user_id:id});await showUsers();return;}
    else{await HZ.users("update",{user_id:id,name:act==="save"?name:x.display_name,role:act==="save"?ro:x.role,contractor:act==="save"?con:x.contractor,active:act==="freeze"?false:act==="unfreeze"?true:x.active});await showUsers();return;}
  }catch(e){const c=String(e.message||"").split(":")[0];
    if(c==="shared_account"){btn.dataset.sure=1;btn.textContent="כן, להחליף בכל האפליקציות";say("החשבון הזה משמש גם אפליקציות אחרות של מאורות. ההחלפה תשנה את הסיסמה גם בהן.",1);}
    else say(UERR[c]||"הפעולה נכשלה, נסו שוב",1);}
  btn.disabled=false;
}
function showAccount(){
  mini(`<div class="shead"><h2>${esc(myNm||"החשבון שלי")}</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p class="hint">${esc((ROLES.find(x=>x[0]===role)||["",""])[1])}</p>
  <div id="devBox"><p class="hint">בודק את המכשיר…</p></div>
  <h3 style="font-size:16px;margin:18px 0 8px">החלפת סיסמה</h3>${pwField("acPw","סיסמה חדשה (8 תווים ומעלה)","new-password")}${pwField("acPw2","שוב, לאימות","new-password")}
  <p class="hint" id="acMsg" role="status"></p><div class="actions"><span class="linkrow" style="margin:0"><button class="btn" type="button" id="acOut">יציאה מהמערכת</button></span><button class="btn primary" type="button" id="acSave">החלפת סיסמה</button></div>`);
  renderDevice("devBox");
}
const iPhone=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1),standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
// Android and computer: the browser hands over its install question, and the button uses it. iPhone has no such question
let instAsk=null;const reDev=()=>{for(const b of["devBox","devOffer"])if($(b))renderDevice(b);};
addEventListener("beforeinstallprompt",e=>{e.preventDefault();instAsk=e;reDev();});addEventListener("appinstalled",()=>{instAsk=null;reDev();});
// מצב אמיתי: אישור במכשיר, מנוי, ורישום שנשמר בשרת
let PST="";const PTX={on:"התראות פעילות",open:"התראות פעילות כשהאפליקציה פתוחה",off:"התראות כבויות",err:"התראות כבויות",denied:"התראות חסומות",install:"התראות כבויות",no:"אין התראות בדפדפן הזה"};
async function pushState(){PST=iPhone&&!standalone?"install":await HZ.push.state();drawPush();return PST;}
function drawPush(){const b=$("pushBtn");if(!b)return;b.hidden=!PST||!role;b.setAttribute("aria-pressed",PST==="on"||PST==="open");b.textContent="🔔 "+(PTX[PST]||"");const r=$("instRow");if(r){r.hidden=standalone||!role;r.textContent=PHONE?"📲 התקנת האפליקציה בטלפון":"💻 התקנת האפליקציה";}}
const pushWhy=()=>({open:"הדפדפן במחשב הזה לא מצליח להתחבר לשירות ההתראות שלו. לכן ההתראות קופצות רק כשהאפליקציה פתוחה, גם אם היא ממוזערת",denied:iPhone?"ההתראות חסומות. באייפון: הגדרות ← עדכונים ← RayOps ← לאפשר עדכונים":"ההתראות חסומות. בהגדרות הדפדפן לאתר הזה יש לאפשר התראות ולנסות שוב",install:"באייפון ההתראות עובדות רק מהאייקון שבמסך הבית. קודם להתקין, ואז לפתוח משם",err:"הרישום לא נשמר בשרת. בדקו את החיבור ולחצו שוב",no:"הדפדפן הזה לא תומך בהתראות"+(iPhone?". צריך אייפון עם מערכת 16.4 ומעלה":"")})[PST]||"";
const tgl=(on,at,can)=>`<button class="btn sm tgl" type="button" ${at} aria-pressed="${!!on}" ${can===false?"disabled":""}>${on?"פעיל":"כבוי"}</button>`;
async function renderDevice(box){
  const [bo]=await Promise.all([HZ.bio.ok(),pushState()]);if(!$(box))return;
  const bx=HZ.bio.get(),bOn=!!(bx&&bx.uid===me.id),pOn=PST==="on"||PST==="open",who=officeRole()?"כשקבלן מחזיר תיק או מבקש פרטי קשר":"כשנכנסת עבודה חדשה או שיש בה שינוי";
  const row=(t,h,k,on,can)=>`<div class="devrow"><div class="t"><b>${t}</b><span class="hint">${h}</span></div>${tgl(on,`data-dev="${k}" data-on="${on?1:""}" data-box="${box}"`,can)}</div>`;
  $(box).innerHTML=(standalone?"":`<div class="devrow"><div class="t"><b>${PHONE?"התקנה בטלפון":"התקנה במחשב"}</b><span class="hint">${PHONE?"סמל במסך הבית, נפתחת במסך מלא":"סמל בשולחן העבודה, נפתחת בחלון משלה"}</span></div><button class="btn sm primary" type="button" data-inst-how>איך מתקינים?</button></div>`)+row("התראות במכשיר הזה",PST==="on"?"פועלות – "+who:pushWhy()||"הודעה קופצת "+who,"push",pOn,PST!=="no"&&PST!=="install"&&PST!=="denied")
    +(pOn?`<button class="btn sm" type="button" data-devtest style="margin-top:6px">שלח לי התראת בדיקה</button>`:"")
    +row("כניסה עם טביעת אצבע או זיהוי פנים",bOn?"פועלת במכשיר הזה":bo?"במקום להקליד סיסמה בכל כניסה, במכשיר הזה בלבד":"במכשיר הזה לא מוגדר אמצעי זיהוי ביומטרי","bio",bOn,bo||bOn)+(bOn?`<button class="btn sm" type="button" id="acLock" style="margin-top:6px">נעילת האפליקציה עכשיו</button>`:"")+`<p class="hint" data-devmsg role="status"></p>`;
}
// הוראות התקנה: המכשיר שממנו נכנסו ראשון ופתוח
const SI={share:'<path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/>',plus:'<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',app:'<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="3.500"/>',bell:'<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',web:'<circle cx="12" cy="12" r="9"/><path d="M15.500 8.500l-2 5-5 2 2-5z"/>',dots:'<circle cx="12" cy="5" r="1.500"/><circle cx="12" cy="12" r="1.500"/><circle cx="12" cy="19" r="1.500"/>',dl:'<path d="M12 4v11M8 11l4 4 4-4M5 20h14"/>'};
const PHONE=iPhone||/Android|Mobi/.test(navigator.userAgent),EDGE=/Edg\//.test(navigator.userAgent);
const sic=k=>`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SI[k]}</svg>`;
function installHtml(){const NOW='<button class="btn primary fwide" type="button" data-instnow>התקנה עכשיו</button>',and=/Android/.test(navigator.userAgent),ol=S=>`<ol class="ins">${S.map(([i,t])=>`<li><i>${sic(i)}</i><span>${t}</span></li>`).join("")}</ol>`,
  I=["אייפון",ol([["web","לפתוח את הקישור הזה ב<b>ספארי</b>"],["share","ללחוץ על כפתור <b>השיתוף</b>, הריבוע עם החץ למעלה"],["plus","לגלול ולבחור <b>הוספה למסך הבית</b>, ואז <b>הוסף</b>"],["app","לפתוח מהאייקון החדש <b>RayOps</b> ולהתחבר"],["bell","ללחוץ על הכפתור האפור <b>התראות כבויות</b> ולאשר. כשהוא ירוק, ההתראות פועלות"]])+'<p class="hint">ההתראות באייפון עובדות רק מהאייקון שבמסך הבית, עם מערכת 16.4 ומעלה.</p>',iPhone],
  N=["אנדרואיד",(instAsk&&and?NOW:"")+ol([["web","לפתוח את הקישור הזה ב<b>כרום</b>"],["dots","ללחוץ על <b>שלוש הנקודות</b> למעלה"],["dl","לבחור <b>התקנת האפליקציה</b> או <b>הוספה למסך הבית</b>"],["app","לפתוח מהאייקון החדש <b>RayOps</b> ולהתחבר"],["bell","ללחוץ על הכפתור האפור <b>התראות כבויות</b> ולאשר. כשהוא ירוק, ההתראות פועלות"]]),and];
  const C=["המחשב הזה",(instAsk?NOW+'<p class="hint">לאשר בחלון שנפתח. נוצר סמל בשולחן העבודה.</p>':ol([["app","אולי היא כבר מותקנת: לחפש <b>RayOps</b> בתפריט ההתחלה של ווינדוס"],["dots",EDGE?"אם לא: <b>שלוש הנקודות</b> למעלה, ואז <b>יישומים</b>":"אם לא: <b>שלוש הנקודות</b> למעלה, ואז <b>העברה, שמירה ושיתוף</b>"],["dl",EDGE?"לבחור <b>התקן אתר זה כיישום</b>":"לבחור <b>התקנת הדף כאפליקציה</b>. אם כתוב שם <b>פתיחה באפליקציה</b>, היא כבר מותקנת"]])+'<p class="hint">בחלון גלישה בסתר אי אפשר להתקין.</p>'),true];
  return(!PHONE?[C,I,N]:and?[N,I]:[I,N]).map(([t,h,o])=>`<details class="insd" ${o?"open":""}><summary>${t==="המחשב הזה"?"התקנה במחשב הזה":"התקנה ב"+t}</summary>${h}</details>`).join("");}
document.addEventListener("click",async e=>{const g=x=>e.target.closest&&e.target.closest(x);let b;
  if(g("[data-inst-how]")){mini(`<div class="shead"><h2>התקנת האפליקציה</h2><button class="btn sm" type="button" data-closemini>✕</button></div>${installHtml()}`,"var(--ok)");return;}
  if((b=g("[data-instnow]"))){const a=instAsk;instAsk=null;b.disabled=true;if(a){await a.prompt();await a.userChoice.catch(()=>{});}return;}
  if((b=g("#pushBtn"))){if(PST==="off"||PST==="err"){b.disabled=true;let er=null;try{const x=await HZ.push.on();if(x==="on")toast("ההתראות פועלות במכשיר הזה",true);if(x==="open"){logErr("open mode: "+why(HZ.push.why),"device push");HZ.push.why=null;setTimeout(()=>showAccount(),200);}}catch(x){er=x;logErr(why(x),"device push");}b.disabled=false;await pushState();if(er)toast("ההפעלה נכשלה: "+(er.msg||pushWhy()||"נסו שוב"));else if(PST!=="on"&&PST!=="open")showAccount();}
    else if(PST==="install")mini(`<div class="shead"><h2>התראות באייפון</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p>${pushWhy()}.</p>${installHtml()}`,"var(--ok)");else showAccount();}});
addEventListener("visibilitychange",()=>{if(!document.hidden&&role)pushState().catch(()=>{});});
document.addEventListener("click",async e=>{
  const t=e.target.closest("[data-dev],[data-devtest]");if(!t)return;const box=t.closest("#devBox,#devOffer"),say=x=>{const m=box&&box.querySelector("[data-devmsg]");if(m)m.textContent=x;};t.disabled=true;
  try{
    if(t.hasAttribute("data-devtest")&&PST==="open"){await HZ.push.show("בדיקה – RayOps","ההתראות פועלות כשהאפליקציה פתוחה","","test"+now());say("נשלחה. אם לא קפצה התראה, לבדוק שהתראות מופעלות בהגדרות ווינדוס ושמצב \"נא לא להפריע\" כבוי");t.disabled=false;return;}
    if(t.hasAttribute("data-devtest")){let r=await HZ.push.test();if(!r.sent){await HZ.push.off();await HZ.push.on();r=await HZ.push.test();await pushState();} // הרישום פג אצל אפל או גוגל: נרשמים מחדש
      say(r.sent?"נשלחה. אם לא קפצה התראה תוך דקה, לבדוק שהטלפון לא במצב ריכוז":"ההתראה לא נשלחה, נסו שוב מאוחר יותר");if(!r.sent)logErr("push test: 0 sent","device test");t.disabled=false;return;}
    if(t.dataset.dev==="push"){if(t.dataset.on)await HZ.push.off();else if(!["on","open"].includes(await HZ.push.on())){await renderDevice(t.dataset.box);return;}if(HZ.push.why){logErr("open mode: "+why(HZ.push.why),"device push");HZ.push.why=null;}}
    else if(t.dataset.on)HZ.bio.off();else await HZ.bio.on({id:me.id,name:myNm,login:me.login});
    await renderDevice(t.dataset.box);
  }catch(er){t.disabled=false;if(!er||er.name!=="NotAllowedError"||t.dataset.dev==="push")logErr((er&&er.name||"")+" "+why(er),"device "+(t.dataset.dev||"test"));say(er&&er.name==="NotAllowedError"?"הפעולה בוטלה":"ההפעלה נכשלה, נסו שוב");}
});
// asked once on every device, whoever signs in later; the choice itself is kept by HZ.push / HZ.bio
async function offerDevice(){try{if(localStorage.getItem("hz_devAsked"))return;}catch(_){return;}
  const [b,p]=await Promise.all([HZ.bio.ok(),HZ.push.current().catch(()=>null)]);if((!b||HZ.bio.get())&&(p||!HZ.push.ok())&&!(iPhone&&!standalone))return;if(!$("miniDlg").hidden||!$("fileDlg").hidden)return;
  mini(`<div class="shead"><h2>הגדרת המכשיר הזה</h2><button class="btn sm" type="button" data-closemini>✕</button></div><div id="devOffer"></div><p class="hint">אפשר לשנות בכל זמן בלחיצה על השם שלך למעלה.</p><div class="actions"><span></span><button class="btn primary" type="button" data-closemini>סיום</button></div>`);
  try{localStorage.setItem("hz_devAsked",me.id);}catch(_){}await renderDevice("devOffer");}
async function saveMyPassword(p){
  const a=$(p+"Pw").value,b=$(p+"Pw2").value,m=$(p+"Msg");
  if(a.length<8){m.textContent=UERR.weak_password;return false;}if(a!==b){m.textContent="הסיסמאות לא זהות";return false;}
  const e=await HZ.setPassword(a);m.textContent=e?(/different|same/i.test(e.message)?"צריך לבחור סיסמה שונה מהקודמת":"ההחלפה נכשלה, נסו שוב"):"הסיסמה הוחלפה";return !e;
}
let conTplDraft=null;const conTplOk=()=>!!((settings.constructorTemplate&&settings.constructorTemplate.id)||conTplDraft);
// what may stop the system without anyone noticing: space, backup, messages, faults
async function drawHealth(){let h;try{h=await HZ.health();}catch(_){if($("sHealth"))$("sHealth").textContent="לא ניתן לבדוק כרגע";return;}
  const b=$("sHealth");if(!b)return;const day=864e5,bk=+h.backupAt||0,old=bk?Math.floor((now()-bk)/day):null,last=Date.parse(h.bellLast||"")||0;
  const L=[[h.filesMb<850,`מקום לקבצים: ${h.filesMb} מתוך 1,024 מגה`],[h.dbMb<400,`מסד נתונים: ${h.dbMb} מתוך 500 מגה`],
    [bk&&old<=4,bk?`גיבוי אחרון: ${fmtD(bk)}`:"גיבוי: עוד לא נרשם גיבוי"],
    [!h.pushStuck&&!h.bellBad&&now()-last<36e5,h.pushStuck?`${h.pushStuck} התראות ממתינות ולא יצאו`:h.bellBad||now()-last>=36e5?"מנגנון ההתראות לא רץ כסדרו":"התראות: יוצאות כסדרן"],
    [!h.errors24,h.errors24?`${h.errors24} תקלות נרשמו ב-24 השעות האחרונות`:"אין תקלות ב-24 השעות האחרונות"],
    [!(h.noPush||[]).length,(h.noPush||[]).length?"בלי התראות פעילות: "+h.noPush.join(", "):"לכולם יש מכשיר עם התראות"]];
  b.innerHTML=L.map(([ok,t])=>`<div class="hl ${ok?"":"no"}">${esc(t)}</div>`).join("");}
// גשר לוואן דרייב של PV: עותק מאומת לכל קובץ. האישור נעשה פעם אחת, בחלון פרטי, עם PV
const OD_BAD={reconnect:"החיבור נותק, צריך לאשר שוב עם PV",secret:"המפתח של האפליקציה פג או הוחלף",full:"אין מקום בדרייב של PV"};
async function drawOd(){let o;try{o=await HZ.odState();}catch(_){if($("sOd"))$("sOd").textContent="לא ניתן לבדוק כרגע";return;}
  const b=$("sOd");if(!b)return;const st=o.status||{},bad=o.connected&&st.ok===false,L=o.connected?[[!bad,bad?OD_BAD[st.why]||"החיבור נעצר":"מחובר לדרייב של PV"],[o.copied>=o.total,`${o.copied} מתוך ${o.total} קבצים עם עותק מאומת${o.last?" · אחרון "+fmtD(Date.parse(o.last)):""}`]]:[[false,"עוד לא מחובר"]];if(o.failed)L.push([false,`${o.failed} קבצים לא הועתקו אחרי 3 ניסיונות`]);
  const ms=await HZ.mailState().catch(()=>null);if(ms&&o.connected){L.push([ms.on==="true",ms.on==="true"?"שליחת מייל על מסמכים: מאושרת":"שליחת מייל על מסמכים: צריך לאשר עם PV, בכפתור \"חיבור מחדש\""]);if(ms.waiting)L.push([false,`${ms.waiting} מיילים ממתינים`]);}
  b.innerHTML=L.map(([ok,t])=>`<div class="hl ${ok?"":"no"}">${esc(t)}</div>`).join("")+`<div class="linkrow" style="margin-top:8px"><button class="btn sm ${o.connected&&!bad?"":"primary"}" type="button" data-odlink>${o.connected?"חיבור מחדש":"יצירת קישור חיבור"}</button></div><div id="sOdL"></div>`;}
document.addEventListener("click",async e=>{const b=e.target.closest&&e.target.closest("[data-odlink],[data-odcopy]");if(!b)return;
  if(b.dataset.odcopy!==undefined){try{await navigator.clipboard.writeText($("odUrl").value);toast("הקישור הועתק",true);}catch(_){$("odUrl").select();}return;}
  b.disabled=true;let r;try{r=await HZ.odLink();}catch(_){r=null;}b.disabled=false;const d=$("sOdL");if(!d)return;
  d.innerHTML=r&&r.ok?`<label class="f full">לפתוח בחלון פרטי ולהיכנס עם PV (בתוקף לשעה)<input id="odUrl" dir="ltr" readonly value="${esc(r.url)}"></label><button class="btn sm" type="button" data-odcopy>העתקת הקישור</button>`:`<p class="hint">${r&&r.error==="no_secret"?"חסר המפתח של האפליקציה בשרת.":"הקישור לא נוצר, נסו שוב."}</p>`;});
function showSettings(){conTplDraft=null;
  mini(`<div class="shead"><h2>הגדרות</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <div class="grid">
    <label class="f">שם מקבל העדכון אחרי אישור הצבה<input id="sAmit" value="${esc(settings.amitName||"עמית")}"></label>
    <label class="f">המייל של עמית<input id="sAmitMail" dir="ltr" value="${esc(settings.amitEmail||"")}"></label>
    <label class="f">המייל של אנה (להתראות)<input id="sAnnaMail" dir="ltr" value="${esc(settings.annaEmail||"")}"></label>
    <label class="f">קבלנים (מופרדים בפסיק)<input id="sContr" value="${esc(settings.contractors||"")}"></label>
    <label class="f full">מודדים לשליחה בוואטסאפ (שם:טלפון, מופרדים בפסיק)<input id="sMeas" value="${esc(settings.measurers||"")}" placeholder="חגי:050-0000000, מנהל אחזקה:052-0000000"></label>
    <div class="full conbox"><b>דוח קונסטרוקטור לנטלי</b><p class="hint" style="margin:2px 0 8px">בהזמנות ש${esc(conBy())} מטפל בהן יש בפאנל השטח כפתור "צירוף אישור קונסטרוקטור להזמנה זו בלבד". הלחיצה מפיקה PDF עם פרטי ההזמנה והלקוח וחתימה דיגיטלית, ומצרפת אותו לתיק ולנספחי פריוריטי. במצב אוטומטי האישור נשלח גם לנטלי במייל.</p>
      <div class="grid"><label class="f">המייל של נטלי<input id="sNatali" dir="ltr" value="${esc(settings.nataliEmail||"")}"></label><label class="f">מי חותם (כמו בתיק: מודד / קבלן)<input id="sConFor" value="${esc(conBy())}"></label></div>
      <div class="linkrow">${settings.constructorTemplate&&settings.constructorTemplate.id?fileLink(settings.constructorTemplate,"טופס ריק חתום"):'<span class="tag miss">טרם צורף טופס ריק חתום</span>'}${role==="manager"?`<button class="btn sm" type="button" id="sConTpl">${settings.constructorTemplate?"החלפת הטופס":"📎 צירוף טופס ריק חתום"}</button><span class="hint" id="sConTplL"></span>`:""}</div>
      <label class="ck ${CON_ENABLED&&conTplOk()?"":"off"}" style="margin-top:8px"><input type="checkbox" id="sConAuto" ${settings.constructorAuto?"checked":""} ${CON_ENABLED&&conTplOk()&&role==="manager"?"":"disabled"}> מצב שליחה אוטומטית – דוח קונסטרוקטור</label>
      <p class="hint" style="margin:4px 0 0">${CON_ENABLED?(conTplOk()?"רק נדב יכול להפעיל או לכבות.":"כבוי. יופעל אחרי צירוף הטופס החתום."):"האפשרות עוד לא פעילה – תופעל בהוראת נדב."} המיילים עצמם יוצאים רק כששליחת המיילים בסבב הסנכרון פעילה.</p></div>
  </div>${role==="manager"?`<div class="conbox" style="margin-top:12px"><b>מצב המערכת</b><div id="sHealth" class="hint">בודק…</div></div><div class="conbox" style="margin-top:12px"><b>גיבוי הקבצים לוואן דרייב</b><div id="sOd" class="hint">בודק…</div></div><div class="conbox" style="margin-top:12px"><b>תקלות אחרונות במכשירים</b> <button class="btn sm" type="button" id="sErr">הצגה</button><div id="sErrL"></div></div>`:""}
  <div class="actions"><span></span><button class="btn primary" type="button" id="sSave">שמירה</button></div>`);
  if($("sHealth")){drawHealth();drawOd();}
  if($("sErr"))$("sErr").onclick=async()=>{const L=$("sErrL");L.textContent="טוען…";try{const e=await HZ.errorsRecent();L.innerHTML=e.length?`<ul class="elog" style="list-style:none;padding:0;margin:6px 0 0">${e.map(x=>`<li><b>${fmtD(Date.parse(x.at))} ${new Date(x.at).toTimeString().slice(0,5)}</b> · ${esc(x.name||"")} (${esc(x.role||"")}) · ${esc(x.place||"")} · ${esc(x.ver||"")}<br><span dir="ltr" style="font-size:12px;overflow-wrap:anywhere">${esc(String(x.msg).slice(0,240))}</span></li>`).join("")}</ul>`:'<p class="hint">אין תקלות ב-60 הימים האחרונים.</p>';}catch(_){L.textContent="לא ניתן לטעון כרגע";}};
  if($("sConTpl"))$("sConTpl").onclick=()=>pick(".pdf,image/*,.doc,.docx",async f=>{$("sConTplL").textContent="מעלה…";try{conTplDraft=await upload(f);$("sConTplL").textContent=f.name+" – יישמר בלחיצה על שמירה";const c=$("sConAuto");if(c&&role==="manager"&&CON_ENABLED)c.disabled=false;}catch(er){$("sConTplL").textContent=(er&&er.msg)||"ההעלאה נכשלה";}});
}

/* ---------- events ---------- */
document.addEventListener("click",async e=>{
  const t=e.target;
  {const cs=t.closest("[data-cls]");if(cs){clsF=cs.dataset.cls;renderList();return;}}
  const fs=t.closest("[data-fseg]");if(fs){stageF=fs.dataset.fseg;renderPipe();renderList();return;}
  const pr=t.closest("[data-pri]");if(pr&&isOffice()&&W()){await askPriority(pr.dataset.pri);return;}
  const pb=t.closest("[data-panel]");if(pb){if(!officeRole())return;panel=pb.dataset.panel;try{localStorage.setItem("hz_panel",panel);}catch(_){}stageF="all";renderAll();return;}
  const ps=t.closest("[data-stage]");if(ps){listAll=false;stageF=stageF===ps.dataset.stage?"all":ps.dataset.stage;renderAll();$("listTitle").scrollIntoView({behavior:"smooth",block:"start"});return;}
  if(t.closest("[data-closemini]")&&!t.closest("[data-open]")){closeMini();return;}
  const op=t.closest("[data-open]");if(op){if(op.hasAttribute("data-closemini"))closeMini();openFile(op.dataset.open,op.dataset.jump);return;}
  if(t.closest("[data-close]")){closeFile();return;}
  if(t===$("fileDlg")){closeFile();return;}
  if(t===$("miniDlg")){closeMini();return;}
  if(t.id==="bellBtn"||t.closest("#bellBtn")){showBell();return;}
  const bmv=t.closest("[data-bmove]");if(bmv){const n=+bmv.dataset.bmove,b=n?bMonth:new Date();goMonth(new Date(b.getFullYear(),b.getMonth()+n,1));return;}
  if(t.id==="bPrev"){bMonth=new Date(bMonth.getFullYear(),bMonth.getMonth()-1,1);renderBoard();return;}
  if(t.id==="bNext"){bMonth=new Date(bMonth.getFullYear(),bMonth.getMonth()+1,1);renderBoard();return;}
  if(t.id==="bNow"){bMonth=null;renderBoard();return;}
  const bst=t.closest("[data-bstat]");if(bst){bStat=bStat===bst.dataset.bstat?null:bst.dataset.bstat;renderBoard();if(bStat)$("bStatList").scrollIntoView({behavior:"smooth",block:"nearest"});return;}
  const bj=t.closest("[data-bjump]");if(bj){bJump(bj.dataset.bjump,!!bj.dataset.ex);return;}
  const bvw=t.closest("[data-bview]");if(bvw){bView=bvw.dataset.bview;bSave();renderBoard();return;}
  if(t.closest("[data-btoggle]")){bOpen=!bOpen;bSave();renderBoard();return;}
  const bgr=t.closest("[data-bgrp]");if(bgr){const k=bgr.dataset.bgrp;bGrp[k]=(k==="inprogress"?bGrp[k]!==0:bGrp[k])?0:1;bSave();renderBoard();return;}
  const bc=t.closest("[data-bcol]");if(bc){showBMenu(bc.dataset.bcol,bc);return;}
  const bso=t.closest("[data-bsort]");if(bso){bSort={k:bso.dataset.k,dir:+bso.dataset.bsort};bMenuK=null;renderBoard();return;}
  const bfi=t.closest("[data-bfilt]");if(bfi){const k=bfi.dataset.k,v=bfi.dataset.bfilt;bFilt[k]=v==="__all"||bFilt[k]===v?null:v;bMenuK=null;renderBoard();return;}
  if(t.closest("[data-bfclear]")){bFilt={};bSort={k:null,dir:1};renderBoard();return;}
  if(bMenuK&&!t.closest("#bMenu")){bMenuK=null;if($("bMenu"))$("bMenu").hidden=true;}
  if(t.closest("[data-listall]")){listAll=true;renderList();return;}
  const ih=t.closest("[data-ihit]");if(ih){goInbox(ih.dataset.ihit);return;}
  const bdn=t.closest("[data-belldone]");if(bdn){bellDone(bdn);return;}
  if(t.closest("[data-belltoggle]")){bellShow=!bellShow;try{localStorage.setItem("hz_bellShow",bellShow?"1":"0");}catch(_){}renderBells();return;}
  const xb=t.closest("[data-export]");if(xb&&isOffice()){showExport(xb.dataset.export);return;}
  if(xs){const xa=t.closest("[data-xall],[data-xnone]");if(xa){const k=xa.dataset.xall||xa.dataset.xnone;xs.off[k]=new Set(xa.dataset.xall?[]:XC[k].map(c=>c[0]));drawExport();return;}const xg=t.closest("[data-xgo]");if(xg){goExport(xg);return;}}
  if(t.closest("[data-kwtab]")){kwTab=!kwTab;try{localStorage.setItem("hz_kwTab",kwTab?"1":"0");}catch(_){}renderKw();return;}
  const km=t.closest("[data-kwm]");if(km){const [y,m]=km.dataset.kwm.split("-");bMonth=new Date(+y,+m-1,1);renderBoard();return;}
  const ob=t.closest("[data-opsbell]");if(ob){opsBell(ob);return;}
  const fo=t.closest("[data-fol]");if(fo){setFol(fo.dataset.iid,fo.dataset.fol,!!fo.dataset.v);return;}
  const ff=t.closest("[data-folf]");if(ff){folF=ff.dataset.folf;renderFollow();return;}
  if(t.closest("[data-foltoggle]")){folShow=!folShow;try{localStorage.setItem("hz_folShow",folShow?"1":"0");}catch(_){}renderFollow();return;}
  const ib=t.closest("[data-inst]");if(ib){if(ib.closest("#oTbl"))closeMini();showInstall(ib.dataset.inst);return;}
  if(t.closest("[data-closedoc]")||t===$("docDlg")){closeDoc();return;}
  const zm=t.closest("[data-zoom]");if(zm){docZoom=Math.min(3,Math.max(.5,docZoom*(zm.dataset.zoom==="1"?1.25:.8)));paintPdf(++docRun).catch(()=>{});return;}
  const bd=t.closest("[data-bid]");if(bd){e.preventDefault();showFile({id:bd.dataset.bid,name:bd.dataset.bname,type:bd.dataset.btype},bd.dataset.doclabel);return;}
  const dv=t.closest("[data-docview]");if(dv&&openId){e.preventDefault();showDoc(dv.dataset.docview,dv.dataset.doclabel);return;}
  const dd=t.closest("[data-docdel]");if(dd&&isOffice()&&W()){showDoc(dd.dataset.docdel,dd.dataset.doclabel,true);return;}
  const d2=t.closest("[data-docdel2]");if(d2&&isOffice()&&W()){const path=d2.dataset.docdel2,r=rows.find(x=>x.id===openId),f=docAt(r,path);if(!r||!f)return;let upd;
    if(path.startsWith("pvCand:")){const i=+path.slice(7),cs=(r.pvCandidates||[]).slice(),c=cs[i];cs.splice(i,1);upd={pvCandidates:cs};if(r.pvChoiceRef&&c&&r.pvChoiceRef===c.ref)Object.assign(upd,{pvChoiceAt:null,pvChoiceRef:"",pvChoiceBy:null,pvChoiceByName:""});if(r.pvFile&&c&&c.file&&r.pvFile.id===c.file.id)upd.pvFile=null;}
    else{upd={[path]:null};if(path==="pvFile"&&(r.pvCandidates||[]).some(c=>c&&c.file&&c.file.id===f.id)){upd.pvCandidates=r.pvCandidates.filter(c=>!(c&&c.file&&c.file.id===f.id));upd.pvChoiceAt=null;upd.pvChoiceRef="";}}
    if(await patch(openId,upd)){try{await db.collection("clients/"+openId+"/entryLog").add({at:now(),by:me&&me.id||null,action:"delete_file",changes:{[path]:[f.name||f.id,""]}});}catch(_){}closeDoc();}return;}
  if(t.id==="alertToggle"||t.closest("[data-alertmore]")){alertsOpen=!alertsOpen;try{localStorage.setItem("hz_alertsOpen",alertsOpen?"1":"0");}catch(_){}renderAlerts();return;}
  const ws=t.closest("[data-waset]");if(ws&&W()){const id=ws.dataset.waset,ph=$("wn_"+id).value.trim(),nm=$("wnn_"+id).value.trim();const d=ph.replace(/\D/g,"");if(d.length<9){$("wn_"+id).focus();$("wn_"+id).style.outline="2px solid var(--bad)";return;}try{await db.collection("pvInbox").doc(id).update({assignedTo:nm||ph,assignedPhone:ph,assignedAt:now()});delete waOther[id];
    const M=measurers();if(!M.some(m=>m.name===(nm||ph)||String(m.phone).replace(/\D/g,"").slice(-9)===d.slice(-9))){const list=String(settings.measurers||"חגי").split(",").map(x=>x.trim()).filter(Boolean);list.push((nm||ph)+":"+ph);await db.collection("settings").doc("main").set({...settings,measurers:list.join(", ")});}}catch(_){}return;}
  const wl=t.closest("[data-wa]");if(wl&&W()){try{await db.collection("pvInbox").doc(wl.dataset.wa).update({waAt:now()});}catch(_){}return;}
  const efb=t.closest("[data-ef]");if(efb){showEntryForm(openId);return;}
  if(t.closest("[data-efcopy]")){const r=rows.find(x=>x.id===openId);const b=t.closest("[data-efcopy]");try{await navigator.clipboard.writeText(efText(r));b.textContent="הועתק";}catch(_){b.textContent="ההעתקה נחסמה";}setTimeout(()=>{b.textContent="העתקת הטופס כטקסט";},1500);return;}
  if(t.id==="whoBtn"){showAccount();return;}
  if(t.id==="acLock"){location.reload();return;}
  if(t.id==="acOut"){await HZ.signOut();location.reload();return;}
  if(t.id==="acSave"){await saveMyPassword("ac");return;}
  if(t.id==="usrBtn"){showUsers();return;}
  if(!W())return;
  if(t.closest("[data-undosend]")&&isOffice()){await undoBulk("send");return;}
  if(t.closest("[data-undopri]")&&isOffice()){await undoBulk("pri");return;}
  const rse=t.closest("[data-rsel]");if(rse){rse.checked?readySel.add(rse.dataset.rsel):readySel.delete(rse.dataset.rsel);renderReady();return;}
  if(t.closest("#readyToggle")){readyOpen=!readyOpen;try{localStorage.setItem("hz_readyOpen",readyOpen?"1":"0");}catch(_){}renderReady();return;}
  const rvw=t.closest("[data-rview]");if(rvw){readyView=rvw.dataset.rview;try{localStorage.setItem("hz_readyView",readyView);}catch(_){}renderReady();return;}
  const rsa=t.closest("[data-rsall]");if(rsa){const R=rows.filter(isReady);if(rsa.checked)R.forEach(r=>readySel.add(r.id));else readySel.clear();renderReady();return;}
  const rsd=t.closest("[data-rsend]");if(rsd&&isOffice()){if(!readySel.size)return;rsd.disabled=true;await sendReady([...readySel],($("rCon")||{}).value?.trim()||"");return;}
  const ise=t.closest("[data-isel]");if(ise){ise.checked?inboxSel.add(ise.dataset.isel):inboxSel.delete(ise.dataset.isel);renderInbox();return;}
  const isa=t.closest("[data-isall]");if(isa){const all=inbox.filter(i=>!i.matched&&!i.dismissed),iw=qWords(),vis=iw.length?all.filter(i=>hasAll(hayInbox(i),iw)):all.filter(i=>itab==="sent"?!!i.assignedTo:!i.assignedTo);vis.forEach(i=>isa.checked?inboxSel.add(i.id):inboxSel.delete(i.id));renderInbox();return;}
  const apr=t.closest("[data-autopri]");if(apr&&isOffice()){if(!inboxSel.size)return;apr.disabled=true;await autoPri([...inboxSel]);return;}
  const bkb=t.closest("[data-backup]");if(bkb){if(!isOffice()||!W())return;const r=rows.find(x=>x.id===bkb.dataset.backup);if(!r)return;const prev=r.backupOrder||null,v=isBackup(r)?null:{at:now(),by:me&&me.id||null,byName:myNm};
    const draw=()=>{renderReady();renderList();if(openId===r.id&&!sheetFocused())renderFile();};r.backupOrder=v;draw();if(!await patch(r.id,{backupOrder:v})){const c=rows.find(x=>x.id===r.id);if(c)c.backupOrder=prev;draw();}return;}
  const wn=t.closest("[data-when]");if(wn&&isOffice()&&W()){const r=rows.find(x=>x.id===wn.dataset.cid),v=r.installWhen===wn.dataset.when?null:wn.dataset.when;r.installWhen=v;document.querySelectorAll(`[data-when][data-cid="${wn.dataset.cid}"]`).forEach(b=>b.setAttribute("aria-pressed",b.dataset.when===v));await patch(r.id,{installWhen:v});if(isOffice())renderReady();return;}
  const ug=t.closest("[data-upg]");if(ug&&isOffice()){await patch(ug.dataset.cid,upgData(ug.dataset.upg==="upgrade",true));return;}
  const yn=t.closest("[data-yn]");if(yn&&efDraft){efDraft[yn.dataset.yn]=efDraft[yn.dataset.yn]===yn.dataset.v?"":yn.dataset.v;document.querySelectorAll(`[data-yn="${yn.dataset.yn}"]`).forEach(b=>b.setAttribute("aria-pressed",efDraft[yn.dataset.yn]===b.dataset.v));if(yn.dataset.yn==="prodMeter"&&$("efProdBox")){const r=rows.find(x=>x.id===efFor);$("efProdBox").hidden=!(r&&needProd(r,efDraft));}return;}
  const eph=t.closest("[data-efph]");if(eph&&assets&&efFor){const k=eph.dataset.efph,id=efFor;
    pick("image/*",async f=>{busy["ef_"+k]=true;const r0=rows.find(x=>x.id===id);if($("efPh")&&r0)$("efPh").innerHTML=efPhotosHtml(r0);
      try{const info=await upload(f,true),ph={id:info.id,name:f.name,at:now()};const r=rows.find(x=>x.id===id),ef={...(r.entryForm||{})};
        ef[k]=k==="panelPhotos"?[...efPhList(ef,"panelPhotos"),ph]:ph;
        if(await patch(id,{entryForm:ef})){try{await db.collection("clients/"+id+"/entryLog").add({at:now(),by:me&&me.id||null,action:"save",changes:{[k]:["",f.name]}});}catch(_){}r.entryForm=ef;}
        else $("efMsg")&&($("efMsg").textContent="שמירת התמונה נכשלה, נסו שוב.");
      }catch(er){$("efMsg")&&($("efMsg").textContent=(er&&er.msg)||"ההעלאה נכשלה");}
      busy["ef_"+k]=false;const r1=rows.find(x=>x.id===id);if($("efPh")&&r1)$("efPh").innerHTML=efPhotosHtml(r1);});return;}
  if(t.id==="efSave"){await efSave("save");return;}
  if(t.id==="efSubmit"){await efSave("submit");return;}
  if(t.id==="efTour"&&assets){pick(DOCS,async f=>{$("efTourLbl").textContent="מעלה…";try{efCollect();efDraft.tourFile=await upload(f);$("efTourLbl").textContent=f.name+" – יישמר בשמירה הבאה";}catch(er){$("efTourLbl").textContent=(er&&er.msg)||"ההעלאה נכשלה";}});return;}
  const sd=t.closest("[data-send]");if(sd){const r=rows.find(x=>x.id===sd.dataset.send);
    const mm=readyMissing(r);
    mini(`<div class="shead"><h2>העברה לקבלן – ${esc(r.name)}</h2><button class="btn sm" type="button" data-closemini>✕</button></div>${mm.length?`<p class="hint" style="color:var(--bad)">שימו לב – חסר בתיק: ${esc(mm.join(", "))}. אפשר להעביר בכל זאת.</p>`:`<p class="hint" style="color:var(--ok)">${LAMP}התיק מלא – כל השדות והחומרים קיימים.</p>`}<p class="hint">הסימון רק מתעד שהתיק הועבר. האפליקציה לא שולחת לקבלן כלום.</p>${r.installWhen?"":`<p style="color:var(--bad)"><b>שגיאה: ${WHEN_ERR}.</b> לא ניתן להעביר לקבלן לפני שמסמנים בתיק "התקנה מידית" או "התקנה עתידית".</p>`}<label class="f">שם הקבלן<input id="cName" value="${esc(r.contractor||"")}" placeholder="${esc(settings.contractors||"")}"></label><div class="actions"><span></span>${r.installWhen?`<button class="btn primary" type="button" data-sendok="${esc(r.id)}">אישור העברה</button>`:`<button class="btn" type="button" data-open="${esc(r.id)}" data-closemini>פתיחת התיק</button>`}</div>`,"var(--g3)");return;}
  const so=t.closest("[data-sendok]");if(so){const r0=rows.find(x=>x.id===so.dataset.sendok);if(r0&&!r0.installWhen){toast("לא נשלח לקבלן – "+WHEN_ERR);return;}let nm="";try{const ps=me&&me.id&&window.__user?await window.__user.profiles([me.id]):null;nm=ps&&ps[me.id]&&ps[me.id].name||"";}catch(_){}await patch(so.dataset.sendok,{...(isUpg(r0)&&r0.orderType!=="upgrade"?{orderType:"upgrade"}:{}),sentToContractorAt:now(),sentToContractorBy:me&&me.id||null,sentToContractorByName:nm,contractor:$("cName").value.trim()});closeMini();return;}
  {const rb=t.closest("[data-rmfile]");if(rb&&W()){const rid=rb.dataset.rmfile||openId;const r=rows.find(x=>x.id===rid);if(!r)return;mini(`<div class="shead"><h2>הסרת תיק – ${esc(r.name)}</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint">התיק יירד מרשימות המשרד ומפאנל השטח. אם הוא מקושר להתקנה בלוח, הקישור נשאר ואפשר לפתוח אותו משם. הנתונים לא נמחקים, ואפשר לשחזר אותו מ"תיקים שהוסרו".</p><label class="f full">סיבה<input id="rmWhy" type="text" placeholder="למשל: ההזמנה בוטלה / תיק כפול"></label><div class="linkrow"><button class="btn primary" type="button" data-rmok="${esc(r.id)}">הסרה</button><button class="btn" type="button" data-closemini>ביטול</button></div>`,"var(--bad)");return;}}
  {const rk=t.closest("[data-rmok]");if(rk&&W()){const id=rk.dataset.rmok,why=(($("rmWhy")||{}).value||"").trim();const ok=await patch(id,{removedAt:now(),removedBy:me&&me.id||null,removedByName:myNm||"",removedReason:why});closeMini();if(ok&&openId===id)closeFile();return;}}
  {const ur=t.closest("[data-unrm]");if(ur&&W()){const ok=await patch(ur.dataset.unrm,{removedAt:null,removedBy:null,removedByName:"",removedReason:""});if(ok){const row=ur.closest("[data-rmrow]");if(row)row.remove();}return;}}
  if(t.closest("[data-rmlist]")&&isOffice()){const L=allRows.filter(r=>r.removedAt).sort((a,b)=>b.removedAt-a.removedAt);mini(`<div class="shead"><h2>תיקים שהוסרו (${L.length})</h2><button class="btn sm" type="button" data-closemini>✕</button></div>${L.length?L.map(r=>`<div class="linkrow" data-rmrow><span><b>${esc(r.name)}</b>${r.address?" · "+esc(r.address):""} · ${fmtD(r.removedAt)}${r.removedByName?" · "+esc(r.removedByName):""}${r.removedReason?" · "+esc(r.removedReason):""}</span>${W()?`<button class="btn sm" type="button" data-unrm="${esc(r.id)}">שחזור</button>`:""}</div>`).join(""):'<p class="hint">אין תיקים שהוסרו.</p>'}`,"var(--g4)");return;}
  if(t.closest("[data-unsend]")){await patch(openId,{sentToContractorAt:null,sentToContractorBy:null,sentToContractorByName:""});return;}
  if(t.closest("[data-admsave]")&&isNadav()){const r=rows.find(x=>x.id===openId)||{};const id=openId,D=admDraft&&admDraft.id===id?admDraft:{text:$("admText").value,flag:$("admFlag").value};const ok=await patch(id,{adminNote:{text:D.text.trim(),flag:D.flag,at:now(),by:me&&me.id||null,byName:myNm,prevFlag:(r.adminNote&&r.adminNote.flag)||""}});if(ok){if(admDraft===D)admDraft=null;toast("הערת המנהל נשמרה",true);}
    return;}
  const pk=t.closest("[data-pvpick]");if(pk&&isOffice()){const r=rows.find(x=>x.id===openId),c=r&&(r.pvCandidates||[])[+pk.dataset.pvpick];if(c&&c.file){const nm=await myName();await patch(openId,{pvFile:c.file,pvChoiceRef:c.ref||"",pvChoiceAt:now(),pvChoiceBy:me&&me.id||null,pvChoiceByName:nm});}return;}
  if(t.closest("[data-manok]")&&isOffice()){const r=rows.find(x=>x.id===openId);const mm=r?READY_REQ.filter(x=>MAN_SKIP.includes(x[0])&&!x[1](r)).map(x=>x[0]):[];const nm=await myName();await patch(openId,{manualOk:{at:now(),by:me&&me.id||null,byName:nm,missing:mm}});return;}
  if(t.closest("[data-manundo]")&&isOffice()){await patch(openId,{manualOk:null});return;}
  const pd=t.closest("[data-prod]");if(pd&&isOffice()){const r=rows.find(x=>x.id===openId),v=pd.dataset.prod==="true";await patch(openId,{hasProdMeter:r&&r.hasProdMeter===v?null:v});return;}
  if(t.closest("[data-prinow]")){await askPriority(openId);return;}
  if(t.closest("[data-mzmake]")&&isOffice()){const r=rows.find(x=>x.id===openId);if(r&&!mzBusy)await merkazToField(r,true);return;}
  if(t.closest("[data-pvok]")){await patch(openId,{pvApproved:true,pvAt:now(),pvOff:null});const r=rows.find(x=>x.id===openId);await notify("pvman_"+openId+"_"+now(),{type:"pv",to:"anna",clientId:openId,text:"PV סומן כמאושר ל"+(r?.name||"")+" – אפשר להעביר לקבלן",read:true});return;}
  if(t.closest("[data-pvundo]")){await patch(openId,{pvApproved:false,pvAt:null,pvOff:now()});return;}
  const up=t.closest("[data-up]");if(up&&assets){const k=up.dataset.up,r=rows.find(x=>x.id===openId),id=openId;
    const key={pvFile:"pv",agreementFile:"ag",layout:"lay",measureFile:"mf"}[k]+id;
    const meta=k==="layout"?{panels:($("nlPanels")||{}).value||"",kw:($("nlKw")||{}).value||"",note:($("nlNote")||{}).value||""}:null;
    pick(DOCS,f=>withBusy(key,async()=>{const info=await upload(f);
      if(k==="layout"){await append(id,"layouts",{file:info,panels:meta.panels.trim(),kw:meta.kw.trim(),note:meta.note.trim(),at:now(),status:"draft"});}
      else await patch(id,{[k]:info});}));return;}
  const ap=t.closest("[data-addphoto]");if(ap&&assets){const field=ap.dataset.addphoto,id=openId;
    pick("image/*",f=>withBusy(field+id,async()=>{const info=await upload(f,true);await append(id,field,{id:info.id,name:f.name,at:now(),source:"app"});}));return;}
  const ck=t.closest("[data-chk]");if(ck){const r=rows.find(x=>x.id===openId);const P={...(r.preRoof||{})};P.items={...(P.items||{}),[ck.dataset.chk]:P.items&&P.items[ck.dataset.chk]===ck.dataset.v?null:ck.dataset.v};await patch(openId,{preRoof:P});return;}
  if(t.closest("[data-repsubmit]")){const r=rows.find(x=>x.id===openId);const u=me&&me.id;await patch(openId,{preRoof:{...(r.preRoof||{}),notes:(document.querySelector("[data-rep=notes]")||{}).value||"",at:now(),by:u||null}});await notify("rep_"+openId+"_"+now(),{type:"report",to:"anna",clientId:openId,text:"הוגש דוח טרום עלייה לגג – "+(r.name||"")});return;}
  if(t.closest("[data-laysent]")){const r=rows.find(x=>x.id===openId);const L=lays(r).slice();L[L.length-1]={...L[L.length-1],status:"sent",sentAt:now()};await patch(openId,{layouts:L});return;}
  if(t.closest("[data-layok]")){const r=rows.find(x=>x.id===openId);
    mini(`<div class="shead"><h2>אישור הצבה ע״י הלקוח</h2><button class="btn sm" type="button" data-closemini>✕</button></div><label class="f">מי אישר ואיך<input id="apBy" placeholder="למשל: הלקוח בוואטסאפ"></label><p class="hint">אחרי האישור יישלח עדכון אוטומטי ל${esc(settings.amitName||"עמית")}.</p><div class="actions"><span></span><button class="btn ok" type="button" data-layokgo>אישור</button></div>`,"var(--g5)");return;}
  if(t.closest("[data-layokgo]")){const id=openId,r=rows.find(x=>x.id===id);const L=lays(r).slice(),n=L.length;L[n-1]={...L[n-1],status:"approved",approvedAt:now(),approvedBy:$("apBy").value.trim()};
    if(await patch(id,{layouts:L})){await notify("lay_"+id+"_v"+n,{type:"layoutApproved",to:"amit",clientId:id,text:`הצבה גרסה ${n} אושרה ע״י הלקוח: ${r.name} · ${r.address||""}${L[n-1].panels?" · "+L[n-1].panels+" פאנלים":""}${L[n-1].kw?" · "+L[n-1].kw+" קו״ט":""}`});}
    closeMini();return;}
  const od=t.closest("[data-old]");if(od){const id=od.dataset.cid||openId,r=rows.find(x=>x.id===id);if(!r)return;const k=od.dataset.old,v=!stepOn(r,k),prev={[k]:r[k],[k+"At"]:r[k+"At"]};
    Object.assign(r,{[k]:v,[k+"At"]:v?now():null});renderList();if(isOffice()){renderAppr();renderReady();renderAlerts();}if(openId===id)renderFile();
    if(!(await patch(id,{[k]:v,[k+"At"]:v?now():null,...(k==="simApproved"?{simApprovedOff:v?null:now()}:{})}))) // simApprovedOff: the scheduled task must not mark again what the office cancelled
    {Object.assign(r,prev);renderList();if(isOffice()){renderAppr();renderReady();renderAlerts();}if(openId===id)renderFile();toast("השמירה נכשלה – נסו שוב");}return;}
  if(t.closest("[data-delask]")){$("delZone").innerHTML=`למחוק את התיק לצמיתות? <button class="btn sm danger" type="button" data-delyes>כן, למחוק</button>`;return;}
  if(t.closest("[data-delyes]")){try{await db.collection("clients").doc(openId).delete();closeFile();}catch(_){}return;}
  if(t.id==="addBtn"){const max=rows.reduce((m,r)=>Math.max(m,+r.order||0),0);try{const ref=await db.collection("clients").add({name:"",order:max+1,createdAt:now(),pvApproved:false,measured:false,simReady:false,simApproved:false,otherCheck:false});openId=ref.id;setTimeout(()=>openFile(ref.id),300);}catch(_){}return;}
  if(t.id==="pvAddBtn"){showPvAdd();return;}
  if(t.id==="bAdd"){showInstall(null,{month:ym(bMonth||new Date())});return;}
  const ia=t.closest("[data-instadd]");if(ia){showInstall(null,{date:ia.dataset.instadd});return;}
  const is=t.closest("[data-instsave]");if(is){await saveInstall(is.dataset.instsave||null);return;}
  if(t.closest("[data-instdelask]")){$("iDelZone").innerHTML=`למחוק את ההתקנה מהלוח? <button class="btn sm danger" type="button" data-instdel>כן, למחוק</button>`;return;}
  if(t.closest("[data-instdel]")){const id=(document.querySelector("[data-instsave]")||{}).dataset?.instsave;if(id){try{await db.collection("installs").doc(id).delete();}catch(_){}}closeMini();return;}
  const fi=t.closest("[data-fileinst]");if(fi){const r=rows.find(x=>x.id===(fi.dataset.fileinst||openId));if(!r)return;const ex=boardOf(r)[0];if(ex){showInstall(ex.id);return;}if(!fi.dataset.sure){const S=simInst(r);if(S.length){simBox(r,S);return;}}showInstall(null,{name:r.name||"",clientId:r.id,date:r.execDate||"",kw:r.dcKw||r.acKw||"",inverter:r.inverter||"",installer:r.contractor||"",month:(r.execDate||"").slice(0,7)||ym(new Date())});return;}
  if(t.id==="piFileBtn"&&assets){pick(DOCS,async f=>{$("piFileLbl").textContent="מעלה…";try{const info=await upload(f);$("piFileBtn").dataset.file=JSON.stringify(info);$("piFileLbl").textContent=f.name;}catch(er){$("piFileLbl").textContent=(er&&er.msg)||"ההעלאה נכשלה";}});return;}
  if(t.id==="piSave"){const item={name:$("piName").value.trim(),address:$("piAddr").value.trim(),phone:$("piPhone").value.trim(),meter:$("piMeter").value.trim(),ac:$("piAc").value.trim(),ref:$("piRef").value.trim(),source:"ידני",date:now(),at:now(),matched:null};
    if(!item.name&&!item.meter&&!item.phone){$("piName").focus();return;}
    if($("piFileBtn").dataset.file)item.file=JSON.parse($("piFileBtn").dataset.file);
    try{const ref=await db.collection("pvInbox").add(item);item.id=ref.id;const c=cands(item);
      if(c.length&&c[0].s>=1&&(!c[1]||c[0].s-c[1].s>=.5)){await assignPv(item,c[0].r.id);closeMini();}else{inbox.push(item);showMatch(item.id);}}catch(_){}
    return;}
  const it=t.closest("[data-itab]");if(it){itab=it.dataset.itab;renderInbox();return;}
  if(t.closest("[data-goinbox]")){itab="new";renderInbox();$("inboxH").scrollIntoView({behavior:"smooth"});return;}
  const nf=t.closest("[data-newfile]");if(nf){const i=inbox.find(x=>x.id===nf.dataset.newfile);if(!i)return;const max=rows.reduce((m,r)=>Math.max(m,+r.order||0),0);
    try{const ref=await db.collection("clients").add({name:i.name||"",address:i.address||"",phone:i.phone||"",pvApproved:true,pvAt:i.date||now(),pvRef:i.ref||"",pvSource:i.source||"וואטסאפ Pv",pvInboxId:i.id,acKw:i.ac||"",soNumber:i.so||"",measurer:i.assignedTo||"",...(i.file?{pvFile:i.file}:{}),order:max+1,createdAt:now(),measured:false,simReady:false,simApproved:false,otherCheck:false,notes:"נפתח מהזמנה בקבוצת Pv"+(i.assignedTo?" · נשלח למדידה אצל "+i.assignedTo:"")});
      await db.collection("pvInbox").doc(i.id).update({matched:ref.id,matchedAt:now()});setTimeout(()=>openFile(ref.id),300);}catch(_){}return;}
  const mt=t.closest("[data-match]");if(mt){showMatch(mt.dataset.match);return;}
  const as=t.closest("[data-assign]");if(as){const it=inbox.find(x=>x.id===as.dataset.item);if(it)await assignPv(it,as.dataset.assign);closeMini();return;}
  const ds=t.closest("[data-dismiss]");if(ds){try{await db.collection("pvInbox").doc(ds.dataset.dismiss).update({dismissed:true});}catch(_){}closeMini();return;}
  if(t.closest("[data-readall]")){{const U=notifs.filter(n=>nMine(n)&&!nRead(n));try{for(let k=0;k<U.length;k+=45)await HZ.batch(U.slice(k,k+45).map(n=>({op:"update",path:"notifications/"+n.id,data:{["rd_"+me.id]:now()}})));}catch(_){toast("הסימון לא נשמר, נסו שוב");}}closeMini();return;}
  if(t.id==="setBtn"){showSettings();return;}
  if(role==="manager"){const uz=t.closest("[data-uact]");if(uz){await userAct(uz);return;}}
  if(t.id==="sSave"){try{await db.collection("settings").doc("main").set({...settings,amitName:$("sAmit").value.trim(),amitEmail:$("sAmitMail").value.trim(),annaEmail:$("sAnnaMail").value.trim(),contractors:$("sContr").value.trim(),measurers:$("sMeas").value.trim(),nataliEmail:$("sNatali").value.trim(),constructorFor:$("sConFor").value.trim()||"חגי",
      ...(conTplDraft?{constructorTemplate:conTplDraft}:{}),...(role==="manager"?(()=>{const on=!!(CON_ENABLED&&$("sConAuto").checked&&conTplOk());return{constructorAuto:on,constructorAutoAt:on?(settings.constructorAuto?settings.constructorAutoAt||now():now()):null};})():{}),updatedAt:now()});closeMini();}catch(_){}return;}
});
document.addEventListener("change",async e=>{
  const as=e.target.closest("[data-assignto]");if(as&&as.value==="__other"){waOther[as.dataset.assignto]=true;renderInbox();const f=$("wn_"+as.dataset.assignto);if(f)f.focus();return;}
  if(as)delete waOther[as.dataset.assignto];
  if(as&&W()){const M=measurers(),m=M.find(x=>x.name===as.value);try{await db.collection("pvInbox").doc(as.dataset.assignto).update({assignedTo:as.value||null,assignedPhone:m&&m.phone||"",assignedAt:as.value?now():null});}catch(_){}return;}
  const ot=e.target.closest("[data-ordertype]");if(ot&&openId&&W()&&isOffice()){await patch(openId,upgData(ot.value==="upgrade",true));renderAll();renderFile();return;}
  const i=e.target.closest("[data-f]");if(i&&openId&&W()){const r=rows.find(x=>x.id===openId),k=i.dataset.f,v=i.value.trim();
    if(k==="soNumber"&&v&&!/^[A-Za-z]{1,3}\d{5,}$/.test(v)){i.setCustomValidity("מספר הזמנה כמו SO26000123");i.reportValidity();return;}if(i.setCustomValidity)i.setCustomValidity("");
    if(r&&v!==String(r[k]??"")){await patch(openId,{[k]:v});if(!sheetFocused())renderFile();}return;}
  const rp=e.target.closest("[data-rep]");if(rp&&openId&&W()){const r=rows.find(x=>x.id===openId);await patch(openId,{preRoof:{...(r.preRoof||{}),notes:rp.value}});}
});
$("q").addEventListener("keydown",e=>{const b=[...$("qRes").querySelectorAll("[data-qhit]")];
  if(e.key==="ArrowDown"&&b.length){e.preventDefault();qSel=(qSel+1)%b.length;renderQRes();}
  else if(e.key==="ArrowUp"&&b.length){e.preventDefault();qSel=(qSel-1+b.length)%b.length;renderQRes();}
  else if(e.key==="Enter"&&b[qSel]){e.preventDefault();b[qSel].click();}
  else if(e.key==="Escape"){$("qRes").hidden=true;}});
$("q").addEventListener("focus",()=>{if($("q").value.trim())renderQRes();});
document.addEventListener("click",e=>{if(e.target.closest("[data-qhit]")){setTimeout(()=>{$("qRes").hidden=true;},0);return;}if(!e.target.closest(".qwrap"))$("qRes").hidden=true;});
// never between press and release: the press on a button would be lost, or the field emptied before it is read
document.addEventListener("focusout",()=>{const go=()=>{if(press&&Date.now()-press<1500){setTimeout(go,60);return;}if(openId&&!sheetFocused())renderFile();};setTimeout(go,50);});
document.addEventListener("input",e=>{
  if(e.target.id==="q"){qSel=0;renderQRes();renderList();if(isOffice())renderInbox();return;}
  if(e.target.id==="mSearch"){const q=e.target.value.trim(),it=e.target.dataset.item;
    const res=q?rows.filter(r=>[r.name,r.address,r.phone].join(" ").includes(q)).slice(0,6):[];
    $("mRes").innerHTML=res.map(r=>`<div class="cand"><span><b>${esc(r.name)}</b> · ${esc(r.address||"")}</span><button class="btn sm blue" type="button" data-assign="${esc(r.id)}" data-item="${esc(it)}">שיוך</button></div>`).join("");}
});
document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;if(!$("pv").hidden)return closeViewer();if(!$("docDlg").hidden)return closeDoc();if(!$("miniDlg").hidden)return closeMini();if(!$("fileDlg").hidden)closeFile();});

/* ---------- photo viewer / editor (roofPhotos + reportPhotos) ---------- */
let pvField="roofPhotos",pvI=0,strokes=[],cur=null,penCol="#ff2d2d",thick=false,baseImg=null;
const pvPhotos=()=>{const r=rows.find(x=>x.id===openId);return r&&Array.isArray(r[pvField])?r[pvField].filter(p=>p&&p.id):[];};
const msg=t=>{$("pvMsg").textContent=t||"";};
document.addEventListener("click",e=>{const th=e.target.closest("[data-photo]");if(th){pvField=th.dataset.photo;pvI=+th.dataset.i;$("pv").hidden=false;showPhoto();}});
function closeViewer(){if(!$("pvDrawBar").hidden)exitDraw();$("pv").hidden=true;msg("");}
function showPhoto(){const ph=pvPhotos();if(!ph.length){closeViewer();return;}pvI=Math.max(0,Math.min(pvI,ph.length-1));const p=ph[pvI],w=W();
  $("pvImg").removeAttribute("src");$("pvImg").dataset.bsrc=p.id;$("pvOpen").dataset.bhref=p.id;$("pvName").value=p.name||"";$("pvCount").textContent=(pvI+1)+" / "+ph.length;$("pvName").readOnly=!w;
  $("pvPrev").disabled=pvI===0;$("pvNext").disabled=pvI>=ph.length-1;$("pvLeft").disabled=!w||pvI===0;$("pvRight").disabled=!w||pvI>=ph.length-1;
  $("pvDel").hidden=!w;$("pvDelYes").hidden=true;$("pvDraw").hidden=!(w&&assets);$("pvRestore").hidden=!(w&&p.originalId);}
async function savePhotos(arr){const ok=await patch(openId,{[pvField]:arr});if(!ok)msg("השמירה נכשלה, נסו שוב.");return ok;}
$("pvClose").addEventListener("click",closeViewer);
$("pvPrev").addEventListener("click",()=>{pvI--;showPhoto();});$("pvNext").addEventListener("click",()=>{pvI++;showPhoto();});
$("pvName").addEventListener("change",async()=>{const ph=pvPhotos().slice(),v=$("pvName").value.trim();if(!ph[pvI]||v===(ph[pvI].name||""))return;ph[pvI]={...ph[pvI],name:v};if(await savePhotos(ph))msg("הכיתוב נשמר");});
async function move(d){const ph=pvPhotos().slice(),j=pvI+d;if(j<0||j>=ph.length)return;[ph[pvI],ph[j]]=[ph[j],ph[pvI]];if(await savePhotos(ph)){pvI=j;setTimeout(showPhoto,250);}}
$("pvLeft").addEventListener("click",()=>move(-1));$("pvRight").addEventListener("click",()=>move(1));
$("pvDel").addEventListener("click",()=>{$("pvDelYes").hidden=false;msg("להסיר את התמונה מהתיק?");});
$("pvDelYes").addEventListener("click",async()=>{const ph=pvPhotos().filter((_,k)=>k!==pvI);if(await savePhotos(ph)){msg("התמונה הוסרה");setTimeout(showPhoto,250);}});
$("pvRestore").addEventListener("click",async()=>{const ph=pvPhotos().slice(),p=ph[pvI];if(!p||!p.originalId)return;ph[pvI]={id:p.originalId,name:(p.name||"").replace(/ \(מסומן\)$/,""),source:"restored"};if(await savePhotos(ph)){msg("המקור שוחזר");setTimeout(showPhoto,250);}});
const cv=$("pvCanvas"),cx=cv.getContext("2d");
function redraw(){cx.drawImage(baseImg,0,0,cv.width,cv.height);for(const s of strokes){cx.strokeStyle=s.c;cx.lineWidth=s.w;cx.lineCap="round";cx.lineJoin="round";cx.beginPath();s.p.forEach((q,k)=>k?cx.lineTo(q[0],q[1]):cx.moveTo(q[0],q[1]));if(s.p.length===1)cx.lineTo(s.p[0][0]+.1,s.p[0][1]);cx.stroke();}}
$("pvDraw").addEventListener("click",()=>{msg("טוען…");const im=new Image();im.onload=()=>{baseImg=im;cv.width=im.naturalWidth;cv.height=im.naturalHeight;strokes=[];redraw();$("pvImg").hidden=true;cv.hidden=false;$("pvView").hidden=true;$("pvDrawBar").hidden=false;msg("ציירו על התמונה עם האצבע או העכבר");};im.onerror=()=>msg("לא ניתן לטעון את התמונה.");im.crossOrigin="anonymous";HZ.url(pvPhotos()[pvI].id).then(u=>{im.src=u;});});
function exitDraw(){cv.hidden=true;$("pvImg").hidden=false;$("pvView").hidden=false;$("pvDrawBar").hidden=true;strokes=[];cur=null;showPhoto();}
const pt=e=>{const b=cv.getBoundingClientRect();return[(e.clientX-b.left)*cv.width/b.width,(e.clientY-b.top)*cv.height/b.height];};
cv.addEventListener("pointerdown",e=>{e.preventDefault();cv.setPointerCapture(e.pointerId);cur={c:penCol,w:Math.max(3,cv.width/(thick?90:220)),p:[pt(e)]};strokes.push(cur);redraw();});
cv.addEventListener("pointermove",e=>{if(!cur)return;cur.p.push(pt(e));redraw();});
["pointerup","pointercancel"].forEach(x=>cv.addEventListener(x,()=>{cur=null;}));
document.querySelectorAll(".sw").forEach(b=>b.addEventListener("click",()=>{penCol=b.dataset.col;document.querySelectorAll(".sw").forEach(x=>x.setAttribute("aria-pressed",x===b));}));
$("pvThick").addEventListener("click",()=>{thick=!thick;$("pvThick").classList.toggle("on",thick);$("pvThick").textContent=thick?"קו דק":"קו עבה";});
$("pvUndo").addEventListener("click",()=>{strokes.pop();redraw();});$("pvCancel").addEventListener("click",()=>{exitDraw();msg("");});
$("pvSave").addEventListener("click",async()=>{if(!strokes.length){msg("לא סומן כלום עדיין.");return;}$("pvSave").disabled=true;msg("שומר…");
  try{const blob=await new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error("toBlob")),"image/jpeg",.9));const u=await assets.upload(blob,{type:"image/jpeg"});
    const ph=pvPhotos().slice(),old=ph[pvI];ph[pvI]={id:u.id,name:(old.name||"תמונה").replace(/ \(מסומן\)$/,"")+" (מסומן)",at:now(),source:"edited",originalId:old.originalId||old.id};
    if(await savePhotos(ph)){exitDraw();msg("הסימון נשמר. אפשר לשחזר את המקור.");}}catch(err){msg("שמירת הסימון נכשלה, נסו שוב.");}
  $("pvSave").disabled=false;});

/* ---------- סטטוס פרויקטים: לשוניות האקסל של דרור, עם עריכה ---------- */
// base = מה שנקרא מהאקסל, pend = שונה כאן ועוד לא נכתב לאקסל, conf = אותו תא שונה גם שם. עורכים רק מי שהשרת מרשה (X.edit)
const XTB=[["p90","פיוי 90 יום","#0b1fe0"],["act","התקנות פעילות","#0c8a0c"],["home","ביתיות צפויות","#2f5597"],["com","מסחריות צפויות","#7d57a8"],["meter","חובר מונה","#1f77b4"]];
const XM={p90:["A","C","D","E","F","G","H","I","@file"],act:["A","C","@board","@pv","D","U","W","E","F","@file","@mv"],home:["A","C","D","E","F","H","@add"],com:["A","D","E","J","Q","R","K","S","U","I","Y","F","@add"],meter:["@name","@sys","@rest","@file"]};
const X={k:"",c:"",seq:0,tabs:{},rows:new Map(),edit:false,ok:false,tab:"",f:{p90:"soon"},q:"",lim:60,all:false,sort:null,undo:[],busy:null,t:null};
const xv=(r,c)=>r.pend&&r.pend[c]?r.pend[c].v:(r.base||{})[c]||"",xNmC=r=>r.tab==="meter"?(r.meta||{}).name||"A":"A",xTwC=r=>r.tab==="meter"?(r.meta||{}).town||"":"B";
const xCols=r=>[...new Set([...Object.keys(r.base||{}),...Object.keys(r.pend||{})])].filter(c=>c!=="#");
// צבעי השורה כמו באקסל: "#" = צבע לכל עמודה מ-A והלאה, FFFF00,-*2,BDD7EE (- = בלי צבע, *n = כמה עמודות ברצף)
const xCi=c=>[...c].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0)-1,xFm=new Map(),xHex=/^[0-9A-F]{6}$/;
const xFl=r=>{const v=xv(r,"#");let a=xFm.get(v);if(!a){a=[];if(v)for(const q of v.split(",")){const[k,n]=q.split("*");for(let i=0;i<Math.min(+n||1,60);i++)a.push(xHex.test(k)?k:"");}xFm.set(v,a);}return a;};
const xRle=a=>{a=a.slice();while(a.length&&!a[a.length-1])a.pop();const o=[];for(const k of a){const l=o[o.length-1];if(l&&l[0]===(k||"-"))l[1]++;else o.push([k||"-",1]);}return o.map(([k,n])=>k+(n>1?"*"+n:"")).join(",");};
const xInk=h=>{const[a,b,c]=[0,2,4].map(i=>parseInt(h.substr(i,2),16));return a*.299+b*.587+c*.114>140?"#14203a":"#fff";};
// צבע השורה: של תא השם. ב"חובר מונה" העמודות לא קבועות, ולכן הצבע הנפוץ בשורה
const xRm=r=>{const a=xFl(r),n={};let b="",m=0;for(const h of a)if(h&&(n[h]=(n[h]||0)+1)>m){m=n[h];b=h;}return b;};
// "@" = עמודה שלנו, שאין באקסל: מקבלת את צבע השורה, כדי שהסימון יהיה רצוף
const xBg=(r,c)=>{const h=c==="@"||r.tab==="meter"&&c===xNmC(r)&&!X.all?xRc(r).replace("-",""):/^[A-Z]{1,2}$/.test(c)&&xFl(r)[xCi(c)];return h?` data-bg style="background:#${h};color:${xInk(h)}"`:"";},xRc=r=>(r.tab==="meter"?xRm(r):xFl(r)[0])||"-";
const XSTD=["FFFF00","26FF00","FF0000","7030A0","C591ED","4A86E8","00B0F0","0070C0","BDD7EE","70AD47","C5E0B4","00B050","FFC000","F8CBAD","E06666"],XCN={FFFF00:"צהוב","26FF00":"ירוק זוהר","00FF00":"ירוק זוהר",FF0000:"אדום","7030A0":"סגול",C591ED:"סגול בהיר","4A86E8":"כחול","00B0F0":"תכלת","0070C0":"כחול כהה","2E75B6":"כחול כהה",BDD7EE:"תכלת בהיר","70AD47":"ירוק",C5E0B4:"ירוק בהיר","00B050":"ירוק כהה",FFC000:"כתום",F8CBAD:"אפרסק",E06666:"אדום בהיר","50F2AC":"ירוק מנטה","-":"בלי צבע"},xCn=h=>XCN[h]||"צבע "+h;
// הצבעים שבאמת בשימוש בלשונית קודם, ואחריהם הרגילים
const xPal=t=>{const n={};for(const r of X.rows.values())if(r.tab===t)for(const h of new Set(xFl(r)))if(h)n[h]=(n[h]||0)+1;return[...new Set([...Object.entries(n).filter(x=>x[1]>2).sort((a,b)=>b[1]-a[1]).map(x=>x[0]).slice(0,12),...XSTD])].slice(0,18);};
const xSw=(t,at,cur)=>`<span class="xsw" role="group" aria-label="צבעים">${["-",...xPal(t)].map(h=>`<button type="button" ${at}="${h}" aria-pressed="${cur===h}" title="${xCn(h)}" aria-label="${xCn(h)}" ${h==="-"?'class="no"':`style="background:#${h}"`}></button>`).join("")}</span>`;
// c ריק = כל השורה
async function xPaint(r,c,h){h=h==="-"?"":h;const n=Math.max((X.tabs[r.tab]||{cols:[]}).cols.length,1);let a=xFl(r).slice();if(c){const i=xCi(c);while(a.length<=i)a.push("");a[i]=h;}else a=Array(n).fill(h);return xSave(r,"#",xRle(a));}
function xColorBox(id){const r=X.rows.get(id);if(!r)return;mini(`<div class="shead"><h2>צבע השורה – ${esc(xNm(r))}</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint">הצבע חל על כל השורה, גם באקסל של דרור (בסבב הקרוב). לצביעה של תא אחד: לחיצה על התא ובחירת צבע מתחתיו.</p>${xSw(r.tab,"data-xpaint",xRc(r))}<label class="ck" style="margin-top:12px">צבע אחר <input type="color" id="xlCol" value="#${xRc(r)==="-"?"ffff00":xRc(r).toLowerCase()}"> <button class="btn sm" type="button" data-xpaint="*">לצבוע בצבע הזה</button></label><input type="hidden" id="xlCid" value="${esc(id)}">`,XTB.find(x=>x[0]===r.tab)[2]);}
const xNm=r=>xv(r,xNmC(r)),xTw=r=>{const c=xTwC(r);return c?xv(r,c):"";};
const xIso=s=>{s=String(s||"").trim();let m=/^(\d{4})-(\d\d)-(\d\d)/.exec(s);if(m)return m[0];m=/^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(s);return m&&+m[2]<13&&+m[1]<32?(m[3].length===2?"20"+m[3]:m[3])+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0"):"";};
const xShow=v=>{const m=/^(\d{4})-(\d\d)-(\d\d)$/.exec(v);return m?+m[3]+"."+ +m[2]+"."+m[1]:v;};
const xDays=s=>{const d=parseIso(xIso(s));return d?Math.round((d-parseIso(iso(new Date())))/864e5):null;};
const xPvN=s=>(String(s||"").match(/\b3\d{8}\b/)||[])[0]||"";
let xIx=null;const xIndex=()=>{if(xIx)return xIx;const pv={},nm={},p9={};for(const r of allRows){for(const n of String([r.pvRef,...(r.pvCandidates||[]).map(c=>c&&c.ref)].join(" ")).match(/\b3\d{8}\b/g)||[])(pv[n]=pv[n]||new Set()).add(r);const k=sqName(r.name);if(k)(nm[k]=nm[k]||[]).push(r);}
  for(const r of X.rows.values())if(r.tab==="p90"){const n=xPvN(xv(r,"C"));if(n)p9[n]=r;}return xIx={pv,nm,p9,kd:new Map()};};
const xPv2=r=>r.tab==="act"?xPvN(xv(r,"K")):r.tab==="meter"?xPvN(xCols(r).map(c=>xv(r,c)).join(" ")):r.tab==="home"?"":xPvN(xv(r,"C"));
function xFile(r){if(r.link==="-")return null;if(r.link)return allRows.find(x=>x.id===r.link)||null;{const so=(r.meta||{}).so,L=so?allRows.filter(x=>sosOf(x).includes(so)):[];if(L.length===1)return L[0];}const I=xIndex(),n=xPv2(r),a=n&&I.pv[n];if(a&&a.size===1)return[...a][0];const m=I.nm[sqName(xNm(r))]||[];return m.length===1?m[0]:null;}
function xInst2(r){const c=xFile(r),L=c?boardOf(c):[];if(L.length)return L[0];const q=sqName(xNm(r)),m=q?installs.filter(i=>sqName(i.name)===q):[];return m.length===1?m[0]:null;}
// תוקף ה-PV של מערכת: מהלשונית "90 יום" לפי מספר ההזמנה. מסונכרן = אין מה להתריע
function xEnd(r){if(/^(מחובר|מבוטלת|הסכם שירות)$/.test((r.meta||{}).st||""))return"";if(r.tab==="com")return xv(r,"I");if(r.tab==="p90")return /סונכרן|סנכרן|סונכר/.test(xv(r,"H"))&&!/לא מסונ/.test(xv(r,"H"))?"":xv(r,"G");const p=xIndex().p9[xPv2(r)];return p?xEnd(p):/סונכר/.test(xv(r,"I"))?"":xIso(xv(r,"I"));}
// "ערבות" בהערת הרישוי (גם עם תאריך) = יש ערבות בהזמנה. זה לא מועד חדש, והתוקף נקבע רק לפי "מועד סיום PV"
const xBond=r=>{const p=r.tab==="p90"?r:xIndex().p9[xPv2(r)];return !!p&&/ערבות/.test(xv(p,"H"));};
const xEndHtml=(v,r)=>{const d=xDays(v),g=r&&d!==null&&d<=90&&xBond(r)?'<small class="xg">יש ערבות</small>':"";return d===null?esc(xShow(v)):`<span class="${d<0?"r":d<=90?"o":""}">${esc(xShow(xIso(v)))}${d<0?"<small>עבר</small>":d<=90?`<small>עוד ${d} ימים</small>`:""}${g}</span>`;};
const xGap=r=>{const s=xv(r,"C"),i=xInst2(r);if(!i)return s==="בהתקנה"?"none":"";const b=i.status||"planned";if(s===XDONE)return b==="done"?"":"gap";return s==="בהתקנה"?(b==="inprogress"?"":"gap"):/טרום|חדשה/.test(s)&&(b==="inprogress"||b==="done")?"gap":"";};
// שורה שהועברה ל"חובר מונה" לא מוצגת ולא נספרת ב"התקנות פעילות"
const xMoved=r=>r.del&&r.del.to?r.del:null;
const XF={all:["הכול",()=>true],soon:["נגמר תוך 90 יום",r=>{const d=xDays(xEnd(r));return d!==null&&d>=0&&d<=90;}],past:["התוקף עבר",r=>{const d=xDays(xEnd(r));return d!==null&&d<0;}],need:["ערבות / טרפו / IEEE",r=>/ערבות|טרפו|IEEE/i.test(xv(r,"H"))],
  inst:["בהתקנה",r=>xv(r,"C")==="בהתקנה"],pre:["טרום התקנה",r=>/טרום/.test(xv(r,"C"))],fin:["הסתיימה, מחכה לחיבור מונה",r=>xv(r,"C")===XDONE],neu:["חדשה",r=>xv(r,"C")==="חדשה"],gap:["סטטוס שונה",r=>xGap(r)==="gap"],nob:["בהתקנה ולא בלוח",r=>xGap(r)==="none"],
  delay:["יש עיכוב",r=>!!xv(r,"D")],inc:["נדרשת הגדלה",r=>!!xv(r,"P")||/נדרש|ממתין/.test(xv(r,"K"))],notech:["חסר תיאום טכני",r=>!/אושר|בוצע|לא נדרש/.test(xv(r,"S"))||/לא אושר|לא בוצע/.test(xv(r,"S"))],nofile:["לא מזוהות",r=>!xFile(r)&&!(r.meta||{}).so],pcon:["מחובר בפריוריטי",r=>(r.meta||{}).st==="מחובר"],pcan:["מבוטלת בפריוריטי",r=>(r.meta||{}).st==="מבוטלת"],pend:["ממתין לאקסל",r=>!!(r.pend||r.added)],del:["סומן למחיקה",r=>!!r.del&&!r.del.to],moved:["הועברו לחובר מונה",r=>!!xMoved(r)]};
const XFT={p90:["soon","past","need","pcan","nofile","all"],act:["all","inst","fin","pcon","pcan","pre","neu","gap","nob","soon","past","nofile"],home:["all","delay","nofile"],com:["all","soon","inc","notech","pcon","pcan","nofile"],meter:["all","nofile"]};
const xRows2=t=>[...X.rows.values()].filter(r=>r.tab===t).sort((a,b)=>(a.added?1e9+a.added.at/1e3:a.pos||0)-(b.added?1e9+b.added.at/1e3:b.pos||0));
// ביתי / מסחרי: קודם מה שכתוב באקסל, אחר כך התיק או הלוח (חקלאי: לפי הגודל, כמו שדרור רושם; בלי גודל = מסחרי), ולבסוף לפי הגודל: עד 15 קו"ט AC או 25 קו"ט DC = ביתי
const XKT=["p90","act","meter"],xWord=s=>/^\s*ביתי/.test(s)?"ביתי":/^\s*(מסח|קרקע|חקלא)/.test(s)?"מסחרי":"",xMax=s=>{const n=(String(s||"").match(/\d+(\.\d+)?/g)||[]).map(Number).filter(v=>v<1e4);return n.length?Math.max(...n):0;};
const xKind0=r=>{const M=r.meta||{},b=xCols(r);
  const w=r.tab==="act"?xWord(xv(r,"T"))||xWord(xv(r,"G")):r.tab==="meter"?(M.sys?xWord(xv(r,M.sys)):"")||b.map(c=>xWord(xv(r,c))).find(Boolean)||"":"";if(w)return[w,"לפי האקסל"];
  const f=xFile(r),c=clsOf(f).v||(i=>i?siteOf(i).v:"")(r.tab==="meter"?null:xInst2(r));if(c&&c!=="חקלאי")return[c,"לפי התיק"];const D=c?["מסחרי","לפי התיק"]:["",""];
  const by=(n,m)=>n>0?[n<=m?"ביתי":"מסחרי","לפי הגודל: "+n+' קו"ט']:null,p=r.tab==="act"&&xIndex().p9[xPv2(r)];
  if(r.tab==="p90")return by(xMax(xv(r,"D")),15)||D;
  if(r.tab==="act")return by(xMax(xv(r,"L")),25)||by(xMax(p&&xv(p,"D")),15)||D;
  return by(Math.max(0,...b.map(c=>+(/(\d+(?:\.\d+)?)\s*kw/i.exec(xv(r,c))||[])[1]||0)),25)||D;};
const xKind=r=>{const m=xIndex().kd;let v=m.get(r.id);if(!v)m.set(r.id,v=xKind0(r));return v;},xKOk0=r=>!X.k||!XKT.includes(r.tab)||(xKind(r)[0]||"-")===X.k,xKOk=r=>xKOk0(r)&&(!X.c||xRc(r)===X.c);
const xLive=t=>{const L=xRows2(t).filter(r=>!xMoved(r));return t==="meter"?L.reverse():L;}; // ב"חובר מונה" האחרונות למעלה
const xHead=(t,k)=>k==="#"?"צבע השורה":k==="@board"?"בלוח שלנו":k==="@pv"?"תוקף PV":k==="@file"?"תיק / פריוריטי":k==="@add"?"":k==="@name"?"לקוח":k==="@sys"?"מערכת":k==="@mv"?"":k==="@rest"?"פרטים":((X.tabs[t]||{cols:[]}).cols.find(c=>c.k===k)||{}).l||k;
async function loadXl(){if(X.busy)return X.busy;return X.busy=(async()=>{try{const d=await HZ.xl.get(X.seq);if(!role)return;X.edit=!!d.edit&&W();for(const t of d.tabs)X.tabs[t.tab]=t;for(const r of d.rows){if(r.gone)X.rows.delete(r.id);else X.rows.set(r.id,r);}
    const ch=d.rows.length||d.tabs.length||!X.ok;X.seq=d.seq;X.ok=X.rows.size>0;if(ch){xIx=null;renderXl();}}catch(e){if(X.tab)toast("הטבלה לא התעדכנה. בדקו את החיבור");if(X.ok||!e||e.code!=="unavailable")logErr(why(e),"xl get");}finally{X.busy=null;}})();}
const xLoop=()=>{clearInterval(X.t);X.t=setInterval(()=>{if(X.tab&&!document.hidden&&!$("xlBox").querySelector(".xin"))loadXl();},45000);};
function setXl(t){X.tab=t;X.c="";X.q="";X.lim=60;X.sort=null;renderXl();if(t)loadXl();}
function renderXl(){const on=X.ok&&isOffice(),N=$("xlTabs"),B=$("xlBox");if(!on)X.tab="";N.hidden=!on;B.hidden=!X.tab;document.body.classList.toggle("xlon",!!X.tab);if(!on)return;
  const cnt={};for(const r of X.rows.values())if(!xMoved(r))cnt[r.tab]=(cnt[r.tab]||0)+1;
  N.innerHTML=[["","לוח ותיקים","#1b3a8a"],...XTB].map(([k,l,c])=>`<button type="button" role="tab" data-xtab="${k}" aria-selected="${X.tab===k}" style="--c:${c}">${l}${k?`<b>${cnt[k]||0}</b>`:""}</button>`).join("");
  if(!X.tab)return;if(B.dataset.t!==X.tab||!$("xlTable")){B.dataset.t=X.tab;B.innerHTML=`<div class="xfl" id="xlF"></div><div id="xlC"></div><div class="xw" id="xlTable"></div><div class="xbar" id="xlBar"></div>`;}
  B.style.setProperty("--c",XTB.find(x=>x[0]===X.tab)[2]);drawXl();}
function xList(){const f=(XF[X.f[X.tab]||"all"]||XF.all)[1],w=nq(X.q.trim()).split(/\s+/).filter(Boolean);const S=X.f[X.tab]==="moved"&&!w.length?xRows2(X.tab):xLive(X.tab);let L=S.filter(r=>xKOk(r)&&f(r));
  if(w.length)L=xLive(X.tab).filter(r=>{if(!xKOk(r))return false;const h=nq(xCols(r).map(c=>xv(r,c)).join(" "));return hasAll(h,w);});
  if(X.sort){const[c,d]=X.sort,g=r=>c==="@pv"?xIso(xEnd(r)):c==="@name"?xNm(r):c==="@board"?(xInst2(r)||{}).status||"":xIso(xv(r,c))||xv(r,c),num=s=>/^-?\d+(\.\d+)?$/.test(s);
    L=L.map(r=>[r,g(r)]).sort(([,a],[,b])=>!a-!b||d*(num(a)&&num(b)?a-b:String(a).localeCompare(String(b),"he"))).map(x=>x[0]);}return L;}
const xVs=(c,v)=>c==="#"?`<span class="xvs">${xFl({base:{"#":v||""}}).slice(0,34).map(h=>`<i style="background:${h?"#"+h:"transparent"}"></i>`).join("")||"בלי צבע"}</span>`:`"${esc(xShow(v||"")||"ריק")}"`;
const xBadge=(r,c)=>r.conf&&c in r.conf?'<em class="xcf">שונה גם באקסל</em>':r.pend&&r.pend[c]?`<em class="xpe" title="${esc(r.pend[c].by||"")} · ${fmtD(r.pend[c].at)}">⏳ ממתין לאקסל</em>`:"";
const xCell=(r,c,h)=>`<td ${X.edit?`class="xe" tabindex="0"`:""} data-xc="${c}"${xBg(r,c)}>${h===undefined?esc(xShow(xv(r,c))):h}${xBadge(r,c)}</td>`;
// באקסל נכתב "הסתיימה": את המילה הזו סופרת לשונית הסיכום של דרור
const XDONE="הסתיימה",xStL=s=>s===XDONE?"התקנה הסתיימה":s,XST={[XDONE]:"#16a34a","בהתקנה":"#eab308","טרום התקנה":"#2a8cf0","חדשה":"#64748b"},xSt=(l,c)=>`<span class="xst" style="--c:${c}">${esc(l)}</span>`;
function xTd(r,k){const t=r.tab;
  if(k==="@board"){const i=xInst2(r),g=xGap(r);return `<td${xBg(r,"@")}>${i?`<button type="button" class="xst" style="--c:${(ISC[i.status]||ISC.planned).c}" data-inst="${esc(i.id)}">${esc((ISC[i.status]||ISC.planned).l)}</button>${g?'<em class="xcf">סטטוס שונה</em>':""}`:xAdd(r)}</td>`;}
  if(k==="@add"){const i=xInst2(r);return `<td${xBg(r,"@")}>${i?`<button type="button" class="lnk" data-inst="${esc(i.id)}">✓ בלוח</button>`:xAdd(r)}</td>`;}
  if(k==="@pv")return `<td${xBg(r,"@")}>${xEndHtml(xEnd(r),r)}</td>`;
  if(k==="@file"){const c=xFile(r);const M=r.meta||{},pri=M.so?`<small class="${M.st==="מבוטלת"?"r":""}">${esc(M.so)} · ${esc(M.st||"")}${M.nm?" · לפי שם":""}</small>`:"";return `<td${xBg(r,"@")}>${c?`<button type="button" class="lnk" data-open="${esc(c.id)}">תיק</button>`:""}${pri}${c||M.so?"":X.edit?`<button type="button" class="btn sm" data-xlink="${esc(r.id)}">קישור לתיק</button>`:""}</td>`;}
  if(k==="@name"||k==="A"&&t!=="meter"){const c=xNmC(r),sub=[xTw(r),t==="act"?xv(r,"K"):t==="com"?xv(r,"C"):""].filter(Boolean).join(" · ");return `<td class="xn"${xBg(r,c)}><button type="button" class="xrow" data-xrow="${esc(r.id)}" title="כל הפרטים">⋯</button>${X.edit&&!r.del?`<button type="button" class="xrow xcb" data-xcolor="${esc(r.id)}" title="צביעת כל השורה" aria-label="צביעת כל השורה">🎨</button>`:""}<b>${esc(xNm(r)||"ללא שם")}</b>${xBadge(r,c)}${r.pend&&r.pend["#"]&&!r.added?'<em class="xpe">⏳ הצבע ממתין לאקסל</em>':""}<small>${XKT.includes(t)&&xKind(r)[0]?`<i class="xkt ${xKind(r)[0]==="ביתי"?"h":""}" title="${esc(xKind(r)[1])}">${xKind(r)[0]}</i> `:""}${esc(sub)}</small>${r.added?'<em class="xpe">⏳ שורה חדשה, ממתינה לאקסל</em>':""}${r.del&&!r.del.to?'<em class="xcf">סומן למחיקה</em>':""}</td>`;}
  if(k==="@mv"){const m=xMoved(r),n=m&&X.rows.get(m.to);return `<td${xBg(r,"@")}>${m?`<small>הועבר ${fmtD(m.at)}${m.by?" · "+esc(m.by):""}</small>${X.edit&&n&&n.added?`<button type="button" class="btn sm" data-xunmove="${esc(r.id)}">ביטול ההעברה</button>`:""}`:X.edit&&!r.added&&!r.del?`<button type="button" class="btn sm" data-xmove="${esc(r.id)}">חובר מונה ✓</button>`:""}</td>`;}
  if(k==="@sys"){const c=(r.meta||{}).sys;return c?xCell(r,c):`<td${xBg(r,"@")}></td>`;}
  if(k==="@rest"){const m=r.meta||{};return `<td class="xr"${xBg(r,"@")}>${esc(xCols(r).filter(c=>![m.name,m.town,m.sys].includes(c)).map(c=>xShow(xv(r,c))).filter(Boolean).join(" · "))}</td>`;}
  if(t==="act"&&k==="C")return xCell(r,k,xv(r,k)?xSt(xStL(xv(r,k)),XST[xv(r,k)]||"#64748b"):"");
  if(t==="p90"&&k==="G"||t==="com"&&k==="I")return xCell(r,k,xEnd(r)?xEndHtml(xv(r,k),r):undefined);
  return xCell(r,k);}
const xAdd=r=>W()?`<button type="button" class="btn sm ok" data-xboard="${esc(r.id)}">+ שיבוץ</button>`:'<span class="hint">אין בלוח</span>';
function drawXl(){const t=X.tab;if(!t||!$("xlTable"))return;const T=X.tabs[t]||{cols:[]},A0=xRows2(t),A=xLive(t),MV=A0.filter(xMoved).length;if(X.f[t]==="moved"&&!MV)X.f[t]="all";const cf=X.f[t]||"all",L=xList(),used=X.all?T.cols.filter(c=>c.l||A.some(r=>xv(r,c.k))).map(c=>c.k):XM[t];
  if(X.c&&!A.some(r=>xRc(r)===X.c))X.c="";const AK=A.filter(xKOk),CN={};for(const r of A)if(xKOk0(r)){const h=xRc(r);CN[h]=(CN[h]||0)+1;}const CL=Object.entries(CN).sort((a,b)=>b[1]-a[1]),KN=XKT.includes(t)?A.reduce((n,r)=>{const k=xKind(r)[0]||"-";n[k]=(n[k]||0)+1;return n;},{}):null;
  const F=XFT[t].concat(["pend","del"].filter(k=>A.some(XF[k][1])),MV?["moved"]:[]);
  if(document.activeElement!==$("xlQ"))$("xlF").innerHTML=(KN?`<span class="xk" role="group" aria-label="ביתי או מסחרי">${[["","כל הסוגים",A.length],["ביתי","ביתי",KN["ביתי"]||0],["מסחרי","מסחרי",KN["מסחרי"]||0],["-","לא ידוע",KN["-"]||0]].filter(x=>x[2]||x[0]===X.k).map(([k,l,n])=>`<button type="button" data-xk2="${k}" aria-pressed="${X.k===k}">${l}<b>${n}</b></button>`).join("")}</span>`:"")+(CL.length>1?`<span class="xk xcf2" role="group" aria-label="סינון לפי צבע">${CL.filter((x,i)=>i<9||x[0]===X.c).map(([h,n])=>`<button type="button" data-xcf="${h}" aria-pressed="${X.c===h}" title="${xCn(h)}"><i class="${h==="-"?"no":""}" style="${h==="-"?"":"background:#"+h}"></i><b>${n}</b></button>`).join("")}</span>`:"")+F.map(k=>`<button type="button" class="${k==="gap"||k==="past"?"r":k==="soon"?"o":""}" data-xf="${k}" aria-pressed="${!X.q&&cf===k}">${XF[k][0]}<b>${k==="moved"?MV:AK.filter(XF[k][1]).length}</b></button>`).join("")+`<input id="xlQ" type="search" placeholder="חיפוש בלשונית" aria-label="חיפוש בלשונית" value="${esc(X.q)}">`;
  const CF=A.filter(r=>r.conf);$("xlC").innerHTML=CF.slice(0,20).map(r=>Object.keys(r.conf).map(c=>`<div class="xconf"><span><b>${esc(xNm(r))}</b> · ${esc(xHead(t,c))}: שונה גם באקסל. כאן ${xVs(c,xv(r,c))}, באקסל ${xVs(c,r.conf[c])}</span>${X.edit?`<button type="button" class="btn sm ok" data-xsolve="1" data-id="${esc(r.id)}" data-c="${c}">להשאיר את שלנו</button><button type="button" class="btn sm" data-xsolve="" data-id="${esc(r.id)}" data-c="${c}">לקחת מהאקסל</button>`:""}</div>`).join("")).join("");
  $("xlTable").innerHTML=L.length?`<table class="xt"><thead><tr>${used.map(k=>{const s=X.sort&&X.sort[0]===k;return `<th>${k==="@file"||k==="@add"||k==="@rest"||k==="@sys"||k==="@mv"?esc(xHead(t,k)):`<button type="button" data-xsort="${k}">${esc(xHead(t,k))}${s?X.sort[1]>0?" ▲":" ▼":""}</button>`}</th>`;}).join("")}</tr></thead><tbody>${L.slice(0,X.lim).map(r=>`<tr data-xid="${esc(r.id)}" class="${r.del&&!r.del.to?"xd":""}">${used.map(k=>X.all?(k===xNmC(r)?xCell(r,k,`<b>${esc(xNm(r))}</b>`):xCell(r,k)):xTd(r,k)).join("")}</tr>`).join("")}</tbody></table>${L.length>X.lim?`<button type="button" class="btn" data-xmore style="width:100%;margin-top:8px">עוד ${L.length-X.lim} שורות</button>`:""}`:'<div class="empty">אין שורות שמתאימות לסינון.</div>';
  $("xlBar").innerHTML=(X.edit?`<button type="button" class="btn sm ok" data-xnew>+ שורה חדשה</button><button type="button" class="btn sm" data-xundo ${X.undo.length?"":"disabled"}>↶ ביטול שינוי אחרון</button>`:"")+`<button type="button" class="btn sm" data-xlog>לוג שינויים</button>${xBtn("tab","ייצוא לאקסל")}<button type="button" class="btn sm" data-xall aria-pressed="${X.all}">${X.all?"עמודות עיקריות":"כל העמודות"}</button><span class="hint">${L.length} שורות · נקרא מהאקסל ${T.at?fmtD(Date.parse(T.at))+" "+new Date(T.at).toTimeString().slice(0,5):""}${X.edit?" · לחיצה על תא פותחת אותו לעריכה":" · צפייה בלבד"}</span>`;}
const xNorm=(t,c,v)=>{v=String(v).trim();if(t==="act"&&c==="C"&&/^(ה?התקנה )?הסתיימה$/.test(v))return XDONE;return /מועד|תאריך|תום|סיום/.test(xHead(t,c))&&xIso(v)||v;};
// שמירת תא: מיד במסך, ואם השרת סירב – חוזר לערך הקודם
async function xSave(r,c,val,noUndo){const was=xv(r,c),v=xNorm(r.tab,c,val);if(v===was)return true;const old=r.pend?{...r.pend}:undefined,b=(r.base||{})[c]||"";
  const p={...(r.pend||{})};if(v===b&&!r.added)delete p[c];else p[c]={v,was:b,by:myNm,at:now()};r.pend=Object.keys(p).length?p:undefined;xIx=null;drawXl();
  try{await HZ.xl.edit(r.id,c,was,v);if(!noUndo)X.undo.push({id:r.id,c,from:v,to:was});if(!noUndo&&r.tab==="act"&&c==="C"&&v===XDONE)await xBoardDone(xInst2(r),'סומן "התקנה הסתיימה" בהתקנות פעילות');await loadXl();drawXl();return true;}
  catch(e){r.pend=old;xIx=null;drawXl();if(e&&e.code==="conflict"){toast("מישהו שינה את התא הזה עכשיו. הערך המעודכן מוצג, אפשר לנסות שוב");loadXl();}else{logErr(why(e),"xl save");toast(e&&e.code==="permission_denied"?"אין הרשאה לערוך את הטבלה":"השינוי לא נשמר. בדקו את החיבור ונסו שוב");}return false;}}
function xOpts(t,c){const n={};for(const r of X.rows.values())if(r.tab===t){const v=xv(r,c);if(v&&v.length<=40&&!xIso(v))n[v]=(n[v]||0)+1;}const L=Object.entries(n).sort((a,b)=>b[1]-a[1]).filter(x=>x[1]>1).slice(0,12).map(x=>x[0]);return L;}
function xEdit(td){const tr=td.closest("[data-xid]"),r=X.rows.get(tr.dataset.xid),c=td.dataset.xc;if(!r||!X.edit||td.querySelector(".xin"))return;const v=xShow(xv(r,c)),long=v.length>40||/מטלות|הערות/.test(xHead(r.tab,c)),o=long?[]:r.tab==="act"&&c==="C"?["חדשה","טרום התקנה","בהתקנה",XDONE,...xOpts(r.tab,c).filter(x=>!["חדשה","טרום התקנה","בהתקנה",XDONE].includes(x))]:xOpts(r.tab,c);
  td.innerHTML=(long?`<textarea class="xin" rows="3" maxlength="2000">${esc(v)}</textarea>`:`<input class="xin" maxlength="2000" value="${esc(v)}">`)+(o.length?`<div class="xop">${o.map(x=>`<button type="button" data-xpick="${esc(x)}">${esc(r.tab==="act"&&c==="C"?xStL(x):x)}</button>`).join("")}</div>`:"")+xSw(r.tab,"data-xcp",xFl(r)[xCi(c)]||"-");
  const i=td.querySelector(".xin");let done=false;const end=s=>{if(done)return;done=true;const val=i.value;if(s&&val.trim()!==v)xSave(r,c,val);else drawXl();};
  i.focus();if(i.select)i.select();i.addEventListener("keydown",e=>{if(e.key==="Escape"){e.stopPropagation();end(false);}else if(e.key==="Enter"&&!(long&&e.shiftKey)){e.preventDefault();end(true);}});i.addEventListener("blur",()=>setTimeout(()=>end(true),120));
  td.querySelectorAll("[data-xcp]").forEach(b=>b.addEventListener("pointerdown",e=>{e.preventDefault();if(done)return;done=true;const val=i.value;(async()=>{if(val.trim()!==v&&!await xSave(r,c,val))return;await xPaint(X.rows.get(r.id)||r,c,b.dataset.xcp);})();}));
  td.querySelectorAll("[data-xpick]").forEach(b=>b.addEventListener("pointerdown",e=>{e.preventDefault();i.value=b.dataset.xpick;end(true);}));}
// כל הפרטים של שורה (או שורה חדשה)
function xForm(t,r){const T=X.tabs[t]||{cols:[]},mv=r&&xMoved(r),E=X.edit&&!(r&&r.del),C=T.cols.filter(c=>c.l||r&&xv(r,c.k)),f=r&&xFile(r),R=E?"":"readonly";
  mini(`<div class="shead"><h2>${r?esc(xNm(r)||"ללא שם"):"שורה חדשה – "+esc(T.title||"")}</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  ${r?`<div class="linkrow">${f?`<button class="btn sm" type="button" data-open="${esc(f.id)}" data-closemini>תיק: ${esc(f.name||"")}</button>`:(r.meta||{}).so?"":'<span class="tag miss">לא מזוהה בפריוריטי ובתיקים</span>'}${(r.meta||{}).so?`<span class="tag">בפריוריטי: ${esc(r.meta.so)} · ${esc(r.meta.st||"")}${r.meta.nm?" (זוהה לפי שם)":""}</span>`:""}${E?`<button class="btn sm" type="button" data-xlink="${esc(r.id)}">${f?"החלפת הקישור":"קישור לתיק"}</button>`:""}</div>`:""}
  ${mv?`<p class="tag ok" style="display:inline-block">הועבר ל"חובר מונה" ${fmtD(mv.at)}</p>`:""}
  ${t==="meter"?'<p class="hint">בלשונית הזו השורות באקסל לא כתובות כולן לפי אותן כותרות. השם שליד כל שדה הוא כותרת העמודה באקסל.</p>':""}
  <div class="grid" id="xlForm">${C.map(c=>{const v=r?xShow(xv(r,c.k)):"",lg=v.length>40||/מטלות|הערות/.test(c.l);return `<label class="f ${lg?"full":""}">${esc(c.l||"עמודה "+c.k)}${lg?`<textarea data-xk="${c.k}" maxlength="2000" ${R}>${esc(v)}</textarea>`:`<input data-xk="${c.k}" maxlength="2000" value="${esc(v)}" ${R}>`}</label>`;}).join("")}</div>
  <p class="hint" id="xlMsg" role="status"></p><div class="actions">${t==="act"&&r&&E&&!r.added?`<button class="btn sm" type="button" data-xmove="${esc(r.id)}">חובר מונה ✓</button>`:""}${r&&X.edit&&!mv?`<button class="btn sm danger" type="button" data-xdel="${esc(r.id)}" data-on="${r.del?"":1}">${r.del?"ביטול הסימון למחיקה":r.added?"מחיקת השורה":"סימון למחיקה"}</button>`:"<span></span>"}${E?`<button class="btn primary" type="button" data-xform="${r?esc(r.id):""}" data-t="${t}">שמירה</button>`:""}</div>`,XTB.find(x=>x[0]===t)[2]);$("miniSheet").classList.remove("narrow");}
async function xFormSave(b){const id=b.dataset.xform,t=b.dataset.t,F=[...$("xlForm").querySelectorAll("[data-xk]")],m=$("xlMsg");b.disabled=true;m.textContent="שומר…";
  if(!id){const v={};F.forEach(e=>{const x=xNorm(t,e.dataset.xk,e.value);if(x)v[e.dataset.xk]=x;});if(!v.A&&t!=="meter"){m.textContent="צריך למלא שם לקוח";b.disabled=false;return;}
    try{await HZ.xl.add(t,v);closeMini();X.f[t]="all";await loadXl();toast("השורה נוספה. תיכתב לאקסל בסבב הקרוב",true);}catch(e){logErr(why(e),"xl add");m.textContent="השורה לא נשמרה. נסו שוב";b.disabled=false;}return;}
  const r=X.rows.get(id);for(const e of F){if(!X.rows.has(id))break;const k=e.dataset.xk;if(e.value.trim()!==xShow(xv(X.rows.get(id),k))&&!await xSave(X.rows.get(id)||r,k,e.value)){m.textContent="חלק מהשדות לא נשמרו. נסו שוב";b.disabled=false;return;}}closeMini();}
function xLinkBox(id,q){const r=X.rows.get(id);if(!r)return;mini(`<div class="shead"><h2>קישור לתיק – ${esc(xNm(r))}</h2><button class="btn sm" type="button" data-closemini>✕</button></div><p class="hint">${esc([xTw(r),xPv2(r)].filter(Boolean).join(" · "))}</p><label class="f">חיפוש תיק<input id="xlLq" value="${esc(q===undefined?xNm(r).split(/\s+/).slice(0,2).join(" "):q)}"></label><div id="xlLr"></div><div class="actions"><button class="btn sm" type="button" data-xl2="-" data-id="${esc(id)}">אין לו תיק</button><span></span></div>`);
  const d=()=>{const w=nq($("xlLq").value.trim()).split(/\s+/).filter(Boolean),L=w.length?rows.filter(x=>hasAll(hayClient(x),w)).slice(0,12):[];$("xlLr").innerHTML=L.map(x=>`<div class="cand"><span><b>${esc(x.name)}</b> · ${esc(x.address||"")}${x.soNumber?" · "+esc(x.soNumber):""}</span><button class="btn sm ok" type="button" data-xl2="${esc(x.id)}" data-id="${esc(id)}">זה התיק</button></div>`).join("")||'<p class="hint">לא נמצא תיק. אפשר לחפש לפי שם, יישוב או מספר.</p>';};$("xlLq").oninput=d;d();}
// חובר מונה: השורה עוברת כמו שהיא ללשונית "חובר מונה". התקנה בלוח שעוד לא הסתיימה – אפשר לסיים אותה באותה לחיצה
function xMoveBox(id){const r=X.rows.get(id);if(!r)return;const i=xInst2(r),open=i&&i.status!=="done",cf=!!r.conf;mini(`<div class="shead"><h2>חובר מונה – ${esc(xNm(r))}</h2><button class="btn sm" type="button" data-closemini>✕</button></div>
  <p>${esc([xTw(r),xPv2(r)].filter(Boolean).join(" · "))}</p>${cf?'<p class="tag miss">יש בשורה תא ששונה גם באקסל. צריך להכריע בו לפני ההעברה.</p>':`<p>השורה תעבור מ"התקנות פעילות" ל"חובר מונה" עם כל הפרטים שלה. לאקסל זה ייכתב בסבב הקרוב, ועד אז אפשר לבטל.</p>${open?`<label class="ck"><input type="checkbox" id="xmDone" checked> לסמן גם בלוח ההתקנות "התקנה הסתיימה" (עכשיו: ${esc((ISC[i.status]||ISC.planned).l)})</label>`:""}`}
  <p class="hint" id="xmMsg" role="status"></p><div class="actions"><button class="btn" type="button" data-closemini>ביטול</button>${cf?"":`<button class="btn primary" type="button" data-xmoveok="${esc(id)}" data-i="${open?esc(i.id):""}">העברה לחובר מונה</button>`}</div>`,"#1f77b4");}
// "התקנה הסתיימה" נרשם גם בלוח ההתקנות, אם ההתקנה שם עוד פתוחה
async function xBoardDone(i,text,quiet){if(!i||i.status==="done")return true;try{await HZ.batch([{op:"update",path:"installs/"+i.id,data:{status:"done",updatedAt:now(),updatedBy:me&&me.id||null}},{op:"append",path:"installs/"+i.id,data:{log:[{at:now(),by:myNm||"",text}]}}]);if(!quiet)toast("עודכן גם בלוח ההתקנות: התקנה הסתיימה",true);return true;}catch(e){logErr(why(e),"xl board done");if(!quiet)toast("הסטטוס נשמר, אבל בלוח ההתקנות הוא לא עודכן");return false;}}
async function xMoveDo(b){const id=b.dataset.xmoveok,c=$("xmDone"),i=c&&c.checked&&installs.find(x=>x.id===b.dataset.i),r=X.rows.get(id),n=r?xNm(r):"";b.disabled=true;$("xmMsg").textContent="מעביר…";
  try{await HZ.xl.move(id);}catch(e){logErr(why(e),"xl move");b.disabled=false;$("xmMsg").textContent="ההעברה לא נשמרה. נסו שוב";loadXl();return;}
  const ok=!i||await xBoardDone(i,'חובר מונה: סומן "התקנה הסתיימה"',true);
  closeMini();await loadXl();toast(ok?`${n} הועבר לחובר מונה`:`${n} הועבר, אבל הסטטוס בלוח ההתקנות לא עודכן`,ok);}
async function xHist(){const t=X.tab;mini(`<div class="shead"><h2>לוג שינויים – ${esc((X.tabs[t]||{}).title||"")}</h2><button class="btn sm" type="button" data-closemini>✕</button></div><div id="xlH">טוען…</div>`);$("miniSheet").classList.remove("narrow");const K={edit:"שינוי",excel:"שונה באקסל",add:"שורה חדשה",del:"סימון למחיקה",undel:"ביטול מחיקה",move:"הועבר לחובר מונה",moved:"התקבל מהתקנות פעילות",unmove:"ביטול ההעברה",solve:"הכרעה"};
  try{const L=await HZ.xl.history(t);if($("xlH"))$("xlH").innerHTML=L.length?L.map(x=>{const r=X.rows.get(x.row_id);return `<div class="xlg"><b>${esc(r?xNm(r):"שורה שהוסרה")}</b> · ${esc(x.name||"")} · ${fmtD(Date.parse(x.at))} ${new Date(x.at).toTimeString().slice(0,5)}<br>${esc(K[x.kind]||x.kind)}${x.col?` · ${esc(xHead(t,x.col))}: ${x.col==="#"?xVs("#",x.old)+" ← "+xVs("#",x.new):`<s>${esc(xShow(x.old||"")||"ריק")}</s> ← <b>${esc(xShow(x.new||"")||"ריק")}</b>`}`:""}</div>`;}).join(""):'<p class="hint">אין שינויים עדיין.</p>';}catch(e){logErr(why(e),"xl log");if($("xlH"))$("xlH").textContent="לא ניתן לטעון כרגע";}}
// מה שדרור רשם על המערכת, בתוך חלון ההתקנה
function xlInstBox(i,cl){if(!X.ok||!isOffice())return"";const L=[...X.rows.values()].filter(r=>r.tab==="act"&&!xMoved(r)&&(cl?xFile(r)===cl:sqName(xNm(r))===sqName(i.name)&&sqName(i.name)));if(L.length!==1)return"";const r=L[0],e=xEnd(r),d=xDays(e),S=["C","U","W","D","AB","M","E","F"].filter(c=>xv(r,c));
  return `<section class="blk"><h3>מהאקסל של דרור <button class="btn sm" type="button" data-xrow="${esc(r.id)}">כל הפרטים</button></h3>${d!==null&&d<=90?`<p class="tag miss" style="display:inline-block;margin:0 0 8px">תוקף ה־PV ${d<0?"עבר":"נגמר בעוד "+d+" ימים"} (${esc(xShow(xIso(e)))})</p>`:""}<div class="xkv">${S.map(c=>`<div ${/מטלות|הערות/.test(xHead("act",c))?'class="w"':""}><small>${esc(xHead("act",c))}</small>${esc(xShow(xv(r,c)))}</div>`).join("")}</div></section>`;}
document.addEventListener("click",async e=>{const t=e.target,g=s=>t.closest(s);let b;
  if((b=g("[data-xtab]"))){setXl(b.dataset.xtab);return;}
  if(X.tab&&(g("[data-stage]")||g("[data-qhit]")&&!g("[data-open],[data-inst]"))){setXl("");return;}
  if((b=g("[data-xcf]"))){X.c=X.c===b.dataset.xcf?"":b.dataset.xcf;X.lim=60;drawXl();return;}
  if((b=g("[data-xcolor]"))){xColorBox(b.dataset.xcolor);return;}
  if((b=g("[data-xpaint]"))){const r=X.rows.get($("xlCid").value),h=b.dataset.xpaint==="*"?$("xlCol").value.slice(1).toUpperCase():b.dataset.xpaint;closeMini();if(r)xPaint(r,"",h);return;}
  if((b=g("[data-xk2]"))){X.k=b.dataset.xk2;X.lim=60;drawXl();return;}
  if((b=g("[data-xf]"))){X.f[X.tab]=b.dataset.xf;X.q="";X.lim=60;drawXl();return;}
  if((b=g("[data-xsort]"))){const k=b.dataset.xsort;X.sort=X.sort&&X.sort[0]===k?(X.sort[1]>0?[k,-1]:null):[k,1];drawXl();return;}
  if(g("[data-xmore]")){X.lim+=200;drawXl();return;}
  if(g("[data-xall]")){X.all=!X.all;X.sort=null;drawXl();return;}
  if((b=g("[data-xsolve]"))){b.disabled=true;try{await HZ.xl.solve(b.dataset.id,b.dataset.c,!!b.dataset.xsolve);await loadXl();}catch(x){logErr(why(x),"xl solve");toast("הבחירה לא נשמרה, נסו שוב");b.disabled=false;}return;}
  if((b=g("[data-xrow]"))){const r=X.rows.get(b.dataset.xrow);if(r)xForm(r.tab,r);return;}
  if((b=g("[data-xmove]"))){xMoveBox(b.dataset.xmove);return;}
  if((b=g("[data-xmoveok]"))){xMoveDo(b);return;}
  if((b=g("[data-xunmove]"))){b.disabled=true;try{await HZ.xl.unmove(b.dataset.xunmove);await loadXl();}catch(x){logErr(why(x),"xl unmove");toast(x&&x.code==="conflict"?"כבר נכתב לאקסל, אי אפשר לבטל מכאן":"הביטול לא נשמר, נסו שוב");loadXl();}return;}
  if(g("[data-xnew]")){xForm(X.tab,null);return;}
  if((b=g("[data-xform]"))){xFormSave(b);return;}
  if(g("[data-xlog]")){xHist();return;}
  if((b=g("[data-xundo]"))){const u=X.undo.pop(),r=u&&X.rows.get(u.id);b.disabled=true;if(r&&xv(r,u.c)===u.from)await xSave(r,u.c,u.to,true);else toast("אין מה לבטל, התא השתנה מאז");drawXl();return;}
  if((b=g("[data-xlink]"))){xLinkBox(b.dataset.xlink);return;}
  if((b=g("[data-xl2]"))){b.disabled=true;try{await HZ.xl.link(b.dataset.id,b.dataset.xl2);closeMini();await loadXl();}catch(x){logErr(why(x),"xl link");b.disabled=false;toast("הקישור לא נשמר, נסו שוב");}return;}
  if((b=g("[data-xdel]"))){if(b.dataset.on&&!b.dataset.sure){b.dataset.sure=1;b.textContent=X.rows.get(b.dataset.xdel)?.added?"כן, למחוק":"כן, לסמן (האקסל לא נמחק)";return;}b.disabled=true;try{await HZ.xl.del(b.dataset.xdel,!!b.dataset.on);closeMini();await loadXl();}catch(x){logErr(why(x),"xl del");b.disabled=false;toast("לא נשמר, נסו שוב");}return;}
  if((b=g("[data-xboard]"))){const r=X.rows.get(b.dataset.xboard);if(!r)return;const c=xFile(r),a=r.tab==="act";showInstall(null,{name:c&&c.name||xNm(r),clientId:c?c.id:"",kw:a?xv(r,"L"):r.tab==="com"?xv(r,"E"):"",inverter:a?xv(r,"M"):r.tab==="com"?xv(r,"L"):"",panel:a?[xv(r,"R"),xv(r,"S")].filter(Boolean).join(" "):"",installer:a?xv(r,"V"):"",status:a&&xv(r,"C")==="בהתקנה"?"inprogress":"planned",month:ym(new Date())});return;}
  if((b=g("#xlTable td[data-xc]"))&&!g("button,.xin,.xop"))xEdit(b);
});
document.addEventListener("keydown",e=>{if((e.key==="Enter"||e.key==="F2")&&e.target.matches&&e.target.matches("#xlTable td.xe")){e.preventDefault();xEdit(e.target);}});
document.addEventListener("input",e=>{if(e.target.id==="xlQ"){X.q=e.target.value;X.lim=60;drawXl();}});

/* ---------- start ---------- */
async function start(){
  if("serviceWorker"in navigator){const sw=navigator.serviceWorker;let had=!!sw.controller,seen=Date.now();
    sw.addEventListener("controllerchange",()=>{if(had)freshen();had=true;});
    sw.register("sw.js",{updateViaCache:"none"}).then(g=>document.addEventListener("visibilitychange",()=>{if(!document.hidden&&Date.now()-seen>1800000){seen=Date.now();g.update().catch(()=>{});}})).catch(()=>{});}
  let ses=false;try{ses=await HZ.hasSession();}catch(_){}
  if(!ses){gate("login");return;}
  const bx=HZ.bio.get();if(bx){if(bx.uid===await HZ.sessionUser()){gate("bio");bioEnter(true);return;}HZ.bio.off();}
  await enter();
}
let bioBusy=false;
async function bioEnter(auto){if(bioBusy)return;bioBusy=true;let ok=false;
  try{ok=await HZ.bio.check();}catch(_){}bioBusy=false;
  if(ok)await enter();else if($("gBioMsg")&&!auto)$("gBioMsg").textContent="הזיהוי לא הצליח. אפשר לנסות שוב או להיכנס עם סיסמה.";}
async function enter(){
  gate("check");let u=null;const first=HZ.prefetch(),names=HZ.names().catch(()=>({}));
  try{u=await HZ.me();}catch(e){gate(navigator.onLine===false?"offline":"err");return;}
  if(!u||!u.active){await HZ.signOut();gate(u?"blocked":"none");return;}
  if(u.must_change){me={id:u.id};myNm=u.name;gate("newpw");return;}
  db=HZ.db;db.batch=ops=>HZ.batch(ops);assets=HZ.assets;role=u.role;acc={contractor:u.contractor};me={id:u.id,login:u.login};myNm=u.name;canWrite=role!=="viewer";
  let nm={};if(officeRole())nm=await names;nm[me.id]=myNm;
  window.__user={profiles:async ids=>Object.fromEntries(ids.map(i=>[i,{name:nm[i]||""}]))};
  begin();HZ.push.renew().catch(()=>{}).then(pushState).catch(()=>{});setTimeout(offerDevice,1500);
}
if("serviceWorker"in navigator)navigator.serviceWorker.addEventListener("message",e=>{if(e.data&&e.data.open)openWhenLoaded(e.data.open);});
// a new version arrived: move to it now if nothing is open or being typed, otherwise at the next opening
function freshen(){let last=0;try{last=+sessionStorage.getItem("hz_fresh")||0;}catch(_){}
  if(Date.now()-last<600000||openId||wantOpen||[...document.querySelectorAll("input:not([type=file]),textarea")].some(x=>x.value&&x.type!=="checkbox"&&x.type!=="radio")||document.querySelector("#miniDlg:not([hidden])"))return;
  try{sessionStorage.setItem("hz_fresh",Date.now());}catch(_){return;}location.reload();}
let wantOpen=new URLSearchParams(location.search).get("c");if(wantOpen)history.replaceState(null,"",location.pathname);
// "i:<id>" בהתראה = התקנה בלוח, ולא תיק
function openInst(){if(!wantOpen||!wantOpen.startsWith("i:"))return false;const id=wantOpen.slice(2);if(isOffice()&&installs.some(x=>x.id===id)){wantOpen=null;closeFile();showInstall(id);}return true;}
function openWhenLoaded(id){wantOpen=id;if(role)HZ.pull().catch(()=>{}).then(()=>{if(openInst())return;if(wantOpen&&rows.some(r=>r.id===wantOpen)){closeMini();openFile(wantOpen);}wantOpen=null;});}
function end(){PST="";nSeen=null;$("pushBtn").hidden=$("instRow").hidden=true;subs.forEach(f=>{try{f();}catch(_){}});subs=[];allRows=[];rows=[];inbox=[];notifs=[];installs=[];instAll=[];clearInterval(X.t);X.seq=0;X.ok=false;X.tab="";X.edit=false;X.rows.clear();X.tabs={};X.undo=[];renderXl();closeFile();closeMini();closeDoc();$("pv").hidden=true;$("list").innerHTML="";}
function gate(st,msg){
  document.body.classList.add("locked");
  const T={check:"טוען…",blocked:"המשתמש הזה מוקפא. לבירור אפשר לפנות לנדב.",none:"למשתמש הזה אין הרשאה לאפליקציה. לבירור אפשר לפנות לנדב.",err:"לא ניתן להתחבר לשרת כרגע.",offline:"אין חיבור לאינטרנט."};
  const pw=pwField,bx=HZ.bio.get();
  $("gateBox").innerHTML=st==="login"||st==="blocked"||st==="none"?`<h2>כניסה למערכת</h2>${T[st]?`<p role="alert" style="color:var(--bad)">${T[st]}</p>`:""}<form id="gForm"><label class="f" style="margin-bottom:10px">שם משתמש או מייל<input id="gLogin" dir="ltr" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></label>${pw("gPw","סיסמה","current-password")}<p class="hint" id="gMsg" role="alert" style="color:var(--bad)">${esc(msg||"")}</p><button class="btn primary" style="width:100%" id="gGo">כניסה</button></form><p class="hint" style="margin:12px 0 0">שכחתם סיסמה? נדב יכול להגדיר לכם חדשה.</p>${standalone?"":installHtml()}`
   :st==="bio"?`<h2>שלום ${esc(bx?bx.name:"")}</h2><button class="btn primary" style="width:100%;min-height:56px" type="button" id="gBio">כניסה עם טביעת אצבע או זיהוי פנים</button><p class="hint" id="gBioMsg" role="alert" style="color:var(--bad)"></p><button class="btn" style="width:100%" type="button" id="gPwd">כניסה עם סיסמה</button>${standalone?"":installHtml()}`
   :st==="newpw"?`<h2>שלום ${esc(myNm)}</h2><p>זו הכניסה הראשונה. בחרו סיסמה משלכם.</p><form id="nForm">${pw("gnPw","סיסמה חדשה (8 תווים ומעלה)","new-password")}${pw("gnPw2","שוב, לאימות","new-password")}<p class="hint" id="gnMsg" role="alert"></p><button class="btn primary" style="width:100%">שמירה וכניסה</button></form>`
   :`<h2 dir="ltr" style="text-align:center">RayOps</h2><p class="hint" style="text-align:center;margin-top:-6px">תפעול · הצבות · סטטוס</p><p role="status">${T[st]}</p>${st==="err"||st==="offline"?'<button class="btn primary" type="button" data-reload>ניסיון נוסף</button>':""}`;
}
$("gateBox").addEventListener("click",e=>{if(e.target.closest("[data-reload]"))location.reload();if(e.target.id==="gBio")bioEnter(false);if(e.target.id==="gPwd")gate("login");});
$("gateBox").addEventListener("submit",async e=>{e.preventDefault();
  if(e.target.id==="nForm"){if(await saveMyPassword("gn"))await enter();return;}
  const l=$("gLogin").value.trim(),p=$("gPw").value;if(!l||!p){$("gMsg").textContent="להזין שם משתמש וסיסמה";return;}
  $("gGo").disabled=true;$("gMsg").textContent="";const er=await HZ.signIn(l,p);
  if(er){$("gGo").disabled=false;$("gMsg").textContent=er.status===400||/invalid/i.test(er.message)?"שם המשתמש או הסיסמה לא נכונים":er.status===429?"יותר מדי ניסיונות. להמתין דקה ולנסות שוב":"לא ניתן להתחבר לשרת כרגע. בדקו את החיבור";$("gPw").select();return;}
  await enter();});
function begin(){
  document.body.classList.remove("locked");
  if(!officeRole())panel="field";else if(panel!=="field"&&panel!=="office")panel="office";
  stageF="all";$("loadNote").hidden=false;$("loadNote").textContent="טוען את התיקים…";fdLoad();
  $("roNote").hidden=canWrite!==false;renderAll();
  const all=s=>s.docs.map(x=>({id:x.id,...x.data(),_v:x.version})),on=(q,f)=>subs.push(q.onSnapshot(f));
  on(db.collection("clients").orderBy("order"),s=>{allRows=all(s).map(pvFix);rows=allRows.filter(r=>!r.removedAt);$("loadNote").hidden=true;renderSoon("clients");if(wantOpen&&rows.some(r=>r.id===wantOpen)){const w=wantOpen;wantOpen=null;openFile(w);}autoMatch();setTimeout(()=>{merkazQueue();constructorQueue();fdRetry();},2500);});
  if(officeRole()){
    on(db.doc("settings/main"),s=>{settings=s.exists?{...s.data()}:{};renderPipe();});
    on(db.doc("settings/priSync"),s=>{priSync=s.exists?{...s.data()}:{};});
    on(db.doc("settings/priClose"),s=>{priClose=s.exists?{...s.data()}:{};if(isOffice())renderClose();});
    on(db.collection("pvInbox"),s=>{inbox=all(s);renderSoon("inbox");autoMatch();});
    setTimeout(()=>{if(role)loadXl();},3000);xLoop();
    on(db.collection("notifications"),s=>{notifs=all(s);renderSoon("notifs");openPush();});
    // dupOf: אותה התקנה רשומה פעמיים באקסל של דרור. השורה נשארת בנתונים (אחרת הסנכרון ייצור אותה שוב) ולא מוצגת
    on(db.collection("installs"),s=>{instAll=all(s);installs=instAll.filter(i=>!i.dupOf);renderSoon("installs");openInst();});
  }
  HZ.start(async pw=>{end();await HZ.signOut();role=null;gate(pw?"login":"blocked",pw?"הוגדרה לכם סיסמה חדשה. להיכנס איתה.":"");}).catch(()=>{$("loadNote").textContent="הנתונים לא נטענו. בדקו את החיבור לאינטרנט – המערכת תנסה שוב לבד.";});
}
/* ---------- חזרה לראש הדף ---------- */
const topBox=()=>["pv"].some(x=>$(x)&&!$(x).hidden)?null:["docDlg","miniDlg","fileDlg"].map(x=>$(x)).find(x=>x&&!x.hidden)?.querySelector(".sheet")||document.scrollingElement;
let topT=0;const drawTop=()=>{topT=0;const x=topBox();$("topBtn").hidden=!role||!x||x.scrollTop<innerHeight*.9;};
document.addEventListener("scroll",()=>{if(!topT)topT=requestAnimationFrame(drawTop);},{capture:true,passive:true});
new MutationObserver(()=>{if(!topT)topT=requestAnimationFrame(drawTop);}).observe(document.body,{subtree:true,attributes:true,attributeFilter:["hidden"]});
$("topBtn").addEventListener("click",()=>{const x=topBox();if(x)x.scrollTo({top:0,behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});});
start();
}
