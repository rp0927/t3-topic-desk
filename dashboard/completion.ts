import type {EnvironmentThreadShell as Thread} from "@t3tools/client-runtime/state/shell";
import type {OrchestrationV2ThreadProjection as Projection} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type {publicThread} from "./data";

type Row=Pick<ReturnType<typeof publicThread>,"threadId"|"projectId"|"parentThreadId"|"childKind"|"status"> &
  {historyResult?:"no-report"|"unanswered"|"unverified"|"checking"};
type Outcome="completed"|"no-report"|"unanswered"|"unverified"|"failed"|"interrupted"|"cancelled";
type Field="turnItems"|"subagents";
type Read=(target:Thread,field:Field,signal:AbortSignal)=>Promise<Projection>;
type Candidate={key:string;stamp:string;thread:Thread};
type Check={target:Thread;field:Field;items:Candidate[]};

// Settled is a filing choice, not a successful run. Older imports and provider-native
// children can lack runs entirely. Only these idle shells need supporting evidence.
function eligible(t:Thread) {
  return t.settledOverride==="settled" && t.settledAt && Number.isFinite(Date.parse(t.settledAt)) &&
    t.itemCount>0 && !t.latestRun && !t.runtime && !t.snoozedAt && !t.handoff &&
    t.source?.status==="idle" && !t.source.activeRunId && !t.source.latestRunId &&
    !t.source.activityRunStatus && !t.source.pendingRuntimeRequest && !t.source.handoffBlocked &&
    !t.remoteWorking && !t.blockedOnThreadWait && !t.hasPendingApprovals && !t.hasPendingUserInput &&
    !t.hasActionableProposedPlan && !t.pendingSubagentRequest && !t.pendingGuestMessageCount &&
    !t.runningSubagentCount && !t.pendingBackgroundTasks.length &&
    (!t.latestUserMessageAt || Date.parse(t.latestUserMessageAt)<=Date.parse(t.settledAt));
}

function outcome(t:Thread,target:Thread,field:Field,p:Projection):Outcome {
  if(p.thread.id!==target.id || p.thread.projectId!==target.projectId || p.thread.archivedAt ||
      p.thread.deletedAt || !t.settledAt) return "unverified";
  const settled=Date.parse(t.settledAt);
  if(field==="subagents") {
    const matches=p.subagents.filter(s=>s.threadId===target.id && s.childThreadId===t.id &&
      s.origin==="provider_native" && !s.remoteChild);
    const job=matches[0];
    if(matches.length!==1 || !job?.completedAt || job.parked) return "unverified";
    const ended=DateTime.toEpochMillis(job.completedAt);
    if(!(ended<=settled) || (t.latestUserMessageAt && ended<Date.parse(t.latestUserMessageAt))) return "unverified";
    switch(job.status) {
      case "interrupted": case "cancelled": case "failed": return job.status;
      case "completed": case "idle": return job.result?.trim()?"completed":"no-report";
      default: return "unverified";
    }
  }
  // Use the last local turn, not an earlier answer followed by a new question.
  if(p.thread.settledOverride!=="settled" || !p.thread.settledAt ||
      DateTime.toEpochMillis(p.thread.settledAt)!==settled) return "unverified";
  const last=p.turnItems.at(-1);
  if(!last || last.threadId!==t.id || last.runId!=null) return "unverified";
  if(last.type==="user_message") return "unanswered";
  if(last.type!=="assistant_message" || last.status!=="completed" || last.streaming!==false ||
      (last.phase && last.phase!=="final_answer") || last.textOmitted || !last.text.trim()) return "unverified";
  const at=DateTime.toEpochMillis(last.updatedAt);
  return at<=settled && (!t.latestUserMessageAt || at>=Date.parse(t.latestUserMessageAt))?"completed":"unverified";
}

// One dashboard lifetime. Keep only a verdict and its shell revision, never a transcript.
// Snapshot painting is synchronous; two scoped, field-only reads can run in the background.
export function completionSession() {
  const cache=new Map<string,{stamp:string;value:Outcome;retryAt:number}>();
  let active:AbortSignal|null=null;
  function sync(rows:Row[],live:Map<string,Thread>,scope:string,read:Read,signal:AbortSignal,refresh:()=>void) {
    if(signal.aborted) return;
    const checks=new Map<string,Check>();
    const current=new Set<string>();
    for(const row of rows) {
      if(row.status!=="idle") continue;
      const t=live.get(row.threadId);
      if(!t || !eligible(t)) continue;
      const worker=row.childKind==="worker" && t.source.creationSource==="provider";
      if(!worker && (row.childKind || t.source.creationSource!=="server" || t.lineage.parentThreadId)) continue;
      const key=worker?row.parentThreadId:row.threadId;
      const target=key?live.get(key):undefined;
      if(!key || !target || target.environmentId!==t.environmentId || target.projectId!==t.projectId ||
          target.archivedAt || target.deletedAt || target.handoff ||
          (worker && (target.id!==t.lineage.parentThreadId ||
            target.pendingBackgroundTasks.some(a=>a.kind==="subagent" && a.childThreadId===t.id)))) continue;
      const field=worker?"subagents":"turnItems";
      const stamp=JSON.stringify([key,field,t.projectId,t.updatedAt,t.settledAt,t.latestUserMessageAt,t.itemCount]);
      current.add(row.threadId);
      const entry=cache.get(row.threadId);
      if(entry?.stamp===stamp && entry.retryAt>Date.now()) {
        const v=entry.value;
        if(v==="no-report" || v==="unanswered" || v==="unverified") row.historyResult=v;
        if(v!=="unanswered" && v!=="unverified") row.status=v==="no-report"?"completed":v;
        continue;
      }
      if(scope && row.projectId!==scope) continue;
      row.historyResult="checking";
      if(active && !active.aborted) continue;
      const group=field+":"+key;
      let check=checks.get(group);
      if(!check) {
        if(checks.size>=2) continue;
        check={target,field,items:[]};checks.set(group,check);
      }
      check.items.push({key:row.threadId,stamp,thread:t});
    }
    for(const key of cache.keys()) if(!current.has(key)) cache.delete(key);
    if(!checks.size) return;
    active=signal;
    void Promise.all([...checks.values()].map(async ({target,field,items})=>{
      let result:Projection|undefined;
      try { result=await read(target,field,AbortSignal.any([signal,AbortSignal.timeout(8000)])); }
      catch { /* A read failure is never evidence of completion. */ }
      if(signal.aborted) return;
      for(const item of items) {
        let value:Outcome="unverified";
        try { if(result) value=outcome(item.thread,target,field,result); }
        catch { /* Incomplete or incompatible projections stay unverified. */ }
        cache.set(item.key,{stamp:item.stamp,value,retryAt:value==="unverified"?Date.now()+60_000:Infinity});
      }
    })).then(()=>{
      if(active===signal) active=null;
      if(!signal.aborted) refresh();
    });
  }
  return {sync};
}
