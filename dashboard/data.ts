import type { EnvironmentProject, EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { scopeThreadRef, scopedThreadKey, scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { isProviderSnapshotPickerReady } from "@t3tools/client-runtime/state/provider-instance-display";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import { resolveReportedProviderEnabled } from "@t3tools/contracts/settings";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { remainingPercent,exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import { readProjects, readVisibleThreadShells } from "~/state/entities";
import { readEnvironment, readEnvironmentProviders } from "~/state/environments";
import { managerInstructions } from "./embedded";

type Thread = EnvironmentThreadShell;
export type Model = {id:string;label:string;provider:string;model:string;options:Record<string,string|boolean>};
export const projectKey=(p:EnvironmentProject)=>scopedProjectKey(scopeProjectRef(p.environmentId,p.id));
export const threadKey=(t:Thread)=>scopedThreadKey(scopeThreadRef(t.environmentId,t.id));
export const MANAGER_ID="astra-persistent";
const usable=(p:ServerProvider)=>p.enabled && p.installed && p.status!=="disabled" && p.status!=="error" &&
  p.auth.status!=="unauthenticated" && p.availability!=="unavailable" && isProviderSnapshotPickerReady(p);
const listed=(p:ServerProvider,m:ServerProvider["models"][number])=>
  !m.isLegacy && !p.subProviders?.some(s=>s.name===m.subProvider && s.unavailableReason);
const display=(s:string|undefined,fallback:string)=>
  s && !s.includes("@") && !s.includes("://") ? s.slice(0,80) : fallback;
const threadLink=(t:Thread)=>"t3-thread://v2/"+encodeURIComponent(t.environmentId)+"/"+encodeURIComponent(t.id);

// A machine-wide snapshot also contains accounts enabled only for other projects.
// Resolve a worktree's own catalog before filtering models, including an empty catalog.
function projectCatalog(project:EnvironmentProject,cwd=project.workspaceRoot) {
  const environment=readEnvironment(project.environmentId);
  const environmentLabel=display(environment?.label,project.environmentId);
  const config=environment?.serverConfig;
  const accounts=readEnvironmentProviders(project.environmentId);
  if(environment?.connection?.phase!=="connected" || !config?.settings || !accounts ||
      config.environment?.environmentId!==project.environmentId) {
    return {environmentLabel,providers:null};
  }
  const providers:ServerProvider[]=[];
  for(const p of resolveProvidersForCwd(accounts,cwd)) {
    if(!usable(p) || !isManagedDriverAllowed(config.managedPolicy,p.driver) ||
        !resolveReportedProviderEnabled(config.settings,project.id,p)) continue;
    const hidden=new Set(config.settings.providerModelPreferences?.[p.instanceId]?.hiddenModels);
    const models=p.models.filter(m=>listed(p,m) && (m.isCustom || !hidden.has(m.slug)));
    if(models.length) providers.push(models.length===p.models.length?p:{...p,models});
  }
  return {environmentLabel,providers};
}

export function projectProviders(project:EnvironmentProject,cwd?:string):readonly ServerProvider[] {
  if(project.archivedAt || project.isScratch) return [];
  return projectCatalog(project,cwd).providers??[];
}

export function modelsFor(providers:readonly ServerProvider[]) {
  const models:Model[]=[];
  for(const p of providers) {
    if(!usable(p)) continue;
    for(const m of p.models) {
      if(!listed(p,m)) continue;
      const name=display(p.displayName,p.driver);
      const model={id:JSON.stringify([p.instanceId,m.slug]),label:name+" · "+m.name,
        provider:p.instanceId,model:m.slug,options:{}};
      const effort=m.capabilities?.optionDescriptors?.find(o=>o.id==="reasoningEffort");
      if(p.driver==="codex" && p.instanceId==="codex" && m.slug==="gpt-6.3-astra" &&
          effort?.type==="select" && effort.options.some(o=>o.id==="persistent")) {
        models.unshift({...model,id:MANAGER_ID,label:"GPT-6.3 Astra · Persistent",options:{reasoningEffort:"persistent"}});
      }
      models.push(model);
    }
  }
  return models;
}

// The host checks this before showing the dialog and after the last async
// project or projection lookup. Changes to cost eligibility invalidate consent.
export function approvalQuota(provider:ServerProvider,slug:string) {
  const limits=provider.usageLimits;
  const now=Date.now();
  const exhausted=exhaustedUsageWindow(provider,now,slug);
  if(exhausted) throw Error("선택한 모델의 사용 한도를 소진했습니다. "+(exhausted.label||"사용 한도")+" 항목에서 초기화 시간을 확인하세요.");
  const checked=Date.parse(limits?.checkedAt??"");
  const stale=!Number.isFinite(checked) || now-checked>300_000 || checked>now+60_000;
  const overage=limits?.windows.some(w=>w.overageAllowed===true && (w.usedPercent??0)>=100) &&
    exhaustedUsageWindow({...provider,usageLimits:{...limits,windows:limits.windows.map(w=>({...w,overageAllowed:false}))}},now,slug);
  const warning=overage?"기본 한도를 소진했습니다. 이 요청에는 초과 사용 요금이 발생할 수 있습니다.":
    !limits?.windows.some(w=>Number.isFinite(w.usedPercent))?"남은 한도를 확인할 수 없습니다.":
    stale?"최근 5분 이내에 확인한 한도 정보가 없습니다.":"";
  return {warning,windowId:overage?overage.id:null};
}

export function quotaFor(p:ServerProvider) {
  const usage=p.usageLimits;
  return {
    driver:p.driver,displayName:display(p.displayName,p.driver),plan:display(p.auth.label,"")||null,
    checkedAt:usage?.checkedAt??null, windows:(usage?.windows??[]).map(w=>({
      id:w.id,kind:w.kind,label:w.label,modelIds:[...(w.modelIds??[])],providerIds:[...(w.providerIds??[])],
      usedPercent:Number.isFinite(w.usedPercent)?w.usedPercent:null,
      remainingPercent:Number.isFinite(w.usedPercent)?remainingPercent(w):null,resetsAt:w.resetsAt??null,
      overageAllowed:w.overageAllowed===true
    }))
  };
}

type ChildKind="worker"|"fork"|"side"|"workflow"|null;
function childKind(t:Thread):ChildKind {
  if(t.lineage.sideChat) return "side";
  if(t.lineage.workflowStep || t.workflowRun) return "workflow";
  if(t.lineage.relationshipToParent==="subagent" || t.delegatedFrom) return "worker";
  return t.lineage.relationshipToParent==="fork" || t.forkedFrom?.type==="run" ? "fork" : null;
}

export function publicThread(t:Thread) {
  const status=resolveThreadListStatus(t);
  const attention=["input","action","request","approval"].includes(status) || t.hasActionableProposedPlan===true;
  const hasWorkers=t.pendingBackgroundTasks.some(a=>a.kind==="subagent" && !a.needsUserAction) ||
    (t.runningSubagentCount??0)>0;
  const current=attention?"waiting":status==="working" || (status==="waiting" && hasWorkers)?"running":
    status==="ready"?(t.latestRun?.status??"idle"):status==="limited"?"failed":status;
  const base=scopeProjectRef(t.environmentId,t.projectId);
  const child=(id:Thread["id"]|null|undefined)=>id?scopedThreadKey(scopeThreadRef(t.environmentId,id)):null;
  const kind=childKind(t);
  // Completed tasks leave pendingBackgroundTasks. The child's lineage stays available.
  const localParent=t.lineage.parentThreadId;
  const nested=t.lineage.relationshipToParent==="subagent" || t.lineage.sideChat || t.lineage.workflowStep;
  // Match T3's parent lookup for local children of a remotely delegated task.
  const parentThreadId=nested && localParent ? child(localParent) : t.delegatedFrom
    ? scopedThreadKey(scopeThreadRef(t.delegatedFrom.environmentId,t.delegatedFrom.threadId))
    : child(t.forkedFrom?.type==="run"?t.forkedFrom.threadId:localParent);
  return {
    threadId:threadKey(t),environmentId:t.environmentId,localId:t.id,projectId:scopedProjectKey(base),title:t.title||"새 대화",
    status:current,model:t.modelSelection.model,providerInstanceId:t.runtime?.providerInstanceId??t.modelSelection.instanceId,
    updatedAt:t.updatedAt,createdAt:t.createdAt,settledAt:t.settledOverride==="settled"?t.settledAt:null,
    pinned:t.pinnedAt!=null,snoozed:t.snoozedAt!=null,waitingForInput:attention,
    parentThreadId,childKind:kind,readOnly:(kind!==null && kind!=="fork") || status==="approval" ||
      (t.handoff!=null && t.handoff.state!=="failed") ||
      t.pendingSubagentRequest!=null || (t.pendingGuestMessageCount??0)>0,
    groupName:t.group?.name??null,itemCount:t.itemCount,link:threadLink(t),
    pendingTasks:t.pendingBackgroundTasks.map(task=>({
      description:task.description?.slice(0,220) || (task.kind==="subagent"?"하위 작업":"실행 중인 작업"),
      kind:task.kind,childThreadId:task.kind==="subagent"?child(task.childThreadId):null
    }))
  };
}

// Only unwrap the exact envelope generated by command.ts. A heading in ordinary
// prose is user content. Do not expose a clipped or malformed internal prompt.
function directRequest(text:string) {
  if(!text.startsWith(managerInstructions)) return text;
  const rest=text.slice(managerInstructions.length);
  const header=/^\n\n현재 위임된 작업 전체에서 동시에 실행하는 하위 작업은 최대 [1-3]개다\.\n\n## 사용자가 요청한 업무\n/u.exec(rest);
  return header?rest.slice(header[0].length):"";
}

type Transcript=Pick<OrchestrationV2ThreadProjection,"visibleTurnItems"> &
  Partial<Pick<OrchestrationV2ThreadProjection,"runs"|"messages"|"thread">>;
// Only a finished, public commentary item for this exact active run may
// become a progress update. Reasoning, previews and partial answers stay out.
export function publicProgress(data:Transcript,runId:string|null|undefined) {
  if(!runId) return null;
  const run=data.runs?.find(r=>r.id===runId);
  if(!run || !["running","waiting","starting","preparing"].includes(run.status)) return null;
  for(let i=data.visibleTurnItems.length-1;i>=0;i--) {
    const row=data.visibleTurnItems[i], t=row?.item;
    if(row?.visibility!=="local" || !t || t.type!=="assistant_message" || t.runId!==runId ||
        t.delivery==="async") continue;
    if(t.phase==="final_answer") return null;
    if(t.phase!=="commentary" || t.streaming!==false || t.status!=="completed" ||
        t.textOmitted || !t.text.trim()) continue;
    const text=t.text;
    return {text,at:DateTime.formatIso(t.updatedAt)};
  }
  return null;
}

export type PublicMessage = {
  id?: string;
  role:"user"|"assistant";
  text:string;
  at:string|null;
  scheduled?:boolean;
  attachmentCount?:number;
};

// Read only the bounded projection T3 already permits. Page by whole messages:
// slicing inside a long table, code fence or link changes what Markdown means.
export function publicMessages(data:Transcript,limit=12) {
  const rows:PublicMessage[]=[];
  const scheduled=new Set(data.visibleTurnItems.flatMap(({visibility,item})=>
    visibility==="local" && item.type==="user_message" && item.scheduledTaskId && item.runId?[item.runId]:[]));
  const runStatus=new Map(data.runs?.map(run=>[run.id,run.status]));
  const seenAnswers=new Set<string>();
  let seenUnkeyed=false;
  for(let i=data.visibleTurnItems.length-1;i>=0 && rows.length<limit;i--) {
    const row=data.visibleTurnItems[i];
    if(!row || row.visibility!=="local") continue;
    const t=row.item;
    if(t.type!=="user_message" && t.type!=="assistant_message") continue;
    let body=t.text;
    if(t.type==="user_message") {
      seenUnkeyed=false;
      if(t.textOmitted || t.createdBy!=="user" || (t.creationSource!=="web" && t.creationSource!=="mobile") ||
          t.senderThreadId || t.linkedSender || t.scheduledTaskId || t.idleCompaction || t.workflowScript) continue;
      body=directRequest(body);
    } else {
      if(t.delivery==="async") continue;
      // Providers without phases may emit multiple messages. Only their last
      // non-async output in a completed run can stand in for a final answer.
      const last=t.runId?!seenAnswers.has(t.runId):!seenUnkeyed;
      if(t.runId) seenAnswers.add(t.runId);
      else seenUnkeyed=true;
      if(t.textOmitted || t.status!=="completed" || t.streaming!==false ||
          (t.phase!==undefined && t.phase!=="final_answer")) continue;
      if(!t.phase && (!last || (t.runId && runStatus.get(t.runId)!=="completed"))) continue;
    }
    const attachmentCount=t.attachments?.length??0;
    if(!body.trim() && !attachmentCount) continue;
    rows.push({role:t.type==="user_message"?"user":"assistant",text:body,at:DateTime.formatIso(t.updatedAt),
      ...(t.messageId?{id:t.messageId}:{}),...(attachmentCount?{attachmentCount}:{}),
      ...(t.type==="assistant_message" && t.runId && scheduled.has(t.runId)?{scheduled:true}:{})});
  }
  return rows.reverse();
}

export function messageWindow(data:Transcript,requested:unknown,activeRunId?:string|null) {
  const limit=typeof requested==="number" && Number.isSafeInteger(requested) && requested>=12
    ? Math.max(12,Math.min(requested,data.visibleTurnItems.length)) : 12;
  const page=publicMessages(data,limit+1);
  // During a long turn, the bounded snapshot can consist only of work rows.
  // The host also retains the active run's prompt. Use only its exact, direct
  // user-authored record in this thread. Never recover a hidden/omitted row.
  if(page.length===0 && data.thread && activeRunId) {
    const thread=data.thread;
    const run=data.runs?.find(item=>item.id===activeRunId && ["running","waiting","starting","preparing"].includes(item.status));
    const prompt=run?.userMessageId && data.messages?.find(m=>m.id===run.userMessageId);
    if(prompt && prompt.threadId===thread.id && prompt.runId===run?.id &&
        prompt.role==="user" && prompt.createdBy==="user" && !prompt.streaming &&
        (prompt.creationSource==="web" || prompt.creationSource==="mobile") &&
        !prompt.delegatedCompletion && !prompt.senderThreadId && !prompt.linkedSender &&
        !prompt.scheduledTaskId && !prompt.idleCompaction && !prompt.workflowScript &&
        !data.visibleTurnItems.some(row=>row.item.type==="user_message" && row.item.messageId===prompt.id)) {
      const text=directRequest(prompt.text);
      if(text.trim()) page.push({id:prompt.id,role:"user",text,at:DateTime.formatIso(prompt.updatedAt),
        ...(prompt.attachments?.length ? {attachmentCount:prompt.attachments.length} : {})});
    }
  }
  return {messages:page.slice(-limit),hasEarlier:page.length>limit};
}

// Streaming text has its own slot and never counts as a completed answer.
export function liveReply(data:Transcript,activeRunId:string|null|undefined) {
  if(!activeRunId || !data.runs?.some(r=>r.id===activeRunId && r.status==="running")) return null;
  for(let i=data.visibleTurnItems.length-1;i>=0;i--) {
    const row=data.visibleTurnItems[i];
    if(row?.visibility!=="local") continue;
    const t=row.item;
    if(t?.type!=="assistant_message" || t.runId!==activeRunId || t.delivery==="async") continue;
    if(t.phase!=="final_answer" || !t.streaming || t.textOmitted || !t.text.trim()) return null;
    return {id:t.id,text:t.text,at:DateTime.formatIso(t.updatedAt)};
  }
  return null;
}

export function inventory() {
  const projects=readProjects().filter(p=>!p.archivedAt && !p.isScratch);
  const liveProjects=new Map(projects.map(p=>[projectKey(p),p]));
  const rows=readVisibleThreadShells().filter(t=>!t.archivedAt && !t.deletedAt &&
    liveProjects.has(scopedProjectKey(scopeProjectRef(t.environmentId,t.projectId))));
  const liveThreads=new Map(rows.map(t=>[threadKey(t),t]));
  return {projects,liveProjects,liveThreads,rows};
}

type ScopedQuota=ReturnType<typeof quotaFor> & {environmentId:string;instanceId:string;projectIds:string[]};

export function snapshot(list=inventory()) {
  const {projects,rows}=list;
  const warnings=new Set<string>();
  const quotas=new Map<string,ScopedQuota>();
  const models=new Map<string,Model & {projectIds:string[]}>();
  const visibleProjects=projects.map(project=>{
    const id=projectKey(project);
    const {environmentId,title}=project;
    const {environmentLabel,providers}=projectCatalog(project);
    if(!providers) warnings.add(environmentLabel+" 환경의 모델과 사용 한도는 아직 확인할 수 없습니다.");
    for(const p of providers??[]) {
      // One account can serve several projects. Never merge identically named
      // accounts across environments or sum their usage windows.
      const key=JSON.stringify([environmentId,p.instanceId]);
      const prior=quotas.get(key);
      if(prior) prior.projectIds.push(id);
      else quotas.set(key,{...quotaFor(p),environmentId,instanceId:p.instanceId,projectIds:[id]});
    }
    for(const m of modelsFor(providers??[])) {
      const key=JSON.stringify([m.id,m.label]);
      const prior=models.get(key);
      if(prior) prior.projectIds.push(id);
      else models.set(key,{...m,projectIds:[id]});
    }
    return {id,title,environmentId,environmentLabel};
  });
  if(![...models.values()].some(m=>m.id===MANAGER_ID))
    warnings.add("GPT-6.3 Astra Persistent 사용 가능 여부를 확인할 수 없어 총괄 실행을 보류합니다.");
  if(!projects.length) warnings.add("연결된 프로젝트가 없습니다. T3 연결을 확인해 주세요.");
  return {readAt:new Date().toISOString(),projects:visibleProjects,
    models:[...models.values()],managerModelId:MANAGER_ID,
    threads:rows.map(publicThread).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),
    quotas:[...quotas.values()],warnings:[...warnings]};
}
