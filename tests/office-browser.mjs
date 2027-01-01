// Synthetic local storage and an offline schedule service. No real Notion requests.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import worker from '../worker/notion.mjs';
import {STORAGE_KEY} from '../assets/store.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const base='https://leeandlee0713.github.io/footballcolors-portal/';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
try {
 const page=await browser.newPage();
 page.setDefaultTimeout(4000);
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  assert.doesNotMatch(url.pathname,/ledger|finance|disclosure/);
  if(req.url().startsWith(base)){
   const file=url.pathname.slice(new URL(base).pathname.length)||'index.html';
   if(!/^(index\.html|assets\/[\w.-]+|data\/[\w.-]+\.json)$/.test(file))return route.abort();
   return route.fulfill({path:join(root,file),contentType:/\.m?js$/.test(file)?'text/javascript':undefined});
  }
  if(!url.hostname.endsWith('.workers.dev'))return route.abort();
  if(url.pathname==='/sync'){
   assert.deepEqual(req.postDataJSON(),{op:'list',area:'schedule'});
   return route.fulfill({json:{items:[],options:{}}});
  }
  const res=await worker.fetch(new Request(url),{});
  return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 await page.addInitScript(key=>{
  if(window===top&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({
   version:2,ledger:[{item:'old'}],docs:[{type:'지출결의서'}],pilotsWon:2
  }));
 },STORAGE_KEY);
 await page.goto(base+'#/dashboard');
 await page.locator('.pagehead').waitFor();
 const data=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),STORAGE_KEY);
 assert.equal(data.pilotsWon,2);assert.equal(data.docs.length,0);assert(!('ledger' in data));
 for(const path of ['dashboard','easy/dashboard','operations','tasks','docs','deals','data','easy/data','manual','schedule']){
  await page.goto(base+'#/'+path);
  await page.waitForFunction(path=>document.querySelector('.pagehead')&&location.hash==='#/'+path,path);
  if(path==='manual')await page.locator('#lexicon input[type=search]').waitFor();
  if(path==='docs'){
   await page.locator('[data-do=new]').first().click();
   const opts=await page.locator('#panel select[name=type]').textContent();
   assert.match(opts,/일반 품의/);assert.doesNotMatch(opts,/지출/);
   await page.locator('#panel [data-do=close]').click();
  }
  if(path==='schedule'){
   const frame=page.frameLocator('.schedule-frame');
   await frame.locator('#new').waitFor();
   await frame.locator('#new').click();
   await frame.locator('#edit input[name=제목]').waitFor();
   await frame.locator('#close').click();
   await page.goto(base+'#/schedule/calendar');
   await frame.locator('.calendar').waitFor();
  }
  assert.doesNotMatch(await page.locator('body').innerText(),/재정장부|전표|공시자료|지출결의서|순현금흐름|인프라비|장부 관리/);
  assert.equal(await page.locator('a[href*="ledger"]').count(),0);
 }
 for(const path of ['ledger','ledger/disclosure','easy/ledger/fields']){
  await page.goto(base+'#/'+path);
  await page.locator('.pagehead').waitFor({state:'detached'});
  assert.equal(await page.locator('iframe').count(),0);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS office routes, legacy redirects, storage, document forms, dictionary and schedule controls');
} finally {await browser.close()}
