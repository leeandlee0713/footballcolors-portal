import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,origin,digest} from './notion-fixture.mjs';

async function signed(area,op='list'){
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const raw=Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey));
  const body=JSON.stringify({area,op}),ts=String(Date.now());
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,Buffer.from(ts+'\n'+body));
  return [new Request(origin+'/finance/sync',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
    'X-Device':raw.toString('base64'),'X-Time':ts,'X-Sign':Buffer.from(sig).toString('base64')},body}),digest(raw)];
}

test('ledger groups across pages and sorts full Korean transaction time, undated last',async()=>{
  const {dispatch}=fixture();
  const res=await dispatch(...await signed('ledger'));
  const {groups,items}=await res.json();
  const titles=groups.map(g=>items.find(r=>r.id===g.ids[0]).기록);
  assert.deepEqual(titles.slice(0,4),['예시 구매','예시 매출','예시 이체','예시 제작비']);
  assert.equal(titles.at(-1),'예시 날짜누락');
  assert.equal(groups[2].ids.length,2);
  assert.equal(groups[0].ok,false);
  assert.equal(groups.find(g=>g.scope==='혼합').ids.length,2);
  assert.equal(new Set(groups.flatMap(g=>g.ids)).size,items.length);
  assert.equal(groups.flatMap(g=>g.ids).length,items.length);
});

test('only verified, balanced and linked vouchers enter monthly reports, with no row details',async()=>{
  const {dispatch,calls,entries}=fixture();
  const res=await dispatch(...await signed('disclosure'));
  assert.equal(res.status,200);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  const report=await res.json();
  assert.doesNotMatch(JSON.stringify(report),/예시 |PRIVATE-MEMO|테스트 계정|TEST-|판단근거|전표번호/);
  const items=report.items.map(({month,latest,included,excluded,income,cost,inflow,outflow,check})=>
    ({month,latest,included,excluded,income,cost,inflow,outflow,check}));
  assert.deepEqual({undated:report.undated,items},{undated:1,items:[
    {month:'2026-12',latest:'2026-12-07',included:5,excluded:3,income:160000,cost:47500,inflow:163000,outflow:50500,check:'일치'},
    {month:'2026-11',latest:'2026-11-29',included:1,excluded:0,income:0,cost:1500,inflow:0,outflow:1500,check:'일치'}
  ]});
  entries[0].properties.계정.relation=[];
  const next=await (await dispatch(...await signed('disclosure'))).json();
  assert.equal(next.items[0].cost,-2500);
  assert.equal(next.items[0].excluded,4);
  assert.equal(next.items[0].check,'차이 있음');
  assert(calls.every(([path,method])=>method==='GET'||(method==='POST'&&path.endsWith('/query'))));
});

test('unregistered devices and disclosure write requests never reach Notion',async()=>{
  const {dispatch,calls}=fixture();
  for (const area of ['ledger','disclosure']){
    const [req]=await signed(area);
    assert.equal((await dispatch(req,'')).status,403);
  }
  for (const op of ['edit','amount','create','trashCompletedTasks']){
    assert.equal((await dispatch(...await signed('disclosure',op))).status,405);
  }
  assert.equal(calls.length,0);
});

test('partial or duplicated Notion closings are never reported as a match',async()=>{
  const {dispatch,months}=fixture();
  const read=async()=> (await (await dispatch(...await signed('disclosure'))).json()).items[0];
  months[0].properties.차대차액.formula.number=1;
  assert.equal((await read()).check,'차이 있음');
  months[0].properties.분개.has_more=true;
  assert.equal((await read()).check,'미대조');
  months[0].properties.분개.has_more=false;
  months.push(structuredClone(months[0]));
  assert.equal((await read()).check,'미대조');
});

