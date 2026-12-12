// Football Colors | private Notion bridge. Deploy this module on its own origin.
// SOURCES: JSON object with schedule, ledger, accounts, months database IDs.
// DEVICES: comma-separated SHA-256 fingerprints of explicitly enrolled public keys.
// NOTION_TOKEN: Cloudflare encrypted secret. No record storage, no CORS, no token in browser.
const enc = new TextEncoder();
const validID = id => typeof id === "string" && /^[a-f0-9]{32}$/i.test(id.replaceAll("-",""));
const clean = id => id.replaceAll("-","");
const stop = (message, status=400) => { throw Object.assign(new Error(message),{status, known:true}) };
const conflict = () => stop("노션에서 먼저 변경된 항목입니다. 편집을 닫고 새로고침한 뒤 다시 확인하세요.",409);
const bad = () => stop("입력한 항목을 확인하세요.");
const hex = bytes => Array.from(new Uint8Array(bytes), v=>v.toString(16).padStart(2,"0")).join("");
async function authorized(req, env, body) {
  try {
    const ts = req.headers.get("X-Time");
    if (!ts || !Number.isSafeInteger(+ts) || Math.abs(Date.now()-Number(ts))>90000) return false;
    const bytes = name => Uint8Array.from(atob(req.headers.get(name)||""),s=>s.charCodeAt(0));
    const raw = bytes("X-Device");
    if (raw.length!==65 || !String(env.DEVICES||"").split(/[\s,]+/).includes(hex(await crypto.subtle.digest("SHA-256",raw)))) return false;
    const key = await crypto.subtle.importKey("raw",raw,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    return await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,bytes("X-Sign"),enc.encode(ts+"\n"+body));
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
async function handle(env, q, trace={}) {
  trace.step="원본 설정";
  const key=q.area;
  if (!["schedule","ledger"].includes(key)) bad();
  const sch=key==="schedule";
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
  const related=async name=>(await query(await source(name))).map(p=>{
    const a=p.properties;
    return {id:p.id, title:val(Object.values(a).find(f=>f.type==="title")),type:val(a["계정구분"]||a["구분"]||a["계정 유형"]),cash:val(a["현금성"])};
  });
  if (q.op==="list") {
    const items=(await query(sid)).map(pack);
    const extras=sch?{}:{accounts:await related("accounts"),months:await related("months")};
    return {items,options:options(schema),...extras};
  }
  if (sch && q.op==="create") {
    if (!["일정","과제","루틴"].includes(q.changes?.구분) || !q.changes.제목) bad();
    const a={...q.changes};
    if (options(schema).출처?.includes("알리미")) a.출처="알리미";
    return {saved:pack(await add(fields(schema,a,scheduleKeys.filter(k=>k!=="유형"))))};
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
    return {saved:pack(await patch(q.id,fields(schema,q.changes,allowed)))};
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
</style><script src="/client.js" defer></script></head><body><main><div class="head"><div><b>Notion · __TITLE__</b><span id="info" role="status">브라우저 확인 중…</span></div><button id="refresh">새로고침 ↻</button></div><div id="saved" role="status"></div><div id="tools"></div><div id="list"></div><dialog id="edit"></dialog></main></body></html>`;
const client = String.raw`async function start() {
  const $=s=>document.querySelector(s);
  const sch=location.pathname==="/schedule",area=sch?"schedule":"ledger";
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
    err("기기 인증 정보를 저장할 수 없습니다. 일반 창에서 사이트 데이터 저장을 허용하거나 별도 창을 이용하세요.");
    return;
  }
  let data, busy=false, filter="",search="",month="",updated=0,live=false;
  const won=x=>x.toLocaleString("ko-KR")+"원";
  const kst=x=>!x?"":x.length===10?x:new Date(Date.parse(x)+32400000).toISOString().slice(0,16);
  const today=()=>kst(new Date().toISOString()).slice(0,10);
  const display=x=>kst(x).replace("T"," ");
  const dateRange=d=>d?display(d.start)+(d.end?" – "+display(d.end):""):"날짜 미정";
  async function request(op,params={}) {
    const body=JSON.stringify({op,area,...params}),ts=String(Date.now());
    const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},keys.privateKey,enc.encode(ts+"\n"+body));
    const res=await fetch("/sync",{method:"POST",cache:"no-store",credentials:"omit",redirect:"error",headers:{"Content-Type":"application/json","X-Device":b64(raw),"X-Time":ts,"X-Sign":b64(sig)},body,signal:AbortSignal.timeout(50000)});
    if(res.status===403){
      live=false;data=null;$("#edit").close();$("#edit").replaceChildren();$("#tools").replaceChildren();
      $("#list").innerHTML='<section class="lock"><h2>기기 등록이 필요합니다</h2><p>등록된 브라우저에서만 노션 기록을 읽고 수정할 수 있습니다.</p><details><summary>브라우저 등록 코드</summary><code>'+fp+'</code><p>관리자는 본인이 사용하는 기기의 코드만 서버의 DEVICES 목록에 추가하세요. 등록 후 새로고침해 주세요.</p></details></section>';
      throw Error("미등록 기기 · 비공개");
    }
    const out=await res.json().catch(()=>{throw Error("서버 응답 형식이 올바르지 않습니다. 새로고침하세요.")});
    if(res.ok && op==="list" && !Array.isArray(out.items))throw Error("목록을 받지 못했습니다. 다시 조회하세요.");
    if(!res.ok) throw Error(out.error||"노션 연결에 실패했습니다.");
    return out;
  }
  function groupEntries(items) {
    const buckets=new Map();
    for(const r of items){
      const ref=r.전표번호?.trim()||r.id;
      if(!buckets.has(ref)) buckets.set(ref,[]);
      buckets.get(ref).push(r);
    }
    return [...buckets.values()].map(rows=>{
      const first=rows[0], day=kst(first.거래일시?.start).slice(0,10);
      let debit=0,credit=0,income=0,cost=0;
      for(const r of rows){
        const d=r.차변||0,c=r.대변||0;
        debit+=d;credit+=c;
        if(r.계정구분==="수익") income+=c-d;
        if(r.계정구분==="비용") cost+=d-c;
      }
      const balanced=!!first.전표번호?.trim() && rows.length>=2 && debit===credit && debit>0 && rows.every(r=>r.전표번호===first.전표번호&&day && kst(r.거래일시?.start).slice(0,10)===day && r.계정구분 && ((r.차변>0&&!r.대변)||(r.대변>0&&!r.차변)));
      return {rows,day,balanced,debit,credit,cost,income,ok:balanced&&rows.every(r=>r.상태==="확정")};
    }).sort((a,b)=>b.day.localeCompare(a.day));
  }
  const amtClass=(v)=>v<0?"down":"up";
  const link=r=>'<a rel="noopener noreferrer" target="_blank" href="https://www.notion.so/'+r.id.replaceAll("-","")+'">노션에서 열기 ↗</a>';
  const account=r=>data.accounts.find(a=>a.id===r.계정?.[0])?.title||r.계정구분||"미분류";
  const empty='<p class="empty">조건에 맞는 기록이 없습니다.</p>';
  function draw(){
    const list=$("#list"),match=x=>x.toLowerCase().includes(search.toLowerCase().trim());
    if(sch){
      const rows=data.items.filter(r=>(!filter||r.구분===filter)&&(!month||kst(r.날짜?.start).startsWith(month)||!r.날짜||kst(r.날짜?.start).slice(0,7)<month&&kst(r.날짜?.end).slice(0,7)>=month)&&match([r.제목,r.장소,r.메모,r.분류,r.상태,r["반복 조건"],r.유형].join(" ")));
      const rank=r=>[["완료","취소","지난 일정"].includes(r.상태)?"3":!r.날짜?"1":kst(r.날짜.end||r.날짜.start).slice(0,10)<today()?"2":"0",kst(r.날짜?.start)].join("/");
      rows.sort((a,b)=>rank(a).localeCompare(rank(b)));
      list.innerHTML='<p class="hint">'+rows.length+'건 · 한국 시간 기준'+(month?" · 날짜 미정 포함":"")+'</p>'+ (rows.map(r=>
        '<button class="item" data-id="'+r.id+'"><span class="date">'+esc(dateRange(r.날짜))+'</span><span class="subject"><b>'+esc(r.제목||"제목 없음")+'</b><small>'+esc([r.구분,r.분류,r.시급성,r.장소,r["반복 조건"],r.유형?.join(" · ")].filter(Boolean).join(" · "))+'</small></span><span class="state '+(r.상태==="완료"?"done":"")+'">'+esc(r.상태||"수정")+'</span></button>').join("")||empty);
    } else {
      const groups=groupEntries(data.items).filter(g=>!month||g.day.startsWith(month));
      const verified=groups.filter(g=>g.ok),sum=k=>verified.reduce((n,g)=>n+g[k],0),inc=sum("income"),exp=sum("cost");
      let content='<section class="sums">'+[["수익",inc],["비용",exp],["순손익",inc-exp]].map(([k,v])=>'<div><small>'+k+'</small><strong class="'+(k==="순손익"?amtClass(v):"")+'">'+won(v)+'</strong></div>').join("")+'</section><p class="hint">확정 전표 '+verified.length+'건 집계 · 확인 필요 또는 불균형 '+(groups.length-verified.length)+'건 제외 · 자산 이체는 손익에서 제외</p>';
      content+=groups.filter(g=>(!filter||(filter==="확정"?g.ok:!g.ok)) && g.rows.some(r=>match([r.기록,account(r),r.전표번호,r.판단근거,r.생활사업].join(" ")))).map(g=>{
        const first=g.rows[0],title=first.기록||"제목 없음";
        return '<details class="voucher"><summary><span class="date">'+esc(g.day||"날짜 미정")+'</span><span class="subject"><b>'+esc(title)+'</b><small>'+esc(g.rows.map(account).join(" · "))+'</small></span><span class="amount">'+won(g.debit)+'<small class="'+(g.ok?"up":"down")+'">'+(g.ok?"확정":g.balanced?"확인 필요":"차대·분류 확인")+'</small></span></summary><div class="inside"><small>전표 '+esc(first.전표번호||"번호 없음")+' · 차변 '+won(g.debit)+' / 대변 '+won(g.credit)+'</small>'+
        g.rows.map(r=>'<button data-id="'+r.id+'" class="line">'+esc(r.기록)+'<small>'+esc([r.차변?"차변":"대변",account(r),won(r.차변||r.대변||0),r.생활사업,r.상태].filter(Boolean).join(" · "))+'　수정 ↗</small></button>').join("")+
        (g.balanced&&g.rows.length===2?'<button data-pair="'+first.id+'">양쪽 금액 수정</button>':"")+'</div></details>';
      }).join("")||empty;
      list.innerHTML=content;
    }
  }
  const opts=(arr,selected)=>arr.map(x=>'<option value="'+esc(x.id??x)+'" '+((x.id??x)===selected?"selected":"")+'>'+esc(x.title??x)+'</option>').join("");
  function toolbar(){
    const months=[...new Set(data.items.map(r=>kst((sch?r.날짜:r.거래일시)?.start).slice(0,7)).filter(Boolean))].sort().reverse();
    if(!months.includes(month))month="";
    const select=sch?["일정","과제","루틴"]:["확정","확인 필요"];
    $("#tools").innerHTML='<div class="actions"><select id="filter" aria-label="구분"><option value="">전체</option>'+opts(select,filter)+'</select><select id="month" aria-label="조회 월"><option value="">모든 달</option>'+opts(months,month)+'</select><input type="search" aria-label="검색" placeholder="'+(sch?"제목·장소·분류 검색":"기록·계정·전표 검색")+'" id="search" value="'+esc(search)+'"><button class="primary" id="new">＋ '+(sch?"새 항목":"새 전표")+'</button></div>';
    $("#filter").onchange=e=>{filter=e.target.value;draw()};
    $("#month").onchange=e=>{month=e.target.value;draw()};
    $("#search").oninput=e=>{search=e.target.value;draw()};
    $("#new").onclick=()=>edit();
  }
  let pendingEdit=null;
  async function load(force=false){
    if(busy||$("#edit").open||document.hidden&&!force)return;
    busy=true;$("#refresh").disabled=true;
    $("#info").textContent="노션에서 읽는 중…";
    try {
      const result=await request("list");
      if(JSON.stringify(result)!==JSON.stringify(data)){
        data=result;toolbar();draw();
      }
      live=true;updated=Date.now();
      $("#info").className="up";
      $("#info").textContent="연결됨 · "+new Date(updated).toLocaleTimeString("ko-KR",{hour12:false,timeZone:"Asia/Seoul"})+" 기준";
    } catch(e){err(e.message+(data?" · 직전 조회 결과 표시 중":""))}
    finally {
      busy=false;$("#refresh").disabled=false;
      const next=pendingEdit;pendingEdit=null;
      if(next && data && live) {
        const r=next.id?data.items.find(item=>item.id===next.id):null;
        const group=next.pair?groupEntries(data.items).find(g=>g.rows.includes(r)):null;
        if (next.id&&!r || next.pair&&(!group?.balanced || group.rows.length!==2)) err("기록이 변경됐습니다. 새 목록에서 선택하세요.");
        else edit(r,group);
      }
    }
  }
  function edit(r,pair){
    if(!live || $("#edit").open)return;
    if(busy){pendingEdit={id:r?.id,pair:!!pair};return}
    const dialog=$("#edit"),current=r||{},nonce=crypto.randomUUID();
    const oldDate=sch?current.날짜:null;
    const label=(k,html,title=k)=>'<label>'+esc(title)+html+'</label>';
    const input=(k,v="",type="text",attrs="",title=k)=>label(k,'<input type="'+type+'" name="'+k+'" value="'+esc(v)+'" '+attrs+'>',title);
    const select=(k,v,arr=data.options[k],required=false)=>!arr?"":label(k,'<select name="'+k+'" '+(required?"required":"")+'><option value="">선택</option>'+opts(arr,v)+'</select>');
    const areaInput=k=>label(k,'<textarea name="'+k+'" rows="3" maxlength="2000">'+esc(current[k])+'</textarea>');
    const cashInput=v=>input("금액",v,"number",'required min="1" step="1"');
    const dates=(k,x)=>input(k,kst(x).slice(0,10),"date")+input(k+" 시간",kst(x).slice(11),"time");
    let body="";
    if(sch){
      body=input("제목",current.제목,"text",'required maxlength="2000"')+
        '<div class="cols">'+select("구분",current.구분||filter||"일정",["일정","과제","루틴"],true)+select("상태",current.상태||(filter==="루틴"?"반복":"예정"))+
        dates("시작",oldDate?.start)+dates("종료",oldDate?.end)+select("분류",current.분류)+select("시급성",current.시급성)+'</div>'+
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
        if(sch && ["시작","종료","시작 시간","종료 시간"].some(k=>init[k]!==f[k])){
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
        await request(op,params);
        dialog.close();busy=false;filter="";month="";search="";data=null;
        $("#list").replaceChildren();$("#tools").replaceChildren();
        $("#saved").textContent="노션에 저장했습니다.";
        setTimeout(()=>$("#saved").textContent="",6000);
        await load(true);
      } catch(ex){
        if(dialog.open)warn(ex.message+" 저장 결과가 불분명하면 다시 입력하기 전에 노션을 확인하세요.");
      } finally {busy=false;submit.disabled=close.disabled=false;submit.textContent="노션에 저장"}
    };
  }
  $("#list").onclick=e=>{
    const b=e.target.closest("button");
    if(!b||!data)return;
    const r=data.items.find(x=>x.id===(b.dataset.id||b.dataset.pair));
    if(r) edit(r,b.dataset.pair?groupEntries(data.items).find(g=>g.rows.includes(r)):null);
  };
  $("#refresh").onclick=()=>load(true);
  const check=()=>{if(live&&Date.now()-updated>15000)load()};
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
    if(req.method==="GET" && ["/schedule","/ledger"].includes(url.pathname))return send(markup.replace("__TITLE__",url.pathname==="/schedule"?"일정·과제·루틴":"재정장부"),200,"text/html");
    if(req.method==="GET"&&url.pathname==="/client.js")return send(client,200,"text/javascript");
    if(req.method!=="POST" || url.pathname!=="/sync")return send({},404);
    if(req.headers.get("Origin")!==url.origin || req.headers.get("Content-Type")!=="application/json")return send({},403);
    if(Number(req.headers.get("Content-Length"))>48000)return send({},413);
    const trace={step:"인증"};
    try {
      const body=await req.text();
      if(body.length>48000 || !await authorized(req,env,body))return send({},403);
      return send(await handle(env,JSON.parse(body),trace));
    } catch(e) {
      return e.known?send({error:e.message},e.status):send({error:"연결 오류 · "+trace.step+" ("+(e instanceof SyntaxError?"형식":e instanceof TypeError?"처리":"통신")+")"},502);
    }
  }
};
