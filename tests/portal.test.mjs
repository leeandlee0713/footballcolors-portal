import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStore, STORAGE_KEY} from '../assets/store.mjs';
import {vault} from '../assets/vault.mjs';

function memoryStorage(){
 const map=new Map();
 return {getItem:k=>map.get(k)??null, setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
import {assignmentUnits,dailyPlan,briefing,taskStaff,taskStep,roleInstructions,taskRoute,intakeIndex} from '../assets/operations.mjs';
test("department keys and previous staff keys stay stable and each active role has a reviewer",async()=>{
 const {units,options,ceo,executive,portfolio,directReport}=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const original=[['박서윤','서진우','최유나','김태훈'],['엘레나 로시','마테오','이소은','장현준'],
  ['윤성호','윤태성','정하린','루카 모레티','장우진'],['한도윤','강현우','이도현','강민지','정유진','김태오']];
 assert.deepEqual(units.map(u=>u.staff.length),[5,5,8,8]);
 for(const [i,unit] of units.entries()){
  const {staff}=unit;
  assert.deepEqual((unit.legacyStaff||staff).slice(0,original[i].length).map(p=>p.name),original[i]);
  assert.equal(staff[intakeIndex(unit)].name,unit.intake);
  for(const [worker,p] of staff.entries()){
   assert(p.title&&p.group&&p.specialty&&p.roles&&p.deliverable&&p.handoff);
   assert.equal(p.model,'GPT');
   if(p.age!=null)assert(p.age>=18);
   if(p.webRole||p.name==='장우진')assert(p.nationality);
   const task={worker,roster:unit.roster,flow:'specialist',stage:0},route=taskRoute(unit,task);
   assert.equal(taskStaff(unit,task),p);
   assert.equal(taskStaff(unit,task,1).name,p.reviewer);
   const names=route.filter(step=>step<3).map(step=>taskStaff(unit,task,step).name);
   assert.equal(new Set(names).size,names.length);
   assert(names.includes(staff[0].name));
   assert.deepEqual(route.slice(-2),[3,4]);
   assert.deepEqual(taskRoute(unit,{...task,delegated:true}),[0,1,4]);
   const text=roleInstructions(unit,p);
   assert([p.name,p.deliverable,p.handoff,p.reviewer].every(s=>text.includes(s)));
  }
 }
 assert.deepEqual(portfolio.map(b=>units[b.team].staff[intakeIndex(units[b.team],b)].name),['임서연','이소은','마르코 비달','이도현']);
 const tech=units[3];
 assert.equal(tech.webTeam.name,'웹개발·운영팀');
 assert.deepEqual(tech.staff.filter(p=>p.webRole).map(p=>p.name),['정유진','김태오','박준혁']);
 assert.deepEqual(new Set(options.owners),new Set([ceo,executive.name,directReport.name,...units.flatMap(u=>u.staff.map(p=>p.name))]));
 assert.equal(options.owners.length,29);
 assert.equal(units[0].staff[3].title,'사업운영 담당');
});
test('all AI staff use GPT and DEEP has a dedicated set piece coach in analysis',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const deep=company.units[2],staff=deep.staff;
 const people=[company.executive,company.directReport,...company.units.flatMap(u=>u.staff)];
 assert.equal(people.length,28);
 assert([...people,...deep.legacyStaff].every(p=>p.model==='GPT'));
 assert.doesNotMatch(JSON.stringify([company.portfolio,company.toolGroups]),/claude|gemini/i);
 assert.deepEqual(staff.map(p=>[p.group,p.title,p.specialty]),[
  ['총괄','수석코치','총괄·미디어 칼럼'],['분석','분석코치','분석총괄'],['분석','분석코치','영상분석'],
  ['훈련','훈련코치','팀훈련'],['훈련','훈련코치','개인훈련'],['데이터','데이터 담당','경기·훈련 데이터'],['피지오','피지오','피지컬·스포츠의학'],
  ['분석','세트피스코치','세트피스 분석']
 ]);
 assert.deepEqual(staff.map(p=>p.name),['마르코 비달','윤태성','루카 모레티','이케르 나바로','사토 렌','장우진','마티아스 켈러','마이클 세트피스']);
 const specialist={worker:7,roster:deep.roster,flow:'specialist',stage:0};
 assert.deepEqual([0,1,2].map(stage=>taskStaff(deep,specialist,stage).name),['마이클 세트피스','윤태성','마르코 비달']);
 const prompt=roleInstructions(deep,staff[7]);
 assert.match(prompt,/세트피스코치 마이클 세트피스\(GPT\)/);
 assert.doesNotMatch(prompt,/undefined|null/);
 assert.match(company.portfolio[2].responsibility,/마이클 세트피스/);
 assert.deepEqual([0,3,4,6].map(i=>staff[i].nationality),['스페인','스페인','일본','독일']);
 assert(staff.slice(0,7).every(p=>p.gender==='남'));
 assert.match(roleInstructions(deep,staff[0]),/선수 경력 없이.*미디어.*칼럼/);
 assert.match(roleInstructions(deep,staff[6]),/베테랑 피지컬 트레이너.*스포츠의학/);
 const {legacyStaff,...active}=deep;
 assert.doesNotMatch(JSON.stringify([active,company.governance,company.portfolio,company.options.owners,company.units[1]]),/정하린|윤성호|영상 PD|장우진이 편집/);
});
test('DEEP backups keep their original assignees, reviewers and head until reassignment',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const deep=company.units[2],date='2026-12-13',store=createStore(memoryStorage());
 const old=deep.legacyStaff.map((_,worker)=>({id:'old-'+worker,team:2,worker,flow:'specialist',date,stage:0,title:'기존 업무',log:[],replies:[],amount:0}));
 const tasks=[...old,{...old[0],id:'new',roster:deep.roster}];
 store.workspace({tasks});
 const saved=store.exportAll();store.clear();store.restoreAll(saved);
 assert.deepEqual(store.list('tasks'),tasks);
 for(const t of old){
  assert.equal(taskStaff(deep,t),deep.legacyStaff[t.worker]);
  assert.equal(taskStaff(deep,t,1).name,deep.legacyStaff[t.worker].reviewer);
  assert.equal(taskStaff(deep,t,2).name,'윤성호');
  assert.equal(taskStaff(deep,{...t,flow:undefined},1).name,'윤태성');
  assert.deepEqual(taskRoute(deep,t),t.worker===0?[0,1,3,4]:[0,1,2,3,4]);
 }
 assert.equal(taskStaff(deep,{},0).name,'정하린');
 const plan=dailyPlan(store.state,company,date);
 assert.deepEqual(plan.groups[2].loads,[1,1,1,0,0,1,0,0]);
 assert.equal(plan.groups[2].former,2);
 assert.match(briefing(plan,company),/마르코 비달 총괄/);
});
test('the COO reviews direct reports without adding a department or a second approval',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const direct=assignmentUnits(company)[4],p=company.directReport;
 assert.equal(company.units.length,4);
 assert.deepEqual([p.name,p.model,p.gender,p.age,p.rank],['정수빈','GPT','여',29,'대리']);
 assert.equal(intakeIndex(direct),0);
 assert.equal(p.reviewer,company.executive.name);
 assert.match(roleInstructions(direct,p),/운영부사장 직속 경영관리 담당 정수빈 대리/);
 const today='2026-12-13',store=createStore(memoryStorage());
 const tasks=[0,1,3].map(stage=>({title:'내부 보고',date:today,id:'direct-'+stage,stage,team:4,worker:0,flow:'specialist',log:[],replies:[],amount:0}));
 assert.equal(taskStaff(direct,tasks[0]),p);
 assert.equal(taskStaff(direct,tasks[1]).name,'한지훈');
 assert.equal(taskStaff(direct,tasks[1]).model,'GPT');
 assert.match(taskStaff(direct,tasks[1]).roles,/법무·준법 관리/);
 assert.deepEqual(taskRoute(direct,tasks[0]),[0,1,3,4]);
 assert.deepEqual(taskRoute(direct,{...tasks[0],delegated:true}),[0,1,4]);
 store.workspace({tasks});const data=store.exportAll();store.clear();store.restoreAll(data);
 assert.deepEqual(store.list('tasks'),tasks);
 const plan=dailyPlan(store.state,company,today);
 assert.equal(plan.groups.length,4);
 assert.equal(plan.direct.open.length,2);
 assert.deepEqual(plan.direct.loads,[1]);
 assert.equal(plan.decisions.length,1);
 assert.match(briefing(plan,company),/운영부사장 직속/);
 assert(!briefing(plan,company).includes('내부 보고'));
});
test("legacy records are preserved and new modules round-trip",()=>{
 const storage=memoryStorage(),s=createStore(storage);
 const schedule=s.upsert("schedules",{title:"회의",date:"2026-12-12"}).value;
 const legacy=JSON.stringify({version:1,schedules:[schedule],ledger:[],pilotsWon:2});
 s.restoreAll(legacy);
 const row={title:"보고",stage:0,id:"A-1",team:1,log:[],replies:[],date:"2026-12-12",amount:0};
 s.workspace({tasks:[row],deals:[row],docs:[row]});
 const data=s.exportAll();s.clear();s.restoreAll(data);
 for(const kind of ["tasks","deals","docs"])assert.deepEqual(s.list(kind),[row]);
 assert.equal(s.state.pilotsWon,2);
 assert.deepEqual(s.list("schedules"),[schedule]);
 assert.throws(()=>s.restoreAll("{}"));assert.equal(s.list("tasks").length,1);
});
test("protected storage locks on close, rejects wrong key and flushes queued edits",async()=>{
 const storage=memoryStorage(),fail=()=>assert.fail('write failed');
 const a=vault(storage,fail);
 const s=createStore(a);
 s.upsert("schedules",{title:"never-public",date:"2026-12-15"});
 await a.enable("local-only-test",JSON.stringify(s.state));
 s.setPilotsWon(1);s.setPilotsWon(2);
 assert(await a.close());assert(a.locked);
 assert(!storage.getItem(STORAGE_KEY).includes("never-public"));
 const b=vault(storage,fail);
 await assert.rejects(b.unlock("invalid-passphrase"));
 assert(b.locked);await b.unlock("local-only-test");
 const reopened=createStore(b);
 assert.equal(reopened.state.pilotsWon,2);
 assert.equal(reopened.list("schedules")[0].title,"never-public");
});
test('legacy reviews and backup records remain unchanged after adding specialists',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const unit=company.units[3],date='2026-12-13';
 const tasks=[2,3,4,5].map(worker=>({id:'t-'+worker,title:'확인 대상',team:3,worker,stage:0,date,log:[],replies:[],amount:0}));
 const s=createStore(memoryStorage());
 s.workspace({tasks});const saved=s.exportAll();s.clear();s.restoreAll(saved);
 assert.deepEqual(s.state.tasks,tasks);
 const plan=dailyPlan(s.state,company,date);
 assert.deepEqual(plan.groups[3].loads,[0,0,1,1,1,1,0,0]);
 assert.equal(taskStaff(unit,{},0).name,'이도현');
 for(const r of tasks){
  const [owner,peer,review]=[0,1,2].map(step=>taskStaff(unit,r,step));
  assert.equal(owner,unit.staff[r.worker]);assert.equal(review.name,'한도윤');
  if(r.worker<4){assert.equal(peer.name,'강현우');continue;}
  assert.equal(peer.name,r.worker===4?'김태오':'정유진');
  assert.deepEqual(taskRoute(unit,r),[0,1,2,3,4]);
  assert(taskStep(unit,r,1).includes('교차 점검'));
  assert(briefing(plan,company).includes(unit.webTeam.name+' · '+taskStep(unit,r)));
 }
});
test('the current stage determines workload for all specialists, including reviewers',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const date='2026-12-13',s=createStore(memoryStorage());
 const tasks=[[3,6,0],[3,7,0],[3,6,1],[3,7,2],[0,3,1],[1,4,0],[2,4,0],[3,5,4]].map(([team,worker,stage],i)=>({
  id:'specialist-'+i,title:'내부 업무',team,worker,stage,flow:'specialist',delegated:i===7,date,log:[],replies:[],amount:0
 }));
 s.workspace({tasks});const saved=s.exportAll();s.clear();s.restoreAll(saved);
 assert.deepEqual(s.state.tasks,tasks);
 const plan=dailyPlan(s.state,company,date);
 assert.deepEqual(plan.groups.map(g=>g.loads),[[1,0,0,0,0],[0,0,0,0,1],[0,0,0,0,0,1,0,0],[1,0,0,0,1,0,1,1]]);
 assert.deepEqual(taskRoute(company.units[0],tasks[4]),[0,1,3,4]);
 assert.match(briefing(plan,company),/박준혁/);
});
test('operations lead, workload distribution and briefing privacy',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const chief=company.executive;
 assert.equal(chief.name,'한지훈');assert.equal(chief.gender,'남');assert.equal(chief.model,'GPT');
 assert(company.options.owners.includes(chief.name));
 assert.match(chief.scope,/법무·준법 관리/);
 const prompt=briefing(dailyPlan({tasks:[],schedules:[],docs:[],deals:[]},company,'2026-12-13'),company);
 assert.match(prompt,/한지훈.*GPT/);
 assert.match(prompt,/법률 위험 사전 검토/);
 assert.match(prompt,/외부 변호사/);
 assert.match(prompt,/적법성을 단정하거나/);
 const date='2026-12-12';
 const task={date:'2026-12-09',title:'비공개 업무',team:2,worker:2,stage:0};
 const meeting={date,owner:company.ceo,time:'12:30',title:'비공개 약속',notes:'개인 메모',status:'todo'};
 const plan=dailyPlan({tasks:[task,{...task,stage:3},{...task,stage:4}],schedules:[meeting,{...meeting},{...meeting,status:'done'}],docs:[{...task,stage:1}],deals:[]},company,date);
 assert.equal(plan.overdue,1);assert.equal(plan.decisions.length,2);
 assert.deepEqual(plan.groups[2].loads,[0,0,0,0,0,0,0,0]);
 assert.equal(plan.groups[2].former,1);
 assert.equal(plan.meetings.length,2);assert(plan.meetings.every(s=>s.conflict));
 assert(!briefing(plan,company).includes('비공개'));
 const optIn=briefing(plan,company,true);assert(optIn.includes(task.title));assert(!optIn.includes(meeting.title));assert(!optIn.includes(meeting.notes));
});