test('dates crossing midnight use the Seoul period, an empty source has no made-up reports',async()=>{
  const {dispatch,entries}=fixture();
  for(const line of entries.slice(0,2))line.properties.거래일시.date.start='2026-11-30T15:02:00Z';
  const read=async()=> (await (await dispatch(...await signed('disclosure'))).json());
  const result=await read();
  assert.equal(result.items[0].included,5);
  assert.equal(result.items[0].check,'일치');
  entries.length=0;
  const resultEmpty=await read();
  assert.equal(resultEmpty.undated,0);
  assert(resultEmpty.sections.concat(resultEmpty).every(s=>!s.items.length));
});

test('a month with no eligible vouchers is on hold and not reconciled',async()=>{
  const {dispatch,entries}=fixture();
  for(const line of entries)line.properties.상태.select={name:'확인필요'};
  const report=await (await dispatch(...await signed('disclosure'))).json();
  assert.equal(report.items[0].included,0);
  assert.equal(report.items[0].excluded,8);
  assert.equal(report.items[0].check,'미대조');
});

test('a fully signed enrolled device still needs an active user and correct Access application',async()=>{
  const {dispatch,calls}=fixture();
  for(const scenario of [
    {assertion:''},{assertion:'not.a.token'},{env:{ACCESS_AUD:''}},{env:{FINANCE_USERS:{}}},
    {claims:{aud:['another-app']}},{claims:{exp:1}},{claims:{nbf:4102444800}},
    {claims:{iss:'https://another.cloudflareaccess.com'}},{claims:{sub:'unmapped'}},
    {claims:{type:'service'}},{env:{FINANCE_USERS:{'test-user':{role:'owner',devices:['different']}}}},
    ...['developer','tester','department','external'].map(role=>({role}))
  ]){
    const res=await dispatch(...await signed('disclosure'),scenario);
    assert.equal(res.status,403);
  }
  assert.equal(calls.length,0);
});

test('business-only roles cannot obtain personal or mixed rows, totals, raw account lists or write',async()=>{
  const {dispatch,entries,calls}=fixture();
  for(const role of ['operations','finance']){
    for(const op of ['amount','edit','create']){
      assert.equal((await dispatch(...await signed('ledger',op),{role})).status,403);
    }
  }
  assert.equal((await dispatch(...await signed('ledger'),{role:'operations'})).status,403);
  assert.equal(calls.length,0);
  const business=await (await dispatch(...await signed('ledger'),{role:'finance'})).json();
  assert(business.readOnly);
  assert.equal(business.groups.length,4);
  assert(business.items.every(r=>r.생활사업==='사업'));
  assert.doesNotMatch(JSON.stringify(business),/PRIVATE-MEMO|예시 기타|예시 이체|예시 구매|테스트 계정|판단근거/);
  for(const role of ['operations','finance']){
    const report=await (await dispatch(...await signed('disclosure'),{role})).json();
    assert.equal(report.view,'business');
    assert.equal(report.items.length,1);
    assert.equal(report.items[0].cost,47000);
    assert.equal(report.items[0].included,3);
    assert.doesNotMatch(JSON.stringify(report),/sections|history|digest|개인|생활|미분류|혼합|공통/);
  }
  entries[0].properties.생활사업.select=null;
  const after=await (await dispatch(...await signed('ledger'),{role:'finance'})).json();
  assert.equal(after.groups.length,3);
  assert.doesNotMatch(JSON.stringify(after),/제작비/);
});

