import { mergeStreak, publicRanking, quranStreakEndpoint } from './quran-streak-ranking.mjs';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const now=Date.parse('2027-01-08T12:00:00Z');
const first={lastVisit:'2027-01-01',days:1,best:1,freezes:1,marks:{'2027-01-01':'Visit'}};
const next={lastVisit:'2027-01-03',days:2,best:2,freezes:0,marks:{'2027-01-01':'Visit','2027-01-02':'Frozen','2027-01-03':'Visit'}};
assert.deepEqual(mergeStreak(first,next,now),next);
assert.deepEqual(mergeStreak(next,next,now),next);
const late={lastVisit:'2027-01-08',days:9,best:9,freezes:2,marks:{'2027-01-08':'Visit'}};
assert.equal(mergeStreak(next,late,now).days,1);
assert.equal(mergeStreak(next,late,now).best,2);
assert.equal(mergeStreak(null,{...first,lastVisit:'2030-01-01'},now),null);
assert.equal(publicRanking({a:{alias:'A',snapshot:next}},'a',now).own.days,0);
// Mock authenticated RTDB: no network or user account data involved.
const roots={};
const db=async(path,env,options={})=>{
  const [root,id]=path.replace(/^\//,'').replace(/\.json$/,'').split('/');
  roots[root]??={};
  if(options.method==='PUT'){const value=JSON.parse(options.body); if(value===null)delete roots[root][id];else roots[root][id]=value;return new Response('null');}
  return new Response(JSON.stringify(id?roots[root][id]??null:roots[root]),{headers:{etag:'"v1"'}});
};
const deps={db,userKey:s=>s.toLowerCase(),b64EncodeUtf8:s=>s,test:true};
const guestToken='a'.repeat(64), d=new Date().toISOString().slice(0,10);
const snapshot={lastVisit:d,days:1,best:1,freezes:1,marks:{[d]:'Visit'}};
let r=await quranStreakEndpoint({action:'join',guestToken,nickname:'Тест',snapshot},{},deps);
assert.equal(r.status,200);assert.equal(r.joined,true);assert.equal(r.own.nickname,'Тест');
assert.equal((await quranStreakEndpoint({action:'list',guestToken},{},{...deps,test:false})).total,0);
assert.equal((await quranStreakEndpoint({action:'leave',guestToken},{},deps)).joined,false);
assert.equal((await quranStreakEndpoint({action:'list',guestToken:'x'},{},deps)).status,401);
console.log('All Quran streak endpoint tests passed');
