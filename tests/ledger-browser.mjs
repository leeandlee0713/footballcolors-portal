// Optional offline Chromium smoke test. Every portal/Worker request is intercepted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {fixture,origin,digest} from './notion-fixture.mjs';
import worker from '../worker/notion.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const portal='https://leeandlee0713.github.io/footballcolors-portal/';

const screenshots=process.env.SCREENSHOTS;
const backup=JSON.stringify({version:2,ledger:[
  {date:'2026-12-01',id:'FIN-202612-001',type:'income',category:'기타',item:'LEGACY_ONLY',memo:'',method:'',project:'',amount:999999}
]});
async function run(width,height){
  // Use a fresh test-only profile for each viewport, with embedded storage enabled.
  const profile=await mkdtemp(resolve(tmpdir(),'fc-ledger-test-'));
  await mkdir(resolve(profile,'Default'));
  await writeFile(resolve(profile,'Default','Preferences'),JSON.stringify({profile:{cookie_controls_mode:0}}));
  const context=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_PATH||undefined,viewport:{width,height},serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul'});
  const sample=fixture(),errors=[];
  let allowed=true,role='owner';
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    try{
      if(url.origin===origin){
        const headers=await request.allHeaders();
        let res;
        if(request.method()==='POST'){
          const body=request.postData(),command=JSON.parse(body);
          assert.equal(url.pathname,command.area==='schedule'?'/sync':'/finance/sync');
          assert.deepEqual(command,{op:'list',area:command.area});
          assert(['ledger','disclosure','schedule'].includes(command.area));
          const device=digest(Buffer.from(headers['x-device'],'base64'));
          res=await sample.dispatch(new Request(url,{method:'POST',headers,body}),allowed?device:'',{role});
        }else res=await worker.fetch(new Request(url),{});
        return await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
      }
      if(url.href.startsWith(portal)){
        const file=url.pathname.slice(new URL(portal).pathname.length)||'index.html';
        assert(/^(index\.html|assets\/[\w./-]+|data\/company\.json)$/.test(file));
        return await route.fulfill({path:resolve(root,file),contentType:/\.m?js$/.test(file)?'text/javascript':undefined});
      }
    }catch(error){errors.push(String(error))}
    await route.abort();
  });
  await context.addInitScript(({portal,backup})=>{
    if(location.href.startsWith(portal))localStorage.setItem('fc-portal:v1',backup);
  },{portal,backup});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror',error=>errors.push(String(error)));
  const frame=page.frameLocator('.ledger-frame');
  // Wait for the portal transition before scrolling a control inside a second viewport.
  const clickInFrame=async target=>{
    await page.locator('.canvas').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await target.click();
  };
  const checkWidth=async()=>{
    for(const root of [page,frame]){
      const [actual,max]=await root.locator('html').evaluate(el=>[el.scrollWidth,el.clientWidth]);
      assert(actual<=max+1,'horizontal overflow '+actual+' / '+max+' on '+page.url());
    }
  };
  try{
    await page.goto(portal+'#/schedule');
    const schedule=page.frameLocator('.schedule-frame');
    await schedule.locator('.lane').first().waitFor();
    assert.equal(await schedule.locator('.lane').count(),3);
    await page.locator('[data-view="calendar"]').click();
    await schedule.locator('[role="grid"]').waitFor();
    const nav=page.locator('.ledger-source nav');
    await page.evaluate(()=>{document.documentElement.dataset.financeBridge='legacy'});
    await page.goto(portal+'#/ledger');
    await frame.locator('.voucher').first().waitFor();
    assert.equal(await page.locator('.ledger-frame').getAttribute('src'),origin+'/ledger');
    for(const label of ['분야별','공시자료']){
      await nav.getByText(label).click();
      await page.locator('.ledger-source [role="status"]').filter({hasText:label}).waitFor();
      assert.equal(await page.locator('.ledger-frame').count(),0);
    }
    await page.evaluate(()=>{document.documentElement.dataset.financeBridge='v2'});
    await nav.getByText('Notion 목록').click();
    await frame.locator('.voucher').first().waitFor();
    assert.deepEqual(await nav.locator('a').allTextContents(),['Notion 목록','분야별','공시자료']);
    assert.equal(await frame.locator('.voucher').count(),10);
    assert.deepEqual((await frame.locator('.subject b').allTextContents()).slice(0,3),['예시 구매','예시 매출','예시 이체']);
    await checkWidth();
    await frame.locator('#category').selectOption('수익');
    assert.equal(await frame.locator('.voucher').count(),1);
    assert.equal(await frame.locator('.voucher .line').count(),2);
    await frame.locator('#category').selectOption('');
    await frame.locator('#filter').selectOption('확인 필요');
    assert.equal(await frame.locator('.voucher').count(),4);
    await frame.locator('#filter').selectOption('');
    await frame.locator('#month').selectOption('2026-11');
    assert.equal(await frame.locator('.voucher').count(),1);
    await nav.getByText('분야별').click();
    await frame.locator('.cards').first().waitFor();
    assert.equal(await frame.locator('.lane').count(),5);
    assert.deepEqual(await frame.locator('[data-column="사업"] .subject b').allTextContents(),['예시 매출','예시 제작비','예시 환불','예시 날짜누락']);
    assert.equal(await frame.locator('.voucher').count(),10);
    await checkWidth();
    if(screenshots){
      await frame.locator('#info').evaluate(el=>{el.textContent='화면 예시 · 가상 전표로 테스트 중'});
      await page.evaluate(()=>scrollTo(0,0));
      await page.screenshot({path:resolve(screenshots,'fields-'+width+'.png'),fullPage:true});
    }
    await frame.locator('#scope').selectOption('혼합');
    assert.equal(await frame.locator('.voucher').count(),1);
    await frame.locator('#search').fill('no match');
    assert.equal(await frame.locator('.voucher').count(),0);
    await nav.getByText('공시자료').click();
    await frame.locator('.filing').first().waitFor();
    assert.deepEqual(await frame.locator('.period').allTextContents(),['2026-12','2026-11']);
    assert.equal(await frame.locator('#new,[data-id],[data-pair]').count(),0);
    assert.doesNotMatch(await frame.locator('body').textContent(),/LEGACY_ONLY|PRIVATE-MEMO|예시 매출|테스트 계정/);
    const scopes=frame.locator('.reports-nav button');
    assert.deepEqual(await scopes.allTextContents(),['통합 재무보고서','사업 재무보고서','생활 재무보고서','공통·미분류 내역']);
    for(const label of ['사업','생활','공통','통합']){
      await clickInFrame(scopes.filter({hasText:label}));
      await frame.locator('.filing').first().waitFor();
      await clickInFrame(frame.locator('.filing summary').first());
      await frame.locator('.filing[open] table').first().waitFor();
      assert.match(await frame.locator('.filing[open] h2').innerText(),new RegExp(label));
      await checkWidth();
    }
    assert.match(await frame.locator('.filing[open] .financial').innerText(),/112,500원/);
    await checkWidth();

    assert.match(await frame.locator('.filing[open]').innerText(),/결산 대조 · 일치/);
    await frame.locator('#search').fill('FC-M-202612');
    assert.equal(await frame.locator('.filing').count(),1);
    await frame.locator('#search').fill('');
    await frame.locator('#filter').selectOption('작성 중');
    assert.equal(await frame.locator('.filing').count(),2);
    const before=sample.entries[0].properties.계정.relation;
    sample.entries[0].properties.계정.relation=[];
    await frame.locator('#refresh').press('Enter');
    await frame.locator('.filing[open] .held').filter({hasText:'4건'}).waitFor();
    assert.match(await frame.locator('.filing[open]').innerText(),/결산 대조 · 차이 있음/);
    await page.locator('.pagehead a').click();
    await page.waitForURL('**/#/easy/ledger/disclosure');
    await page.locator('.easy .ledger-frame').waitFor();
    await frame.locator('.filing').first().waitFor();
    await checkWidth();
    role='operations';
    await frame.locator('#refresh').press('Enter');
    await frame.locator('.reports-nav button:only-child').waitFor();
    assert.deepEqual(await scopes.allTextContents(),['사업 재무보고서']);
    assert.doesNotMatch(await frame.locator('body').innerText(),/통합 재무보고서|개인 자산|미분류·혼합/);
    allowed=false;
    await frame.locator('#refresh').press('Enter');
    await frame.locator('.lock').waitFor();
    assert.equal(await frame.locator('.filing').count(),0);
    allowed=true;
    role='finance';
    await page.goto(portal+'#/ledger');
    await frame.locator('.voucher').first().waitFor();
    assert.equal(await frame.locator('#new, [data-pair], [data-id]').count(),0);
    assert.doesNotMatch(await frame.locator('body').innerText(),/예시 구매|예시 이체|예시 기타/);
    role='owner';allowed=false;
    await page.goto(portal+'#/data');
    await page.locator('#legacy-ledger > summary').click();
    await page.locator('#legacy-ledger [data-filter="ledger.month"]').selectOption('all');
    assert.match(await page.locator('#legacy-ledger').innerText(),/999,999/);
    assert.equal(await page.evaluate(()=>localStorage.getItem('fc-portal:v1')),backup);
    // Storage-denied iframe must provide a first-party fallback with the same auth.
    await page.addInitScript(()=>{
      if(top!==window)indexedDB.open=()=>{throw new DOMException('storage disabled','SecurityError')};
    });
    await page.goto(portal+'#/ledger/disclosure');
    const link=frame.getByRole('link',{name:/공시자료 새 탭에서 열기/});
    assert.equal(await link.getAttribute('href'),origin+'/disclosure');
    const popup=context.waitForEvent('page',{timeout:5000});
    await clickInFrame(link);
    const report=await popup;
    report.setDefaultTimeout(5000);
    await report.locator('.lock').waitFor();
    allowed=true;
    sample.entries[0].properties.계정.relation=before;
    sample.entries[0].properties.판단근거.rich_text=[{plain_text:'지급수단 미확인'}];
    await report.locator('#refresh').click();
    await report.locator('.filing summary').first().click();
    await report.locator('.filing[open] .financial').waitFor();
    assert.match(await report.locator('.filing[open] .payment').innerText(),/1건 · 50,000원/);
    if(screenshots){
      await report.locator('#info').evaluate(el=>{el.textContent='화면 예시 · 가상 전표로 테스트 중'});
      await report.screenshot({path:resolve(screenshots,'report-'+width+'.png'),fullPage:true});
    }
    assert.deepEqual(errors,[]);
    console.log('OK',width,height,'schedule, phased release, ledger, fields, reports, access denial, local backup, fallback');
  }catch(error){
    console.error(errors,await frame.locator('#info').textContent({timeout:500}).catch(()=>''));
    throw error;
  }finally{await context.close();await rm(profile,{recursive:true,force:true})}
}
for(const [w,h] of [[1440,900],[375,740],[320,680]])await run(w,h);