test('temporary payable, unresolved cash payment, common and unclassified remain separate',async()=>{
  const f=fixture();
  f.entries.length=0;
  f.accounts[4].properties.계정과목.title[0].plain_text='기타 미지급금 (임시)';
  f.add('보류','2026-12-02','생활',14,15,1200);
  f.add('현금확인','2026-12-03','사업',14,11,2500);
  f.entries.at(-1).properties.판단근거.rich_text=[{plain_text:'지급수단 미확인'}];
  f.add('확정','2026-12-04','사업',14,11,3300);
  f.add('공유','2026-12-05','공통',14,11,4000);
  f.add('미지정','2026-12-06',null,14,11,5000);
  f.add('미확정','2026-12-06',null,14,11,500000,'확인필요');
  const report=await (await f.dispatch(...await signed('disclosure'))).json();
  const r=report.items[0];
  assert.deepEqual([r.included,r.excluded,r.cost,r.outflow,r.pending,r.pendingAmount],[5,1,16000,12300,2,3700]);
  assert.equal(r.stage,'작성 중');
  const [business,personal,open]=report.sections.map(section=>section.items[0]);
  assert.deepEqual([business.cost,business.outflow,personal.cost,personal.outflow],[5800,3300,1200,0]);
  assert.equal(open.unassignedCost,5000);
  assert.deepEqual(open.parts.map(p=>[p.scope,p.count,p.cost]),[['미분류',2,5000],['공통',1,4000]]);
  assert.equal(r.cost,business.cost+personal.cost+open.cost);
});

test('26 journal lines with paginated rollups reconcile without accepting a partial page',async()=>{
  const f=fixture();
  f.entries.length=0;
  for(let i=0;i<13;i++)f.add('시험'+i,'2026-12-09','사업',14,11,200);
  const a=f.months[0].properties;
  a.분개.has_more=true;
  const names=['수익합계','비용합계','현금유입','현금유출','차변합계','대변합계'];
  names.forEach((key,i)=>{
    const id='field'+i;
    a[key]={id,type:'rollup',rollup:{type:'incomplete'}};
    f.rollups.set(id,[0,2600,0,2600,2600,2600][i]);
  });
  const read=async()=> (await (await f.dispatch(...await signed('disclosure'))).json()).items[0];
  const first=await read();
  assert.deepEqual([first.included,first.cost,first.check,first.stage],[13,2600,'일치','검토 필요']);
  assert.equal(f.propertiesRead.length,12);
  f.rollups.set('field5',2599);
  assert.equal((await read()).check,'차이 있음');
  f.rollups.set('field5',null);
  assert.equal((await read()).check,'미대조');
});

test('fixed and forecast values require explicit plans for that report and the next month',async()=>{
  const {dispatch}=fixture();
  const env={FINANCE_PLANS:{business:{'2027-01':{fixed:100,expected:230}},all:{'2027-01':{fixed:999,expected:450}}}};
  const report=await (await dispatch(...await signed('disclosure'),{env})).json();
  assert.equal(report.items[0].nextPlan,null);
  assert.deepEqual(report.sections[0].items[0].nextPlan,{fixed:100,expected:230});
  assert.equal(report.sections[1].items[0].nextPlan,null);
});

test('only ordered, owner-signed receipts can close the same verified revision',async()=>{
  const {receiptMessage}=await import('../worker/finance-access.mjs');
  const f=fixture();
  f.entries.length=0;
  f.add('테스트','2026-11-29','생활',14,11,1500,'확정',22);
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const raw=Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey));
  const device=digest(raw);
  const history=[];
  const settings={FINANCE_CLOSINGS:{'2026-11':history}};
  let signerRole='owner';
  const read=async()=>{
    const [req,viewer]=await signed('disclosure');
    const res=await f.dispatch(req,viewer,{env:{...settings,DEVICES:viewer+','+device,FINANCE_USERS:{
      'test-user':{role:'owner',devices:[viewer]},approver:{role:signerRole,devices:[device]}
    }}});
    assert.equal(res.status,200);
    return (await res.json()).items[0];
  };
  const original=await read();
  assert.equal(original.stage,'검토 필요');
  async function receipt(stage,n){
    const event={sub:'approver',at:new Date(Date.now()-5000+n).toISOString(),stage,
      digest:original.digest,publicKey:raw.toString('base64url')};
    event.signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,
      receiptMessage('test-audience','2026-11',event))).toString('base64url');
    return event;
  }
  const review=await receipt('검토 완료',1);
  const approval=await receipt('결산 확정',2);
  history.push(approval);
  assert.equal((await read()).stage,'작성 중');
  history[0]=review;
  assert.equal((await read()).stage,'검토 완료');
  history.push(approval);
  const confirmed=await read();
  assert.equal(confirmed.stage,'결산 확정');
  assert.equal(confirmed.history.length,2);
  assert.doesNotMatch(JSON.stringify(confirmed),/approver|publicKey|signature/);
  signerRole='operations';
  assert.equal((await read()).stage,'작성 중');
  signerRole='owner';
  history[1]={...approval,signature:review.signature};
  assert.equal((await read()).stage,'작성 중');
  history[1]=approval;
  f.months[1].properties.비용합계.rollup.number=0;
  const mismatch=await read();
  assert.equal(mismatch.stage,'작성 중');
  assert(mismatch.issues.includes('월별 결산 불일치'));
  f.months[1].properties.비용합계.rollup.number=1500;
  f.entries[0].properties.기록.title[0].plain_text='수정한 가상 명칭';
  const revised=await read();
  assert.equal(revised.stage,'작성 중');
  assert(revised.issues.includes('기존 검토·확정 후 원장 변경'));
  assert(revised.history.every(h=>!h.current));
});

