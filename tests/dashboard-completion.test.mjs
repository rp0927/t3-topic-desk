import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import {compileFunction} from "node:vm";
import {test} from "node:test";

const source=readFileSync(new URL("../dashboard/completion.ts",import.meta.url),"utf8");
const body=stripTypeScriptTypes(source,{mode:"strip"}).replace(/^import .*;$/gm,"").replace(/^export /gm,"");
const session=compileFunction(body+"\nreturn completionSession;",["DateTime"])({toEpochMillis:Date.parse});
const at="2026-12-30T11:30:00.000Z",before="2026-12-30T11:05:00.000Z";
const row=(id,child=false)=>({threadId:"east:"+id,projectId:"east:work",status:"idle",
  parentThreadId:child?"east:parent":null,childKind:child?"worker":null});
const shell=(id,child=false)=>({environmentId:"east",id,projectId:"work",settledOverride:"settled",settledAt:at,
  latestRun:null,runtime:null,updatedAt:at,latestUserMessageAt:before,itemCount:4,pendingBackgroundTasks:[],
  source:{creationSource:child?"provider":"server",status:"idle",activeRunId:null,latestRunId:null},
  lineage:{parentThreadId:child?"parent":null,relationshipToParent:child?"subagent":null}});
const message=(threadId,patch={})=>({threadId,ordinal:4,runId:null,type:"assistant_message",streaming:false,
  text:"private answer",status:"completed",updatedAt:at,...patch});
const job=(id,patch={})=>({childThreadId:id,threadId:"parent",origin:"provider_native",
  status:"completed",completedAt:at,result:"private output",...patch});
const projection=(id,patch={})=>({thread:{id,projectId:"work",settledAt:at,settledOverride:"settled"},
  turnItems:[message(id)],subagents:[],...patch});

function fixture(entries,fetch) {
  const live=new Map([["east:parent",shell("parent")],...entries.map(([id,c])=>["east:"+id,shell(id,c)])]);
  const worker=session(), abort=new AbortController(), calls=[];
  let changed=0;
  const run=(scope="")=>{
    const view=entries.map(([id,c])=>row(id,c));
    worker.sync(view,live,scope,async (target,field,signal)=>{
      calls.push([target.id,field]);return fetch(target.id,field,signal);
    },abort.signal,()=>{changed++});
    return view;
  };
  const tick=()=>new Promise(r=>setImmediate(r));
  const settle=async()=>{for(let n=0;n<entries.length+1;n++){run();await tick();}return run();};
  return {live,run,settle,calls,abort,tick,changed:()=>changed};
}

test("runless imports require a final, local, nonstreaming answer after the last user message",async()=>{
  const variants=[{}, {type:"user_message"}, {streaming:true}, {status:"cancelled"}, {phase:"commentary"},
    {threadId:"wrong"}, {text:""}, {updatedAt:"2026-12-30T10:00:00Z"}, {runId:"later"}, {phase:"final_answer"}];
  const f=fixture(variants.map((_,i)=>[String(i)]),id=>projection(id,{turnItems:[message(id,variants[+id])]}));
  const result=await f.settle();
  assert.deepEqual(result.map(r=>r.status==="completed"),[true,false,false,false,false,false,false,false,false,true]);
  assert.equal(result[1].historyResult,"unanswered");
  assert.ok(f.calls.every(([,field])=>field==="turnItems"));
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.equal(f.calls.length,variants.length);
});

