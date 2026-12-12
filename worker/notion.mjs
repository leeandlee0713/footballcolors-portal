import {passkeyPage,issueChallenge,verifyOwner} from "./passkey.mjs";
// Football Colors | private Notion bridge. Bundle this entry with both finance modules.
import {financeIdentity,hash} from "./finance-access.mjs";
import {vouchers,disclosures} from "./finance.mjs";
// SOURCES: JSON object with schedule, ledger, accounts, months database IDs.
// DEVICES: comma-separated SHA-256 fingerprints of explicitly enrolled public keys.
// NOTION_TOKEN: Cloudflare encrypted secret. No record storage, no CORS, no token in browser.
const enc = new TextEncoder();
const validID = id => typeof id === "string" && /^[a-f0-9]{32}$/i.test(id.replaceAll("-",""));
const clean = id => id.replaceAll("-","");
const stop = (message, status=400) => { throw Object.assign(new Error(message),{status, known:true}) };
const conflict = () => stop("노션에서 먼저 변경된 항목입니다. 편집을 닫고 새로고침한 뒤 다시 확인하세요.",409);
const bad = () => stop("입력한 항목을 확인하세요.");

async function authorized(req, env, body) {
  try {
    const ts = req.headers.get("X-Time");
    if (!ts || !Number.isSafeInteger(+ts) || Math.abs(Date.now()-Number(ts))>90000) return false;
    const bytes = name => Uint8Array.from(atob(req.headers.get(name)||""),s=>s.charCodeAt(0));
    const raw = bytes("X-Device");
    const fingerprint=await hash(raw);
    if (raw.length!==65 || !String(env.DEVICES||"").split(/[\s,]+/).includes(fingerprint)) return false;
    const key = await crypto.subtle.importKey("raw",raw,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    return await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,bytes("X-Sign"),enc.encode(ts+"\n"+body))?fingerprint:false;
  } catch { return false }
}
const scheduleKeys = ["제목","구분","날짜","분류","상태","시급성","장소","메모","반복 조건","출처","유형"];
const journalKeys = ["기록","거래일시","전표번호","상태","계정","계정구분","생활사업","차변","대변","판단근거","결산월","현금성","현금흐름"];
function val(p) {
  if (!p) return null;
  const v = p[p.type];
  switch (p.type) {
    case "rich_text": case "title": return v.map(x=>x.plain_text).join("");
    case "select": case "status": return v?.name||"";
    case "multi_select": return v.map(x=>x.name);
    case "relation": return v.map(x=>x.id);
    case "date": case "number": case "checkbox": return v;
    case "formula": return v?.[v.type];
    default: return null;
  }
}
/** @returns {{id:string, v:string, 차변?:number, 대변?:number, [name:string]:unknown}} */
function row(p,keys) {
  return {id:p.id, v:p.last_edited_time, ...Object.fromEntries(keys.map(k=>[k,val(p.properties[k])]))};
}
function options(schema) {
  return Object.fromEntries(Object.entries(schema).filter(([,p])=>["status","select","multi_select"].includes(p.type)).map(([k,p])=>[k,p[p.type].options.map(o=>o.name)]));
}
function fields(schema,input,allowed) {
  const out={};
  for (const [k,x] of Object.entries(input)) {
    if (!allowed.includes(k) || !schema[k]) stop("노션 속성을 확인하세요 · "+k);
    const t=schema[k].type;
    if (t==="rich_text" || t==="title") {
      if (typeof x!=="string" || x.length>2000 || t==="title" && !x.trim()) bad();
      out[k]={[t]:x?[{type:"text",text:{content:x}}]:[]};
    } else if (t==="status" || t==="select") {
      if (!x && t==="select") out[k]={[t]:null};
      else if (options(schema)[k].includes(x)) out[k]={[t]:{name:x}};
      else bad();
    } else if (t==="date") {
      const date=str=>typeof str==="string" && /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d))?$/.test(str) && Number.isFinite(Date.parse(str));
      if (x && (!date(x.start) || x.end && (!date(x.end) || Date.parse(x.end)<Date.parse(x.start) || x.start.includes("T")!==x.end.includes("T")))) stop("시작일과 종료일, 시간 범위를 확인하세요.");
      out[k]={date:x?{start:x.start,end:x.end||null}:null};
    } else if (t==="number") {
      if (!Number.isSafeInteger(x) || x<0) bad();
      out[k]={number:x};
    } else if (t==="checkbox" && typeof x==="boolean") out[k]={checkbox:x};
    else if (t==="relation" && validID(x)) out[k]={relation:[{id:x}]};
    else bad();
  }
  if (!Object.keys(out).length) stop("변경된 항목이 없습니다.");
  return out;
}
// The two ledger tabs share one query. A device signature alone never grants
// a report, a write operation, or the owner's full editing payload.
const isLedgerList=q=>q?.area==="ledger"&&q.op==="list";
function deviceLedger(groups,accounts){
  const titles=new Map(accounts.map(a=>[a.id,a.title]));
  const items=[];
  const summaries=groups.map(g=>{
    const ids=g.rows.map(r=>{
      // The client only needs a local join key, not a Notion page ID.
      const id=String(items.length);
      items.push({id,기록:r.기록,거래일시:r.거래일시,전표번호:r.전표번호,생활사업:r.생활사업,
        상태:r.상태,차변:r.차변,대변:r.대변,계정구분:r.계정구분,계정명:titles.get(r.계정?.[0])});
      return id;
    });
    const {scope,day,time,ok,balanced,linked,imbalance,pending,debit,credit,income,cost}=g;
    return {ids,scope,day,time,ok,balanced,linked,imbalance,pending,debit,credit,income,cost};
  });
  const categories=[...new Set(items.map(r=>r.계정구분).filter(Boolean))];
  return {items,groups:summaries,options:{계정구분:categories},readOnly:true,deviceView:true};
}

