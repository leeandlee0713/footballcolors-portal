// Keep the four department keys intact. The COO's direct report has a separate assignment key.
export function assignmentUnits({units,executive,directReport}){
  return [...units,{
    name:'운영부사장 직속', intake:directReport.name, staff:[directReport],
    supervisor:{...executive,group:'전사 운영',roles:executive.roles.join(' · ')}
  }];
}
export function workerIndex(unit, index, staff=unit.staff) {
  return Number.isInteger(index) && index >= 0 && staff[index] ? index : unit.supervisor ? 0 : 2;
}

export function intakeIndex(unit, project) {
  const name = project?.intake || unit.intake;
  const index = unit.staff.findIndex(p => p.name === name);
  return index < 0 ? workerIndex(unit) : index;
}

// Tasks saved before the DEEP reorganization use the previous numeric staff keys.
export function usesLegacyStaff(unit, task) {
  return !!unit.legacyStaff && !task.roster;
}

export function taskStaff(unit, task, step = task.stage) {
  const staff = usesLegacyStaff(unit, task) ? unit.legacyStaff : unit.staff;
  const owner = staff[workerIndex(unit, task.worker, staff)];
  if (step === 0) return owner;
  if (unit.supervisor) return unit.supervisor;
  if (step === 1) {
    if (task.flow === 'specialist') return staff.find(p => p.name === owner.reviewer);
    // Earlier tasks recorded a different reviewer. Keep both pending work and history intact.
    if (owner.webRole) return staff.find(p => p.webRole && p !== owner);
    return staff[1];
  }
  return staff[0];
}

export function taskRoute(unit, task) {
  if (!unit.supervisor && task.flow !== 'specialist') return [0,1,2,3,4];
  if (task.delegated === true) return [0,1,4];
  const head = taskStaff(unit, task, 2);
  return [taskStaff(unit,task,0), taskStaff(unit,task,1)].includes(head)
    ? [0,1,3,4] : [0,1,2,3,4];
}

export function taskStep(unit, task, step = task.stage) {
  if (step >= 3) return step === 3 ? '대표 확인' : '완료';
  const person = taskStaff(unit, task, step);
  const legacyWeb = task.flow !== 'specialist' && taskStaff(unit,task,0).webRole;
  const role = legacyWeb ? ['작업','교차 점검','기술 검토'] : ['실행','업무 검토','총괄 검토'];
  return `${person.name} · ${person.model} ${role[step]}`;
}

export function profileDetails(person) {
  return [person.nationality, person.gender, person.age && person.age+'세'].filter(Boolean).join(' · ');
}

export function roleInstructions(unit, person) {
  const team=unit.showSpecialties||person.title.startsWith(person.group)?unit.name:unit.name+' '+person.group;
  return [
    `풋볼컬러스 ${team} ${person.title} ${person.name}${person.rank?' '+person.rank:''}(${person.model}) 역할을 맡아 주세요.`,
    ...(unit.showSpecialties ? [`전문 분야 — ${[person.specialty,profileDetails(person)].filter(Boolean).join(' · ')}`] : []),
    `담당 업무 — ${person.roles}`,
    `결과물 — ${person.deliverable}`,
    `검토 요청 — ${person.reviewer}에게 확인할 항목과 근거를 정리하세요. ${person.handoff}`,
    '확인한 사실과 제안, 미확인 사항을 구분하세요. 개인정보와 민감 자료는 제외하고 실제로 하지 않은 일을 완료했다고 쓰지 마세요.',
    '승인 없는 외부 발송·게시·계약·비용 집행·원본 변경·배포는 하지 마세요.'
  ].join('\n\n');
}