test('retired records disappear on load, restore and unlock without losing unrelated records',async()=>{
 const storage=memoryStorage();
 const row={title:'계약',stage:0,id:'D-1',team:1,log:[],replies:[],date:'2026-12-12',amount:50};
 const old=JSON.stringify({version:2,ledger:[{item:'discard-me'}],schedules:[
   {id:'SCH-20261222-01',title:'12월 재정장부 마감',notes:'샘플'},
   {id:'SCH-20261212-01',title:'회의',date:row.date}
 ],docs:[row,{...row,id:'D-2',type:'지출결의서'},{...row,id:'D-3',fin:'FIN-202612-001'}],tasks:[row],deals:[row],pilotsWon:1});
 const check=text=>{
  const data=JSON.parse(text);
  assert.equal(data.version,3);
  assert(!('ledger' in data));
  assert.equal(data.pilotsWon,1);
  assert.deepEqual(data.schedules.map(x=>x.title),['회의']);
  for(const kind of ['tasks','docs','deals'])assert.deepEqual(data[kind],[row]);
 };
 storage.setItem(STORAGE_KEY,old);
 const store=createStore(storage);
 check(storage.getItem(STORAGE_KEY));
 store.restoreAll(old);
 check(store.exportAll());
 const box=vault(storage,()=>assert.fail('save failed'));
 await box.enable('fixture',old);
 await box.close();
 await box.unlock('fixture');
 check(createStore(box).exportAll());
 assert(await box.close());
 await box.unlock('fixture');
 check(box.getItem(STORAGE_KEY));
});