async function handle(env, q, role, trace={}) {
  trace.step="원본 설정";
  const reports=q.area==="disclosure";
  if (reports && q.op!=="list") stop("공시자료는 조회만 가능합니다.",405);
  const key=reports?"ledger":q.area;
  if (!["schedule","ledger"].includes(key)) bad();
  const sch=key==="schedule";
  if(!sch&&role!=="owner"){
    const allowed=role==="device"?isLedgerList(q):
      q.op==="list"&&(role==="finance"||(role==="operations"&&reports));
    if(!allowed)stop("열람 범위를 확인하세요.",403);
  }
  const sources=typeof env.SOURCES==="string"?JSON.parse(env.SOURCES):env.SOURCES;
  if (!/^(ntn_|secret_)[a-zA-Z0-9_-]{28,}$/.test(env.NOTION_TOKEN||"") || !sources) stop("서버에 노션 연결이 설정되지 않았습니다.",503);
  let calls=0;
  async function api(path,method="GET",data,attempt=0) {
    if (++calls>46) stop("조회 분량이 큽니다. 노션에서 직접 확인하세요.",503);
    trace.step="Notion API · "+path.split("/")[0]+" · 요청 "+calls;
    const res=await fetch("https://api.notion.com/v1/"+path,{method,redirect:"manual",headers:{
      Authorization:"Bearer "+env.NOTION_TOKEN,"Notion-Version":"2025-09-03","Content-Type":"application/json"
    }, body:data?JSON.stringify(data):undefined});
    if (res.status===429 && attempt<3) {
      await new Promise(resolve=>setTimeout(resolve,Math.min(5000,1000*(+res.headers.get("Retry-After")||1))));
      return api(path,method,data,attempt+1);
    }
    if (!res.ok) stop(({401:"노션 연결 키를 확인하세요.",403:"노션에서 연결 권한을 확인하세요.",404:"노션 원본에 접근할 수 없습니다. 연결 범위를 확인하세요.",400:"노션에서 입력 형식이나 속성을 확인하세요.",409:"동시에 수정 중입니다. 다시 불러오세요.",429:"요청이 많습니다. 잠시 후 새로고침하세요."})[res.status]||"노션 응답이 지연됩니다. 저장 여부를 확인하세요.",502);
    trace.step+=" · 응답 확인";
    return res.json();
  }
  async function source(name) {
    if (!validID(sources[name])) stop("원본 설정 확인이 필요합니다.",503);
    const db=await api("databases/"+sources[name]);
    if (db.data_sources?.length!==1) stop("원본 데이터 소스를 확인하세요.",503);
    return db.data_sources[0].id;
  }
  async function query(id, filter) {
    const list=[];
    let cursor;
    do {
      const r=await api("data_sources/"+id+"/query","POST",{page_size:100,filter,start_cursor:cursor});
      list.push(...r.results.filter(p=>p.object==="page" && !p.in_trash && !p.archived));
      if (r.has_more && !r.next_cursor) stop("일부 데이터만 조회됐습니다. 다시 시도하세요.",502);
      cursor=r.has_more?r.next_cursor:undefined;
    } while(cursor);
    return list;
  }
  const sid=await source(key);
  const schema=(await api("data_sources/"+sid)).properties;
  const keys=sch?scheduleKeys:journalKeys;
  const required=sch?["구분","날짜","제목","상태"]:["기록","계정구분","차변","대변","거래일시","전표번호","상태"];
  for(const k of required) if(!schema[k]) stop("노션에서 필수 속성을 확인하세요 · "+k,502);
  const pack=p=>row(p,keys);
  const patch=(id,properties)=>api("pages/"+id,"PATCH",{properties});
  const add=properties=>api("pages","POST",{parent:{type:"data_source_id",data_source_id:sid},properties});
  // A database query can truncate a monthly relation after the first 25 lines.
  // For such months, read each rollup to its final page, including both sides
  // of the trial balance. Never certify a partial result or exhaust the call cap.
  async function fullRollup(page,field){
    const prop=page.properties[field];
    if(prop?.type!=="rollup"||!prop.id)return null;
    const id=encodeURIComponent(decodeURIComponent(prop.id));
    let cursor;
    do{
      if(calls>=42)return null;
      const path="pages/"+page.id+"/properties/"+id+"?page_size=100"+
        (cursor?"&start_cursor="+encodeURIComponent(cursor):"");
      const response=await api(path);
      if(response.has_more===false){
        const total=response.rollup??response.property_item?.rollup;
        return total?.type==="number"?total.number:null;
      }
      if(!response.has_more||!response.next_cursor)return null;
      cursor=response.next_cursor;
    }while(cursor);
    return null;
  }
  async function closingTotals(p){
    const a=p.properties;
    const names=["수익합계","비용합계","현금유입","현금유출"];
    if(a.분개?.type!=="relation"||!a.분개.relation.length)return null;
    if(a.분개.has_more===true){
      const all=[];
      for(const name of [...names,"차변합계","대변합계"]){
        const n=await fullRollup(p,name);
        if(!Number.isSafeInteger(n))return null;
        all.push(n);
      }
      const diff=all[4]-all[5];
      return [...all.slice(0,4),diff||val(a.차대차액)];
    }
    if(a.분개.has_more!==false)return null;
    return [...names,"차대차액"].map(k=>{
      const f=a[k];
      return f?.type==="rollup"?f.rollup.number:val(f);
    });
  }
  async function related(name){
    const pages=await query(await source(name));
    if(reports&&name==="months"){
      const result=[];
      const title=p=>val(p.properties.월)||"";
      for(const p of pages.sort((a,b)=>title(b).localeCompare(title(a)))){
        result.push({id:p.id,title:title(p),totals:role==="owner"?await closingTotals(p):null});
      }
      return result;
    }
    return pages.map(p=>{
      const a=p.properties;
      return {id:p.id,title:val(Object.values(a).find(f=>f.type==="title")),
        type:val(a["계정구분"]||a["구분"]||a["계정 유형"]),cash:val(a["현금성"])};
    });
  }
  if(q.op==="list"){
    const items=(await query(sid)).map(pack);
    if(sch)return {items,options:options(schema)};
    const accounts=await related("accounts"),months=await related("months");
    const groups=vouchers(items,accounts,months);
    if(role==="device")return deviceLedger(groups,accounts);
    if(reports)return disclosures(env,groups,months,role);
    const packGroups=arr=>arr.map(({rows,...summary})=>({...summary,ids:rows.map(r=>r.id)}));
    if(role==="finance"){
      const business=groups.filter(g=>g.scope==="사업");
      // No private account directory, source links, evidence or free-text notes.
      const rows=business.flatMap(g=>g.rows.map(r=>({
        id:r.id,기록:r.기록,거래일시:r.거래일시,전표번호:r.전표번호,생활사업:"사업",
        상태:r.상태,차변:r.차변,대변:r.대변,계정구분:r.계정구분
      })));
      return {items:rows,options:{계정구분:[...new Set(rows.map(r=>r.계정구분).filter(Boolean))]},
        accounts:[],months:[],groups:packGroups(business),readOnly:true};
    }
    return {items,options:options(schema),accounts,months,groups:packGroups(groups)};
  }
  // Only a confirmed completed task in the connected schedule source can be trashed.
  // A read, a date passing or a change to the ledger must never trigger a deletion.
  async function trashTask(ref) {
    if(!sch||!validID(ref?.id)||!ref.v)bad();
    const page=await api("pages/"+ref.id);
    if(page.parent?.data_source_id!==sid||page.id!==ref.id)conflict();
    if(page.in_trash||page.archived)return false;
    if(page.last_edited_time!==ref.v||val(page.properties.구분)!=="과제"||val(page.properties.상태)!=="완료")return false;
    const result=await api("pages/"+page.id,"PATCH",{in_trash:true});
    if(result.id!==page.id||!(result.in_trash||result.archived))stop("노션 휴지통 이동 여부를 확인하세요.",502);
    return true;
  }
  async function savedRecord(page) {
    const saved=pack(page);
    if(!sch||saved.구분!=="과제"||saved.상태!=="완료")return {saved};
    try { return {saved,trashed:await trashTask(saved)} }
    catch { return {saved,trashed:false} }
  }
  if(sch&&q.op==="trashCompletedTasks"){
    if(!Array.isArray(q.rows)||!q.rows.length||q.rows.length>8||q.rows.some(r=>!validID(r?.id)||!r.v))bad();
    const trashed=[];
    for(const ref of q.rows)if(await trashTask(ref))trashed.push(ref.id);
    return {trashed};
  }
  if (sch && q.op==="create") {
    if (!["일정","과제","루틴"].includes(q.changes?.구분) || !q.changes.제목) bad();
    const a={...q.changes};
    if (options(schema).출처?.includes("알리미")) a.출처="알리미";
    return savedRecord(await add(fields(schema,a,scheduleKeys.filter(k=>k!=="유형"))));
  }
  if (q.op==="edit") {
    if (!validID(q.id)) bad();
    const p=await api("pages/"+q.id);
    if (p.parent?.data_source_id!==sid || p.in_trash || p.archived || p.last_edited_time!==q.v) conflict();
    const allowed=sch?scheduleKeys.slice(0,9):["기록","판단근거"];
    for(const k of Object.keys(q.changes)) {
      if (!allowed.includes(k)) bad();
      if (JSON.stringify(val(p.properties[k]))!==JSON.stringify(q.previous?.[k])) conflict();
    }
    return savedRecord(await patch(q.id,fields(schema,q.changes,allowed)));
  }
  if (!sch && q.op==="amount") {
    if (typeof q.ref!=="string" || !q.ref.trim() || !Number.isSafeInteger(q.value) || q.value<1 || !Array.isArray(q.rows) || q.rows.length!==2) bad();
    const live=async()=> (await query(sid,{"property":"전표번호",rich_text:{equals:q.ref}})).map(pack);
    const same=(a,b)=>b && a.id===b.id && a.v===b.v && a.차변===b.차변 && a.대변===b.대변;
    const list=await live();
    if (list.length!==2 || !list.every(x=>q.rows.some(r=>same(x,r)))) conflict();
    const d=list.find(r=>r.차변>0&&!r.대변), c=list.find(r=>r.대변>0&&!r.차변);
    if (!d || !c || d.차변!==c.대변 || q.value===d.차변) bad();
    const edited=pack(await patch(d.id,fields(schema,{차변:q.value},["차변"])));
    try {
      const check=await live();
      if (check.length!==2 || !check.some(x=>same(x,c)) || !check.some(x=>same(x,edited) && x.차변===q.value && !x.대변)) conflict();
      await patch(c.id,fields(schema,{대변:q.value},["대변"]));
    } catch { stop("차변만 반영됐을 수 있습니다. 노션에서 이 전표의 양쪽 금액을 확인하세요. 불균형 전표는 합계에서 제외됩니다.",409) }
    return {ok:true};
  }
  if (!sch && q.op==="create") {
    const {debit,credit,month,value,title,date,scope,flow,nonce}=q;
    if (!validID(nonce)||debit===credit||!date?.start||typeof title!=="string"|| !title.trim()|| !Number.isSafeInteger(value)||value<1) bad();
    const accounts=await related("accounts"), months=await related("months");
    const d=accounts.find(a=>a.id===debit), c=accounts.find(a=>a.id===credit), m=months.find(a=>a.id===month);
    if (!d||!c||!m||m.title!==date.start.slice(0,7)||!d.type||!c.type) stop("차변·대변 계정 구분과 결산월을 확인하세요.");
    const ref="FC-"+clean(nonce);
    if ((await query(sid,{property:"전표번호",rich_text:{equals:ref}})).length) stop("이미 접수한 전표입니다. 장부를 새로고침하세요.",409);
    function entry(a,k) {
      const input={기록:title,거래일시:date,전표번호:ref,계정:a.id,계정구분:a.type,결산월:m.id,상태:"확인필요",생활사업:scope,[k]:value};
      if (flow) input.현금흐름=flow;
      if (schema.현금성 && typeof a.cash==="boolean") input.현금성=a.cash;
      return fields(schema,input,journalKeys);
    }
    const first=entry(d,"차변"),second=entry(c,"대변");
    await add(first);
    try {await add(second)} catch {stop("새 전표의 한쪽만 저장됐을 수 있습니다. 노션의 확인필요 항목을 대조하세요.",409)}
    return {ok:true};
  }
  bad();
}

