function makeCourse(groups,track){
  const flat=groups.flatMap((group,unit)=>group.terms.map(([ko,en,meaning,example])=>({
    id:track+'-'+ko,unit,ko,en,meaning,example,group,
    key:normalize(ko+' '+en),text:normalize(meaning+' '+example+' '+group.title)
  })));
  flat.forEach((term,i)=>term.index=i);
  return {groups,flat,unit:0,letter:'A'};
}

function normalize(s){
  return s.normalize('NFKC').toLowerCase().replace(/[\s·&/.,:()–_-]/g,'');
}

function exactName(t,q){
  return normalize(t.ko)===q||t.en.split(' · ').some(e=>normalize(e)===q);
}
function matches(flat,q){
  if(!q)return flat;
  if(q==='결재와결제'||q==='결재결제')return flat.filter(t=>['결재','결제'].includes(t.ko));
  const weight=t=>exactName(t,q)?0:t.key.includes(q)?1:2;
  if(/^[a-z0-9]+$/.test(q))return flat.filter(t=>t.en.split(/[ ·]+/).some(e=>normalize(e).startsWith(q))||t.en.split(' · ').some(e=>normalize(e).startsWith(q))).sort((a,b)=>weight(a)-weight(b));
  return flat.filter(t=>t.key.includes(q)||t.text.includes(q)).sort((a,b)=>weight(a)-weight(b));
}

function shuffle(items){
  const copy=items.slice();
  for(let i=copy.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [copy[i],copy[j]]=[copy[j],copy[i]];
  }
  return copy;
}

function question(term,flat){
  const pool=flat.filter(t=>t.unit===term.unit&&t!==term);
  return {term,options:shuffle([term,...shuffle(pool).slice(0,2)])};
}

