// Only the public encryption key is used to publish. Keep the source JSON outside this repo.
import {readFile,writeFile} from 'node:fs/promises';
import {createCipheriv, publicEncrypt, randomBytes} from 'node:crypto';
import {competitors} from '../assets/competitors.mjs';

const [id,name,path]=process.argv.slice(2);
if(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id||'')||!name?.trim()||!path)
  throw Error('사용법: node scripts/add-competitor.mjs slug "업체명" /외부경로/보고서.json');
if(competitors.some(row=>row.id===id||row.name===name.trim()))
  throw Error('이미 등록된 이름 또는 경로입니다.');
const doc=JSON.parse(await readFile(path,'utf8'));
const pairs=value=>Array.isArray(value)&&value.every(row=>Array.isArray(row)&&row.length===2&&row.every(s=>typeof s==='string'));
if(![doc.title,doc.date,doc.lead,doc.note].every(v=>typeof v==='string')||!pairs(doc.stats)||
   !Array.isArray(doc.sections)||!doc.sections.length||
   !doc.sections.every(s=>typeof s.title==='string'&&pairs(s.rows)&&pairs(s.sources)&&s.sources.every(([,url])=>url.startsWith('https://'))))
  throw Error('보고서 형식과 근거 링크를 확인하세요.');
const root=new URL('../',import.meta.url);
const {publicKey}=JSON.parse(await readFile(new URL('data/market-access.json',root),'utf8'));
const key=randomBytes(32), iv=randomBytes(12);
const cipher=createCipheriv('aes-256-gcm',key,iv);
cipher.setAAD(Buffer.from(id));
const payload=Buffer.concat([iv,cipher.update(JSON.stringify(doc),'utf8'),cipher.final(),cipher.getAuthTag()]);
const wrapped=publicEncrypt({key:publicKey,oaepHash:'sha256'},key);
const file='competitor-'+id+'.enc';
const entry={id,name:name.trim(),file};
const catalog=new URL('assets/competitors.mjs',root);
const source=await readFile(catalog,'utf8');
const prefix=source.slice(0,source.indexOf('export const competitors = '));
await writeFile(new URL('data/'+file,root),JSON.stringify({wrapped:wrapped.toString('base64'),payload:payload.toString('base64')})+'\n',{flag:'wx'});
await writeFile(catalog,prefix+'export const competitors = '+JSON.stringify([...competitors,entry],null,2)+';\n');
console.log('등록 완료 · #/tasks/market/competitors/'+id);
