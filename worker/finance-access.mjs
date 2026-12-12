// Worker-only settings. Never accept a role, subject or verification key URL from the portal.
const encoder=new TextEncoder();
const decode=s=>{
  if(typeof s!=="string"||!/^[a-zA-Z0-9_-]+$/.test(s))throw Error("encoding");
  return Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),x=>x.charCodeAt(0));
};
const parse=s=>JSON.parse(new TextDecoder().decode(decode(s)));
const json=v=>typeof v==="string"?JSON.parse(v):v;
export const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const registered=(env,device)=>String(env.DEVICES||"").split(/[\s,]+/).includes(device);
function membership(env,sub,device){
  const users=json(env.FINANCE_USERS);
  if(typeof sub!=="string"||!sub||!users||!Object.hasOwn(users,sub))return null;
  const user=users[sub];
  return registered(env,device)&&Array.isArray(user?.devices)&&user.devices.includes(device)?user.role:null;
}

// Cloudflare Access application JWT, verified in the Worker even on a direct origin request.
export async function financeIdentity(req,env,device){
  try{
    const team=env.ACCESS_TEAM, audience=env.ACCESS_AUD;
    if(typeof team!=="string"||!/^[-a-z0-9]{1,63}$/.test(team)||typeof audience!=="string"||!audience)return null;
    const token=req.headers.get("Cf-Access-Jwt-Assertion")||"";
    const pieces=token.split(".");
    if(pieces.length!==3||token.length>16384)return null;
    const [head,payload,signature]=pieces,header=parse(head),claims=parse(payload);
    const issuer="https://"+team+".cloudflareaccess.com",now=Math.floor(Date.now()/1000);
    if(header.alg!=="RS256"||typeof header.kid!=="string"||!header.kid||header.crit||
       claims.iss!==issuer||claims.type!=="app"||!Array.isArray(claims.aud)||!claims.aud.includes(audience)||
       !Number.isSafeInteger(claims.exp)||claims.exp<=now||!Number.isSafeInteger(claims.iat)||
       claims.iat>now+30||claims.iat>=claims.exp||
       (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now)))return null;
    const res=await fetch(issuer+"/cdn-cgi/access/certs",{redirect:"error",signal:AbortSignal.timeout(6000)});
    if(!res.ok)return null;
    const jwk=(await res.json()).keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig")&&(!k.alg||k.alg==="RS256"));
    if(!jwk)return null;
    const alg={name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"};
    const key=await crypto.subtle.importKey("jwk",jwk,alg,false,["verify"]);
    if(!await crypto.subtle.verify(alg,key,decode(signature),encoder.encode(head+"."+payload)))return null;
    const role=membership(env,claims.sub,device);
    return ["owner","operations","finance"].includes(role)?role:null;
  }catch{return null}
}

// Read-only closing receipts from a trusted, separately managed source. No portal
// request can install, modify or issue one. The entire month is owner-only.
export function receiptMessage(audience,month,e){
  return encoder.encode(JSON.stringify(["fc-monthly-v1",audience,month,e.digest,e.stage,e.at,e.sub]));
}
export async function closeStatus(env,r,rows,undated){
  const encoded=encoder.encode(JSON.stringify([env.ACCESS_AUD,r.month,
    rows.slice().sort((a,b)=>a.id.localeCompare(b.id)),r.income,r.cost,r.inflow,r.outflow]));
  r.digest=await hash(encoded);
  r.history=[];
  const issues=[];
  if(!r.included)issues.push("집계 가능 전표 없음");
  if(r.excluded)issues.push("전표 집계 보류");
  if(undated)issues.push("대상 월 미정");
  if(r.pending)issues.push("지급수단 미확인");
  if(r.unassigned)issues.push("분야 미분류·혼합");
  if(r.check!=="일치")issues.push(r.check==="차이 있음"?"월별 결산 불일치":"월별 결산 미대조");
  r.issues=issues;
  r.stage=issues.length?"작성 중":"검토 필요";
  try{
    const log=json(env.FINANCE_CLOSINGS)?.[r.month]??[];
    if(!Array.isArray(log)||log.length>100)throw Error("invalid history");
    let previous=null;
    for(const event of log){
      const raw=decode(event.publicKey);
      const when=Date.parse(event.at);
      if(!Number.isFinite(when)||new Date(when).toISOString()!==event.at||when>Date.now()||
         (previous&&previous.at>=event.at)||!/^[a-f0-9]{64}$/.test(event.digest)||
         membership(env,event.sub,await hash(raw))!=="owner")throw Error("invalid receipt");
      const key=await crypto.subtle.importKey("raw",raw,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
      if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,decode(event.signature),
          receiptMessage(env.ACCESS_AUD,r.month,event)))throw Error("invalid signature");
      if(event.stage!=="검토 완료"&&!(event.stage==="결산 확정"&&previous?.stage==="검토 완료"&&
         previous.digest===event.digest))throw Error("out of sequence");
      r.history.push({at:event.at,stage:event.stage,current:event.digest===r.digest});
      previous=event;
    }
    if(previous&&previous.digest!==r.digest)issues.push("기존 검토·확정 후 원장 변경");
    if(previous&&!issues.length)r.stage=previous.stage;
  }catch{
    r.history=[];
    issues.push("승인 기록 검증 실패");
  }
  if(issues.length)r.stage="작성 중";
}
