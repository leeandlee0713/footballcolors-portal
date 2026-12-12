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
  function draw(){
    const list=$("#list"),match=x=>x.toLowerCase().includes(search.toLowerCase().trim());
    if(sch){
      if(calendar)drawCalendar(list);else drawBoard(list,match);
    } else {
      const groups=groupEntries(data.items).filter(g=>!month||g.day.startsWith(month));
      const verified=groups.filter(g=>g.ok),sum=k=>verified.reduce((n,g)=>n+g[k],0),inc=sum("income"),exp=sum("cost");
      let content='<section class="sums">'+[["수익",inc],["비용",exp],["순손익",inc-exp]].map(([k,v])=>'<div><small>'+k+'</small><strong class="'+(k==="순손익"?amtClass(v):"")+'">'+won(v)+'</strong></div>').join("")+'</section><p class="hint">확정 전표 '+verified.length+'건 집계 · 확인 필요 또는 불균형 '+(groups.length-verified.length)+'건 제외 · 자산 이체는 손익에서 제외</p>';
      content+=groups.filter(g=>(!filter||(filter==="확정"?g.ok:!g.ok)) && g.rows.some(r=>match([r.기록,account(r),r.전표번호,r.판단근거,r.생활사업].join(" ")))).map(g=>{
        const first=g.rows[0],title=first.기록||"제목 없음";
        return '<details class="voucher" name="ledger-vouchers"><summary><span class="date">'+esc(g.day||"날짜 미정")+'</span><span class="subject"><b>'+esc(title)+'</b><small>'+esc(g.rows.map(account).join(" · "))+'</small></span><span class="amount">'+won(g.debit)+'<small class="'+(g.ok?"up":"down")+'">'+(g.ok?"확정":g.balanced?"확인 필요":"차대·분류 확인")+'</small></span></summary><div class="inside"><small>전표 '+esc(first.전표번호||"번호 없음")+' · 차변 '+won(g.debit)+' / 대변 '+won(g.credit)+'</small>'+
        g.rows.map(r=>'<button data-id="'+r.id+'" class="line">'+esc(r.기록)+'<small>'+esc([r.차변?"차변":"대변",account(r),won(r.차변||r.대변||0),r.생활사업,r.상태].filter(Boolean).join(" · "))+'　수정 ↗</small></button>').join("")+
        (g.balanced&&g.rows.length===2?'<button data-pair="'+first.id+'">양쪽 금액 수정</button>':"")+'</div></details>';
      }).join("")||empty;
      list.innerHTML=content;
    }
  }
  const opts=(arr,selected)=>arr.map(x=>'<option value="'+esc(x.id??x)+'" '+((x.id??x)===selected?"selected":"")+'>'+esc(x.title??x)+'</option>').join("");
  function toolbar(){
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
    if(sch&&doneTasks().length){
      const cleanup=document.createElement("button");
      cleanup.type="button";cleanup.textContent="완료 과제 "+doneTasks().length+"건 노션 휴지통으로 이동";
      cleanup.onclick=cleanTasks;
      $("#tools .actions").append(cleanup);
    }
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
      if(JSON.stringify(result)!==JSON.stringify(data) || (calendar&&kst(new Date(updated).toISOString()).slice(0,10)!==today())){
        data=result;toolbar();draw();
      }
      live=true;updated=Date.now();
      $("#info").className="up";
      $("#info").textContent="연결됨 · "+new Date(updated).toLocaleTimeString("ko-KR",{hour12:false,timeZone:"Asia/Seoul"})+" 기준";
    } catch(e){err(e.message+(data?" · 직전 조회 결과 표시 중":""))}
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
    if(!live || completing || $("#edit").open)return;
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
        dialog.close();busy=false;filter="";month="";search="";data=null;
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
    if(req.method==="GET" && ["/schedule","/ledger"].includes(url.pathname))return send(markup.replace("__TITLE__",url.pathname==="/schedule"?"일정목록":"재정장부"),200,"text/html");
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
