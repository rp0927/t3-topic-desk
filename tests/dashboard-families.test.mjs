import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {compileFunction} from "node:vm";
import {stripTypeScriptTypes} from "node:module";

const text=readFileSync(new URL("../dashboard/families.ts",import.meta.url),"utf8");
const body=stripTypeScriptTypes(text).replace(/^import .*;$/gm,"").replace(/^export /gm,"");
const row=(id,env="east",root=id)=>({id,environmentId:env,projectId:"p1",lineage:{rootThreadId:root}});
function fixture(failures=new Set()) {
  const log={calls:[],active:0,max:0,released:0,mounted:0};
  const service={
    mount(){log.mounted++;return ()=>{log.released++;};},
    familyAtom:(env,id)=>failures.has(id)?"failed":"settled",
    async readWithFamily(_registry,env,id,read,_ms,signal) {
      log.calls.push([env,id]);log.active++;
      log.max=Math.max(log.max,log.active);
      await new Promise(resolve=>setImmediate(resolve));
      log.active--;
      return signal.aborted?"pending":read();
    }
  };
  const build=compileFunction(body+"\nreturn familySession();",
    ["appAtomRegistry","threadFamilies","scopedProjectKey","scopeProjectRef","threadFamilyRead"]);
  return {session:build({get:x=>x},service,x=>x,(env,id)=>env+":"+id,x=>x),log};
}

test("one native read per environment and root, three concurrent, 24 per request, retry after later roots",async()=>{
  const failures=new Set(["r0","r1"]);
  const {session,log}=fixture(failures);
  const signal=new AbortController().signal;
  const rows=Array.from({length:30},(_,i)=>row("r"+i));
  rows.push(row("child","east","r3"),row("r3","west"));
  assert.deepEqual(session.summary(rows),{"":31,"east:p1":30,"west:p1":1});
  assert.deepEqual(await session.next(rows,"east:p1",signal),{checked:24,remaining:8,failed:2});
  assert.equal(log.max,3);
  assert.equal(log.released,2);
  assert.equal(log.calls.some(([env,id])=>env!=="east" || id==="child"),false);
  failures.clear();
  assert.deepEqual(await session.next(rows,"",signal),{checked:9,remaining:0,failed:0});
  assert.equal(log.calls[24][1],"r24");
  assert.deepEqual(session.summary(rows),{});
  session.dispose();
  assert.equal(log.released,log.mounted);
});

test("two readers share work and closing the dashboard releases pending mounts exactly once",async()=>{
  const {session,log}=fixture();
  const controller=new AbortController();
  const first=session.read(row("a"),controller.signal);
  const second=session.read(row("other","east","a"),controller.signal);
  assert.equal(log.calls.length,1);
  controller.abort();
  session.dispose();
  assert.deepEqual(await Promise.all([first,second]),[false,false]);
  assert.equal(log.released,1);
  await assert.rejects(session.next([row("a")],"",controller.signal),/abort/i);
  assert.equal(log.calls.length,1);
});

test("a shell generation failure drops prior readiness and remounts before retrying",async()=>{
  const failures=new Set();
  const {session,log}=fixture(failures),signal=new AbortController().signal;
  const t=row("same");
  assert.equal(await session.read(t,signal),true);
  assert.deepEqual(session.summary([t]),{});
  failures.add("same");
  assert.deepEqual(session.summary([t]),{"":1,"east:p1":1});
  assert.equal(log.released,1);
  assert.equal(await session.read(t,signal),false);
  failures.clear();
  assert.equal(await session.read(t,signal),true);
  assert.equal(log.calls.length,3);
  session.dispose();
  assert.equal(log.mounted,log.released);
});

test("older history advances healthy environments and sums nonnegative counts by project",()=>{
  const code=readFileSync(new URL("../dashboard/Dashboard.tsx",import.meta.url),"utf8");
  const helper=stripTypeScriptTypes(code.slice(code.indexOf("function nextPages("),code.indexOf("// An explicit")));
  const next=new Map([["west",2]]);
  let retried=0;
  const {nextPages,olderCounts}=compileFunction(helper+"\nreturn {nextPages,olderCounts};",
    ["wantedOlderSettledPages","readUnloadedThreadCount","projectKey"])(
      ()=>next,(projects,rows)=>Math.max(0,projects.reduce((s,p)=>s+p.total,0)-rows.length),p=>p.environmentId+":"+p.id);
  assert.equal(nextPages({failed:true,retry:()=>retried++,pages:new Map(),environments:new Map()}),next);
  assert.equal(retried,1);
  const projects=[{id:"p1",environmentId:"east",total:0},{id:"p1",environmentId:"west",total:1}];
  assert.deepEqual(olderCounts({projects,rows:[row("late")]}),{olderByProject:{"east:p1":0,"west:p1":1},olderCount:1});
});
