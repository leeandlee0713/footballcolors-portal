import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import worker from '../worker/notion.mjs';

const host='https://example.test';
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const raw=publicKey.export({type:'spki',format:'der'}).subarray(-65);
const id='1'.repeat(32);
const env={DEVICES:createHash('sha256').update(raw).digest('hex'),SOURCES:{schedule:id},NOTION_TOKEN:'ntn_'+'x'.repeat(32)};
function request(path,area) {
 const body=JSON.stringify({area,op:'list'}),ts=String(Date.now());
 const signature=sign('sha256',Buffer.from(ts+'\n'+body),{key:privateKey,dsaEncoding:'ieee-p1363'});
 const headers={'Content-Type':'application/json',Origin:host,'X-Device':raw.toString('base64'),'X-Time':ts,'X-Sign':signature.toString('base64')};
 return worker.fetch(new Request(host+path,{method:'POST',headers,body}),env);
}
test('retired routes are unavailable even to a registered device',async()=>{
 for(const path of ['/ledger','/disclosure','/owner-register','/owner-passkey.js']){
  assert.equal((await worker.fetch(new Request(host+path),env)).status,404);
 }
 assert.equal((await request('/finance/sync','ledger')).status,404);
 assert.equal((await request('/sync','ledger')).status,403);
 assert.equal((await request('/sync','disclosure')).status,403);
 assert.equal((await worker.fetch(new Request(host+'/sync',{method:'POST'}),env)).status,403);
});
test('registered browser reads only the schedule source',async t=>{
 const paths=[];
 t.mock.method(globalThis,'fetch',async url=>{
  const path=new URL(url).pathname;paths.push(path);
  if(path==='/v1/databases/'+id)return Response.json({data_sources:[{id}]});
  if(path==='/v1/data_sources/'+id)return Response.json({properties:{제목:{},날짜:{},구분:{},상태:{}}});
  if(path==='/v1/data_sources/'+id+'/query')return Response.json({results:[],has_more:false});
  throw Error('unexpected request');
 });
 const r=await request('/sync','schedule');
 assert.equal(r.status,200);assert.deepEqual((await r.json()).items,[]);assert.equal(paths.length,3);
});
