import type {EnvironmentThreadShell as Thread} from "@t3tools/client-runtime/state/models";
import {threadFamilyRead} from "@t3tools/client-runtime/state/threads";
import {scopedProjectKey,scopeProjectRef} from "@t3tools/client-runtime/environment";
import {threadFamilies} from "~/state/threads";
import {appAtomRegistry} from "~/rpc/atomRegistry";

// Native family reads return shell metadata, never a delegated conversation body.
// T3 owns the cache, visibility policy and merge of completed children.
const keyOf=(t:Thread)=>JSON.stringify([t.environmentId,t.lineage.rootThreadId || t.id]);
const scopeOf=(t:Thread)=>scopedProjectKey(scopeProjectRef(t.environmentId,t.projectId));
type Entry={release:()=>void;ready:boolean;source:Thread;inFlight?:Promise<boolean>};

export function familySession() {
  const entries=new Map<string,Entry>();
  const retries=new Set<string>();
  const live=(key:string)=>{
    const prior=entries.get(key);
    if(!prior?.ready) return prior;
    // The host can refresh an atom on reconnect or a new shell generation.
    // A previously successful request never proves that its current read succeeded.
    const {environmentId,id}=prior.source;
    const current=threadFamilyRead(appAtomRegistry.get(threadFamilies.familyAtom(environmentId,id)));
    if(current==="failed") {
      prior.release();
      entries.delete(key);
      retries.add(key);
      return undefined;
    }
    return prior;
  };
  const settled=(entry:Entry|undefined)=>!!entry?.ready &&
    threadFamilyRead(appAtomRegistry.get(threadFamilies.familyAtom(entry.source.environmentId,entry.source.id)))==="settled";
  const unlisted=(rows:readonly Thread[],scope:string)=>{
    const pending=new Map<string,Thread>();
    for(const t of rows) {
      if(scope && scopeOf(t)!==scope) continue;
      const key=keyOf(t);
      if(!pending.has(key) && !settled(live(key))) pending.set(key,t);
    }
    return pending;
  };
  function summary(rows:readonly Thread[]) {
    const sets=new Map<string,Set<string>>(),ready=new Set<string>();
    for(const t of rows) {
      const key=keyOf(t);
      if(ready.has(key)) continue;
      if(settled(live(key))) {ready.add(key);continue;}
      for(const id of ["",scopeOf(t)]) {
        const missing=sets.get(id)??new Set<string>();
        missing.add(key);
        sets.set(id,missing);
      }
    }
    return Object.fromEntries([...sets].map(([id,keys])=>[id,keys.size]));
  }
  async function read(t:Thread,signal:AbortSignal):Promise<boolean> {
    signal.throwIfAborted();
    const key=keyOf(t);
    const old=live(key);
    if(old?.inFlight) return old.inFlight;
    if(settled(old)) return true;
    const entry:Entry=old??{source:t,ready:false,release:threadFamilies.mount(appAtomRegistry,t.environmentId,t.id)};
    entry.ready=false;
    const host=entry.source;
    entries.set(key,entry);
    entry.inFlight=(async()=>{
      try {
        const outcome=await threadFamilies.readWithFamily(appAtomRegistry,host.environmentId,host.id,
          ()=>threadFamilyRead(appAtomRegistry.get(threadFamilies.familyAtom(host.environmentId,host.id))),5000,signal);
        entry.ready=outcome==="settled" && !signal.aborted;
        if(entry.ready) retries.delete(key);
        return entry.ready;
      } finally {
        delete entry.inFlight;
        if(!entry.ready && entries.get(key)===entry) {
          entries.delete(key);
          retries.add(key);
          entry.release();
        }
      }
    })();
    return entry.inFlight;
  }
  async function next(rows:readonly Thread[],scope:string,signal:AbortSignal) {
    const candidates=unlisted(rows,scope);
    // A disconnected environment must not block later projects forever.
    const slice=[...candidates.values()].sort((a,b)=>
      Number(retries.has(keyOf(a)))-Number(retries.has(keyOf(b)))).slice(0,24);
    let cursor=0,failed=0;
    async function worker() {
      while(cursor<slice.length && !signal.aborted) {
        const t=slice[cursor++];
        if(!t) break;
        try { if(!await read(t,signal)) failed++; }
        catch { failed++; }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,slice.length)},worker));
    signal.throwIfAborted();
    return {checked:slice.length,remaining:candidates.size-slice.length+failed,failed};
  }
  return {read,summary,next,dispose(){
    for(const entry of entries.values()) entry.release();
    entries.clear();
    retries.clear();
  }};
}