// Derive the operations desk from the same local records as the rest of the portal.
export function dailyPlan({tasks,schedules,docs,deals},company,date){
  const active=tasks.filter(r=>r.stage<3);
  const ordered=(a,b)=>a.date.localeCompare(b.date)||String(a.priority||"P1").localeCompare(String(b.priority||"P1"));
  const decisions=[...tasks.filter(r=>r.stage===3).map(r=>({...r,kind:"tasks"})),
    ...docs.filter(r=>r.stage===1).map(r=>({...r,kind:"docs"}))].sort(ordered);
  const calendar=schedules.filter(r=>r.date===date&&r.owner===company.ceo&&r.status!=="done")
    .sort((a,b)=>(a.time||"99").localeCompare(b.time||"99"));
  const meetings=calendar.map(r=>({...r,conflict:!!r.time&&calendar.some(other=>other!==r&&other.time===r.time)}));
  const groups=assignmentUnits(company).map((unit,i)=>{
    const open=active.filter(r=>r.team===i).sort(ordered);
    const assignees = open.map(r => taskStaff(unit,r).name);
    const loads = unit.staff.map(p => assignees.filter(name => name === p.name).length);
    const former = open.length - loads.reduce((sum,n)=>sum+n,0);
    return {unit,team:i,open,loads,former,late:open.filter(r=>r.date<date).length};
  });
  const follow=deals.filter(r=>r.stage<4&&r.date<=date).sort(ordered);
  const direct=groups.pop();
  return {date,groups,direct,meetings,decisions,follow,overdue:active.filter(r=>r.date<date).length};
}

export function briefing(plan,company,withTitles=false){
  const {date,meetings,decisions,follow}=plan;
  const groups=[...plan.groups,plan.direct];
  const coo=company.executive;
  const lines=[
    `풋볼컬러스 · ${date} 전사 운영 회의`,
    `당신은 대표 직속 ${coo.title} ${coo.name}(${coo.model})입니다. 대표의 시간을 보호하고 부서 간 실행 순서를 조율하세요.`,
    `담당 업무 — ${coo.roles.join(', ')}`,
    `대표의 오늘 남은 일정 ${meetings.length}건. 시작 시각만 제공하며 이동 시간과 종료 시각은 확인이 필요합니다.`,
    ...meetings.map(r=>`- ${r.time||'시간 미정'}${r.conflict?' (동시 시작)':''}`),
    '부서별 진행 상황',
    ...groups.flatMap(({unit,open,late},i)=>[
      `${unit.name} / ${(unit.supervisor||unit.staff[0]).name} 총괄 · 진행 ${open.length}건 · 지연 ${late}건`,
      ...open.map((r,j)=>`- ${withTitles?r.title:'업무 '+(i+1)+'-'+(j+1)} · ${r.date} · ${r.priority||'P1'} · ${taskStaff(unit,r,0).group+' · '}${taskStep(unit,r)}`)
    ]),
    `대표 확인 대기 ${decisions.length}건 / 후속 연락 필요 ${follow.length}건`,
    ...decisions.map((r,i)=>`- ${withTitles?r.title:'결정 '+(i+1)} · ${r.date} · ${groups[r.team].unit.name}`),
    '1. 우선 처리할 일과 순서를 정한 근거를 세 건 이내로 제안하세요.',
    '2. 업무량보다 전문 분야를 우선하고 한 업무에 한 명의 실행 담당자를 정하세요. 담당자, 검토자, 다음 행동과 기한을 제안하세요.',
    ...groups.map(({unit:u}) => u.name+' — '+u.staff.map(p=>p.name+'('+p.specialty+')').join(', ')),
    ...company.governance.filter(g=>['경영관리','법무·준법 관리','구단 도입','콘텐츠 공개','경기 기록 정정','웹과 제품'].includes(g.title)).flatMap(g=>g.items),
    '3. 대표가 직접 결정할 계약, 예산, 공개, 출시 등과 추가 확인 사항은 분리하세요. 일반 업무에 중복 결재를 추가하지 마세요.',
    '4. 관련 사안이 있으면 계약 조건, 미성년자 개인정보, 촬영·게시와 AI 학습에 필요한 권리 범위를 구분해 점검하세요. 자료가 부족하면 확인할 항목과 외부 변호사에게 물을 질문을 정리하세요. 적법성을 단정하거나 자문을 받았다고 가정하지 마세요.',
    '등록 정보만 근거로 쓰고, 실행하지 않은 일은 제안으로 표시하세요. 외부 발송과 비용 집행은 금지합니다.'
  ];
  return lines.join('\n');
}
