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
  const next=context.waitForEvent('page');
  await frame.locator('#owner-login').click();
  const popup=await next;
  await popup.waitForLoadState();
  await virtual(popup,fake);
  await popup.locator('#action').click();
  await frame.locator('.filing').first().waitFor();
  console.log('PASS registered device and owner passkey, cross-origin iframe with top-level verification');
  await page.locator('iframe').evaluate(el=>el.src=el.src.replace('disclosure','ledger'));
  await frame.locator('.voucher').first().waitFor();
  await frame.locator('#end-session').click();
  await frame.locator('#owner-login').waitFor();
  const count=sample.calls.length;
  registered=false;
  await frame.locator('#refresh').press('Enter');
  await frame.locator('.lock code').waitFor({state:'attached'});
  assert.equal(sample.calls.length,count);
  assert.deepEqual(failures,[]);
  console.log('PASS same-tab session, manual lock, no records for unregistered device');
}finally{await context.close();await rm(profile,{recursive:true,force:true})}
