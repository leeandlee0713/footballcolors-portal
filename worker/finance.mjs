import {closeStatus} from "./finance-access.mjs";

function transactionTime(row) {
  const start = row.거래일시?.start;
  if (!start) return "";
  if (/^\d{4}-\d\d-\d\d$/.test(start)) return start;
  const ms = Date.parse(start);
  return Number.isFinite(ms) ? new Date(ms + 9 * 3600000).toISOString().slice(0,23) : "";
}
export function vouchers(items, accounts, months) {
  const accountMap=new Map(accounts.map(a=>[a.id,a]));
  const periods=new Map(months.map(m=>[m.id,m.title]));
  const buckets = new Map();
  for (const row of items) {
    const ref = row.전표번호?.trim();
    const key = ref ? "ref:"+ref : "id:"+row.id;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }
  const groups = [];
  for (const rows of buckets.values()) {
    const time = rows.map(transactionTime).sort().at(-1);
    const day = time.slice(0,10);
    const edited = rows.map(r=>r.v||"").sort().at(-1);
    const scopes = new Set(rows.map(r=>["사업","생활","공통"].includes(r.생활사업)?r.생활사업:"미분류"));
    const scope = scopes.has("미분류")?"미분류":scopes.size===1?[...scopes][0]:"혼합";
    let debit=0, credit=0, income=0, cost=0;
    let balanced = !!day && rows.length>=2 && !!rows[0].전표번호?.trim();
    for (const r of rows) {
      const d=r.차변??0, c=r.대변??0;
      if (r.전표번호!==rows[0].전표번호 || transactionTime(r).slice(0,10)!==day ||
          !r.계정구분 || !Number.isSafeInteger(d) || !Number.isSafeInteger(c) ||
          !((d>0 && c===0)||(c>0 && d===0))) balanced=false;
      debit+=d; credit+=c;
      if(r.계정구분==="수익") income+=c-d;
      if(r.계정구분==="비용") cost+=d-c;
    }
    balanced = balanced && debit===credit && Number.isSafeInteger(debit) && debit>0;
    const linked=rows.every(r=>{
      const account=accountMap.get(r.계정?.[0]);
      return r.결산월?.length===1 && periods.get(r.결산월[0])===day.slice(0,7) &&
        r.계정?.length===1 && account && account.type===r.계정구분 &&
        typeof account.cash==="boolean" && account.cash===r.현금성;
    });
    const ok = balanced && linked && rows.every(r=>r.상태==="확정");
    // A temporary payable is not evidence of nonpayment. Keep confirmed expenses,
    // but never infer a cash movement while the payment method is unresolved.
    const pending=rows.some(r=>{
      const account=accountMap.get(r.계정?.[0]);
      const placeholder=account?.type==="부채"&&/기타미지급금/.test(account.title?.replace(/\s/g,"")||"");
      const note=(r.판단근거||"").replace(/\s/g,"");
      return placeholder||/(지급|결제)수단(이|은|:|·)?(미확인|미상|불명|확인필요)/.test(note);
    });
    const imbalance=debit!==credit;
    groups.push({rows,time,day,edited,scope,balanced,linked,debit,credit,cost,income,ok,pending,imbalance});
  }
  return groups.sort((a,b)=>b.time.localeCompare(a.time)||b.edited.localeCompare(a.edited)||
    (b.rows[0].전표번호||"").localeCompare(a.rows[0].전표번호||"")||a.rows[0].id.localeCompare(b.rows[0].id));
}

// Only authorized aggregates leave this module. Never slice individual journal
// lines before checking the scope of a complete multi-line voucher.
const selectScope={
  all:()=>true,
  business:g=>g.scope==="사업",
  personal:g=>g.scope==="생활",
  unresolved:g=>!["사업","생활"].includes(g.scope)
};