test("one parent read proves worker completion, including no report, without inferring success from a parked task",async()=>{
  const states=[{}, {status:"idle",result:null}, {status:"idle",parked:true}, {completedAt:null},
    {status:"failed"}, {status:"running"}, {status:"cancelled"}, {threadId:"wrong"}, {status:"interrupted"}];
  const f=fixture(states.map((_,i)=>[String(i),true]),id=>projection(id,{subagents:states.map((x,i)=>job(String(i),x))}));
  const result=await f.settle();
  assert.deepEqual(result.map(r=>r.status),["completed","completed","idle","idle","failed","idle","cancelled","idle","interrupted"]);
  assert.equal(result[1].historyResult,"no-report");
  assert.deepEqual(f.calls,[["parent","subagents"]]);
  assert.equal(f.live.get("east:1").source.status,"idle");
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("ineligible rows and child records without a visible parent never trigger a history request",async()=>{
  const patch=[{settledOverride:"active"},{settledAt:null},{latestRun:{status:"failed"}},
    {runtime:{status:"waiting"}},{hasPendingApprovals:true},{hasPendingUserInput:true},{pendingSubagentRequest:"approval"},
    {hasActionableProposedPlan:true},{pendingBackgroundTasks:[{kind:"command"}]},{runningSubagentCount:1},
    {remoteWorking:true},{blockedOnThreadWait:true},{pendingGuestMessageCount:1},{handoff:{state:"departed"}},
    {source:{status:"running",activeRunId:"a"}},{itemCount:0},{source:{status:"idle",creationSource:"web"}},
    {latestUserMessageAt:"2027-01-01T00:00:00Z"},{snoozedAt:before}];
  const f=fixture([...patch.map((_,i)=>[String(i)]),["lost",true]],id=>projection(id));
  patch.forEach((x,i)=>Object.assign(f.live.get("east:"+i),x));
  f.live.delete("east:parent");
  assert.ok((await f.settle()).every(r=>r.status==="idle"));
  assert.equal(f.calls.length,0);
});

test("scope, visible parent identity, newer user messages and abort win over slow completion checks",async()=>{
  let finish;
  const f=fixture([["legacy"],["child",true]],()=>new Promise(r=>{finish=r;}));
  f.live.get("east:parent").environmentId="west";
  f.run("west:work");assert.equal(f.calls.length,0);
  f.run();f.run();await f.tick();assert.equal(f.calls.length,1);
  f.live.get("east:legacy").latestUserMessageAt="2027-01-01T00:00:00Z";
  finish(projection("legacy"));await f.tick();
  assert.deepEqual(f.run().map(r=>r.status),["idle","idle"]);
  const g=fixture([["x"]],()=>new Promise(r=>{finish=r;}));
  g.run();await g.tick();g.abort.abort();finish(projection("x"));await g.tick();
  assert.equal(g.changed(),0);
});

test("newer questions, in-flight workers and changed shelves invalidate a cached completion",async()=>{
  const f=fixture([["work",true]],id=>projection(id,{subagents:[job("work",{completedAt:before})]}));
  assert.equal((await f.settle())[0].status,"completed");
  f.live.get("east:parent").pendingBackgroundTasks=[{kind:"subagent",childThreadId:"work"}];
  assert.equal(f.run()[0].status,"idle");
  f.live.get("east:parent").pendingBackgroundTasks=[];
  f.live.get("east:work").latestUserMessageAt=at;
  assert.equal((await f.settle())[0].historyResult,"unverified");
  f.live.get("east:work").settledOverride="active";
  assert.equal(f.run()[0].historyResult,undefined);
  assert.equal(f.calls.length,2);
});

test("an unanswered request after an earlier response remains pending, even if the thread is filed",async()=>{
  const f=fixture([["ask"]],id=>projection(id,{turnItems:[message(id),message(id,{type:"user_message",ordinal:5})]}));
  const [result]=await f.settle();
  assert.equal(result.status,"idle");
  assert.equal(result.historyResult,"unanswered");
});

test("failed, partial and ambiguous history reads never promote a stale or unrelated result",async()=>{
  const f=fixture([["bad"],["error"],["dup",true],["moved"]],id=>{
    if(id==="error") throw Error("offline");
    if(id==="parent") return projection(id,{subagents:[job("dup"),job("dup")]});
    return id==="moved"?projection(id,{thread:{id,projectId:"work",settledOverride:"active"}}):projection("wrong");
  });
  assert.ok((await f.settle()).every(r=>r.status==="idle"));
  assert.equal(f.calls.length,4);
});
