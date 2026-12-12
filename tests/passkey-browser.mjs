// Isolated browser and a temporary virtual authenticator. No live connections.
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import worker from '../worker/notion.mjs';
import {fixture,origin,digest} from './notion-fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const portal='https://leeandlee0713.github.io';
const profile=await mkdtemp(join(tmpdir(),'fc-passkey-test-'));
await mkdir(join(profile,'Default'));
await writeFile(join(profile,'Default','Preferences'),JSON.stringify({profile:{cookie_controls_mode:0}}));
const context=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_PATH||undefined,serviceWorkers:'block'});
context.setDefaultTimeout(7000);
const sample=fixture(),env={FINANCE_CHALLENGE_KEY:randomBytes(32).toString('base64url')};
const failures=[];
let registered=true;
context.on('page',p=>p.on('pageerror',err=>failures.push(err.message)));
await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===portal)return route.fulfill({contentType:'text/html',body:'<iframe src="'+origin+'/disclosure" width="800" height="650"></iframe>'});
  if(url.origin!==origin)return route.abort();
  let res;
  if(req.method()==='GET')res=await worker.fetch(new Request(url),{});
  else{
    const headers=await req.allHeaders();
    const id=digest(Buffer.from(headers['x-device'],'base64'));
    res=await sample.dispatch(new Request(url,{headers,method:'POST',body:req.postData()}),registered?id:'',{env,assertion:''});
  }
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
});
async function virtual(page,credential){
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const id=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true
  }});
  if(credential)await cdp.send('WebAuthn.addCredential',{...id,credential});
  return async()=>(await cdp.send('WebAuthn.getCredentials',id)).credentials[0];
}
try{
  const enroll=await context.newPage();
  await enroll.goto(origin+'/owner-register');
  const record=await virtual(enroll);
  await enroll.locator('#action').click();
  await enroll.locator('#result').waitFor();
  env.OWNER_PASSKEY=await enroll.locator('#key').inputValue();
  assert(env.OWNER_PASSKEY.startsWith('FC1-'));
  const fake=await record();
  console.log('PASS enrollment with synthetic authenticator');
  const page=await context.newPage();
  await page.goto(portal+'/');
  const frame=page.frameLocator('iframe');
  await frame.locator('#owner-login').waitFor();
  assert.equal(sample.calls.length,0);
  const show=async path=>{
    // Portal tab navigation replaces the iframe even when only the fragment changes.
    await page.locator('iframe').evaluate((el,src)=>{
      const next=el.cloneNode(false);
      next.src=src;
      el.replaceWith(next);
    },origin+path);
  };
  const authenticate=async selector=>{
    const next=context.waitForEvent('page');
    await frame.locator(selector).click();
    const popup=await next;
    await popup.waitForLoadState();
    await virtual(popup,fake);
    await popup.locator('#action').click();
  };
  await show('/ledger#list');
  await frame.locator('.voucher').first().waitFor();
  assert.equal(await frame.locator('.voucher').count(),10);
  assert.equal(await frame.locator('.lock,#new,[data-id],[data-pair]').count(),0);
  await frame.locator('#search').fill('예시 구매');
  assert.equal(await frame.locator('.voucher').count(),1);
  await frame.locator('#refresh').press('Enter');
  await frame.locator('#refresh:enabled').waitFor();
  assert.equal(await frame.locator('#search').inputValue(),'예시 구매');
  await show('/ledger#fields');
  await frame.locator('.lane').first().waitFor();
  assert.equal(await frame.locator('.lane').count(),5);
  assert.equal(await frame.locator('.lock,#new,[data-id],[data-pair]').count(),0);
  for(const width of [320,375,800]){
    await page.locator('iframe').evaluate((el,w)=>{el.width=w},width);
    assert(await frame.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await frame.locator('#scope').selectOption('사업');
  assert.equal(await frame.locator('.voucher').count(),4);
  assert.equal(context.pages().filter(p=>p.url().endsWith('#sign')).length,0);
  console.log('PASS list and fields are read-only with device signature, no popup, filters and refresh work');
  await show('/disclosure');
  await frame.locator('#owner-login').waitFor();
  assert.equal(await frame.locator('.filing').count(),0);
  await authenticate('#owner-login');
  await frame.locator('.filing').first().waitFor();
  console.log('PASS reports still require the owner passkey');
  await show('/ledger#list');
  await frame.locator('#new').waitFor();
  await frame.locator('#end-session').click();
  await frame.locator('#owner-edit').waitFor();
  assert.equal(await frame.locator('.voucher').count(),10);
  assert.equal(await frame.locator('#new,[data-id],[data-pair]').count(),0);
  await authenticate('#owner-edit');
  await frame.locator('#new').waitFor();
  await frame.locator('.voucher summary').first().click();
  await frame.locator('.voucher[open] [data-id]').first().click();
  await frame.locator('#edit[open]').waitFor();
  await frame.locator('#close').click();
  await frame.locator('#end-session').click();
  await frame.locator('#owner-edit').waitFor();
  await show('/disclosure');
  await frame.locator('#owner-login').waitFor();
  await show('/ledger#fields');
  await frame.locator('.lane').first().waitFor();
  console.log('PASS passkey unlocks editing; relocking restores read-only ledger and protects reports');
  const count=sample.calls.length;
  registered=false;
  await frame.locator('#refresh').press('Enter');
  await frame.locator('.lock code').waitFor({state:'attached'});
  assert.equal(await frame.locator('.voucher').count(),0);
  assert.equal(sample.calls.length,count);
  assert.deepEqual(failures,[]);
  console.log('PASS same-tab session, manual lock, no records for unregistered device');
}finally{await context.close();await rm(profile,{recursive:true,force:true})}
