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
const sections=[
 ['YOUTH','미디어','유소년 축구의 오늘을 기록합니다.','경기 결과 뒤에 있는 선수와 지도자를 만납니다. 인터뷰와 대회 소식은 인스타그램과 웹매거진에서, 하루의 주요 소식은 뉴스레터 데일리 유스 풋볼에서 전합니다.','유스 소식 보기','news'],
 ['DEEP','전술 연구','한 장면을 다시 읽습니다.','수비 라인이 움직인 순간부터 다음 패스가 나가는 순간까지. 전술 칼럼과 2D 숏폼으로 움직임의 이유를 설명하고, 축구 마스터클래스에 훈련과 분석 자료를 모읍니다.'],
 ['SPOT','팀 찾기','훈련장에 가기 전, 팀을 만나는 곳.','지역과 연령에 맞는 팀을 찾고, 지도 철학과 선수단 정보를 살펴봅니다. 360° 투어로 훈련 시설을 보여주는 팀 소개를 준비합니다.','팀 찾기','teams'],
 ['FCR','경기 데이터','승패를 넘어 팀의 변화를 봅니다.','중등·고등·대학부의 리그와 대회 결과를 날짜순으로 정리합니다. 상대의 강도를 반영하는 Elo 레이팅으로 팀별 흐름을 비교합니다.'],
 ['AI STUDIO','분석 도구','지도자가 경기 영상을 검토하는 시간을 줄입니다.','Touchline Studio는 경기 영상과 전술 장면을, AICC는 코너킥 패턴을, FC AI COACH는 코칭 피드백을 다룹니다. 기사 작성 도구 lee.cord와 함께 개발 중입니다.']
];
const star='<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M16 0Q17 15 32 16Q17 17 16 32Q15 17 0 16Q15 15 16 0"/></svg>';
export function homepage(){
return `<div class="public">
<section class="hero">
 <div class="intro">
 <h1 aria-label="Football Colors">${lettering}</h1>
 <p>유소년 축구 현장을 취재하고, 경기 데이터를 쌓고,<br>지도자를 위한 AI 분석 도구를 만듭니다.</p>
 <div class="calls"><button class="pill dark" data-jump="business">사업 둘러보기 <span>↓</span></button>
 <a class="pill outline" href="${base}" target="_blank" rel="noopener">유스 플랫폼 <span>↗</span></a></div></div>
 <img class="kick" src="./assets/kick.webp" width="1254" height="1254" alt="파란 유니폼을 입고 공을 차는 10번 선수 일러스트" fetchpriority="high">
</section>
<nav class="band" aria-label="사업 바로가기">${sections.map(([title],k)=>`<button data-business="${k}">${star}${title}</button>`).join('')}${star}</nav>
<section class="story" id="about">
<h2>우리의 출발점</h2>
<div><h3>어떤 팀에서<br>축구를 배울까?</h3>
<p>팀을 고르는 가족은 훈련 방식과 진학 경로가 궁금합니다. 지도자는 팀이 중요하게 생각하는 가치를 설명하고 싶어 합니다. 풋볼컬러스는 그 두 이야기가 만날 자리를 만듭니다.</p>
<p>선수의 목소리를 담은 인터뷰부터 전국 대회 기록과 전술 분석까지, 각 팀이 축구를 가르치고 배우는 과정을 보여줍니다.</p></div></section>
<section class="business" id="business"><h2>우리의 사업 <sup>05</sup></h2>
${sections.map(([name,type,title,desc,label,route],i)=>`<details id="biz-${i}" style="--tone:${['#c8ff00','#c3a1ff','#ff814a','#8bb7ff','#ff87c6'][i]}" ${!i?'open':''}><summary><span>0${i+1}</span><b>${name}</b><em>${type}</em><i></i></summary><div><h3>${title}</h3><p>${desc}</p>${label?`<a href="${base}#${route}" target="_blank" rel="noopener">${label} ↗</a>`:''}</div></details>`).join('')}
</section>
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
