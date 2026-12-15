// Research notes are separate from personal tasks, exports and approval counts.
const base='tasks/market', group=base+'/competitors', item=group+'/nextteam';
const route=()=>location.hash.replace(/^#\/(easy\/)?/,'').replace(/\/$/,'');
let activeKey='';
export function forgetResearch(){activeKey=''}
export function readReportLink(){
  const [path,secret]=location.hash.split('~');
  if(path.replace(/^#\/(easy\/)?/,'')!==item || !secret)return;
  history.replaceState(history.state,'',path);
  activeKey=secret;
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
       <span><small>${list?'분석 자료 1건':'기업 분석 01  ·  열람 키 필요'}</small>
       <b>${list?'경쟁자분석':'넥스트팀'}</b>
       <span>${list?'기업별 서비스, 수익 구조, 운영 주체와 법적 쟁점':'사업 구조 · 대표 이력 · 관련 사업체 · 풋볼컬러스 시사점'}</span></span>
       <span aria-hidden="true">→</span>
      </a>`}
  </section>`;
}
function unlockPanel(root){
  root.innerHTML=`<form class="mk-locked" autocomplete="off">
    <small>경쟁자분석 01</small><h2>넥스트팀</h2>
    <p>분석 본문은 암호화되어 있습니다. 전달받은 전용 링크를 열거나 아래에 열람 키를 입력하세요.</p>
    <label for="mk-key">보고서 열람 키</label>
    <div><input type="password" id="mk-key" spellcheck="false" autocapitalize="none" autocomplete="off" required><button type="submit">열기</button></div>
    <p role="status" aria-live="polite"></p>
    <small>업무 보드를 벗어나거나 새로고침하면 다시 잠깁니다.</small>
  </form>`;
}
async function decrypt(code){
  if(!/^[a-f0-9]{32}$/i.test(code))throw Error('key');
  const bytes=Uint8Array.from(code.match(/../g),part=>Number.parseInt(part,16));
  const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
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
function reportView(root,doc){
  root.replaceChildren();
  const head=add(root,'header','','mk-head');
  const text=add(head,'div');
  add(text,'small',doc.date+'   /   내부 검토');
  add(text,'h2',doc.title);
  add(text,'p',doc.lead);
  add(head,'button','잠그기').onclick=()=>{forgetResearch();mountResearch(root);root.querySelector('input').focus()};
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
  unlockPanel(root);
  const form=root.querySelector('form'),status=form.querySelector('[role="status"]');
  async function unlock(code){
    form.querySelector('button').disabled=true;
    status.textContent='보고서를 여는 중입니다.';
    try{
      const report=await decrypt(code);
      if(!form.isConnected)return;
      activeKey=code;
      reportView(root,report);
    }catch(error){
      if(!form.isConnected)return;
      forgetResearch();
      status.textContent=error.message==='key'||error.name==='OperationError'?'열람 키를 확인해 주세요.':'자료를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
      form.querySelector('button').disabled=false;
    }
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const input=form.querySelector('input');
    const code=input.value.trim().split('~').pop();input.value='';
    unlock(code);
  };
  if(activeKey)unlock(activeKey);
}
