/** Automatic first-visit ranking. Only the public account nickname or generated guest label is returned. */
const DAY = 86400000;
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const n = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === value ? n/DAY : null;
};
const iso = n => new Date(n*DAY).toISOString().slice(0,10);
const today = now => Math.floor(now/DAY);
const cleanAlias = s => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0,128) : '';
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
  const entries=Object.entries(records || {}).filter(([,r])=>r?.snapshot && r.alias && r.visible!==false)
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
function guestAlias(id) {
  // Eight stable digits derived from the opaque hashed installation identity.
  // Authentication still uses the entire 256-bit token, never this display label.
  return 'Гость ' + (parseInt(id.slice(0,12),16)%100000000).toString().padStart(8,'0');
}
function validGuestToken(token){return typeof token==='string' && /^[a-f0-9]{64}$/.test(token);}
export async function quranAccountRankId(key) { return hash('quran-account:'+key); }
async function identity(body,env,db,userKey,b64EncodeUtf8) {
  const guestId=validGuestToken(body.guestToken)?await hash('quran-guest:'+body.guestToken):null;
  if (typeof body.username==='string' && typeof body.password==='string') {
    if (body.username.length>128 || body.password.length>512) return null;
    const k=userKey(body.username);
    if (!k || /[.#$\[\]/]/.test(k)) return null;
    const res=await db('/users/'+encodeURIComponent(k)+'.json',env);
    if (!res.ok) return null;
    const user=await res.json();
    if (!user || user.password!==b64EncodeUtf8(body.password)) return null;
    return {id:await quranAccountRankId(k),alias:cleanAlias(user.username)||cleanAlias(body.username)||'Участник',guestId,account:true};
  }
  if(!guestId) return null;
  return {id:guestId,alias:guestAlias(guestId),guestId:null,account:false};
}
function combine(previous, incoming, now) {
  if(!previous) return incoming || null;
  if(!incoming) return previous;
  const a=day(previous.lastVisit),b=day(incoming.lastVisit);
  if(b>a) return mergeStreak(previous,incoming,now);
  if(a>b) return mergeStreak(incoming,previous,now);
  const preferred=previous.days>=incoming.days?previous:incoming;
  return {...preferred,best:Math.max(previous.best,incoming.best),marks:copyMarks({...previous.marks,...incoming.marks},a)};
}
// The public launch starts a fresh ranking, separate from all earlier test and preview records.
const RELEASE_ROOT='quran_streak_release_v143';
const RANKING_ROOTS=['quran_streak_v1','quran_streak_test_v1',RELEASE_ROOT];
function rootName(test,release=false){return release?RELEASE_ROOT:test?'quran_streak_test_v1':'quran_streak_v1';}
async function mutate(db,env,path,make){
  for(let attempt=0;attempt<5;attempt++){
    const res=await db(path,env,{headers:{'X-Firebase-ETag':'true'}});
    if(!res.ok) throw new Error('read');
    const old=await res.json();
    const next=make(old);
    if(next===undefined) return old;
    const headers={'Content-Type':'application/json'};
    const etag=res.headers.get('etag'); if(etag) headers['If-Match']=etag;
    const result=await db(path,env,{method:'PUT',headers,body:JSON.stringify(next)});
    if(result.status===412) continue;
    if(!result.ok) throw new Error('write');
    return next;
  }
  throw new Error('conflict');
}
export async function quranStreakEndpoint(body,env,{db,userKey,b64EncodeUtf8,test=false,release=false}) {
  const fail=(error,status)=>({error,status});
  if (!body || !['list','join','sync','auto','leave','hide','purge'].includes(body.action)) return fail('bad request',400);
  const now=Date.now();
  try {
    const who=await identity(body,env,db,userKey,b64EncodeUtf8);
    if(!who) return fail('invalid auth',401);
    const {id,alias,guestId,account}=who;
    const root=rootName(test,release);
    const ownPath='/'+root+'/'+id+'.json';
    const write=['auto','join','sync','leave','hide','purge'].includes(body.action);
    let own=null;
    if(write){
      const guestPath=guestId && guestId!==id?'/'+root+'/'+guestId+'.json':null;
      // The anonymous installation proves ownership with its token when
      // signing in. Transfer that record instead of listing the person twice.
      let guest=null, guestEtag=null;
      if(account && guestPath && ['auto','join','sync'].includes(body.action)){
        const res=await db(guestPath,env,{headers:{'X-Firebase-ETag':'true'}});
        if(!res.ok) return fail('database unavailable',503);
        guest=await res.json();guestEtag=res.headers.get('etag');
        if(guest?.migrated) guest=null;
      }
      const valid=validateSnapshot(body.snapshot,now);
      let bad=false;
      own=await mutate(db,env,ownPath,old=>{
        if(body.action==='purge') return null;
        if(body.action==='leave' || body.action==='hide') return old?{...old,alias,visible:false}: {alias,visible:false,snapshot:valid};
        if(body.action==='sync' && !old && !guest?.snapshot) return undefined;
        let base=combine(old?.snapshot,guest?.snapshot,now);
        const snapshot=mergeStreak(base,body.snapshot,now);
        if(!snapshot){bad=true;return undefined;}
        const hidden=body.action==='join'?false:(old?.visible===false||(!old && guest?.visible===false));
        return {alias,snapshot,visible:!hidden,...(old?.migrated && body.action!=='join'?{migrated:true}:{})};
      });
      if(bad) return fail('bad snapshot',400);
      if(account && guestPath && own?.snapshot && ['auto','join','sync'].includes(body.action)){
        // Retain a non-public tombstone so a logout cannot resurrect the
        // migrated guest on the same installation. No guest history is public.
        const h={'Content-Type':'application/json'};if(guestEtag)h['If-Match']=guestEtag;
        const response=await db(guestPath,env,{method:'PUT',headers:h,body:JSON.stringify({alias:guestAlias(guestId),visible:false,migrated:true})});
        if(!response.ok && response.status!==412) return fail('database unavailable',503);
      }
      // A routine reader event should not download every participant.
      if(body.action==='auto') return {status:200,rows:[],own:null,total:0,
        joined:!!own?.snapshot && own.visible!==false,hidden:own?.visible===false,snapshot:own?.snapshot||null};
    }
    const list=await db('/'+root+'.json',env);
    if(!list.ok) return fail('database unavailable',503);
    const records=await list.json()||{};
    own=records[id];
    const leaderboard=publicRanking(records,id,now);
    return {status:200,...leaderboard,joined:!!own?.snapshot && own.visible!==false,
      hidden:own?.visible===false,snapshot:own?.snapshot||null};
  } catch(e) { return fail('database unavailable',503); }
}

/** Update the display name and preserve the ranking if the account key is renamed. */
export async function renameQuranRanking(oldKey,newKey,newAlias,env,db){
  const oldId=await quranAccountRankId(oldKey),newId=await quranAccountRankId(newKey);
  for(const root of RANKING_ROOTS){
    const oldPath='/'+root+'/'+oldId+'.json',newPath='/'+root+'/'+newId+'.json';
    const res=await db(oldPath,env);
    if(!res.ok)continue;
    const old=await res.json();if(!old)continue;
    if(oldId===newId){
      await mutate(db,env,oldPath,cur=>cur?{...cur,alias:cleanAlias(newAlias)||cur.alias}:undefined);
    }else{
      await mutate(db,env,newPath,cur=>({...old,...cur,alias:cleanAlias(newAlias)||old.alias,
        snapshot:combine(cur?.snapshot,old.snapshot,Date.now()),visible:cur?.visible!==false&&old.visible!==false}));
      await mutate(db,env,oldPath,()=>null);
    }
  }
}
export async function deleteQuranRanking(key,env,db){
  const id=await quranAccountRankId(key);
  for(const root of RANKING_ROOTS) await mutate(db,env,'/'+root+'/'+id+'.json',()=>null);
}
