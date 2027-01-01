/** Separate voluntary, pseudonymous Quran streak ranking. No account data is returned. */
const DAY = 86400000;
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const n = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === value ? n/DAY : null;
};
const iso = n => new Date(n*DAY).toISOString().slice(0,10);
const today = now => Math.floor(now/DAY);
const cleanAlias = s => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0,24) : '';
const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const copyMarks = (marks,last) => Object.fromEntries(Object.entries(marks || {}).filter(([d,v]) =>
  day(d)!==null && day(d)>=last-60 && day(d)<=last && (v==='Visit'||v==='Frozen')));
function validateSnapshot(s, now) {
  if (!s || typeof s !== 'object') return null;
  const last = day(s.lastVisit);
  if (last===null || last>today(now)+1 || last<today(now)-36600 ||
    !integer(s.days,1,36600) || !integer(s.best,s.days,36600) || !integer(s.freezes,0,2)) return null;
  if (!s.marks || typeof s.marks !== 'object' || Array.isArray(s.marks) || Object.keys(s.marks).length>62) return null;
  const marks = copyMarks(s.marks,last);
  marks[s.lastVisit]='Visit';
  return {lastVisit:s.lastVisit,days:s.days,best:s.best,freezes:s.freezes,marks};
}
function registerVisit(current,date) {
  const last=day(current.lastVisit), next=day(date);
  if (next===null || next<=last) return current;
  const missed=Math.max(0,next-last-1), used=Math.min(missed,current.freezes);
  const days=missed<=current.freezes ? current.days+1 : 1;
  let freezes=current.freezes-used;
  if (days%7===0 && freezes<2) freezes++;
  const marks={...(current.marks||{})};
  for(let i=1;i<=used;i++) marks[iso(last+i)]='Frozen';
  marks[date]='Visit';
  return {lastVisit:date,days,best:Math.max(current.best,days),freezes,marks:copyMarks(marks,next)};
}
export function mergeStreak(previous,incoming,now=Date.now()) {
  const next=validateSnapshot(incoming,now);
  if (!next) return previous || null;
  if (!previous) return next;
  let state=previous;
  // Replay only claimed visit dates that are newer than the existing server record.
  // The server decides the count, freeze use and best after joining.
  const dates=Object.entries(next.marks).filter(([date,mark])=>mark==='Visit' && day(date)>day(state.lastVisit)).map(([d])=>d).sort();
  for(const d of dates) state=registerVisit(state,d);
  return state;
}
export function publicRanking(records, identity, now=Date.now()) {
  const base=today(now);
  const entries=Object.entries(records || {}).filter(([,r])=>r?.snapshot && r.alias)
    .map(([id,r])=>{
      const s=r.snapshot, last=day(s.lastVisit);
      const current=last!==null && base-last<=s.freezes+1 ? s.days : 0;
      return {id,nickname:r.alias,days:current,best:s.best};
    }).sort((a,b)=>b.days-a.days||b.best-a.best||a.id.localeCompare(b.id));
  const rows=entries.map((r,i)=>({rank:i+1,nickname:r.nickname,days:r.days,best:r.best,self:r.id===identity}));
  return {rows:rows.slice(0,100),own:rows.find(r=>r.self)||null,total:rows.length};
}
async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
}
async function identity(body,env,db,userKey,b64EncodeUtf8) {
  if (typeof body.username==='string' && typeof body.password==='string') {
    if (body.username.length>128 || body.password.length>512) return null;
    const k=userKey(body.username);
    if (!k || /[.#$\[\]/]/.test(k)) return null;
    const res=await db('/users/'+encodeURIComponent(k)+'.json',env);
    if (!res.ok) return null;
    const user=await res.json();
    if (!user || user.password!==b64EncodeUtf8(body.password)) return null;
    return hash('quran-account:'+k);
  }
  if(typeof body.guestToken!=='string' || !/^[a-f0-9]{64}$/.test(body.guestToken)) return null;
  return hash('quran-guest:'+body.guestToken);
}
export async function quranStreakEndpoint(body,env,{db,userKey,b64EncodeUtf8,test=false}) {
  const fail=(error,status)=>({error,status});
  if (!body || !['list','join','sync','leave'].includes(body.action)) return fail('bad request',400);
  const now=Date.now();
  try {
    const id=await identity(body,env,db,userKey,b64EncodeUtf8);
    if(!id) return fail('invalid auth',401);
    const root=test?'quran_streak_test_v1':'quran_streak_v1';
    const ownPath='/'+root+'/'+id+'.json';
    if(body.action==='join' || body.action==='sync' || body.action==='leave') {
      // CAS protects simultaneous updates from two devices of the same account.
      let committed=false;
      for(let attempt=0;attempt<4;attempt++){
        const res=await db(ownPath,env,{headers:{'X-Firebase-ETag':'true'}});
        if(!res.ok) return fail('database unavailable',503);
        const old=await res.json();
        if(body.action==='sync' && !old) { committed=true; break; }
        let next=null;
        if(body.action!=='leave'){
          const snapshot=mergeStreak(old?.snapshot,body.snapshot,now);
          if(!snapshot) return fail('bad snapshot',400);
          const alias=body.action==='join' ? (cleanAlias(body.nickname)||('Участник '+id.slice(0,5).toUpperCase())) : old.alias;
          next={alias,snapshot};
        }
        const headers={'Content-Type':'application/json'};
        const etag=res.headers.get('etag'); if(etag) headers['If-Match']=etag;
        const put=await db(ownPath,env,{method:'PUT',headers,body:JSON.stringify(next)});
        if(put.status===412) continue;
        if(!put.ok) return fail('database unavailable',503);
        committed=true;break;
      }
      if(!committed) return fail('please retry',409);
    }
    const list=await db('/'+root+'.json',env);
    if(!list.ok) return fail('database unavailable',503);
    const records=await list.json()||{};
    const leaderboard=publicRanking(records,id,now);
    return {status:200,...leaderboard,joined:!!records[id],snapshot:records[id]?.snapshot||null};
  } catch(e) { return fail('database unavailable',503); }
}