function plan(env,view,month){
  // Optional approved budgets. No guesses based on transaction titles or lifestyle.
  try{
    const plans=typeof env.FINANCE_PLANS==="string"?JSON.parse(env.FINANCE_PLANS):env.FINANCE_PLANS;
    const planned=plans?.[view]?.[month];
    if(!planned||!Number.isSafeInteger(planned.fixed)||planned.fixed<0||
       !Number.isSafeInteger(planned.expected)||planned.expected<planned.fixed)return null;
    return {fixed:planned.fixed,expected:planned.expected};
  }catch{return null}
}

async function summarize(env,groups,months,view){
  const byMonth=new Map();
  let undated=0;
  for(const g of groups){
    if(!selectScope[view](g))continue;
    const month=g.day.slice(0,7);
    if(!month||!g.rows.every(r=>transactionTime(r).slice(0,7)===month)){
      undated++;
      continue;
    }
    if(!byMonth.has(month))byMonth.set(month,[]);
    byMonth.get(month).push(g);
  }
  const items=[];
  for(const [month,batch] of byMonth){
    const r={month,latest:batch[0].day,included:0,excluded:0,income:0,cost:0,inflow:0,outflow:0,
      pending:0,pendingAmount:0,unassigned:0,unassignedCost:0,imbalance:0,parts:[],days:[]};
    const parts=new Map(),days=new Map();
    for(const g of batch){
      const open=g.scope==="미분류"||g.scope==="혼합";
      if(open)r.unassigned++;
      if(g.imbalance)r.imbalance++;
      const scope=g.scope;
      if(!parts.has(scope))parts.set(scope,{scope,count:0,cost:0,excluded:0});
      const part=parts.get(scope);
      part.count++;
      if(view==="unresolved"){
        const key=g.day+scope;
        if(!days.has(key))days.set(key,{day:g.day,scope,count:0,cost:0,excluded:0});
        const day=days.get(key);
        day.count++;
        if(g.ok)day.cost+=g.cost;else day.excluded++;
      }
      if(!g.ok){r.excluded++;part.excluded++;continue}
      r.included++;
      r.income+=g.income;
      r.cost+=g.cost;
      part.cost+=g.cost;
      if(open)r.unassignedCost+=g.cost;
      if(g.pending){
        r.pending++;
        r.pendingAmount+=g.debit;
        continue;
      }
      // Net cash transfers within each voucher. No liability is inferred.
      const cash=g.rows.reduce((sum,line)=>sum+(line.현금성?(line.차변||0)-(line.대변||0):0),0);
      r.inflow+=Math.max(0,cash);
      r.outflow+=Math.max(0,-cash);
    }
    r.parts=[...parts.values()];
    r.days=[...days.values()];
    if(view==="all"){
      const matches=months.filter(m=>m.title===month);
      const values=matches.length===1&&matches[0].totals;
      r.check="미대조";
      if(r.included&&values&&values.every(Number.isSafeInteger)){
        const expected=[r.income,r.cost,r.inflow,r.outflow,0];
        r.check=values.every((v,i)=>v===expected[i])?"일치":"차이 있음";
      }
      await closeStatus(env,r,batch.flatMap(g=>g.rows),undated);
    }else{
      // Never disclose the state of a personal or combined closing to a business viewer.
      r.stage=r.excluded||r.pending||r.unassigned?"작성 중":"검토 필요";
      r.check="분야별";
    }
    const next=new Date(month+"-01T00:00:00Z");
    next.setUTCMonth(next.getUTCMonth()+1);
    r.nextPlan=plan(env,view,next.toISOString().slice(0,7));
    items.push(r);
  }
  return {view,items,undated};
}

export async function disclosures(env,groups,months,role){
  if(role!=="owner")return summarize(env,groups,[],"business");
  const result=await summarize(env,groups,months,"all");
  result.sections=[];
  for(const view of ["business","personal","unresolved"]){
    result.sections.push(await summarize(env,groups,[],view));
  }
  return result;
}
