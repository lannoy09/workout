// Apps Script backend tests against a mock SpreadsheetApp (mimics Sheets' date coercion).
const fs=require('fs'), vm=require('vm'), assert=require('assert');
function makeEnv(){
  const sheets={}; const props={};
  function Sheet(name){ this.name=name; this.cells=[]; this.textCols=new Set(); }
  const coerce=(sh,c,v)=> (!sh.textCols.has(c) && typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? new Date(v+'T00:00:00') : v;
  Sheet.prototype.getLastRow=function(){ let n=this.cells.length; while(n&&this.cells[n-1].every(x=>x===''||x==null)) n--; return n; };
  Sheet.prototype.setFrozenRows=()=>{};
  Sheet.prototype.getRange=function(r,c,nr,nc){ const sh=this;
    if(typeof r==='string'){ if(r==='A:A') return {setNumberFormat:()=>sh.textCols.add(1)}; if(r==='A1') return {getValue:()=> (sh.cells[0]||[])[0]||''}; }
    nr=nr||1; nc=nc||1;
    return { setValues(vals){ vals.forEach((row,i)=>{ sh.cells[r-1+i]=sh.cells[r-1+i]||[]; row.forEach((v,j)=>sh.cells[r-1+i][c-1+j]=coerce(sh,c+j,v)); }); return this; },
      getValues(){ return Array.from({length:nr},(_,i)=>Array.from({length:nc},(_,j)=>((sh.cells[r-1+i]||[])[c-1+j]) ?? '')); },
      clearContent(){ for(let i=0;i<nr;i++) for(let j=0;j<nc;j++) if(sh.cells[r-1+i]) sh.cells[r-1+i][c-1+j]=''; },
      setFontWeight(){ return this; } }; };
  const ss={ getSheetByName:n=>sheets[n]||null, insertSheet:n=>(sheets[n]=new Sheet(n)), getSpreadsheetTimeZone:()=>'America/Los_Angeles' };
  const ctx={ JSON, Date, Number, String, Array, Object, Math,
    SpreadsheetApp:{ getActiveSpreadsheet:()=>ss },
    PropertiesService:{ getScriptProperties:()=>({ getProperty:k=>props[k]??null, setProperty:(k,v)=>props[k]=v }) },
    LockService:{ getScriptLock:()=>({ waitLock(){}, releaseLock(){} }) },
    Utilities:{ formatDate:(d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` },
    ContentService:{ MimeType:{JSON:'json'}, createTextOutput:t=>({ setMimeType(){ return JSON.parse(t); } }) } };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(require('path').resolve(__dirname,'..','workout','strength-cardio-sites-apps-script.gs'),'utf8'),ctx);
  return {ctx,sheets,props,ss};
}
const post=(env,b)=>env.ctx.doPost({postData:{contents:JSON.stringify(b)}});
const get=(env,key)=>env.ctx.doGet({parameter:{key}});
const e=(ts,w='135')=>({setLogs:[{weight:w,reps:'5',notes:''}],notes:'',completed:true,updatedAt:ts});

// 1. legacy migration + date coercion resilience
let env=makeEnv(); const st=env.ss.insertSheet('State'); st.cells[0]=[JSON.stringify({'2026-11-23':{am:{'Back squat':{setLogs:[{weight:'185',reps:'5'}],completed:true}}}})];
let r=get(env); assert(r.ok); assert.equal(r.log['2026-11-23'].am['Back squat'].setLogs[0].weight,'185'); get(env);
assert.equal(env.sheets.Log.getLastRow(),2,'migrated once');
// 2. upsert newest wins, repeated saves don't duplicate
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(100)}]});
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(100)}]});
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(50,'999')}]}); // stale device
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(200,'155')}]});
assert.equal(env.sheets.Log.getLastRow(),3,'no duplicate rows');
r=get(env); assert.equal(r.log['2027-01-04'].am['Back squat'].setLogs[0].weight,'155');
// 3. Date column coerced anyway (simulate old sheet without text format) still matches
env.sheets.Log.cells[2][0]=new Date('2027-01-04T00:00:00');
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(300,'165')}]});
assert.equal(env.sheets.Log.getLastRow(),3,'Date-typed cell still matched');
// 4. clear drops older rows and rejects stale re-sends
post(env,{action:'clear',clearedAt:400});
r=get(env); assert.deepEqual(r.log,{}); assert.equal(r.clearedAt,400);
post(env,{action:'upsert',entries:[{date:'2027-01-04',session:'am',key:'Back squat',entry:e(300)}]});
assert.deepEqual(get(env).log,{},'pre-clear resend rejected');
post(env,{action:'upsert',entries:[{date:'2027-01-05',session:'pm',key:'Bike',entry:{duration:'45 min',completed:true,updatedAt:500}}]});
assert.equal(get(env).log['2027-01-05'].pm.Bike.duration,'45 min');
// 5. sync key
env.props.SYNC_KEY='s3cret';
assert.equal(get(env,'nope').ok,false); assert.equal(get(env,'s3cret').ok,true);
assert.equal(post(env,{action:'upsert',entries:[]}).ok,false);
console.log('Apps Script tests: all passed');
