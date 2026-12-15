// Research notes are separate from personal tasks, exports and approval counts.
import {competitors} from './competitors.mjs';
const base='tasks/market', group=base+'/competitors';
const oldSlot=group+'/nextteam';
const pageFor=company=>group+'/'+company.id;
const lookup=path=>competitors.find(company=>pageFor(company)===path);
const numberFor=company=>String(competitors.indexOf(company)+1).padStart(2,'0');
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
        // Migrate the former single-company registration without exporting its key.
        const tx=db.transaction('keys','readwrite');
        const keys=tx.objectStore('keys');
        let match;
        if(operation==='get'){
          const read=keys.get(group);
          read.onsuccess=()=>{
            match=read.result;
            if(match)return;
            const previous=keys.get(oldSlot);
            previous.onsuccess=()=>{
              match=previous.result;
              if(match){
                keys.put(match,group);
                keys.delete(oldSlot);
              }
            };
          };
        }else{
          if(operation==='put')keys.put(key,group);
          else keys.delete(group);
          keys.delete(oldSlot);
        }
        tx.oncomplete=()=>resolve(match);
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
  if(!secret || !lookup(path.replace(/^#\/(easy\/)?/,'')))return;
  history.replaceState(history.state,'',path);
  linkCode=secret;
}
export function marketTabs(link,on=false){
  return `<nav class="mk-tabs" aria-label="업무 보드 카테고리">
    <a href="${link('tasks')}" ${on?'':'aria-current="page"'}>전체 업무</a>
    <a href="${link(base)}" ${on?'aria-current="page"':''}>시장분석</a>
  </nav>`;
}
export function marketBoard(link,esc){
  const path=route(), company=lookup(path);
  if(path!==base && path!==group && !company)return '';
  const crumb=(id,title)=>id===path?`<strong aria-current="page">${esc(title)}</strong>`:`<a href="${link(id)}">${esc(title)}</a>`;
  const trail=[crumb(base,'시장분석')];
  if(path!==base)trail.push(crumb(group,'경쟁자분석'));
  if(company)trail.push(crumb(path,company.name));
  const row=(id,label,name,summary)=>`
    <a class="mk-index" href="${esc(link(id))}">
      <span><small>${esc(label)}</small><b>${esc(name)}</b><span>${esc(summary)}</span></span>
      <span aria-hidden="true">→</span>
    </a>`;
  let content;
  if(company)content=`<div data-research="${esc(path)}"></div>`;
  else if(path===base)content=row(group,'분석 자료 '+competitors.length+'건','경쟁자분석','기업별 서비스, 수익 구조, 운영 주체와 법적 쟁점');
  else content=competitors.map(c=>row(pageFor(c),'기업 분석 '+numberFor(c),c.name,'사업 구조 · 대표 이력 · 관련 사업체 · 풋볼컬러스 시사점')).join('');
  return marketTabs(link,true)+`<section class="market-section">
    <nav aria-label="분석 위치" class="mk-trail">${trail.join('<span aria-hidden="true">/</span>')}</nav>
    ${content}
  </section>`;
}
function unlockPanel(root,message=''){
  root.innerHTML=`<form class="mk-locked" autocomplete="off">
    <small></small><h2></h2>
    <p>이 브라우저에서 처음 한 번만 전용 링크를 열거나 기존 열람 키를 입력하세요. 이후 추가되는 업체까지 모두 바로 열립니다.</p>
    <label for="mk-key">보고서 열람 키</label>
    <div><input type="password" id="mk-key" spellcheck="false" autocapitalize="none" autocomplete="off" required><button type="submit">열기</button></div>
    <p role="status" aria-live="polite"></p>
    <small>개인 기기에서만 사용하세요. ‘자동 열람 해제’를 누르면 이 브라우저의 모든 경쟁자분석이 잠깁니다.</small>
  </form>`;
  const company=lookup(root.dataset.research);
  root.querySelector('small').textContent='경쟁자분석 '+numberFor(company);
  root.querySelector('h2').textContent=company.name;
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
const decode64=value=>Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
async function loadFile(filename){
  const result=await fetch(new URL('../data/'+filename,import.meta.url),{referrerPolicy:'no-referrer'});
  if(!result.ok)throw Error('load');
  return result.text();
}
function openBox(key,encoded,additionalData=new Uint8Array()){
  const data=decode64(encoded);
  return crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData},key,data.slice(12));
}
async function decrypt(key,company){
  let clear;
  if(company.legacy){
    clear=await openBox(key,await loadFile(company.file));
  }else{
    // A publisher can seal a new report with the public key alone.
    const [keys,file]=await Promise.all([loadFile('market-access.json'),loadFile(company.file)]);
    const {wrapped,payload}=JSON.parse(file);
    const secret=await openBox(key,JSON.parse(keys).sealed);
    const rsa=await crypto.subtle.importKey('pkcs8',secret,{name:'RSA-OAEP',hash:'SHA-256'},false,['unwrapKey']);
    const contentKey=await crypto.subtle.unwrapKey('raw',decode64(wrapped),rsa,'RSA-OAEP','AES-GCM',false,['decrypt']);
    clear=await openBox(contentKey,payload,new TextEncoder().encode(company.id));
  }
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
  if(remembered)stop.title='이 브라우저에서 모든 경쟁자분석의 자동 열람을 해제합니다.';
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
    const report=await decrypt(key,lookup(root.dataset.research));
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
    if(error.message==='key'||(code&&error.name==='OperationError')){
      unlockPanel(root,'열람 키를 확인해 주세요.');
    }else{
      status.textContent='자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
      add(root,'button','다시 시도').onclick=()=>openReport(root,code);
    }
  }
}
