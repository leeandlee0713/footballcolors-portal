// Derive the operations desk from the same local records as the rest of the portal.
export function dailyPlan({tasks,schedules,docs,deals},company,date){
  const active=tasks.filter(r=>r.stage<3);
  const ordered=(a,b)=>a.date.localeCompare(b.date)||String(a.priority||"P1").localeCompare(String(b.priority||"P1"));
  const decisions=[...tasks.filter(r=>r.stage===3).map(r=>({...r,kind:"tasks"})),
    ...docs.filter(r=>r.stage===1).map(r=>({...r,kind:"docs"}))].sort(ordered);
  const calendar=schedules.filter(r=>r.date===date&&r.owner===company.ceo&&r.status!=="done")
    .sort((a,b)=>(a.time||"99").localeCompare(b.time||"99"));
  const meetings=calendar.map(r=>({...r,conflict:!!r.time&&calendar.some(other=>other!==r&&other.time===r.time)}));
  const groups=company.units.map((unit,i)=>{
    const open=active.filter(r=>r.team===i).sort(ordered);
    const loads=unit.staff.slice(2).map((_,j)=>open.filter(r=>r.stage===0&&(r.worker===3?3:2)===j+2).length);
    return {unit,open,loads,worker:loads[1]<loads[0]?3:2,late:open.filter(r=>r.date<date).length};
  });
  const follow=deals.filter(r=>r.stage<4&&r.date<=date).sort(ordered);
  return {date,groups,meetings,decisions,follow,overdue:active.filter(r=>r.date<date).length};
}

export function briefing(plan,company,withTitles=false){
  const {date,meetings,decisions,groups,follow}=plan;
  const coo=company.executive;
  const lines=[
    `풋볼컬러스 · ${date} 전사 운영 회의`,
    `당신은 대표 직속 ${coo.title} ${coo.name}입니다. 대표의 시간을 보호하고 네 부서의 실행 순서를 조율하세요.`,
    `대표의 오늘 남은 일정 ${meetings.length}건. 시작 시각만 제공하며 이동 시간과 종료 시각은 확인이 필요합니다.`,
    ...meetings.map(r=>`- ${r.time||'시간 미정'}${r.conflict?' (동시 시작)':''}`),
    '부서별 진행 상황',
    ...groups.flatMap(({unit,open,late},i)=>[
      `${unit.name} / ${unit.staff[0].name} 총괄 · 진행 ${open.length}건 · 지연 ${late}건`,
      ...open.map((r,j)=>`- ${withTitles?r.title:'업무 '+(i+1)+'-'+(j+1)} · ${r.date} · ${r.priority||'P1'} · ${['Gemini 실무','GPT 제작·검증','Claude 검토'][r.stage]}`)
    ]),
    `대표 확인 대기 ${decisions.length}건 / 후속 연락 필요 ${follow.length}건`,
    ...decisions.map((r,i)=>`- ${withTitles?r.title:'결정 '+(i+1)} · ${r.date} · ${company.units[r.team].name}`),
    '1. 우선 처리할 일과 순서를 정한 근거를 세 건 이내로 제안하세요.',
    '2. 부서 간 충돌이 있으면 담당 총괄, 다음 행동, 제안 기한을 명시하세요. Gemini 준비 → GPT 제작·검증 → Claude 부서 검토 순서를 유지하세요.',
    '3. 대표가 직접 결정할 계약, 예산, 공개, 출시 등과 추가 확인 사항은 분리하세요. 일반 업무에 중복 결재를 추가하지 마세요.',
    '등록 정보만 근거로 쓰고, 실행하지 않은 일은 제안으로 표시하세요. 외부 발송과 비용 집행은 금지합니다.'
  ];
  return lines.join('\n');
}