const markup = String.raw`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>풋볼컬러스 · 노션</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#181914;background:#fff;font:15px/1.52 system-ui,"Malgun Gothic",sans-serif;letter-spacing:-.025em;word-break:keep-all;overflow-wrap:anywhere}main{max-width:1100px;margin:auto;padding:18px 22px}h2,p{margin:0}h2{font-size:21px}button,input,textarea,select{font:inherit;letter-spacing:inherit;border:1px solid #d6d7d2;border-radius:10px;color:inherit;background:white;padding:10px 13px;min-width:0}button,select,summary{cursor:pointer}button{font-weight:650}button:hover,summary:hover{background:#f2f4ed}button:disabled{opacity:.65;cursor:progress}.primary{background:#151711;color:white;border-color:transparent}.primary:hover{background:#324228}a{color:inherit}small,.hint{display:block;color:#60645d;font-size:13px;line-height:1.6;font-weight:450}.hint{margin:10px 0}.head,.actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.head b{font-size:19px;letter-spacing:-.05em}#info{display:block;font-size:13px;color:#51554c}#saved{font-weight:bold}#refresh{font-size:13px}.error,.down,#info.error{color:#a23a19}.up,#info.up{color:#126348}.actions{margin:18px 0 12px}.actions input{flex:1;min-width:140px}.lock,.empty{padding:32px 18px;background:#f5f6f1;border-radius:14px;margin:18px 0}.lock p{margin:10px 0;color:#585d52}.lock summary{font-weight:600;padding-top:8px}code{display:block;margin-top:12px;user-select:all;word-break:break-all}.sums{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:20px 0}.sums div{border-top:2px solid #242722;padding:10px 0}.sums strong{font-size:clamp(16px,2.6vw,28px);letter-spacing:-.045em}.item,.voucher summary{display:grid;grid-template-columns:minmax(104px,22%) 1fr auto;align-items:center;gap:16px;width:100%;text-align:left;padding:15px 4px;border:0;border-top:1px solid #ddded7;border-radius:0;font-weight:450}.date{font-size:13px;font-variant-numeric:tabular-nums}.subject b{font-size:16px}.subject small{margin-top:3px}.state{padding:5px 11px;border-radius:18px;background:#f1f1eb;font-size:13px}.done{background:#e2f4e7;color:#165333}.amount{text-align:right;font-weight:bold}.inside{background:#f4f5f1;padding:15px;border-radius:12px}.line{display:block;width:100%;text-align:left;margin:10px 0}dialog{width:min(96%,580px);max-height:94dvh;border:0;border-radius:16px;padding:22px;color:inherit}dialog::backdrop{background:#1116}form{display:grid;gap:12px}label{display:grid;font-size:13px;gap:4px;font-weight:600}label input,label textarea,label select{width:100%;font-size:15px;font-weight:400}.cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}textarea{resize:vertical}.error:empty{display:none}
@media(max-width:590px){main{padding:14px 12px}.actions{display:grid;grid-template-columns:1fr 1fr;gap:7px}.actions input{min-width:0}.item,.voucher summary{grid-template-columns:1fr auto;gap:4px 10px}.date{grid-column:1/-1;color:#575d55}.sums{gap:6px}.sums strong{font-size:clamp(12px,3.45vw,19px)}button,input,select{padding:9px;font-size:14px}dialog{padding:14px}.head b{font-size:17px}.head{gap:6px}.cols{grid-template-columns:1fr}}

/* Private schedule views use the portal's original calendar grid and row styles. */
.agenda main,.planner main{max-width:none}
.agenda,.planner{font-family:"Pretendard Variable",Pretendard,"Apple SD Gothic Neo","Malgun Gothic",Arial,sans-serif}
.agenda .lanes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(10px,1.4vw,20px);align-items:start}
.agenda .lanes.single{grid-template-columns:1fr}
.agenda .lane{min-width:0}
.agenda .lane header{display:flex;justify-content:space-between;align-items:center;background:#f2f3f6;border-top:2px solid #232323;padding:9px 10px;gap:7px}
.agenda .lane h2{font-size:18px;display:flex;gap:8px;align-items:baseline}
.agenda .lane small{font-size:13px}
.agenda .plus{background:white;padding:1px 6px;border-radius:6px;font-size:16px}
.agenda .cards{max-height:max(295px,calc(100dvh - 241px));overflow:auto;scrollbar-width:thin;scrollbar-color:#c7cbd6 transparent}
.agenda .item{display:flex;flex-direction:column;align-items:start;gap:5px;padding:14px 10px;border-top:none;border-bottom:1px solid #dde0e8;line-height:1.45;overflow-wrap:anywhere}
.agenda .item:hover{background:#f6f7fa}
.agenda .subject{width:100%}
.agenda .subject b{font-size:15px;line-height:1.5}
.agenda .state{font-size:12px;padding:3px 9px}
.agenda .date{color:#555e70;line-height:1.45}
.agenda .actions{margin:14px 0 8px}
.agenda .hint{margin:6px 0 14px}
.planner{--bg:#f6f7fa;--surface:#fff;--surface-raised:#eef0f5;--border:#dde0e8;--border-strong:#c7cbd6;--text:#101012;--text-2:#414755;--text-3:#5d6370;--accent:#1435eb;--accent-ink:#fff;--accent-2:#cc5000;--danger:#b01b32;--radius:9px;--font-num:inherit;background:var(--bg);color:var(--text);font-size:16px;line-height:1.65}
.planner main{padding:0 0 20px}
.planner main>.head{margin-bottom:16px}
.planner section{margin:0 0 32px}
.planner h2{font-size:19px;line-height:1.25;letter-spacing:-.045em;margin:0 0 12px}
.planner #list small{display:inline;margin-left:8px;color:var(--text-3);font-weight:400}
.planner ul{list-style:none;padding:0;margin:0}
.planner .section-head,.planner .toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.planner .section-head{margin-bottom:12px}
.planner .section-head h2{margin:0}
.planner .chips,.planner .toolbar-actions,.planner .month-nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.planner :where(#tools,#list) button,.planner :where(.row-actions) a{display:inline-flex;justify-content:center;align-items:center;min-height:36px;padding:0 12px;background:var(--surface-raised);border:1px solid var(--border-strong);border-radius:var(--radius);font-size:14px;font-weight:600;line-height:1.65;cursor:pointer;text-decoration:none}
.planner .toolbar button:hover,.planner .section-head button:hover,.planner .row-actions :is(button,a):hover{border-color:var(--accent)}
.planner #tools button.primary{background:var(--accent);color:white;border-color:var(--accent)}
.planner #tools .chip[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}
.planner .sched-list { display: grid; gap: 8px; }
.planner .sched { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px 14px; }
.planner .sched-when { font-size:14px;font-weight:400; font-variant-numeric: tabular-nums; color: var(--text-2); min-width: 108px; }
.planner .sched-title { font-weight: 600; flex: 1 1 200px; }
.planner .sched.status-done .sched-title { color: var(--text-3); text-decoration: line-through; }
.planner .sched-notes { flex-basis: 100%; font-size: 14px; color: var(--text-2); }
.planner .tag { font-size: 12px; padding: 2px 8px; border: 1px solid var(--border-strong); border-radius: 999px; color: var(--text-2); white-space: nowrap; }
.planner .tag.urgent { border-color: var(--danger); color: var(--danger); }

.planner .status-doing .tag.state { border-color: var(--accent); color: var(--accent); }
.planner .row-actions { display: inline-flex; gap: 6px; white-space: nowrap; }
.planner .row-actions button, .planner .row-actions a { min-height: 28px; padding: 0 8px; font-size: 13px; }

.planner .calendar { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px; background: var(--border); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
.planner .cal-head { background: var(--surface); text-align: center; font-size: 12px; color: var(--text-3); padding: 6px 0; }
.planner .cal-cell { background: var(--bg); min-height: 92px; padding: 4px; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.planner .cal-cell.is-blank { background: var(--surface); }
.planner .cal-date { align-self: flex-start; min-height: 24px; padding: 0 6px; border: 0; background: none; font-size:13px;font-weight:400; color: var(--text-2); }
.planner .cal-cell.is-today .cal-date { background: var(--accent); color: var(--accent-ink); font-weight: 700; }
.planner .cal-item { display: block; width: 100%; min-height: 0; padding: 2px 6px; text-align: left; font-size: 12px; line-height: 1.4; background: var(--surface-raised); border: 0; border-left: 2px solid var(--accent-2); border-radius: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.planner .cal-item.status-doing { border-left-color: var(--accent); }
.planner .cal-item.status-done { border-left-color: var(--text-3); color: var(--text-3); }


.planner .tag.state{background:none;color:var(--text-2)}
.planner .sched-title{min-width:0}
.planner .more{color:#1435eb;border:none;background:none;font-size:12px;text-align:left;font-weight:600;padding:1px 5px}
.planner .cal-item:hover,.planner .more:hover{background:#e2e7f9}
.planner .cal-date:hover{outline:1px solid #1435eb}
.planner .cal-item:focus-visible{white-space:normal}
@media(max-width:660px){
 .agenda .lanes{grid-template-columns:1fr;gap:22px}
 .agenda .cards{max-height:330px}
 .agenda .lanes.single .cards{max-height:none}
 .planner .cal-cell{min-height:64px;padding:2px}
 .planner .cal-item{font-size:10px;padding:1px 3px}
 .planner .sched-when{min-width:0}
 .planner h2{font-size:18px}
 .planner .more{font-size:11px;padding:0}
 .planner .month-nav,.planner .chips,.planner .toolbar-actions{gap:5px}
 .planner .section-head button,.planner .toolbar button{padding:0 8px;font-size:13px}
}


.task-card{position:relative}
.agenda .task-card .item{padding-bottom:16px}
.agenda .task-card:has(.complete) .state{max-width:calc(100% - 96px)}
.agenda .complete,.planner .row-actions .complete,.planner .cell-entry .complete{display:inline-flex;align-items:center;justify-content:center;border:1px solid #becce2;border-radius:7px;color:#153aab;background:#f0f5ff;font-size:13px;line-height:1.2;font-weight:650;min-height:29px;padding:4px 10px}
.agenda .complete{position:absolute;right:9px;bottom:12px}
.agenda .complete:hover,.planner .complete:hover{background:#dfe9ff}
.agenda .complete.checked,.planner .complete.checked{color:#155a38;background:#e8f8ee;border-color:#a4d5b7;opacity:1}
.agenda .complete.checked:disabled,.planner .complete.checked:disabled{cursor:default}
.planner .cell-entry{display:flex;align-items:stretch;min-width:0;gap:2px}
.planner .cell-entry .cal-item{min-width:0;flex:1}
.planner .cell-entry .compact{min-height:22px;width:23px;flex:none;font-size:15px;padding:0;border-radius:4px}
.planner .row-actions{flex-wrap:wrap}
.notice:not(:empty){position:fixed;z-index:8;left:50%;bottom:14px;transform:translateX(-50%);background:#17233a;color:white;padding:10px 16px;border-radius:10px;font-size:14px;max-width:94%;width:max-content;box-shadow:0 4px 20px #0002;pointer-events:none}
.notice.error:not(:empty){background:#923714}
@media(max-width:580px){.planner .cell-entry{flex-direction:column}.planner .cell-entry .cal-item{flex:auto}.planner .cell-entry .compact{width:100%;min-height:23px}}
/* Journal and private monthly filings */
.journal main,.disclosure main{max-width:1200px;font-variant-numeric:tabular-nums}
.journal .actions,.disclosure .actions{gap:8px}
.journal .actions input{min-width:165px}
.journal .sums div,.journal .subject,.journal .amount{min-width:0}
.journal .sums strong,.journal .amount{overflow-wrap:anywhere}
.journal .voucher summary{grid-template-columns:minmax(130px,20%) minmax(0,1fr) auto}
.journal .voucher summary:hover{background:#f5f7fa}
.journal .line{overflow-wrap:anywhere}
.journal.agenda .lanes:not(.single) summary{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:14px 10px;border-top:0;border-bottom:1px solid #dde0e8}
.journal.agenda .lanes:not(.single) .date small{display:none}
.journal.agenda .amount{display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between;text-align:left}
.journal.agenda .cards{max-height:max(310px,calc(100dvh - 320px))}
.disclosure{color:#192f47;background:#fff}
.disclosure .head b{color:#152c49;letter-spacing:-.035em}
.filing-banner{border-top:3px solid #193f70;margin:15px 0 0;background:#eef4fb;padding:16px 20px}
.filing-banner span{display:block;letter-spacing:.14em;color:#38597b;font-size:11px;font-weight:750}
.filing-banner b{font-size:25px;letter-spacing:-.04em}
.filing-banner p{font-size:13px;color:#465977}
.disclosure .actions :is(input,select){border-color:#c3cedb;border-radius:5px}
.report-count{display:flex;align-items:baseline;justify-content:space-between;margin:22px 0 9px}
.filing-head,.filing summary{display:grid;grid-template-columns:1fr 2.6fr 1.4fr 1fr;align-items:center;gap:12px;padding:14px 12px}
.filing-head{background:#f2f5f9;border-top:2px solid #193f70;font-size:13px;font-weight:700;color:#364d69}
.filing summary{font-size:14px;list-style:none}
.filing summary::-webkit-details-marker{display:none}
.filing summary b{font-size:16px;color:#124b93;text-decoration:underline;text-underline-offset:3px}
.filing summary:hover,.filing[open] summary{background:#f1f7ff}
.filing{border-bottom:1px solid #d4dde6}
.filing .period,.filing .latest{white-space:nowrap}
.statement{width:min(100%,860px);margin:16px auto 24px;border:1px solid #c8d1dc;padding:clamp(14px,4vw,38px);color:#1d2b3f}
.statement header{text-align:center;border-bottom:2px solid #183354;padding:4px 0 16px}
.statement h2{font-size:clamp(22px,3vw,28px);letter-spacing:.055em;margin:12px 0}
.statement h3{font-size:16px;margin:24px 0 8px;color:#1c4573}
.statement table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:14px}
.statement caption{text-align:right;color:#526885;font-size:12px;margin-bottom:6px}
.statement td,.statement th{border:1px solid #d0dae6;text-align:right;padding:9px;overflow-wrap:anywhere}
.statement thead,.statement tr:nth-child(3n){background:#f0f5fb;font-weight:700}
.statement th:first-child{width:26%;text-align:left}
.statement p{line-height:1.75;font-size:14px}
.statement p+p{margin-top:8px}
@media(max-width:750px){
 .journal .actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
 .journal .actions input{min-width:0}
 .journal .actions select{width:100%}
 .journal .actions :is(input,select){padding-inline:7px;font-size:13px}
 .journal .voucher summary{grid-template-columns:minmax(0,1fr) auto;gap:7px}
 .journal .voucher summary .date{grid-column:1/-1;display:flex;gap:10px}
 .journal .voucher summary .amount{max-width:40vw}
}
@media(max-width:590px){
 .disclosure .actions input{grid-column:1/-1}
 .filing-banner{padding:12px}
 .filing-head{display:none}
 .filing summary{grid-template-columns:1fr auto;gap:6px;padding:12px 4px;border-top:1px solid #b4c7dc}
 .filing summary span:nth-child(2){grid-column:1;grid-row:2}
 .filing summary .latest{grid-column:2;grid-row:1;font-size:12px;color:#4d6077}
 .filing summary .latest:before{content:"최근 거래 "}
 .filing summary span:last-child{text-align:right;font-size:13px}
 .statement{padding:12px 6px}
 .statement td,.statement th{padding:7px 3px;font-size:12px}
 .statement p{font-size:13px}
 .journal .sums{grid-template-columns:repeat(3,minmax(0,1fr))}
}
.reports-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:16px 0 8px}
.reports-nav button{border-radius:5px;padding:10px 4px;color:#244462;font-weight:650;border-color:#becfe2}
.reports-nav button[aria-pressed=true]{color:white;background:#173e70;border-color:#173e70}
.scope-note,.statement .small-note{font-size:13px;color:#50667d;line-height:1.6;margin:9px 0 15px}
.statement .closing-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:0;list-style:none;gap:3px;text-align:center}
.closing-steps li{font-size:13px;padding:9px 3px;background:#edf2f8;color:#566478}
.closing-steps [aria-current]{background:#234772;color:white;font-weight:700}
.statement .attention{border-left:3px solid #aa5e11;background:#fff7ed;padding:9px 12px;color:#844300}
.statement .payment{font-weight:600;color:#294b70}
.statement .history summary{display:block;font-size:14px;text-decoration:underline}
.statement .history{margin:8px 0}
.statement th:first-child{width:21%}
.statement .financial th:last-child{width:18%}
.statement .financial th:first-child{width:22%}
@media(max-width:760px){
 .reports-nav{grid-template-columns:repeat(2,minmax(0,1fr))}
 .reports-nav button{font-size:13px;white-space:normal}
 .closing-steps li{font-size:11px;padding:8px 0}
}
@media(max-width:360px){.statement td,.statement th{font-size:11px;padding:6px 1px}}
</style><script src="/client.js" defer></script></head><body><main><div class="head"><div><b>Notion · __TITLE__</b><span id="info" role="status">브라우저 확인 중…</span></div><button id="refresh">새로고침 ↻</button></div><div id="saved" role="status"></div><div id="tools"></div><div id="list"></div><dialog id="edit"></dialog></main></body></html>`;
const client = String.raw`async function start() {
  const $=s=>document.querySelector(s);
  const area=location.pathname.slice(1),sch=area==="schedule",reports=area==="disclosure";
  const fieldsView=area==="ledger" && location.hash==="#fields";
  if(!sch){
    document.body.classList.add(reports?"disclosure":"journal");
    if(fieldsView) document.body.classList.add("agenda");
    $("main > .head b").textContent=reports?"전자공시 조회":fieldsView?"분야별 재정장부":"Notion 재정장부";
  }
  const esc=x=>String(x??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
  const enc=new TextEncoder();
  const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
  const err=(msg)=>{ $("#info").textContent=msg; $("#info").className="error" };
  function openStore(){
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open("fc-notion-device",1);
      r.onupgradeneeded=()=>r.result.createObjectStore("identity");
      r.onsuccess=()=>resolve(r.result);
      r.onerror=()=>reject(r.error);
    });
  }
  async function identity(){
    const db=await openStore();
    const fresh=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("identity","readwrite"),s=tx.objectStore("identity"),r=s.get("keys");
      let keys;
      r.onsuccess=()=>{keys=r.result||fresh;if(!r.result)s.add(keys,"keys")};
      tx.oncomplete=()=>{db.close();resolve(keys)};
      tx.onabort=()=>reject(tx.error);
    });
  }
  let keys,raw,fp;
  try {
    keys=await identity();
    raw=await crypto.subtle.exportKey("raw",keys.publicKey);
    fp=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),n=>n.toString(16).padStart(2,"0")).join("");
  } catch {
    err("기기 인증 정보를 저장할 수 없습니다. 일반 창에서 사이트 데이터 저장을 허용해 주세요.");
    if(!sch&&window.top!==window){
      const open=document.createElement("a");
      open.href=location.href;
      open.target="_blank";open.rel="noopener noreferrer";
      open.textContent=(reports?"공시자료":"재정장부")+" 새 탭에서 열기 ↗";
      $("#list").append(open);
    }
    return;
  }
  let data, busy=false, filter="",search="",month="",updated=0,live=false;
  const won=x=>x.toLocaleString("ko-KR")+"원";
  const kst=x=>!x?"":x.length===10?x:new Date(Date.parse(x)+32400000).toISOString().slice(0,16);
  const today=()=>kst(new Date().toISOString()).slice(0,10);
  const display=x=>kst(x).replace("T"," ");
  const dateRange=d=>d?display(d.start)+(d.end?" – "+display(d.end):""):"날짜 미정";
  function loginLink(){
    const link=document.createElement("a");
    link.href=location.href;
    link.target="_blank";link.rel="noopener noreferrer";
    link.textContent="새 탭에서 인증 확인 ↗";
    $("#list").append(link);
  }
  // Session proof is bound to the enrolled device and verified on every request.
  const sessionKey="fc-finance-passkey-v1";
  let proof,expiryTimer,loginWindow,loginChallenge,editChallenge,sessionGeneration=0;
  function forgetOwner(){
    proof=null;
    sessionGeneration++;
    clearTimeout(expiryTimer);
    try{sessionStorage.removeItem(sessionKey)}catch{}
    $("#end-session")?.remove();
  }
  function endSession(){
    forgetOwner();
    location.reload();
  }
  function rememberOwner(p){
    if(!p||!Number.isSafeInteger(p.issued)||p.issued+900000<=Date.now())return;
    proof=p;
    try{sessionStorage.setItem(sessionKey,JSON.stringify(p))}catch{}
    clearTimeout(expiryTimer);
    expiryTimer=setTimeout(endSession,p.issued+900000-Date.now());
    if(!$("#end-session")){
      const end=document.createElement("button");
      end.id="end-session";end.textContent=reports?"잠그기":"편집 잠그기";end.onclick=endSession;
      $("#refresh").before(end);
    }
  }
  if(!sch){
    try{rememberOwner(JSON.parse(sessionStorage.getItem(sessionKey)))}catch{}
    window.addEventListener("message",e=>{
      if(!loginWindow||!loginChallenge||e.origin!==location.origin||e.source!==loginWindow)return;
      if(e.data?.type==="fc-owner-ready"){
        loginWindow.postMessage({type:"fc-owner-challenge",challenge:loginChallenge.challenge},location.origin);
      }else if(e.data?.type==="fc-owner-assertion"&&e.data.proof){
        const {issued,nonce}=loginChallenge;
        const {auth,client,signature}=e.data.proof;
        loginWindow=null;loginChallenge=null;
        rememberOwner({issued,nonce,auth,client,signature});
        load(true);
      }
    });
  }
  function openOwner(c){
    if(!c||Date.now()>c.expires-60000){load(true);return}
    loginChallenge=c;
    loginWindow=window.open("/owner-register#sign","_blank","popup,width=500,height=600");
    const message=loginWindow?"인증 창에서 본인 확인을 진행해 주세요.":"이 사이트에서 팝업을 허용하고 다시 시도해 주세요.";
    if($("#owner-help"))$("#owner-help").textContent=message;
    else if(!loginWindow)feedback(message,true);
  }
  function promptOwner(c){
    $("#list").innerHTML='<section class="lock"><h2>대표 패스키 확인</h2><p>등록된 기기입니다. 대표 패스키로 본인을 확인하면 발급 시점부터 15분 동안 재정 자료를 열 수 있습니다.</p><button class="primary" id="owner-login">패스키로 열기</button><p id="owner-help" role="status"></p></section>';
    $("#owner-login").onclick=()=>openOwner(c);
  }
  async function request(op,params={}) {
    const generation=sessionGeneration;
    const body=JSON.stringify({op,area,...params}),ts=String(Date.now());
    const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},keys.privateKey,enc.encode(ts+"\n"+body));
    const res=await fetch(sch?"/sync":"/finance/sync",{method:"POST",cache:"no-store",credentials:sch?"omit":"same-origin",redirect:"error",headers:{...(!sch&&proof?{"X-Owner-Proof":JSON.stringify(proof)}:{}),"Content-Type":"application/json","X-Device":b64(raw),"X-Time":ts,"X-Sign":b64(sig)},body,signal:AbortSignal.timeout(50000)});
    if(!sch&&generation!==sessionGeneration)throw Error("인증이 종료됐습니다.");
    if([401,403].includes(res.status)){
      live=false;data=null;$("#edit").close();$("#edit").replaceChildren();$("#tools").replaceChildren();
      if(!sch){
        const prior=!!proof;
        forgetOwner();
        if(res.status===401){
          const c=await res.json().catch(()=>null);
          if(c?.challenge){
            promptOwner(c);
            throw Error(prior?"인증이 만료됐거나 등록한 패스키와 다릅니다.":"패스키 인증 대기");
          }
        }
      }
      $("#list").innerHTML='<section class="lock"><h2>열람 권한을 확인하세요</h2><p>'+(sch?"등록된 브라우저에서만 Notion 자료를 열 수 있습니다.":"등록된 브라우저에서만 조회할 수 있습니다. 공시자료와 전표 편집에는 별도 인증이 필요합니다.")+'</p><details><summary>브라우저 등록 코드</summary><code>'+fp+'</code><p>관리자는 본인이 사용하는 기기의 코드만 서버의 DEVICES 목록에 추가하세요. 등록 후 새로고침해 주세요.</p></details></section>';
      if(!sch)loginLink();
      throw Error("인증 또는 열람 권한 확인 필요");
    }
    const out=await res.json().catch(()=>{throw Error("서버 응답 형식이 올바르지 않습니다. 새로고침하세요.")});
    if(res.ok && op==="list" && !Array.isArray(out.items))throw Error("목록을 받지 못했습니다. 다시 조회하세요.");
    if(!res.ok) throw Error(out.error||"노션 연결에 실패했습니다.");
    return out;
  }
  function groupEntries(items) {
    const byId=new Map(items.map(r=>[r.id,r]));
    return data.groups.map(g=>({...g,rows:g.ids.map(id=>byId.get(id))}));
  }
  const amtClass=(v)=>v<0?"down":"up";
  const link=r=>'<a rel="noopener noreferrer" target="_blank" href="https://www.notion.so/'+r.id.replaceAll("-","")+'">노션에서 열기 ↗</a>';
  const account=r=>r.계정명||data.accounts?.find(a=>a.id===r.계정?.[0])?.title||r.계정구분||"미분류";
  const empty='<p class="empty">조건에 맞는 기록이 없습니다.</p>';
  // Both views share the authorized Notion result. No record leaves this frame.
  const kinds=["루틴","일정","과제"];
  const weekdays=["월","화","수","목","금","토","일"];
  const monthName=ym=>ym.slice(0,4)+"년 "+Number(ym.slice(5))+"월";
  const dayUTC=iso=>new Date(iso+"T00:00:00Z");
  const daysAfter=(iso,n)=>new Date(dayUTC(iso).getTime()+n*86400000).toISOString().slice(0,10);
  const mondayIndex=day=>(dayUTC(day).getUTCDay()+6)%7;
  const shortDay=day=>Number(day.slice(5,7))+"/"+Number(day.slice(8))+" ("+weekdays[mondayIndex(day)]+")";
  function moveMonth(ym,n){
    const dt=dayUTC(ym+"-01");
    dt.setUTCMonth(dt.getUTCMonth()+n);
    return dt.toISOString().slice(0,7);
  }
  function monthGrid(ym) {
    const start=ym+"-01",lead=mondayIndex(start);
    const length=Number(daysAfter(moveMonth(ym,1)+"-01",-1).slice(8));
    return Array.from({length:Math.ceil((lead+length)/7)*7},(_,i)=>i<lead||i>=lead+length?"":daysAfter(start,i-lead));
  }
  const firstDay=r=>kst(r.날짜?.start).slice(0,10);
  const lastDay=r=>kst(r.날짜?.end||r.날짜?.start).slice(0,10);
  const intersects=(r,start,end)=>!!firstDay(r)&&firstDay(r)<=end&&lastDay(r)>=start;
  const newest=(a,b)=>kst(b.날짜?.start).localeCompare(kst(a.날짜?.start))||
    (b.v||"").localeCompare(a.v||"")||a.id.localeCompare(b.id);
  const schedStatus=r=>({"예정":"todo","시작 전":"todo","진행 중":"doing","진행중":"doing","완료":"done"})[r.상태]||"other";
  const statusLabels={all:"전체",todo:"예정",doing:"진행중",done:"완료"};
  const titleOf=r=>r.제목||"제목 없음";
  function showDate(r) {
    const a=kst(r.날짜?.start),b=kst(r.날짜?.end);
    if(!a)return "날짜 미정";
    return display(r.날짜.start)+(b?" – "+(b.slice(0,10)===firstDay(r)&&b.length>10?b.slice(11):display(r.날짜.end)):"");
  }
  // A date without a time stays active through the end of that day in Seoul.
  function boardExpiry(r){
    if(r.구분!=="일정"&&r.구분!=="과제")return Infinity;
    if(["완료","지난 일정","지난 과제","기한 지남"].includes(r.상태))return 0;
    const end=r.날짜?.end||r.날짜?.start;
    if(!end)return Infinity;
    const ms=end.length===10?Date.parse(end+"T00:00:00+09:00")+86400000:Date.parse(end);
    return Number.isFinite(ms)?ms:Infinity;
  }
  let expireTimer;
  function activeRows(items,now=Date.now()){
    return items.filter(r=>boardExpiry(r)>now);
  }
  const doneTasks=()=>data.items.filter(r=>r.구분==="과제"&&r.상태==="완료");
  // Explicit cleanup for existing records and tasks marked done directly in Notion.
  // Do not re-trash a restored page on a passive refresh.
  async function cleanTasks(){
    if(!sch||calendar||!live||busy||!data||$("#edit").open)return;
    const rows=doneTasks().map(({id,v})=>({id,v}));
    if(!rows.length)return;
    busy=true;$("#refresh").disabled=true;
    let count=0,message="",failed=false;
    try {
      for(let i=0;i<rows.length;i+=8){
        $("#info").textContent="노션 휴지통으로 이동 중 · "+count+" / "+rows.length;
        const result=await request("trashCompletedTasks",{rows:rows.slice(i,i+8)});
        count+=result.trashed.length;
      }
      message="완료 과제 "+count+"건을 노션 휴지통으로 옮겼습니다.";
      if(count!==rows.length)message+=" 상태가 바뀐 기록은 제외했습니다.";
    }catch(e){failed=true;message=e.message+" 남은 과제를 확인하세요."}
    finally{busy=false;$("#refresh").disabled=false}
    if(live)await load(true);
    feedback(message,failed);
  }
  const previousState=new Map();
  let completing=false,pendingComplete=null;
  function completeButton(r,tiny=false){
    if(!["일정","과제"].includes(r.구분))return "";
    const done=r.상태==="완료",undo=done&&previousState.get(r.id)?.v===r.v;
    const label=undo?"완료 취소":done?"완료됨":"완료";
    const hint=r.구분==="과제"&&!done?"완료 후 노션 휴지통으로 이동":label;
    return '<button type="button" class="complete'+(done?' checked':'')+(tiny?' compact':'')+'" data-complete="'+esc(r.id)+'" aria-label="'+esc(titleOf(r)+' · '+label)+'" title="'+hint+'" '+(done&&!undo?'disabled':'')+'>'+(tiny?(done?'✓':'○'):label)+'</button>';
  }
  let noticeTimer;
  function feedback(s,error=false){
    clearTimeout(noticeTimer);
    $("#saved").textContent=s;$("#saved").className=error?"notice error":"notice";
    noticeTimer=setTimeout(()=>$("#saved").textContent="",5000);
  }
  async function complete(r){
    if(!sch||!r||!live||completing||!["일정","과제"].includes(r.구분)||$("#edit").open)return;
    if(busy){pendingComplete=r;feedback("새로고침 후 상태를 저장합니다.");return}
    const done=r.상태==="완료",before=previousState.get(r.id);
    if(done&&before?.v!==r.v)return;
    const next=done?before.status:"완료";
    busy=completing=true;
    $("#refresh").disabled=true;
    $("#list").querySelectorAll(".complete:not(:disabled)").forEach(b=>{b.disabled=true;b.dataset.wait="1"});
    feedback("노션에 저장 중…");
    try {
      const {saved,trashed}=await request("edit",{id:r.id,v:r.v,changes:{상태:next},previous:{상태:r.상태}});
      if(!saved||saved.id!==r.id||saved.상태!==next)throw Error("노션에서 저장 상태를 확인하세요.");
      if(done||trashed)previousState.delete(r.id);
      else if(r.상태)previousState.set(r.id,{status:r.상태,v:saved.v});
      data.items=trashed?data.items.filter(x=>x.id!==saved.id):data.items.map(x=>x.id===saved.id?saved:x);
      if(!calendar)toolbar();
      draw();
      if(trashed===false)feedback("과제는 완료됐지만 휴지통 이동을 확인하지 못했습니다. 새로고침 후 확인하세요.",true);
      else feedback(trashed?"완료한 과제를 노션 휴지통으로 옮겼습니다.":done?"완료 전 상태로 되돌렸습니다.":"노션에서 완료로 저장했습니다.");
    } catch(e) {
      feedback(e.message+" 새로고침 후 확인하세요.",true);
    } finally {
      busy=completing=false;$("#refresh").disabled=false;
      $("#list").querySelectorAll("[data-wait]").forEach(b=>{b.disabled=false;delete b.dataset.wait});
    }
  }
  function listCard(r) {
    const meta=[r.분류,r.시급성,r.장소,r["반복 조건"],r.유형?.join(" · ")].filter(Boolean).join(" · ");
    return '<div class="task-card"><button type="button" class="item" data-id="'+esc(r.id)+'"><span class="date">'+esc(showDate(r))+'</span>'+
      '<span class="subject"><b>'+esc(titleOf(r))+'</b>'+(meta?'<small>'+esc(meta)+'</small>':'')+'</span>'+
      '<span class="state '+(r.상태==="완료"?"done":"")+'">'+esc(r.상태||"미지정")+'</span></button>'+completeButton(r)+'</div>';
  }
  function drawBoard(list,match){
    const bounds=month&&[month+"-01",daysAfter(moveMonth(month,1)+"-01",-1)];
    const now=Date.now(),active=activeRows(data.items,now);
    clearTimeout(expireTimer);
    const next=active.reduce((min,r)=>Math.min(min,boardExpiry(r)),Infinity);
    if(Number.isFinite(next))expireTimer=setTimeout(()=>{
      if(!calendar&&data){toolbar();draw()}
    },Math.min(next-now+20,86400000));
    const rows=active.filter(r=>(!filter||r.구분===filter)&&(!bounds||!firstDay(r)||intersects(r,...bounds))&&
      match([r.제목,r.장소,r.메모,r.분류,r.상태,r["반복 조건"],r.유형,r.구분].join(" "))).sort(newest);
    const visible=filter?[filter]:kinds;
    const prev=new Map([...list.querySelectorAll(".cards")].map(el=>[el.dataset.column,el.scrollTop]));
    const group=(k,items)=>'<section class="lane" aria-label="'+k+'"><header><h2>'+k+' <small>'+items.length+'건</small></h2>'+
      '<button class="plus" data-kind="'+k+'" aria-label="'+k+' 추가">＋</button></header>'+
      '<div class="cards" data-column="'+k+'">'+(items.map(listCard).join("")||empty)+'</div></section>';
    const other=rows.filter(r=>!kinds.includes(r.구분));
    list.innerHTML='<p class="hint">'+rows.length+'건 · 시작일 최신순 · 완료되거나 지난 일정과 과제는 숨깁니다. 과제 완료 시 노션 휴지통으로 이동합니다.</p>'+
      '<div class="lanes'+(filter?" single":"")+'">'+visible.map(k=>group(k,rows.filter(r=>r.구분===k))).join("")+'</div>'+
      (other.length?'<details><summary>구분 미지정 '+other.length+'건</summary>'+other.map(listCard).join("")+'</details>':"");
    for(const col of list.querySelectorAll(".cards"))col.scrollTop=prev.get(col.dataset.column)||0;
  }
  let calMonth=today().slice(0,7),statusFilter="all",calendar=sch&&location.hash==="#calendar";
  let openDay="";
  let allWeek=false;
  function rowDate(r) {
    const a=kst(r.날짜.start),b=kst(r.날짜.end);
    let result=shortDay(firstDay(r))+(a.length>10?" "+a.slice(11):"");
    if(b)result+=" – "+(firstDay(r)===lastDay(r)?"":shortDay(lastDay(r))+" ")+b.slice(11);
    return result.trim();
  }
  function scheduleRow(r){
    const tags=[r.구분,r.분류,r.시급성,r.상태].map((v,i)=>!v?"":'<span class="tag'+(i===3?" state":i===2&&v==="긴급"?" urgent":"")+'">'+esc(v)+'</span>').join("");
    const notes=[r.장소,r["반복 조건"],r.메모].filter(Boolean).join(" · ");
    return '<li class="sched status-'+schedStatus(r)+'"><span class="sched-when">'+esc(rowDate(r))+'</span>'+
      '<span class="sched-title">'+esc(titleOf(r))+'</span>'+tags+
      '<span class="row-actions">'+completeButton(r)+'<button data-id="'+esc(r.id)+'">수정</button>'+link(r)+'</span>'+
      (notes?'<span class="sched-notes">'+esc(notes)+'</span>':"")+'</li>';
  }
  function calendarData() {
    const day=today(),monday=daysAfter(day,-mondayIndex(day)),sunday=daysAfter(monday,6);
    const dates=monthGrid(calMonth);
    const items=data.items.filter(r=>firstDay(r)&&(statusFilter==="all"||schedStatus(r)===statusFilter))
      .sort((a,b)=>-newest(a,b));
    const week=items.filter(r=>intersects(r,monday,sunday));
    const monthly=items.filter(r=>intersects(r,calMonth+"-01",daysAfter(moveMonth(calMonth,1)+"-01",-1)));
    return {day,monday,sunday,dates,week,monthly};
  }
  function dayCell(day,monthly,now) {
    if(!day)return '<div class="cal-cell is-blank" role="gridcell"></div>';
    const items=monthly.filter(r=>intersects(r,day,day));
    // Give events starting today priority over continuing ranges in a crowded cell.
    items.sort((a,b)=>Number(firstDay(b)===day)-Number(firstDay(a)===day));
    const expandedDay=openDay===day;
    const shown=expandedDay?items:items.slice(0,3);
    const lines=shown.map(r=>{
      const time=day===firstDay(r)?kst(r.날짜.start).slice(11):"";
      const label=(time?time+" ":"")+titleOf(r);
      return '<div class="cell-entry"><button class="cal-item status-'+schedStatus(r)+'" data-id="'+esc(r.id)+'" title="'+esc(showDate(r)+" · "+titleOf(r))+'">'+esc(label)+'</button>'+completeButton(r,true)+'</div>';
    }).join("");
    return '<div class="cal-cell'+(day===now?" is-today":"")+'" role="gridcell"><button class="cal-date" data-date="'+day+'" aria-label="'+day+' 일정 추가">'+Number(day.slice(-2))+'</button>'+lines+
      (items.length>3?'<button class="more" data-more="'+day+'" aria-expanded="'+expandedDay+'">'+(expandedDay?"접기":"+"+(items.length-3)+"건")+'</button>':"")+'</div>';
  }
  function drawCalendar(list){
    const {day,monday,sunday,dates,week,monthly}=calendarData();
    const rows=items=>items.length?'<ul class="sched-list">'+items.map(scheduleRow).join("")+'</ul>':'<p class="hint">해당하는 일정이 없습니다.</p>';
    const name=monthName(calMonth);
    const weekToggle=week.length>3?'<button id="week-more" aria-controls="week-records" aria-expanded="'+allWeek+'">'+(allWeek?"접기":'전체 '+week.length+'건 보기')+'</button>':"";
    list.innerHTML='<section><div class="section-head"><h2>이번 주 <small>'+shortDay(monday)+' ~ '+shortDay(sunday)+'</small></h2>'+weekToggle+'</div><div id="week-records">'+rows(allWeek?week:week.slice(0,3))+'</div></section>'+
      '<section><div class="section-head"><h2>'+name+'</h2><div class="month-nav"><button data-delta="-1" aria-label="이전 달">‹</button><button data-delta="0">이번 달</button><button data-delta="1" aria-label="다음 달">›</button></div></div>'+
      '<div class="calendar" role="grid" aria-label="'+name+' 달력">'+weekdays.map(d=>'<div class="cal-head" role="columnheader">'+d+'</div>').join("")+
      dates.map(date=>dayCell(date,monthly,day)).join("")+'</div></section>'+
      '<section><h2>'+name+' 목록 <small>'+monthly.length+'건</small></h2>'+rows(monthly)+'</section>';
    const toggle=$("#week-more");
    if(toggle)toggle.onclick=()=>{
      allWeek=!allWeek;
      openDay="";
      drawCalendar(list);
      $("#week-more").focus({preventScroll:true});
    };
  }
  function calendarTools() {
    const chips=Object.entries(statusLabels).map(([k,name])=>'<button class="chip" data-state="'+k+'" aria-pressed="'+(k===statusFilter)+'">'+name+'</button>').join("");
    $("#tools").innerHTML='<section class="toolbar"><div class="chips" role="group" aria-label="상태 필터">'+chips+'</div><div class="toolbar-actions"><button class="primary" id="new">추가</button><button data-copy="md">마크다운 복사</button><button data-copy="json">JSON 복사</button></div></section>';
    $("#new").onclick=()=>edit(null,null,{date:today(),kind:"일정"});
    $("#tools").querySelectorAll("[data-state]").forEach(b=>b.onclick=()=>{
      statusFilter=b.dataset.state;calendarTools();draw();$("#tools [aria-pressed=true]").focus({preventScroll:true});
    });
    $("#tools").querySelectorAll("[data-copy]").forEach(b=>b.onclick=async()=>{
      const columns=["제목","구분","날짜","분류","상태","시급성","장소","반복 조건","메모"];
      const entries=calendarData().monthly.map(r=>Object.fromEntries(columns.map(k=>[k,k==="날짜"?showDate(r):r[k]||""])));
      const md=a=>"| "+a.map(s=>String(s).replaceAll("|","\\|").replace(/\r?\n/g," ")).join(" | ")+" |";
      const text=b.dataset.copy==="json"?JSON.stringify(entries,null,2):[md(columns),md(columns.map(()=>"---")),...entries.map(r=>md(Object.values(r)))].join("\n");
      try {await navigator.clipboard.writeText(text);$("#saved").textContent="월별 목록 "+entries.length+"건을 복사했습니다."}
      catch {$("#saved").textContent="브라우저에서 클립보드 쓰기를 허용하세요."}
      setTimeout(()=>$("#saved").textContent="",3500);
    });
  }
  function setScheduleView(showCalendar) {
    calendar=showCalendar;
    document.body.classList.toggle("agenda",!calendar);
    document.body.classList.toggle("planner",calendar);
    $("main > .head b").textContent=calendar?"캘린더":"Notion 일정목록";
    if(data){toolbar();draw()}
    window.scrollTo(0,0);
  }
  if(sch) {
    setScheduleView(calendar);
    window.addEventListener("message",e=>{
      if(e.origin!=="https://leeandlee0713.github.io"||e.source!==parent||!["fc:calendar","fc:list"].includes(e.data))return;
      if(calendar!==(e.data==="fc:calendar"))setScheduleView(e.data==="fc:calendar");
    });
  }
  let category="",scope="";
  const domains=["생활","사업","공통"];
  const businessOnly=()=>data.readOnly&&!data.deviceView;
  const scopeList=()=>businessOnly()?["사업"]:[...new Set([...domains,...data.groups.map(g=>g.scope)])];
  function voucherCard(g) {
    const first=g.rows[0],title=first.기록||"제목 없음";
    const status=g.imbalance?"차대 불일치":g.ok?(g.pending?"지급수단 미확인":"확정"):!g.balanced?"차대·분류 확인":!g.linked?"계정·월 연결 확인":"확인 필요";
    const stamp=g.time.slice(0,16).replace("T"," ")||"날짜 미정";
    return '<details class="voucher" name="ledger-vouchers" data-ref="'+esc(first.id)+'"><summary>'+
      '<span class="date">'+esc(stamp)+'<small>'+esc(g.scope)+'</small></span>'+
      '<span class="subject"><b>'+esc(title)+'</b><small>'+esc(g.rows.map(account).join(" · "))+'</small></span>'+
      '<span class="amount">'+won(g.debit||g.credit)+'<small class="'+(g.ok&&!g.pending?"up":"down")+'">'+status+'</small></span></summary>'+
      '<div class="inside"><small>전표 '+esc(first.전표번호||"번호 없음")+' · 차변 '+won(g.debit)+' / 대변 '+won(g.credit)+'</small>'+
      (data.readOnly?g.rows.map(r=>'<p class="line">'+esc([r.차변?"차변":"대변",account(r),won(r.차변||r.대변||0),r.상태].join(" · "))+'</p>').join(""):
      g.rows.map(r=>'<button data-id="'+esc(r.id)+'" class="line">'+esc(r.기록)+'<small>'+esc([r.차변?"차변":"대변",account(r),won(r.차변||r.대변||0),r.생활사업,r.상태].filter(Boolean).join(" · "))+'　수정 ↗</small></button>').join(""))+
      (!data.readOnly&&g.balanced&&g.rows.length===2?'<button data-pair="'+esc(first.id)+'">양쪽 금액 수정</button>':"")+'</div></details>';
  }
  function drawLedger(list,match){
    const groups=groupEntries(data.items).filter(g=>
      (!month||g.day.startsWith(month)) && (!scope||g.scope===scope) &&
      (!filter||(filter==="확정"?g.ok:!g.ok)) && (!category||g.rows.some(r=>r.계정구분===category)) &&
      g.rows.some(r=>match([r.기록,account(r),r.계정구분,r.전표번호,r.판단근거,r.생활사업].join(" "))));
    const verified=groups.filter(g=>g.ok),sum=k=>verified.reduce((n,g)=>n+g[k],0),inc=sum("income"),exp=sum("cost");
    const summary='<section class="sums">'+[["수익",inc],["비용",exp],["순손익",inc-exp]].map(([k,v])=>
      '<div><small>'+k+'</small><strong class="'+(k==="순손익"?amtClass(v):"")+'">'+(verified.length?won(v):"—")+'</strong></div>').join("")+
      '</section><p class="hint">거래일시 최신순 · 검색 결과 '+groups.length+'건 중 확정 '+verified.length+'건 집계 · 확인 필요 '+(groups.length-verified.length)+'건 제외</p>';
    const opened=list.querySelector(".voucher[open]")?.dataset.ref;
    const scroll=new Map([...list.querySelectorAll(".cards")].map(el=>[el.dataset.column,el.scrollTop]));
    if(!groups.length)list.innerHTML=summary+empty;
    else if(!fieldsView)list.innerHTML=summary+groups.map(voucherCard).join("");
    else {
      const names=scope?[scope]:scopeList().filter(k=>domains.includes(k)||groups.some(g=>g.scope===k));
      list.innerHTML=summary+'<div class="lanes'+(scope?' single':'')+'">'+names.map(k=>{
        const rows=groups.filter(g=>g.scope===k);
        return '<section class="lane" aria-label="'+esc(k)+'"><header><h2>'+esc(k)+' <small>'+rows.length+'건</small></h2></header>'+
          '<div class="cards" data-column="'+esc(k)+'">'+(rows.map(voucherCard).join("")||empty)+'</div></section>';
      }).join("")+'</div>';
    }
    for(const el of list.querySelectorAll(".voucher"))if(el.dataset.ref===opened)el.open=true;
    for(const col of list.querySelectorAll(".cards"))col.scrollTop=scroll.get(col.dataset.column)||0;
  }
  const titles={all:"통합 재무보고서",business:"사업 재무보고서",personal:"생활 재무보고서",unresolved:"공통·미분류 내역"};
  const notes={
    all:"생활·사업·공통·미분류를 포함한 전체 장부입니다. 지급수단을 확인 중인 비용은 현금흐름에서 보류합니다.",
    business:"모든 분개가 사업으로 분류된 전표만 합산합니다. 공통비는 배분 승인 후 원장에 사업분이 반영돼야 포함됩니다.",
    personal:"생활로 분류된 전표만 합산합니다. 생활비와 개인 자산 내역은 대표 전용입니다.",
    unresolved:"공통, 미분류, 혼합을 따로 표시합니다. 미분류는 공통이나 사업으로 자동 배분하지 않습니다."
  };
  let view="";
  const reportSection=()=>data.sections?.find(x=>x.view===view)||data;
  const reportId=r=>"FC-"+({all:"M",business:"B",personal:"P",unresolved:"U"})[view]+"-"+r.month.replace("-","");
  const stages=["작성 중","검토 필요","검토 완료","결산 확정"];
  function reportTools(){
    const choices=[data,...(data.sections||[])];
    if(!choices.some(x=>x.view===view)){view=data.view;filter=search=month=""}
    const years=[...new Set(reportSection().items.map(r=>r.month.slice(0,4)))];
    if(!years.includes(month))month="";
    $("#tools").innerHTML='<section class="filing-banner"><span>FOOTBALL COLORS</span><b>공시자료</b>'+
      '<p>내부 검토용 모의 전자공시 · 외부 제출 및 접수 이력 없음</p></section>'+
      '<nav class="reports-nav" aria-label="보고 범위">'+choices.map(s=>'<button data-view="'+s.view+'" aria-pressed="'+(view===s.view)+'">'+titles[s.view]+'</button>').join("")+'</nav>'+
      '<p class="scope-note">'+notes[view]+'</p>'+
      '<div class="actions"><select id="year" aria-label="보고 연도"><option value="">전체 연도</option>'+opts(years,month)+'</select>'+
      '<select id="filter" aria-label="검토 상태"><option value="">전체 상태</option>'+opts(view==="all"?stages:stages.slice(0,2),filter)+'</select>'+
      '<input type="search" id="search" value="'+esc(search)+'" aria-label="공시자료 검색" placeholder="보고서명 · 대상월 · 문서번호"></div>';
    for(const btn of document.querySelectorAll(".reports-nav button"))btn.onclick=()=>{
      if(view===btn.dataset.view)return;
      view=btn.dataset.view;
      filter=search="";
      $("#list").replaceChildren();
      reportTools();draw();
      $('.reports-nav [aria-pressed="true"]').focus({preventScroll:true});
    };
    $("#year").onchange=e=>{month=e.target.value;draw()};
    $("#filter").onchange=e=>{filter=e.target.value;draw()};
    $("#search").oninput=e=>{search=e.target.value;draw()};
  }
  const percent=n=>Number.isFinite(n)?n.toFixed(1)+"%":"—";
  function audit(r){
    if(view!=="all")return '<p>분야별 검토 상태입니다. 월 결산은 통합 재무보고서에서 관리합니다.</p>';
    const warning=r.issues.length?'<p class="attention">추가 확인 필요 · 결산 확정 불가<br>'+r.issues.map(esc).join(" · ")+'</p>':"";
    return '<ol class="closing-steps">'+stages.map((s,i)=>'<li '+(s===r.stage?'aria-current="step"':'')+'>'+s+'</li>').join("")+'</ol>'+
      '<p><b>Notion 결산 대조 · '+r.check+'</b></p>'+warning+
      (r.history.length?'<details class="history"><summary>검토 및 확정 이력 '+r.history.length+'건</summary>'+
       r.history.map(e=>'<p>'+esc(display(e.at))+' · '+esc(e.stage)+' · '+(e.current?"현재 버전":"이전 버전")+'</p>').join("")+'</details>':"");
  }
  function reportDetail(r){
    const prev=moveMonth(r.month,-1), prior=reportSection().items.find(x=>x.month===prev);
    const value=(row,fn)=>row?.included?won(fn(row)):"—";
    const lines=[
      ["수익",x=>x.income],["비용",x=>x.cost],["순손익",x=>x.income-x.cost],
      ["현금 유입",x=>x.inflow],["현금 유출",x=>x.outflow],["순현금흐름",x=>x.inflow-x.outflow]
    ];
    const change=fn=>r.included&&prior?.included&&fn(prior)>0?percent(100*(fn(r)-fn(prior))/fn(prior)):"—";
    const plan=r.nextPlan;
    return '<article class="statement"><header><small>내부 문서번호　'+reportId(r)+'</small>'+
      '<h2>'+titles[view]+'</h2><p>풋볼컬러스　·　'+monthName(r.month)+'　·　모의 공시</p></header>'+
      audit(r)+'<h3>01　집계 내역</h3><p>확정 전표 <b>'+r.included+'건</b> 반영　·　집계 보류 <b class="held">'+r.excluded+'건</b></p>'+
      (r.imbalance?'<p class="down">차대 불일치 '+r.imbalance+'건 · 해당 전표 제외</p>':"")+
      '<p class="payment">지급수단 미확인 <b>'+r.pending+'건 · '+won(r.pendingAmount)+'</b></p>'+
      (r.pending?'<p>금액이 확정된 비용만 손익에 반영했습니다. 지급수단 확인 전까지 현금흐름은 보류하며 미납 부채로 단정하지 않습니다.</p>':"")+
      (r.unassigned?'<p>미분류·혼합 '+r.unassigned+'건 · 반영 비용 '+won(r.unassignedCost)+'</p>':"")+
      '<h3>02　손익 및 현금흐름</h3><table class="financial"><caption>금액 단위 원 · 전월과 비교</caption>'+
      '<thead><tr><th scope="col">항목</th><th scope="col">'+r.month+'</th><th scope="col">'+prev+'</th><th scope="col">증감률</th></tr></thead><tbody>'+
      lines.map(([name,fn])=>'<tr><th scope="row">'+name+'</th><td>'+value(r,fn)+'</td><td>'+value(prior,fn)+'</td><td>'+change(fn)+'</td></tr>').join("")+
      '</tbody></table><p class="small-note">전월 값이 없거나 0 이하이면 증감률을 표시하지 않습니다.</p>'+
      '<h3>03　분야별 비용</h3><table><thead><tr><th>분야</th><th>전표</th><th>비용</th><th>구성비</th></tr></thead><tbody>'+
      r.parts.map(p=>'<tr><th>'+esc(p.scope)+'</th><td>'+p.count+'건</td><td>'+(p.count>p.excluded?won(p.cost):"—")+'</td><td>'+(r.cost>0&&p.count>p.excluded?percent(100*p.cost/r.cost):"—")+'</td></tr>').join("")+
      '</tbody></table><p class="small-note">전표 수는 보류 건을 포함합니다. 비용과 구성비는 해당 보고 범위에서 반영한 순비용 기준입니다.</p>'+
      (r.days.length?'<table><caption>일자별 귀속 확인 · 보류 건수 포함</caption><thead><tr><th>거래일</th><th>분야</th><th>전체 / 보류</th><th>비용</th></tr></thead><tbody>'+
      r.days.map(d=>'<tr><th>'+d.day.slice(5)+'</th><td>'+esc(d.scope)+'</td><td>'+d.count+' / '+d.excluded+'</td><td>'+(d.count>d.excluded?won(d.cost):"—")+'</td></tr>').join("")+'</tbody></table>':"")+
      '<h3>04　다음 달 지출 계획</h3><p>'+(plan?"고정비 "+won(plan.fixed)+" · 고정비 포함 예상 지출 "+won(plan.expected):"등록된 계획 없음")+'</p>'+
      '<p class="small-note">확정 금액과 차대·계정·결산월 연결을 확인한 전표만 집계합니다. 현금성 계정 간 이체는 상계합니다. 내부 검토용이며 회계감사 자료로 사용할 수 없습니다.</p></article>';
  }
  function drawReports(list,match){
    const opened=list.querySelector(".filing[open]")?.dataset.month;
    const current=reportSection();
    const filtered=current.items.filter(r=>(!month||r.month.startsWith(month))&&(!filter||filter===r.stage)&&
      match(["풋볼컬러스 월별 재무보고서",titles[view],r.month,monthName(r.month),reportId(r)].join(" ")));
    const warning=current.undated?'<p class="hint down">보고 대상 월을 정할 수 없는 전표 '+current.undated+'건은 제외했습니다.</p>':"";
    list.innerHTML='<div class="report-count"><b>보고서 '+filtered.length+'건</b><small>보고 대상 월 최신순</small></div>'+warning+
      (filtered.length?'<div class="filing-head"><span>대상월</span><span>보고서명 / 내부 문서번호</span><span>최근 거래일</span><span>'+(view==="all"?"결산":"검토")+' 상태</span></div>'+
        filtered.map(r=>'<details class="filing" name="reports" data-month="'+r.month+'" '+(opened===r.month?'open':'')+'><summary>'+
          '<span class="period">'+r.month+'</span><span><b>'+titles[view]+'</b><small>'+reportId(r)+'</small></span>'+
          '<span class="latest">'+r.latest+'</span><span class="'+(r.stage==="작성 중"?'down':'up')+'">'+r.stage+
          (r.check==="차이 있음"?"<small>결산 불일치</small>":r.stage==="작성 중"?"<small>추가 확인 필요</small>":"")+'</span></summary>'+
          reportDetail(r)+'</details>').join(""):empty)+
      '<p class="hint">Notion 원본 변경 시 다시 집계합니다. 거래명, 메모, 증빙은 공시자료에 표시하지 않습니다.</p>';
  }
  function draw(){
    const list=$("#list"),match=x=>x.toLowerCase().includes(search.toLowerCase().trim());
    if(sch){
      if(calendar)drawCalendar(list);else drawBoard(list,match);
    } else if(reports)drawReports(list,match);
    else drawLedger(list,match);
  }
  const opts=(arr,selected)=>arr.map(x=>'<option value="'+esc(x.id??x)+'" '+((x.id??x)===selected?"selected":"")+'>'+esc(x.title??x)+'</option>').join("");
  function toolbar(){
    if(reports)return reportTools();
    if(calendar)return calendarTools();
    const available=new Set();
    for(const r of sch?activeRows(data.items):data.items){
      const d=sch?r.날짜:r.거래일시;
      const from=kst(d?.start).slice(0,7),until=kst(d?.end).slice(0,7);
      if(!from)continue;
      available.add(from);
      if(sch&&until){
        available.add(until);
        for(let ym=from,i=0;ym<until&&i<240;ym=moveMonth(ym,1),i++)available.add(ym);
      }
    }
    const months=[...available].sort().reverse();
    if(!months.includes(month))month="";
    const select=sch?kinds:["확정","확인 필요"];
    $("#tools").innerHTML='<div class="actions"><select id="filter" aria-label="구분"><option value="">전체</option>'+opts(select,filter)+'</select><select id="month" aria-label="조회 월"><option value="">모든 달</option>'+opts(months,month)+'</select><input type="search" aria-label="검색" placeholder="'+(sch?"제목·장소·분류 검색":"기록·계정·전표 검색")+'" id="search" value="'+esc(search)+'"><button class="primary" id="new">＋ '+(sch?"새 항목":"새 전표")+'</button></div>';
    if(!sch){
      const heading=fieldsView?"분야별 재정장부":"Notion 재정장부";
      $("main > .head b").textContent=heading;
      if(businessOnly()){
        scope="사업";
        $("main > .head b").textContent="사업 전표 · 조회 전용";
        $("#new").remove();
      }else if(data.deviceView){
        $("main > .head b").textContent=heading+" · 조회 전용";
        const unlock=$("#new");
        unlock.id="owner-edit";
        unlock.textContent="패스키로 편집";
        unlock.onclick=()=>openOwner(editChallenge);
      }
      const categories=data.options.계정구분||[];
      if(!categories.includes(category))category="";
      if(!scopeList().includes(scope))scope="";
      $("#filter").setAttribute("aria-label","전표 상태");
      $("#filter").options[0].textContent="전체 상태";
      $("#month").insertAdjacentHTML("afterend",'<select id="scope" aria-label="분야"><option value="">전체 분야</option>'+opts(scopeList(),scope)+'</select>'+
        '<select id="category" aria-label="계정구분"><option value="">모든 계정구분</option>'+opts(categories,category)+'</select>');
      $("#category").onchange=e=>{category=e.target.value;draw()};
      if(businessOnly())$("#scope").disabled=true;
      $("#scope").onchange=e=>{scope=e.target.value;draw()};
    }
    if(sch&&doneTasks().length){
      const cleanup=document.createElement("button");
      cleanup.type="button";cleanup.textContent="완료 과제 "+doneTasks().length+"건 노션 휴지통으로 이동";
      cleanup.onclick=cleanTasks;
      $("#tools .actions").append(cleanup);
    }
    $("#filter").onchange=e=>{filter=e.target.value;draw()};
    $("#month").onchange=e=>{month=e.target.value;draw()};
    $("#search").oninput=e=>{search=e.target.value;draw()};
    if($("#new"))$("#new").onclick=()=>edit();
  }
  let pendingEdit=null;
  async function load(force=false){
    if(busy||$("#edit").open||document.hidden&&!force)return;
    busy=true;$("#refresh").disabled=true;
    $("#info").textContent="노션에서 읽는 중…";
    try {
      const result=await request("list");
      // Refresh the challenge without redrawing a user's search on every poll.
      if(result.deviceView){
        editChallenge=result.editChallenge;
        delete result.editChallenge;
        if(proof){
          forgetOwner();
          feedback("패스키를 확인할 수 없어 조회 전용으로 표시합니다.",true);
        }
      }else editChallenge=null;
      if(!sch&&data&&(data.view!==result.view||data.readOnly!==result.readOnly||data.deviceView!==result.deviceView)){
        filter=month=search=category=scope=view="";
        pendingEdit=null;
        $("#saved").replaceChildren();$("#list").replaceChildren();$("#tools").replaceChildren();
      }
      if(JSON.stringify(result)!==JSON.stringify(data) || (calendar&&kst(new Date(updated).toISOString()).slice(0,10)!==today())){
        data=result;toolbar();draw();
      }
      live=true;updated=Date.now();
      $("#info").className="up";
      $("#info").textContent="연결됨 · "+new Date(updated).toLocaleTimeString("ko-KR",{hour12:false,timeZone:"Asia/Seoul"})+" 기준";
    } catch(e){
      if(!sch){
        data=null;live=false;pendingEdit=null;
        filter=month=search=category=scope=view="";
        $("#tools").replaceChildren();$("#saved").replaceChildren();
        if(!$("#list .lock")){
          $("#list").replaceChildren();
          loginLink();
        }
      }
      err(e.message+(data?" · 직전 조회 결과 표시 중":""));
    }
    finally {
      busy=false;$("#refresh").disabled=false;
      const queued=pendingComplete;pendingComplete=null;
      if(queued&&data&&live){
        const current=data.items.find(x=>x.id===queued.id);
        if(current&&current.v===queued.v&&current.상태===queued.상태)await complete(current);
        else feedback("노션에서 먼저 바뀐 기록입니다. 새 상태를 확인하세요.",true);
      }
      const next=pendingEdit;pendingEdit=null;
      if(next && data && live) {
        const r=next.id?data.items.find(item=>item.id===next.id):null;
        const group=next.pair?groupEntries(data.items).find(g=>g.rows.includes(r)):null;
        if (next.id&&!r || next.pair&&(!group?.balanced || group.rows.length!==2)) err("기록이 변경됐습니다. 새 목록에서 선택하세요.");
        else edit(r,group,next.preset);
      }
    }
  }
  function edit(r,pair,preset={}){
    if(reports || data?.readOnly || !live || completing || $("#edit").open)return;
    if(busy){pendingEdit={id:r?.id,pair:!!pair,preset};return}
    const dialog=$("#edit"),current=r||{},nonce=crypto.randomUUID();
    const oldDate=sch?current.날짜:null;
    const kind=current.구분||preset.kind||filter||"일정";
    const label=(k,html,title=k)=>'<label>'+esc(title)+html+'</label>';
    const input=(k,v="",type="text",attrs="",title=k)=>label(k,'<input type="'+type+'" name="'+k+'" value="'+esc(v)+'" '+attrs+'>',title);
    const select=(k,v,arr=data.options[k],required=false)=>!arr?"":label(k,'<select name="'+k+'" '+(required?"required":"")+'><option value="">선택</option>'+opts(arr,v)+'</select>');
    const areaInput=k=>label(k,'<textarea name="'+k+'" rows="3" maxlength="2000">'+esc(current[k])+'</textarea>');
    const cashInput=v=>input("금액",v,"number",'required min="1" step="1"');
    const dates=(k,x)=>input(k,kst(x).slice(0,10),"date")+input(k+" 시간",kst(x).slice(11),"time");
    let body="";
    if(sch){
      body=input("제목",current.제목,"text",'required maxlength="2000"')+
        '<div class="cols">'+select("구분",kind,kinds,true)+select("상태",current.상태||(kind==="루틴"?"반복":"예정"))+
        dates("시작",oldDate?.start||preset.date)+dates("종료",oldDate?.end)+select("분류",current.분류)+select("시급성",current.시급성)+'</div>'+
        input("장소",current.장소)+input("반복 조건",current["반복 조건"])+areaInput("메모");
    } else if(pair){
      body='<p>'+esc(pair.rows.map(account).join(" / "))+'</p>'+cashInput(pair.debit)+'<p>두 분개의 금액을 같은 값으로 바꿉니다. 처리 중 문제가 생기면 노션에서 양쪽 금액을 대조하세요.</p>';
    } else if(r){
      body='<p>'+esc([dateRange(r.거래일시),account(r),r.상태].join(" · "))+'</p>'+input("기록",r.기록,"text",'required maxlength="2000"')+areaInput("판단근거");
    } else {
      const accounts=data.accounts.map(a=>({id:a.id,title:(a.type||"미분류")+" · "+a.title}));
      body=input("기록","","text",'required maxlength="2000"')+'<div class="cols">'+input("거래일",today(),"date","required")+cashInput("")+
        select("차변",null,accounts,true)+select("대변",null,accounts,true)+
        select("생활사업",null,data.options.생활사업,true)+select("현금흐름",null,data.options.현금흐름,true)+'</div><p class="hint">거래일과 같은 결산월에 두 분개를 ‘확인필요’로 만듭니다. 노션에서 증빙과 현금성 여부를 대조한 뒤 확정하세요.</p>';
    }
    dialog.innerHTML='<form><div class="head"><h2>'+(pair?"전표 금액 수정":r?"기록 수정":sch?"새 항목":"새 전표")+'</h2><button type="button" id="close">닫기</button></div>'+body+'<p id="issue" class="error" role="alert"></p><div class="head">'+(r?link(r):'<small>노션 원본에 기록됩니다.</small>')+'<button class="primary" type="submit">노션에 저장</button></div></form>';
    const form=dialog.querySelector("form"), init=Object.fromEntries(new FormData(form));
    const close=$("#close"),submit=form.querySelector("button[type=submit]");
    close.onclick=()=>dialog.close();
    dialog.oncancel=e=>{if(busy)e.preventDefault()};
    dialog.onclose=()=>{dialog.replaceChildren()};
    dialog.showModal();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      const f=Object.fromEntries(new FormData(form));
      const warn=x=>{$("#issue").textContent=x};
      let op=r?"edit":"create",params={};
      if(pair){
        if(+f.금액===pair.debit)return warn("금액이 그대로입니다.");
        op="amount";params={ref:r.전표번호,value:+f.금액,rows:pair.rows.map(({id,v,차변,대변})=>({id,v,차변,대변}))};
      } else if(sch||r){
        const changes={},previous={};
        const names=sch?["제목","분류","상태","시급성","구분","장소","반복 조건","메모"]:["기록","판단근거"];
        for(const k of names){
          if(k in f && (r?init[k]!==f[k]:!!f[k])){
            changes[k]=f[k];if(r)previous[k]=r[k];
          }
        }
        if(sch && ((!r&&f.시작)||["시작","종료","시작 시간","종료 시간"].some(k=>init[k]!==f[k]))){
          if(!f.시작&&(f.종료||f["시작 시간"]||f["종료 시간"]))return warn("시작 날짜를 정하세요.");
          if(f["종료 시간"]&&!f.종료) f.종료=f.시작;
          if(f.종료&&!!f["시작 시간"]!==!!f["종료 시간"])return warn("시작과 종료 시간을 모두 채우거나 둘 다 비워 주세요.");
          const timed=k=>f[k]?(f[k]+(f[k+" 시간"]?"T"+f[k+" 시간"]+":00+09:00":"")):null;
          changes.날짜=f.시작?{start:timed("시작"),end:timed("종료")}:null;
          if(r)previous.날짜=r.날짜;
        }
        if(!Object.keys(changes).length)return warn("변경된 항목이 없습니다.");
        params={id:r?.id,v:r?.v,changes,previous};
      } else {
        const m=data.months.find(a=>a.title===f.거래일.slice(0,7));
        if(!m)return warn("해당 결산월을 먼저 노션에 추가하세요.");
        if(f.차변===f.대변)return warn("차변과 대변은 다른 계정을 선택하세요.");
        params={nonce,title:f.기록,date:{start:f.거래일},debit:f.차변,credit:f.대변,value:+f.금액,month:m.id,scope:f.생활사업,flow:f.현금흐름};
      }
      busy=true;submit.disabled=close.disabled=true;submit.textContent="저장 중…";warn("");
      try {
        const result=await request(op,params);
        if(sch&&calendar&&params.changes.날짜?.start)calMonth=params.changes.날짜.start.slice(0,7);
        if(sch)statusFilter="all";
        dialog.close();busy=false;filter="";month="";search="";scope="";category="";data=null;
        $("#list").replaceChildren();$("#tools").replaceChildren();
        if(result.trashed===false)feedback("완료 과제의 휴지통 이동을 확인하지 못했습니다. 새로고침 후 확인하세요.",true);
        else feedback(result.trashed?"완료한 과제를 노션 휴지통으로 옮겼습니다.":"노션에 저장했습니다.");
        await load(true);
      } catch(ex){
        if(dialog.open)warn(ex.message+" 저장 결과가 불분명하면 다시 입력하기 전에 노션을 확인하세요.");
      } finally {busy=false;submit.disabled=close.disabled=false;submit.textContent="노션에 저장"}
    };
  }
  $("#list").onclick=e=>{
    const b=e.target.closest("button");
    if(!b||!data)return;
    if(sch){
      if(b.dataset.complete)return complete(data.items.find(x=>x.id===b.dataset.complete));
      if(b.dataset.date)return edit(null,null,{date:b.dataset.date,kind:"일정"});
      if(b.dataset.kind)return edit(null,null,{kind:b.dataset.kind});
      if(b.dataset.delta!==undefined){
        const delta=Number(b.dataset.delta);
        calMonth=delta?moveMonth(calMonth,delta):today().slice(0,7);
        openDay="";draw();
        $("#list [data-delta='"+delta+"']").focus({preventScroll:true});
        return;
      }
      if(b.dataset.more){
        const d=b.dataset.more;
        openDay=openDay===d?"":d;
        allWeek=false;
        draw();$("#list [data-more='"+d+"']").focus({preventScroll:true});return;
      }
    }
    const r=data.items.find(x=>x.id===(b.dataset.id||b.dataset.pair));
    if(r) edit(r,b.dataset.pair?groupEntries(data.items).find(g=>g.rows.includes(r)):null);
  };
  $("#refresh").onclick=()=>load(true);
  const check=()=>{if(live&&!document.hidden&&Date.now()-updated>15000)load()};
  window.addEventListener("focus",check);
  document.addEventListener("visibilitychange",check);
  window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
  setInterval(()=>{if(live)load()},60000);
  await load(true);
}
start().catch(()=>{document.querySelector("#info").textContent="노션 화면 초기화에 실패했습니다."});`;
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow, noarchive","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors https://leeandlee0713.github.io"};
    const send=(body,status=200,type="application/json")=>new Response(type==="application/json"?JSON.stringify(body):body,{status,headers:{...headers,"Content-Type":type+"; charset=utf-8"}});
    if(req.method==="GET"&&["/owner-register","/owner-passkey.js"].includes(url.pathname)){
      headers["Content-Security-Policy"]="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
      return passkeyPage(url,send);
    }
    if(req.method==="GET" && ["/schedule","/ledger","/disclosure"].includes(url.pathname)){
      const title=url.pathname==="/schedule"?"일정목록":url.pathname==="/disclosure"?"공시자료":"재정장부";
      return send(markup.replace("__TITLE__",title),200,"text/html");
    }
    if(req.method==="GET"&&url.pathname==="/client.js")return send(client,200,"text/javascript");
    if(req.method!=="POST" || !["/sync","/finance/sync"].includes(url.pathname))return send({},404);
    if(req.headers.get("Origin")!==url.origin || req.headers.get("Content-Type")!=="application/json")return send({},403);
    if(Number(req.headers.get("Content-Length"))>48000)return send({},413);
    const trace={step:"인증"};
    try {
      const body=await req.text();
      const device=body.length<=48000&&await authorized(req,env,body);
      if(!device)return send({},403);
      const q=JSON.parse(body);
      if((q?.area==="schedule")!==(url.pathname==="/sync"))return send({},403);
      let role="schedule";
      if(q?.area!=="schedule"){
        if(env.OWNER_PASSKEY){
          if(await verifyOwner(req,env,device))role="owner";
          else if(isLedgerList(q))role="device";
          else return send(await issueChallenge(env,url.origin,device),401);
        }else role=await financeIdentity(req,env,device);
      }
      if(!role)return send({},403);
      const result=await handle(env,q,role,trace);
      if(role==="device")result.editChallenge=await issueChallenge(env,url.origin,device);
      return send(result);
    } catch(e) {
      return e.known?send({error:e.message},e.status):send({error:"연결 오류 · "+trace.step+" ("+(e instanceof SyntaxError?"형식":e instanceof TypeError?"처리":"통신")+")"},502);
    }
  }
};
