// Research notes are separate from personal tasks, exports and approval counts.
const base='tasks/market', group=base+'/competitors', item=group+'/nextteam';
const route=()=>location.hash.replace(/^#\/(easy\/)?/,'').replace(/\/$/,'');
// Store only a validated, non-extractable decrypt key. Never persist link text or report data.
let linkCode='', temporaryKey=null;
export function forgetResearch(){linkCode='';temporaryKey=null}
function browserKey(operation,key){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('fc-portal:research',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('keys');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      try{
        const tx=db.transaction('keys',operation==='get'?'readonly':'readwrite');
        const keys=tx.objectStore('keys');
        const action=operation==='put'?keys.put(key,item):keys[operation](item);
        tx.oncomplete=()=>resolve(action.result);
        tx.onabort=()=>reject(tx.error);
      }catch(error){reject(error)}
      finally{db.close()}
    };
  });
}
const changes=typeof BroadcastChannel==='function'?new BroadcastChannel('fc-portal:research'):null;
if(changes)changes.onmessage=({data})=>{
  if(data!=='forget')return;
  forgetResearch();
  const root=document.querySelector('[data-research]');
  if(root)unlockPanel(root);
};
export function readReportLink(){
  const [path,secret]=location.hash.split('~');
  if(path.replace(/^#\/(easy\/)?/,'')!==item || !secret)return;
  history.replaceState(history.state,'',path);
  linkCode=secret;
}
export function marketTabs(link,on=false){
  return `<nav class="mk-tabs" aria-label="업무 보드 카테고리">
    <a href="${link('tasks')}" ${on?'':'aria-current="page"'}>전체 업무</a>
    <a href="${link(base)}" ${on?'aria-current="page"':''}>시장분석</a>
  </nav>`;
}
export function marketBoard(link){
  const path=route();
  if(![base,group,item].includes(path))return '';
  const crumb=(id,title)=>id===path?`<strong aria-current="page">${title}</strong>`:`<a href="${link(id)}">${title}</a>`;
  const trail=[crumb(base,'시장분석')];
  if(path!==base)trail.push(crumb(group,'경쟁자분석'));
  if(path===item)trail.push(crumb(item,'넥스트팀'));
  const list=path===base;
  return marketTabs(link,true)+`<section class="market-section">
    <nav aria-label="분석 위치" class="mk-trail">${trail.join('<span aria-hidden="true">/</span>')}</nav>
    ${path===item?'<div data-research></div>':`
      <a class="mk-index" href="${link(list?group:item)}">
       <span><small>${list?'분석 자료 1건':'기업 분석 01'}</small>
       <b>${list?'경쟁자분석':'넥스트팀'}</b>
       <span>${list?'기업별 서비스, 수익 구조, 운영 주체와 법적 쟁점':'사업 구조 · 대표 이력 · 관련 사업체 · 풋볼컬러스 시사점'}</span></span>
       <span aria-hidden="true">→</span>
      </a>`}
  </section>`;
}
function unlockPanel(root,message=''){
  root.innerHTML=`<form class="mk-locked" autocomplete="off">
    <small>경쟁자분석 01</small><h2>넥스트팀</h2>
    <p>처음 한 번만 전용 링크를 열거나 열람 키를 입력하세요. 이후 이 브라우저에서는 보고서가 바로 열립니다.</p>
    <label for="mk-key">보고서 열람 키</label>
    <div><input type="password" id="mk-key" spellcheck="false" autocapitalize="none" autocomplete="off" required><button type="submit">열기</button></div>
    <p role="status" aria-live="polite"></p>
    <small>개인 기기에서만 사용하세요. 보고서에서 ‘자동 열람 해제’를 누르면 다시 잠깁니다.</small>
  </form>`;
  const form=root.querySelector('form');
  form.querySelector('[role="status"]').textContent=message;
  form.onsubmit=e=>{
    e.preventDefault();
    const input=form.querySelector('input');
    const code=input.value.trim().split('~').pop();
    input.value='';
    if(code)openReport(root,code);
  };
}
async function importKey(code){
  if(!/^[a-f0-9]{32}$/i.test(code))throw Error('key');
  const bytes=Uint8Array.from(code.match(/../g),part=>Number.parseInt(part,16));
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
}
async function decrypt(key){
  const result=await fetch(new URL('../data/market-01.enc',import.meta.url),{referrerPolicy:'no-referrer'});
  if(!result.ok)throw Error('load');
  const data=Uint8Array.from(atob(await result.text()),ch=>ch.charCodeAt(0));
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},key,data.slice(12));
  return JSON.parse(new TextDecoder().decode(clear));
}
function add(parent,tag,txt,cls){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(txt)el.textContent=txt;
  parent.append(el);return el;
}
function reportView(root,doc,remembered){
  root.replaceChildren();
  const head=add(root,'header','','mk-head');
  const text=add(head,'div');
  add(text,'small',doc.date+'   /   내부 검토');
  add(text,'h2',doc.title);
  add(text,'p',doc.lead);
  const stop=add(head,'button',remembered?'자동 열람 해제':'잠그기');
  if(!remembered)add(text,'p','브라우저 저장이 제한되어 다음 방문에는 전용 링크가 필요합니다.');
  stop.onclick=async()=>{
    stop.disabled=true;
    forgetResearch();
    try{
      if(remembered)await browserKey('delete');
    }catch{
      stop.disabled=false;
      add(text,'p','자동 열람을 해제하지 못했습니다. 이 사이트의 저장 권한을 확인해 주세요.');
      return;
    }
    changes?.postMessage('forget');
    if(!head.isConnected)return;
    unlockPanel(root);
    root.querySelector('input').focus();
  };
  const stats=add(root,'dl','','mk-stats');
  for(const [label,value] of doc.stats){
    const stat=add(stats,'div');
    add(stat,'dt',label);add(stat,'dd',value);
  }
  const toolbar=add(root,'div','','mk-tools');
  add(toolbar,'h3','조사 내용과 근거');
  const toggle=add(toolbar,'button','모두 펼치기');
  toggle.onclick=()=>{
    const open=!!root.querySelector('details:not([open])');
    root.querySelectorAll('details').forEach(d=>d.open=open);
  };
  doc.sections.forEach(({title,rows,sources},idx)=>{
    const part=add(root,'details','','mk-part');
    part.open=idx===0;
    part.ontoggle=()=>toggle.textContent=root.querySelector('details:not([open])')?'모두 펼치기':'모두 접기';
    const label=add(part,'summary');
    add(label,'small',String(idx+1).padStart(2,'0'));add(label,'span',title);
    const body=add(part,'dl');
    for(const [name,note] of rows){
      const row=add(body,'div');
      add(row,'dt',name);add(row,'dd',note);
    }
    const refs=add(part,'div','','mk-refs');
    for(const [name,url] of sources){
      if(!url.startsWith('https://'))continue;
      const ref=add(refs,'a',name+' ↗');
      ref.href=url;ref.rel='noopener noreferrer';ref.target='_blank';
    }
  });
  add(root,'p',doc.note,'mk-foot');
}
export function mountResearch(root){
  const code=linkCode;
  linkCode='';
  openReport(root,code);
}
async function openReport(root,code){
  root.replaceChildren();
  const status=add(root,'p','보고서를 여는 중입니다.','note');
  status.setAttribute('role','status');
  try{
    const key=code?await importKey(code):temporaryKey||await browserKey('get').catch(()=>null);
    if(!status.isConnected)return;
    if(!key)return unlockPanel(root);
    const report=await decrypt(key);
    if(!status.isConnected)return;
    let remembered=!temporaryKey;
    if(code){
      try{
        await browserKey('put',key);
        temporaryKey=null;
        remembered=true;
      }catch{
        temporaryKey=key;
        remembered=false;
      }
    }
    if(status.isConnected)reportView(root,report,remembered);
  }catch(error){
    if(!status.isConnected)return;
    if(error.message==='key'||error.name==='OperationError'){
      unlockPanel(root,'열람 키를 확인해 주세요.');
    }else{
      status.textContent='자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
      add(root,'button','다시 시도').onclick=()=>openReport(root,code);
    }
  }
}