test('financial data is unavailable through the schedule route and vice versa',async()=>{
  const {dispatch,calls}=fixture();
  const [original,device]=await signed('ledger');
  const wrong=new Request(origin+'/sync',{method:'POST',headers:original.headers,body:await original.text()});
  assert.equal((await dispatch(wrong,device)).status,403);
  assert.equal((await dispatch(...await signed('schedule'))).status,403);
  assert.equal(calls.length,0);
});

const deviceSettings={assertion:'',env:{
  OWNER_PASSKEY:'FC1-synthetic',FINANCE_CHALLENGE_KEY:Buffer.alloc(32,7).toString('base64url')
}};
test('enrolled devices can read all ledger groups with only display fields and no source identifiers',async()=>{
  const {dispatch,entries,calls}=fixture();
  const result=await dispatch(...await signed('ledger'),deviceSettings);
  assert.equal(result.status,200);
  assert.match(result.headers.get('Cache-Control'),/no-store/);
  const read=await result.json();
  assert.equal(read.deviceView,true);
  assert.equal(read.readOnly,true);
  assert.equal(read.items.length,entries.length);
  assert.deepEqual(new Set(read.groups.map(g=>g.scope)),new Set(['생활','사업','공통','혼합','미분류']));
  assert.deepEqual(read.groups.flatMap(g=>g.ids),read.items.map(r=>r.id));
  assert.equal(read.items[0].기록,'예시 구매');
  assert(read.items.every(r=>r.계정명));
  assert(!read.accounts&&!read.months&&!read.sections);
  assert.doesNotMatch(JSON.stringify(read),/판단근거|PRIVATE-MEMO|결산월|증빙|FINANCE_USERS|OWNER_PASSKEY/);
  assert(entries.every(r=>!JSON.stringify(read).includes(r.id)));
  assert(calls.every(([path,method])=>method==='GET'||(method==='POST'&&path.endsWith('/query'))));
});

test('the registered-device exception never authorizes reports, writes or unsigned lookups',async()=>{
  const {dispatch,calls}=fixture();
  for(const [area,op] of [['disclosure','list'],['ledger','edit'],['ledger','amount'],['ledger','create'],['ledger','trashCompletedTasks']]){
    const [req,device]=await signed(area,op);
    const res=await dispatch(req,device,deviceSettings);
    assert.equal(res.status,401);
    assert((await res.json()).challenge);
  }
  const [unknown]=await signed('ledger');
  assert.equal((await dispatch(unknown,'',deviceSettings)).status,403);
  const [unsigned,id]=await signed('ledger');
  unsigned.headers.delete('X-Sign');
  assert.equal((await dispatch(unsigned,id,deviceSettings)).status,403);
  assert.equal(calls.length,0);
  const [bad,key]=await signed('ledger');
  bad.headers.set('X-Owner-Proof','invalid');
  assert.equal((await (await dispatch(bad,key,deviceSettings)).json()).readOnly,true);
});