export async function mountLexicon(root,{esc,link,label}){
  const $=selector=>root.querySelector(selector);
  const names=['회사 실무','경영학 핵심'];
  const pad=n=>String(n).padStart(2,'0');
  let courses;
  try{
    courses=await Promise.all(['work','biz'].map(async track=>{
      const response=await fetch('data/'+track+'.json?v=office9');
      if(!response.ok)throw Error('Dictionary unavailable');
      return makeCourse(await response.json(),track);
    }));
  }catch{
    if(root.isConnected){
      root.innerHTML='<p>사전을 불러오지 못했습니다. 연결을 확인해 주세요.</p><button type="button">다시 불러오기</button>';
      $('button').onclick=()=>mountLexicon(root,{esc,link,label});
    }
    return;
  }
  if(!root.isConnected)return;
  const storageKey='fc:learning:v1';
  let marks={},saved=true;
  try{marks=JSON.parse(localStorage.getItem(storageKey)||'{}')||{}}catch{saved=false}
  const known=t=>marks[t.id]==='known',review=t=>marks[t.id]==='review';
  function remember(t,value){
    if(value)marks[t.id]=value;else delete marks[t.id];
    try{localStorage.setItem(storageKey,JSON.stringify(marks));saved=true}catch{saved=false}
  }
  let track=0,mode='unit',quiz=null;
  root.innerHTML=`<div class="lx-tabs" role="group" aria-label="사전 선택">${names.map((n,i)=>`<button type="button" data-lx="tab" data-n="${i}"><span>${n}</span><small></small><i></i></button>`).join('')}</div>
    <div class="lx-tools"><input type="search" id="lex-search" aria-label="용어 검색" placeholder="두 사전에서 검색  ·  결재, 조직도, KPI …" autocomplete="off">
    <div class="lx-modes" role="group" aria-label="찾아보기"></div></div>
    <div class="lx-contents" tabindex="-1"></div>
    <p class="lx-save"></p>`;
  const search=$('#lex-search'),content=$('.lx-contents');
  const btn=(key,text,n='',state='',extra='')=>`<button type="button" data-lx="${key}" data-n="${n}" ${state===''?'':`aria-pressed="${state}"`} ${extra}>${text}</button>`;
  const resources=(g,standalone=false)=>`<details class="lx-refs"${standalone?' name="lexicon"':''}><summary>참고 자료 ${g.sources.length}건</summary><div>${g.sources.map(([name,url])=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)} ↗</a>`).join('')}</div></details>`;
  function toolbar(q){
    courses.forEach(({flat},i)=>{
      const b=$('[data-lx="tab"][data-n="'+i+'"]'),total=flat.filter(known).length;
      b.setAttribute('aria-pressed',String(track===i));
      b.querySelector('small').textContent=q?matches(flat,q).length+'건 검색됨':total+' / '+flat.length+' 학습';
      b.querySelector('i').style.width=100*total/flat.length+'%';
    });
    $('.lx-modes').innerHTML=[['unit','단원별'],['az','A–Z'],['review','복습 '+courses[track].flat.filter(review).length]].map(([key,title])=>btn('mode',title,key,!q&&!quiz&&mode===key)).join('');
    $('.lx-save').textContent=saved?'학습 진도와 복습 목록은 이 브라우저에 저장됩니다.':'저장 공간을 사용할 수 없어 현재 화면에서만 학습 진도가 유지됩니다.';
  }
  function entry(t,open,lesson){
    const g=t.group;
    return `<details name="lexicon" class="lx-term" data-index="${t.index}" ${open?'open':''}>
      <summary><span><b>${esc(t.ko)}</b><em>${esc(t.en)}</em></span><small>${known(t)?'✓ 익힘':review(t)?'복습':''}</small></summary>
      <div class="lx-meaning"><p>${esc(t.meaning)}</p><p><strong>예시</strong>${esc(t.example)}</p>
      <div class="lx-actions">${btn('known',known(t)?'✓ 익혔어요':'익혔어요',t.index,known(t))}${btn('review',review(t)?'복습 해제':'복습에 담기',t.index,review(t))}</div>
      ${lesson?'':`<div class="lx-origin">${btn('jump',pad(t.unit+1)+'  '+esc(g.title)+' →',t.unit)}${resources(g)}</div>`}</div></details>`;
  }
  function lessonHTML(course,items){
    const u=course.unit,g=course.groups[u];
    const steps=course.groups.map((v,i)=>pad(i+1)+'　'+v.title);
    return `<div class="lx-outline"><div class="lx-chapters" role="group" aria-label="단원 목록">${steps.map((name,i)=>btn('jump',esc(name),i,i===u)).join('')}</div>
      <div class="lx-chapter"><select aria-label="단원 선택">${steps.map((name,i)=>`<option value="${i}" ${u===i?'selected':''}>${esc(name)}</option>`).join('')}</select>
      <div class="lx-intro">
        <div class="lx-line"><span>단원 ${pad(u+1)} / ${course.groups.length}　·　${items.filter(known).length} / ${items.length} 익힘</span>${btn('quiz','단원 퀴즈 →')}</div>
        <h2>${esc(g.title)}</h2><p>${esc(g.goal)}</p>
        <p class="lx-tip"><strong>핵심</strong>${esc(g.tip)}</p>
        <div class="lx-line">${resources(g,true)}<a href="${link(g.route)}">${esc(label(g.route))} 열기 ↗</a></div>
      </div>
      <div class="lx-list">${items.map((t,i)=>entry(t,!i,true)).join('')}</div>
      <div class="lx-pager">${u>0?btn('jump','← 이전 단원',u-1):''}${btn('quiz','단원 퀴즈 →')}${u<steps.length-1?btn('jump','다음 단원 →',u+1):''}</div></div></div>`;
  }
  function quizHTML(){
    if(quiz.pos===quiz.deck.length){
      const missed=quiz.deck.filter(it=>it.answer!==it.term);
      return `<div class="lx-quiz"><h2>${quiz.deck.length}문제 중 ${quiz.deck.length-missed.length}문제 정답</h2>
        <p>${missed.length?'틀린 용어를 복습에 담았습니다. 다시 풀어서 맞히면 익힌 용어로 옮겨집니다.':'이 범위의 용어를 모두 익혔습니다.'}</p>
        <div class="lx-actions">${missed.length?btn('retry','오답만 다시 풀기'):''}${btn('exit','목록으로')}</div></div>`;
    }
    const q=quiz.deck[quiz.pos],t=q.term;
    return `<div class="lx-quiz">
      <div class="lx-line"><span>${esc(t.group.title)}　·　${quiz.pos+1} / ${quiz.deck.length}</span>${btn('exit','퀴즈 닫기')}</div>
      <h2>어떤 용어를 설명한 문장일까요?</h2><p>${esc(t.meaning)}</p>
      <div class="lx-options">${q.options.map((o,i)=>btn('answer',esc(o.ko),i,'',q.answer?`disabled class="${o===t?'lx-right':o===q.answer?'lx-wrong':''}"`:'')).join('')}</div>
      ${q.answer?`<div class="lx-result" role="status"><b>${q.answer===t?'정답입니다.':'복습에 담았습니다. 정답은 ‘'+esc(t.ko)+'’입니다.'}</b>
        <p>${esc(t.ko)} · ${esc(t.en)}</p><p>${esc(t.example)}</p>${q.answer===t?'':`<p>선택한 용어 ‘${esc(q.answer.ko)}’의 뜻도 비교해 보세요. ${esc(q.answer.meaning)}</p>`}
        ${btn('next',quiz.pos+1===quiz.deck.length?'결과 보기':'다음 문제 →')}</div>`:''}
    </div>`;
  }
  function draw(preserve=false){
    const q=normalize(search.value),course=courses[track],flat=course.flat;
    const expanded=preserve?$('.lx-term[open]')?.dataset.index:null;
    toolbar(q);
    let html;
    if(quiz)html=quizHTML();
    else if(!q&&mode==='unit')html=lessonHTML(course,flat.filter(t=>t.unit===course.unit));
    else{
      let heading,extra='',items,empty;
      if(q){
        items=matches(flat,q);
        heading='검색 결과';
        const other=matches(courses[1-track].flat,q).length;
        extra=btn('clear','검색 지우기')+(other?btn('tab',names[1-track]+' '+other+'건 →',1-track):'');
        empty='이 사전에 일치하는 용어가 없습니다. 다른 검색어를 입력해 보세요.';
      }else if(mode==='az'){
        heading='영문 첫 글자 '+course.letter;
        extra=Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',l=>btn('letter',l,l,l===course.letter)).join('');
        items=flat.filter(t=>t.en.startsWith(course.letter)).sort((a,b)=>a.en.localeCompare(b.en,'en'));
      }else{
        heading='복습할 용어';
        items=flat.filter(review);
        if(items.length)extra=btn('quiz','복습 퀴즈 →');
        empty='다시 보고 싶은 용어를 펼쳐 ‘복습에 담기’를 누르세요. 퀴즈에서 틀린 용어도 여기에 모입니다.';
      }
      html=`<div class="${!q&&mode==='az'?'lx-alpha':'lx-actions'}">${extra}</div>
        <h2 class="lx-count" aria-live="polite">${heading} · ${items.length}건</h2>
        <div class="lx-list">${items.map((t,i)=>entry(t,!i,false)).join('')||`<p class="lx-empty">${empty}</p>`}</div>`;
    }
    content.innerHTML=html;
    if(preserve)root.querySelectorAll('.lx-term').forEach(d=>{d.open=d.dataset.index===expanded});
  }
  function start(items){
    quiz={pos:0,deck:shuffle(items).map(t=>question(t,courses[track].flat))};
  }
  search.addEventListener('input',()=>{
    quiz=null;
    const q=normalize(search.value);
    if(q){
      const here=matches(courses[track].flat,q),other=matches(courses[1-track].flat,q);
      if(other.length&&(!here.length||(!exactName(here[0],q)&&exactName(other[0],q))))track=1-track;
    }
    draw();
  });
  content.addEventListener('change',e=>{
    if(e.target.tagName==='SELECT'){
      courses[track].unit=Number(e.target.value);
      draw();
      $('select').focus({preventScroll:true});
    }
  });
  root.addEventListener('click',e=>{
    const b=e.target.closest('button[data-lx]');
    if(!b)return;
    const key=b.dataset.lx,n=Number(b.dataset.n),course=courses[track];
    const marking=key==='known'||key==='review';
    const top=b.getBoundingClientRect().top;
    if(key==='tab'){track=n;quiz=null}
    if(key==='mode'){search.value='';mode=b.dataset.n;quiz=null}
    if(key==='letter')course.letter=b.dataset.n;
    if(key==='clear')search.value='';
    if(key==='jump'){search.value='';mode='unit';course.unit=n}
    if(marking){
      const t=course.flat[n];
      remember(t,marks[t.id]===key?'':key);
    }
    if(key==='quiz')start(course.flat.filter(t=>mode==='review'?review(t):t.unit===course.unit));
    if(key==='exit')quiz=null;
    if(key==='answer'){
      const q=quiz.deck[quiz.pos];
      if(q.answer)return;
      q.answer=q.options[n];
      remember(q.term,q.answer===q.term?'known':'review');
    }
    if(key==='next')quiz.pos++;
    if(key==='retry')start(quiz.deck.filter(it=>it.answer!==it.term).map(it=>it.term));
    draw(marking);
    if(key==='clear'){search.focus();return}
    if(marking||key==='mode'||key==='letter'||key==='tab'){
      const fresh=$('[data-lx="'+key+'"][data-n="'+b.dataset.n+'"]');
      (fresh||content).focus({preventScroll:true});
      if(marking&&fresh)window.scrollBy(0,fresh.getBoundingClientRect().top-top);
    }else{
      content.focus({preventScroll:true});
      if(content.getBoundingClientRect().top<95)content.scrollIntoView({block:'start'});
    }
  });
  draw();
}
