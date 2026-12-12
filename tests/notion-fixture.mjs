// Synthetic Notion API responses only. No workspace IDs or real transactions.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import worker from '../worker/notion.mjs';
export const origin = 'https://fc-notion-sync.wndguq2934.workers.dev';
export const digest = raw => createHash('sha256').update(raw).digest('hex');
const id = n => String(n).padStart(32,'0');
const sources = {ledger:id(1),accounts:id(2),months:id(3),schedule:id(4)};
const property=(type,value)=>({type,[type]:value});
const title=name=>property('title',[{plain_text:name}]);
const choice=name=>property('select',name?{name}:null);
const related=n=>property('relation',n?[{id:id(n)}]:[]);
const page=(n,properties)=>({id:id(n),object:'page',last_edited_time:'2026-12-11T23:15:00Z',properties});
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const issuer='https://fc-test.cloudflareaccess.com';
const kid='local-key';
const token=claims=>{
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const now=Math.floor(Date.now()/1000);
  const body=encode({alg:'RS256',kid})+'.'+encode({
    iss:issuer,aud:['test-audience'],iat:now,exp:now+120,type:'app',sub:'test-user',...claims
  });
  return body+'.'+sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url');
};
const newAccounts=()=>['자산','자산','수익','비용','부채'].map((type,i)=>page(11+i,{
  계정과목:title('테스트 계정 '+(i+1)),구분:choice(type),현금성:property('checkbox',i<2)
}));
const close=(n,month,income,cost,inflow,outflow)=>page(n,{
  월:title(month),분개:{...related(101),has_more:false},
  ...Object.fromEntries(Object.entries({수익합계:income,비용합계:cost,현금유입:inflow,현금유출:outflow})
    .map(([name,number])=>[name,property('rollup',{type:'number',number})])),
  차대차액:property('formula',{type:'number',number:0})
});
export function fixture(){
  const accounts=newAccounts();
  const rollups=new Map();
  const propertiesRead=[];
  const months=[close(21,'2026-12',160000,47500,163000,50500),close(22,'2026-11',0,1500,0,1500)];
  const entries=[];
  const add=(ref,time,scope,d,c,value,status='확정',period=21)=>{
    for (const [key,n] of [['차변',d],['대변',c]]) {
      const account=accounts[n-11].properties;
      entries.push(page(101+entries.length,{
        기록:title('예시 '+ref),전표번호:property('rich_text',[{plain_text:'TEST-'+ref}]),
        거래일시:property('date',time?{start:time}:null),상태:choice(status),생활사업:choice(scope),
        계정:related(n),결산월:related(period),계정구분:account.구분,현금성:account.현금성,
        판단근거:property('rich_text',[{plain_text:'PRIVATE-MEMO'}]),
        차변:property('number',key==='차변'?value:null),대변:property('number',key==='대변'?value:null)
      }));
    }
  };
  add('제작비','2026-12-07T11:00:00+09:00','사업',14,11,50000);
  add('이체','2026-12-07T10:00:00Z','공통',12,11,20000);
  add('매출','2026-12-07T10:30:00Z','사업',11,13,160000);
  add('환불','2026-12-06','사업',11,14,3000);
  add('구매','2026-12-07T10:30:20Z','생활',14,11,17000,'확인필요');
  add('누락','2026-12-05','생활',14,11,2000);
  entries.pop();
  add('지난달','2026-11-29','공통',14,11,1500,'확정',22);
  add('월불일치','2026-12-04',null,14,11,1000,'확정',22);
  add('날짜누락',null,'사업',14,11,3000);
  add('기타','2026-12-03','생활',14,11,500);
  entries.at(-1).properties.생활사업=choice('사업');
  const columns={...entries[0].properties};
  const calls=[];
  const api=async(url,init)=>{
    if(url===issuer+'/cdn-cgi/access/certs')return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid}]});
    const path=url.replace('https://api.notion.com/v1/','');
    calls.push([path,init.method]);
    if(path.startsWith('pages/')&&path.includes('/properties/')){
      const url=new URL('https://fixture.invalid/'+path);
      const prop=url.pathname.split('/').at(-1);
      propertiesRead.push(prop);
      if(!rollups.has(prop))throw Error('Unknown rollup');
      if(!url.searchParams.has('start_cursor'))return Response.json({has_more:true,next_cursor:'tail',rollup:{type:'incomplete'}});
      return Response.json({has_more:false,rollup:{type:'number',number:rollups.get(prop)}});
    }
    if(!url.startsWith('https://api.notion.com/v1/'))throw Error('Unexpected network');
    const [type,source,action]=path.split('/');
    if(type==='databases'&&init.method==='GET')return Response.json({data_sources:[{id:source}]});
    if(type==='data_sources'&&!action&&init.method==='GET'){
      if(source===sources.schedule) return Response.json({properties:{
        구분:property('select',{options:[{name:'일정'}]}),날짜:property('date',{}),
        제목:property('title',{}),상태:property('status',{options:[{name:'예정'}]})
      }});
      const properties={...columns};
      properties.상태=property('select',{options:['확정','확인필요'].map(name=>({name}))});
      properties.계정구분=property('select',{options:['자산','부채','자본','수익','비용'].map(name=>({name}))});
      properties.생활사업=property('select',{options:['생활','사업','공통'].map(name=>({name}))});
      return Response.json({properties});
    }
    if(type==='data_sources'&&action==='query'&&init.method==='POST'){
      if(source===sources.schedule)return Response.json({results:[],has_more:false});
      const rows=source===sources.ledger?entries:source===sources.accounts?accounts:months;
      const split=source===sources.ledger && !JSON.parse(init.body).start_cursor;
      const results=source===sources.ledger?(split?rows.slice(0,3):rows.slice(3)):rows;
      return Response.json({results,has_more:split,next_cursor:split?'second':null});
    }
    throw Error('Unexpected Notion operation');
  };
  const dispatch=async(req,devices,settings={})=>{
    const {role='owner',claims,assertion=token(claims),env={}}=settings;
    if(assertion)req.headers.set('Cf-Access-Jwt-Assertion',assertion);
    else req.headers.delete('Cf-Access-Jwt-Assertion');
    const real=globalThis.fetch;
    globalThis.fetch=api;
    try {
      return await worker.fetch(req,{NOTION_TOKEN:'ntn_'+'x'.repeat(32),DEVICES:devices,SOURCES:sources,
        ACCESS_TEAM:'fc-test',ACCESS_AUD:'test-audience',
        FINANCE_USERS:{'test-user':{role,devices:[devices]}},...env});
    } finally {globalThis.fetch=real}
  };
  return {dispatch,entries,calls,months,accounts,add,rollups,propertiesRead};
}
