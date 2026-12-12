// Custom lettering in a 64 × 100 unit grid. No external display font required.
const glyphs = {
 F:'M0 0H61V22H26V41H56V62H26V100H0Z',
 O:'M32 0Q64 0 64 30V70Q64 100 32 100Q0 100 0 70V30Q0 0 32 0ZM32 20Q25 20 25 30V70Q25 80 32 80Q39 80 39 70V30Q39 20 32 20Z',
 T:'M0 0H64V22H45V100H19V22H0Z',
 B:'M0 0H34Q61 0 61 22V29Q61 44 49 47Q64 50 64 67V76Q64 100 36 100H0ZM25 19V39H29Q36 39 36 32V26Q36 19 29 19ZM25 58V81H30Q38 81 38 73V66Q38 58 30 58Z',
 A:'M14 0H51L66 100H40L38 82H26L24 100H-1ZM32 20L27 63H37Z',
 L:'M0 0H26V78H58V100H0Z',
 C:'M64 42H39V30Q39 20 32 20Q25 20 25 30V70Q25 80 32 80Q39 80 39 70V58H64V71Q64 100 32 100Q0 100 0 70V30Q0 0 32 0Q64 0 64 29Z',
 R:'M0 0H33Q63 0 63 25V36Q63 51 51 56L66 100H39L28 62H26V100H0ZM26 20V43H30Q38 43 38 34V28Q38 20 30 20Z',
 S:'M62 33H38V27Q38 19 31 19Q25 19 25 26C25 40 64 42 64 71Q64 100 32 100Q0 100 0 74V66H25V72Q25 81 32 81Q39 81 39 74C39 58 1 58 1 28Q1 0 32 0Q62 0 62 26Z'
};
function line(word,y,x) {
 let offset=0;
 return `<g transform="translate(${x} ${y}) skewX(-7)">${[...word].map(c=>{
   const start=offset; offset+=({F:62,L:60,A:68}[c]||67);
   return `<path transform="translate(${start} 0)" fill-rule="evenodd" d="${glyphs[c]}"/>`
 }).join('')}</g>`
}
export const lettering=`<svg viewBox="0 0 545 208" fill="currentColor" aria-hidden="true">${line("FOOTBALL",1,26)}${line("COLORS",106,14)}
<g transform="translate(468 155) rotate(13)" fill="#1435ff">${[0,45,90,135].map(n=>`<rect x="-10" y="-49" width="20" height="98" transform="rotate(${n})"/>`).join('')}</g></svg>`
const base="https://footballcolors2027.com/";
const tones = ['#c8ff00','#ffacda','#c3a1ff','#8bb7ff'];
export function toolList(groups,esc) {
  return `<div class="tool-list">${groups.map(group=>`<div class="tool-group"><h3>${esc(group.name)}</h3><dl>${group.tools.map(([name,role])=>`<div><dt>${esc(name)}</dt><dd>${esc(role)}</dd></div>`).join('')}</dl></div>`).join('')}</div>`;
}
function businessRow(p,i,esc) {
 const links=(p.links || []).map(([label,route])=>`<a href="${base}#${esc(route)}" target="_blank" rel="noopener">${esc(label)} ↗</a>`).join('');
 return `<details name="business" id="biz-${i}" style="--tone:${tones[i]}" ${!i?'open':''}>
  <summary><span>0${i+1}</span><b>${esc(p.name)}</b><em>${esc(p.type)}</em><i></i></summary>
  <div><h3>${esc(p.role)}</h3><p>${esc(p.detail)}</p>
  ${p.products?`<dl class="tech-products">${p.products.map(([name,what])=>`<div><dt>${esc(name)}</dt><dd>${esc(what)}</dd></div>`).join("")}</dl>`:""}
  <p class="biz-tools"><strong>사용 도구</strong>${p.tools.map(esc).join(' · ')}</p>
  ${links?`<nav class="biz-links" aria-label="풋볼컬러스 유스 메뉴">${links}</nav>`:''}</div>
 </details>`;
}
const star='<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M16 0Q17 15 32 16Q17 17 16 32Q15 17 0 16Q15 15 16 0"/></svg>';
export function homepage({portfolio,toolGroups},esc){
return `<div class="public">
<section class="hero">
 <div class="intro">
 <h1 aria-label="Football Colors">${lettering}</h1>
 <p>유·청소년 축구 현장을 취재하고, 경기를 분석합니다.<br>코치와 선수를 위한 훈련 자료와 영상 도구를 만듭니다.</p>
 <div class="calls"><button class="pill dark" data-jump="business">사업 둘러보기 <span>↓</span></button>
 <a class="pill outline" href="${base}#about" target="_blank" rel="noopener">풋볼컬러스 유스 <span>↗</span></a></div></div>
 <img class="kick" src="./assets/kick.webp" width="1254" height="1254" alt="파란 유니폼을 입고 공을 차는 10번 선수 일러스트" fetchpriority="high">
</section>
<nav class="band" aria-label="사업 바로가기">${portfolio.map(({short},k)=>`<button data-business="${k}">${star}${esc(short)}</button>`).join('')}${star}</nav>
<section class="story" id="about">
<h2>우리의 출발점</h2>
<div><h3>한 경기가 끝나면<br>무엇이 남을까?</h3>
<p>선수는 자신의 플레이를 다시 보고 싶어 합니다. 코치는 실점 직전 수비 라인이 왜 벌어졌는지, 다음 훈련에서 무엇을 바꿀지 고민합니다.</p>
<p>풋볼컬러스 유스는 경기 결과를 웹사이트와 SNS에 전하고, 유스풋볼 매거진은 선수와 지도자의 목소리를 담습니다. 풋볼컬러스 DEEP은 경기 장면을 훈련 가이드로 풀어내고, 풋볼컬러스 TECH는 그 장면을 찾아 분석하고 편집할 도구를 만듭니다.</p></div></section>
<section class="business" id="business"><h2>사업과 역할 <sup>${String(portfolio.length).padStart(2,'0')}</sup><button class="tools-jump" data-jump="tools">사용 도구 ↓</button></h2>
${portfolio.map((p,i)=>businessRow(p,i,esc)).join('')}
</section>
<section class="toolbox" id="tools"><h2>사용 도구</h2>${toolList(toolGroups,esc)}</section>
<section class="contact" id="contact"><h2>함께 만들까요?</h2><div><p>팀 소개부터 공동 취재까지 제안을 기다립니다.<br>풋볼컬러스 유스 소개 페이지 하단에서 문의하실 수 있습니다.</p><a class="pill dark" href="${base}#about" target="_blank" rel="noopener">신청·문의 페이지 <span>↗</span></a><p class="partner">공식 미디어 파트너　더유스필드</p></div></section>
<footer><b>© Football Colors</b><span>주식회사 풋볼컬러스　대표 이중협</span><button data-jump="main">맨 위로 ↑</button></footer></div>`
}
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-jump],[data-business]');
 if(!button)return;
 let id=button.dataset.jump;
 if(button.dataset.business!=null){
   id='biz-'+button.dataset.business;
   document.querySelectorAll('.business details').forEach(d=>d.open=d.id===id)
 }
 const target=document.getElementById(id);
 target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
})
