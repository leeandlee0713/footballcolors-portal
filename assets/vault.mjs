// Optional encrypted local vault. The key only lives in memory.
import { STORAGE_KEY } from "./store.mjs";
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=a=>Array.from(new Uint8Array(a)).reduce((r,x)=>r+x.toString(16).padStart(2,'0'),'');
const bytes=s=>new Uint8Array(s.match(/../g).map(n=>parseInt(n,16)));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
async function derive(password,salt){
 const secret=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},secret,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export function vault(storage,onError){
 let disk=storage.getItem(STORAGE_KEY), key,salt,pending=Promise.resolve(),cache=disk,failed=false;
 const sealed=()=>disk?.startsWith('{"fcEncrypted":1,');
 if(sealed())cache=null;
 function put(s){
   if(storage.getItem(STORAGE_KEY)!==disk)throw Error("다른 창에서 변경되었습니다. 새로고침하세요.");
   storage.setItem(STORAGE_KEY,s);
   disk=s;
 }
 async function encrypt(txt,k,s){
   const iv=random(12);
   const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},k,enc.encode(txt));
   return JSON.stringify({fcEncrypted:1,salt:b64(s),iv:b64(iv),data:b64(data)});
 }
 return {
  get locked(){return sealed()&&!key},
  get protected(){return !!key||!!sealed()},
  get busy(){return !!this.saving||failed},
  getItem:()=>cache,
  removeItem(){this.setItem(STORAGE_KEY,'{"version":2,"tasks":[],"deals":[],"docs":[],"ledger":[],"schedules":[],"pilotsWon":0}')},
  setItem(_,txt){
   if(this.locked)throw Error("잠김");
   if(!key){put(txt);cache=txt;return}
   cache=txt; this.saving=(this.saving||0)+1;
   pending=pending.then(async()=>{put(await encrypt(txt,key,salt));failed=false}).catch(()=>{failed=true;onError()}).finally(()=>this.saving--);
  },
  async enable(password,txt){
   const s=random(16),k=await derive(password,s);
   put(await encrypt(txt,k,s));key=k;salt=s;cache=txt;
  },
  async unlock(password){
   const d=JSON.parse(disk),s=bytes(d.salt),k=await derive(password,s);
   const txt=dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(d.iv)},k,bytes(d.data)));
   JSON.parse(txt);key=k;salt=s;cache=txt;
  },
  async close(){await pending;if(failed)return false;key=null;cache=null;return true}
 }
}
