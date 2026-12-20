// Apps Script backend tests against a mock SpreadsheetApp (mimics Sheets' date coercion).
const assert=require('assert');
const { makeEnv, post, get } = require('./lib/mock-sheets');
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
