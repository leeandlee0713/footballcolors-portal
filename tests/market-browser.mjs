// Offline: validate the actual publisher and existing-browser upgrade with synthetic keys.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile,readFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomBytes,createCipheriv,generateKeyPairSync} from 'node:crypto';
const {chromium}=createRequire(import.meta.url)('playwright');
const tmp=await mkdtemp(join(tmpdir(),'fc-market-'));
const src=fileURLToPath(new URL('../',import.meta.url));
const origin='https://portal.test/', group='tasks/market/competitors';
const key=randomBytes(16);
function seal(bytes){
  const iv=randomBytes(12),c=createCipheriv('aes-128-gcm',key,iv);
  return Buffer.concat([iv,c.update(bytes),c.final(),c.getAuthTag()]).toString('base64');
}
const doc={title:'Test',date:'2026',lead:'Test',note:'Synthetic report',stats:[],sections:[{title:'Test',rows:[],sources:[]}]};
let browser;
try{
  for(const file of ['index.html','assets','scripts','data/company.json'])await cp(join(src,file),join(tmp,file),{recursive:true});
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  await writeFile(join(tmp,'data/market-access.json'),JSON.stringify({
    publicKey:publicKey.export({type:'spki',format:'pem'}),
    sealed:seal(privateKey.export({type:'pkcs8',format:'der'}))
  }));
  await writeFile(join(tmp,'data/market-01.enc'),seal(JSON.stringify(doc)));
  const firstCount=(await import('../assets/competitors.mjs')).competitors.length;
  for(const id of ['test-a','test-b']){
    const plain=join(tmp,'input.json');
    await writeFile(plain,JSON.stringify({...doc,title:'Private '+id}));
    execFileSync(process.execPath,['scripts/add-competitor.mjs',id,'Demo '+id,plain],{cwd:tmp});
    const payload=await readFile(join(tmp,'data/competitor-'+id+'.enc'),'utf8');
    assert.ok(!payload.includes('Private')&&!payload.includes(key.toString('hex')));
  }
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  const ctx=await browser.newContext({viewport:{width:390,height:820}});
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin+'/'!==origin)return route.abort();
    const file=url.pathname.slice(1)||'index.html';
    return route.fulfill({path:join(tmp,file),contentType:/\.m?js$/.test(file)?'text/javascript':undefined});
  });
  ctx.setDefaultTimeout(5000);
  const page=await ctx.newPage();
  const visit=slug=>page.goto(origin+'#/'+group+'/'+slug);
  await visit('test-a');
  await page.locator('#mk-key').waitFor();
  await page.evaluate(async bytes=>{
    const prior=await crypto.subtle.importKey('raw',new Uint8Array(bytes),'AES-GCM',false,['decrypt']);
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('fc-portal:research',1);
      req.onsuccess=()=>{
        const tx=req.result.transaction('keys','readwrite');
        tx.objectStore('keys').put(prior,'tasks/market/competitors/nextteam');
        tx.oncomplete=()=>{req.result.close();resolve()};
        tx.onabort=()=>reject(tx.error);
      };
    });
  },[...key]);
  await page.reload();
  await page.getByRole('heading',{name:'Private test-a'}).waitFor();
  await page.goto(origin+'#/'+group);
  await page.locator('.mk-index').first().waitFor();
  assert.equal(await page.locator('.mk-index').count(),firstCount+2);
  await page.locator('.mk-index').last().click();
  await page.getByRole('heading',{name:'Private test-b'}).waitFor();
  const second=await ctx.newPage();
  await second.goto(origin+'#/easy/'+group+'/nextteam');
  await second.locator('.mk-head').waitFor();
  await page.getByText('자동 열람 해제',{exact:true}).click();
  await second.locator('#mk-key').waitFor();
  await page.reload();
  await page.locator('#mk-key').waitFor();
  await visit('test-b~'+key.toString('hex'));
  await page.locator('.mk-head').waitFor();
  assert.ok(!page.url().includes('~'));
  await visit('nextteam');
  await page.getByRole('heading',{name:'Test',exact:true}).first().waitFor();
  console.log('PASS existing browser, two future companies, group revoke, new link & original report');
}finally{
  await browser?.close();
  await rm(tmp,{recursive:true,force:true});
}
