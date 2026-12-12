import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStore, STORAGE_KEY} from '../assets/store.mjs';
import {vault} from '../assets/vault.mjs';

function memoryStorage(){
 const map=new Map();
 return {getItem:k=>map.get(k)??null, setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
test("every department has the same three AI levels and fictional profiles",async()=>{
 const {units}=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 assert.equal(units.length,4);
 for(const {staff} of units){
  assert.deepEqual(staff.map(m=>m.model),["Claude","GPT","Gemini","Gemini"]);
  assert(staff.every(m=>m.name&&m.title&&m.age>=18&&m.gender));
 }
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
import {dailyPlan,briefing} from '../assets/operations.mjs';
test('operations lead, workload distribution and briefing privacy',async()=>{
 const company=JSON.parse(await readFile(new URL('../data/company.json',import.meta.url)));
 const chief=company.executive;
 assert.equal(chief.name,'한지훈');assert.equal(chief.gender,'남');assert.equal(chief.model,'Claude');
 assert(company.options.owners.includes(chief.name));
 const date='2026-12-12';
 const task={date:'2026-12-09',title:'비공개 업무',team:2,worker:2,stage:0};
 const meeting={date,owner:company.ceo,time:'12:30',title:'비공개 약속',notes:'개인 메모',status:'todo'};
 const plan=dailyPlan({tasks:[task,{...task,stage:3},{...task,stage:4}],schedules:[meeting,{...meeting},{...meeting,status:'done'}],docs:[{...task,stage:1}],deals:[]},company,date);
 assert.equal(plan.overdue,1);assert.equal(plan.decisions.length,2);
 assert.equal(plan.groups[2].worker,3);assert.deepEqual(plan.groups[2].loads,[1,0]);
 assert.equal(plan.meetings.length,2);assert(plan.meetings.every(s=>s.conflict));
 assert(!briefing(plan,company).includes('비공개'));
 const optIn=briefing(plan,company,true);assert(optIn.includes(task.title));assert(!optIn.includes(meeting.title));assert(!optIn.includes(meeting.notes));
});
