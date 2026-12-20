// Mock Google Sheets + Apps Script services for running the real .gs backend in Node.
// Mimics Sheets' coercion of 'YYYY-MM-DD' strings into Date objects unless the column is plain text.
const fs = require('fs'), vm = require('vm'), path = require('path');
function makeEnv(){
  const sheets={}; const props={};
  function Sheet(name){ this.name=name; this.cells=[]; this.textCols=new Set(); }
  const coerce=(sh,c,v)=> (!sh.textCols.has(c) && typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? new Date(v+'T00:00:00') : v;
  Sheet.prototype.getLastRow=function(){ let n=this.cells.length; while(n&&this.cells[n-1].every(x=>x===''||x==null)) n--; return n; };
  Sheet.prototype.setFrozenRows=()=>{};
  Sheet.prototype.getRange=function(r,c,nr,nc){ const sh=this;
    if(typeof r==='string'){ const cols=/^([A-Z]):([A-Z])$/.exec(r); if(cols) return {setNumberFormat:()=>{ for(let k=cols[1].charCodeAt(0);k<=cols[2].charCodeAt(0);k++) sh.textCols.add(k-64); }}; if(r==='A1') return {getValue:()=> (sh.cells[0]||[])[0]||''}; }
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
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(require('path').resolve(__dirname,'..','..','workout','strength-cardio-sites-apps-script.gs'),'utf8'),ctx);
  return {ctx,sheets,props,ss};
}

const post = (env, body) => env.ctx.doPost({ postData: { contents: JSON.stringify(body) } });
const get = (env, key) => env.ctx.doGet({ parameter: key ? { key } : {} });
module.exports = { makeEnv, post, get };
