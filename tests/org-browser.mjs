// Optional offline browser test with synthetic tasks. No live portal or Notion requests.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {STORAGE_KEY} from '../assets/store.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const base='https://portal.test/';
const root=fileURLToPath(new URL('../',import.meta.url));
const company=JSON.parse(await readFile(join(root,'data/company.json')));
const deep=company.units[2];
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
const initial={version:2,ledger:[],schedules:[],deals:[],docs:[],tasks:[{
 id:'old-1',title:'기존 훈련 업무',team:2,worker:2,stage:0,flow:'specialist',replies:[],log:[],
 date:'2026-12-13',project:'풋볼컬러스 DEEP',priority:'P1 · 보통',amount:0
}]};
async function run(width,height){
 const page=await browser.newPage({viewport:{width,height},locale:'ko-KR',serviceWorkers:'block'});
 page.setDefaultTimeout(6000);
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin+'/'!==base)return route.abort();
  const file=url.pathname.slice(1)||'index.html';
  if(!/^(index\.html|assets\/[\w.-]+|data\/company\.json)$/.test(file))return route.abort();
  return route.fulfill({path:join(root,file),contentType:/\.m?js$/.test(file)?'text/javascript':undefined});
 });
 await page.addInitScript(([key,data])=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(data));
 },[STORAGE_KEY,initial]);
 const tasks=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).tasks,STORAGE_KEY);
 const panel=page.locator('#panel');
 const close=()=>panel.locator('[data-do=close]').click();
 const chart=page.locator('.tree .specialties');
 const cards=chart.locator('.person');
 const checkFit=async selector=>{
  const overflow=await page.locator(selector).evaluateAll(list=>list.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
  assert.deepEqual(overflow,[],width+'px overflow in '+selector);
 };
 await page.goto(base+'#/org');
 await chart.waitFor();
 assert.deepEqual(await chart.locator('h3').allTextContents(),['총괄','분석','훈련','데이터','피지오']);
 assert.deepEqual(await chart.locator('.person b').allTextContents(),[0,1,2,7,3,4,5,6].map(i=>deep.staff[i].name));
 assert.equal(await page.locator('.person[data-model="GPT"]').count(),27);
 assert.equal(await page.locator('.person:not([data-model="GPT"])').count(),0);
 assert.match(await page.locator('.executive-row').innerText(),/GPT/);
 assert.doesNotMatch(await page.locator('.org-page').innerText(),/gemini|claude|undefined|null/i);
 assert(!/윤성호|정하린/.test(await page.locator('.org-page').innerText()));
 await checkFit('html,.tree,.specialties,.specialties .person');
 if(process.env.SCREENSHOTS){
  await page.screenshot({path:join(process.env.SCREENSHOTS,'deep-'+width+'.png'),fullPage:true,clip:await chart.boundingBox()});
 }
 for(const [i,p] of deep.staff.entries()){
  const card=chart.locator('.person[data-i="'+i+'"]');
  assert((await card.innerText()).includes(p.specialty));
  await card.click();
  const prompt=await panel.locator('.org-profile textarea').inputValue();
  assert([p.model,p.name,p.specialty,p.roles,p.handoff].every(field=>prompt.includes(field)));
  await checkFit('#panel,#panel form,.org-profile');
  await panel.locator('[data-do=assign]').click();
  assert.equal(await panel.locator('select[name=worker]').inputValue(),String(i));
  assert.equal(await panel.locator('select[name=worker] option').count(),8);
  const steps=await panel.locator('.route-preview').textContent();
  assert(steps.startsWith(p.name+' → '+p.reviewer));
  assert.equal(steps.split(deep.staff[0].name).length,2);
  if(i!==0){await close();continue}
  await panel.locator('[name=title]').fill('전술 칼럼 테스트');
  await panel.getByRole('button',{name:'저장',exact:true}).click();
  await panel.waitFor({state:'hidden'});
 }
 const [created,old]=await tasks();
 assert.deepEqual(old,initial.tasks[0]);
 assert.equal(created.roster,deep.roster);
 await page.goto(base+'#/tasks');
 await page.getByText(created.title,{exact:true}).click();
 assert.match(await panel.locator('#prompt').inputValue(),/마르코 비달.*GPT/);
 await checkFit('#panel,.steps,.steps span');
 await close();
 const editOld=async()=>{
  await page.getByText(old.title,{exact:true}).click();
  assert.match(await panel.locator('#prompt').inputValue(),/정하린 · GPT/);
  await panel.locator('[data-do=change]').click();
  assert.match(await panel.locator('.route-preview').textContent(),/^정하린 → 윤태성 → 윤성호/);
 };
 await editOld();
 await panel.locator('[name=date]').fill('2026-12-14');
 await panel.getByRole('button',{name:'저장',exact:true}).click();
 const kept=(await tasks()).find(t=>t.id===old.id);
 assert.equal(kept.worker,old.worker);
 assert.equal(kept.roster,undefined);
 await editOld();
 await panel.locator('select[name=worker]').selectOption('2');
 assert.match(await panel.locator('.route-preview').textContent(),/^루카 모레티 → 윤태성 → 마르코 비달/);
 await panel.getByRole('button',{name:'저장',exact:true}).click();
 await page.reload();
 await page.getByText(old.title,{exact:true}).click();
 assert.match(await panel.locator('#prompt').inputValue(),/루카 모레티 · GPT/);
 await close();
 await page.goto(base+'#/operations');
 await page.locator('.dispatch').waitFor();
 const delegates=page.locator('.dispatch [data-do=delegate][data-team="2"]');
 assert.equal(await delegates.count(),8);
 assert.deepEqual(await delegates.locator('small').allTextContents(),['1건','0건','1건','0건','0건','0건','0건','0건']);
 await page.goto(base+'#/easy/org');
 await chart.waitFor();
 assert.equal(await cards.count(),8);
 await cards.filter({hasText:'마이클 세트피스'}).click();
 assert.doesNotMatch(await panel.innerText(),/undefined|null/);
 await panel.locator('[data-do=assign]').click();
 await panel.locator('[name=title]').fill('세트피스 테스트');
 await panel.getByRole('button',{name:'저장',exact:true}).click();
 await panel.waitFor({state:'hidden'});
 await page.reload();
 await chart.waitFor();
 const saved=(await tasks()).find(t=>t.title==='세트피스 테스트');
 assert.equal(saved.worker,7);
 assert.equal(saved.roster,deep.roster);
 await page.goto(base+'#/tasks');
 await page.getByText(saved.title,{exact:true}).click();
 assert.match(await panel.locator('#prompt').inputValue(),/마이클 세트피스.*GPT/);
 assert.deepEqual(errors,[]);
 console.log('PASS',width,height,'five groups, eight profiles, request text, assignments, preserved previous task, explicit reassignment, reload, workload, easy view');
 await page.close();
}
try{
 for(const [w,h] of [[1440,900],[1024,768],[375,740],[320,680]])await run(w,h);
}finally{await browser.close()}
