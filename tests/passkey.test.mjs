import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {issueChallenge,verifyOwner} from '../worker/passkey.mjs';
import {origin} from './notion-fixture.mjs';

const b64=value=>Buffer.from(value).toString('base64url');
const hash=value=>createHash('sha256').update(value).digest();
const keys=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const owner=keys();
const env={
  OWNER_PASSKEY:'FC1-'+b64(owner.publicKey.export({format:'der',type:'spki'})),
  FINANCE_CHALLENGE_KEY:b64(randomBytes(32))
};
const device=hash('device1').toString('hex');

async function assertion({flags=5,host=new URL(origin).hostname,client={},key=owner}={}){
  const {issued,nonce,challenge}=await issueChallenge(env,origin,device);
  const ad=Buffer.concat([hash(host),Buffer.from([flags,0,0,0,0])]);
  const bytes=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge,crossOrigin:false,...client}));
  const signature=sign('sha256',Buffer.concat([ad,hash(bytes)]),key.privateKey);
  return {issued,nonce,client:b64(bytes),auth:b64(ad),signature:b64(signature)};
}
const request=proof=>new Request(origin+'/finance/sync',{headers:{'X-Owner-Proof':JSON.stringify(proof)}});
test('only user-verified, origin-bound assertions for the pinned owner key validate',async()=>{
  const read=async params=>verifyOwner(request(await assertion(params)),env,device);
  assert.equal(await read({}),true);
  for(const arg of [{flags:1},{flags:4},{key:keys()},{host:'elsewhere.invalid'},
    {client:{origin:'https://elsewhere.invalid'}},{client:{crossOrigin:true}},
    {client:{type:'webauthn.create'}},{client:{challenge:'unissued'}}]){
    assert.equal(await read(arg),false);
  }
});
test('passkey challenge rejects other devices, tampering, revocation and expiry',async t=>{
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const proof=await assertion(),req=request(proof);
  assert.equal(await verifyOwner(req,env,'other'),false);
  assert.equal(await verifyOwner(request({...proof,issued:now-1000}),env,device),false);
  assert.equal(await verifyOwner(req,{...env,FINANCE_CHALLENGE_KEY:b64(randomBytes(32))},device),false);
  assert.equal(await verifyOwner(req,env,device),true);
  Date.now.mock.mockImplementation(()=>now+900000);
  assert.equal(await verifyOwner(req,env,device),false);
});
