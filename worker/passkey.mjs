// WebAuthn is always invoked at the Worker's top-level origin. Only the public
// verification key is provisioned by the operator, never a private credential.
export const ownerPage=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>풋볼컬러스 · 대표 패스키</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f1f5fa;color:#182e48;font:16px/1.65 system-ui,sans-serif;word-break:keep-all}
main{max-width:530px;margin:8vh auto;background:white;padding:clamp(20px,5vw,38px);border-top:4px solid #173e70}
b{font-size:12px;color:#294b70;letter-spacing:.1em}h1{font-size:25px;line-height:1.4;margin:12px 0}
p{font-size:15px}button{display:block;cursor:pointer;background:#173e70;color:white;font-weight:650;border:none;width:100%;padding:14px;border-radius:7px;font-size:16px}
button:disabled{opacity:.5}textarea{font:14px/1.6 monospace;background:#f3f6fa;border:1px solid #c4d3e5;width:100%;height:140px;word-break:break-all;padding:9px;margin-bottom:10px}
small{display:block;margin-top:18px;color:#50667d}#status{color:#864000} [hidden]{display:none}
</style><main><b>FOOTBALL COLORS　/　재정장부</b>
<h1 id="heading">대표 패스키 등록</h1><p id="note">대표 본인의 기기에서 새 패스키를 만들고 확인합니다. 기기에 따라 생체 인증이나 화면 잠금 PIN을 두 번 요청할 수 있습니다.</p>
<button id="action">패스키 만들기</button><p id="status" role="status"></p>
<section hidden id="result"><label for="key">공개 등록 코드</label><textarea id="key" readonly spellcheck="false"></textarea><button id="copy">공개 등록 코드 복사</button></section>
<small>비밀번호, PIN, 생체 정보는 공유하지 마세요. 이 화면에서 패스키를 만드는 것만으로는 장부 열람 권한이 생기지 않습니다.</small>
</main><script src="/owner-passkey.js"></script></html>`;

export const ownerClient=String.raw`(()=>{
const $=id=>document.getElementById(id);
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
const decode=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const origin=location.origin,sign=location.hash==="#sign";
const btn=$("action"),status=$("status");
let challenge,created;
if(sign){
  $("heading").textContent="대표 패스키로 인증";
  $("note").textContent="장부를 요청한 등록 기기에서 15분 동안 유효합니다.";
  btn.textContent="본인 확인";btn.disabled=true;
  window.addEventListener("message",e=>{
    if(e.origin!==origin||e.source!==opener||e.data?.type!=="fc-owner-challenge"||challenge)return;
    if(typeof e.data.challenge!=="string"||e.data.challenge.length!==43)return;
    challenge=decode(e.data.challenge);btn.disabled=false;
  });
  if(opener)opener.postMessage({type:"fc-owner-ready"},origin);
  else status.textContent="재정장부에서 인증을 다시 시작해 주세요.";
}
btn.onclick=async()=>{
  btn.disabled=true;status.textContent="기기 확인을 진행해 주세요.";
  try{
    if(!window.PublicKeyCredential)throw Error("unsupported");
    if(!sign&&!created){
      created=await navigator.credentials.create({publicKey:{
        challenge:crypto.getRandomValues(new Uint8Array(32)),
        rp:{name:"Football Colors Finance",id:location.hostname},
        user:{id:crypto.getRandomValues(new Uint8Array(32)),name:"finance-owner",displayName:"풋볼컬러스 대표"},
        pubKeyCredParams:[{type:"public-key",alg:-7}],
        authenticatorSelection:{residentKey:"required",requireResidentKey:true,userVerification:"required"},
        timeout:90000,attestation:"none"
      }});
      btn.textContent="만든 패스키 확인";
    }
    if(!sign)challenge=crypto.getRandomValues(new Uint8Array(32));
    const credential=await navigator.credentials.get({publicKey:{
      rpId:location.hostname,challenge,userVerification:"required",timeout:90000,
      allowCredentials:sign?[]:[{type:"public-key",id:created.rawId}]
    }});
    const a=credential.response;
    if(sign){
      opener.postMessage({type:"fc-owner-assertion",proof:{
        auth:encode(a.authenticatorData),client:encode(a.clientDataJSON),signature:encode(a.signature)
      }},origin);
      status.textContent="기기 확인이 끝났습니다. 장부로 돌아가세요.";window.close();return;
    }
    if(encode(created.rawId)!==encode(credential.rawId)||created.response.getPublicKeyAlgorithm()!==-7)throw Error();
    const pub=created.response.getPublicKey();
    await crypto.subtle.importKey("spki",pub,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    $("key").value="FC1-"+encode(pub);$("result").hidden=false;btn.hidden=true;
    status.textContent="패스키를 만들었습니다. 아래 공개 등록 코드만 배포를 요청한 대화에 보내 주세요. 서버 등록 후 사용할 수 있습니다.";
  }catch{
    status.textContent="인증을 마치지 못했습니다. 최신 브라우저의 일반 창에서 다시 시도해 주세요.";
    btn.disabled=false;
  }
};
$("copy").onclick=async()=>{
  $("key").select();
  try{await navigator.clipboard.writeText($("key").value);$("copy").textContent="복사했습니다"}
  catch{status.textContent="선택된 공개 등록 코드를 직접 복사해 주세요."}
};
})();`;

export function passkeyPage(url,send){
  if(url.pathname==="/owner-register")return send(ownerPage,200,"text/html");
  if(url.pathname==="/owner-passkey.js")return send(ownerClient,200,"text/javascript");
}

const enc=new TextEncoder();
const decode=s=>{
  if(typeof s!=="string"||!/^[A-Za-z0-9_-]+$/.test(s))throw Error();
  return Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
};
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
const sha=async data=>new Uint8Array(await crypto.subtle.digest("SHA-256",data));
const ttl=15*60*1000;

// WebAuthn ES256 uses two DER integers, while Web Crypto expects r || s.
function rawSignature(der){
  if(der[0]!==48||der[1]!==der.length-2)throw Error();
  const raw=new Uint8Array(64);
  let i=2;
  for(const end of [32,64]){
    if(der[i++]!==2)throw Error();
    const n=der[i++];
    if(!n||n>33||i+n>der.length||der[i]>=128)throw Error();
    const start=i+(der[i]===0?1:0);
    i+=n;
    if(i-start>32||start===i)throw Error();
    raw.set(der.subarray(start,i),end-(i-start));
  }
  if(i!==der.length)throw Error();
  return raw;
}

async function challenge(env,origin,device,issued,nonce){
  const secret=decode(env.FINANCE_CHALLENGE_KEY);
  if(secret.length!==32)throw Error();
  const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return encode(await crypto.subtle.sign("HMAC",key,enc.encode(JSON.stringify(
    ["fc-passkey-v1",origin,device,issued,nonce,env.OWNER_PASSKEY]
  ))));
}
export async function issueChallenge(env,origin,device){
  const issued=Date.now(),nonce=encode(crypto.getRandomValues(new Uint8Array(24)));
  return {issued,nonce,challenge:await challenge(env,origin,device,issued,nonce),expires:issued+ttl};
}
export async function verifyOwner(req,env,device){
  try{
    const header=req.headers.get("X-Owner-Proof");
    if(!header||header.length>5200||!env.OWNER_PASSKEY?.startsWith("FC1-"))return false;
    const {issued,nonce,auth,client,signature}=JSON.parse(header);
    const age=Date.now()-issued;
    if(!Number.isSafeInteger(issued)||age<0||age>=ttl||decode(nonce).length!==24)return false;
    const url=new URL(req.url);
    const bytes=decode(client),data=JSON.parse(new TextDecoder().decode(bytes));
    if(data.type!=="webauthn.get"||data.origin!==url.origin||data.crossOrigin===true||
       data.challenge!==await challenge(env,url.origin,device,issued,nonce))return false;
    const ad=decode(auth);
    if(ad.length<37||(ad[32]&5)!==5||(ad[32]&64)!==0)return false;
    if(!(await sha(enc.encode(url.hostname))).every((v,i)=>ad[i]===v))return false;
    const pub=await crypto.subtle.importKey("spki",decode(env.OWNER_PASSKEY.slice(4)),
      {name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const signed=new Uint8Array(ad.length+32);
    signed.set(ad);signed.set(await sha(bytes),ad.length);
    return await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},pub,rawSignature(decode(signature)),signed);
  }catch{return false}
}
